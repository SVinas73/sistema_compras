import sys

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import compras as CH, resultados as R
from ..archivos import familia_de
from ..db import get_db
from ..deps import usuario_actual
from ..settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))
from src import config as cfg  # noqa: E402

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
    p = R.panel(c.id).copy()
    # Familia = código de la herramienta (sin prefijo ING- y sin -SP-), igual que
    # en las loading lists de los contenedores.
    p["fam_h"] = p["cod_articulo"].map(familia_de)
    m = R.matriz_ventas(c.id)
    ult12 = m.iloc[:, -12:].sum(axis=1)
    prev12 = m.iloc[:, -24:-12].sum(axis=1)
    fam_rep = pd.DataFrame({"familia": p.set_index("cod_articulo").reindex(m.index)["fam_h"],
                            "rep12": ult12, "rep_prev": prev12}).groupby("familia").sum()
    for col in ("herr_contenedor", "extra_contenedor"):
        if col not in p:
            p[col] = 0.0
    info = p.groupby("fam_h").agg(maquina=("maquina", "first"), skus=("cod_articulo", "size"),
                                  a_comprar=("comprar", lambda s: int((s > 0).sum())),
                                  inversion=("inversion_usd", "sum"),
                                  ajustados=("extra_contenedor", lambda s: int((s.fillna(0) > 0).sum())),
                                  extra_u=("extra_contenedor", lambda s: float(s.fillna(0).sum())))
    info.index.name = "familia"
    df = info.join(fam_rep)
    t = CH.tabla(db)
    hay = not t.empty
    contenedores, sin_repuestos = [], []
    if hay:
        t["mes"] = t["fecha"].str[:7]
        meses = sorted(t["mes"].unique())
        fin = pd.Period(meses[-1], "M")
        t["k"] = [(fin - pd.Period(x, "M")).n for x in t["mes"]]
        df["herr12"] = t[t["k"] < 12].groupby("familia")["cantidad"].sum()
        df["herr_prev"] = t[(t["k"] >= 12) & (t["k"] < 24)].groupby("familia")["cantidad"].sum()
        df["repuestos_por_herramienta"] = df["rep12"] / df["herr12"].replace(0, np.nan)
        # Contenedores recientes o que vienen (los que suben el objetivo de los repuestos)
        foto = pd.Timestamp((c.resumen or {}).get("fecha_foto") or pd.Timestamp.today()).normalize()
        desde = foto - pd.DateOffset(months=cfg.CONTENEDORES_VENTANA_MESES)
        t["dt"] = pd.to_datetime(t["fecha"], errors="coerce")
        vig = t[t["dt"] >= desde]
        df["en_contenedor"] = vig.groupby("familia")["cantidad"].sum()
        df["proximo"] = vig.groupby("familia")["contenedor"].agg(lambda s: " · ".join(sorted(set(x for x in s if x))))
        fams_panel = set(p["fam_h"])
        for (aid, cont, fecha, marca, nombre), g in t.groupby(["archivo_id", "contenedor", "fecha", "marca", "archivo"]):
            con = g["familia"].isin(fams_panel)
            contenedores.append({"archivo_id": int(aid), "contenedor": cont, "fecha": fecha, "marca": marca,
                                 "archivo": nombre, "herramientas": int(g["cod_herramienta"].nunique()),
                                 "unidades": float(g["cantidad"].sum()), "con_repuestos": int(con.sum()),
                                 "vigente": bool(pd.Timestamp(fecha) >= desde)})
            for r in g[~con].itertuples():
                sin_repuestos.append({"cod": r.cod_herramienta, "nombre": r.nombre, "cantidad": float(r.cantidad),
                                      "contenedor": cont})
        contenedores.sort(key=lambda x: x["fecha"], reverse=True)
        df = df.sort_values(["en_contenedor", "herr12", "rep12"], ascending=False, na_position="last")
    else:
        df = df.sort_values("rep12", ascending=False)
    df = df.head(400).reset_index()
    return {"hay_datos": hay, "familias": R.registros(df), "contenedores": contenedores,
            "sin_repuestos": sin_repuestos[:300], "ventana_meses": cfg.CONTENEDORES_VENTANA_MESES,
            "tope_pct": round(cfg.CONTENEDORES_TOPE * 100)}
