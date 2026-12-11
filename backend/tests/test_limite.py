"""Límite de artículos de la orden: se aplica en la orden, el tablero y el Excel."""
import io

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from backend.app.main import app

TODOS = ["GE5-SP-1", "GE5-SP-2", "AG7-SP-9"]


def _login(email="compra@t.uy"):
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": email, "password": "clave1234"}).status_code == 200
    return c


def test_limite_de_articulos_conectado_a_todo(cliente):
    c = _login()
    assert c.post("/api/orden/lote", json={"cods": TODOS, "estado": "pendiente"}).status_code == 200
    base = c.get("/api/orden").json()
    assert base["limite"]["limite"] is None and base["limite"]["sugeridas"] == 3 and base["fuera_limite"] == []

    r = c.put("/api/orden/limite", json={"limite": 2, "criterio": "prioridad"})
    assert r.status_code == 200 and r.json()["fuera"] == 1
    o = c.get("/api/orden").json()
    assert [f["cod"] for f in o["filas"]] == ["GE5-SP-1", "GE5-SP-2"]
    assert [f["cod"] for f in o["fuera_limite"]] == ["AG7-SP-9"]
    t = c.get("/api/tablero").json()
    assert t["kpis"]["skus"] == 2 and t["kpis"]["inversion"] == 60.0
    assert t["limite"]["limite"] == 2 and t["limite"]["fuera"] == 1
    xl = load_workbook(io.BytesIO(c.get("/api/orden/export.xlsx").content)).active
    codigos = [xl.cell(row=i, column=1).value for i in range(5, xl.max_row + 1)]
    assert [x for x in codigos if x and x != "TOTAL"] == ["GE5-SP-1", "GE5-SP-2"]
    # el historial de corridas y el de órdenes muestran lo mismo que el tablero
    vig = next(x for x in c.get("/api/corridas").json() if x["estado"] == "ok")
    assert vig["orden_limitada"] == {"limite": 2, "sugeridas": 3, "lineas": 2, "unidades": t["kpis"]["unidades"], "usd": 60.0}
    h = c.get("/api/orden/historial").json()["ordenes"][0]
    assert h["con_limite"]["usd"] == 60.0 and h["con_limite"]["lineas"] == 2

    # Lo aprobado a mano siempre queda y cuenta dentro del límite
    c.put("/api/orden/limite", json={"limite": 1, "criterio": "ventas"})
    assert c.patch("/api/orden/AG7-SP-9", json={"estado": "aprobado"}).status_code == 200
    o = c.get("/api/orden").json()
    assert [f["cod"] for f in o["filas"]] == ["AG7-SP-9"]
    assert sorted(f["cod"] for f in o["fuera_limite"]) == ["GE5-SP-1", "GE5-SP-2"]
    # todos=true sigue mostrando todo (con cantidad 0 para lo que quedó afuera)
    todas = {f["cod"]: f for f in c.get("/api/orden?todos=true").json()["filas"]}
    assert todas["GE5-SP-1"]["cantidad"] == 0 and todas["GE5-SP-1"]["sugerido"] == 10

    # Validaciones y permisos
    assert c.put("/api/orden/limite", json={"limite": 0}).status_code == 422
    assert c.put("/api/orden/limite", json={"limite": 5, "criterio": "azar"}).status_code == 422
    assert _login("lee@t.uy").put("/api/orden/limite", json={"limite": 5}).status_code == 403

    # Sin límite vuelve todo
    assert c.put("/api/orden/limite", json={"limite": None}).json()["fuera"] == 0
    assert c.get("/api/orden/historial").json()["ordenes"][0]["con_limite"] is None
    c.post("/api/orden/lote", json={"cods": TODOS, "estado": "pendiente"})
    assert len(c.get("/api/orden").json()["filas"]) == 3


def test_avisos_cuentan_todo(cliente):
    c = _login()
    r = c.get("/api/avisos")
    assert r.status_code == 200
    d = r.json()
    ids = {a["id"] for a in d["avisos"]}
    # la corrida de prueba tiene datos hasta 2026-05: viejos
    assert "datos-viejos" in ids
    # opcionales que faltan y el asistente sin clave
    assert "falta-maestro" in ids and "asistente" in ids
    niveles = [a["nivel"] for a in d["avisos"]]
    assert niveles == sorted(niveles, key={"critico": 0, "atencion": 1, "info": 2}.get)
    assert sum(d["cuenta"].values()) == len(d["avisos"])
    assert all(a["titulo"] for a in d["avisos"])
    assert TestClient(app).get("/api/avisos").status_code == 401
