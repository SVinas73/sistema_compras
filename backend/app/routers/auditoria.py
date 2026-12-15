"""Auditoría de todo el sistema (solo administradores): quién hizo qué y cuándo.

Une los dos registros (eventos de Compra de Repuestos/usuarios/sesión y la
auditoría de Stock/Insumos) en una sola lista, más nueva primero. La pantalla la
consulta cada pocos segundos con `desde` para traer solo lo nuevo (en vivo).
"""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import solo_admin
from ..models import Evento, Usuario
from ..models_inv import Auditoria

router = APIRouter(prefix="/auditoria", tags=["auditoria"])

MODULO_TABLA = {"productos": "stock", "movimientos": "stock", "almacenes": "stock", "lotes": "stock",
                "ubicaciones": "stock", "ubicaciones_stock": "stock", "solicitudes_insumos": "insumos",
                "insumos_routing": "insumos", "notificaciones": "insumos",
                "historial_costos": "stock", "historial_precios": "stock",
                "solicitudes_insumos_items": "insumos",
                # nombres de Vanguard en el historial copiado
                "wms_ubicaciones": "stock", "wms_stock_ubicacion": "stock",
                "org_categorias_insumos_routing": "insumos"}
ACCIONES_SISTEMA = ("login", "login_fallido", "logout", "usuario_creado", "usuario_editado", "password_cambiada",
                    "accesos_editados")


def _modulo_evento(accion: str, detalle: dict) -> str:
    if accion in ACCIONES_SISTEMA:
        return "sistema"
    ruta = str((detalle or {}).get("ruta") or "")
    if ruta.startswith(("/api/stock", )):
        return "stock"
    if ruta.startswith("/api/insumos"):
        return "insumos"
    if ruta.startswith(("/api/usuarios", "/api/auth")):
        return "sistema"
    return "compras"


def _fecha(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _parse(desde: str | None) -> datetime | None:
    if not desde:
        return None
    try:
        dt = datetime.fromisoformat(desde.replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        raise HTTPException(422, "Fecha inválida")


@router.get("")
def listar(desde: str | None = None, hasta: str | None = None, modulo: str | None = None,
           usuario: str | None = None, q: str | None = None, limite: int = 300,
           db: Session = Depends(get_db), _=Depends(solo_admin)):
    limite = max(1, min(limite, 1000))
    d, h = _parse(desde), _parse(hasta)
    emails = {x.id: x.email for x in db.query(Usuario).all()}
    filas: list[dict] = []

    if modulo in (None, "", "sistema", "compras", "stock", "insumos"):
        qe = db.query(Evento)
        if d:
            qe = qe.filter(Evento.fecha > d)
        if h:
            qe = qe.filter(Evento.fecha <= h)
        for e in qe.order_by(Evento.fecha.desc()).limit(limite).all():
            det = e.detalle or {}
            filas.append({"id": f"e-{e.id}", "fecha": _fecha(e.fecha), "usuario": emails.get(e.usuario_id) or
                          det.get("email") or "—", "modulo": _modulo_evento(e.accion, det), "accion": e.accion,
                          "objeto": det.get("ruta") or det.get("email") or det.get("nombre") or None,
                          "detalle": det, "antes": None, "despues": None, "ip": det.get("ip")})

    qa = db.query(Auditoria)
    if d:
        qa = qa.filter(Auditoria.created_at > d)
    if h:
        qa = qa.filter(Auditoria.created_at <= h)
    for a in qa.order_by(Auditoria.created_at.desc()).limit(limite).all():
        filas.append({"id": f"a-{a.id}", "fecha": _fecha(a.created_at), "usuario": a.usuario_email or "—",
                      "modulo": MODULO_TABLA.get(a.tabla, "otros"), "accion": a.accion, "tabla": a.tabla,
                      "objeto": a.codigo, "detalle": None, "antes": a.datos_anteriores,
                      "despues": a.datos_nuevos, "ip": a.ip})

    if modulo:
        filas = [f for f in filas if f["modulo"] == modulo]
    if usuario:
        filas = [f for f in filas if (f["usuario"] or "").lower() == usuario.strip().lower()]
    if q:
        t = q.strip().lower()
        filas = [f for f in filas if t in " ".join(str(f.get(k) or "") for k in
                                                     ("usuario", "accion", "objeto", "tabla", "modulo")).lower()]
    filas.sort(key=lambda f: f["fecha"], reverse=True)
    filas = filas[:limite]
    return {"filas": filas, "ultima": filas[0]["fecha"] if filas else None,
            "usuarios": sorted(set(emails.values()))}
