import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import resultados as R
from ..db import get_db
from ..deps import usuario_actual
from ..models import CompraHerramienta

router = APIRouter(tags=["modelo"])


@router.get("/modelo")
def modelo(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    met = c.metricas or {}
    bt = R.tabla(c.id, "backtest_preds")
    segmentos = []
    agregado = []
    if not bt.empty:
        # Segmentos por rotación (según el promedio reciente, conocido al corte)
        lvl = bt["baseline"] / 3
        seg = pd.cut(lvl, [-0.01, 0.0001, 0.5, 2, np.inf], labels=["Sin ventas recientes", "Baja rotación",
                                                                   "Media rotación", "Alta rotación"])
        for s, g in bt.groupby(seg, observed=True):
            tot = max(g["real"].sum(), 1e-9)
            segmentos.append({"segmento": str(s), "n": int(len(g)),
                              "wape": float(np.abs(g["pred"] - g["real"]).sum() / tot),
                              "wape_baseline": float(np.abs(g["baseline"] - g["real"]).sum() / tot),
                              "cobertura_p90": float((g["real"] <= g["p90"]).mean()),
                              "volumen": float(g["real"].sum())})
        a = bt.groupby("corte")[["real", "pred", "baseline", "p90"]].sum().reset_index()
        agregado = R.registros(a)
    prom = met.get("backtest_promedio", {})
    calibracion = [{"nominal": n, "real": prom.get(f"cobertura_p{n}")} for n in (80, 90, 95)]
    imp = met.get("importancia", [])
    for i in imp:
        i["etiqueta"] = R.ETIQUETA_FEATURE.get(i["feature"], i["feature"])
    bol = R.tabla(c.id, "boletin")
    return {"corrida_id": c.id, "datos_hasta": c.datos_hasta, "promedio": prom,
            "cortes": met.get("cortes", []), "calibracion": calibracion, "importancia": imp,
            "segmentos": segmentos, "agregado": agregado, "boletin": R.registros(bol) if not bol.empty else []}


@router.get("/herramientas")
def herramientas(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    p = R.panel(c.id)
    m = R.matriz_ventas(c.id)
    ult12 = m.iloc[:, -12:].sum(axis=1)
    prev12 = m.iloc[:, -24:-12].sum(axis=1)
    fam_rep = pd.DataFrame({"familia": p.set_index("cod_articulo").reindex(m.index)["familia"],
                            "rep12": ult12, "rep_prev": prev12}).groupby("familia").sum()
    info = p.groupby("familia").agg(maquina=("maquina", "first"), skus=("cod_articulo", "size"),
                                    a_comprar=("comprar", lambda s: int((s > 0).sum())),
                                    inversion=("inversion_usd", "sum"))
    df = info.join(fam_rep)
    filas = db.query(CompraHerramienta.familia, CompraHerramienta.mes, func.sum(CompraHerramienta.cantidad)) \
        .group_by(CompraHerramienta.familia, CompraHerramienta.mes).all()
    hay = bool(filas)
    if hay:
        comp = pd.DataFrame(filas, columns=["familia", "mes", "cantidad"])
        meses = sorted(comp["mes"].unique())
        fin = pd.Period(meses[-1], "M")
        comp["k"] = [(fin - pd.Period(x, "M")).n for x in comp["mes"]]
        h12 = comp[comp["k"] < 12].groupby("familia")["cantidad"].sum()
        hprev = comp[(comp["k"] >= 12) & (comp["k"] < 24)].groupby("familia")["cantidad"].sum()
        df["herr12"] = h12
        df["herr_prev"] = hprev
        df["repuestos_por_herramienta"] = df["rep12"] / df["herr12"].replace(0, np.nan)
        df = df.sort_values(["herr12", "rep12"], ascending=False, na_position="last")
    else:
        df = df.sort_values("rep12", ascending=False)
    df = df.head(300).reset_index()
    return {"hay_datos": hay, "familias": R.registros(df)}
