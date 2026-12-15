"""Notificaciones de Insumos por usuario (las muestra la campana)."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..models import ahora
from ..models_inv import Notificacion


def crear(db: Session, *, tipo: str, titulo: str, mensaje: str, usuario_email: str | None,
          severidad: str = "info", entidad_tipo: str | None = None, entidad_id: str | None = None,
          entidad_codigo: str | None = None, dedup_key: str | None = None, meta: dict | None = None) -> bool:
    """Crea la notificación salvo que ya exista una activa con la misma clave (idempotente).
    No hace commit. Devuelve True si la creó."""
    if dedup_key:
        pendientes = [o for o in db.new if isinstance(o, Notificacion) and o.dedup_key == dedup_key]
        if pendientes or db.query(Notificacion.id).filter(Notificacion.dedup_key == dedup_key,
                                                          Notificacion.descartada.is_(False)).first():
            return False
    db.add(Notificacion(tipo=tipo, severidad=severidad, titulo=titulo, mensaje=mensaje,
                        entidad_tipo=entidad_tipo, entidad_id=entidad_id, entidad_codigo=entidad_codigo,
                        usuario_email=(usuario_email or "").strip().lower() or None, dedup_key=dedup_key,
                        meta=meta or {}))
    return True


def de_usuario(db: Session, email: str, dias: int = 7, limite: int = 100) -> list[Notificacion]:
    desde = ahora() - timedelta(days=dias)
    filas = (db.query(Notificacion)
             .filter(or_(Notificacion.usuario_email.is_(None), Notificacion.usuario_email == email),
                     Notificacion.descartada.is_(False), Notificacion.created_at >= desde)
             .order_by(Notificacion.created_at.desc()).limit(limite).all())
    return [n for n in filas if email not in (n.descartada_por or [])]
