"""Costeo y valuación del inventario: las mismas reglas que Vanguard, en dólares.

  • El costo promedio ponderado se recalcula en cada entrada con costo.
  • Una entrada SIN costo (devolución, ajuste) no diluye el promedio: entra al
    costo promedio vigente.
  • Cada entrada crea un LOTE; las salidas consumen lotes FIFO (más viejo primero).
  • Valuación: FIFO sobre las unidades en stock más nuevas; las unidades sin lote
    van al costo promedio; sin lotes, stock × costo promedio.

El sistema trabaja solo en dólares: lo que se carga en pesos se divide por 40.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

TASA_UYU_POR_USD = 40.0
SIN_ALMACEN = "__sin_almacen__"


def js_round(x: float, decimales: int = 0) -> float:
    """Math.round de JavaScript (la mitad redondea hacia +∞), para dar idéntico a Vanguard."""
    f = 10 ** decimales
    return math.floor(x * f + 0.5) / f


def normalizar_moneda(m) -> str:
    return "USD" if m == "USD" else "UYU"


def convertir_costo(valor: float, desde: str, hacia: str, tasa: float = TASA_UYU_POR_USD) -> float:
    try:
        valor = float(valor)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(valor):
        return 0.0
    if desde == hacia:
        return valor
    t = tasa if tasa and tasa > 0 else TASA_UYU_POR_USD
    return valor * t if desde == "USD" else valor / t


def a_usd(valor, moneda: str | None) -> float | None:
    """Importe cargado en pesos ($) o dólares (US$) → dólares. None se mantiene."""
    if valor is None:
        return None
    return convertir_costo(float(valor), normalizar_moneda(moneda) if moneda else "USD", "USD")


def _num(v) -> float:
    try:
        f = float(v)
        return f if math.isfinite(f) else 0.0
    except (TypeError, ValueError):
        return 0.0


def calcular_costo_promedio(stock_previo, costo_previo, cantidad, costo_entrada) -> float:
    """Costo promedio ponderado tras una entrada (redondeado a 4 decimales, como Vanguard)."""
    stock_base = max(0.0, _num(stock_previo))
    previo = max(0.0, _num(costo_previo))
    cant = max(0.0, _num(cantidad))
    entrada = costo_entrada if costo_entrada is not None and costo_entrada > 0 else previo
    total = stock_base + cant
    if total <= 0:
        return entrada
    promedio = (stock_base * previo + cant * entrada) / total
    return js_round(promedio, 4)


# ─────────────────────────── valuación ───────────────────────────

@dataclass
class ProductoV:
    codigo: str
    stock: float
    costo_promedio: float = 0.0
    stock_minimo: float = 0.0
    categoria: str | None = None
    almacen_id: str | None = None
    almacen_nombre: str | None = None
    almacen_codigo: str | None = None


@dataclass
class LoteV:
    codigo: str
    cantidad_disponible: float
    costo_unitario: float
    fecha_compra: str | None = None


@dataclass
class Valuacion:
    total: float = 0.0
    total_unidades: float = 0.0
    por_producto: list[dict] = field(default_factory=list)
    por_almacen: list[dict] = field(default_factory=list)
    por_categoria: list[dict] = field(default_factory=list)
    calidad: dict = field(default_factory=dict)


def valuar_inventario(productos: list[ProductoV], lotes: list[LoteV]) -> Valuacion:
    por_codigo: dict[str, list[LoteV]] = {}
    for l in lotes:
        if not (l.cantidad_disponible > 0):
            continue
        por_codigo.setdefault(l.codigo, []).append(l)
    for arr in por_codigo.values():
        arr.sort(key=lambda l: l.fecha_compra or "")

    filas = []
    for p in productos:
        lp = por_codigo.get(p.codigo, [])
        stock = max(0.0, _num(p.stock))
        en_lotes = sum(l.cantidad_disponible for l in lp)
        costo_prom = _num(p.costo_promedio)
        valor_prom = stock * costo_prom
        valor_fifo = 0.0
        valuadas = 0.0
        descartar = max(0.0, en_lotes - stock)
        for l in lp:
            cant = l.cantidad_disponible
            if descartar > 0:
                quita = min(descartar, cant)
                cant -= quita
                descartar -= quita
            if cant <= 0:
                continue
            valor_fifo += cant * _num(l.costo_unitario)
            valuadas += cant
        if valuadas > 0 and valor_fifo > 0:
            valor = valor_fifo + max(0.0, stock - valuadas) * costo_prom
            fuente = "fifo"
        elif valor_prom > 0:
            valor, fuente = valor_prom, "promedio"
        else:
            valor, fuente = 0.0, "sin_valuar"
        filas.append({"codigo": p.codigo, "unidades": stock, "unidades_en_lotes": en_lotes,
                      "valor_fifo": valor_fifo, "valor_promedio": valor_prom, "valor": valor,
                      "fuente": fuente, "desincronizado": en_lotes > 0 and abs(stock - en_lotes) > 0.5})

    total = sum(f["valor"] for f in filas)
    unidades = sum(f["unidades"] for f in filas)

    alm: dict[str, dict] = {}
    for f, p in zip(filas, productos):
        aid = p.almacen_id or SIN_ALMACEN
        nombre = p.almacen_nombre or ("Sin almacén asignado" if aid == SIN_ALMACEN else "Almacén desconocido")
        codigo = p.almacen_codigo or ("—" if aid == SIN_ALMACEN else "")
        a = alm.setdefault(aid, {"id": aid, "nombre": nombre, "codigo": codigo, "productos": 0, "unidades": 0.0,
                                 "valor": 0.0, "criticos": 0})
        a["productos"] += 1
        a["unidades"] += f["unidades"]
        a["valor"] += f["valor"]
        if _num(p.stock) <= _num(p.stock_minimo):
            a["criticos"] += 1
    cats: dict[str, float] = {}
    for f, p in zip(filas, productos):
        c = p.categoria or "Sin categoría"
        cats[c] = cats.get(c, 0.0) + f["valor"]

    return Valuacion(
        total=total, total_unidades=unidades, por_producto=filas,
        por_almacen=sorted(alm.values(), key=lambda a: -a["valor"]),
        por_categoria=[{"nombre": k, "valor": v} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])],
        calidad={"productos_totales": len(filas),
                 "con_fifo": sum(1 for f in filas if f["fuente"] == "fifo"),
                 "con_promedio": sum(1 for f in filas if f["fuente"] == "promedio"),
                 "sin_valuar": sum(1 for f in filas if f["fuente"] == "sin_valuar" and f["unidades"] > 0),
                 "desincronizados": sum(1 for f in filas if f["desincronizado"])})
