"""
Reportes por rango de fechas, en CSV, Excel y PDF.

  pedidos     Pedidos realizados (planillas semanales REPINGCO, NUEWAD…)
  orden       Órdenes de compra generadas en el período (lo aprobado o todo)
  decisiones  Decisiones tomadas sobre las órdenes (quién, qué y cuándo)
  ventas      Ventas por código en los meses del período

Cada tipo arma un `Reporte` (columnas, filas, indicadores y un gráfico) y los
tres formatos salen del mismo objeto, así siempre dicen lo mismo.
"""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy.orm import Session

from . import resultados as R
from .fechas import instante_local
from .models import Ajuste, Archivo, Corrida, PedidoLinea, Usuario

RECURSOS = Path(__file__).parent / "recursos"
TIPOS = {
    "pedidos": "Pedidos realizados",
    "orden": "Órdenes de compra",
    "decisiones": "Decisiones sobre las órdenes",
    "ventas": "Ventas por código",
}
MAX_FILAS_PDF = 1500


@dataclass
class Col:
    clave: str
    titulo: str
    tipo: str = "texto"        # texto | codigo | entero | decimal | usd | fecha | fechahora
    peso: float = 1.0          # ancho relativo en el PDF
    total: bool = False        # se suma en la fila de totales


@dataclass
class Reporte:
    tipo: str
    titulo: str
    desde: date
    hasta: date
    columnas: list[Col]
    filas: list[dict]
    kpis: list[tuple[str, str]] = field(default_factory=list)
    grafico: dict | None = None            # {"titulo", "etiquetas", "valores", "formato": "u"|"usd"}
    filtros: list[str] = field(default_factory=list)
    notas: list[str] = field(default_factory=list)
    generado: datetime = field(default_factory=lambda: instante_local(datetime.now(timezone.utc)).to_pydatetime())
    por: str = ""

    @property
    def periodo(self) -> str:
        return f"Del {self.desde:%d/%m/%Y} al {self.hasta:%d/%m/%Y}"

    def totales(self) -> dict:
        out = {}
        for c in self.columnas:
            if c.total:
                out[c.clave] = sum((f.get(c.clave) or 0) for f in self.filas)
        return out

    def nombre_archivo(self, ext: str) -> str:
        return f"reporte_{self.tipo}_{self.desde:%Y%m%d}_{self.hasta:%Y%m%d}.{ext}"


# ───────────────────────────────────────────────────────────── formato
def num(v, nd=0) -> str:
    """1234.5 -> '1.234,5' (formato de Uruguay)."""
    if v is None or (isinstance(v, float) and v != v):
        return ""
    s = f"{float(v):,.{nd}f}"
    return s.replace(",", "§").replace(".", ",").replace("§", ".")


def usd(v, nd=0) -> str:
    return "" if v is None or (isinstance(v, float) and v != v) else f"US$ {num(v, nd)}"


def celda(c: Col, v) -> str:
    if v is None or (isinstance(v, float) and v != v) or v == "":
        return ""
    if c.tipo == "entero":
        return num(v, 0)
    if c.tipo == "decimal":
        return num(v, 1)
    if c.tipo == "usd":
        return num(v, 2)
    if c.tipo == "fecha":
        return pd.Timestamp(v).strftime("%d/%m/%Y")
    if c.tipo == "fechahora":
        return pd.Timestamp(v).strftime("%d/%m/%Y %H:%M")
    return str(v)


def _fob_vigente(db: Session) -> dict[str, float]:
    try:
        c = R.corrida_vigente(db)
    except Exception:
        return {}
    p = R.panel(c.id)
    if p.empty:
        return {}
    return {str(k).upper(): float(v) for k, v in zip(p["cod_articulo"], p["Fob"]) if v == v and v is not None}


def _en_rango(dt, desde: date, hasta: date) -> bool:
    if dt is None:
        return False
    d = instante_local(dt).date()
    return desde <= d <= hasta


def _por_bloques(fechas: list[date], valores: list[float], desde: date, hasta: date):
    """Agrupa una serie diaria por día, semana o mes según el largo del período."""
    if not fechas:
        return [], []
    s = pd.Series(valores, index=pd.to_datetime(fechas)).groupby(level=0).sum()
    dias = (hasta - desde).days
    if dias <= 31:
        s = s.resample("D").sum()
        s = s[s > 0] if len(s) > 16 else s
        return [d.strftime("%d/%m") for d in s.index], s.round(2).tolist()
    if dias <= 120:
        s = s.resample("W-MON", label="left", closed="left").sum()
        return [f"sem {d:%d/%m}" for d in s.index], s.round(2).tolist()
    s = s.resample("MS").sum()
    meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
    return [f"{meses[d.month - 1]} {d:%y}" for d in s.index], s.round(2).tolist()


# ───────────────────────────────────────────────────────────── tipos
def rep_pedidos(db: Session, desde: date, hasta: date, marca: str | None = None,
                clase: str | None = None) -> Reporte:
    q = db.query(PedidoLinea, Archivo).join(Archivo, Archivo.id == PedidoLinea.archivo_id) \
        .filter(Archivo.activo.is_(True), PedidoLinea.fecha >= desde.isoformat(),
                PedidoLinea.fecha <= hasta.isoformat())
    filtros = []
    if marca:
        q = q.filter(PedidoLinea.marca == marca.upper())
        filtros.append(f"Marca: {marca.upper()}")
    if clase:
        q = q.filter(PedidoLinea.clase == clase.upper())
        filtros.append("Tipo: " + ("Reposición" if clase.upper() == "REP" else "Repuestos nuevos"))
    fob = _fob_vigente(db)
    filas = []
    for pl, ar in q.order_by(PedidoLinea.fecha, Archivo.nombre, PedidoLinea.id).all():
        f = fob.get(pl.cod.upper())
        filas.append({"fecha": pl.fecha, "planilla": Path(ar.nombre).stem,
                      "tipo": "Reposición" if pl.clase == "REP" else "Nuevos", "marca": pl.marca,
                      "cod": pl.cod, "descripcion": pl.descripcion, "cantidad": pl.cantidad,
                      "fob": f, "total": round(f * pl.cantidad, 2) if f is not None else None,
                      "observaciones": pl.observaciones})
    cols = [Col("fecha", "Fecha", "fecha", 0.8), Col("planilla", "Planilla", "texto", 1.25),
            Col("tipo", "Tipo", "texto", 0.85), Col("marca", "Marca", "texto", 0.7),
            Col("cod", "Código", "codigo", 1.5), Col("descripcion", "Descripción", "texto", 2.2),
            Col("cantidad", "Cantidad", "entero", 0.75, True), Col("fob", "FOB unit.", "usd", 0.8),
            Col("total", "Total US$", "usd", 0.9, True), Col("observaciones", "Observaciones", "texto", 1.8)]
    planillas = {f["planilla"] for f in filas}
    unidades = sum(f["cantidad"] for f in filas)
    valor = sum(f["total"] or 0 for f in filas)
    sin_fob = sum(1 for f in filas if f["fob"] is None)
    r = Reporte("pedidos", TIPOS["pedidos"], desde, hasta, cols, filas, filtros=filtros)
    r.kpis = [("Planillas", num(len(planillas))), ("Códigos", num(len({f['cod'] for f in filas}))),
              ("Unidades pedidas", num(unidades)), ("Valor FOB estimado", usd(valor))]
    por_planilla: dict[tuple, float] = {}
    for f in filas:
        k = (f["fecha"], f["planilla"])
        por_planilla[k] = por_planilla.get(k, 0) + f["cantidad"]
    if len(por_planilla) >= 2:
        if len(por_planilla) <= 14:
            ks = sorted(por_planilla)
            r.grafico = {"titulo": "Unidades por planilla", "formato": "u",
                         "etiquetas": [f"{pd.Timestamp(k[0]):%d/%m} {k[1][:3]}" for k in ks],
                         "valores": [por_planilla[k] for k in ks]}
        else:
            et, va = _por_bloques([pd.Timestamp(k[0]).date() for k in por_planilla],
                                  list(por_planilla.values()), desde, hasta)
            r.grafico = {"titulo": "Unidades pedidas", "formato": "u", "etiquetas": et, "valores": va}
    if sin_fob:
        r.notas.append(f"{sin_fob} líneas sin precio FOB en la corrida vigente (por ejemplo repuestos nuevos): "
                       "no suman al valor estimado.")
    r.notas.append("El valor FOB es estimado con los precios de la corrida vigente.")
    return r


def _filas_corrida(db: Session, c: Corrida, estado: str) -> list[dict]:
    from .routers.orden import filas_orden  # import local: evita ciclo con el router
    out = []
    fecha = instante_local(c.fin or c.creada)
    if not R.panel(c.id).empty:
        p = filas_orden(db, c.id)
        if estado == "aprobado":
            p = p[(p["estado"] == "aprobado") & (p["cantidad"] > 0)]
        elif estado == "decidido":
            p = p[p["estado"].isin(["aprobado", "pendiente"]) & (p["cantidad"] > 0)]
        p = p.sort_values(["urg", "familia", "cod_articulo"],
                          key=lambda s: s.map({"critico": 0, "alto": 1, "medio": 2, "bajo": 3}) if s.name == "urg" else s)
        for r in p.itertuples():
            fob = r.Fob if r.Fob == r.Fob else None
            out.append({"orden": c.id, "fecha": fecha, "cod": r.cod_articulo, "descripcion": r.nom_articulo,
                        "maquina": r.maquina if isinstance(r.maquina, str) else "",
                        "urgencia": str(r.urg).capitalize(), "sugerido": int(r.comprar), "cantidad": int(r.cantidad),
                        "fob": fob, "total": round(r.cantidad * fob, 2) if fob is not None else None,
                        "estado": "Fuera del límite" if getattr(r, "fuera_limite", False) else str(r.estado).capitalize(),
                        "nota": r.nota or ""})
        return out
    for a in db.query(Ajuste).filter(Ajuste.corrida_id == c.id).order_by(Ajuste.cod):
        q = a.cantidad if a.cantidad is not None else (a.sugerido or 0)
        if estado == "aprobado" and not (a.estado == "aprobado" and q > 0):
            continue
        if a.estado == "pendiente" and a.cantidad is None:
            continue
        out.append({"orden": c.id, "fecha": fecha, "cod": a.cod, "descripcion": a.nom or "", "maquina": "",
                    "urgencia": "", "sugerido": a.sugerido, "cantidad": q, "fob": a.fob,
                    "total": round(q * a.fob, 2) if a.fob is not None else None,
                    "estado": a.estado.capitalize(), "nota": a.nota})
    return out


def rep_orden(db: Session, desde: date, hasta: date, estado: str = "aprobado") -> Reporte:
    corridas = [c for c in db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id)
                if _en_rango(c.fin or c.creada, desde, hasta)]
    filas = []
    for c in corridas:
        filas += _filas_corrida(db, c, estado)
    cols = [Col("orden", "Orden", "texto", 0.55), Col("fecha", "Fecha", "fecha", 0.8),
            Col("cod", "Código", "codigo", 1.5), Col("descripcion", "Descripción", "texto", 2.1),
            Col("maquina", "Máquina", "texto", 1.8), Col("urgencia", "Urgencia", "texto", 0.75),
            Col("sugerido", "Sugerido", "entero", 0.7, True), Col("cantidad", "Cantidad", "entero", 0.7, True),
            Col("fob", "FOB unit.", "usd", 0.75), Col("total", "Total US$", "usd", 0.9, True),
            Col("estado", "Estado", "texto", 0.8), Col("nota", "Nota", "texto", 1.4)]
    for f in filas:
        f["orden"] = f"#{f['orden']}"
    etiqueta = {"aprobado": "Solo líneas aprobadas", "decidido": "Aprobadas y pendientes",
                "todo": "Todo lo sugerido y lo decidido"}[estado]
    r = Reporte("orden", TIPOS["orden"], desde, hasta, cols, filas, filtros=[etiqueta])
    total = sum(f["total"] or 0 for f in filas)
    r.kpis = [("Órdenes", num(len(corridas))), ("Líneas", num(len(filas))),
              ("Unidades", num(sum(f["cantidad"] or 0 for f in filas))), ("Total FOB", usd(total))]
    if len(corridas) >= 2:
        por = {}
        for f in filas:
            por[f["orden"]] = por.get(f["orden"], 0) + (f["total"] or 0)
        r.grafico = {"titulo": "US$ por orden", "formato": "usd", "etiquetas": [f"#{c.id}" for c in corridas],
                     "valores": [round(por.get(f"#{c.id}", 0), 2) for c in corridas]}
    if not corridas:
        r.notas.append("No se generaron órdenes en este período.")
    return r


def rep_decisiones(db: Session, desde: date, hasta: date) -> Reporte:
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    filas = []
    for a in db.query(Ajuste).order_by(Ajuste.actualizado):
        if not _en_rango(a.actualizado, desde, hasta):
            continue
        q = a.cantidad if a.cantidad is not None else a.sugerido
        filas.append({"cuando": instante_local(a.actualizado), "usuario": nombres.get(a.usuario_id, ""),
                      "orden": f"#{a.corrida_id}", "cod": a.cod, "descripcion": a.nom or "",
                      "sugerido": a.sugerido, "cantidad": q, "editado": "Sí" if a.cantidad is not None else "",
                      "estado": a.estado.capitalize(), "nota": a.nota})
    cols = [Col("cuando", "Fecha y hora", "fechahora", 1.1), Col("usuario", "Usuario", "texto", 1.0),
            Col("orden", "Orden", "texto", 0.55), Col("cod", "Código", "codigo", 1.5),
            Col("descripcion", "Descripción", "texto", 2.1), Col("sugerido", "Sugerido", "entero", 0.7),
            Col("cantidad", "Cantidad", "entero", 0.7), Col("editado", "Editada", "texto", 0.6),
            Col("estado", "Estado", "texto", 0.8), Col("nota", "Nota", "texto", 2.0)]
    r = Reporte("decisiones", TIPOS["decisiones"], desde, hasta, cols, filas)
    r.kpis = [("Decisiones", num(len(filas))),
              ("Aprobadas", num(sum(1 for f in filas if f["estado"] == "Aprobado"))),
              ("Descartadas", num(sum(1 for f in filas if f["estado"] == "Descartado"))),
              ("Personas", num(len({f['usuario'] for f in filas if f['usuario']})))]
    if filas:
        et, va = _por_bloques([f["cuando"].date() for f in filas], [1] * len(filas), desde, hasta)
        if len(et) >= 2:
            r.grafico = {"titulo": "Decisiones tomadas", "formato": "u", "etiquetas": et, "valores": va}
    return r


def rep_ventas(db: Session, desde: date, hasta: date) -> Reporte:
    cols = [Col("cod", "Código", "codigo", 1.5), Col("descripcion", "Descripción", "texto", 2.4),
            Col("maquina", "Máquina", "texto", 2.2), Col("unidades", "Unidades", "entero", 0.8, True),
            Col("meses", "Meses con venta", "entero", 0.9), Col("promedio", "Prom. mensual", "decimal", 0.9),
            Col("fob", "FOB unit.", "usd", 0.8), Col("total", "Valor US$", "usd", 0.95, True)]
    r = Reporte("ventas", TIPOS["ventas"], desde, hasta, cols, [])
    try:
        c = R.corrida_vigente(db)
    except Exception:
        r.notas.append("Todavía no hay una corrida terminada.")
        return r
    h = R.historia(c.id)
    p = R.panel(c.id)
    if h.empty or p.empty:
        r.notas.append("La corrida vigente no tiene ventas guardadas.")
        return r
    ini = pd.Timestamp(desde).to_period("M").to_timestamp()
    fin = pd.Timestamp(hasta).to_period("M").to_timestamp()
    ultimo = h["fecha"].max()
    if fin > ultimo:   # el promedio mensual se calcula solo con meses que tienen datos
        r.notas.append(f"La planilla de ventas llega hasta {ultimo:%m/%Y}: los meses posteriores no cuentan.")
        fin = ultimo
    if ini > fin:
        r.notas.append("No hay ventas cargadas para este período.")
        return r
    h = h[(h["fecha"] >= ini) & (h["fecha"] <= fin)]
    n_meses = max(1, len(pd.period_range(ini, fin, freq="M")))
    g = h.groupby("cod_articulo").agg(unidades=("ventas", "sum"), meses=("ventas", lambda s: int((s > 0).sum())))
    g = g[g["unidades"] > 0].join(p.set_index("cod_articulo")[["nom_articulo", "maquina", "Fob"]], how="left")
    g = g.sort_values("unidades", ascending=False)
    for cod, x in g.iterrows():
        fob = x["Fob"] if x["Fob"] == x["Fob"] else None
        r.filas.append({"cod": cod, "descripcion": x["nom_articulo"] if isinstance(x["nom_articulo"], str) else "",
                        "maquina": x["maquina"] if isinstance(x["maquina"], str) else "",
                        "unidades": float(x["unidades"]), "meses": int(x["meses"]),
                        "promedio": round(float(x["unidades"]) / n_meses, 1),
                        "fob": fob, "total": round(fob * float(x["unidades"]), 2) if fob is not None else None})
    total_mes = h.groupby("fecha")["ventas"].sum().sort_index()
    meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
    if len(total_mes) >= 2:
        r.grafico = {"titulo": "Unidades vendidas por mes", "formato": "u",
                     "etiquetas": [f"{meses[d.month - 1]} {d:%y}" for d in total_mes.index],
                     "valores": total_mes.round(1).tolist()}
    r.kpis = [("Códigos con venta", num(len(r.filas))), ("Unidades", num(sum(f["unidades"] for f in r.filas))),
              ("Valor FOB", usd(sum(f["total"] or 0 for f in r.filas))), ("Meses", num(n_meses))]
    r.filtros.append(f"Meses de {ini:%m/%Y} a {fin:%m/%Y}")
    r.notas.append(f"Ventas por mes calendario, de la corrida vigente (datos hasta {c.datos_hasta}). "
                   "El valor usa el FOB actual.")
    return r


def armar(db: Session, tipo: str, desde: date, hasta: date, **op) -> Reporte:
    if tipo == "pedidos":
        return rep_pedidos(db, desde, hasta, op.get("marca"), op.get("clase"))
    if tipo == "orden":
        return rep_orden(db, desde, hasta, op.get("estado") or "aprobado")
    if tipo == "decisiones":
        return rep_decisiones(db, desde, hasta)
    if tipo == "ventas":
        return rep_ventas(db, desde, hasta)
    raise ValueError(tipo)


# ───────────────────────────────────────────────────────────── salidas
def a_json(r: Reporte, max_filas: int = 100) -> dict:
    def val(c, v):
        if isinstance(v, (pd.Timestamp, datetime)):
            return pd.Timestamp(v).isoformat()
        return R.limpiar(v)
    return {"tipo": r.tipo, "titulo": r.titulo, "periodo": r.periodo, "filtros": r.filtros, "notas": r.notas,
            "kpis": [{"label": k, "valor": v} for k, v in r.kpis], "grafico": r.grafico,
            "columnas": [{"clave": c.clave, "titulo": c.titulo, "tipo": c.tipo} for c in r.columnas],
            "filas": [{c.clave: val(c, f.get(c.clave)) for c in r.columnas} for f in r.filas[:max_filas]],
            "total_filas": len(r.filas), "totales": {k: R.limpiar(v) for k, v in r.totales().items()}}


def a_csv(r: Reporte) -> bytes:
    """CSV para Excel en español: separador «;», coma decimal y BOM UTF-8."""
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", quoting=csv.QUOTE_MINIMAL)
    w.writerow([c.titulo for c in r.columnas])
    for f in r.filas:
        fila = []
        for c in r.columnas:
            v = f.get(c.clave)
            if c.tipo in ("entero", "decimal", "usd") and v is not None and v == v:
                fila.append(num(v, 0 if c.tipo == "entero" else 2).replace(".", ""))
            else:
                fila.append(celda(c, v))
        w.writerow(fila)
    return ("﻿" + buf.getvalue()).encode("utf-8")


def a_xlsx(r: Reporte) -> bytes:
    from openpyxl import Workbook
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = r.titulo[:31]
    ws.sheet_view.showGridLines = False
    n = len(r.columnas)
    ancho = {"codigo": 24, "texto": 18, "entero": 11, "decimal": 12, "usd": 13, "fecha": 12, "fechahora": 17}
    for i, c in enumerate(r.columnas, start=1):
        w = ancho.get(c.tipo, 14)
        if c.clave in ("descripcion", "maquina", "observaciones", "nota"):
            w = 36
        ws.column_dimensions[get_column_letter(i)].width = w
    logo = RECURSOS / "simbolo.png"
    if logo.exists():
        img = XLImage(str(logo))
        img.width = img.height = 64
        ws.add_image(img, "A1")
    ws.row_dimensions[1].height = 26
    ws.row_dimensions[2].height = 18
    ws.row_dimensions[3].height = 18
    col_txt = 2 if n > 1 else 1
    ws.cell(row=1, column=col_txt, value=r.titulo).font = Font(size=16, bold=True, color="17171A")
    ws.cell(row=2, column=col_txt, value=r.periodo + ("  ·  " + "  ·  ".join(r.filtros) if r.filtros else "")) \
        .font = Font(size=10, color="55555E")
    ws.cell(row=3, column=col_txt, value=f"INGCO · Sistema de compras  ·  Generado el {r.generado:%d/%m/%Y %H:%M}"
                                         + (f" por {r.por}" if r.por else "")).font = Font(size=9, color="8B8B94")
    # Indicadores
    fila_k = 5
    for i, (k, v) in enumerate(r.kpis):
        col = 1 + i * 2
        if col > max(n, 2):
            break
        a = ws.cell(row=fila_k, column=col, value=k.upper())
        a.font = Font(size=8, bold=True, color="8B8B94")
        b = ws.cell(row=fila_k + 1, column=col, value=v)
        b.font = Font(size=13, bold=True, color="17171A")
    naranja = "F59B13"
    for col in range(1, n + 1):
        ws.cell(row=fila_k + 2, column=col).border = Border(bottom=Side(style="medium", color=naranja))
    enc = fila_k + 4
    head_fill = PatternFill("solid", fgColor="2B3035")
    for i, c in enumerate(r.columnas, start=1):
        x = ws.cell(row=enc, column=i, value=c.titulo)
        x.font, x.fill = Font(bold=True, color="FFFFFF", size=10), head_fill
        x.alignment = Alignment(vertical="center", horizontal="right" if c.tipo in ("entero", "decimal", "usd") else "left")
    ws.row_dimensions[enc].height = 22
    zebra = PatternFill("solid", fgColor="FAFAFA")
    linea = Border(bottom=Side(style="thin", color="ECECEF"))
    formatos = {"entero": "#,##0", "decimal": "#,##0.0", "usd": "#,##0.00", "fecha": "DD/MM/YYYY",
                "fechahora": "DD/MM/YYYY HH:MM"}
    for j, f in enumerate(r.filas):
        rr = enc + 1 + j
        for i, c in enumerate(r.columnas, start=1):
            v = f.get(c.clave)
            if c.tipo in ("fecha", "fechahora") and v:
                v = pd.Timestamp(v).to_pydatetime()
            if isinstance(v, float) and v != v:
                v = None
            x = ws.cell(row=rr, column=i, value=v)
            x.border = linea
            if c.tipo in formatos:
                x.number_format = formatos[c.tipo]
            if c.tipo == "codigo":
                x.font = Font(name="Consolas", size=10)
            if j % 2 == 1:
                x.fill = zebra
    ultima = enc + len(r.filas)
    if r.filas:
        tot = ultima + 1
        ws.cell(row=tot, column=1, value="TOTAL").font = Font(bold=True)
        for i, c in enumerate(r.columnas, start=1):
            if c.total:
                L = get_column_letter(i)
                x = ws.cell(row=tot, column=i, value=f"=SUM({L}{enc + 1}:{L}{ultima})")
                x.font = Font(bold=True)
                x.number_format = formatos.get(c.tipo, "General")
            ws.cell(row=tot, column=i).border = Border(top=Side(style="medium", color=naranja))
        ws.auto_filter.ref = f"A{enc}:{get_column_letter(n)}{ultima}"
    else:
        ws.cell(row=enc + 1, column=1, value="No hay datos en el período elegido.").font = Font(italic=True, color="8B8B94")
    ws.freeze_panes = ws.cell(row=enc + 1, column=1)
    nota_fila = ultima + 3
    for k, t in enumerate(r.notas):
        ws.cell(row=nota_fila + k, column=1, value=t).font = Font(size=9, color="8B8B94")
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = f"{enc}:{enc}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def a_pdf(r: Reporte) -> bytes:
    from .reporte_pdf import generar
    return generar(r)
