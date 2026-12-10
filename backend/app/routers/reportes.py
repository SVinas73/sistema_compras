from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from .. import reportes as RP
from ..db import get_db
from ..deps import auditar, usuario_actual
from ..fechas import hoy
from ..models import Usuario

router = APIRouter(prefix="/reportes", tags=["reportes"])
MEDIOS = {"csv": "text/csv; charset=utf-8",
          "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "pdf": "application/pdf"}


@router.get("")
def tipos(_=Depends(usuario_actual)):
    return {"tipos": [{"tipo": k, "titulo": v} for k, v in RP.TIPOS.items()]}


@router.get("/{tipo}")
def reporte(tipo: str, desde: date | None = None, hasta: date | None = None,
            formato: str = Query("json", pattern="^(json|csv|xlsx|pdf)$"),
            estado: str | None = Query(None, pattern="^(aprobado|decidido|todo)$"),
            marca: str | None = Query(None, pattern="^(INGCO|WADFOW|ingco|wadfow)$"),
            clase: str | None = Query(None, pattern="^(REP|NUE|rep|nue)$"),
            db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    if tipo not in RP.TIPOS:
        raise HTTPException(404, "Ese reporte no existe")
    hasta = hasta or hoy()
    desde = desde or (hasta - timedelta(days=30))
    if desde > hasta:
        raise HTTPException(422, "La fecha «desde» es posterior a «hasta».")
    if (hasta - desde).days > 366 * 5:
        raise HTTPException(422, "El período es demasiado largo (máximo 5 años).")
    r = RP.armar(db, tipo, desde, hasta, estado=estado, marca=marca, clase=clase)
    r.por = u.nombre
    if formato == "json":
        return RP.a_json(r)
    contenido = {"csv": RP.a_csv, "xlsx": RP.a_xlsx, "pdf": RP.a_pdf}[formato](r)
    auditar(db, u, "reporte_descargado", tipo=tipo, formato=formato, desde=desde.isoformat(),
            hasta=hasta.isoformat(), filas=len(r.filas))
    db.commit()
    return Response(contenido, media_type=MEDIOS[formato],
                    headers={"Content-Disposition": f'attachment; filename="{r.nombre_archivo(formato)}"'})
