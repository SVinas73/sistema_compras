"""
backtest.py — Evaluación honesta del modelo ("¿cuánto le habría errado?").

Simula el uso real mes a mes (rolling origin): para cada fecha de corte c
  - entrena SOLO con filas cuyo futuro ya se conocía en c (t + 3 <= c),
  - estima la estacionalidad SOLO con ventas hasta c,
  - predice los 3 meses siguientes a c para los SKUs que ya existían,
  - compara contra lo que realmente se vendió.

Así la nota de precisión no se infla: es lo que el sistema habría acertado
si se hubiera usado en esas fechas.
"""
import lightgbm as lgb
import numpy as np
import pandas as pd

from . import config, features

TARGET = f"demanda_{config.TARGET_MESES}m"


def _params(seed):
    p = dict(config.PARAMS_LGBM)
    p["random_state"] = seed
    return p


def pesos_recencia(fechas: pd.Series, semivida_meses):
    """Peso que decae con la antigüedad de la fila: lo reciente pesa más
    (la demanda cambia; un patrón de hace 2 años vale menos que el de hoy)."""
    if not semivida_meses:
        return None
    ultima = fechas.max()
    edad = (ultima.year - fechas.dt.year) * 12 + (ultima.month - fechas.dt.month)
    return np.power(0.5, edad / semivida_meses).to_numpy()


def ajustar(train, feats, seeds, percentiles, semivida=None, modo="hurdle", semivida_q=None):
    """Entrena el pronóstico puntual y los cuantiles. Devuelve dict.
    modo="hurdle": P(venta) x tamaño esperado | modo="tweedie": directo."""
    X, y = train[feats], train[TARGET]
    w = pesos_recencia(train["fecha"], semivida)
    out = {"modo": modo}
    if modo == "hurdle":
        out["clfs"] = [lgb.LGBMClassifier(**_params(s)).fit(X, (y > 0).astype(int), sample_weight=w)
                       for s in seeds]
        pos = (y > 0).to_numpy()
        out["regs"] = [lgb.LGBMRegressor(**_params(s), objective="tweedie").fit(
            X[pos], y[pos], sample_weight=None if w is None else w[pos]) for s in seeds]
    else:
        out["clfs"] = [lgb.LGBMClassifier(**_params(s)).fit(X, (y > 0).astype(int), sample_weight=w)
                       for s in seeds]
        out["regs"] = [lgb.LGBMRegressor(**_params(s), objective="tweedie").fit(X, y, sample_weight=w)
                       for s in seeds]
    wq = pesos_recencia(train["fecha"], semivida_q)
    out["qs"] = {a: [lgb.LGBMRegressor(**_params(s), objective="quantile", alpha=a).fit(
        X, y, sample_weight=wq) for s in seeds] for a in percentiles}
    return out


def predecir(modelos, X):
    proba = np.mean([m.predict_proba(X)[:, 1] for m in modelos["clfs"]], axis=0)
    media = np.mean([m.predict(X) for m in modelos["regs"]], axis=0).clip(0)
    pred = proba * media if modelos.get("modo", "hurdle") == "hurdle" else media
    base = (X["media_movil_3"] * config.TARGET_MESES).fillna(0).to_numpy()
    w = config.PESO_BASELINE
    out = {"prob": proba, "pred_modelo": pred, "pred": (1 - w) * pred + w * base}
    for a, ms in modelos["qs"].items():
        out[a] = np.mean([m.predict(X) for m in ms], axis=0).clip(0)
    return out


def metricas(y, pred, baseline, cuantiles: dict):
    y = np.asarray(y, float)
    tot = max(y.sum(), 1e-9)
    m = {
        "n": int(len(y)),
        "mae": float(np.abs(pred - y).mean()),
        "mae_baseline": float(np.abs(baseline - y).mean()),
        "wape": float(np.abs(pred - y).sum() / tot),
        "wape_baseline": float(np.abs(baseline - y).sum() / tot),
        "sesgo": float((pred - y).sum() / tot),
        "real_total": float(y.sum()),
    }
    for a, q in cuantiles.items():
        e = y - q
        m[f"cobertura_p{int(a*100)}"] = float((y <= q).mean())
        m[f"pinball_p{int(a*100)}"] = float(np.maximum(a * e, (a - 1) * e).mean())
        m[f"faltante_p{int(a*100)}"] = float(np.clip(e, 0, None).sum() / tot)
        m[f"exceso_p{int(a*100)}"] = float(np.clip(-e, 0, None).sum() / tot)
    return m


def cortes_evaluables(pan: pd.DataFrame, n_cortes: int):
    fechas = sorted(pan["fecha"].unique())
    ultima = pd.Timestamp(fechas[-1])
    validas = [pd.Timestamp(f) for f in fechas
               if pd.Timestamp(f) + pd.DateOffset(months=config.TARGET_MESES) <= ultima]
    return validas[-n_cortes:]


def correr(largo: pd.DataFrame, pan: pd.DataFrame, feats=None, n_cortes: int = 6,
           seeds=None, percentiles=None, solo_existentes=True, verbose=True,
           recalc_estacional=True, semivida="config", modo="hurdle"):
    """Backtest rolling. Devuelve (DataFrame de métricas por corte, predicciones)."""
    feats = feats or config.FEATURES
    seeds = seeds or config.SEEDS
    percentiles = percentiles or sorted(set(config.PERCENTIL_POR_CLASE.values()))
    semivida = config.SEMIVIDA_MESES if semivida == "config" else semivida
    filas, preds = [], []
    for c in cortes_evaluables(pan, n_cortes):
        lim = c - pd.DateOffset(months=config.TARGET_MESES)
        # Estacionalidad estimada solo con ventas conocidas en c
        hist = largo[largo["fecha"] <= c].assign(mes=lambda d: d["fecha"].dt.month)
        tabla = features.tabla_estacional(hist)
        tr = pan[(pan["fecha"] <= lim) & pan["lag_3"].notna() & pan[TARGET].notna()].copy()
        te = pan[(pan["fecha"] == c) & pan[TARGET].notna()].copy()
        if solo_existentes and "edad_meses" in te:
            te = te[te["edad_meses"].notna()]
        if recalc_estacional and "indice_estacional" in feats:
            for d in (tr, te):
                d["_mes_corte"] = d["fecha"].dt.month
                d["indice_estacional"] = features._indice_objetivo(d, *tabla)
        mod = ajustar(tr, feats, seeds, percentiles, semivida=semivida, modo=modo)
        p = predecir(mod, te[feats])
        base = (te["media_movil_3"] * config.TARGET_MESES).fillna(0).to_numpy()
        m = metricas(te[TARGET], p["pred"], base, {a: p[a] for a in percentiles})
        m["wape_modelo_solo"] = float(np.abs(p["pred_modelo"] - te[TARGET].to_numpy()).sum()
                                      / max(te[TARGET].sum(), 1e-9))
        m["corte"] = c.strftime("%Y-%m")
        filas.append(m)
        preds.append(pd.DataFrame({"corte": m["corte"], "cod_articulo": te["cod_articulo"].values,
                                   "real": te[TARGET].values, "pred": p["pred"],
                                   "pred_modelo": p["pred_modelo"],
                                   "baseline": base,
                                   **{f"p{int(a*100)}": p[a] for a in percentiles}}))
        if verbose:
            print(f"  corte {m['corte']}: WAPE {m['wape']:.3f} (base {m['wape_baseline']:.3f}) "
                  f"MAE {m['mae']:.3f} sesgo {m['sesgo']:+.3f} "
                  + " ".join(f"P{int(a*100)} {m[f'cobertura_p{int(a*100)}']:.2f}"
                             for a in percentiles))
    return pd.DataFrame(filas), pd.concat(preds, ignore_index=True)
