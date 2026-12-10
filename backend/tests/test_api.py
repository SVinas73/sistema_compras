"""Tests de la API con una corrida sintética (rápidos: no entrenan modelos)."""
import io

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.db import SessionLocal, crear_tablas
from backend.app.indice import construir as construir_indice
from backend.app.models import Corrida, Usuario
from backend.app.security import hash_password
from backend.app.settings import get_settings
from backend.app.main import app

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


@pytest.fixture(scope="module")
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


def _login(c, email):
    r = c.post("/api/auth/login", json={"email": email, "password": "clave1234"})
    assert r.status_code == 200
    return c


def test_requiere_login(cliente):
    assert TestClient(app).get("/api/tablero").status_code == 401


def test_login_incorrecto():
    r = TestClient(app).post("/api/auth/login", json={"email": "admin@t.uy", "password": "nope"})
    assert r.status_code == 401


def test_tablero_y_orden(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    t = c.get("/api/tablero").json()
    assert t["kpis"]["skus"] == 3 and t["kpis"]["inversion"] == pytest.approx(61.0)
    assert t["frescura"]["datos_hasta"] == "2026-05"
    o = c.get("/api/orden").json()
    assert [f["urgencia"] for f in o["filas"]] == ["critico", "alto", "medio"]
    assert len(o["filas"][0]["spark"]) == 12


def test_ajuste_cantidad_y_estado(cliente):
    c = _login(TestClient(app), "compra@t.uy")
    assert c.patch("/api/orden/GE5-SP-1", json={"cantidad": 15, "estado": "aprobado"}).status_code == 200
    fila = next(f for f in c.get("/api/orden").json()["filas"] if f["cod"] == "GE5-SP-1")
    assert fila["cantidad"] == 15 and fila["estado"] == "aprobado" and fila["inversion"] == 30.0
    c.patch("/api/orden/GE5-SP-1", json={"restaurar": True})
    fila = next(f for f in c.get("/api/orden").json()["filas"] if f["cod"] == "GE5-SP-1")
    assert fila["cantidad"] == 10
    assert c.patch("/api/orden/NO-EXISTE", json={"cantidad": 1}).status_code == 404


def test_lector_no_edita(cliente):
    c = _login(TestClient(app), "lee@t.uy")
    assert c.patch("/api/orden/GE5-SP-1", json={"cantidad": 1}).status_code == 403
    assert c.get("/api/usuarios").status_code == 403
    assert c.post("/api/corridas").status_code == 403


def test_detalle_cascada_cuadra(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    d = c.get("/api/articulos/GE5-SP-1").json()
    pasos = {p["id"]: p["valor"] for p in d["cascada"]}
    assert pasos["objetivo"] == 14.0 and pasos["comprar"] == 10
    assert pasos["necesidad"] == pytest.approx(pasos["objetivo"] + pasos["stock"] + pasos["camino"] + pasos["pendiente"])
    assert len(d["historia"]) == 29 and len(d["pronostico"]) == 5


def test_busqueda_espanol_a_ingles(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    r = c.get("/api/buscar", params={"q": "carbones", "coleccion": "repuesto"}).json()["resultados"]
    assert r[0]["ref"] == "AG7-SP-9"
    r = c.get("/api/buscar", params={"q": "GE5-SP-2"}).json()["resultados"]
    assert r[0]["ref"] == "GE5-SP-2"


def test_export_excel(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    r = c.get("/api/orden/export.xlsx")
    assert r.status_code == 200
    df = pd.read_excel(io.BytesIO(r.content), skiprows=3)
    assert set(df["Código"].dropna()) >= {"GE5-SP-1", "GE5-SP-2", "AG7-SP-9"}


def test_subida_detecta_compras_de_herramientas(cliente):
    c = _login(TestClient(app), "compra@t.uy")
    buf = io.BytesIO()
    pd.DataFrame({"Fecha": ["10/03/2026", "15/04/2026"], "Código": ["ING_GE5", "GE5"],
                  "Cantidad": [30, 20]}).to_excel(buf, index=False)
    r = c.post("/api/archivos", files={"file": ("compras.xlsx", buf.getvalue())})
    assert r.status_code == 200 and r.json()["tipo"] == "compras_herramientas"
    h = c.get("/api/herramientas").json()
    ge5 = next(f for f in h["familias"] if f["familia"] == "GE5")
    assert h["hay_datos"] and ge5["herr12"] == 50
    # El mismo archivo dos veces se rechaza
    assert c.post("/api/archivos", files={"file": ("compras.xlsx", buf.getvalue())}).status_code == 409


def test_subida_rechaza_formato(cliente):
    c = _login(TestClient(app), "compra@t.uy")
    r = c.post("/api/archivos", files={"file": ("x.pdf", b"%PDF")})
    assert r.status_code == 415


def test_admin_gestiona_usuarios(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    r = c.post("/api/usuarios", json={"email": "nuevo@t.uy", "nombre": "Nuevo", "rol": "comprador",
                                      "password": "segura123"})
    assert r.status_code == 200
    assert c.post("/api/usuarios", json={"email": "nuevo@t.uy", "nombre": "X", "rol": "lector",
                                         "password": "segura123"}).status_code == 409
    yo = c.get("/api/auth/me").json()
    assert c.patch(f"/api/usuarios/{yo['id']}", json={"activo": False}).status_code == 400


def test_asistente_sin_api_key(cliente):
    c = _login(TestClient(app), "admin@t.uy")
    assert c.get("/api/asistente/estado").json()["disponible"] is False
    assert c.post("/api/asistente/mensaje", json={"texto": "hola"}).status_code == 503


def test_herramientas_asistente_validan_y_responden(cliente):
    from backend.app import herramientas_ia as H
    from backend.app.db import SessionLocal
    from backend.app.models import Corrida
    with pytest.raises(H.EntradaInvalida):
        H.validar("detalle_articulo", {"codigo": 5})
    with pytest.raises(H.EntradaInvalida):
        H.validar("resumen_orden", {"urgencia": "altísima"})
    with SessionLocal() as db:
        corr = db.query(Corrida).first()
        r = H.ejecutar(db, corr, "detalle_articulo", {"codigo": "ge5-sp-1"})
        assert r["codigo"] == "GE5-SP-1" and r["calculo_paso_a_paso"][-1]["valor"] == 10
        assert "error" in H.ejecutar(db, corr, "detalle_articulo", {"codigo": "INVENTADO-1"})


def test_historial_tras_fallback_descarta_razonamiento_previo():
    from backend.app.routers.asistente import _contenido_para_historial
    bloques = [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "parcial"},
               {"type": "tool_use", "id": "a"}, {"type": "fallback"}, {"type": "thinking", "thinking": ""},
               {"type": "text", "text": "final"}]
    out = _contenido_para_historial(bloques)
    assert [b["type"] for b in out] == ["text", "fallback", "thinking", "text"]
