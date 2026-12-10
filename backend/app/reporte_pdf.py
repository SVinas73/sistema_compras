"""
PDF de los reportes (reportlab): A4 apaisado, con el símbolo INGCO.

Primera hoja: encabezado con el símbolo completo, título y período; fila de
indicadores; un gráfico de columnas; y la tabla. Las hojas siguientes llevan
un encabezado chico (engranaje + título) y todas un pie con «Página X de Y».
"""
from __future__ import annotations

import io
import math

from reportlab.graphics import renderPDF
from reportlab.graphics.shapes import Drawing, Line, Rect, String
from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import (BaseDocTemplate, Flowable, Frame, LongTable, PageTemplate, Paragraph,
                                Spacer, TableStyle)

from .reportes import MAX_FILAS_PDF, RECURSOS, Col, Reporte, celda, num

# ── paleta (la del sistema: neutros + naranja del símbolo) ──
INK = HexColor("#17171A")
INK2 = HexColor("#55555E")
INK3 = HexColor("#8B8B94")
BORDE = HexColor("#E6E6E9")
LINEA = HexColor("#ECECEF")
SUAVE = HexColor("#F7F7F8")
ZEBRA = HexColor("#FAFAFB")
NARANJA = HexColor("#F59B13")
NARANJA_OSC = HexColor("#A85A04")
NARANJA_LAVADO = HexColor("#FFF6E8")
GRIS_MARCA = HexColor("#2B3035")
GRIS_MARCA_2 = HexColor("#B9BFC5")
ESTADO = {"Aprobado": HexColor("#0A7D1C"), "Descartado": HexColor("#C2393A"), "Pendiente": INK3}
URGENCIA = {"Critico": HexColor("#C2393A"), "Alto": HexColor("#C25E12"), "Medio": HexColor("#9A6B00"),
            "Bajo": INK3}

PAGINA = landscape(A4)
MARGEN_X, MARGEN_SUP, MARGEN_INF = 34, 46, 42
ANCHO = PAGINA[0] - 2 * MARGEN_X

_FUENTES = False
F, F_MED, F_SEMI, F_BOLD, F_MONO = "Helvetica", "Helvetica", "Helvetica-Bold", "Helvetica-Bold", "Courier"


def _fuentes():
    global _FUENTES, F, F_MED, F_SEMI, F_BOLD, F_MONO
    if _FUENTES:
        return
    _FUENTES = True
    d = RECURSOS / "fuentes"
    try:
        for nombre, archivo in (("Geist", "Geist-Regular.ttf"), ("Geist-Medium", "Geist-Medium.ttf"),
                                ("Geist-SemiBold", "Geist-SemiBold.ttf"), ("Geist-Bold", "Geist-Bold.ttf"),
                                ("GeistMono", "GeistMono-Regular.ttf")):
            pdfmetrics.registerFont(TTFont(nombre, str(d / archivo)))
        F, F_MED, F_SEMI, F_BOLD, F_MONO = "Geist", "Geist-Medium", "Geist-SemiBold", "Geist-Bold", "GeistMono"
    except Exception:   # sin las fuentes, Helvetica (el PDF sale igual)
        pass


def _img(nombre: str):
    p = RECURSOS / nombre
    return ImageReader(str(p)) if p.exists() else None


# ───────────────────────────────────────────────────────── flowables
class Encabezado(Flowable):
    """Portada compacta: símbolo completo, título, período y datos de emisión."""
    alto = 100

    def __init__(self, r: Reporte):
        super().__init__()
        self.r = r

    def wrap(self, aw, ah):
        return ANCHO, self.alto

    def draw(self):
        c, r = self.canv, self.r
        logo = _img("simbolo-completo.png")
        x_txt = 0
        if logo:
            iw, ih = logo.getSize()
            h = 94
            w = h * iw / ih
            c.drawImage(logo, 0, self.alto - h - 1, w, h, mask="auto")
            x_txt = w + 24
        top = self.alto - 8
        c.setFillColor(NARANJA_OSC)
        c.setFont(F_SEMI, 7.5)
        c.drawString(x_txt, top - 6, "REPORTE  ·  INGCO SISTEMA DE COMPRAS", charSpace=0.9)
        c.setFillColor(INK)
        c.setFont(F_SEMI, 25)
        c.drawString(x_txt, top - 36, r.titulo)
        c.setFillColor(INK2)
        c.setFont(F, 11.5)
        c.drawString(x_txt, top - 55, r.periodo)
        if r.filtros:
            c.setFillColor(INK3)
            c.setFont(F, 8.5)
            c.drawString(x_txt, top - 71, "  ·  ".join(r.filtros))
        # Datos de emisión (derecha)
        c.setFont(F, 7.5)
        filas = [("GENERADO", f"{r.generado:%d/%m/%Y  %H:%M}")]
        if r.por:
            filas.append(("POR", r.por))
        filas.append(("REGISTROS", num(len(r.filas))))
        y = top - 6
        for etq, val in filas:
            c.setFillColor(INK3)
            c.setFont(F_SEMI, 6.8)
            c.drawRightString(ANCHO, y, etq)
            c.setFillColor(INK)
            c.setFont(F_MED, 10)
            c.drawRightString(ANCHO, y - 12.5, val)
            y -= 28
        # Filete: línea fina + acento naranja
        c.setStrokeColor(BORDE)
        c.setLineWidth(0.6)
        c.line(0, 0.5, ANCHO, 0.5)
        c.setFillColor(NARANJA)
        c.roundRect(0, -0.6, 56, 2.6, 1.3, stroke=0, fill=1)


class Indicadores(Flowable):
    alto = 64

    def __init__(self, kpis):
        super().__init__()
        self.kpis = kpis[:4]

    def wrap(self, aw, ah):
        return ANCHO, self.alto if self.kpis else 0

    def draw(self):
        c, n = self.canv, len(self.kpis)
        if not n:
            return
        gap = 10
        w = (ANCHO - gap * (n - 1)) / n
        for i, (etq, val) in enumerate(self.kpis):
            x = i * (w + gap)
            destacado = i == n - 1
            c.setFillColor(GRIS_MARCA if destacado else SUAVE)
            c.roundRect(x, 0, w, self.alto, 9, stroke=0, fill=1)
            if destacado:
                c.setFillColor(NARANJA)
                c.roundRect(x + 14, self.alto - 17, 14, 3, 1.5, stroke=0, fill=1)
            c.setFillColor(GRIS_MARCA_2 if destacado else INK3)
            c.setFont(F_SEMI, 7)
            c.drawString(x + 14 + (20 if destacado else 0), self.alto - 18, etq.upper(), charSpace=0.6)
            c.setFillColor(white if destacado else INK)
            tam = 20
            while c.stringWidth(val, F_SEMI, tam) > w - 28 and tam > 11:
                tam -= 1
            c.setFont(F_SEMI, tam)
            c.drawString(x + 14, 16, val)


def _redondo(v: float) -> float:
    if v <= 0:
        return 1
    e = 10 ** math.floor(math.log10(v))
    for m in (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10):
        if m * e >= v:
            return m * e
    return 10 * e


def _corto(v: float, formato: str) -> str:
    if abs(v) >= 1_000_000:
        s = num(v / 1_000_000, 1) + " M"
    elif abs(v) >= 10_000:
        s = num(v / 1000, 0) + " mil"
    else:
        s = num(v, 0)
    return ("US$ " if formato == "usd" else "") + s


class Grafico(Flowable):
    """Gráfico de columnas en una tarjeta suave (una sola serie, eje único)."""
    alto = 168

    def __init__(self, g: dict):
        super().__init__()
        self.g = g

    def wrap(self, aw, ah):
        return ANCHO, self.alto

    def draw(self):
        c = self.canv
        c.setFillColor(SUAVE)
        c.roundRect(0, 0, ANCHO, self.alto, 10, stroke=0, fill=1)
        c.setFillColor(INK)
        c.setFont(F_SEMI, 9.5)
        c.drawString(16, self.alto - 22, self.g["titulo"])
        c.setFillColor(INK3)
        c.setFont(F, 7.5)
        total = sum(self.g["valores"])
        c.drawRightString(ANCHO - 16, self.alto - 22, "Total " + _corto(total, self.g.get("formato", "u")))
        d = self._dibujo(ANCHO - 32, self.alto - 44)
        renderPDF.draw(d, c, 16, 10)

    def _dibujo(self, w, h) -> Drawing:
        et, va = self.g["etiquetas"], [float(v or 0) for v in self.g["valores"]]
        fmt = self.g.get("formato", "u")
        d = Drawing(w, h)
        izq, abajo, arriba = 46, 16, 12
        pw, ph = w - izq - 4, h - abajo - arriba
        vmax = _redondo(max(va) if va else 1)
        for k in range(0, 5):
            y = abajo + ph * k / 4
            d.add(Line(izq, y, izq + pw, y, strokeColor=BORDE if k else HexColor("#C6C6CC"),
                       strokeWidth=0.5 if k else 0.7))
            d.add(String(izq - 6, y - 2.5, _corto(vmax * k / 4, fmt), fontName=F, fontSize=6.5,
                         fillColor=INK3, textAnchor="end"))
        n = max(len(va), 1)
        slot = pw / n
        bw = min(30, slot * 0.62)
        paso = max(1, math.ceil(n / 16))
        for i, (e, v) in enumerate(zip(et, va)):
            x = izq + i * slot + (slot - bw) / 2
            hh = ph * v / vmax if vmax else 0
            if hh > 0:
                d.add(Rect(x, abajo, bw, hh, rx=2.4, ry=2.4, fillColor=NARANJA, strokeColor=None))
                d.add(Rect(x, abajo, bw, min(hh, 2.4), fillColor=NARANJA, strokeColor=None))
            if n <= 16 and v > 0:
                d.add(String(x + bw / 2, abajo + hh + 3, _corto(v, "u"), fontName=F_MED, fontSize=6.4,
                             fillColor=INK2, textAnchor="middle"))
            if i % paso == 0:
                d.add(String(x + bw / 2, abajo - 10, str(e)[:12], fontName=F, fontSize=6.4, fillColor=INK3,
                             textAnchor="middle"))
        return d


class Vacio(Flowable):
    alto = 120

    def wrap(self, aw, ah):
        return ANCHO, self.alto

    def draw(self):
        c = self.canv
        c.setStrokeColor(BORDE)
        c.setDash(3, 3)
        c.roundRect(0, 0, ANCHO, self.alto, 10, stroke=1, fill=0)
        c.setDash()
        c.setFillColor(INK)
        c.setFont(F_SEMI, 12)
        c.drawCentredString(ANCHO / 2, self.alto / 2 + 4, "No hay datos en el período elegido")
        c.setFillColor(INK3)
        c.setFont(F, 9)
        c.drawCentredString(ANCHO / 2, self.alto / 2 - 14, "Probá con otro rango de fechas o con otros filtros.")


# ───────────────────────────────────────────────────────── tabla
NUMERICAS = ("entero", "decimal", "usd")
LARGAS = ("descripcion", "maquina", "observaciones", "nota", "planilla")


def _tabla(r: Reporte, filas: list[dict]):
    cols: list[Col] = r.columnas
    peso = sum(c.peso for c in cols)
    anchos = [ANCHO * c.peso / peso for c in cols]
    st_txt = ParagraphStyle("t", fontName=F, fontSize=7.4, leading=9.2, textColor=INK, alignment=TA_LEFT)
    st_cod = ParagraphStyle("c", parent=st_txt, fontName=F_MONO, fontSize=7, leading=9)
    st_head = ParagraphStyle("h", fontName=F_SEMI, fontSize=7.2, leading=8.6, textColor=white)
    st_head_r = ParagraphStyle("hr", parent=st_head, alignment=TA_RIGHT)

    datos = [[Paragraph(c.titulo, st_head_r if c.tipo in NUMERICAS else st_head) for c in cols]]
    estilo = [
        ("BACKGROUND", (0, 0), (-1, 0), GRIS_MARCA),
        ("FONT", (0, 1), (-1, -1), F, 7.4),
        ("TEXTCOLOR", (0, 1), (-1, -1), INK),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 6.5), ("BOTTOMPADDING", (0, 0), (-1, 0), 6.5),
        ("TOPPADDING", (0, 1), (-1, -1), 3.4), ("BOTTOMPADDING", (0, 1), (-1, -1), 3.4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("LINEBELOW", (0, 1), (-1, -1), 0.35, LINEA),
    ]
    for j, c in enumerate(cols):
        if c.tipo in NUMERICAS:
            estilo.append(("ALIGN", (j, 1), (j, -1), "RIGHT"))
    for i, f in enumerate(filas, start=1):
        fila = []
        for j, c in enumerate(cols):
            v = f.get(c.clave)
            t = celda(c, v)
            if c.tipo == "codigo":
                fila.append(Paragraph(_esc(t), st_cod))
            elif c.clave in LARGAS and len(t) > 18:
                fila.append(Paragraph(_esc(t), st_txt))
            else:
                fila.append(t)
            if c.clave == "estado" and t in ESTADO:
                estilo += [("TEXTCOLOR", (j, i), (j, i), ESTADO[t]), ("FONT", (j, i), (j, i), F_MED, 7.4)]
            if c.clave == "urgencia" and t in URGENCIA:
                estilo += [("TEXTCOLOR", (j, i), (j, i), URGENCIA[t]), ("FONT", (j, i), (j, i), F_MED, 7.4)]
        datos.append(fila)
        if i % 2 == 0:
            estilo.append(("BACKGROUND", (0, i), (-1, i), ZEBRA))
    tot = r.totales()
    if tot and filas:
        fila = []
        for j, c in enumerate(cols):
            if j == 0:
                fila.append("TOTAL")
            elif c.clave in tot:
                fila.append(celda(c, tot[c.clave]))
            else:
                fila.append("")
        datos.append(fila)
        estilo += [("BACKGROUND", (0, -1), (-1, -1), NARANJA_LAVADO),
                   ("LINEABOVE", (0, -1), (-1, -1), 1.1, NARANJA),
                   ("FONT", (0, -1), (-1, -1), F_SEMI, 7.8),
                   ("TOPPADDING", (0, -1), (-1, -1), 6), ("BOTTOMPADDING", (0, -1), (-1, -1), 6)]
    t = LongTable(datos, colWidths=anchos, repeatRows=1)
    t.setStyle(TableStyle(estilo))
    return t


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


# ───────────────────────────────────────────────────────── páginas
def _lienzo(r: Reporte):
    class Lienzo(rl_canvas.Canvas):
        """Canvas que conoce el total de páginas («Página X de Y»)."""

        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self._paginas = []

        def showPage(self):
            self._paginas.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._paginas)
            for estado in self._paginas:
                self.__dict__.update(estado)
                self._marco(total)
                super().showPage()
            super().save()

        def _marco(self, total):
            w, h = PAGINA
            n = self._pageNumber
            # Encabezado chico (desde la página 2)
            if n > 1:
                gear = _img("simbolo.png")
                y = h - 30
                if gear:
                    self.drawImage(gear, MARGEN_X, y - 7, 20, 20, mask="auto")
                self.setFillColor(INK)
                self.setFont(F_SEMI, 8.5)
                self.drawString(MARGEN_X + 27, y + 2.5, "INGCO")
                self.setFillColor(INK3)
                self.setFont(F, 8)
                self.drawString(MARGEN_X + 27 + self.stringWidth("INGCO", F_SEMI, 8.5) + 6, y + 2.5,
                                "Sistema de compras")
                self.setFillColor(INK2)
                self.setFont(F_MED, 8)
                self.drawRightString(w - MARGEN_X, y + 2.5, f"{r.titulo}  ·  {r.periodo}")
                self.setStrokeColor(BORDE)
                self.setLineWidth(0.5)
                self.line(MARGEN_X, y - 11, w - MARGEN_X, y - 11)
            # Pie
            self.setStrokeColor(BORDE)
            self.setLineWidth(0.5)
            self.line(MARGEN_X, 30, w - MARGEN_X, 30)
            self.setFillColor(INK3)
            self.setFont(F, 7)
            pie = f"Generado el {r.generado:%d/%m/%Y %H:%M}" + (f" por {r.por}" if r.por else "")
            self.drawString(MARGEN_X, 18, pie)
            self.drawCentredString(w / 2, 18, "INGCO  ·  Sistema de compras  ·  Uso interno")
            self.setFillColor(INK2)
            self.setFont(F_MED, 7.5)
            self.drawRightString(w - MARGEN_X, 18, f"Página {n} de {total}")

    return Lienzo


def generar(r: Reporte) -> bytes:
    _fuentes()
    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=PAGINA, leftMargin=MARGEN_X, rightMargin=MARGEN_X,
                          topMargin=MARGEN_SUP, bottomMargin=MARGEN_INF, title=f"{r.titulo} — {r.periodo}",
                          author="INGCO Sistema de compras", subject=r.titulo, creator="INGCO Sistema de compras")
    portada = Frame(MARGEN_X, MARGEN_INF, ANCHO, PAGINA[1] - MARGEN_INF - 26, id="portada",
                    leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    resto = Frame(MARGEN_X, MARGEN_INF, ANCHO, PAGINA[1] - MARGEN_INF - MARGEN_SUP, id="resto",
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="primera", frames=[portada], autoNextPageTemplate="siguientes"),
                          PageTemplate(id="siguientes", frames=[resto])])
    nota = ParagraphStyle("n", fontName=F, fontSize=7.5, leading=10, textColor=INK3)
    hist = [Encabezado(r), Spacer(1, 16)]
    if r.kpis:
        hist += [Indicadores(r.kpis), Spacer(1, 12)]
    if r.grafico and len(r.grafico.get("valores", [])) >= 2 and any(r.grafico["valores"]):
        hist += [Grafico(r.grafico), Spacer(1, 14)]
    if r.filas:
        filas = r.filas[:MAX_FILAS_PDF]
        hist.append(_tabla(r, filas))
        if len(r.filas) > MAX_FILAS_PDF:
            hist += [Spacer(1, 8), Paragraph(
                f"Se muestran las primeras {num(MAX_FILAS_PDF)} de {num(len(r.filas))} filas. "
                "El Excel y el CSV traen todas.", nota)]
    else:
        hist.append(Vacio())
    for t in r.notas:
        hist += [Spacer(1, 6), Paragraph(_esc(t), nota)]
    doc.build(hist, canvasmaker=_lienzo(r))
    return buf.getvalue()
