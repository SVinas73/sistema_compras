"""Planillas semanales de pedidos (subida y detalle del repuesto) y reportes
por fecha en JSON, CSV, Excel y PDF."""
import io

import pandas as pd
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from backend.app.main import app


def _login(email="compra@t.uy"):
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": email, "password": "clave1234"}).status_code == 200
    return c


def _planilla(filas) -> bytes:
    buf = io.BytesIO()
    pd.DataFrame(filas, columns=["    Código", "Spare parts name", "Qty"]).to_excel(buf, index=False)
    return buf.getvalue()


def test_planilla_semanal_se_detecta_por_nombre_y_se_reemplaza(cliente):
    c = _login()
    r = c.post("/api/archivos", files={"file": ("REPINGCO10122026.xlsx",
                                                _planilla([["ge5-sp-1", "Fuel Tank Cap", 7], ["NUEVO-1", "Gear", 3]]))})
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["tipo"] == "pedidos"
    assert a["resumen"]["fecha"] == "2026-12-10" and a["resumen"]["marca"] == "INGCO"
    assert a["resumen"]["clase"] == "REP" and a["resumen"]["unidades"] == 10

    # Otra planilla de otra marca convive con la primera
    r2 = c.post("/api/archivos", files={"file": ("NUEWAD12122026.xlsx", _planilla([["AG7-SP-9", "Carbon Brush", 4]]))})
    assert r2.status_code == 200 and r2.json()["resumen"]["marca"] == "WADFOW"

    # La misma planilla corregida (mismo nombre) reemplaza a la anterior
    r3 = c.post("/api/archivos", files={"file": ("REPINGCO10122026.xlsx",
                                                 _planilla([["GE5-SP-1", "Fuel Tank Cap", 9], ["NUEVO-1", "Gear", 3]]))})
    assert r3.status_code == 200
    activos = {x["id"]: x["activo"] for x in c.get("/api/archivos").json()["archivos"]}
    assert activos[a["id"]] is False and activos[r3.json()["id"]] and activos[r2.json()["id"]]

    # El detalle del repuesto muestra en qué planilla se pidió
    d = c.get("/api/articulos/GE5-SP-1").json()
    assert [(p["planilla"], p["cantidad"]) for p in d["pedidos_semanales"]] == [("REPINGCO10122026", 9)]
    assert d["ya_pedido"] == {"unidades": 0, "detalle": ""}     # se descuenta al procesar, no antes
    assert c.get("/api/orden").json()["cubiertos"] == []


def test_planilla_forzada_con_nombre_incorrecto(cliente):
    c = _login()
    r = c.post("/api/archivos", data={"tipo": "pedidos"}, files={"file": ("pedido semana.xlsx", _planilla([["A", "b", 1]]))})
    assert r.status_code == 422 and "REPINGCO" in r.json()["detail"]
    # sin forzar el tipo: si tiene el formato de pedido, también avisa del nombre
    r = c.post("/api/archivos", files={"file": ("pedido semana.xlsx", _planilla([["A", "b", 1]]))})
    assert r.status_code == 422 and "REPINGCO" in r.json()["detail"]


def test_reporte_de_pedidos_por_fecha(cliente):
    c = _login("lee@t.uy")          # cualquier usuario puede sacar reportes
    j = c.get("/api/reportes/pedidos?desde=2026-12-01&hasta=2026-12-31").json()
    assert j["total_filas"] == 3
    ge5 = next(f for f in j["filas"] if f["cod"] == "GE5-SP-1")
    assert ge5["planilla"] == "REPINGCO10122026" and ge5["cantidad"] == 9 and ge5["total"] == 18.0
    assert j["totales"]["cantidad"] == 16
    assert j["kpis"][0] == {"label": "Planillas", "valor": "2"}

    # Solo el rango pedido
    assert c.get("/api/reportes/pedidos?desde=2026-12-11&hasta=2026-12-31").json()["total_filas"] == 1
    assert c.get("/api/reportes/pedidos?desde=2026-11-01&hasta=2026-11-30").json()["total_filas"] == 0
    # Filtros
    assert c.get("/api/reportes/pedidos?desde=2026-12-01&hasta=2026-12-31&marca=WADFOW").json()["total_filas"] == 1
    assert c.get("/api/reportes/pedidos?desde=2026-12-01&hasta=2026-12-31&clase=REP").json()["total_filas"] == 2


def test_reportes_descargables(cliente):
    c = _login()
    q = "desde=2026-12-01&hasta=2026-12-31"
    r = c.get(f"/api/reportes/pedidos?{q}&formato=csv")
    assert r.status_code == 200 and r.content.startswith(b"\xef\xbb\xbf")
    assert 'filename="reporte_pedidos_20261201_20261231.csv"' in r.headers["content-disposition"]
    texto = r.content.decode("utf-8-sig").splitlines()
    assert texto[0].startswith("Fecha;Planilla;Tipo;Marca;Código")
    assert any("GE5-SP-1" in linea and ";18,00;" in linea for linea in texto)

    r = c.get(f"/api/reportes/pedidos?{q}&formato=xlsx")
    assert r.status_code == 200 and r.content[:2] == b"PK"
    ws = load_workbook(io.BytesIO(r.content)).active
    valores = [c.value for fila in ws.iter_rows() for c in fila if c.value is not None]
    assert "GE5-SP-1" in valores and any(isinstance(v, str) and v.startswith("=SUM(") for v in valores)

    r = c.get(f"/api/reportes/pedidos?{q}&formato=pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF") and len(r.content) > 20_000  # lleva el símbolo

    # Un período sin datos también se descarga (con el aviso de vacío)
    assert c.get("/api/reportes/pedidos?desde=2020-01-01&hasta=2020-01-31&formato=pdf").content.startswith(b"%PDF")


def test_otros_reportes(cliente):
    c = _login()
    v = c.get("/api/reportes/ventas?desde=2026-01-01&hasta=2026-05-31").json()
    assert v["total_filas"] > 0 and v["grafico"] and len(v["grafico"]["valores"]) == 5
    # pedir más allá de la última venta cargada no baja el promedio mensual
    v2 = c.get("/api/reportes/ventas?desde=2026-01-01&hasta=2026-12-31").json()
    assert v2["kpis"][-1] == {"label": "Meses", "valor": "5"} and v2["filas"] == v["filas"]
    assert any("llega hasta 05/2026" in n for n in v2["notas"])
    assert c.get("/api/reportes/ventas?desde=2026-08-01&hasta=2026-12-31").json()["total_filas"] == 0
    o = c.get("/api/reportes/orden?estado=todo").json()     # por defecto: últimos 30 días
    assert o["total_filas"] >= 3
    assert c.get("/api/reportes/decisiones").status_code == 200
    for tipo in ("orden", "decisiones", "ventas"):
        for fmt in ("csv", "xlsx", "pdf"):
            assert c.get(f"/api/reportes/{tipo}?formato={fmt}&estado=todo" if tipo == "orden"
                         else f"/api/reportes/{tipo}?formato={fmt}").status_code == 200


def test_reportes_validan(cliente):
    c = _login()
    assert c.get("/api/reportes/nada").status_code == 404
    assert c.get("/api/reportes/pedidos?desde=2026-12-31&hasta=2026-12-01").status_code == 422
    assert c.get("/api/reportes/pedidos?formato=doc").status_code == 422
    assert c.get("/api/reportes/pedidos?desde=2015-01-01&hasta=2026-12-01").status_code == 422
    assert TestClient(app).get("/api/reportes/pedidos").status_code == 401
