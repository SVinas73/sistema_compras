"""PDF de una solicitud de insumos, con el símbolo INGCO y el estilo de los reportes."""
from __future__ import annotations

import io
from datetime import datetime

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, Table, TableStyle
from reportlab.pdfgen import canvas as rl_canvas

from .. import reporte_pdf as RP
from .email import TZ_UY, fecha_hora_uy, fecha_uy
from .proveedores import label_proveedor

ESTADO_LABEL = {"pendiente": "Pendiente", "en_gestion": "Aprobado", "comprada": "Comprada",
                "recibida": "Recibida", "cerrada": "Cerrada", "cancelada": "Cancelada"}


def _cant(v) -> str:
    if v is None:
        return "—"
    f = float(v)
    return (f"{int(f):,}" if f == int(f) else f"{f:,.3f}".rstrip("0").rstrip(".")).replace(",", ".")


def _usd(v) -> str:
    if v is None:
        return "—"
    s = f"{float(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"US$ {s}"


def solicitud_pdf(sol, items, emitido_por: str | None = None) -> bytes:
    RP._fuentes()
    F, F_SEMI, F_MED = RP.F, RP.F_SEMI, RP.F_MED
    buf = io.BytesIO()
    W, H = A4
    mx = 40
    c = rl_canvas.Canvas(buf, pagesize=A4)
    c.setTitle(f"Solicitud de insumos {sol.numero}")
    c.setAuthor("INGCO · Sistema de compras")

    def pie():
        c.setFont(F, 7.5)
        c.setFillColor(RP.INK3)
        c.drawString(mx, 24, f"{sol.numero}  ·  INGCO · Sistema de compras")
        c.drawRightString(W - mx, 24, f"Página {c.getPageNumber()}")

    # ── encabezado: símbolo + título + datos de emisión
    top = H - 40
    logo = RP._img("simbolo-completo.png")
    x_txt = mx
    if logo:
        iw, ih = logo.getSize()
        h = 74
        w = h * iw / ih
        c.drawImage(logo, mx, top - h, w, h, mask="auto")
        x_txt = mx + w + 18
    c.setFillColor(RP.NARANJA_OSC)
    c.setFont(F_SEMI, 7.5)
    c.drawString(x_txt, top - 10, "INSUMOS  ·  INGCO SISTEMA DE COMPRAS", charSpace=0.9)
    c.setFillColor(RP.INK)
    c.setFont(F_SEMI, 21)
    c.drawString(x_txt, top - 36, "Solicitud de insumos")
    c.setFillColor(RP.INK2)
    c.setFont(F, 10.5)
    c.drawString(x_txt, top - 53, f"Categoría: {sol.categoria}")
    ahora = datetime.now(TZ_UY)
    y = top - 10
    for etq, val in (("NÚMERO", sol.numero), ("EMITIDO", f"{ahora:%d/%m/%Y  %H:%M}")):
        c.setFillColor(RP.INK3)
        c.setFont(F_SEMI, 6.8)
        c.drawRightString(W - mx, y, etq)
        c.setFillColor(RP.INK)
        c.setFont(F_MED, 10)
        c.drawRightString(W - mx, y - 12.5, val)
        y -= 28
    linea = top - 84
    c.setStrokeColor(RP.BORDE)
    c.setLineWidth(0.6)
    c.line(mx, linea, W - mx, linea)
    c.setFillColor(RP.NARANJA)
    c.roundRect(mx, linea - 1.1, 56, 2.6, 1.3, stroke=0, fill=1)

    # ── datos en dos columnas
    campos = [
        ("Solicitante", sol.solicitado_por), ("Estado", ESTADO_LABEL.get(sol.estado, sol.estado)),
        ("Fecha de solicitud", fecha_hora_uy(sol.fecha_solicitud)),
        ("Fecha límite", fecha_uy(sol.fecha_limite) or "—"),
        ("Proveedor", label_proveedor(sol.proveedor, sol.proveedor_nombre)),
        ("Gestor asignado", sol.gestor_asignado or "—"),
    ]
    if sol.fecha_ingreso:
        campos.append(("Fecha de ingreso", fecha_uy(sol.fecha_ingreso)))
    y = linea - 26
    col = (W - 2 * mx) / 2
    for i, (etq, val) in enumerate(campos):
        x = mx + (i % 2) * col
        if i and i % 2 == 0:
            y -= 32
        c.setFillColor(RP.INK3)
        c.setFont(F_SEMI, 6.8)
        c.drawString(x, y, etq.upper(), charSpace=0.5)
        c.setFillColor(RP.INK)
        c.setFont(F, 10)
        c.drawString(x, y - 13, str(val)[:60])
    y -= 40

    # ── tabla de ítems
    c.setFillColor(RP.INK)
    c.setFont(F_SEMI, 11)
    c.drawString(mx, y, f"Detalle de ítems ({len(items)})")
    y -= 10
    est = ParagraphStyle("c", fontName=F, fontSize=8.5, leading=10.5, textColor=RP.INK)
    datos = [["Código", "Descripción", "Solicitado", "Unidad", "Recibido", "Costo est.", "Observaciones"]]
    for it in items:
        codigo = it.producto_codigo or (it.nuevo_codigo and f"{it.nuevo_codigo} (nuevo)") or ("nuevo" if it.es_nuevo else "—")
        datos.append([Paragraph(_esc(codigo), est),
                      Paragraph(_esc(it.descripcion), est), _cant(it.cantidad), it.unidad or "unidad",
                      _cant(it.cantidad_recibida), _usd(it.costo_estimado), Paragraph(_esc(it.observaciones or ""), est)])
    anchos = [70, 150, 52, 46, 50, 62, W - 2 * mx - 430]
    t = Table(datos, colWidths=anchos, repeatRows=1)
    t.setStyle(TableStyle([
        ("FONT", (0, 0), (-1, 0), F_SEMI, 7.2), ("TEXTCOLOR", (0, 0), (-1, 0), RP.INK3),
        ("FONT", (0, 1), (-1, -1), F, 8.5), ("TEXTCOLOR", (0, 1), (-1, -1), RP.INK),
        ("ALIGN", (2, 0), (2, -1), "RIGHT"), ("ALIGN", (4, 0), (5, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, RP.BORDE), ("LINEBELOW", (0, 1), (-1, -1), 0.4, RP.LINEA),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [None, RP.ZEBRA]),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    partes = t.split(W - 2 * mx, y - 50)
    for i, parte in enumerate(partes or [t]):
        _, ht = parte.wrap(W - 2 * mx, y - 50)
        if i:
            pie()
            c.showPage()
            y = H - 50
        parte.drawOn(c, mx, y - ht)
        y -= ht + 18

    # ── observaciones y notas de gestión
    for titulo, texto in (("Observaciones", sol.observaciones), ("Notas de gestión", sol.estado_motivo)):
        if not texto:
            continue
        p = Paragraph(_esc(texto).replace("\n", "<br/>"), ParagraphStyle("o", fontName=F, fontSize=9.5,
                                                                          leading=13, textColor=RP.INK))
        _, hp = p.wrap(W - 2 * mx, H)
        if y - hp - 20 < 50:
            pie()
            c.showPage()
            y = H - 50
        c.setFillColor(RP.INK2)
        c.setFont(F_SEMI, 9)
        c.drawString(mx, y, titulo)
        p.drawOn(c, mx, y - 6 - hp)
        y -= hp + 24

    # ── firmas
    if y < 110:
        pie()
        c.showPage()
        y = H - 80
    y = min(y - 30, 120)
    for i, etq in enumerate(("Solicitante", "Aprobación")):
        x = mx + i * ((W - 2 * mx) / 2 + 10)
        c.setStrokeColor(RP.GRIS_MARCA_2)
        c.line(x, y, x + 200, y)
        c.setFillColor(RP.INK3)
        c.setFont(F, 8)
        c.drawString(x, y - 12, etq)
    pie()
    c.save()
    return buf.getvalue()


def _esc(s) -> str:
    from xml.sax.saxutils import escape
    return escape("" if s is None else str(s))
