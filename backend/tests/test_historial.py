"""Historial de órdenes, corridas viejas de solo lectura, borrar una corrida
de prueba y descargar las planillas cargadas."""
import shutil

from fastapi.testclient import TestClient

from backend.app.db import SessionLocal
from backend.app.main import app
from backend.app.models import Archivo, Corrida
from backend.app.settings import get_settings


def _login(email="admin@t.uy"):
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": email, "password": "clave1234"}).status_code == 200
    return c


def _copia_de_corrida(origen: int) -> int:
    """Otra corrida terminada con los mismos resultados (como si se procesara de nuevo)."""
    s = get_settings()
    with SessionLocal() as db:
        base = db.get(Corrida, origen)
        nueva = Corrida(estado="ok", datos_hasta="2026-06", progreso=1.0, metricas=base.metricas,
                        resumen={"skus_a_comprar": 3, "unidades": 16, "inversion_usd": 61.0})
        db.add(nueva)
        db.commit()
        nid = nueva.id
    shutil.copytree(s.runs / str(origen), s.runs / str(nid))
    return nid


def test_historial_orden_vieja_y_borrar_corrida_de_prueba(cliente):
    c = _login()
    primera = c.get("/api/orden").json()["corrida_id"]
    # en la primera orden se aprueba una línea
    assert c.patch("/api/orden/GE5-SP-1", json={"estado": "aprobado", "cantidad": 12}).status_code == 200

    prueba = _copia_de_corrida(primera)
    h = c.get("/api/orden/historial").json()["ordenes"]
    assert [o["corrida_id"] for o in h[:2]] == [prueba, primera]
    assert h[0]["vigente"] and not h[1]["vigente"]
    vieja = h[1]
    assert vieja["aprobado"] == {"lineas": 1, "unidades": 12, "usd": 24.0, "usd_completo": True}

    # la orden vieja se puede abrir y exportar, pero no editar
    o = c.get(f"/api/orden?corrida={primera}").json()
    assert o["editable"] is False and o["corrida_id"] == primera
    assert next(f for f in o["filas"] if f["cod"] == "GE5-SP-1")["cantidad"] == 12
    assert c.get(f"/api/orden/export.xlsx?corrida={primera}").status_code == 200
    assert c.get("/api/orden").json()["editable"] is True

    # el detalle del repuesto muestra lo pedido antes
    pedidos = c.get("/api/articulos/GE5-SP-1").json()["pedidos_anteriores"]
    assert pedidos[0]["corrida_id"] == primera and pedidos[0]["cantidad"] == 12

    # solo el admin borra; al borrar la de prueba vuelve a ser vigente la anterior
    assert _login("compra@t.uy").delete(f"/api/corridas/{prueba}").status_code == 403
    assert c.delete(f"/api/corridas/{prueba}").status_code == 200
    assert c.get("/api/orden").json()["corrida_id"] == primera
    assert not (get_settings().runs / str(prueba)).exists()
    assert c.patch("/api/orden/GE5-SP-1", json={"estado": "pendiente", "restaurar": True}).status_code == 200


def test_orden_vieja_sin_resultados_se_arma_con_las_decisiones(cliente):
    c = _login()
    vig = c.get("/api/orden").json()["corrida_id"]
    assert c.patch("/api/orden/GE5-SP-2", json={"estado": "aprobado"}).status_code == 200
    otra = _copia_de_corrida(vig)
    # la limpieza borró los resultados de la vieja: igual queda lo decidido
    shutil.rmtree(get_settings().runs / str(vig))
    from backend.app import resultados as R
    R._leer.cache_clear()
    try:
        o = c.get(f"/api/orden?corrida={vig}").json()
        assert o["completa"] is False and o["editable"] is False
        assert o["filas"][0]["cod"] == "GE5-SP-2" and o["filas"][0]["cantidad"] == 4
        assert c.get(f"/api/orden/export.xlsx?corrida={vig}").status_code == 410
    finally:   # se restaura para el resto de los tests
        shutil.copytree(get_settings().runs / str(otra), get_settings().runs / str(vig))
        R._leer.cache_clear()
        assert c.delete(f"/api/corridas/{otra}").status_code == 200
        c.patch("/api/orden/GE5-SP-2", json={"estado": "pendiente"})


def test_descargar_planilla_cargada(cliente):
    c = _login()
    s = get_settings()
    destino = s.data_dir / "uploads" / "prueba_descarga.csv"
    destino.parent.mkdir(parents=True, exist_ok=True)
    with SessionLocal() as db:
        a = Archivo(tipo="taller", nombre="Solicitudes junio.csv", ruta="", bytes=10, sha256="1" * 64, activo=False)
        db.add(a)
        db.commit()
        aid = a.id
    (s.data_dir / f"uploads/{aid:05d}.csv").write_text("codigo,cantidad\nX,1\n")
    r = c.get(f"/api/archivos/{aid}/descargar")
    assert r.status_code == 200 and r.text.startswith("codigo")
    assert "Solicitudes" in r.headers["content-disposition"]
    assert c.get("/api/archivos/99999/descargar").status_code == 404
    assert c.delete(f"/api/archivos/{aid}").status_code == 200
