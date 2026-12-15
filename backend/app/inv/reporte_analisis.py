"""
Reporte del Análisis de insumos, en PDF y en Excel.

Sale del mismo cálculo que la pestaña (`/insumos/analisis`), así que dice lo
mismo que la pantalla: valor del stock, consumo a costo FIFO, compras, el puente
del valor, lo más importante del período, categorías, productos, precios de
compra, lo que hay que reponer, el stock sin salidas, quién retira y las
solicitudes.

Los insumos no se venden: todos los importes son a costo de compra (en dólares)
y nunca se habla de ganancias ni de márgenes.

El PDF usa el mismo diseño que los demás reportes del sistema (A4 apaisado, el
símbolo INGCO, fuentes Geist, «Página X de Y»).
"""
from __future__ import annotations

import io
import math
from dataclasses import dataclass
from datetime import date, datetime, timezone
from types import SimpleNamespace

from reportlab.graphics import renderPDF
from reportlab.graphics.shapes import (
    Circle,
    Drawing,
    Line,
    Polygon,
    PolyLine,
    Rect,
    String,
)
from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import (
    BaseDocTemplate,
    CondPageBreak,
    Flowable,
    Frame,
    KeepTogether,
    LongTable,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

from .. import reporte_pdf as P
from ..fechas import instante_local
from ..reportes import RECURSOS, num
from .analisis import DIAS_REPONER, MESES, texto_rango

# Colores de los datos: los mismos tokens que la pantalla (modo claro)
S1 = HexColor("#257DE0")        # compras / lo que entró
S2 = HexColor("#F47230")        # consumo / lo que salió
TOTAL = HexColor("#C4C4CB")     # totales (valor del stock)
SEQ = [HexColor(x) for x in ("#86B9F2", "#5199E9", "#257DE0", "#1A5FB4", "#0E3D7E")]

ANCHO = P.ANCHO
INTERVALO = {"dia": "día", "semana": "semana", "mes": "mes"}
MAX_PRODUCTOS = 40


@dataclass
class Info:
    por: str = ""
    almacen: str | None = None
    categoria: str | None = None


def nombre_archivo(d: dict, ext: str) -> str:
    return f"analisis-insumos_{d['rango']['desde']}_{d['rango']['hasta']}.{ext}"


# ───────────────────────────────────────────────────────── formato
def usd(v, nd: int | None = None) -> str:
    if v is None:
        return "—"
    v = float(v)
    if nd is None:
        nd = 2 if 0 < abs(v) < 10 else 0
    return ("−" if v < 0 else "") + f"US$ {num(abs(v), nd)}"


def pct(v, nd: int = 0, signo: bool = False) -> str:
    if v is None:
        return "—"
    s = f"{num(abs(v) * 100, nd)}%"
    if signo:
        return ("+" if v > 0 else "−" if v < 0 else "") + s
    return ("−" if v < 0 else "") + s


def _corto(v: float) -> str:
    v = float(v or 0)
    if abs(v) >= 1_000_000:
        return num(v / 1_000_000, 1) + " M"
    if abs(v) >= 10_000:
        return num(v / 1000, 0) + " mil"
    return num(v, 0)


def _fecha(iso: str | None) -> str:
    if not iso:
        return "—"
    d = date.fromisoformat(iso[:10])
    return f"{d:%d/%m/%Y}"


def _etiqueta(iso: str, gran: str) -> str:
    d = date.fromisoformat(iso)
    if gran == "mes":
        return f"{MESES[d.month - 1]} {d:%y}"
    if gran == "semana":
        return f"sem {d:%d/%m}"
    return f"{d:%d/%m}"


def _formatear_punto(p: dict) -> str:
    v, f = p.get("valor"), p.get("formato")
    if v is None:
        return p.get("texto") or ""
    if f == "usd":
        return usd(v)
    if f == "pct":
        return pct(v, 1)
    return num(v, 0)


def _redondo(v: float) -> float:
    if v <= 0:
        return 1
    e = 10 ** math.floor(math.log10(v))
    for m in (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10):
        if m * e >= v:
            return m * e
    return 10 * e


def _esc(s) -> str:
    return str(s if s is not None else "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _filtros(info: Info) -> list[str]:
    return [info.almacen or "Todos los almacenes", info.categoria or "Todas las categorías",
            "Importes a costo de compra (FIFO), en dólares"]


# ───────────────────────────────────────────────────────── estilos de texto
def _st(nombre, **kw) -> ParagraphStyle:
    base = {"fontName": P.F, "fontSize": 7.6, "leading": 9.6, "textColor": P.INK, "alignment": TA_LEFT}
    base.update(kw)
    return ParagraphStyle(nombre, **base)


# ───────────────────────────────────────────────────────── flowables
class Encabezado(Flowable):
    """Portada compacta: símbolo completo, título, período, filtros y datos de emisión."""
    alto = 100

    def __init__(self, d: dict, info: Info, generado: datetime):
        super().__init__()
        self.d, self.info, self.generado = d, info, generado

    def wrap(self, aw, ah):
        return ANCHO, self.alto

    def draw(self):
        c, d = self.canv, self.d
        logo = P._img("simbolo-completo.png")
        x = 0
        if logo:
            iw, ih = logo.getSize()
            h = 94
            w = h * iw / ih
            c.drawImage(logo, 0, self.alto - h - 1, w, h, mask="auto")
            x = w + 24
        top = self.alto - 8
        c.setFillColor(P.NARANJA_OSC)
        c.setFont(P.F_SEMI, 7.5)
        c.drawString(x, top - 6, "REPORTE  ·  INGCO SISTEMA DE COMPRAS  ·  INSUMOS", charSpace=0.9)
        c.setFillColor(P.INK)
        c.setFont(P.F_SEMI, 25)
        c.drawString(x, top - 36, "Análisis de insumos")
        r = d["rango"]
        c.setFillColor(P.INK2)
        c.setFont(P.F, 11.5)
        c.drawString(x, top - 55, f"Del {_fecha(r['desde'])} al {_fecha(r['hasta'])}  ·  {num(r['dias'])} días")
        c.setFillColor(P.INK3)
        c.setFont(P.F, 8.5)
        c.drawString(x, top - 71, "  ·  ".join(_filtros(self.info)))
        filas = [("GENERADO", f"{self.generado:%d/%m/%Y  %H:%M}")]
        if self.info.por:
            filas.append(("POR", self.info.por))
        filas.append(("PRODUCTOS", num(d["kpis"]["productos"])))
        y = top - 6
        for etq, val in filas:
            c.setFillColor(P.INK3)
            c.setFont(P.F_SEMI, 6.8)
            c.drawRightString(ANCHO, y, etq)
            c.setFillColor(P.INK)
            c.setFont(P.F_MED, 10)
            c.drawRightString(ANCHO, y - 12.5, val)
            y -= 28
        c.setStrokeColor(P.BORDE)
        c.setLineWidth(0.6)
        c.line(0, 0.5, ANCHO, 0.5)
        c.setFillColor(P.NARANJA)
        c.roundRect(0, -0.6, 56, 2.6, 1.3, stroke=0, fill=1)


class Indicadores(Flowable):
    """Cuatro indicadores con su comparación; el último, oscuro (como en los demás reportes)."""
    alto = 68

    def __init__(self, kpis: list[tuple[str, str, str]]):
        super().__init__()
        self.kpis = kpis[:4]

    def wrap(self, aw, ah):
        return ANCHO, self.alto

    def draw(self):
        c, n = self.canv, len(self.kpis)
        gap = 10
        w = (ANCHO - gap * (n - 1)) / n
        for i, (etq, val, pie) in enumerate(self.kpis):
            x = i * (w + gap)
            oscuro = i == n - 1
            c.setFillColor(P.GRIS_MARCA if oscuro else P.SUAVE)
            c.roundRect(x, 0, w, self.alto, 9, stroke=0, fill=1)
            if oscuro:
                c.setFillColor(P.NARANJA)
                c.roundRect(x + 14, self.alto - 17, 14, 3, 1.5, stroke=0, fill=1)
            c.setFillColor(P.GRIS_MARCA_2 if oscuro else P.INK3)
            c.setFont(P.F_SEMI, 7)
            c.drawString(x + 14 + (20 if oscuro else 0), self.alto - 18, etq.upper(), charSpace=0.6)
            c.setFillColor(white if oscuro else P.INK)
            tam = 20
            while c.stringWidth(val, P.F_SEMI, tam) > w - 28 and tam > 11:
                tam -= 1
            c.setFont(P.F_SEMI, tam)
            c.drawString(x + 14, 25, val)
            c.setFillColor(P.GRIS_MARCA_2 if oscuro else P.INK2)
            c.setFont(P.F, 7.4)
            t = pie
            while t and c.stringWidth(t, P.F, 7.4) > w - 28:
                t = t[:-2] + "…"
            c.drawString(x + 14, 11, t)


class Titulo(Flowable):
    """Título de sección: acento naranja, título y una aclaración corta a la derecha."""

    def __init__(self, texto: str, nota: str = "", ancho: float = ANCHO):
        super().__init__()
        self.texto, self.nota, self.ancho = texto, nota, ancho

    def wrap(self, aw, ah):
        return self.ancho, 24

    def draw(self):
        c = self.canv
        c.setFillColor(P.NARANJA)
        c.roundRect(0, 9, 3, 11, 1.5, stroke=0, fill=1)
        c.setFillColor(P.INK)
        c.setFont(P.F_SEMI, 11.5)
        c.drawString(10, 10.5, self.texto)
        if self.nota:
            c.setFillColor(P.INK3)
            c.setFont(P.F, 7.6)
            c.drawRightString(self.ancho, 11, self.nota)


class Destacados(Flowable):
    """«Lo más importante del período»: los puntos del resumen como tarjetas en dos columnas."""

    def __init__(self, puntos: list[dict], ancho: float, alto_max: float):
        super().__init__()
        self.puntos, self.ancho = puntos[:10], ancho
        filas = max(1, math.ceil(len(self.puntos) / 2))
        self.gap = 6
        self.h = min(64.0, (alto_max - self.gap * (filas - 1)) / filas)
        self.alto = filas * self.h + self.gap * (filas - 1)

    def wrap(self, aw, ah):
        return self.ancho, self.alto if self.puntos else 0

    def draw(self):
        c, h, gap = self.canv, self.h, self.gap
        w = (self.ancho - gap) / 2
        st_pie = _st("pie", fontSize=7.4, leading=9, textColor=P.INK2)
        for i, p in enumerate(self.puntos):
            fila, col = divmod(i, 2)
            x = col * (w + gap)
            y = self.alto - (fila + 1) * h - fila * gap
            c.setFillColor(P.SUAVE)
            c.roundRect(x, y, w, h, 8, stroke=0, fill=1)
            color = S1 if p.get("tono") == "sube" else S2 if p.get("tono") == "baja" else P.NARANJA
            c.setFillColor(color)
            c.roundRect(x + 14, y + h - 14.5, 12, 2.6, 1.3, stroke=0, fill=1)
            c.setFillColor(P.INK3)
            c.setFont(P.F_SEMI, 6.6)
            c.drawString(x + 32, y + h - 15, p["rotulo"].upper(), charSpace=0.5)
            valor = _formatear_punto(p)
            tam = 14.5 if p.get("valor") is not None else 12
            while c.stringWidth(valor, P.F_SEMI, tam) > w - 28 and tam > 8:
                tam -= 0.5
            c.setFillColor(P.INK)
            c.setFont(P.F_SEMI, tam)
            c.drawString(x + 14, y + h - 32, valor)
            texto = " ".join(str(p.get("pie") or "").split())
            lineas = max(1, int((h - 38) // st_pie.leading))
            par = Paragraph(_esc(texto), st_pie)
            _, ph = par.wrap(w - 28, h)
            while ph > lineas * st_pie.leading + 0.5 and len(texto) > 8:   # recorta a lo que entra
                texto = texto[: int(len(texto) * 0.94)].rstrip(" ·,")
                par = Paragraph(_esc(texto + "…"), st_pie)
                _, ph = par.wrap(w - 28, h)
            par.drawOn(c, x + 14, y + h - 37 - ph)


class Lienzo(Flowable):
    """Un gráfico (Drawing) dentro de una tarjeta suave con título y leyenda."""

    def __init__(self, titulo: str, dibujo: Drawing, ancho: float, alto: float,
                 leyenda: list[tuple[str, object, bool]] | None = None, nota: str = ""):
        super().__init__()
        self.titulo, self.dibujo, self.ancho, self.alto = titulo, dibujo, ancho, alto
        self.leyenda, self.nota = leyenda or [], nota

    def wrap(self, aw, ah):
        return self.ancho, self.alto

    def draw(self):
        c = self.canv
        c.setFillColor(P.SUAVE)
        c.roundRect(0, 0, self.ancho, self.alto, 10, stroke=0, fill=1)
        c.setFillColor(P.INK)
        c.setFont(P.F_SEMI, 9.5)
        c.drawString(16, self.alto - 22, self.titulo)
        x = self.ancho - 16
        for texto, color, punteado in reversed(self.leyenda):
            c.setFont(P.F, 7.4)
            tw = c.stringWidth(texto, P.F, 7.4)
            c.setFillColor(P.INK2)
            c.drawRightString(x, self.alto - 21.5, texto)
            x -= tw + 6
            if punteado:
                c.setStrokeColor(color)
                c.setLineWidth(1.6)
                c.setDash(2.5, 2)
                c.line(x - 12, self.alto - 19, x, self.alto - 19)
                c.setDash()
                x -= 12 + 12
            else:
                c.setFillColor(color)
                c.roundRect(x - 8, self.alto - 23, 8, 8, 2, stroke=0, fill=1)
                x -= 8 + 12
        if self.nota:
            c.setFillColor(P.INK3)
            c.setFont(P.F, 7)
            c.drawString(16, 8, self.nota)
        renderPDF.draw(self.dibujo, c, 16, 18 if self.nota else 10)


# ───────────────────────────────────────────────────────── gráficos
def _ejes(d: Drawing, izq: float, abajo: float, pw: float, ph: float, vmin: float, vmax: float, fmt=_corto):
    for k in range(5):
        v = vmin + (vmax - vmin) * k / 4
        y = abajo + ph * k / 4
        cero = abs(v) < 1e-9
        d.add(Line(izq, y, izq + pw, y, strokeColor=HexColor("#C6C6CC") if cero else P.BORDE,
                   strokeWidth=0.7 if cero else 0.5))
        d.add(String(izq - 6, y - 2.5, fmt(v), fontName=P.F, fontSize=6.5, fillColor=P.INK3, textAnchor="end"))


def _barra(d: Drawing, x: float, y0: float, w: float, h: float, color, arriba: bool = True):
    """Columna con las puntas redondeadas del lado del dato y recta sobre la base."""
    if h <= 0.2:
        return
    r = min(2.4, w / 2, h / 2)
    d.add(Rect(x, y0, w, h, rx=r, ry=r, fillColor=color, strokeColor=None))
    if arriba:
        d.add(Rect(x, y0, w, min(h, r), fillColor=color, strokeColor=None))
    else:
        d.add(Rect(x, y0 + h - min(h, r), w, min(h, r), fillColor=color, strokeColor=None))


def puente(datos: dict, w: float, h: float) -> Drawing:
    """Cascada del valor: inicio + lo que entró − lo que salió = fin."""
    pasos = [p for p in datos["puente"] if p["tipo"] == "total" or abs(p["valor"]) >= 0.005]
    d = Drawing(w, h)
    izq, abajo, arriba = 46, 30, 16
    pw, ph = w - izq - 4, h - abajo - arriba
    acum, tramos = 0.0, []
    for p in pasos:
        if p["tipo"] == "total":
            tramos.append((0.0, p["valor"], p))
            acum = p["valor"]
        else:
            tramos.append((acum, acum + p["valor"], p))
            acum += p["valor"]
    vmax = _redondo(max([max(a, b) for a, b, _ in tramos] + [1]))
    vmin = min([min(a, b) for a, b, _ in tramos] + [0])
    vmin = -_redondo(-vmin) if vmin < 0 else 0
    _ejes(d, izq, abajo, pw, ph, vmin, vmax, lambda v: ("US$ " if v else "") + _corto(v))
    y = lambda v: abajo + ph * (v - vmin) / (vmax - vmin)
    n = len(tramos)
    slot = pw / n
    bw = min(46, slot * 0.58)
    cortos = {"inicio": "Al inicio", "compras": "Compras", "altas": "Productos nuevos", "ajustes": "Ajustes",
              "consumo": "Consumo", "bajas": "Eliminados", "fin": "Al final"}
    for i, (a, b, p) in enumerate(tramos):
        x = izq + i * slot + (slot - bw) / 2
        if p["tipo"] == "total":
            color = TOTAL
        else:
            color = S1 if b >= a else S2
        lo, hi = min(a, b), max(a, b)
        _barra(d, x, y(lo), bw, y(hi) - y(lo), color, arriba=p["tipo"] == "total" or b >= a)
        if i < n - 1:
            d.add(Line(x + bw, y(b), x + slot, y(b), strokeColor=P.INK3, strokeWidth=0.5, strokeDashArray=[1.5, 1.5]))
        etiqueta = usd(p["valor"]) if p["tipo"] == "total" else ("+" if p["valor"] > 0 else "−") + usd(abs(p["valor"]))
        d.add(String(x + bw / 2, y(hi) + 4, etiqueta, fontName=P.F_MED, fontSize=6.8 if n <= 4 else 6.2,
                     fillColor=P.INK2, textAnchor="middle"))
        d.add(String(x + bw / 2, abajo - 11, cortos.get(p["id"], p["label"])[:18], fontName=P.F, fontSize=6.6,
                     fillColor=P.INK3, textAnchor="middle"))
    return d


def columnas_dobles(datos: dict, w: float, h: float) -> Drawing:
    serie, gran = datos["serie"], datos["rango"]["granularidad"]
    d = Drawing(w, h)
    izq, abajo, arriba = 46, 16, 10
    pw, ph = w - izq - 4, h - abajo - arriba
    vmax = _redondo(max([max(p["compras"], p["consumo"]) for p in serie] + [1]))
    _ejes(d, izq, abajo, pw, ph, 0, vmax, lambda v: ("US$ " if v else "") + _corto(v))
    n = max(len(serie), 1)
    slot = pw / n
    bw = max(0.8, min(13, slot * 0.36))
    gap = min(2, bw * 0.15)
    paso = max(1, math.ceil(n / 14))
    for i, p in enumerate(serie):
        x0 = izq + i * slot + (slot - 2 * bw - gap) / 2
        _barra(d, x0, abajo, bw, ph * p["compras"] / vmax, S1)
        _barra(d, x0 + bw + gap, abajo, bw, ph * p["consumo"] / vmax, S2)
        if i % paso == 0:
            d.add(String(izq + i * slot + slot / 2, abajo - 10, _etiqueta(p["fecha"], gran), fontName=P.F,
                         fontSize=6.4, fillColor=P.INK3, textAnchor="middle"))
    return d


def linea_valor(datos: dict, w: float, h: float) -> Drawing:
    serie, gran = datos["serie"], datos["rango"]["granularidad"]
    d = Drawing(w, h)
    izq, abajo, arriba = 46, 16, 10
    pw, ph = w - izq - 4, h - abajo - arriba
    vals = [p["valor"] for p in serie] + [p["valor_previo"] for p in serie]
    vmax = _redondo(max(vals + [1]))
    _ejes(d, izq, abajo, pw, ph, 0, vmax, lambda v: ("US$ " if v else "") + _corto(v))
    n = len(serie)
    if not n:
        return d
    xs = [izq + (pw * i / (n - 1) if n > 1 else pw / 2) for i in range(n)]
    y = lambda v: abajo + ph * v / vmax
    if n > 1:
        area = [xs[0], abajo] + [c for i in range(n) for c in (xs[i], y(serie[i]["valor"]))] + [xs[-1], abajo]
        d.add(Polygon(area, fillColor=HexColor("#EAF2FC"), strokeColor=None))
        prev = [c for i in range(n) for c in (xs[i], y(serie[i]["valor_previo"]))]
        d.add(PolyLine(prev, strokeColor=HexColor("#A8A8B0"), strokeWidth=1.3, strokeDashArray=[3, 2.5]))
        d.add(PolyLine([c for i in range(n) for c in (xs[i], y(serie[i]["valor"]))], strokeColor=S1, strokeWidth=2))
    d.add(Circle(xs[-1], y(serie[-1]["valor"]), 3.2, fillColor=S1, strokeColor=white, strokeWidth=1.2))
    rotulo = usd(serie[-1]["valor"])
    tw = stringWidth(rotulo, P.F_SEMI, 7.4)
    ya = y(serie[-1]["valor"])
    yt = ya + 9 if ya + 20 < abajo + ph else ya - 17
    d.add(Rect(xs[-1] - tw - 10, yt - 3, tw + 8, 12, rx=3, ry=3, fillColor=white, strokeColor=P.BORDE, strokeWidth=0.5))
    d.add(String(xs[-1] - 6, yt + 0.5, rotulo, fontName=P.F_SEMI, fontSize=7.4, fillColor=P.INK, textAnchor="end"))
    paso = max(1, math.ceil(n / 14))
    for i, p in enumerate(serie):
        if i % paso == 0:
            d.add(String(xs[i], abajo - 10, _etiqueta(p["fecha"], gran), fontName=P.F, fontSize=6.4,
                         fillColor=P.INK3, textAnchor="middle"))
    return d


def columnas_cobertura(datos: dict, w: float, h: float) -> Drawing:
    bins = datos["cobertura"]
    d = Drawing(w, h)
    izq, abajo, arriba = 30, 16, 12
    pw, ph = w - izq - 4, h - abajo - arriba
    vmax = _redondo(max([b["productos"] for b in bins] + [1]))
    _ejes(d, izq, abajo, pw, ph, 0, vmax, lambda v: num(v))
    n = len(bins)
    slot = pw / n
    bw = min(34, slot * 0.6)
    for i, b in enumerate(bins):
        x = izq + i * slot + (slot - bw) / 2
        alto = ph * b["productos"] / vmax
        color = S2 if b["hasta"] is not None and b["hasta"] <= DIAS_REPONER else SEQ[2]
        _barra(d, x, abajo, bw, alto, color)
        if b["productos"]:
            d.add(String(x + bw / 2, abajo + alto + 3, num(b["productos"]), fontName=P.F_MED, fontSize=6.6,
                         fillColor=P.INK2, textAnchor="middle"))
        et = f"{b['desde']}–{b['hasta']}" if b["hasta"] is not None else f"{b['desde']}+"
        d.add(String(x + bw / 2, abajo - 10, et, fontName=P.F, fontSize=6.5, fillColor=P.INK3, textAnchor="middle"))
    return d


class Medidor(Flowable):
    """Barrita de proporción para las tablas (no es un gráfico de barras: es un medidor)."""

    def __init__(self, v: float, ancho: float = 70):
        super().__init__()
        self.v, self.ancho = max(0.0, min(1.0, v)), ancho

    def wrap(self, aw, ah):
        return self.ancho, 8

    def draw(self):
        c = self.canv
        c.setFillColor(P.LINEA)
        c.roundRect(0, 2, self.ancho - 28, 4, 2, stroke=0, fill=1)
        if self.v > 0:
            c.setFillColor(S2)
            c.roundRect(0, 2, max(4, (self.ancho - 28) * self.v), 4, 2, stroke=0, fill=1)
        c.setFillColor(P.INK2)
        c.setFont(P.F_MED, 7)
        c.drawRightString(self.ancho, 1.5, pct(self.v))


# ───────────────────────────────────────────────────────── tablas
NUM = ("entero", "decimal", "usd", "pct", "dias", "precio")


def tabla(cols: list[tuple[str, str, str, float]], filas: list[dict], total: dict | None = None,
          ancho: float = ANCHO) -> LongTable:
    """cols: (clave, título, tipo, peso). Tipos: texto, codigo, entero, decimal, usd, precio, pct, dias, fecha, medidor."""
    peso = sum(c[3] for c in cols)
    anchos = [ancho * c[3] / peso for c in cols]
    st = _st("t")
    st_cod = _st("c", fontName=P.F_MONO, fontSize=7, leading=9)
    st_h = _st("h", fontName=P.F_SEMI, fontSize=7.2, leading=8.6, textColor=white)
    st_hr = _st("hr", parent=None, fontName=P.F_SEMI, fontSize=7.2, leading=8.6, textColor=white, alignment=TA_RIGHT)
    datos = [[Paragraph(_esc(t), st_hr if tipo in NUM else st_h) for _, t, tipo, _ in cols]]
    estilo = [
        ("BACKGROUND", (0, 0), (-1, 0), P.GRIS_MARCA),
        ("FONT", (0, 1), (-1, -1), P.F, 7.4),
        ("TEXTCOLOR", (0, 1), (-1, -1), P.INK),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 6), ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
        ("TOPPADDING", (0, 1), (-1, -1), 3.4), ("BOTTOMPADDING", (0, 1), (-1, -1), 3.4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("LINEBELOW", (0, 1), (-1, -1), 0.35, P.LINEA),
    ]
    for j, (_, _, tipo, _) in enumerate(cols):
        if tipo in NUM:
            estilo.append(("ALIGN", (j, 1), (j, -1), "RIGHT"))

    def celda(tipo, v, ancho_col):
        if tipo == "medidor":
            return Medidor(v or 0, ancho_col - 10)
        if v is None or v == "":
            return "—" if tipo in NUM or tipo == "fecha" else ""
        if tipo == "entero":
            return num(v, 0)
        if tipo == "decimal":
            return num(v, 1)
        if tipo == "usd":
            return num(v, 2)
        if tipo == "precio":
            return num(v, 2)
        if tipo == "pct":
            return pct(v, 1, signo=True)
        if tipo == "dias":
            return "más de 999" if v > 999 else num(v, 0)
        if tipo == "fecha":
            return _fecha(v)
        if tipo == "codigo":
            return Paragraph(_esc(v), st_cod)
        t = str(v)
        return Paragraph(_esc(t), st) if len(t) > 22 else t

    for i, f in enumerate(filas, start=1):
        datos.append([celda(tipo, f.get(k), anchos[j]) for j, (k, _, tipo, _) in enumerate(cols)])
        if i % 2 == 0:
            estilo.append(("BACKGROUND", (0, i), (-1, i), P.ZEBRA))
    if total:
        datos.append([("TOTAL" if j == 0 else celda(tipo, total[k], anchos[j]) if k in total else "")
                      for j, (k, _, tipo, _) in enumerate(cols)])
        estilo += [("BACKGROUND", (0, -1), (-1, -1), P.NARANJA_LAVADO),
                   ("LINEABOVE", (0, -1), (-1, -1), 1.1, P.NARANJA),
                   ("FONT", (0, -1), (-1, -1), P.F_SEMI, 7.6),
                   ("TOPPADDING", (0, -1), (-1, -1), 5.5), ("BOTTOMPADDING", (0, -1), (-1, -1), 5.5)]
    t = LongTable(datos, colWidths=anchos, repeatRows=1)
    t.setStyle(TableStyle(estilo))
    return t


def _vacio(texto: str) -> Paragraph:
    return Paragraph(_esc(texto), _st("v", fontSize=8.5, textColor=P.INK3))


# ───────────────────────────────────────────────────────── contenido
def _cambio(actual: float, antes: float, sufijo: str = "que el período anterior") -> str:
    if antes <= 0.5:
        return "Sin datos del período anterior" if actual > 0.5 else "Sin movimiento"
    c = actual / antes - 1
    if abs(c) < 0.005:
        return f"Igual {sufijo}"
    return f"{pct(c, 0, signo=True)} {sufijo}"


def _kpis(d: dict) -> list[tuple[str, str, str]]:
    k, prev = d["kpis"], d["previo"]
    dif = k["valor_fin"] - k["valor_inicio"]
    valor_pie = (f"{'+' if dif >= 0 else '−'}{usd(abs(dif))} desde el inicio del período"
                 if abs(dif) >= 0.5 else "Igual que al inicio del período")
    rot = k.get("rotacion_anual")
    dias_inv = k.get("dias_inventario")
    return [
        ("Valor del stock", usd(k["valor_fin"]), valor_pie),
        ("Consumo (costo FIFO)", usd(k["consumo"]), _cambio(k["consumo"], prev["consumo"])),
        ("Compras", usd(k["compras"] + k["altas"]), _cambio(k["compras"] + k["altas"], prev["compras"] + prev["altas"])),
        ("Rotación anual", f"{num(rot, 1)} veces" if rot is not None else "—",
         f"El stock alcanza para {num(dias_inv)} días" if dias_inv is not None else "Sin consumo en el período"),
    ]


def _notas(d: dict) -> list[str]:
    cal = d.get("calidad") or {}
    out = [
        ("Los insumos no se venden: todos los importes son a costo de compra, en dólares. No hay ventas, ganancias "
         "ni márgenes."),
        ("Costo FIFO: cada compra entra con su propio precio y cada salida consume primero lo que entró antes. Así el "
         "consumo y el valor del stock reflejan lo que realmente costó cada unidad, aunque el precio cambie de una "
         "compra a otra. Las unidades sin lote se valúan al costo promedio, igual que en Stock."),
        (f"Período anterior (para comparar): del {_fecha(d['rango']['previo_desde'])} al "
         f"{_fecha(d['rango']['previo_hasta'])}, con la misma cantidad de días."),
    ]
    dif = cal.get("diferencia_stock_hoy")
    if dif is not None and abs(dif) >= 0.5:
        out.append(f"El valor reconstruido difiere en {usd(abs(dif), 2)} del que muestra hoy Stock "
                   "(movimientos viejos sin costo o cargados a mano).")
    if cal.get("ajustes_sin_direccion"):
        out.append(f"{num(cal['ajustes_sin_direccion'])} ajustes de stock no dicen si subieron o bajaron el stock: "
                   "no se tuvieron en cuenta.")
    if cal.get("salidas_sin_stock"):
        out.append(f"{num(cal['salidas_sin_stock'])} salidas se registraron sin stock suficiente en ese momento.")
    return out


def _historia(d: dict, info: Info, generado: datetime) -> list:
    k = d["kpis"]
    r = d["rango"]
    g = r["granularidad"]
    hist: list = [Encabezado(d, info, generado), Spacer(1, 12), Indicadores(_kpis(d)), Spacer(1, 12)]

    # Lo más importante, a lo ancho
    puntos = d.get("resumen") or []
    if puntos:
        hist += [Titulo("Lo más importante del período", "Elegido según los datos del período"), Spacer(1, 2),
                 Destacados(puntos, ANCHO, 306)]

    # Cómo se movió el stock: puente + valor, y compras contra consumo
    hist += [PageBreak(), Titulo("Cómo se movió el stock", f"Por {INTERVALO[g]}"), Spacer(1, 6)]
    izq_w = ANCHO * 0.42
    der_w = ANCHO - izq_w - 12
    fila_graf = Table([[
        Lienzo("Cómo cambió el valor", puente(d, izq_w - 32, 178), izq_w, 214,
               leyenda=[("Valor", TOTAL, False), ("Entró", S1, False), ("Salió", S2, False)]),
        Lienzo("Valor del stock (US$)", linea_valor(d, der_w - 32, 178), der_w, 214,
               leyenda=[("Este período", S1, False), ("Período anterior", HexColor("#A8A8B0"), True)]),
    ]], colWidths=[izq_w + 12, der_w])
    fila_graf.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                   ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    hist += [fila_graf, Spacer(1, 12)]
    if d["serie"]:
        hist.append(Lienzo(f"Compras y consumo por {INTERVALO[g]} (US$)", columnas_dobles(d, ANCHO - 32, 196),
                           ANCHO, 232, leyenda=[("Compras", S1, False), ("Consumo (FIFO)", S2, False)]))

    # Categorías
    cats = [c for c in d["categorias"] if c["consumo"] > 0.005 or c["valor"] > 0.005 or c["compras"] > 0.005]
    total_c = k["consumo"] or 1
    hist += [PageBreak(), Titulo("Consumo por categoría", "Ordenado por lo consumido"), Spacer(1, 6)]
    if cats:
        filas = [{**c, "parte": c["consumo"] / total_c if k["consumo"] > 0 else 0} for c in cats]
        hist.append(tabla([("nombre", "Categoría", "texto", 2.4), ("consumo", "Consumo US$", "usd", 1.1),
                           ("parte", "Parte del consumo", "medidor", 1.6), ("consumo_u", "Unidades", "decimal", 0.9),
                           ("compras", "Compras US$", "usd", 1.1), ("valor", "Valor en stock US$", "usd", 1.2),
                           ("productos", "Productos", "entero", 0.8), ("criticos", "En el mínimo", "entero", 0.9)],
                          filas, total={"consumo": k["consumo"], "compras": sum(c["compras"] for c in cats),
                                        "valor": sum(c["valor"] for c in cats), "consumo_u": k["consumo_u"],
                                        "productos": sum(c["productos"] for c in cats),
                                        "criticos": sum(c["criticos"] for c in cats)}))
    else:
        hist.append(_vacio("No hay productos con movimiento en el período."))

    # ABC + cobertura
    abc = d["abc"]["clases"]
    con = sum(abc[c]["productos"] for c in "ABC")
    hist += [Spacer(1, 14)]
    filas_abc = [{"clase": f"{c}  ·  {('el 80% del consumo', 'el 15% siguiente', 'el 5% restante')[i]}",
                  "productos": abc[c]["productos"], "consumo": abc[c]["consumo"],
                  "parte": (abc[c]["consumo"] / d["abc"]["total"]) if d["abc"]["total"] else 0}
                 for i, c in enumerate("ABC")]
    izq_w = ANCHO * 0.46
    der_w = ANCHO - izq_w - 14
    bloque_abc = [Titulo("Clasificación ABC", f"{num(con)} productos con consumo", ancho=izq_w), Spacer(1, 4),
                  tabla([("clase", "Clase", "texto", 2.2), ("productos", "Productos", "entero", 0.9),
                         ("consumo", "Consumo US$", "usd", 1.1), ("parte", "Parte", "medidor", 1.5)],
                        filas_abc, ancho=izq_w),
                  Spacer(1, 6),
                  Paragraph("Pocos productos (clase A) suelen explicar casi todo el consumo: son los que conviene "
                            "vigilar de cerca.", _st("n", fontSize=7.4, textColor=P.INK3))]
    bloque_cob = [Titulo("Días que alcanza el stock", "Al ritmo de consumo del período", ancho=der_w), Spacer(1, 4),
                  Lienzo("Productos según los días de stock", columnas_cobertura(d, der_w - 32, 112), der_w, 150,
                         leyenda=[(f"Menos de {DIAS_REPONER} días", S2, False), ("Más", SEQ[2], False)])]
    fila = Table([[bloque_abc, bloque_cob]], colWidths=[izq_w + 14, der_w])
    fila.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                              ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    hist.append(KeepTogether(fila))

    # Productos
    prods = [p for p in d["productos"] if p["consumo"] > 0.005]
    nota_p = (f"Los {num(MAX_PRODUCTOS)} de más consumo, de {num(len(prods))}" if len(prods) > MAX_PRODUCTOS
              else f"{num(len(prods))} productos con consumo")
    hist += [PageBreak(), Titulo("Productos más consumidos", nota_p), Spacer(1, 6)]
    if prods:
        hist.append(tabla([("codigo", "Código", "codigo", 1.15), ("descripcion", "Descripción", "texto", 3.0),
                           ("categoria", "Categoría", "texto", 1.3), ("consumo_u", "Consumo (u)", "decimal", 0.9),
                           ("consumo", "Consumo US$", "usd", 1.0), ("costo_salida", "Costo por unidad", "precio", 1.0),
                           ("stock", "Stock", "decimal", 0.7), ("valor", "Valor en stock US$", "usd", 1.1),
                           ("cobertura_dias", "Alcanza (días)", "dias", 0.9), ("clase_abc", "ABC", "texto", 0.45)],
                          prods[:MAX_PRODUCTOS]))
    else:
        hist.append(_vacio("No hubo consumo en el período."))

    # Para reponer (sólo con el stock de hoy)
    if r["hasta"] >= r.get("hoy", r["hasta"]):
        urg = sorted([p for p in d["productos"] if not p["eliminado"] and p["consumo_u"] > 0
                      and (p["critico"] or (p["cobertura_dias"] is not None and p["cobertura_dias"] < DIAS_REPONER))],
                     key=lambda p: (p["cobertura_dias"] or 0, -p["consumo"]))
        if urg:
            filas = [{**p, "diario": p["consumo_u"] / r["dias"]} for p in urg]
            hist += [Spacer(1, 14), CondPageBreak(120),
                     Titulo("Para reponer pronto", f"En el mínimo o con menos de {DIAS_REPONER} días de stock"),
                     Spacer(1, 6),
                     tabla([("codigo", "Código", "codigo", 1.15), ("descripcion", "Descripción", "texto", 3.2),
                            ("categoria", "Categoría", "texto", 1.4), ("stock", "Stock", "decimal", 0.8),
                            ("stock_minimo", "Mínimo", "entero", 0.8), ("diario", "Consumo por día", "decimal", 1.0),
                            ("cobertura_dias", "Alcanza (días)", "dias", 1.0)], filas)]

    # Precios de compra
    con_var = sorted([p for p in d["productos"] if p["variacion_precio"] is not None],
                     key=lambda p: -abs(p["variacion_precio"]))
    hist += [Spacer(1, 14), CondPageBreak(120), Titulo("Precios de compra",
                                                       "Productos comprados más de una vez en el período"),
             Spacer(1, 6)]
    if con_var:
        hist.append(tabla([("codigo", "Código", "codigo", 1.15), ("descripcion", "Descripción", "texto", 3.2),
                           ("compras_con_precio", "Compras", "entero", 0.7), ("precio_primero", "Primer precio", "precio", 1.0),
                           ("precio_ultimo", "Último precio", "precio", 1.0), ("precio_min", "Mínimo", "precio", 0.9),
                           ("precio_max", "Máximo", "precio", 0.9), ("variacion_precio", "Variación", "pct", 0.9)],
                          con_var[:30]))
        if k["variacion_precios"] is not None:
            hist += [Spacer(1, 5), Paragraph(
                f"En conjunto, los precios de compra {'subieron' if k['variacion_precios'] > 0 else 'bajaron'} "
                f"{pct(abs(k['variacion_precios']), 1)} (del primer al último precio, ponderado por lo comprado): "
                f"{num(k['productos_con_suba'])} productos con suba y {num(k['productos_con_baja'])} con baja.",
                _st("n2", fontSize=7.6, textColor=P.INK2))]
    else:
        hist.append(_vacio("Ningún producto se compró más de una vez con precio en este período."))

    # Stock sin salidas
    quietos = sorted([p for p in d["productos"] if not p["eliminado"] and p["stock"] > 0 and p["salidas"] == 0],
                     key=lambda p: -p["valor"])
    if quietos:
        hist += [Spacer(1, 14), CondPageBreak(120),
                 Titulo("Stock sin salidas en el período", f"{usd(k['inmovilizado'])} en {num(len(quietos))} productos"),
                 Spacer(1, 6),
                 tabla([("codigo", "Código", "codigo", 1.15), ("descripcion", "Descripción", "texto", 3.2),
                        ("categoria", "Categoría", "texto", 1.4), ("stock", "Stock", "decimal", 0.8),
                        ("valor", "Valor en stock US$", "usd", 1.1), ("ultima_salida", "Última salida", "fecha", 1.0)],
                       quietos[:25])]

    # Quién retira
    if d["personas"]:
        hist += [Spacer(1, 14), CondPageBreak(110), Titulo("Quién retira", "Salidas del período, a costo FIFO"),
                 Spacer(1, 6),
                 tabla([("usuario", "Persona", "texto", 3.0), ("salidas", "Salidas", "entero", 1.0),
                        ("unidades", "Unidades", "decimal", 1.0), ("productos", "Productos distintos", "entero", 1.2),
                        ("valor", "Consumo US$", "usd", 1.2)], d["personas"][:25])]

    # Solicitudes
    s = d.get("solicitudes")
    if s and s["total"]:
        partes = [f"{num(s['total'])} solicitudes", f"{num(s['recibidas'])} recibidas", f"{num(s['abiertas'])} abiertas"]
        if s["vencidas"]:
            partes.append(f"{num(s['vencidas'])} vencidas")
        if s["ciclo_promedio"] is not None:
            partes.append(f"tardan {num(s['ciclo_promedio'], 1)} días en promedio en llegar")
        if s["desvio"] is not None:
            partes.append(f"lo recibido costó {pct(abs(s['desvio']), 1)} "
                          f"{'más' if s['desvio'] > 0 else 'menos'} que lo estimado")
        alcance = ("Creadas en el período · de todas las categorías y almacenes"
                   if (info.almacen or info.categoria) else "Creadas en el período")
        hist += [Spacer(1, 14), CondPageBreak(110), Titulo("Solicitudes de insumos", alcance),
                 Spacer(1, 4), Paragraph(_esc(" · ".join(partes)), _st("s", fontSize=8, textColor=P.INK2)),
                 Spacer(1, 6),
                 tabla([("proveedor", "Proveedor", "texto", 2.6), ("solicitudes", "Solicitudes", "entero", 1.0),
                        ("recibidas", "Recibidas", "entero", 1.0), ("estimado", "Estimado US$", "usd", 1.1),
                        ("real", "Costo real US$", "usd", 1.1), ("ciclo_promedio", "Días hasta llegar", "decimal", 1.1)],
                       s["por_proveedor"][:25])]

    # Notas
    nota = _st("nota", fontSize=7.4, leading=9.8, textColor=P.INK3)
    hist += [Spacer(1, 16), CondPageBreak(80), Titulo("Cómo se calcula")]
    for t in _notas(d):
        hist += [Spacer(1, 3), Paragraph("·  " + _esc(t), nota)]
    return hist


def pdf(d: dict, info: Info) -> bytes:
    P._fuentes()
    generado = instante_local(datetime.now(timezone.utc)).to_pydatetime()
    r = d["rango"]
    marco = SimpleNamespace(titulo="Análisis de insumos", periodo=f"Del {_fecha(r['desde'])} al {_fecha(r['hasta'])}",
                            generado=generado, por=info.por)
    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=P.PAGINA, leftMargin=P.MARGEN_X, rightMargin=P.MARGEN_X,
                          topMargin=P.MARGEN_SUP, bottomMargin=P.MARGEN_INF,
                          title=f"Análisis de insumos — {texto_rango(date.fromisoformat(r['desde']), date.fromisoformat(r['hasta']))}",
                          author="INGCO Sistema de compras", subject="Análisis de insumos",
                          creator="INGCO Sistema de compras")
    portada = Frame(P.MARGEN_X, P.MARGEN_INF, ANCHO, P.PAGINA[1] - P.MARGEN_INF - 26, id="portada",
                    leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    resto = Frame(P.MARGEN_X, P.MARGEN_INF, ANCHO, P.PAGINA[1] - P.MARGEN_INF - P.MARGEN_SUP, id="resto",
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="primera", frames=[portada], autoNextPageTemplate="siguientes"),
                          PageTemplate(id="siguientes", frames=[resto])])
    doc.build(_historia(d, info, generado), canvasmaker=P._lienzo(marco))
    return buf.getvalue()


# ───────────────────────────────────────────────────────── Excel
def xlsx(d: dict, info: Info) -> bytes:
    from openpyxl import Workbook
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    generado = instante_local(datetime.now(timezone.utc)).to_pydatetime()
    r, k, prev = d["rango"], d["kpis"], d["previo"]
    naranja, oscuro = "F59B13", "2B3035"
    head_fill = PatternFill("solid", fgColor=oscuro)
    zebra = PatternFill("solid", fgColor="FAFAFA")
    linea = Border(bottom=Side(style="thin", color="ECECEF"))
    formatos = {"usd": '"US$" #,##0.00', "precio": '"US$" #,##0.00', "entero": "#,##0", "decimal": "#,##0.0",
                "pct": "0.0%", "dias": "#,##0", "fecha": "DD/MM/YYYY"}
    wb = Workbook()

    def poner(ws, fila, col, v, fmt=None, font=None, fill=None, border=None, align=None):
        x = ws.cell(row=fila, column=col, value=v)
        if isinstance(v, str) and v.startswith("="):
            x.data_type = "s"       # nunca una fórmula: es texto que cargó alguien
        if fmt:
            x.number_format = fmt
        if font:
            x.font = font
        if fill:
            x.fill = fill
        if border:
            x.border = border
        if align:
            x.alignment = align
        return x

    def hoja(ws, titulo: str, cols: list[tuple[str, str, str, int]], filas: list[dict], fila0: int = 1,
             total: dict | None = None):
        for i, (_, _, _, w) in enumerate(cols, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w
        poner(ws, fila0, 1, titulo, font=Font(size=13, bold=True, color="17171A"))
        enc = fila0 + 2
        for i, (_, t, tipo, _) in enumerate(cols, start=1):
            poner(ws, enc, i, t, font=Font(bold=True, color="FFFFFF", size=10), fill=head_fill,
                  align=Alignment(vertical="center", horizontal="right" if tipo in NUM else "left", wrap_text=True))
        ws.row_dimensions[enc].height = 28
        for j, f in enumerate(filas):
            rr = enc + 1 + j
            for i, (clave, _, tipo, _) in enumerate(cols, start=1):
                v = f.get(clave)
                if tipo == "fecha" and v:
                    v = date.fromisoformat(str(v)[:10])
                poner(ws, rr, i, v, fmt=formatos.get(tipo), border=linea, fill=zebra if j % 2 else None,
                      font=Font(name="Consolas", size=10) if tipo == "codigo" else None)
        ultima = enc + len(filas)
        if total and filas:
            for i, (clave, _, tipo, _) in enumerate(cols, start=1):
                v = "TOTAL" if i == 1 else total.get(clave)
                poner(ws, ultima + 1, i, v, fmt=formatos.get(tipo), font=Font(bold=True),
                      border=Border(top=Side(style="medium", color=naranja)))
        if filas:
            ws.auto_filter.ref = f"A{enc}:{get_column_letter(len(cols))}{ultima}"
        else:
            poner(ws, enc + 1, 1, "Sin datos en el período.", font=Font(italic=True, color="8B8B94"))
        ws.freeze_panes = ws.cell(row=enc + 1, column=1)
        ws.sheet_view.showGridLines = False
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True

    # 1. Resumen
    ws = wb.active
    ws.title = "Resumen"
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDE", (34, 18, 18, 14, 70)):
        ws.column_dimensions[col].width = w
    logo = RECURSOS / "simbolo.png"
    if logo.exists():
        img = XLImage(str(logo))
        img.width = img.height = 64
        ws.add_image(img, "A1")
    ws.row_dimensions[1].height = 26
    poner(ws, 1, 2, "Análisis de insumos", font=Font(size=16, bold=True, color="17171A"))
    poner(ws, 2, 2, f"Del {_fecha(r['desde'])} al {_fecha(r['hasta'])}  ·  " + "  ·  ".join(_filtros(info)),
          font=Font(size=10, color="55555E"))
    poner(ws, 3, 2, f"INGCO · Sistema de compras  ·  Generado el {generado:%d/%m/%Y %H:%M}"
          + (f" por {info.por}" if info.por else ""), font=Font(size=9, color="8B8B94"))
    for col in range(1, 6):
        ws.cell(row=4, column=col).border = Border(bottom=Side(style="medium", color=naranja))

    fila = 6
    poner(ws, fila, 1, "Indicadores", font=Font(size=12, bold=True, color="17171A"))
    fila += 1
    for i, t in enumerate(("Indicador", "Este período", "Período anterior", "Cambio"), start=1):
        poner(ws, fila, i, t, font=Font(bold=True, color="FFFFFF"), fill=head_fill,
              align=Alignment(horizontal="left" if i == 1 else "right"))
    indicadores = [
        ("Valor del stock al inicio (US$)", k["valor_inicio"], prev["valor_inicio"], "usd"),
        ("Valor del stock al final (US$)", k["valor_fin"], prev["valor_fin"], "usd"),
        ("Compras (US$)", k["compras"], prev["compras"], "usd"),
        ("Stock inicial de productos nuevos (US$)", k["altas"], prev["altas"], "usd"),
        ("Consumo a costo FIFO (US$)", k["consumo"], prev["consumo"], "usd"),
        ("Unidades compradas", k["compras_u"], prev["compras_u"], "decimal"),
        ("Unidades consumidas", k["consumo_u"], prev["consumo_u"], "decimal"),
        ("Movimientos", k["movimientos"], prev["movimientos"], "entero"),
        ("Rotación anual (veces)", k["rotacion_anual"], prev["rotacion_anual"], "decimal"),
        ("Días que alcanza el stock", k["dias_inventario"], prev["dias_inventario"], "dias"),
    ]
    for nombre, a, b, tipo in indicadores:
        fila += 1
        poner(ws, fila, 1, nombre, border=linea)
        poner(ws, fila, 2, a, fmt=formatos[tipo], border=linea)
        poner(ws, fila, 3, b, fmt=formatos[tipo], border=linea)
        cambio = (a / b - 1) if (a is not None and b not in (None, 0) and abs(b) > 1e-9) else None
        poner(ws, fila, 4, cambio, fmt='+0.0%;-0.0%;0.0%', border=linea)
    fila += 2
    poner(ws, fila, 1, "Lo más importante del período", font=Font(size=12, bold=True, color="17171A"))
    fila += 1
    for i, t in enumerate(("Punto", "Valor", "", "", "Detalle"), start=1):
        poner(ws, fila, i, t, font=Font(bold=True, color="FFFFFF"), fill=head_fill)
    for p in d.get("resumen") or []:
        fila += 1
        poner(ws, fila, 1, p["rotulo"], border=linea, font=Font(bold=True))
        poner(ws, fila, 2, _formatear_punto(p), border=linea)
        ws.merge_cells(start_row=fila, start_column=2, end_row=fila, end_column=4)
        poner(ws, fila, 5, p["pie"], border=linea, align=Alignment(wrap_text=True, vertical="top"))
    fila += 2
    poner(ws, fila, 1, "Cómo cambió el valor del stock", font=Font(size=12, bold=True, color="17171A"))
    fila += 1
    for i, t in enumerate(("Concepto", "US$"), start=1):
        poner(ws, fila, i, t, font=Font(bold=True, color="FFFFFF"), fill=head_fill,
              align=Alignment(horizontal="left" if i == 1 else "right"))
    for p in d["puente"]:
        fila += 1
        poner(ws, fila, 1, p["label"], border=linea, font=Font(bold=p["tipo"] == "total"))
        poner(ws, fila, 2, p["valor"], fmt=formatos["usd"], border=linea, font=Font(bold=p["tipo"] == "total"))
    fila += 2
    for t in _notas(d):
        poner(ws, fila, 1, t, font=Font(size=9, color="8B8B94"))
        fila += 1

    # 2. Por período
    g = INTERVALO[r["granularidad"]]
    hoja(wb.create_sheet("Por período"), f"Compras, consumo y valor por {g}",
         [("fecha", "Desde", "fecha", 12), ("hasta", "Hasta", "fecha", 12), ("compras", "Compras US$", "usd", 15),
          ("consumo", "Consumo FIFO US$", "usd", 16), ("valor", "Valor del stock US$", "usd", 18),
          ("compras_u", "Unidades compradas", "decimal", 14), ("consumo_u", "Unidades consumidas", "decimal", 14),
          ("movimientos", "Movimientos", "entero", 12)], d["serie"])

    # 3. Productos
    filas_p = [{**p, "estado": "Eliminado" if p["eliminado"] else ("En el mínimo" if p["critico"] else "")}
               for p in d["productos"]]
    hoja(wb.create_sheet("Productos"), "Productos",
         [("codigo", "Código", "codigo", 16), ("descripcion", "Descripción", "texto", 40),
          ("categoria", "Categoría", "texto", 18), ("almacen", "Almacén", "texto", 18),
          ("stock", "Stock", "decimal", 10), ("stock_minimo", "Stock mínimo", "entero", 10),
          ("valor", "Valor en stock US$", "usd", 15), ("costo_unitario", "Costo unitario FIFO", "precio", 14),
          ("consumo_u", "Consumo (u)", "decimal", 11), ("consumo", "Consumo US$", "usd", 14),
          ("costo_salida", "Costo por unidad consumida", "precio", 14), ("compras_u", "Compras (u)", "decimal", 11),
          ("compras", "Compras US$", "usd", 14), ("cobertura_dias", "Alcanza (días)", "dias", 11),
          ("precio_primero", "Primer precio", "precio", 12), ("precio_ultimo", "Último precio", "precio", 12),
          ("variacion_precio", "Variación de precio", "pct", 12), ("ultima_salida", "Última salida", "fecha", 12),
          ("clase_abc", "ABC", "texto", 6), ("estado", "Estado", "texto", 13)],
         filas_p, total={"valor": sum(p["valor"] for p in d["productos"]), "consumo": k["consumo"],
                         "compras": sum(p["compras"] for p in d["productos"])})

    # 4. Categorías
    hoja(wb.create_sheet("Categorías"), "Por categoría",
         [("nombre", "Categoría", "texto", 26), ("consumo", "Consumo US$", "usd", 15),
          ("consumo_u", "Unidades consumidas", "decimal", 14), ("compras", "Compras US$", "usd", 15),
          ("valor", "Valor en stock US$", "usd", 17), ("productos", "Productos", "entero", 11),
          ("criticos", "En el mínimo", "entero", 12)], d["categorias"],
         total={"consumo": k["consumo"], "compras": sum(c["compras"] for c in d["categorias"]),
                "valor": sum(c["valor"] for c in d["categorias"])})

    # 5. Quién retira
    hoja(wb.create_sheet("Quién retira"), "Quién retira",
         [("usuario", "Persona", "texto", 34), ("salidas", "Salidas", "entero", 10), ("unidades", "Unidades", "decimal", 11),
          ("productos", "Productos distintos", "entero", 14), ("valor", "Consumo US$", "usd", 15)], d["personas"])

    # 6. Solicitudes
    s = d.get("solicitudes") or {}
    hoja(wb.create_sheet("Solicitudes"), "Solicitudes de insumos por proveedor",
         [("proveedor", "Proveedor", "texto", 28), ("solicitudes", "Solicitudes", "entero", 12),
          ("recibidas", "Recibidas", "entero", 11), ("estimado", "Estimado US$", "usd", 15),
          ("real", "Costo real US$", "usd", 15), ("ciclo_promedio", "Días hasta llegar", "decimal", 14)],
         s.get("por_proveedor") or [])

    wb.properties.title = "Análisis de insumos"
    wb.properties.creator = "INGCO Sistema de compras"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
