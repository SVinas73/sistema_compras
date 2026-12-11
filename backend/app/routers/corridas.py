import os
import subprocess
import sys
from datetime import timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..almacen import AlmacenError, almacen
from ..deps import auditar, puede_editar, solo_admin, usuario_actual
from ..models import Ajuste, Archivo, Corrida, Usuario, Vector, ahora
from ..settings import RAIZ_REPO, get_settings

router = APIRouter(prefix="/corridas", tags=["corridas"])

# Cuánto se espera antes de dar por perdida una corrida (minutos)
ESPERA_ARRANQUE = {"github": 15, "local": 0.5}   # pendiente sin que nadie la tome
ESPERA_SENAL = 20                                 # corriendo sin dar señales


def corrida_out(c: Corrida, nombres: dict | None = None, log: bool = False) -> dict:
    d = {"id": c.id, "estado": c.estado, "fase": c.fase, "progreso": c.progreso, "mensaje": c.mensaje,
         "creada": c.creada.isoformat(), "inicio": c.inicio.isoformat() if c.inicio else None,
         "fin": c.fin.isoformat() if c.fin else None, "error": c.error, "datos_hasta": c.datos_hasta,
         "resumen": c.resumen or {}, "archivos": c.archivos or [],
         "iniciada_por": (nombres or {}).get(c.iniciada_por_id),
         "precision": (c.metricas or {}).get("backtest_promedio", {}).get("wape")}
    if log:
        if c.log:
            d["log"] = c.log[-6000:]
        else:   # corridas anteriores a guardar el registro en la base
            f = get_settings().runs / str(c.id) / "log.txt"
            d["log"] = f.read_text(errors="ignore")[-6000:] if f.exists() else ""
    return d


def _con_zona(dt):
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _minutos_desde(dt) -> float:
    return (ahora() - _con_zona(dt)).total_seconds() / 60


def _vigilar(db: Session):
    """Marca como error las corridas que nadie tomó o que dejaron de dar señales."""
    ejecutor = get_settings().ejecutor
    for c in db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])):
        if ejecutor == "local" and c.pid:
            try:
                os.kill(c.pid, 0)
                continue                      # el proceso sigue vivo
            except OSError:
                if _minutos_desde(c.creada) > ESPERA_ARRANQUE["local"]:
                    c.estado, c.error, c.fin = "error", "El proceso terminó inesperadamente", ahora()
                continue
        if c.estado == "pendiente" and _minutos_desde(c.creada) > ESPERA_ARRANQUE.get(ejecutor, 15):
            c.estado, c.fin = "error", ahora()
            c.error = c.mensaje = ("GitHub Actions no arrancó la corrida. Revisá la pestaña «Actions» del "
                                   "repositorio y que el token de GitHub siga vigente." if ejecutor == "github"
                                   else "La corrida no arrancó. Probá procesar de nuevo.")
        elif c.estado == "corriendo" and _minutos_desde(c.actualizada or c.inicio or c.creada) > ESPERA_SENAL:
            c.estado, c.fin = "error", ahora()
            c.error = c.mensaje = "La corrida dejó de responder. Probá procesar de nuevo."
    db.commit()


def _disparar_github(c: Corrida) -> None:
    """Pide a GitHub que ejecute el workflow «procesar.yml» con esta corrida."""
    s = get_settings()
    url = f"{s.github_api}/repos/{s.github_repo}/actions/workflows/{s.github_workflow}/dispatches"
    try:
        r = httpx.post(url, timeout=20, json={"ref": s.github_ref, "inputs": {"corrida_id": str(c.id)}},
                       headers={"Authorization": f"Bearer {s.github_token}",
                                "Accept": "application/vnd.github+json",
                                "X-GitHub-Api-Version": "2022-11-28"})
    except httpx.HTTPError as e:
        raise RuntimeError(f"No se pudo contactar a GitHub ({e.__class__.__name__}). Probá de nuevo en un rato.")
    if r.status_code in (200, 204):
        return
    if r.status_code == 401:
        raise RuntimeError("GitHub rechazó el token (SC_GITHUB_TOKEN): venció o no es válido. Creá uno nuevo.")
    if r.status_code == 403:
        raise RuntimeError("El token de GitHub no tiene permiso para ejecutar Actions en el repositorio "
                           "(necesita «Actions: Read and write»).")
    if r.status_code == 404:
        raise RuntimeError(f"GitHub no encuentra el workflow «{s.github_workflow}» en «{s.github_repo}» "
                           f"(rama {s.github_ref}). ¿Está mergeado a esa rama?")
    raise RuntimeError(f"GitHub respondió {r.status_code}: {r.text[:200]}")


def _lanzar_local(c: Corrida) -> None:
    carpeta = get_settings().runs / str(c.id)
    carpeta.mkdir(parents=True, exist_ok=True)
    log = open(carpeta / "log.txt", "w")
    proc = subprocess.Popen([sys.executable, "-u", "-m", "backend.app.worker", str(c.id)],
                            cwd=RAIZ_REPO, stdout=log, stderr=subprocess.STDOUT)
    c.pid = proc.pid


def lanzar(db: Session, usuario: Usuario | None) -> Corrida:
    _vigilar(db)
    if db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])).first():
        raise HTTPException(409, "Ya hay una corrida en curso")
    if not db.query(Archivo).filter(Archivo.tipo == "ventas", Archivo.activo.is_(True)).first():
        raise HTTPException(400, "Falta la planilla de ventas. Cargala en «Datos».")
    ejecutor = get_settings().ejecutor
    c = Corrida(estado="pendiente", iniciada_por_id=usuario.id if usuario else None,
                mensaje="Esperando a GitHub Actions" if ejecutor == "github" else "En cola")
    db.add(c)
    db.commit()
    try:
        if ejecutor == "github":
            _disparar_github(c)
        else:
            _lanzar_local(c)
    except Exception as e:
        c.estado, c.fin = "error", ahora()
        c.error = c.mensaje = str(e)[:290]
        db.commit()
        raise HTTPException(502, str(e))
    auditar(db, usuario, "corrida_iniciada", id=c.id, ejecutor=ejecutor)
    db.commit()
    return c


@router.get("")
def listar(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    _vigilar(db)
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    from .orden import totales_con_limite
    out = []
    for c in db.query(Corrida).order_by(Corrida.id.desc()).limit(50):
        d = corrida_out(c, nombres)
        # si el comprador limitó la orden, se muestra lo que lleva (igual que el tablero)
        d["orden_limitada"] = totales_con_limite(db, c.id) if c.estado == "ok" else None
        out.append(d)
    return out


@router.post("")
def crear(db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    return corrida_out(lanzar(db, u), {u.id: u.nombre})


@router.get("/{cid}")
def ver(cid: int, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    _vigilar(db)
    c = db.get(Corrida, cid)
    if not c:
        raise HTTPException(404, "Corrida no encontrada")
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    return corrida_out(c, nombres, log=True)


@router.delete("/{cid}")
def eliminar(cid: int, db: Session = Depends(get_db), u: Usuario = Depends(solo_admin)):
    """Borra una corrida (p. ej. una de prueba) con su orden y sus decisiones.
    Si era la vigente, pasa a serlo la anterior."""
    _vigilar(db)
    c = db.get(Corrida, cid)
    if not c:
        raise HTTPException(404, "Corrida no encontrada")
    if c.estado in ("pendiente", "corriendo"):
        raise HTTPException(409, "No se puede borrar una corrida en curso.")
    try:
        almacen().borrar_carpeta(f"runs/{cid}")
    except AlmacenError as e:
        raise HTTPException(502, str(e))
    decisiones = db.query(Ajuste).filter(Ajuste.corrida_id == cid).delete(synchronize_session=False)
    db.query(Vector).filter(Vector.corrida_id == cid).delete(synchronize_session=False)
    auditar(db, u, "corrida_borrada", id=cid, datos_hasta=c.datos_hasta, decisiones=decisiones)
    db.delete(c)
    db.commit()
    from .. import resultados as R          # que no quede nada de ella en memoria
    R._leer.cache_clear()
    R.matriz_ventas.cache_clear()
    return {"ok": True, "decisiones_borradas": decisiones}

