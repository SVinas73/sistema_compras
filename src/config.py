"""
config.py — Parámetros del negocio y del sistema (v2).
TODO lo ajustable vive acá: nunca toques la lógica para cambiar una política.
"""
from pathlib import Path

# ---------- Rutas ----------
RAIZ = Path(__file__).parent.parent
RUTA_RAW = RAIZ / "data" / "raw"
RUTA_PROCESSED = RAIZ / "data" / "processed"
# Planilla propia de taller (Solicitud de Repuestos). Opcional: si la carpeta
# está vacía, el sistema funciona igual. NO reemplaza a la planilla AMyyyymm.
RUTA_TALLER = RAIZ / "data" / "taller"
# Reporte detallado EDINTOR (venta + garantía + presupuesto). Opcional: se usa
# para extender la historia hacia atrás, antes de que arranque la planilla
# AMyyyymm. Si la carpeta está vacía, el sistema funciona igual.
RUTA_HISTORICO = RAIZ / "data" / "historico"
# Planillas semanales de pedidos al proveedor (REPINGCO10122026.xlsx, etc.).
# Opcionales: se usan para no volver a pedir lo que ya se pidió y el ERP todavía
# no muestra «en camino». Ver src/pedidos.py.
RUTA_PEDIDOS = RAIZ / "data" / "pedidos"
# Loading lists de contenedores de herramientas (opcionales): las herramientas
# que llegan suman demanda futura de SUS repuestos. Ver src/contenedores.py.
RUTA_CONTENEDORES = RAIZ / "data" / "contenedores"
# Fecha de la foto de stock (planilla de ventas). La app web usa el día en que se
# subió la planilla de ventas más nueva; si queda en None se usa la fecha de hoy.
FECHA_FOTO = None


def usar_directorio(base: Path) -> None:
    """Apunta todo el pipeline a otra carpeta de trabajo (la app web arma
    una por corrida con los archivos activos). Misma estructura que data/."""
    global RUTA_RAW, RUTA_PROCESSED, RUTA_TALLER, RUTA_HISTORICO, RUTA_PEDIDOS, RUTA_CONTENEDORES
    base = Path(base)
    RUTA_RAW, RUTA_PROCESSED = base / "raw", base / "processed"
    RUTA_TALLER, RUTA_HISTORICO = base / "taller", base / "historico"
    RUTA_PEDIDOS, RUTA_CONTENEDORES = base / "pedidos", base / "contenedores"
    for r in (RUTA_RAW, RUTA_PROCESSED, RUTA_TALLER, RUTA_HISTORICO, RUTA_PEDIDOS, RUTA_CONTENEDORES):
        r.mkdir(parents=True, exist_ok=True)

# ---------- Negocio ----------
# Demora del proveedor: los repuestos importados tardan 90-120 días en llegar.
# Se usa el PEOR caso (120 días = 4 meses): en repuestos importados el costo de
# un quiebre (otros ~4 meses de espera) es mucho mayor que el de algo de stock
# de más. Si se quiere menos inventario, bajar a 3 (usa el mejor caso, 90 días).
LEAD_TIME_MESES = 4
PERIODO_REVISION = 1                             # cada cuánto se revisa/pide
HORIZONTE = LEAD_TIME_MESES + PERIODO_REVISION   # 5 meses de protección

# Nivel de servicio por clase ABC → percentil del modelo quantile
# A: cubre el 95% de los escenarios | B: 90% | C: 80%
PERCENTIL_POR_CLASE = {"A": 0.95, "B": 0.90, "C": 0.80}

ABC_CORTE_A = 80
ABC_CORTE_B = 95

# Tope de sensatez: el objetivo de cobertura no puede superar la máxima demanda
# real del SKU en una ventana del horizonte, por este factor. Frena la
# sobre-compra en items intermitentes cuando el cuantil se dispara por un pico.
# Subir da más colchón (más stock); bajar es más conservador.
TOPE_FACTOR = 1.5

# Contenedores de herramientas (dato EXTRA para la orden de repuestos; lo
# principal es siempre lo que vendió cada repuesto). Ver src/contenedores.py.
#   VENTANA: cuenta contenedores de los últimos N meses y los que vienen.
#   TOPE:    el objetivo de un repuesto sube como mucho este porcentaje (0.30 = +30%).
#   K:       unidades de herramienta para llegar a la mitad del tope.
# El ajuste se multiplica por la regularidad de venta del repuesto (meses con
# venta en el último año): un repuesto que no vende no sube.
CONTENEDORES_VENTANA_MESES = 6
CONTENEDORES_TOPE = 0.30
CONTENEDORES_K = 100

EXCLUIR = [
    "PMDSBD02-SP-P.9",
    "PMST01A-SP-HOOK12.J",
    "PMDSBD02-SP-P.11",
    "PMST01A-SP-HOOK7.J",
    "PMDSBD02-SP-P.10",
    "PMDSBD02-SP-C.B.1",
]

# ---------- Modelo (v3) ----------
# Semántica única entrenamiento/uso: la fila (SKU, t) es la foto al cierre
# del mes t (features con datos hasta t inclusive) y el target son las
# ventas de t+1..t+3. En v2 el entrenamiento salteaba el mes t y el mes
# estacional quedaba corrido uno respecto del uso real.
# Medido con backtest honesto (6 cortes, rolling origin): -7% de error.
FEATURES = [
    # --- Pasado directo ---
    "lag_1", "lag_2", "lag_3", "lag_6", "lag_12",
    # --- Nivel y volatilidad ---
    "media_movil_3", "media_movil_6", "media_movil_12", "std_movil_3",
    # --- Intermitencia / ciclo de vida (¿se apaga o despierta el SKU?) ---
    "meses_desde_ultima_venta", "tasa_actividad_6m", "tasa_actividad_12m",
    "ratio_actividad", "tendencia", "tendencia_larga",
    "edad_meses", "intervalo_medio",
    # --- Familia (modelo de máquina): información de los repuestos hermanos ---
    "familia_mm3", "familia_tendencia", "cuota_familia",
    # --- Estacionalidad de los meses a predecir ---
    "mes_objetivo", "mes_sin", "mes_cos", "indice_estacional",
    # --- Calendario del período a predecir (días hábiles Uruguay) ---
    "habiles_objetivo",
    # --- Precio (proxy del tipo de pieza) ---
    "log_fob",
]
# Los modelos puntuales ponderan más lo reciente (semivida en meses).
SEMIVIDA_MESES = 12
# Pronóstico puntual = combinación del modelo con el promedio reciente
# (últimos 3 meses). Medido: el modelo solo sub-estima ~20% en totales
# (cambio de nivel de la demanda); la combinación 50/50 queda casi sin sesgo
# y baja el error ~5% vs el promedio y ~7% vs el modelo solo.
PESO_BASELINE = 0.5
# Cortes del backtest que se informan en cada corrida.
BACKTEST_CORTES = 6
# taller_mm3 (demanda de taller 3m) NO entra al modelo por ahora, a propósito:
# con ~5 meses de registro, ninguna fila del train de la validación temporal
# la tiene con datos => su aporte es imposible de medir, y sí agrega varianza
# no validada (medido: cambia >25% la predicción de ~424 SKUs). La planilla
# de taller SIGUE: se ingesta y se muestra en el reporte (pedidos_taller_3m).
# Re-evaluar sumarla a FEATURES cuando haya 12+ meses de historia de taller.

# Hiperparámetros encontrados con Optuna (40 trials, validación temporal)
PARAMS_LGBM = dict(
    n_estimators=195,
    learning_rate=0.0194,
    num_leaves=31,
    min_child_samples=71,
    reg_lambda=9.93,
    subsample=0.62,
    colsample_bytree=0.62,
    subsample_freq=1,
    random_state=42,
    verbose=-1,
)

TARGET_MESES = 3

# Ensemble: cada modelo se entrena varias veces con distintas semillas
# y se promedian las predicciones. Reduce el ruido aleatorio del
# entrenamiento (medido: mejora MAE y calibración). Más semillas =
# más lento y más estable; 3 es buen equilibrio.
SEEDS = [42, 7, 123]
