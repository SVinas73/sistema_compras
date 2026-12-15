"""Tareas programadas (las llama GitHub Actions). Protegidas con SC_CRON_SECRET."""
import hmac

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..inv import email as EM
from ..settings import get_settings

router = APIRouter(prefix="/cron", tags=["cron"])


def _autorizado(authorization: str | None) -> None:
    secreto = get_settings().cron_secret
    if not secreto:
        raise HTTPException(503, "Aviso diario desactivado: falta SC_CRON_SECRET en el servidor")
    dado = (authorization or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(dado.encode(), secreto.encode()):
        raise HTTPException(401, "No autorizado")


@router.post("/insumos-vencimientos")
def insumos_vencimientos(tareas: BackgroundTasks, authorization: str | None = Header(default=None),
                         db: Session = Depends(get_db)):
    _autorizado(authorization)
    from .insumos import revisar_vencimientos
    r = revisar_vencimientos(db)
    ids = r.pop("_ids", [])
    if ids:
        tareas.add_task(EM.enviar_pendientes, ids)
    return r
