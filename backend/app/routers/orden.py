import io
from datetime import datetime

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import resultados as R
from ..db import get_db
from ..deps import auditar, puede_editar, usuario_actual
from ..models import Ajuste, Usuario

router = APIRouter(prefix="/orden", tags=["orden"])
ESTADOS = ("pendiente", "aprobado", "descartado")


def _ajustes(db, cid) -> dict[str, Ajuste]:
    return {a.cod: a for a in db.query(Ajuste).filter(Ajuste.corrida_id == cid)}


def filas_orden(db: Session, cid: int, todos: bool = False) -> pd.DataFrame:
    p = R.panel(cid).copy()
    aj = _ajustes(db, cid)
    if not todos:
        p = p[(p["comprar"] > 0) | p["cod_articulo"].isin(aj.keys())]
    p["cantidad"] = [aj[c].cantidad if c in aj and aj[c].cantidad is not None else q
                     for c, q in zip(p["cod_articulo"], p["comprar"])]
    p["estado"] = [aj[c].estado if c in aj else "pendiente" for c in p["cod_articulo"]]
    p["nota"] = [aj[c].nota if c in aj else "" for c in p["cod_articulo"]]
    p["editado"] = [c in aj and aj[c].cantidad is not None for c in p["cod_articulo"]]
    p["inversion_final"] = (p["cantidad"] * p["Fob"].fillna(0)).round(2)
    p["urg"] = p["urgencia"].map(R.codigo_urgencia)
    return p


def _spark(cid, cods) -> dict:
    m = R.matriz_ventas(cid)
    ult = m.iloc[:, -12:]
    return {c: ult.loc[c].round(1).tolist() for c in cods if c in ult.index}


@router.get("")
def listar(todos: bool = False, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    p = filas_orden(db, c.id, todos)
    orden_urg = {"critico": 0, "alto": 1, "medio": 2, "bajo": 3}
    p = p.assign(_o=p["urg"].map(orden_urg)).sort_values(["_o", "alcance_meses", "inversion_final"],
                                                          ascending=[True, True, False])
    spark = _spark(c.id, p["cod_articulo"].tolist())
    cols = {"cod_articulo": "cod", "nom_articulo": "nom", "familia": "familia", "maquina": "maquina",
            "clase_abc": "clase", "urg": "urgencia", "motivo": "motivo", "alerta": "alerta",
            "comprar": "sugerido", "cantidad": "cantidad", "cant_master": "caja", "Fob": "fob",
            "inversion_final": "inversion", "alcance_meses": "alcance", "prob_demanda": "prob",
            "pred_esperada": "demanda_horizonte", "objetivo": "objetivo", "posicion": "posicion",
            "stock_fisico": "stock", "en_camino": "en_camino", "pendiente_entregar": "pendiente",
            "ventas_ult_3m": "ventas_3m", "tendencia": "tendencia", "meses_desde_ultima_venta": "meses_sin_venta",
            "tamano": "tamano", "estado": "estado", "nota": "nota", "editado": "editado"}
    out = p[list(cols)].rename(columns=cols)
    filas = R.registros(out)
    for f in filas:
        f["spark"] = spark.get(f["cod"], [])
    meses = [d.strftime("%Y-%m") for d in R.matriz_ventas(c.id).columns[-12:]]
    return {"corrida_id": c.id, "datos_hasta": c.datos_hasta, "meses_spark": meses, "filas": filas}


class AjusteIn(BaseModel):
    cantidad: int | None = Field(default=None, ge=0)
    estado: str | None = None
    nota: str | None = Field(default=None, max_length=500)
    restaurar: bool = False


def _aplicar(db, cid, cod, d: AjusteIn, u):
    if d.estado and d.estado not in ESTADOS:
        raise HTTPException(422, "Estado inválido")
    a = db.query(Ajuste).filter(Ajuste.corrida_id == cid, Ajuste.cod == cod).first()
    if not a:
        a = Ajuste(corrida_id=cid, cod=cod)
        db.add(a)
    if d.restaurar:
        a.cantidad = None
    elif d.cantidad is not None:
        a.cantidad = d.cantidad
    if d.estado:
        a.estado = d.estado
    if d.nota is not None:
        a.nota = d.nota
    a.usuario_id = u.id
    return a


@router.patch("/{cod}")
def ajustar(cod: str, d: AjusteIn, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    c = R.corrida_vigente(db)
    if cod not in set(R.panel(c.id)["cod_articulo"]):
        raise HTTPException(404, "Código inexistente en la corrida vigente")
    _aplicar(db, c.id, cod, d, u)
    auditar(db, u, "orden_ajustada", cod=cod, **d.model_dump(exclude_none=True))
    db.commit()
    return {"ok": True}


class Lote(BaseModel):
    cods: list[str]
    estado: str


@router.post("/lote")
def lote(d: Lote, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    c = R.corrida_vigente(db)
    validos = set(R.panel(c.id)["cod_articulo"])
    n = 0
    for cod in d.cods:
        if cod in validos:
            _aplicar(db, c.id, cod, AjusteIn(estado=d.estado), u)
            n += 1
    auditar(db, u, "orden_lote", estado=d.estado, n=n)
    db.commit()
    return {"ok": True, "actualizados": n}


@router.get("/export.xlsx")
def exportar(incluir_pendientes: bool = True, db: Session = Depends(get_db), u=Depends(usuario_actual)):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    c = R.corrida_vigente(db)
    p = filas_orden(db, c.id)
    estados = ["aprobado", "pendiente"] if incluir_pendientes else ["aprobado"]
    p = p[p["estado"].isin(estados) & (p["cantidad"] > 0)].sort_values(["familia", "cod_articulo"])
    hoja = pd.DataFrame({
        "Código": p["cod_articulo"], "Descripción": p["nom_articulo"], "Máquina": p["maquina"].fillna(""),
        "Cantidad": p["cantidad"].astype(int), "Caja": p["cant_master"].fillna(1).astype(int),
        "FOB unit. (USD)": p["Fob"].fillna(0).round(2), "Total (USD)": p["inversion_final"].round(2),
        "Urgencia": p["urg"].str.capitalize(), "Estado": p["estado"].str.capitalize(), "Nota": p["nota"],
    })
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        hoja.to_excel(xw, sheet_name="Orden de compra", index=False, startrow=3)
        ws = xw.sheets["Orden de compra"]
        ws["A1"] = "Orden de compra de repuestos"
        ws["A1"].font = Font(size=14, bold=True)
        ws["A2"] = (f"Datos hasta {c.datos_hasta} · corrida #{c.id} · exportado "
                    f"{datetime.now():%d/%m/%Y %H:%M} por {u.nombre}")
        ws["A2"].font = Font(size=9, color="666666")
        head = PatternFill("solid", fgColor="111827")
        for cell in ws[4]:
            cell.font, cell.fill = Font(bold=True, color="FFFFFF"), head
            cell.alignment = Alignment(vertical="center")
        n = len(hoja) + 4
        ws.cell(row=n + 1, column=3, value="TOTAL").font = Font(bold=True)
        ws.cell(row=n + 1, column=4, value=f"=SUM(D5:D{n})").font = Font(bold=True)
        ws.cell(row=n + 1, column=7, value=f"=SUM(G5:G{n})").font = Font(bold=True)
        for col, w in zip("ABCDEFGHIJ", (22, 34, 40, 10, 7, 14, 13, 10, 11, 30)):
            ws.column_dimensions[col].width = w
        for r in range(5, n + 2):
            ws[f"F{r}"].number_format = ws[f"G{r}"].number_format = '#,##0.00'
        ws.freeze_panes = "A5"
        ws.auto_filter.ref = f"A4:{get_column_letter(hoja.shape[1])}{n}"
    buf.seek(0)
    auditar(db, u, "orden_exportada", lineas=len(hoja))
    db.commit()
    nombre = f"orden_compra_{c.datos_hasta}_{datetime.now():%Y%m%d}.xlsx"
    return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": f'attachment; filename="{nombre}"'})
