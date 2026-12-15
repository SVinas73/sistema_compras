"""Auditoría de todo el sistema: cada cambio queda con fecha, hora y usuario.

Hay dos registros:
  eventos    lo de Compra de Repuestos, usuarios y sesión (acción + detalle)
  auditoria  lo de Stock e Insumos, con el antes y el después

Además, un middleware cubre lo que un endpoint olvide registrar: después de
cada cambio exitoso (POST/PUT/PATCH/DELETE en /api/) que no dejó registro,
anota uno genérico con el método y la ruta. Así nada queda sin registrar.
"""
from __future__ import annotations

import contextvars
import json
from datetime import date, datetime
from decimal import Decimal

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from .models import Evento, Usuario

_estado: contextvars.ContextVar[dict | None] = contextvars.ContextVar("sc_auditoria", default=None)
_METODOS = {"POST", "PUT", "PATCH", "DELETE"}
# Rutas que registran por su cuenta aunque respondan con error (o no cambian nada).
_SIN_GENERICO = ("/api/auth/login",)


def marcar_auditado():
    st = _estado.get()
    if st is not None:
        st["hecho"] = True


def info_request() -> dict:
    st = _estado.get() or {}
    return {"ip": st.get("ip"), "user_agent": st.get("ua"), "request_id": st.get("rid")}


def _json(v):
    """Antes/después serializables (fechas, Decimal…)."""
    if v is None:
        return None
    return json.loads(json.dumps(v, default=lambda o: o.isoformat() if isinstance(o, (date, datetime))
                                 else float(o) if isinstance(o, Decimal) else str(o)))


def registrar_auditoria(db, usuario: Usuario | str | None, tabla: str, accion: str, codigo: str | None = None,
                        antes=None, despues=None):
    """Registro de Stock / Insumos (con antes y después). No hace commit."""
    from .models_inv import Auditoria
    email = usuario.email if isinstance(usuario, Usuario) else usuario
    inf = info_request()
    db.add(Auditoria(tabla=tabla, accion=accion, codigo=(str(codigo)[:120] if codigo else None),
                     datos_anteriores=_json(antes), datos_nuevos=_json(despues), usuario_email=email,
                     ip=inf["ip"], user_agent=(inf["user_agent"] or "")[:300] or None,
                     request_id=inf["request_id"]))
    marcar_auditado()


def ip_de(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()[:80]
    return request.client.host if request.client else None


def _usuario_de_cookie(request: Request) -> int | None:
    from .security import COOKIE, leer_token
    tok = request.cookies.get(COOKIE)
    return leer_token(tok) if tok else None


def _registro_generico(uid: int | None, metodo: str, ruta: str, estado: int, ip: str | None):
    from .db import SessionLocal
    try:
        with SessionLocal() as db:
            if uid is not None and not db.get(Usuario, uid):
                uid = None
            db.add(Evento(usuario_id=uid, accion="cambio", detalle={"metodo": metodo, "ruta": ruta[:300],
                                                                     "estado": estado, "ip": ip}))
            db.commit()
    except Exception as e:  # la auditoría nunca tumba la respuesta
        print(f"[auditoria] no se pudo registrar {metodo} {ruta}: {e}")


async def middleware_auditoria(request: Request, call_next):
    import uuid
    ruta = request.url.path
    mutante = request.method in _METODOS and ruta.startswith("/api/")
    st = {"hecho": False, "ip": ip_de(request), "ua": request.headers.get("user-agent"),
          "rid": request.headers.get("x-request-id") or uuid.uuid4().hex[:16]}
    token = _estado.set(st)
    try:
        resp = await call_next(request)
    finally:
        _estado.reset(token)
    if mutante and resp.status_code < 400 and not st["hecho"] and ruta not in _SIN_GENERICO:
        await run_in_threadpool(_registro_generico, _usuario_de_cookie(request), request.method, ruta,
                                resp.status_code, st["ip"])
    return resp
