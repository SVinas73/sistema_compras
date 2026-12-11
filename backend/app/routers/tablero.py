from datetime import date

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import compras as CH, resultados as R
from ..db import get_db
from ..deps import usuario_actual
from ..models import Archivo, Corrida
from .orden import filas_orden, info_limite

router = APIRouter(tags=["tablero"])


def frescura(datos_hasta: str | None) -> dict:
    if not datos_hasta:
        return {"meses": None, "nivel": "sin_datos"}
    hoy = pd.Period(date.today(), "M")
    meses = (hoy - pd.Period(datos_hasta, "M")).n
    nivel = "ok" if meses <= 1 else ("atencion" if meses <= 2 else "vieja")
    return {"meses": int(meses), "nivel": nivel, "datos_hasta": datos_hasta}


@router.get("/tablero")
def tablero(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id.desc()).first()
    en_curso = db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])).first()
    hay_ventas = db.query(Archivo).filter(Archivo.tipo == "ventas", Archivo.activo.is_(True)).count() > 0
    if not c:
        return {"vacio": True, "hay_ventas": hay_ventas, "en_curso": en_curso.id if en_curso else None}

    p = filas_orden(db, c.id)
    ped = p[p["cantidad"] > 0]
    vivos = ped[ped["estado"] != "descartado"]
    # Serie agregada: ventas totales por mes + pronóstico de los próximos 3
    m = R.matriz_ventas(c.id)
    tot = m.sum()
    met = (c.metricas or {}).get("backtest_promedio", {})
    err = float(met.get("error_total_rel", 0.12))
    panel = R.panel(c.id)
    mensual = float(panel["pred_3m"].sum()) / 3
    ultimo = pd.Period(c.datos_hasta, "M")
    serie = [{"mes": d.strftime("%Y-%m"), "real": float(v)} for d, v in tot.items()]
    pron = [{"mes": str(ultimo + k), "esperado": round(mensual, 1),
             "bajo": round(mensual * (1 - err), 1), "alto": round(mensual * (1 + err), 1)} for k in (1, 2, 3)]
    if serie:
        pron.insert(0, {"mes": serie[-1]["mes"], "esperado": serie[-1]["real"], "bajo": serie[-1]["real"],
                        "alto": serie[-1]["real"]})

    urg = (vivos.groupby("urg").agg(skus=("cantidad", "size"), usd=("inversion_final", "sum"))
           .reindex(["critico", "alto", "medio", "bajo"]).fillna(0))
    clase = vivos.groupby("clase_abc").agg(skus=("cantidad", "size"), usd=("inversion_final", "sum"))
    fam = (vivos.groupby("familia").agg(usd=("inversion_final", "sum"), skus=("cantidad", "size"),
                                         maquina=("maquina", "first"))
           .sort_values("usd", ascending=False))
    otras = float(fam["usd"].iloc[40:].sum()) if len(fam) > 40 else 0.0
    n_otras = int(len(fam) - 40) if len(fam) > 40 else 0
    fam = fam.head(40)
    # Cruce urgencia × clase ABC (SKUs e inversión) para el mapa de calor
    cruce = (vivos.groupby(["urg", "clase_abc"]).agg(skus=("cantidad", "size"), usd=("inversion_final", "sum"))
             .reset_index())
    matriz = [{"urgencia": r.urg, "clase": r.clase_abc, "skus": int(r.skus), "usd": float(r.usd)}
              for r in cruce.itertuples()]
    # Distribución de cobertura del catálogo (alcance en meses) para el histograma
    alc = panel["alcance_meses"].replace([np.inf, -np.inf], np.nan).dropna().clip(-1, 24)
    bins = list(range(-1, 25))
    hist, _ = np.histogram(alc, bins=bins)
    decisiones = ped["estado"].value_counts().to_dict()
    # Lo más urgente que todavía no se decidió
    orden_urg = {"critico": 0, "alto": 1, "medio": 2, "bajo": 3}
    top = ped[ped["estado"] == "pendiente"].assign(_o=lambda d: d["urg"].map(orden_urg)) \
        .sort_values(["_o", "ventas_ult_3m"], ascending=[True, False]).head(8)
    urgentes = [{"cod": r.cod_articulo, "nom": r.nom_articulo, "maquina": R.limpiar(r.maquina), "urgencia": r.urg,
                 "cantidad": int(r.cantidad), "inversion": float(r.inversion_final), "stock": float(r.stock_fisico),
                 "ventas_3m": float(r.ventas_ult_3m),
                 "alcance": None if pd.isna(r.alcance_meses) or np.isinf(r.alcance_meses) else float(r.alcance_meses)}
                for r in top.itertuples()]
    hay_compras = CH.activas(db, Archivo.id).first() is not None
    cont = (c.resumen or {}).get("contenedores") or {}
    return {
        "vacio": False, "corrida_id": c.id, "corrida_fin": c.fin.isoformat() if c.fin else None,
        "en_curso": en_curso.id if en_curso else None, "frescura": frescura(c.datos_hasta),
        "kpis": {
            "inversion": float(vivos["inversion_final"].sum()), "skus": int(len(vivos)),
            "unidades": int(vivos["cantidad"].sum()),
            "criticos": int(urg.loc["critico", "skus"] + urg.loc["alto", "skus"]),
            "alertas": int((panel["alerta"] != "").sum()), "skus_activos": int(len(panel)),
            "wape": met.get("wape"), "wape_baseline": met.get("wape_baseline"),
            "cobertura_p90": met.get("cobertura_p90"),
        },
        "serie": serie, "pronostico": pron, "error_total_rel": err,
        "urgencias": [{"urgencia": k, "skus": int(r.skus), "usd": float(r.usd)} for k, r in urg.iterrows()],
        "clases": [{"clase": k, "skus": int(r.skus), "usd": float(r.usd)} for k, r in clase.iterrows()],
        "familias": [{"familia": k, "maquina": R.limpiar(r.maquina), "usd": float(r.usd), "skus": int(r.skus)}
                     for k, r in fam.iterrows()],
        "familias_otras": {"usd": otras, "familias": n_otras},
        "matriz": matriz,
        "alcance": [{"desde": b, "skus": int(n)} for b, n in zip(bins[:-1], hist)],
        "urgentes": urgentes,
        "decisiones": {k: int(decisiones.get(k, 0)) for k in ("pendiente", "aprobado", "descartado")},
        "hay_compras_herramientas": hay_compras,
        # Límite de artículos de la orden (None = todos los sugeridos)
        "limite": info_limite(db, c.id, p),
        # Repuestos cuyo objetivo subió por herramientas que llegan en contenedores
        "contenedores": {"repuestos": int(cont.get("repuestos", 0)), "ajustados": int(cont.get("ajustados", 0)),
                         "unidades_extra": float(cont.get("unidades_extra", 0.0))},
    }
