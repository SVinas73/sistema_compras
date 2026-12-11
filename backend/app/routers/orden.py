import io
from datetime import datetime

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import resultados as R
from ..db import get_db
from ..deps import auditar, puede_editar, usuario_actual
from ..models import Ajuste, Corrida, OrdenConfig, Usuario

router = APIRouter(prefix="/orden", tags=["orden"])
ESTADOS = ("pendiente", "aprobado", "descartado")


def _ajustes(db, cid) -> dict[str, Ajuste]:
    return {a.cod: a for a in db.query(Ajuste).filter(Ajuste.corrida_id == cid)}


CRITERIOS = {
    "prioridad": "Más urgentes primero (urgencia y meses de stock)",
    "ventas": "Más vendidos primero (últimos 3 meses)",
    "valor": "Mayor facturación primero (clase ABC)",
}
ORDEN_URG = {"critico": 0, "alto": 1, "medio": 2, "bajo": 3}


def config_orden(db: Session, cid: int) -> OrdenConfig | None:
    return db.get(OrdenConfig, cid)


def _rankear(p: pd.DataFrame, criterio: str) -> pd.DataFrame:
    """Ordena las líneas sugeridas según el criterio del límite."""
    if criterio == "ventas":
        return p.sort_values(["ventas_ult_3m", "inversion_final"], ascending=[False, False])
    if criterio == "valor":
        return p.sort_values(["ingresos", "ventas_ult_3m"], ascending=[False, False])
    return p.assign(_o=p["urg"].map(ORDEN_URG)).sort_values(
        ["_o", "alcance_meses", "inversion_final"], ascending=[True, True, False]).drop(columns="_o")


def filas_orden(db: Session, cid: int, todos: bool = False) -> pd.DataFrame:
    """Líneas de la orden con las decisiones del comprador y el límite de artículos.
    TODO lo que muestra la orden (tablero, gráficas, Excel, reportes, asistente)
    sale de acá, así todo respeta el mismo límite."""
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
    p["fuera_limite"] = False
    cfg = config_orden(db, cid)
    if cfg and cfg.limite is not None:
        # Las decisiones explícitas (aprobado o cantidad editada) siempre quedan y
        # cuentan dentro del límite; el resto se completa por el criterio elegido.
        manual = {c for c, a in aj.items() if a.estado == "aprobado" or a.cantidad is not None}
        cand = p[(p["comprar"] > 0) & (p["estado"] != "descartado")]
        fijos = cand[cand["cod_articulo"].isin(manual)]
        resto = _rankear(cand[~cand["cod_articulo"].isin(manual)], cfg.criterio)
        quedan = set(fijos["cod_articulo"]) | set(resto["cod_articulo"].head(max(0, cfg.limite - len(fijos))))
        fuera = (p["comprar"] > 0) & ~p["cod_articulo"].isin(quedan) & (p["estado"] != "descartado")
        p.loc[fuera, "fuera_limite"] = True
        p.loc[fuera, "cantidad"] = 0
        p["inversion_final"] = (p["cantidad"] * p["Fob"].fillna(0)).round(2)
    return p


def info_limite(db: Session, cid: int, p: pd.DataFrame | None = None) -> dict:
    """Resumen del límite para mostrar en la orden, el tablero y los avisos."""
    cfg = config_orden(db, cid)
    p = filas_orden(db, cid) if p is None else p
    sugeridas = p[(p["comprar"] > 0) & (p["estado"] != "descartado")]
    fuera = p[p["fuera_limite"]]
    return {"limite": cfg.limite if cfg else None, "criterio": cfg.criterio if cfg else "prioridad",
            "criterios": CRITERIOS, "sugeridas": int(len(sugeridas)), "fuera": int(len(fuera)),
            "usd_fuera": round(float((fuera["comprar"] * fuera["Fob"].fillna(0)).sum()), 2)}


def totales_con_limite(db: Session, cid: int) -> dict | None:
    """Totales de la orden con el límite aplicado (igual que el tablero), para
    el historial de corridas y de órdenes. None si esa corrida no tiene límite."""
    cfg = config_orden(db, cid)
    if not cfg or cfg.limite is None:
        return None
    try:
        o = filas_orden(db, cid)
    except Exception:   # sin resultados guardados de esa corrida
        return None
    if o.empty:
        return None
    vivos = o[(o["cantidad"] > 0) & (o["estado"] != "descartado")]
    sugeridas = o[(o["comprar"] > 0) & (o["estado"] != "descartado")]
    return {"limite": cfg.limite, "sugeridas": int(len(sugeridas)), "lineas": int(len(vivos)),
            "unidades": int(vivos["cantidad"].sum()), "usd": round(float(vivos["inversion_final"].sum()), 2)}


def _spark(cid, cods) -> dict:
    m = R.matriz_ventas(cid)
    ult = m.iloc[:, -12:]
    return {c: ult.loc[c].round(1).tolist() for c in cods if c in ult.index}


def _cantidad(a: Ajuste) -> int:
    return a.cantidad if a.cantidad is not None else (a.sugerido or 0)


@router.get("/historial")
def historial(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    """Todas las órdenes generadas: lo sugerido y lo que se decidió en cada una."""
    corridas = db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id.desc()).all()
    if not corridas:
        return {"ordenes": []}
    vigente = corridas[0].id
    nombres = {u.id: u.nombre for u in db.query(Usuario).all()}
    por_corrida: dict[int, list[Ajuste]] = {}
    for a in db.query(Ajuste).filter(Ajuste.corrida_id.in_([c.id for c in corridas])):
        por_corrida.setdefault(a.corrida_id, []).append(a)
    out = []
    for c in corridas:
        aj = por_corrida.get(c.id, [])
        apr = [a for a in aj if a.estado == "aprobado" and _cantidad(a) > 0]
        r = c.resumen or {}
        out.append({
            "corrida_id": c.id, "vigente": c.id == vigente, "datos_hasta": c.datos_hasta,
            "fecha": (c.fin or c.creada).isoformat(), "por": nombres.get(c.iniciada_por_id),
            "sugerido": {"lineas": r.get("skus_a_comprar", 0), "unidades": r.get("unidades", 0),
                         "usd": round(r.get("inversion_usd", 0.0), 2)},
            # con límite de artículos: lo que de verdad lleva la orden
            "con_limite": totales_con_limite(db, c.id),
            "aprobado": {"lineas": len(apr), "unidades": sum(_cantidad(a) for a in apr),
                         "usd": round(sum(_cantidad(a) * (a.fob or 0) for a in apr), 2),
                         "usd_completo": all(a.fob is not None for a in apr)},
            "descartadas": sum(1 for a in aj if a.estado == "descartado"),
            "ultima_decision": max((a.actualizado for a in aj), default=None),
        })
        if out[-1]["ultima_decision"]:
            out[-1]["ultima_decision"] = out[-1]["ultima_decision"].isoformat()
    return {"ordenes": out}


@router.get("")
def listar(todos: bool = False, corrida: int | None = None, db: Session = Depends(get_db),
           _=Depends(usuario_actual)):
    c = R.corrida_ok(db, corrida)
    if R.panel(c.id).empty:
        return _orden_sin_resultados(db, c)
    completo = filas_orden(db, c.id, todos)
    lim = info_limite(db, c.id, completo if not todos else None)
    fuera = completo[completo["fuera_limite"]]
    p = completo[~completo["fuera_limite"]] if not todos else completo
    p = p.assign(_o=p["urg"].map(ORDEN_URG)).sort_values(["_o", "alcance_meses", "inversion_final"],
                                                         ascending=[True, True, False])
    spark = _spark(c.id, p["cod_articulo"].tolist())
    cols = {"cod_articulo": "cod", "nom_articulo": "nom", "familia": "familia", "maquina": "maquina",
            "clase_abc": "clase", "urg": "urgencia", "motivo": "motivo", "alerta": "alerta",
            "comprar": "sugerido", "cantidad": "cantidad", "cant_master": "caja", "Fob": "fob",
            "inversion_final": "inversion", "alcance_meses": "alcance", "prob_demanda": "prob",
            "pred_esperada": "demanda_horizonte", "objetivo": "objetivo", "posicion": "posicion",
            "stock_fisico": "stock", "en_camino": "en_camino", "pedido_semanal": "ya_pedido",
            "pedido_ref": "ya_pedido_ref", "pendiente_entregar": "pendiente",
            "ventas_ult_3m": "ventas_3m", "tendencia": "tendencia", "meses_desde_ultima_venta": "meses_sin_venta",
            "tamano": "tamano", "estado": "estado", "nota": "nota", "editado": "editado"}
    p = p.reindex(columns=list(dict.fromkeys(list(p.columns) + list(cols))))  # corridas viejas sin columnas nuevas
    out = p[list(cols)].rename(columns=cols)
    filas = R.registros(out)
    for f in filas:
        f["spark"] = spark.get(f["cod"], [])
    meses = [d.strftime("%Y-%m") for d in R.matriz_ventas(c.id).columns[-12:]]
    fuera = _rankear(fuera, lim["criterio"])
    return {"corrida_id": c.id, "datos_hasta": c.datos_hasta, "meses_spark": meses, "filas": filas,
            "editable": c.id == R.corrida_vigente(db).id, "completa": True, "cubiertos": _cubiertos(c.id),
            "limite": lim,
            "fuera_limite": R.registros(fuera[["cod_articulo", "nom_articulo", "urg", "comprar", "Fob",
                                               "ventas_ult_3m", "alcance_meses"]].rename(columns={
                "cod_articulo": "cod", "nom_articulo": "nom", "urg": "urgencia", "comprar": "sugerido",
                "Fob": "fob", "ventas_ult_3m": "ventas_3m", "alcance_meses": "alcance"}))}


class LimiteIn(BaseModel):
    limite: int | None = Field(default=None, ge=1, le=100000)
    criterio: str = "prioridad"


@router.get("/limite")
def ver_limite(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    return info_limite(db, c.id)


@router.put("/limite")
def poner_limite(d: LimiteIn, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    """Cuántos artículos lleva la orden vigente (None = todos los sugeridos)."""
    if d.criterio not in CRITERIOS:
        raise HTTPException(422, "Criterio inválido")
    c = R.corrida_vigente(db)
    cfg = config_orden(db, c.id) or OrdenConfig(corrida_id=c.id)
    cfg.limite, cfg.criterio, cfg.usuario_id = d.limite, d.criterio, u.id
    db.add(cfg)
    auditar(db, u, "orden_limite", corrida=c.id, limite=d.limite, criterio=d.criterio)
    db.commit()
    return info_limite(db, c.id)


def _cubiertos(cid: int) -> list[dict]:
    """Códigos que NO se piden porque ya están en las planillas semanales."""
    p = R.panel(cid)
    if "pedido_semanal" not in p:
        return []
    x = p[(p["pedido_semanal"].fillna(0) > 0) & (p["comprar"].fillna(0) <= 0)] \
        .sort_values("pedido_semanal", ascending=False)
    return R.registros(x[["cod_articulo", "nom_articulo", "pedido_semanal", "pedido_ref", "stock_fisico",
                          "objetivo"]].rename(columns={"cod_articulo": "cod", "nom_articulo": "nom",
                                                       "pedido_semanal": "ya_pedido", "pedido_ref": "ref",
                                                       "stock_fisico": "stock"}))


def _orden_sin_resultados(db, c) -> dict:
    """Orden vieja cuyos resultados ya no están: se arma con las decisiones guardadas."""
    filas = []
    for a in db.query(Ajuste).filter(Ajuste.corrida_id == c.id).order_by(Ajuste.cod):
        if a.estado == "pendiente" and a.cantidad is None:
            continue                                   # sin decisión real
        q = _cantidad(a)
        filas.append({"cod": a.cod, "nom": a.nom or "", "familia": "", "maquina": None, "clase": None,
                      "urgencia": "bajo", "motivo": "", "alerta": "", "sugerido": a.sugerido, "cantidad": q,
                      "caja": None, "fob": a.fob, "inversion": round(q * a.fob, 2) if a.fob is not None else None,
                      "estado": a.estado, "nota": a.nota, "editado": a.cantidad is not None, "spark": []})
    return {"corrida_id": c.id, "datos_hasta": c.datos_hasta, "meses_spark": [], "filas": filas,
            "editable": False, "completa": False}


class AjusteIn(BaseModel):
    cantidad: int | None = Field(default=None, ge=0)
    estado: str | None = None
    nota: str | None = Field(default=None, max_length=500)
    restaurar: bool = False


def _aplicar(db, cid, cod, d: AjusteIn, u, fila=None):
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
    if fila is not None:                         # copia para el historial
        a.nom, a.sugerido = str(fila["nom_articulo"]), int(fila["comprar"])
        fob = fila["Fob"]
        a.fob = float(fob) if fob == fob and fob is not None else None
    return a


@router.patch("/{cod}")
def ajustar(cod: str, d: AjusteIn, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    c = R.corrida_vigente(db)
    filas = _por_codigo(c.id)
    if cod not in filas:
        raise HTTPException(404, "Código inexistente en la corrida vigente")
    _aplicar(db, c.id, cod, d, u, filas[cod])
    auditar(db, u, "orden_ajustada", cod=cod, **d.model_dump(exclude_none=True))
    db.commit()
    return {"ok": True}


def _por_codigo(cid) -> dict:
    p = R.panel(cid)
    return {r["cod_articulo"]: r for r in p[["cod_articulo", "nom_articulo", "comprar", "Fob"]].to_dict("records")}


class Lote(BaseModel):
    cods: list[str]
    estado: str


@router.post("/lote")
def lote(d: Lote, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    c = R.corrida_vigente(db)
    filas = _por_codigo(c.id)
    n = 0
    for cod in d.cods:
        if cod in filas:
            _aplicar(db, c.id, cod, AjusteIn(estado=d.estado), u, filas[cod])
            n += 1
    auditar(db, u, "orden_lote", estado=d.estado, n=n)
    db.commit()
    return {"ok": True, "actualizados": n}


@router.get("/export.xlsx")
def exportar(incluir_pendientes: bool = True, corrida: int | None = None, db: Session = Depends(get_db),
             u=Depends(usuario_actual)):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    c = R.corrida_ok(db, corrida)
    if R.panel(c.id).empty:
        raise HTTPException(410, "Los resultados de esta corrida ya no están; solo se conservan sus decisiones.")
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
