"""Emails de Insumos (Resend) con bandeja de salida.

Todo email se graba primero en `email_outbox`; después se intenta enviar.
Sin RESEND_API_KEY queda «pendiente»; si Resend falla, «fallido» con el error.
El envío corre en segundo plano para no demorar la respuesta.
"""
from __future__ import annotations

import html
import json
import urllib.request
from datetime import date, datetime, timedelta, timezone

from ..settings import get_settings

try:
    from zoneinfo import ZoneInfo
    TZ_UY = ZoneInfo("America/Montevideo")
except Exception:  # sin base de zonas horarias: Uruguay es UTC-3 todo el año
    TZ_UY = timezone(timedelta(hours=-3))

ASUNTO = "[INGCO]"


def esc(v) -> str:
    return html.escape("" if v is None else str(v), quote=True)


def fecha_hora_uy(dt: datetime | str | None) -> str:
    if not dt:
        return ""
    if isinstance(dt, str):
        dt = datetime.fromisoformat(dt.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(TZ_UY).strftime("%d/%m/%Y %H:%M")


def fecha_uy(d: date | str | None) -> str:
    if not d:
        return ""
    if isinstance(d, str):
        d = date.fromisoformat(d[:10])
    return d.strftime("%d/%m/%Y")


def _cant(v) -> str:
    try:
        f = float(v)
        return str(int(f)) if f == int(f) else f"{f:g}"
    except (TypeError, ValueError):
        return esc(v)


def template_solicitud_insumo(numero: str, categoria: str, solicitado_por: str, fecha_solicitud: str,
                              items: list[dict], categoria_label: str | None = None,
                              fecha_limite: str | None = None, observaciones: str | None = None,
                              link: str | None = None, titulo: str = "Solicitud de insumo") -> dict:
    cat = categoria_label or categoria
    subject = f"{ASUNTO} Solicitud de insumo {numero} ({cat}) — {solicitado_por}"
    celda = "padding:10px 8px;border-bottom:1px solid #ECECEF;"
    filas = "".join(
        f'<tr><td style="{celda}">{esc(it.get("descripcion"))}</td>'
        f'<td style="{celda}text-align:right;font-weight:600;">{_cant(it.get("cantidad"))}</td>'
        f'<td style="{celda}color:#55555E;">{esc(it.get("unidad") or "unidad")}</td>'
        f'<td style="{celda}color:#55555E;font-size:12px;">{esc(it.get("observaciones") or "")}</td></tr>'
        for it in items)
    dato = "padding:10px 14px;color:#8B8B94;font-size:13px;width:140px;"
    sep = "border-top:1px solid #ECECEF;"
    th = "padding:10px 8px;color:#8B8B94;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em;"
    limite = (f'<tr><td style="{dato}{sep}">Fecha límite</td><td style="padding:10px 14px;color:#C2393A;'
              f'font-weight:600;{sep}">{esc(fecha_limite)}</td></tr>') if fecha_limite else ""
    obs = (f'<div style="margin-top:24px;padding:14px 16px;background:#FFF6E8;border-left:3px solid #F59B13;'
           f'border-radius:6px;"><div style="font-size:11px;color:#A85A04;font-weight:700;margin-bottom:4px;'
           f'letter-spacing:.04em;text-transform:uppercase;">Observaciones</div><div style="color:#17171A;'
           f'font-size:14px;line-height:1.55;">{esc(observaciones)}</div></div>') if observaciones else ""
    boton = (f'<div style="margin-top:28px;text-align:center;"><a href="{esc(link)}" style="display:inline-block;'
             f'background:#17171A;color:#fff;padding:11px 22px;text-decoration:none;border-radius:8px;'
             f'font-weight:600;font-size:14px;">Gestionar solicitud →</a></div>') if link else ""
    cuerpo = f"""<!doctype html><html><body style="margin:0;background:#F7F7F8;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#17171A;">
<div style="max-width:640px;margin:0 auto;padding:24px 12px;">
<div style="background:#fff;border:1px solid #E6E6E9;border-radius:14px;overflow:hidden;">
<div style="padding:22px 24px;border-bottom:1px solid #ECECEF;">
<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#F59B13;">{esc(titulo)}</div>
<div style="font-size:20px;font-weight:700;margin-top:4px;">{esc(cat)} · {esc(numero)}</div>
<div style="font-size:13px;color:#55555E;margin-top:2px;">Solicitada por {esc(solicitado_por)}</div>
</div>
<div style="padding:24px;">
<p style="margin:0 0 18px;color:#55555E;line-height:1.55;"><strong style="color:#17171A;">{esc(solicitado_por)}</strong> generó una solicitud de insumos en la categoría <strong style="color:#17171A;">{esc(cat)}</strong>.</p>
<table style="width:100%;border-collapse:collapse;margin-bottom:24px;background:#F7F7F8;border-radius:8px;">
<tr><td style="{dato}">Número</td><td style="padding:10px 14px;font-weight:600;">{esc(numero)}</td></tr>
<tr><td style="{dato}{sep}">Solicitante</td><td style="padding:10px 14px;{sep}">{esc(solicitado_por)}</td></tr>
<tr><td style="{dato}{sep}">Categoría</td><td style="padding:10px 14px;{sep}">{esc(cat)}</td></tr>
<tr><td style="{dato}{sep}">Fecha solicitud</td><td style="padding:10px 14px;{sep}">{esc(fecha_solicitud)}</td></tr>
{limite}
</table>
<div style="font-size:12px;color:#8B8B94;margin:0 0 8px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;">Ítems solicitados ({len(items)})</div>
<table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #ECECEF;">
<thead><tr style="background:#F7F7F8;text-align:left;"><th style="{th}">Descripción</th><th style="{th}text-align:right;">Cantidad</th><th style="{th}">Unidad</th><th style="{th}">Observ.</th></tr></thead>
<tbody>{filas}</tbody></table>
{obs}{boton}
</div>
<div style="padding:16px 24px;border-top:1px solid #ECECEF;font-size:12px;color:#8B8B94;line-height:1.5;">Si recibís esto como gestor, sos responsable de resolver esta solicitud. Si sos referente, es a título informativo.<br>INGCO · Sistema de compras</div>
</div></div></body></html>"""
    lineas = [f"Solicitud de insumo {numero}", f"Categoría: {cat}", f"Solicitante: {solicitado_por}",
              f"Fecha solicitud: {fecha_solicitud}", f"Fecha límite: {fecha_limite}" if fecha_limite else "", "",
              f"Items ({len(items)}):"]
    lineas += [f"  - {it.get('descripcion')} — {_cant(it.get('cantidad'))} {it.get('unidad') or 'unidad'}"
               + (f" ({it.get('observaciones')})" if it.get("observaciones") else "") for it in items]
    lineas += ["", f"Observaciones: {observaciones}" if observaciones else "", "",
               f"Ver/gestionar: {link}" if link else ""]
    return {"subject": subject, "html": cuerpo, "text": "\n".join(l for l in lineas if l)}


def link_solicitud(sid: str) -> str | None:
    base = get_settings().app_url
    return f"{base}/insumos/?solicitud={sid}" if base else None


def encolar(db, to: list[str], subject: str, html_: str, text: str, *, cc: list[str] | None = None,
            reply_to: str | None = None, tags: dict | None = None, entidad_tipo: str | None = None,
            entidad_id: str | None = None, creado_por: str | None = None):
    """Graba el email en la bandeja (no hace commit). Devuelve la fila."""
    from ..models_inv import EmailOutbox
    s = get_settings()
    fila = EmailOutbox(to_emails=list(to), cc_emails=list(cc) if cc else None,
                       reply_to=reply_to or s.email_reply_to or None, subject=subject, body_html=html_,
                       body_text=text, tags=tags, entidad_tipo=entidad_tipo, entidad_id=entidad_id,
                       estado="pendiente", creado_por=creado_por)
    db.add(fila)
    return fila


def _post_resend(payload: dict) -> tuple[bool, str | None, str | None]:
    s = get_settings()
    req = urllib.request.Request(f"{s.resend_api}/emails", data=json.dumps(payload).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {s.resend_api_key}",
                                          "Content-Type": "application/json", "User-Agent": "sistema-compras"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read().decode() or "{}")
            return True, data.get("id"), None
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("message") or str(e)
        except Exception:
            msg = str(e)
        return False, None, msg[:500]
    except Exception as e:
        return False, None, str(e)[:500]


def enviar_pendientes(ids: list[int]):
    """Envía los emails indicados (se llama en segundo plano, con su propia sesión)."""
    from ..db import SessionLocal
    from ..models import ahora
    from ..models_inv import EmailOutbox
    s = get_settings()
    if not s.resend_api_key or not ids:
        return
    with SessionLocal() as db:
        for fila in db.query(EmailOutbox).filter(EmailOutbox.id.in_(ids), EmailOutbox.estado == "pendiente"):
            payload = {"from": s.email_from or "onboarding@resend.dev", "to": fila.to_emails,
                       "subject": fila.subject, "html": fila.body_html or "", "text": fila.body_text or ""}
            if fila.cc_emails:
                payload["cc"] = fila.cc_emails
            if fila.reply_to:
                payload["reply_to"] = fila.reply_to
            if fila.tags:
                payload["tags"] = [{"name": k, "value": str(v)} for k, v in fila.tags.items()]
            ok, pid, err = _post_resend(payload)
            fila.intentos = (fila.intentos or 0) + 1
            fila.proveedor = "resend"
            if ok:
                fila.estado, fila.proveedor_id, fila.enviado_at = "enviado", pid, ahora()
            else:
                fila.estado, fila.ultimo_error = "fallido", err
            db.commit()
