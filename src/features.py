"""
features.py — Fase 3: Feature Engineering.
Crea las variables que le dan "memoria" al modelo y el target.
Regla sagrada: ninguna feature puede mirar el futuro (data leakage).
"""
import holidays as _holidays
import numpy as np
import pandas as pd

from . import config, taller


def _tabla_calendario(periodos):
    """Días hábiles (lun-vie sin feriados) y feriados de cada mes (Period)."""
    hab, fer = {}, {}
    for p in periodos:
        h = _holidays.Uruguay(years=p.year)
        dias = pd.date_range(p.start_time, p.end_time, freq="D")
        habil = [(d.weekday() < 5) and (d.date() not in h) for d in dias]
        feriado = [(d.weekday() < 5) and (d.date() in h) for d in dias]
        hab[p], fer[p] = int(sum(habil)), int(sum(feriado))
    return hab, fer


def _agregar_calendario(largo: pd.DataFrame) -> pd.DataFrame:
    """habiles_objetivo / feriados_objetivo: días hábiles y feriados de los 3
    meses que se van a predecir (t+1..t+3). Determinista y conocido de
    antemano → sin fuga de datos. Un período con feriados/menos días hábiles
    tiende a vender menos."""
    fechas = pd.PeriodIndex(pd.to_datetime(largo["fecha"]).dt.to_period("M")).unique()
    needed = {p + k for p in fechas for k in (1, 2, 3)}
    hab, fer = _tabla_calendario(sorted(needed))
    map_h = {p.to_timestamp(): sum(hab[p + k] for k in (1, 2, 3)) for p in fechas}
    map_f = {p.to_timestamp(): sum(fer[p + k] for k in (1, 2, 3)) for p in fechas}
    largo["habiles_objetivo"] = largo["fecha"].map(map_h)
    largo["feriados_objetivo"] = largo["fecha"].map(map_f)
    return largo


def tabla_estacional(df: pd.DataFrame):
    """Estima la forma de la temporada por FAMILIA (modelo de máquina).

    Para cada (familia, mes) calcula cuánto se vende ese mes respecto del
    promedio anual de la familia: >1 = mes fuerte, <1 = mes flojo. Agrupar
    por familia pool­ea decenas de SKUs, así la temporada se estima con datos
    de sobra aunque cada SKU tenga solo ~2 años.

    Devuelve (indice_familia, indice_global, conteo) para poder aplicar el
    índice de familia donde hay evidencia y caer al global donde no la hay.
    Se calcula SOLO sobre las filas que se le pasan: en validación se le
    pasa el train, evitando mirar el futuro.
    """
    if "mes" not in df.columns:
        df = df.assign(mes=df["fecha"].dt.month)
    glob = df.groupby("mes")["ventas"].mean()
    indice_global = (glob / max(glob.mean(), 1e-9)).clip(0.3, 3.0)

    fam_mes = df.groupby(["familia", "mes"])["ventas"].mean()
    fam = df.groupby("familia")["ventas"].mean().replace(0, np.nan)
    indice_familia = (fam_mes.div(fam, level="familia")).clip(0.3, 3.0)
    conteo = df.groupby(["familia", "mes"])["ventas"].size()
    return indice_familia, indice_global, conteo


def aplicar_estacional(df, indice_familia, indice_global, conteo, min_n=8):
    """Agrega la columna indice_estacional usando familia si hay evidencia
    suficiente (>= min_n observaciones en esa celda familia-mes), si no el
    índice global del mes, y 1.0 (neutro) como último recurso."""
    clave = list(zip(df["familia"], df["mes"]))
    idx_fam = pd.Series(indice_familia.reindex(clave).values, index=df.index)
    n = pd.Series(conteo.reindex(clave).values, index=df.index)
    idx_glob = df["mes"].map(indice_global)

    out = idx_fam.where(n >= min_n)
    out = out.fillna(idx_glob).fillna(1.0)
    df["indice_estacional"] = out.values
    return df


def factor_horizonte(familias, p0, indice_familia, indice_global, conteo, min_n=8):
    """Cuánto estirar la predicción de TARGET_MESES para cubrir el HORIZONTE,
    respetando la forma de la temporada de cada familia.

    El uniforme HORIZONTE/TARGET (ej. 5/3) asume que los meses 4-5 venden al
    mismo ritmo que los 3 predichos; para un producto de invierno comprado en
    mayo eso infla el objetivo (sep-oct venden poco) y al revés lo achica.
    Acá: suma de índices estacionales de los meses del horizonte / suma de los
    del target. Con estacionalidad plana equivale exactamente al uniforme.
    Medido sobre el histórico: reduce ~9% el error de esa extrapolación
    (~15% en SKUs estacionales).
    """
    iff, cc, ig = indice_familia.to_dict(), conteo.to_dict(), indice_global.to_dict()
    meses = [(p0 + k).month for k in range(1, config.HORIZONTE + 1)]

    def _idx(fam, mes):
        v, n = iff.get((fam, mes)), cc.get((fam, mes), 0)
        if v is not None and not np.isnan(v) and n >= min_n:
            return v
        return ig.get(mes, 1.0)

    factores = {}
    for fam in familias.unique():
        indices = [_idx(fam, m) for m in meses]
        den = sum(indices[: config.TARGET_MESES])
        factores[fam] = sum(indices) / max(den, 1e-9)

    # Sensatez del propio factor: como mínimo 1 (los meses extra no venden
    # nada) y como máximo 2x el uniforme (los meses extra son doblemente
    # fuertes). El tope de max_trim_historico sigue aplicando después.
    maximo = 2 * config.HORIZONTE / config.TARGET_MESES
    return familias.map(factores).clip(1.0, maximo)


def _taller_mensual(largo: pd.DataFrame):
    """Carga la demanda de taller alineada al panel y devuelve (serie mensual
    por SKU, mes desde el que taller está activo). Devuelve (None, None) si no
    hay planilla de taller."""
    cant_master = largo.groupby("cod_articulo")["cant_master"].last().to_dict()
    tall = taller.cargar(cant_master)
    if tall is None or tall.empty:
        return None, None
    # Mes desde el que taller se registra en serio (>=5 pedidos en el mes):
    # antes de eso "sin dato" es desconocido, no un cero real.
    por_mes = tall.groupby("fecha").size()
    activos = por_mes[por_mes >= 5].index
    inicio = activos.min() if len(activos) else tall["fecha"].min()
    return tall, inicio


def _agregar_taller(largo: pd.DataFrame) -> pd.DataFrame:
    """Agrega taller_mm3: demanda de reparación de los 3 meses previos.
    NaN antes de que taller empiece a registrarse (dato desconocido, no cero)."""
    tall, inicio = _taller_mensual(largo)
    if tall is None:
        largo["taller_mm3"] = np.nan
        return largo

    largo = largo.merge(tall, on=["cod_articulo", "fecha"], how="left")
    # Dentro del período activo, "sin registro" = 0 pedidos reales.
    en_rango = largo["fecha"] >= inicio
    largo.loc[en_rango, "demanda_taller"] = largo.loc[en_rango, "demanda_taller"].fillna(0)
    largo = largo.sort_values(["cod_articulo", "fecha"]).reset_index(drop=True)

    gt = largo.groupby("cod_articulo")["demanda_taller"]
    largo["taller_mm3"] = gt.transform(lambda s: s.rolling(3).sum())
    largo = largo.drop(columns=["demanda_taller"])
    return largo


def _racha_sin_venta(s: pd.Series) -> pd.Series:
    """Meses consecutivos sin vender, contando el mes actual (corte al cierre
    del mes t). 0 si vendió en t."""
    out, c = np.empty(len(s)), 0.0
    for i, v in enumerate(s.to_numpy()):
        c = 0.0 if v > 0 else c + 1
        out[i] = c
    return pd.Series(out, index=s.index)


def _indice_objetivo(df, indice_familia, indice_global, conteo, min_n=8):
    """Índice estacional PROMEDIO de los 3 meses que se van a predecir
    (t+1..t+3), por familia si hay evidencia, si no global."""
    iff, cc, ig = indice_familia.to_dict(), conteo.to_dict(), indice_global.to_dict()
    cache = {}

    def _idx(fam, mes):
        v, n = iff.get((fam, mes)), cc.get((fam, mes), 0)
        if v is not None and not np.isnan(v) and n >= min_n:
            return v
        return ig.get(mes, 1.0)

    def _prom(fam, mes0):
        clave = (fam, mes0)
        if clave not in cache:
            meses = [((mes0 - 1 + k) % 12) + 1 for k in range(1, config.TARGET_MESES + 1)]
            cache[clave] = float(np.mean([_idx(fam, m) for m in meses]))
        return cache[clave]

    return np.array([_prom(f, m) for f, m in zip(df["familia"], df["_mes_corte"])])


def panel(largo: pd.DataFrame, idx_estacional=None) -> pd.DataFrame:
    """Calcula TODAS las features con una única semántica, usada igual para
    entrenar y para predecir (sin desfasajes entre entrenamiento y uso):

        fila (SKU, t) = "foto al cierre del mes t"
        features      = solo datos hasta t inclusive
        target        = ventas de t+1 .. t+TARGET_MESES

    En producción la foto es la fila del último mes cargado.
    `idx_estacional` permite pasar una tabla estacional estimada con un
    subconjunto (backtest), para no mirar el futuro.
    """
    largo = largo.sort_values(["cod_articulo", "fecha"]).reset_index(drop=True)
    largo["mes"] = largo["fecha"].dt.month
    g = largo.groupby("cod_articulo", sort=False)["ventas"]

    # --- Pasado directo: lag_k = k-ésimo mes más reciente observado ---
    for lag in (1, 2, 3, 6, 12):
        largo[f"lag_{lag}"] = g.shift(lag - 1)

    # --- Nivel y volatilidad (ventanas que terminan en t) ---
    for w in (3, 6, 12):
        largo[f"media_movil_{w}"] = g.transform(lambda s, w=w: s.rolling(w).mean())
    largo["std_movil_3"] = g.transform(lambda s: s.rolling(3).std())
    largo["ventas_ult_3m"] = g.transform(lambda s: s.rolling(3).sum())

    # --- Intermitencia y ciclo de vida ---
    largo["meses_desde_ultima_venta"] = g.transform(_racha_sin_venta)
    activo = (largo["ventas"] > 0).astype(float)
    ga = activo.groupby(largo["cod_articulo"], sort=False)
    tasa_3m = ga.transform(lambda s: s.rolling(3).mean())
    largo["tasa_actividad_6m"] = ga.transform(lambda s: s.rolling(6).mean())
    largo["tasa_actividad_12m"] = ga.transform(lambda s: s.rolling(12).mean())
    largo["ratio_actividad"] = tasa_3m / largo["tasa_actividad_12m"].replace(0, np.nan)
    largo["tendencia"] = largo["media_movil_3"] / largo["media_movil_6"].replace(0, np.nan)
    largo["tendencia_larga"] = largo["media_movil_3"] / largo["media_movil_12"].replace(0, np.nan)
    # Edad: meses desde la primera venta registrada (NaN = todavía no vendió;
    # distingue "no existía" de "existe pero no se vende").
    ya_vendio = ga.cumsum() > 0
    edad = ya_vendio.astype(float).groupby(largo["cod_articulo"], sort=False).cumsum()
    largo["edad_meses"] = edad.where(ya_vendio)
    # Intervalo medio entre ventas (señal clásica de demanda intermitente)
    largo["intervalo_medio"] = largo["edad_meses"] / ga.cumsum().replace(0, np.nan)

    # --- Señal de familia (modelo de máquina): agrega información de los
    #     repuestos "hermanos", clave para items que venden poco ---
    fam_mes = largo.groupby(["familia", "fecha"])["ventas"].sum().rename("_fam")
    largo = largo.join(fam_mes, on=["familia", "fecha"])
    gf = largo.groupby("cod_articulo", sort=False)["_fam"]
    largo["familia_mm3"] = gf.transform(lambda s: s.rolling(3).mean())
    fam_mm12 = gf.transform(lambda s: s.rolling(12).mean())
    largo["familia_tendencia"] = largo["familia_mm3"] / fam_mm12.replace(0, np.nan)
    largo["cuota_familia"] = largo["media_movil_12"] / fam_mm12.replace(0, np.nan)
    largo = largo.drop(columns=["_fam"])

    # --- Estacionalidad de los meses a predecir ---
    largo["_mes_corte"] = largo["mes"]
    mes_obj = (largo["mes"] % 12) + 1                 # primer mes predicho
    largo["mes_objetivo"] = mes_obj
    largo["mes_sin"] = np.sin(2 * np.pi * mes_obj / 12)
    largo["mes_cos"] = np.cos(2 * np.pi * mes_obj / 12)
    if idx_estacional is None:
        idx_estacional = tabla_estacional(largo)
    largo["indice_estacional"] = _indice_objetivo(largo, *idx_estacional)
    largo = largo.drop(columns=["_mes_corte"])

    # --- Precio (proxy de tipo de pieza: lo barato rota más) ---
    largo["log_fob"] = np.log1p(largo["Fob"].clip(lower=0))

    # --- Target: demanda de t+1 .. t+N ---
    n = config.TARGET_MESES
    fut = sum(g.shift(-k) for k in range(1, n + 1))
    largo[f"demanda_{n}m"] = fut

    # --- Taller y calendario ---
    largo = _agregar_taller(largo)
    largo = _agregar_calendario(largo)
    return largo


def construir(largo: pd.DataFrame, pan: pd.DataFrame | None = None) -> pd.DataFrame:
    """Filas entrenables: con historia mínima y con futuro conocido."""
    print("[FASE 3] Feature engineering...")
    pan = panel(largo) if pan is None else pan
    n = config.TARGET_MESES
    dataset = pan.dropna(subset=["lag_3", f"demanda_{n}m"]).copy()
    dataset["habra_demanda"] = (dataset[f"demanda_{n}m"] > 0).astype(int)
    dataset.to_parquet(config.RUTA_PROCESSED / "dataset_entrenamiento.parquet", index=False)
    print(f"  ✔ {len(dataset)} filas entrenables")
    return dataset


def foto_actual(largo: pd.DataFrame, pan: pd.DataFrame | None = None) -> pd.DataFrame:
    """Una fila por SKU: la foto al cierre del último mes cargado, calculada
    con EXACTAMENTE el mismo código que el entrenamiento."""
    pan = panel(largo) if pan is None else pan
    ultima = pan["fecha"].max()
    ult = pan[pan["fecha"] == ultima].copy().reset_index(drop=True)

    # Máxima demanda real del SKU en una ventana del largo del horizonte
    # (base del tope de sensatez).
    mx = (largo.sort_values("fecha").groupby("cod_articulo")["ventas"]
          .apply(lambda s: s.rolling(config.HORIZONTE).sum().max()))
    ult["max_horizonte_historico"] = ult["cod_articulo"].map(mx)

    # Factor estacional para estirar la predicción de 3 meses al horizonte.
    largo_mes = largo.assign(mes=largo["fecha"].dt.month)
    idx_fam, idx_glob, cnt = tabla_estacional(largo_mes)
    ult["factor_horizonte"] = factor_horizonte(
        ult["familia"], pd.Period(ultima, "M"), idx_fam, idx_glob, cnt)
    return ult
