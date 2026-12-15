from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..accesos import MODULOS, PERMISOS, limpiar
from ..db import get_db
from ..deps import auditar, solo_admin, usuario_actual
from ..models import ROLES, Usuario, ahora
from ..models_inv import UsuarioAcceso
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


class Accesos(BaseModel):
    modulos: list[str] = Field(default_factory=list, max_length=10)
    permisos: list[str] = Field(default_factory=list, max_length=50)


@router.get("")
def listar(db: Session = Depends(get_db), _=Depends(solo_admin)):
    return [usuario_out(u, db) for u in db.query(Usuario).order_by(Usuario.creado).all()]


@router.get("/accesos/catalogo")
def catalogo(_=Depends(solo_admin)):
    """Módulos y permisos que se pueden asignar (para la pantalla de Usuarios)."""
    return {"modulos": [{"clave": k, "nombre": v} for k, v in MODULOS.items()],
            "permisos": [{"clave": k, "modulo": m, "nombre": n} for k, (m, n) in PERMISOS.items()]}


@router.put("/{uid}/accesos")
def guardar_accesos(uid: int, d: Accesos, db: Session = Depends(get_db), admin=Depends(solo_admin)):
    u = db.get(Usuario, uid)
    if not u:
        raise HTTPException(404, "Usuario no encontrado")
    mods, perms = limpiar(d.modulos, d.permisos)
    fila = db.get(UsuarioAcceso, uid)
    antes = {"modulos": fila.modulos, "permisos": fila.permisos} if fila else None
    if not fila:
        fila = UsuarioAcceso(usuario_id=uid)
        db.add(fila)
    fila.modulos, fila.permisos = mods, perms
    fila.actualizado, fila.actualizado_por = ahora(), admin.email
    auditar(db, admin, "accesos_editados", id=uid, email=u.email, antes=antes,
            despues={"modulos": mods, "permisos": perms})
    db.commit()
    u.__dict__.pop("_accesos_cache", None)
    return usuario_out(u, db)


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
    return usuario_out(u, db)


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
    auditar(db, admin, "usuario_editado", id=uid, email=u.email,
            cambios=d.model_dump(exclude_none=True, exclude={"password"}), password_cambiada=bool(d.password))
    db.commit()
    return usuario_out(u, db)


@router.post("/me/password")
def cambiar_propia(d: CambioPropio, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    if not verificar_password(d.actual, u.password_hash):
        raise HTTPException(400, "La contraseña actual no es correcta")
    u.password_hash = hash_password(d.nueva)
    auditar(db, u, "password_cambiada")
    db.commit()
    return {"ok": True}
