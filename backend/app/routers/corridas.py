import subprocess
import sys

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import auditar, puede_editar, usuario_actual
from ..models import Archivo, Corrida, Usuario, ahora
from ..settings import RAIZ_REPO, get_settings

router = APIRouter(prefix="/corridas", tags=["corridas"])


def corrida_out(c: Corrida, nombres: dict | None = None, log: bool = False) -> dict:
    d = {"id": c.id, "estado": c.estado, "fase": c.fase, "progreso": c.progreso, "mensaje": c.mensaje,
         "creada": c.creada.isoformat(), "inicio": c.inicio.isoformat() if c.inicio else None,
         "fin": c.fin.isoformat() if c.fin else None, "error": c.error, "datos_hasta": c.datos_hasta,
         "resumen": c.resumen or {}, "archivos": c.archivos or [],
         "iniciada_por": (nombres or {}).get(c.iniciada_por_id),
         "precision": (c.metricas or {}).get("backtest_promedio", {}).get("wape")}
    if log:
        f = get_settings().runs / str(c.id) / "log.txt"
        d["log"] = f.read_text(errors="ignore")[-6000:] if f.exists() else ""
    return d


def _vigilar(db: Session):
    """Marca como error corridas cuyo proceso murió sin avisar."""
    for c in db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])):
        vivo = False
        if c.pid:
            try:
                import os
                os.kill(c.pid, 0)
                vivo = True
            except OSError:
                vivo = False
        if not vivo and (ahora() - c.creada.replace(tzinfo=c.creada.tzinfo or ahora().tzinfo)).total_seconds() > 30:
            c.estado, c.error, c.fin = "error", "El proceso terminó inesperadamente", ahora()
    db.commit()


def lanzar(db: Session, usuario: Usuario | None) -> Corrida:
    _vigilar(db)
    if db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])).first():
        raise HTTPException(409, "Ya hay una corrida en curso")
    if not db.query(Archivo).filter(Archivo.tipo == "ventas", Archivo.activo.is_(True)).first():
        raise HTTPException(400, "Falta la planilla de ventas. Cargala en «Datos».")
    c = Corrida(estado="pendiente", iniciada_por_id=usuario.id if usuario else None,
                mensaje="En cola")
    db.add(c)
    db.commit()
    carpeta = get_settings().runs / str(c.id)
    carpeta.mkdir(parents=True, exist_ok=True)
    log = open(carpeta / "log.txt", "w")
    proc = subprocess.Popen([sys.executable, "-u", "-m", "backend.app.worker", str(c.id)],
                            cwd=RAIZ_REPO, stdout=log, stderr=subprocess.STDOUT)
    c.pid = proc.pid
    auditar(db, usuario, "corrida_iniciada", id=c.id)
    db.commit()
    return c


@router.get("")
def listar(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    _vigilar(db)
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    return [corrida_out(c, nombres) for c in db.query(Corrida).order_by(Corrida.id.desc()).limit(50)]


@router.post("")
def crear(db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    return corrida_out(lanzar(db, u), {u.id: u.nombre})


@router.get("/{cid}")
def ver(cid: int, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = db.get(Corrida, cid)
    if not c:
        raise HTTPException(404, "Corrida no encontrada")
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    return corrida_out(c, nombres, log=True)
