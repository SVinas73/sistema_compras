"""
pipeline.py — El sistema completo como una función reutilizable.

La usan main.py (línea de comandos / GitHub Actions) y la app web. Devuelve
todos los resultados en memoria para que quien llame decida dónde guardarlos.
"""
from dataclasses import dataclass, field
from typing import Callable

import pandas as pd

from . import backtest, config, extract, features, inference, monitor, train

Progreso = Callable[[str, float, str], None]


@dataclass
class Resultado:
    largo: pd.DataFrame
    panel: pd.DataFrame              # una fila por SKU con todas las predicciones
    orden: pd.DataFrame              # solo lo que hay que comprar
    backtest: pd.DataFrame           # métricas por corte (evaluación honesta)
    backtest_preds: pd.DataFrame     # predicción vs real por SKU y corte
    boletin: pd.DataFrame            # predicciones de corridas pasadas vs realidad
    importancia: pd.DataFrame
    datos_hasta: pd.Timestamp
    extras: dict = field(default_factory=dict)


def ejecutar(progreso: Progreso | None = None, con_backtest: bool = True) -> Resultado:
    avisar = progreso or (lambda fase, pct, msg: None)

    avisar("ingesta", 0.02, "Leyendo y unificando planillas")
    largo = extract.run()

    avisar("features", 0.15, "Calculando señales por repuesto")
    pan = features.panel(largo)
    dataset = features.construir(largo, pan)

    bt, bt_preds = pd.DataFrame(), pd.DataFrame()
    if con_backtest:
        avisar("backtest", 0.35, "Midiendo precisión con backtest honesto")
        print(f"[VALIDACIÓN] Backtest rolling ({config.BACKTEST_CORTES} cortes)...")
        bt, bt_preds = backtest.correr(largo, pan, n_cortes=config.BACKTEST_CORTES, seeds=[42])

    avisar("modelado", 0.65, "Entrenando ensembles")
    modelos = train.run(dataset)

    avisar("orden", 0.85, "Calculando la orden de compra")
    hoy = features.foto_actual(largo, pan)
    orden, panel = inference.run(hoy, modelos)

    avisar("aprendizaje", 0.95, "Evaluando corridas anteriores")
    boletin = monitor.run(largo, panel)

    avisar("listo", 1.0, "Listo")
    return Resultado(largo=largo, panel=panel, orden=orden, backtest=bt,
                     backtest_preds=bt_preds, boletin=boletin,
                     importancia=train.importancia(modelos),
                     datos_hasta=largo["fecha"].max())
