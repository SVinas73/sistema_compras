"""API del sistema de compras. `uvicorn backend.app.main:app`

Si existe la web compilada (web/out, o SC_WEB_DIR), también la sirve: así
web y API son un solo servicio en el mismo dominio.
"""
import os
import sys
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .accesos import requiere_modulo
from .auditoria import middleware_auditoria
from .db import crear_tablas
from .routers import (archivos, articulos, auditoria, auth, avisos, corridas, cron, insumos, modelo, orden,
                      reportes, stock, tablero, usuarios)
from .settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))

def _admin_inicial():
    """Con SC_ADMIN_EMAIL y SC_ADMIN_PASSWORD, crea el primer administrador si no hay usuarios."""
    from .db import SessionLocal
    from .models import Usuario
    from .security import hash_password
    from .settings import get_settings
    s = get_settings()
    if not (s.admin_email and s.admin_password):
        return
    with SessionLocal() as db:
        if db.query(Usuario).count() == 0:
            if len(s.admin_password) < 8:
                print("SC_ADMIN_PASSWORD debe tener al menos 8 caracteres: no se creó el administrador")
                return
            db.add(Usuario(email=s.admin_email, nombre=s.admin_email.split("@")[0], rol="admin",
                           password_hash=hash_password(s.admin_password)))
            db.commit()
            print(f"Administrador inicial creado: {s.admin_email}")


@asynccontextmanager
async def _vida(_app):
    crear_tablas()
    _admin_inicial()
    yield


app = FastAPI(title="Sistema de compras de repuestos", version="1.0", docs_url="/api/docs",
              openapi_url="/api/openapi.json", lifespan=_vida)


@app.middleware("http")
async def _cabeceras(request: Request, call_next):
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers.setdefault("X-Frame-Options", "DENY")
    ruta = request.url.path
    if ruta.startswith("/api/"):
        if request.method == "GET":
            resp.headers.setdefault("Cache-Control", "no-store")
    elif ruta.startswith("/_next/static/"):
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"   # nombres con hash
    elif ruta.startswith("/marca/"):
        resp.headers["Cache-Control"] = "public, max-age=86400"                 # símbolo y video
    else:
        resp.headers["Cache-Control"] = "no-cache"
    return resp


# Todo cambio queda registrado (fecha, hora, usuario): ver auditoria.py
app.middleware("http")(middleware_auditoria)


@app.exception_handler(Exception)
async def _error(request: Request, exc: Exception):
    import traceback
    traceback.print_exc()
    return JSONResponse(status_code=500, content={"detail": "Error interno. Revisá el log del servidor."})


# Comunes a todos los módulos
for r in (auth.router, usuarios.router, avisos.router, auditoria.router, cron.router):
    app.include_router(r, prefix="/api")

# Compra de Repuestos: solo quien tiene el módulo
_compras = [Depends(requiere_modulo("compras"))]
for r in (archivos.router, corridas.router, tablero.router, orden.router, articulos.router, modelo.router,
          reportes.router):
    app.include_router(r, prefix="/api", dependencies=_compras)
try:
    from .routers import asistente
    app.include_router(asistente.router, prefix="/api", dependencies=_compras)
except ImportError:
    pass

# Stock e Insumos (cada endpoint pide su módulo y su permiso)
app.include_router(stock.router, prefix="/api")
app.include_router(insumos.router, prefix="/api")


@app.get("/api/salud")
def salud():
    return {"ok": True}


# La web compilada va al final: todo lo que no es /api/* son páginas.
_WEB = os.getenv("SC_WEB_DIR") or str(RAIZ_REPO / "web" / "out")
if os.path.isdir(_WEB):
    app.mount("/", StaticFiles(directory=_WEB, html=True), name="web")
