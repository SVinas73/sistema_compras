from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import auditar, solo_admin, usuario_actual
from ..models import ROLES, Usuario
from ..security import hash_password, verificar_password
from .auth import usuario_out

router = APIRouter(prefix="/usuarios", tags=["usuarios"])


class Nuevo(BaseModel):
    email: str
    nombre: str
    rol: str = "lector"
    password: str = Field(min_length=8)


class Cambio(BaseModel):
    nombre: str | None = None
    rol: str | None = None
    activo: bool | None = None
    password: str | None = Field(default=None, min_length=8)


class CambioPropio(BaseModel):
    actual: str
    nueva: str = Field(min_length=8)


@router.get("")
def listar(db: Session = Depends(get_db), _=Depends(solo_admin)):
    return [usuario_out(u) for u in db.query(Usuario).order_by(Usuario.creado).all()]


@router.post("")
def crear(d: Nuevo, db: Session = Depends(get_db), admin=Depends(solo_admin)):
    email = d.email.strip().lower()
    if d.rol not in ROLES:
        raise HTTPException(422, "Rol inválido")
    if "@" not in email:
        raise HTTPException(422, "Email inválido")
    if db.query(Usuario).filter(Usuario.email == email).first():
        raise HTTPException(409, "Ya existe un usuario con ese email")
    u = Usuario(email=email, nombre=d.nombre.strip(), rol=d.rol, password_hash=hash_password(d.password))
    db.add(u)
    auditar(db, admin, "usuario_creado", email=email, rol=d.rol)
    db.commit()
    return usuario_out(u)


@router.patch("/{uid}")
def editar(uid: int, d: Cambio, db: Session = Depends(get_db), admin=Depends(solo_admin)):
    u = db.get(Usuario, uid)
    if not u:
        raise HTTPException(404, "Usuario no encontrado")
    if d.rol is not None:
        if d.rol not in ROLES:
            raise HTTPException(422, "Rol inválido")
        if u.id == admin.id and d.rol != "admin":
            raise HTTPException(400, "No podés quitarte el rol de administrador")
        u.rol = d.rol
    if d.activo is not None:
        if u.id == admin.id and not d.activo:
            raise HTTPException(400, "No podés desactivar tu propio usuario")
        u.activo = d.activo
    if d.nombre:
        u.nombre = d.nombre.strip()
    if d.password:
        u.password_hash = hash_password(d.password)
    auditar(db, admin, "usuario_editado", id=uid, cambios=d.model_dump(exclude_none=True, exclude={"password"}))
    db.commit()
    return usuario_out(u)


@router.post("/me/password")
def cambiar_propia(d: CambioPropio, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    if not verificar_password(d.actual, u.password_hash):
        raise HTTPException(400, "La contraseña actual no es correcta")
    u.password_hash = hash_password(d.nueva)
    auditar(db, u, "password_cambiada")
    db.commit()
    return {"ok": True}
