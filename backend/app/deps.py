from fastapi import Cookie, Depends, HTTPException
from sqlalchemy.orm import Session

from .db import get_db
from .models import Evento, Usuario
from .security import COOKIE, leer_token


def usuario_actual(db: Session = Depends(get_db),
                   sc_sesion: str | None = Cookie(default=None, alias=COOKIE)) -> Usuario:
    uid = leer_token(sc_sesion) if sc_sesion else None
    u = db.get(Usuario, uid) if uid else None
    if not u or not u.activo:
        raise HTTPException(401, "Sesión no válida")
    return u


def requiere(*roles: str):
    def _dep(u: Usuario = Depends(usuario_actual)) -> Usuario:
        if u.rol not in roles:
            raise HTTPException(403, "No tenés permiso para esta acción")
        return u
    return _dep


puede_editar = requiere("admin", "comprador")
solo_admin = requiere("admin")


def auditar(db: Session, usuario: Usuario | None, accion: str, **detalle):
    """Registro de la auditoría general (con fecha, hora, usuario e IP). No hace commit."""
    from .auditoria import info_request, marcar_auditado
    ip = info_request().get("ip")
    if ip and "ip" not in detalle:
        detalle["ip"] = ip
    db.add(Evento(usuario_id=usuario.id if usuario else None, accion=accion, detalle=detalle))
    marcar_auditado()
