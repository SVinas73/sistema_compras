"""Fechas en hora de Uruguay (UTC-3 todo el año; la base guarda en UTC)."""
from datetime import date, timedelta, timezone

import pandas as pd

UY = timezone(timedelta(hours=-3))


def instante_local(dt) -> pd.Timestamp:
    """Un instante guardado en UTC (con o sin zona) pasado a hora de Uruguay, sin zona."""
    t = pd.Timestamp(dt)
    t = t.tz_localize("UTC") if t.tzinfo is None else t
    return t.tz_convert(UY).tz_localize(None)


def fecha_local(dt) -> pd.Timestamp:
    """Día (hora de Uruguay) de un instante guardado en UTC."""
    return instante_local(dt).normalize()


def hoy() -> date:
    return pd.Timestamp.now(tz=UY).date()
