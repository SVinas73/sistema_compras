"""Acceso a los resultados de una corrida (parquet + caché en memoria)."""
from functools import lru_cache

import numpy as np
import pandas as pd
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .almacen import almacen, clave_corrida
from .models import Corrida

URGENCIAS = {"CRITICO": "critico", "ALTO": "alto", "MEDIO": "medio", "BAJO": "bajo"}

ETIQUETA_FEATURE = {
    "lag_1": "Venta del último mes", "lag_2": "Venta de hace 2 meses", "lag_3": "Venta de hace 3 meses",
    "lag_6": "Venta de hace 6 meses", "lag_12": "Venta de hace 12 meses",
    "media_movil_3": "Promedio 3 meses", "media_movil_6": "Promedio 6 meses",
    "media_movil_12": "Promedio 12 meses", "std_movil_3": "Volatilidad reciente",
    "meses_desde_ultima_venta": "Meses sin vender", "tasa_actividad_6m": "Meses con venta (6m)",
    "tasa_actividad_12m": "Meses con venta (12m)", "ratio_actividad": "Ciclo de vida",
    "tendencia": "Tendencia corta", "tendencia_larga": "Tendencia larga",
    "edad_meses": "Antigüedad del repuesto", "intervalo_medio": "Intervalo entre ventas",
    "familia_mm3": "Ventas de la familia (3m)", "familia_tendencia": "Tendencia de la familia",
    "cuota_familia": "Peso dentro de la familia", "mes_objetivo": "Mes del año",
    "mes_sin": "Estación (seno)", "mes_cos": "Estación (coseno)",
    "indice_estacional": "Índice de temporada", "habiles_objetivo": "Días hábiles",
    "log_fob": "Precio FOB",
}


def codigo_urgencia(label: str) -> str:
    for k, v in URGENCIAS.items():
        if str(label).startswith(k):
            return v
    return "bajo"


def corrida_vigente(db: Session) -> Corrida:
    c = db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id.desc()).first()
    if not c:
        raise HTTPException(404, "Todavía no hay una corrida terminada. Cargá los datos y generá la primera.")
    return c


def corrida_ok(db: Session, cid: int | None) -> Corrida:
    """La corrida pedida (terminada bien) o, sin número, la vigente."""
    if cid is None:
        return corrida_vigente(db)
    c = db.get(Corrida, cid)
    if not c or c.estado != "ok":
        raise HTTPException(404, "Esa corrida no existe o no terminó bien.")
    return c


@lru_cache(maxsize=6)
def _leer(corrida_id: int, nombre: str) -> pd.DataFrame:
    try:
        f = almacen().asegurar(clave_corrida(corrida_id, f"{nombre}.parquet"))
    except FileNotFoundError:
        return pd.DataFrame()
    return pd.read_parquet(f)


def panel(corrida_id: int) -> pd.DataFrame:
    return _leer(corrida_id, "panel")


def historia(corrida_id: int) -> pd.DataFrame:
    return _leer(corrida_id, "historia")


def tabla(corrida_id: int, nombre: str) -> pd.DataFrame:
    return _leer(corrida_id, nombre)


@lru_cache(maxsize=4)
def matriz_ventas(corrida_id: int) -> pd.DataFrame:
    """SKU x mes (para sparklines y series)."""
    h = historia(corrida_id)
    m = h.pivot_table(index="cod_articulo", columns="fecha", values="ventas", aggfunc="sum").fillna(0)
    return m.sort_index(axis=1)


def limpiar(v):
    """Convierte NaN/inf/numpy a tipos JSON."""
    if isinstance(v, (np.floating, float)):
        return None if not np.isfinite(v) else round(float(v), 3)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.bool_):
        return bool(v)
    if isinstance(v, pd.Timestamp):
        return v.strftime("%Y-%m")
    return v


def registros(df: pd.DataFrame) -> list[dict]:
    return [{k: limpiar(v) for k, v in r.items()} for r in df.to_dict(orient="records")]
