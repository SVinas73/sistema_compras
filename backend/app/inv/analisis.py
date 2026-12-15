"""Análisis de insumos por período, con costo FIFO.

Reconstruye el inventario día por día a partir de los movimientos, con las
mismas reglas que el resto del sistema (y que Vanguard):

  • Cada entrada es una capa (lote) con su costo. Hoy se compra a un precio y
    mañana a otro: cada unidad conserva el precio al que entró.
  • Cada salida consume las capas más viejas primero (FIFO). Lo que cuesta una
    salida es la suma de esas capas: así se valúa el consumo.
  • Las unidades que ya estaban en stock antes del primer movimiento registrado
    son «sin lote» y valen el costo promedio del producto, igual que en Stock.
  • Una entrada sin costo entra al costo promedio vigente. Un ajuste que sube
    el stock también; uno que baja consume FIFO como una salida.

Con eso se obtiene, para cualquier rango de fechas: el valor del stock en cada
día, las compras, el consumo valuado FIFO, cómo cambió el valor (puente), la
rotación, la cobertura, la clasificación ABC, la evolución de los precios de
compra, el stock inmovilizado y quién retira. El puente cierra exacto: el valor
al inicio más lo que entró menos lo que salió da el valor al final.

Todo en dólares. Las fechas se cuentan en hora de Uruguay.
"""
from __future__ import annotations

import re
import statistics
from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone, tzinfo

RE_AJUSTE = re.compile(r"stock\s+(-?\d+)\s*→\s*(-?\d+)")
RE_SOLICITUD = re.compile(r"Ingreso por solicitud de insumo\s+(\S+)")
PREFIJOS_ALTA = ("Stock inicial", "Alta del producto")
COBERTURA_BINS = [(0, 7), (7, 15), (15, 30), (30, 60), (60, 90), (90, 180), (180, None)]
MAX_DIAS = 3660
EPS = 1e-9


@dataclass
class ProdA:
    codigo: str
    descripcion: str
    categoria: str | None
    almacen_id: str | None
    stock: int
    stock_minimo: int
    costo_promedio: float
    unidad: str = "unidad"
    deleted_at: datetime | None = None


@dataclass
class MovA:
    codigo: str
    tipo: str
    cantidad: int
    costo: float | None
    fecha: datetime
    notas: str | None = None
    usuario: str | None = None


def _utc(dt: datetime) -> datetime:
    """La base guarda en UTC; SQLite devuelve la fecha sin zona."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def delta_de(m: MovA) -> int | None:
    """Unidades que suma (+) o resta (−) el movimiento. None si no se puede saber."""
    if m.tipo == "entrada":
        return int(m.cantidad or 0)
    if m.tipo == "salida":
        return -int(m.cantidad or 0)
    if m.tipo == "ajuste":
        if not m.cantidad:
            return 0
        r = RE_AJUSTE.search(m.notas or "")
        return int(r.group(2)) - int(r.group(1)) if r else None
    return 0


def es_alta(m: MovA) -> bool:
    """Stock inicial de un producto nuevo (no es una compra)."""
    return m.tipo == "entrada" and (m.notas or "").startswith(PREFIJOS_ALTA)


def granularidad(dias: int) -> str:
    if dias <= 62:
        return "dia"
    if dias <= 200:
        return "semana"
    return "mes"


def bucket_de(d: date, gran: str) -> date:
    if gran == "dia":
        return d
    if gran == "semana":
        return d - timedelta(days=d.weekday())
    return d.replace(day=1)


def _dias(desde: date, hasta: date):
    d = desde
    while d <= hasta:
        yield d
        d += timedelta(days=1)


def _media(xs) -> float:
    xs = list(xs)
    return statistics.fmean(xs) if xs else 0.0


# ───────────────────────── estado FIFO de un producto ─────────────────────────

@dataclass
class _Estado:
    capas: deque = field(default_factory=deque)   # [cantidad, costo]
    sin_lote: float = 0.0                          # unidades sin capa: valen el costo promedio actual
    cpu: float = 0.0
    promedio: float = 0.0                          # costo promedio corrido (para entradas sin costo)
    unidades_prom: float = 0.0
    baja: bool = False

    @property
    def unidades(self) -> float:
        return self.sin_lote + sum(c[0] for c in self.capas)

    @property
    def valor(self) -> float:
        return self.sin_lote * self.cpu + sum(c[0] * c[1] for c in self.capas)

    def entrar(self, q: float, costo: float | None) -> float:
        con_costo = costo is not None and costo > 0
        c = costo if con_costo else self.promedio
        self.capas.append([q, c])
        base = max(0.0, self.unidades_prom)
        if con_costo:
            self.promedio = (base * self.promedio + q * costo) / (base + q) if base + q > 0 else costo
        self.unidades_prom = base + q
        return q * c

    def salir(self, q: float) -> tuple[float, float]:
        """Consume FIFO. Devuelve (costo de lo que salió, unidades que no había)."""
        resto, costo = float(q), 0.0
        while resto > EPS and self.capas:
            capa = self.capas[0]
            t = min(resto, capa[0])
            capa[0] -= t
            costo += t * capa[1]
            resto -= t
            if capa[0] <= EPS:
                self.capas.popleft()
        if resto > EPS and self.sin_lote > EPS:
            t = min(resto, self.sin_lote)
            self.sin_lote -= t
            costo += t * self.cpu
            resto -= t
        self.unidades_prom = max(0.0, self.unidades_prom - (q - resto))
        return costo, max(0.0, resto)


# ───────────────────────── motor ─────────────────────────

def analizar(prods: list[ProdA], movs: list[MovA], desde: date, hasta: date, tz: tzinfo,
             almacenes: dict[str, str] | None = None) -> dict:
    """Análisis completo del período [desde, hasta] (fechas locales, inclusive) y del
    período anterior de igual largo, para comparar."""
    almacenes = almacenes or {}
    dias = (hasta - desde).days + 1
    gran = granularidad(dias)
    previo_desde = desde - timedelta(days=dias)
    previo_hasta = desde - timedelta(days=1)
    por_codigo = {p.codigo: p for p in prods}

    def local(dt: datetime) -> date:
        return _utc(dt).astimezone(tz).date()

    # Orden estable: a igual instante se respeta el orden de carga.
    movs = sorted((m for m in movs if m.codigo in por_codigo), key=lambda m: _utc(m.fecha))

    # Unidades que ya estaban antes del primer movimiento: las que no explican los movimientos.
    suma: dict[str, int] = defaultdict(int)
    sin_direccion = 0
    for m in movs:
        d = delta_de(m)
        if d is None:
            sin_direccion += 1
        else:
            suma[m.codigo] += d
    estados: dict[str, _Estado] = {}
    faltante_inicial = 0
    for p in prods:
        inicial = int(p.stock or 0) - suma[p.codigo]
        if inicial < 0:
            faltante_inicial += 1
        cpu = float(p.costo_promedio or 0)
        estados[p.codigo] = _Estado(sin_lote=float(max(0, inicial)), cpu=cpu, promedio=cpu,
                                    unidades_prom=float(max(0, inicial)))

    # Eventos: movimientos y bajas de productos eliminados
    eventos: list[tuple[datetime, int, object]] = [(_utc(m.fecha), 0, m) for m in movs]
    eventos += [(_utc(p.deleted_at), 1, p) for p in prods if p.deleted_at is not None]
    eventos.sort(key=lambda e: (e[0], e[1]))

    tot_val = sum(e.valor for e in estados.values())
    tot_u = sum(e.unidades for e in estados.values())

    flujo: dict[date, dict[str, float]] = defaultdict(lambda: defaultdict(float))   # por día
    prod: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))     # por producto, en el período
    prod_b: dict[str, dict[date, float]] = defaultdict(lambda: defaultdict(float))  # unidades consumidas por intervalo
    prod_bv: dict[str, dict[date, float]] = defaultdict(lambda: defaultdict(float))  # valor consumido por intervalo
    precios: dict[str, list[tuple[datetime, float, int]]] = defaultdict(list)
    ultima_salida: dict[str, date] = {}
    personas: dict[str, dict] = {}
    semana: list[dict[str, float]] = [{"salidas": 0, "unidades": 0.0, "valor": 0.0} for _ in range(7)]
    reales: dict[str, float] = defaultdict(float)
    sin_stock = 0

    def aplicar(ev) -> None:
        nonlocal tot_val, tot_u, sin_stock
        instante, clase, obj = ev
        dl = local(instante)
        en_rango = desde <= dl <= hasta
        f = flujo[dl] if previo_desde <= dl <= hasta else None   # período o período anterior
        if clase == 1:                                           # baja de un producto
            e = estados[obj.codigo]
            if not e.baja:
                v, u = e.valor, e.unidades
                tot_val -= v
                tot_u -= u
                e.baja = True
                if f is not None:
                    f["bajas"] += v
            return
        m: MovA = obj
        e = estados[m.codigo]
        if e.baja:
            return
        v0, u0 = e.valor, e.unidades
        d = delta_de(m)
        if m.tipo == "entrada":
            q = int(m.cantidad or 0)
            imp = e.entrar(q, m.costo)
            clave = "altas" if es_alta(m) else "compras"
            r = RE_SOLICITUD.match(m.notas or "")
            if r:
                reales[r.group(1)] += imp
            if f is not None:
                f[clave] += imp
                f[clave + "_u"] += q
            if en_rango:
                pr = prod[m.codigo]
                pr[clave] += imp
                pr[clave + "_u"] += q
                if clave == "compras" and m.costo is not None and m.costo > 0:
                    precios[m.codigo].append((instante, float(m.costo), q))
        elif m.tipo == "salida" or (m.tipo == "ajuste" and d is not None and d < 0):
            q = int(m.cantidad or 0) if m.tipo == "salida" else -d
            costo, falta = e.salir(q)
            if falta > EPS:
                sin_stock += 1
            salio = q - falta
            clave = "consumo" if m.tipo == "salida" else "ajustes_menos"
            if f is not None:
                f[clave] += costo
                f[clave + "_u"] += salio
            if m.tipo == "salida":
                ultima_salida[m.codigo] = dl
            if en_rango:
                pr = prod[m.codigo]
                pr[clave] += costo
                pr[clave + "_u"] += salio
                if m.tipo == "salida":
                    b = bucket_de(dl, gran)
                    prod_b[m.codigo][b] += salio
                    prod_bv[m.codigo][b] += costo
                    pr["salidas"] += 1
                    quien = (m.usuario or "").strip().lower() or "sin usuario"
                    pe = personas.setdefault(quien, {"salidas": 0, "unidades": 0.0, "valor": 0.0, "codigos": set()})
                    pe["salidas"] += 1
                    pe["unidades"] += salio
                    pe["valor"] += costo
                    pe["codigos"].add(m.codigo)
                    s = semana[dl.weekday()]
                    s["salidas"] += 1
                    s["unidades"] += salio
                    s["valor"] += costo
        elif m.tipo == "ajuste" and d is not None and d > 0:
            imp = e.entrar(d, None)
            if f is not None:
                f["ajustes_mas"] += imp
                f["ajustes_mas_u"] += d
        if f is not None:
            f["movimientos"] += 1
        tot_val += e.valor - v0
        tot_u += e.unidades - u0

    i, n = 0, len(eventos)
    while i < n and local(eventos[i][0]) < previo_desde:
        aplicar(eventos[i])
        i += 1
    valor_antes_previo = tot_val
    val_dia: dict[date, float] = {}
    u_dia: dict[date, float] = {}
    valor_inicio_prod: dict[str, float] = {}
    for dia in _dias(previo_desde, hasta):
        if dia == desde:
            valor_inicio_prod = {c: e.valor for c, e in estados.items() if not e.baja}
        while i < n and local(eventos[i][0]) <= dia:
            aplicar(eventos[i])
            i += 1
        val_dia[dia] = tot_val
        u_dia[dia] = tot_u
    # Lo que pasó después de «hasta» no cuenta: el estado queda como al cierre del período.
    unidades_fin = {c: (0.0 if e.baja else e.unidades) for c, e in estados.items()}
    valor_fin = {c: (0.0 if e.baja else e.valor) for c, e in estados.items()}

    dias_rango = list(_dias(desde, hasta))
    dias_prev = list(_dias(previo_desde, previo_hasta))

    def sumar(rango, clave) -> float:
        return sum(flujo[d].get(clave, 0.0) for d in rango if d in flujo)

    def resumen_periodo(rango, valor_antes: float) -> dict:
        vals = [val_dia[d] for d in rango]
        consumo = sumar(rango, "consumo")
        prom = _media(vals)
        largo = len(rango) or 1
        return {"valor_inicio": valor_antes, "valor_fin": vals[-1] if vals else valor_antes, "valor_promedio": prom,
                "compras": sumar(rango, "compras"), "compras_u": sumar(rango, "compras_u"),
                "altas": sumar(rango, "altas"), "consumo": consumo, "consumo_u": sumar(rango, "consumo_u"),
                "ajustes": sumar(rango, "ajustes_mas") - sumar(rango, "ajustes_menos"),
                "bajas": sumar(rango, "bajas"), "movimientos": int(sumar(rango, "movimientos")),
                "consumo_diario": consumo / largo,
                "rotacion_anual": (consumo / prom * 365 / largo) if prom > EPS else None,
                "dias_inventario": (prom / (consumo / largo)) if consumo > EPS else None}

    v_ini = val_dia[previo_hasta]
    actual = resumen_periodo(dias_rango, v_ini)
    previo = resumen_periodo(dias_prev, valor_antes_previo)

    # Serie por intervalo, con el período anterior alineado (mismo desfase en días)
    buckets: dict[date, dict[str, float]] = {}
    fin_bucket: dict[date, date] = {}
    for d in dias_rango:
        b = bucket_de(d, gran)
        x = buckets.setdefault(b, defaultdict(float))
        fd = flujo.get(d, {})
        dp = d - timedelta(days=dias)
        fp = flujo.get(dp, {})
        for k in ("compras", "altas", "consumo", "compras_u", "consumo_u", "movimientos"):
            x[k] += fd.get(k, 0.0)
        x["consumo_previo"] += fp.get("consumo", 0.0)
        x["compras_previo"] += fp.get("compras", 0.0) + fp.get("altas", 0.0)
        x["valor"] = val_dia[d]
        x["unidades"] = u_dia[d]
        x["valor_previo"] = val_dia[dp]
        fin_bucket[b] = d
    orden_b = sorted(buckets)
    serie = [{"fecha": b.isoformat(), "hasta": fin_bucket[b].isoformat(),
              "valor": buckets[b]["valor"], "valor_previo": buckets[b]["valor_previo"],
              "unidades": buckets[b]["unidades"],
              "compras": buckets[b]["compras"] + buckets[b]["altas"], "compras_previo": buckets[b]["compras_previo"],
              "consumo": buckets[b]["consumo"], "consumo_previo": buckets[b]["consumo_previo"],
              "compras_u": buckets[b]["compras_u"], "consumo_u": buckets[b]["consumo_u"],
              "movimientos": int(buckets[b]["movimientos"])} for b in orden_b]

    # Puente: inicio + compras + altas ± ajustes − consumo − bajas = fin
    puente = [
        {"id": "inicio", "label": "Valor al inicio", "valor": v_ini, "tipo": "total"},
        {"id": "compras", "label": "Compras", "valor": actual["compras"], "tipo": "suma"},
        {"id": "altas", "label": "Stock inicial de productos nuevos", "valor": actual["altas"], "tipo": "suma"},
        {"id": "ajustes", "label": "Ajustes de stock", "valor": actual["ajustes"], "tipo": "suma"},
        {"id": "consumo", "label": "Consumo (salidas a costo FIFO)", "valor": -actual["consumo"], "tipo": "resta"},
        {"id": "bajas", "label": "Productos eliminados", "valor": -actual["bajas"], "tipo": "resta"},
        {"id": "fin", "label": "Valor al final", "valor": actual["valor_fin"], "tipo": "total"},
    ]

    # Por producto
    filas = []
    for p in prods:
        pr = prod.get(p.codigo, {})
        cu = pr.get("consumo_u", 0.0)
        stock_f = unidades_fin[p.codigo]
        diario = cu / dias
        compras_p = sorted(precios.get(p.codigo, []), key=lambda x: x[0])
        primero = compras_p[0][1] if compras_p else None
        ultimo = compras_p[-1][1] if compras_p else None
        us = ultima_salida.get(p.codigo)
        eliminado = p.deleted_at is not None and local(p.deleted_at) <= hasta
        filas.append({
            "codigo": p.codigo, "descripcion": p.descripcion, "categoria": p.categoria or "Sin categoría",
            "unidad": p.unidad, "almacen_id": p.almacen_id, "almacen": almacenes.get(p.almacen_id or ""),
            "eliminado": eliminado,
            "stock": stock_f, "valor": valor_fin[p.codigo], "valor_inicio": valor_inicio_prod.get(p.codigo, 0.0),
            "costo_unitario": (valor_fin[p.codigo] / stock_f) if stock_f > EPS else None,
            "stock_minimo": p.stock_minimo or 0,
            "critico": (not eliminado) and stock_f <= (p.stock_minimo or 0),
            "consumo_u": cu, "consumo": pr.get("consumo", 0.0), "salidas": int(pr.get("salidas", 0)),
            "compras_u": pr.get("compras_u", 0.0), "compras": pr.get("compras", 0.0),
            "costo_salida": (pr.get("consumo", 0.0) / cu) if cu > EPS else None,
            "cobertura_dias": (stock_f / diario) if diario > EPS else None,
            "precio_primero": primero, "precio_ultimo": ultimo, "compras_con_precio": len(compras_p),
            "precio_min": min((c[1] for c in compras_p), default=None),
            "precio_max": max((c[1] for c in compras_p), default=None),
            "variacion_precio": ((ultimo - primero) / primero) if (primero and ultimo is not None and len(compras_p) > 1) else None,
            "precios": [{"fecha": local(c[0]).isoformat(), "costo": c[1], "cantidad": c[2]} for c in compras_p][-24:],
            "ultima_salida": us.isoformat() if us else None,
            "dias_sin_salida": (hasta - us).days if us else None,
            "serie": [prod_b.get(p.codigo, {}).get(b, 0.0) for b in orden_b],
            "clase_abc": None,
        })

    # ABC por valor consumido (Pareto 80 / 95)
    con_consumo = sorted((f for f in filas if f["consumo"] > EPS), key=lambda f: -f["consumo"])
    total_c = sum(f["consumo"] for f in con_consumo)
    abc = {k: {"productos": 0, "consumo": 0.0} for k in "ABC"}
    curva = [{"x": 0.0, "y": 0.0, "codigo": None}]
    acum = 0.0
    for idx, f in enumerate(con_consumo, 1):
        antes = acum / total_c
        acum += f["consumo"]
        clase = "A" if antes < 0.8 else ("B" if antes < 0.95 else "C")
        f["clase_abc"] = clase
        abc[clase]["productos"] += 1
        abc[clase]["consumo"] += f["consumo"]
        curva.append({"x": idx / len(con_consumo), "y": acum / total_c, "codigo": f["codigo"]})

    # Cobertura: cuántos días alcanza el stock al ritmo de consumo del período
    activos = [f for f in filas if not f["eliminado"]]
    cobertura = []
    for lo, hi in COBERTURA_BINS:
        sel = [f for f in activos if f["cobertura_dias"] is not None and f["cobertura_dias"] >= lo
               and (hi is None or f["cobertura_dias"] < hi)]
        cobertura.append({"desde": lo, "hasta": hi, "productos": len(sel), "valor": sum(f["valor"] for f in sel)})
    sin_consumo = [f for f in activos if f["stock"] > EPS and f["consumo_u"] <= EPS]

    # Categorías y almacenes
    cats: dict[str, dict] = {}
    for f in filas:
        c = cats.setdefault(f["categoria"], {"nombre": f["categoria"], "valor": 0.0, "valor_inicio": 0.0,
                                             "consumo": 0.0, "consumo_u": 0.0, "compras": 0.0, "productos": 0,
                                             "criticos": 0, "serie": [0.0] * len(orden_b)})
        c["valor"] += f["valor"]
        c["valor_inicio"] += f["valor_inicio"]
        c["consumo"] += f["consumo"]
        c["consumo_u"] += f["consumo_u"]
        c["compras"] += f["compras"]
        if not f["eliminado"]:
            c["productos"] += 1
            c["criticos"] += 1 if f["critico"] else 0
        pv = prod_bv.get(f["codigo"])
        if pv:
            for j, b in enumerate(orden_b):
                c["serie"][j] += pv.get(b, 0.0)
    alms: dict[str, dict] = {}
    for f in filas:
        k = f["almacen_id"] or "-"
        a = alms.setdefault(k, {"id": k, "nombre": f["almacen"] or "Sin almacén", "valor": 0.0, "consumo": 0.0,
                                "compras": 0.0, "productos": 0})
        a["valor"] += f["valor"]
        a["consumo"] += f["consumo"]
        a["compras"] += f["compras"]
        a["productos"] += 0 if f["eliminado"] else 1

    # Precios de compra: variación ponderada por lo comprado en el período
    con_var = [f for f in filas if f["variacion_precio"] is not None]
    base = sum(f["precio_primero"] * f["compras_u"] for f in con_var)
    var_pond = (sum((f["precio_ultimo"] - f["precio_primero"]) * f["compras_u"] for f in con_var) / base) if base > EPS else None

    inmovilizado = [f for f in activos if f["stock"] > EPS and f["salidas"] == 0]

    gente = sorted(({"usuario": k, "salidas": v["salidas"], "unidades": v["unidades"], "valor": v["valor"],
                     "productos": len(v["codigos"])} for k, v in personas.items()), key=lambda x: -x["valor"])

    kpis = {
        **actual,
        "unidades_inicio": u_dia[previo_hasta], "unidades_fin": u_dia[hasta],
        "productos": len(activos),
        "productos_con_stock": sum(1 for f in activos if f["stock"] > EPS),
        "productos_con_consumo": len(con_consumo),
        "criticos": sum(1 for f in activos if f["critico"]),
        "inmovilizado": sum(f["valor"] for f in inmovilizado),
        "inmovilizado_productos": len(inmovilizado),
        "variacion_precios": var_pond,
        "productos_con_suba": sum(1 for f in con_var if f["variacion_precio"] > 0.0001),
        "productos_con_baja": sum(1 for f in con_var if f["variacion_precio"] < -0.0001),
        "productos_con_precio": len(con_var),
        "personas": len(gente),
    }
    return {
        "rango": {"desde": desde.isoformat(), "hasta": hasta.isoformat(), "dias": dias, "granularidad": gran,
                  "previo_desde": previo_desde.isoformat(), "previo_hasta": previo_hasta.isoformat()},
        "kpis": kpis,
        "previo": previo,
        "serie": serie,
        "puente": puente,
        "categorias": sorted(cats.values(), key=lambda c: (-c["consumo"], -c["valor"])),
        "almacenes": sorted(alms.values(), key=lambda a: -a["valor"]),
        "productos": sorted(filas, key=lambda f: (-f["consumo"], -f["valor"])),
        "abc": {"clases": abc, "curva": curva, "total": total_c},
        "cobertura": cobertura,
        "sin_consumo_con_stock": {"productos": len(sin_consumo), "valor": sum(f["valor"] for f in sin_consumo)},
        "personas": gente,
        "dias_semana": semana,
        "calidad": {"ajustes_sin_direccion": sin_direccion, "salidas_sin_stock": sin_stock,
                    "productos_con_faltante_inicial": faltante_inicial},
        "_reales": dict(reales),
    }


# ───────────────────────── solicitudes ─────────────────────────

ESTADOS_ABIERTOS = ("pendiente", "en_gestion", "comprada")
ESTADOS_RECIBIDOS = ("recibida", "cerrada")


def analizar_solicitudes(sols: list[dict], desde: date, hasta: date, gran: str, hoy: date,
                         reales: dict[str, float]) -> dict:
    """Solicitudes creadas en el período. Cada una: numero, estado, proveedor, categoria,
    fecha (local), fecha_limite, fecha_ingreso, estimado (US$). `reales`: lo que costó lo
    recibido, por número, tomado de los movimientos de ingreso."""
    en = [s for s in sols if desde <= s["fecha"] <= hasta]
    por_estado: dict[str, int] = defaultdict(int)
    for s in en:
        por_estado[s["estado"]] += 1
    recibidas = [s for s in en if s["estado"] in ESTADOS_RECIBIDOS and s["fecha_ingreso"]]
    numeros_recibidas = {s["numero"] for s in recibidas}
    ciclos = [max(0, (s["fecha_ingreso"] - s["fecha"]).days) for s in recibidas]
    con_limite = [s for s in recibidas if s["fecha_limite"]]
    a_tiempo = sum(1 for s in con_limite if s["fecha_ingreso"] <= s["fecha_limite"])
    vencidas = sum(1 for s in en if s["estado"] in ESTADOS_ABIERTOS and s["fecha_limite"] and s["fecha_limite"] < hoy)
    prov: dict[str, dict] = {}
    for s in en:
        nombre = s["proveedor"] or "Sin proveedor"
        x = prov.setdefault(nombre, {"proveedor": nombre, "solicitudes": 0, "recibidas": 0, "estimado": 0.0,
                                     "real": 0.0, "ciclos": []})
        x["solicitudes"] += 1
        x["estimado"] += s["estimado"]
        x["real"] += reales.get(s["numero"], 0.0)
        if s["numero"] in numeros_recibidas:
            x["recibidas"] += 1
            x["ciclos"].append(max(0, (s["fecha_ingreso"] - s["fecha"]).days))
    for x in prov.values():
        c = x.pop("ciclos")
        x["ciclo_promedio"] = _media(c) if c else None
    cats: dict[str, int] = defaultdict(int)
    for s in en:
        cats[s["categoria"] or "Sin categoría"] += 1
    serie: dict[date, int] = defaultdict(int)
    for s in en:
        serie[bucket_de(s["fecha"], gran)] += 1
    comparables = [s for s in recibidas if s["numero"] in reales and s["estimado"] > EPS]
    est = sum(s["estimado"] for s in comparables)
    real = sum(reales[s["numero"]] for s in comparables)
    return {
        "total": len(en),
        "por_estado": dict(por_estado),
        "abiertas": sum(1 for s in en if s["estado"] in ESTADOS_ABIERTOS),
        "estimado": sum(s["estimado"] for s in en),
        "recibidas": len(recibidas),
        "real_recibido": sum(reales.get(s["numero"], 0.0) for s in recibidas),
        "comparables": len(comparables),
        "estimado_comparable": est,
        "real_comparable": real,
        "desvio": ((real - est) / est) if est > EPS else None,
        "ciclo_promedio": _media(ciclos) if ciclos else None,
        "ciclo_mediana": statistics.median(ciclos) if ciclos else None,
        "a_tiempo": (a_tiempo / len(con_limite)) if con_limite else None,
        "con_limite": len(con_limite),
        "vencidas": vencidas,
        "por_proveedor": sorted(prov.values(), key=lambda x: (-x["solicitudes"], x["proveedor"])),
        "por_categoria": [{"categoria": k, "solicitudes": v} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])],
        "serie": [{"fecha": b.isoformat(), "solicitudes": serie[b]} for b in sorted(serie)],
    }
