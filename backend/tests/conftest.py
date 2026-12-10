import os
import tempfile

# La configuración se lee al importar la app: definir el entorno ANTES.
_TMP = tempfile.mkdtemp(prefix="sc_test_")
os.environ["SC_DATA_DIR"] = _TMP
os.environ.pop("SC_DATABASE_URL", None)
for _v in ("SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SC_GITHUB_TOKEN", "SC_GITHUB_REPO",
           "SC_ADMIN_EMAIL", "SC_ADMIN_PASSWORD"):
    os.environ.pop(_v, None)

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.app.db import SessionLocal, crear_tablas  # noqa: E402
from backend.app.indice import construir as construir_indice  # noqa: E402
from backend.app.main import app  # noqa: E402
from backend.app.models import Corrida, Usuario  # noqa: E402
from backend.app.security import hash_password  # noqa: E402
from backend.app.settings import get_settings  # noqa: E402

URG = ["CRITICO: sin stock y con pedidos", "ALTO: quiebra antes de que llegue el pedido",
       "MEDIO: cubre el viaje, sin margen", "BAJO: con cobertura"]


def _panel():
    n = 4
    return pd.DataFrame({
        "cod_articulo": ["GE5-SP-1", "GE5-SP-2", "AG7-SP-9", "AG7-SP-10"],
        "nom_articulo": ["Fuel Tank Cap", "Carburetor", "Carbon Brush", "Switch"],
        "familia": ["GE5", "GE5", "AG7", "AG7"], "maquina": ["GENERADOR 5KW", "GENERADOR 5KW", "AMOLADORA", "AMOLADORA"],
        "tamano": ["Chico", "Mediano", "Chico", "Chico"], "clase_abc": ["A", "B", "C", "C"], "urgencia": URG,
        "motivo": ["Cubrir demanda del horizonte"] * 3 + [""], "alerta": ["", "", "", ""],
        "comprar": [10, 4, 2, 0], "cant_master": [5, 1, 2, 1], "inversion_usd": [20.0, 40.0, 1.0, 0.0],
        "Fob": [2.0, 10.0, 0.5, 1.0], "ingresos": [100.0, 50, 5, 1], "ventas_ult_3m": [6.0, 3, 1, 0],
        "pred_3m": [6.0, 3, 1, 0.1], "pred_modelo_3m": [5.0, 3, 1, 0.1], "baseline_3m": [6.0, 3, 1, 0],
        "pred_esperada": [10.0, 5, 1.6, 0.2], "p80": [12.0, 6, 2, 0.5], "p90": [13.0, 7, 2.5, 0.6],
        "p95": [14.0, 8, 3, 0.8], "p80_3m": [7.0, 4, 1, 0.3], "p90_3m": [8.0, 4, 1.5, 0.4],
        "p95_3m": [9.0, 5, 2, 0.5], "objetivo": [14.0, 7, 2, 0.5], "tope": [30.0, 20, 6, 3],
        "stock_seguridad": [4.0, 2, 0.4, 0.3], "posicion": [5.0, 3, 0, 4], "stock_fisico": [5.0, 3, 0, 4],
        "en_camino": [0.0, 0, 0, 0], "pendiente_entregar": [0.0, 0, 0, 0], "necesidad": [9.0, 4, 2, -3.5],
        "alcance_meses": [2.5, 3.0, 0.0, 99.0], "prob_demanda": [90.0, 70, 40, 5], "tendencia": [1.3, 1.0, 0.7, np.nan],
        "tendencia_larga": [1.1, 1, 1, np.nan], "meses_desde_ultima_venta": [0.0, 0, 1, 8],
        "edad_meses": [30.0, 30, 20, 10], "tasa_actividad_12m": [1.0, 0.8, 0.3, 0],
        "pedidos_taller_3m": [np.nan] * n, "factor_horizonte": [1.67] * n,
        "max_horizonte_historico": [20.0, 13, 4, 2], "indice_estacional": [1.0] * n,
        "media_movil_3": [2.0, 1, 0.3, 0], "media_movil_12": [2.0, 1, 0.3, 0.1],
    })


@pytest.fixture(scope="session")
def cliente():
    crear_tablas()
    s = get_settings()
    with SessionLocal() as db:
        for email, rol in (("admin@t.uy", "admin"), ("compra@t.uy", "comprador"), ("lee@t.uy", "lector")):
            db.add(Usuario(email=email, nombre=rol.title(), rol=rol, password_hash=hash_password("clave1234")))
        c = Corrida(estado="ok", datos_hasta="2026-05", progreso=1.0,
                    metricas={"backtest_promedio": {"wape": 0.76, "wape_baseline": 0.8, "cobertura_p90": 0.9,
                                                    "cobertura_p80": 0.82, "cobertura_p95": 0.94},
                              "cortes": [], "importancia": [{"feature": "media_movil_6", "importancia": 0.4}]})
        db.add(c)
        db.commit()
        carpeta = s.runs / str(c.id)
        carpeta.mkdir(parents=True, exist_ok=True)
        panel = _panel()
        panel.to_parquet(carpeta / "panel.parquet")
        fechas = pd.date_range("2024-01-01", "2026-05-01", freq="MS")
        pd.DataFrame([{"cod_articulo": cod, "fecha": f, "ventas": float((i + j) % 3)}
                      for i, cod in enumerate(panel["cod_articulo"]) for j, f in enumerate(fechas)]
                     ).to_parquet(carpeta / "historia.parquet")
        construir_indice(db, c.id, panel, carpeta / "indice.joblib")
    return TestClient(app)
