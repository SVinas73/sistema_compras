"""API del sistema de compras. `uvicorn backend.app.main:app`"""
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .db import crear_tablas
from .routers import archivos, articulos, auth, corridas, modelo, orden, tablero, usuarios
from .settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))

@asynccontextmanager
async def _vida(_app):
    crear_tablas()
    yield


app = FastAPI(title="Sistema de compras de repuestos", version="1.0", docs_url="/api/docs",
              openapi_url="/api/openapi.json", lifespan=_vida)


@app.middleware("http")
async def _cabeceras(request: Request, call_next):
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "same-origin"
    if request.url.path.startswith("/api/") and request.method == "GET":
        resp.headers.setdefault("Cache-Control", "no-store")
    return resp


@app.exception_handler(Exception)
async def _error(request: Request, exc: Exception):
    import traceback
    traceback.print_exc()
    return JSONResponse(status_code=500, content={"detail": "Error interno. Revisá el log del servidor."})


for r in (auth.router, usuarios.router, archivos.router, corridas.router, tablero.router, orden.router,
          articulos.router, modelo.router):
    app.include_router(r, prefix="/api")

try:
    from .routers import asistente
    app.include_router(asistente.router, prefix="/api")
except ImportError:
    pass


@app.get("/api/salud")
def salud():
    return {"ok": True}
