"""Loading lists de contenedores: subida, historial y uso en las pantallas."""
from fastapi.testclient import TestClient

from backend.app.main import app
from tests.test_contenedores import loading_list

IN = "Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx"
WA = "Loading list of WA63N container on DEC. 02 2026 for Uruguay WADFOW.xlsx"


def _login(email="compra@t.uy"):
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": email, "password": "clave1234"}).status_code == 200
    return c


def _ids(c, tipo="compras_herramientas"):
    return {a["id"]: a for a in c.get("/api/archivos").json()["archivos"] if a["tipo"] == tipo}


def test_contenedores_quedan_como_historial(cliente):
    c = _login()
    r = c.post("/api/archivos", files={"file": (IN, loading_list([("GE5", "Generator", "PCS", 100),
                                                                ("XYZ9", "Tool bag", "PCS", 40)]))})
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["tipo"] == "compras_herramientas"
    res = a["resumen"]
    assert (res["contenedor"], res["fecha"], res["marca"], res["herramientas"], res["unidades"]) == \
        ("IN141N", "2026-11-29", "INGCO", 2, 140)
    # otro contenedor: los dos quedan activos
    r2 = c.post("/api/archivos", files={"file": (WA, loading_list(
        [("AG7", "Angle grinder", "PCS", 30)], titulo="Loading list of WA63N container on DEC. 02，2026 for Uruguay WADFOW"))})
    assert r2.status_code == 200, r2.text
    act = _ids(c)
    assert act[a["id"]]["activo"] and act[r2.json()["id"]]["activo"]
    datos = c.get("/api/archivos").json()
    tipo = next(t for t in datos["tipos"] if t["tipo"] == "compras_herramientas")
    assert tipo["activos"] >= 2 and tipo["total"] >= 2
    assert datos["cambios_sin_procesar"] is True      # ahora entran en «Procesar»

    # El mismo contenedor corregido reemplaza SOLO al anterior (que queda inactivo, en el historial)
    r3 = c.post("/api/archivos", files={"file": (IN, loading_list([("GE5", "Generator", "PCS", 120)]))})
    assert r3.status_code == 200
    act = _ids(c)
    assert not act[a["id"]]["activo"] and act[r3.json()["id"]]["activo"] and act[r2.json()["id"]]["activo"]

    # Detalle del repuesto: en qué contenedor viene su herramienta (solo los activos)
    d = c.get("/api/articulos/GE5-SP-1").json()
    # (otras pruebas pueden dejar compras de formato viejo, sin contenedor)
    assert [(x["contenedor"], x["cantidad"]) for x in d["contenedores"] if x["contenedor"]] == [("IN141N", 120)]
    assert {"mes": "2026-11", "cantidad": 120.0} in d["compras_herramienta"]

    # Herramientas: lista de contenedores y herramientas sin repuestos
    h = c.get("/api/herramientas").json()
    assert h["hay_datos"]
    conts = {x["contenedor"]: x for x in h["contenedores"]}
    assert conts["IN141N"]["unidades"] == 120 and conts["IN141N"]["con_repuestos"] == 1
    assert conts["WA63N"]["marca"] == "WADFOW"
    fam = {f["familia"]: f for f in h["familias"]}
    assert fam["GE5"]["en_contenedor"] == 120 and fam["AG7"]["en_contenedor"] == 30
    # reactivar el viejo desactiva el corregido (mismo contenedor)
    assert c.patch(f"/api/archivos/{a['id']}", json={"activo": True}).status_code == 200
    act = _ids(c)
    assert act[a["id"]]["activo"] and not act[r3.json()["id"]]["activo"]
    for i in (a["id"], r2.json()["id"], r3.json()["id"]):
        assert c.delete(f"/api/archivos/{i}").status_code == 200


def test_loading_list_mal_nombrada_sin_titulo(cliente):
    c = _login()
    r = c.post("/api/archivos", files={"file": ("contenedor.xlsx", loading_list(
        [("GE5", "Generator", "PCS", 10)], titulo="Packing"))},
        data={"tipo": "compras_herramientas"})
    assert r.status_code == 422
    assert "Loading list of IN141N" in r.json()["detail"]
