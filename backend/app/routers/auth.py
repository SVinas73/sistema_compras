from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import auditar, usuario_actual
from ..models import Usuario, ahora
from ..security import COOKIE, crear_token, limitador, verificar_password
from ..settings import get_settings

router = APIRouter(prefix="/auth", tags=["auth"])


class Login(BaseModel):
    email: str
    password: str


def usuario_out(u: Usuario, db: Session | None = None) -> dict:
    out = {"id": u.id, "email": u.email, "nombre": u.nombre, "rol": u.rol, "activo": u.activo,
           "ultimo_acceso": u.ultimo_acceso.isoformat() if u.ultimo_acceso else None,
           "creado": u.creado.isoformat() if u.creado else None}
    if db is not None:
        from ..accesos import accesos_de
        acc = accesos_de(db, u)
        out.update({"modulos": acc["modulos"], "permisos": acc["permisos"]})
    return out


@router.post("/login")
def login(datos: Login, request: Request, response: Response, db: Session = Depends(get_db)):
    email = datos.email.strip().lower()
    clave = f"{request.client.host if request.client else '-'}:{email}"
    if limitador.bloqueado(clave):
        raise HTTPException(429, "Demasiados intentos. Esperá unos minutos.")
    u = db.query(Usuario).filter(Usuario.email == email).first()
    if not u or not u.activo or not verificar_password(datos.password, u.password_hash):
        limitador.fallo(clave)
        # Queda registrado (sin la contraseña): sirve para detectar ataques.
        auditar(db, u if u else None, "login_fallido", email=email[:200],
                motivo="inactivo" if u and not u.activo else "credenciales")
        db.commit()
        raise HTTPException(401, "Email o contraseña incorrectos")
    limitador.limpiar(clave)
    u.ultimo_acceso = ahora()
    auditar(db, u, "login")
    db.commit()
    s = get_settings()
    response.set_cookie(COOKIE, crear_token(u.id), httponly=True, secure=s.cookie_secure,
                        samesite="lax", max_age=s.sesion_horas * 3600, path="/")
    return usuario_out(u, db)


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    from ..security import leer_token
    uid = leer_token(request.cookies.get(COOKIE) or "")
    u = db.get(Usuario, uid) if uid else None
    auditar(db, u, "logout")
    db.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    return usuario_out(u, db)
