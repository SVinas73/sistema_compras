"""Tests de la API con una corrida sintética (rápidos: no entrenan modelos)."""
import io

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.main import app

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
