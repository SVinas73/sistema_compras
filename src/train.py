"""
train.py — Fase 4: Modelado (v3).

Modelos (cada uno es un ensemble de len(SEEDS) semillas, promediado):
  - clasificador: probabilidad de que haya venta en los próximos 3 meses
  - regresor tweedie: cuánto se vende si hay venta (pondera lo reciente)
  - cuantiles P80/P90/P95: escenarios para el stock de seguridad

La validación es el backtest honesto de src/backtest.py.
"""
import joblib
import numpy as np
import pandas as pd

from . import backtest, config

PERCENTILES = sorted(set(config.PERCENTIL_POR_CLASE.values()))


def importancia(modelos) -> pd.DataFrame:
    """Qué variables mira más el modelo (ganancia promedio, normalizada)."""
    gains = np.mean([m.booster_.feature_importance("gain") for m in modelos["regs"]]
                    + [m.booster_.feature_importance("gain") for m in modelos["clfs"]], axis=0)
    df = pd.DataFrame({"feature": config.FEATURES, "importancia": gains})
    df["importancia"] = df["importancia"] / max(df["importancia"].sum(), 1e-9)
    return df.sort_values("importancia", ascending=False).reset_index(drop=True)


def run(dataset: pd.DataFrame):
    print(f"[FASE 4] Modelado (ensemble de {len(config.SEEDS)} semillas)...")
    modelos = backtest.ajustar(dataset, config.FEATURES, config.SEEDS, PERCENTILES,
                               semivida=config.SEMIVIDA_MESES)
    joblib.dump(modelos, config.RUTA_PROCESSED / "modelos.pkl")
    print(f"  ✔ Ensembles entrenados: clasificador + regresor + {len(PERCENTILES)} cuantiles")
    return modelos
