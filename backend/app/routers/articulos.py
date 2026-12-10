import sys
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import resultados as R
from ..db import get_db
from ..deps import usuario_actual
from ..indice import indice_de
from ..models import Ajuste, Archivo, CompraHerramienta, Corrida, PedidoLinea
from ..settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))
from src import config as cfg  # noqa: E402

router = APIRouter(tags=["articulos"])


def _f(v, nd=1):
    v = R.limpiar(v)
    return None if v is None else round(v, nd)


@router.get("/buscar")
def buscar(q: str, k: int = 12, coleccion: str | None = None, db: Session = Depends(get_db),
           _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    idx = indice_de(c.id)
    if idx is None:
        return {"resultados": []}
    res = idx.buscar(q, k=min(k, 50), coleccion=coleccion)
    p = R.panel(c.id).set_index("cod_articulo")
    out = []
    for _, r in res.iterrows():
        d = {"tipo": r["coleccion"], "ref": r["ref"], "score": round(float(r["score"]), 4)}
        if r["coleccion"] == "repuesto" and r["ref"] in p.index:
            x = p.loc[r["ref"]]
            d |= {"nom": x["nom_articulo"], "maquina": R.limpiar(x.get("maquina")), "familia": x["familia"],
                  "comprar": int(x["comprar"]), "urgencia": R.codigo_urgencia(x["urgencia"]),
                  "stock": _f(x["stock_fisico"])}
        else:
            fam = p[p["familia"] == r["ref"]]
            d |= {"nom": R.limpiar(fam["maquina"].dropna().iloc[0]) if fam["maquina"].notna().any() else None,
                  "skus": int(len(fam)), "comprar": int((fam["comprar"] > 0).sum())}
        out.append(d)
    return {"resultados": out}


def _cascada(x) -> list[dict]:
    nivel = int(cfg.PERCENTIL_POR_CLASE[x["clase_abc"]] * 100)
    sin_tope = float(x.get(f"p{nivel}") or 0)
    pasos = [{"id": "demanda", "label": f"Demanda esperada ({cfg.HORIZONTE} meses)", "valor": _f(x["pred_esperada"]),
              "tipo": "suma"},
             {"id": "seguridad", "label": f"Colchón de seguridad (escenario P{nivel})",
              "valor": _f(sin_tope - x["pred_esperada"]), "tipo": "suma"}]
    if x["objetivo"] < sin_tope - 1e-6:
        pasos.append({"id": "tope", "label": "Tope de sensatez (máx. histórico × "
                      f"{cfg.TOPE_FACTOR})", "valor": _f(x["objetivo"] - sin_tope), "tipo": "resta"})
    pasos += [{"id": "objetivo", "label": "Stock objetivo", "valor": _f(x["objetivo"]), "tipo": "total"},
              {"id": "stock", "label": "Stock físico", "valor": _f(-x["stock_fisico"]), "tipo": "resta"},
              {"id": "camino", "label": "En camino (ya pedido)", "valor": _f(-x["en_camino"]), "tipo": "resta"}]
    if (x.get("pedido_semanal") or 0) > 0:
        pasos.append({"id": "semanal", "label": "Ya pedido en planillas semanales",
                      "valor": _f(-x["pedido_semanal"]), "tipo": "resta"})
    pasos += [
              {"id": "pendiente", "label": "Pendiente de entregar", "valor": _f(x["pendiente_entregar"]),
               "tipo": "suma"},
              {"id": "necesidad", "label": "Necesidad neta", "valor": _f(x["necesidad"]), "tipo": "total"}]
    if x["comprar"] > 0:
        pasos.append({"id": "caja", "label": f"Redondeo a caja de {int(x['cant_master'] or 1)}",
                      "valor": _f(x["comprar"] - max(x["necesidad"], 0)), "tipo": "suma"})
    pasos.append({"id": "comprar", "label": "Comprar", "valor": int(x["comprar"]), "tipo": "total"})
    return pasos


def _explicacion(x, hist12) -> list[dict]:
    """Razones en lenguaje simple, generadas SOLO desde los datos."""
    out = []
    v3, v12 = float(x["ventas_ult_3m"] or 0), float(sum(hist12))
    out.append({"tono": "neutro", "texto": f"Vendió {v3:g} u. en los últimos 3 meses y {v12:g} u. en 12 meses."})
    t = x.get("tendencia")
    if t is not None and np.isfinite(t):
        if t >= 1.25:
            out.append({"tono": "sube", "texto": f"Ventas en aumento: el ritmo de 3 meses es {t:.1f}× el de 6 meses."})
        elif t <= 0.75:
            out.append({"tono": "baja", "texto": f"Ventas en baja: el ritmo de 3 meses es {t:.1f}× el de 6 meses."})
    msv = x.get("meses_desde_ultima_venta") or 0
    if msv >= 3:
        out.append({"tono": "baja", "texto": f"Lleva {int(msv)} meses sin venderse."})
    out.append({"tono": "neutro", "texto": f"Probabilidad de venta en los próximos 3 meses: {x['prob_demanda']:.0f}%."})
    nivel = int(cfg.PERCENTIL_POR_CLASE[x["clase_abc"]] * 100)
    out.append({"tono": "neutro", "texto": f"Clase {x['clase_abc']} por facturación: se cubre el escenario P{nivel} "
                                           f"(alcanza en el {nivel}% de los casos)."})
    if x["objetivo"] < (x.get(f"p{nivel}") or 0) - 1e-6:
        out.append({"tono": "info", "texto": "Se aplicó el tope de sensatez: el escenario superaba lo máximo que "
                                             "vendió históricamente."})
    if x.get("alerta"):
        out.append({"tono": "alerta", "texto": "Sin stock y sin pedidos en camino: los meses sin venta pueden ser "
                                               "venta perdida. Revisalo a mano."})
    ya = x.get("pedido_semanal")
    if ya is not None and ya == ya and ya > 0:
        out.append({"tono": "info", "texto": f"Ya se pidieron {ya:g} u. ({x.get('pedido_ref') or 'planillas semanales'}) "
                                             "que el ERP todavía no muestra en camino: se descuentan de la compra."})
    lt = cfg.LEAD_TIME_MESES
    a = x.get("alcance_meses")
    if a is not None and np.isfinite(a):
        if a < lt:
            out.append({"tono": "alerta", "texto": f"El stock alcanza ~{max(a, 0):.1f} meses y el proveedor tarda "
                                                   f"{lt}: se quiebra antes de que llegue un pedido."})
    return out


@router.get("/articulos/{cod}")
def detalle(cod: str, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    p = R.panel(c.id)
    fila = p[p["cod_articulo"] == cod]
    if fila.empty:
        raise HTTPException(404, "Código no encontrado en la corrida vigente")
    x = fila.iloc[0].to_dict()
    m = R.matriz_ventas(c.id)
    serie = m.loc[cod] if cod in m.index else pd.Series(dtype=float)
    historia = [{"mes": d.strftime("%Y-%m"), "ventas": float(v)} for d, v in serie.items()]
    ultimo = pd.Period(c.datos_hasta, "M")
    H = cfg.HORIZONTE
    pron = [{"mes": str(ultimo + k), "esperado": _f(x["pred_esperada"] / H, 2), "p80": _f(x["p80"] / H, 2),
             "p90": _f(x["p90"] / H, 2), "p95": _f(x["p95"] / H, 2)} for k in range(1, H + 1)]
    # Cobertura acumulada: ¿hasta cuándo alcanza el stock y qué cambia con la compra?
    aj = db.query(Ajuste).filter(Ajuste.corrida_id == c.id, Ajuste.cod == cod).first()
    cant = aj.cantidad if aj and aj.cantidad is not None else int(x["comprar"])
    nivel = int(cfg.PERCENTIL_POR_CLASE[x["clase_abc"]] * 100)
    cobertura = []
    for k in range(0, H + 1):
        cobertura.append({"mes": str(ultimo + k), "k": k,
                          "demanda": _f(x["pred_esperada"] * k / H, 2),
                          "prudente": _f(x["objetivo"] * k / H, 2),
                          "stock": _f(x["posicion"], 2),
                          "con_compra": _f(x["posicion"] + (cant if k >= cfg.LEAD_TIME_MESES else 0), 2)})
    bt = R.tabla(c.id, "backtest_preds")
    track = []
    if not bt.empty:
        b = bt[bt["cod_articulo"] == cod]
        track = [{"corte": r.corte, "real": float(r.real), "pred": round(float(r.pred), 2),
                  "p90": round(float(r.p90), 2)} for r in b.itertuples()]
    herm = p[(p["familia"] == x["familia"]) & (p["cod_articulo"] != cod)] \
        .sort_values("ventas_ult_3m", ascending=False).head(10)
    hermanos = [{"cod": r.cod_articulo, "nom": r.nom_articulo, "ventas_3m": _f(r.ventas_ult_3m),
                 "comprar": int(r.comprar), "urgencia": R.codigo_urgencia(r.urgencia)} for r in herm.itertuples()]
    compras = db.query(CompraHerramienta.mes, func.sum(CompraHerramienta.cantidad)) \
        .filter(CompraHerramienta.familia == x["familia"]).group_by(CompraHerramienta.mes) \
        .order_by(CompraHerramienta.mes).all()
    # Lo que se aprobó de este código en órdenes anteriores
    previas = db.query(Ajuste, Corrida).join(Corrida, Corrida.id == Ajuste.corrida_id) \
        .filter(Ajuste.cod == cod, Ajuste.corrida_id != c.id, Ajuste.estado == "aprobado", Corrida.estado == "ok") \
        .order_by(Corrida.id.desc()).limit(12).all()
    pedidos = [{"corrida_id": cr.id, "datos_hasta": cr.datos_hasta, "fecha": aj_.actualizado.isoformat(),
                "cantidad": aj_.cantidad if aj_.cantidad is not None else aj_.sugerido, "sugerido": aj_.sugerido}
               for aj_, cr in previas]
    semanales = db.query(PedidoLinea, Archivo).join(Archivo, Archivo.id == PedidoLinea.archivo_id) \
        .filter(PedidoLinea.cod == cod.upper(), Archivo.activo.is_(True)) \
        .order_by(PedidoLinea.fecha.desc()).limit(24).all()
    return {
        "cod": cod, "nom": x["nom_articulo"], "familia": x["familia"], "maquina": R.limpiar(x.get("maquina")),
        "tamano": R.limpiar(x.get("tamano")), "clase": x["clase_abc"], "urgencia": R.codigo_urgencia(x["urgencia"]),
        "urgencia_label": x["urgencia"], "motivo": x.get("motivo") or "", "alerta": x.get("alerta") or "",
        "nivel_servicio": nivel, "lead_time": cfg.LEAD_TIME_MESES, "horizonte": H,
        "datos_hasta": c.datos_hasta,
        "numeros": {k: _f(x.get(k), 2) for k in (
            "comprar", "cant_master", "Fob", "inversion_usd", "ventas_ult_3m", "pred_3m", "pred_esperada",
            "p80", "p90", "p95", "objetivo", "tope", "stock_seguridad", "posicion", "stock_fisico", "en_camino",
            "pendiente_entregar", "pedido_semanal", "necesidad", "alcance_meses", "prob_demanda", "tendencia", "tendencia_larga",
            "meses_desde_ultima_venta", "edad_meses", "pedidos_taller_3m", "factor_horizonte",
            "max_horizonte_historico", "baseline_3m", "pred_modelo_3m")},
        "ajuste": {"cantidad": cant, "estado": aj.estado if aj else "pendiente", "nota": aj.nota if aj else "",
                   "editado": bool(aj and aj.cantidad is not None)},
        "historia": historia, "pronostico": pron, "cobertura": cobertura, "cascada": _cascada(x),
        "explicacion": _explicacion(x, serie.iloc[-12:].tolist() if len(serie) else []),
        "backtest": track, "hermanos": hermanos,
        "compras_herramienta": [{"mes": mm, "cantidad": float(q)} for mm, q in compras],
        "pedidos_anteriores": pedidos,
        # Planillas semanales (REPINGCO…) donde aparece este código
        "pedidos_semanales": [{"fecha": pl.fecha, "planilla": Path(ar.nombre).stem, "clase": pl.clase,
                               "marca": pl.marca, "cantidad": pl.cantidad, "observaciones": pl.observaciones}
                              for pl, ar in semanales],
        "ya_pedido": {"unidades": _f(x.get("pedido_semanal") or 0), "detalle": R.limpiar(x.get("pedido_ref")) or ""},
    }


@router.get("/familias/{fam}")
def familia(fam: str, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = R.corrida_vigente(db)
    p = R.panel(c.id)
    f = p[p["familia"] == fam]
    if f.empty:
        raise HTTPException(404, "Familia no encontrada")
    m = R.matriz_ventas(c.id)
    serie = m.loc[m.index.intersection(f["cod_articulo"])].sum()
    compras = dict(db.query(CompraHerramienta.mes, func.sum(CompraHerramienta.cantidad))
                   .filter(CompraHerramienta.familia == fam).group_by(CompraHerramienta.mes).all())
    meses = sorted(set(d.strftime("%Y-%m") for d in serie.index) | set(compras))
    sv = {d.strftime("%Y-%m"): float(v) for d, v in serie.items()}
    skus = f.sort_values(["comprar", "ventas_ult_3m"], ascending=False)
    return {"familia": fam, "maquina": R.limpiar(f["maquina"].dropna().iloc[0]) if f["maquina"].notna().any() else None,
            "serie": [{"mes": mm, "repuestos": sv.get(mm), "herramientas": compras.get(mm)} for mm in meses],
            "skus": [{"cod": r.cod_articulo, "nom": r.nom_articulo, "ventas_3m": _f(r.ventas_ult_3m),
                      "comprar": int(r.comprar), "inversion": _f(r.inversion_usd),
                      "urgencia": R.codigo_urgencia(r.urgencia), "stock": _f(r.stock_fisico)}
                     for r in skus.itertuples()],
            "totales": {"skus": int(len(f)), "a_comprar": int((f["comprar"] > 0).sum()),
                        "inversion": float(f["inversion_usd"].sum()),
                        "herramientas_compradas": float(sum(compras.values()))}}
