"""Stock, Insumos, permisos por usuario y auditoría (API completa sobre SQLite)."""
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from backend.app.db import SessionLocal
from backend.app.main import app
from backend.app.models import Evento, Usuario
from backend.app.models_inv import Auditoria, Lote, Movimiento, Notificacion, Producto, UsuarioAcceso
from backend.app.security import hash_password

TODOS_STOCK = ["stock.crear", "stock.editar", "stock.borrar", "stock.entradas", "stock.salidas", "stock.ajustar",
               "stock.almacenes"]
TODOS_INSUMOS = ["insumos.crear", "insumos.gestionar", "insumos.editar", "insumos.orden_interna",
                 "insumos.configurar"]


def _login(email):
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": "clave1234"})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture(scope="module")
def usuarios(cliente):
    with SessionLocal() as db:
        for email, mods, perms in (
            ("insumos@t.uy", ["stock", "insumos"], TODOS_STOCK + TODOS_INSUMOS),
            ("aprob@t.uy", ["compras", "stock", "insumos"], TODOS_STOCK + TODOS_INSUMOS + ["insumos.aprobar_restringidos"]),
            ("mira@t.uy", ["stock"], []),
        ):
            if not db.query(Usuario).filter(Usuario.email == email).first():
                u = Usuario(email=email, nombre=email.split("@")[0], rol="lector",
                            password_hash=hash_password("clave1234"))
                db.add(u)
                db.flush()
                db.add(UsuarioAcceso(usuario_id=u.id, modulos=mods, permisos=perms))
        db.commit()
    return True


def test_modulos_por_usuario(usuarios):
    compra = _login("compra@t.uy")                      # sin fila: solo Compra de Repuestos
    assert compra.get("/api/tablero").status_code == 200
    assert compra.get("/api/stock/resumen").status_code == 403
    assert compra.get("/api/insumos/resumen").status_code == 403
    me = compra.get("/api/auth/me").json()
    assert me["modulos"] == ["compras"] and me["permisos"] == []

    ins = _login("insumos@t.uy")                         # Stock + Insumos, sin Compra de Repuestos
    assert ins.get("/api/tablero").status_code == 403
    assert ins.get("/api/orden").status_code == 403
    assert ins.get("/api/stock/resumen").status_code == 200
    assert ins.get("/api/insumos/resumen").status_code == 200
    assert ins.get("/api/auditoria").status_code == 403  # auditoría: solo administradores
    assert ins.get("/api/usuarios").status_code == 403

    admin = _login("admin@t.uy")
    me = admin.get("/api/auth/me").json()
    assert me["modulos"] == ["compras", "stock", "insumos"] and "insumos.aprobar_restringidos" in me["permisos"]


def test_solo_lectura_no_puede_cambiar(usuarios):
    mira = _login("mira@t.uy")
    assert mira.get("/api/stock/resumen").status_code == 200
    r = mira.post("/api/stock/productos", json={"codigo": "NOPE-1", "descripcion": "x", "categoria": "Oficina"})
    assert r.status_code == 403


def test_campana_segun_modulos(usuarios):
    with SessionLocal() as db:
        db.add(Producto(codigo="CRIT-1", descripcion="Crítico", categoria="Oficina", stock=0, stock_minimo=5))
        db.commit()
    compra = _login("compra@t.uy").get("/api/avisos").json()["avisos"]
    assert not any(a["modulo"] in ("stock", "insumos") for a in compra)
    ins = _login("insumos@t.uy").get("/api/avisos").json()["avisos"]
    assert any(a["id"] == "stock-criticos" for a in ins)
    assert not any(a["modulo"] == "compras" for a in ins)


def test_flujo_stock_en_dolares(usuarios):
    c = _login("insumos@t.uy")
    alm = c.post("/api/stock/almacenes", json={"codigo": "ins", "nombre": "Depósito Insumos", "es_principal": True})
    assert alm.status_code == 200 and alm.json()["codigo"] == "INS" and alm.json()["es_insumos"]
    aid = alm.json()["id"]
    # Alta en pesos: $ 400 → US$ 10
    r = c.post("/api/stock/productos", json={"codigo": "pap-001", "descripcion": "Resma A4", "categoria": "Papelería",
                                            "almacen_id": aid, "stock_inicial": 5, "costo": 400, "moneda": "UYU"})
    assert r.status_code == 200 and r.json()["codigo"] == "PAP-001"
    assert c.post("/api/stock/productos", json={"codigo": "PAP-001", "descripcion": "x",
                                               "categoria": "Oficina"}).status_code == 409
    assert c.post("/api/stock/productos", json={"codigo": "MAL CODIGO", "descripcion": "x",
                                               "categoria": "Oficina"}).status_code == 422
    # Entrada en dólares: 5 u a US$ 20 → promedio 15
    r = c.post("/api/stock/movimientos", json={"codigo": "PAP-001", "tipo": "entrada", "cantidad": 5, "costo": 20,
                                              "factura": "A-123"})
    assert r.status_code == 200 and r.json()["costo_promedio"] == 15 and r.json()["stock"] == 10
    # Salida de 3: consume FIFO el lote más viejo
    assert c.post("/api/stock/movimientos", json={"codigo": "PAP-001", "tipo": "salida", "cantidad": 3}).status_code == 200
    with SessionLocal() as db:
        lotes = sorted((l.costo_unitario, l.cantidad_disponible) for l in db.query(Lote).filter(Lote.codigo == "PAP-001"))
        assert lotes == [(10, 2), (20, 5)]
        # La salida se valúa FIFO: 3 u del lote de US$ 10
        salida = (db.query(Auditoria).filter(Auditoria.codigo == "PAP-001", Auditoria.accion == "SALIDA").one())
        assert salida.datos_nuevos["costo_salida_fifo"] == 30
        notas = [m.notas for m in db.query(Movimiento).filter(Movimiento.codigo == "PAP-001")]
        assert "Factura: A-123" in notas and "Stock inicial al crear producto" in notas
    res = c.get("/api/stock/resumen").json()
    p = next(x for x in res["productos"] if x["codigo"] == "PAP-001")
    assert p["stock"] == 7 and p["valor"] == 2 * 10 + 5 * 20 and p["ultima_compra"] == 20 and p["es_insumo"]
    h = c.get("/api/stock/productos/PAP-001/historial").json()
    assert h["producto"]["valor_fifo"] == 120 and h["producto"]["fuente_valor"] == "fifo"
    exp = c.get("/api/stock/exportar.csv").text
    fila = next(l for l in exp.splitlines() if l.startswith("PAP-001;"))
    assert fila.split(";")[8:10] == ["120,00", "17,14"]
    assert h["ultima"] == 20 and h["anterior"] == 10 and h["variacion"] == pytest.approx(100.0)
    # Edición: precio en pesos queda en dólares + historial de precios; stock directo → ajuste
    assert c.patch("/api/stock/productos/PAP-001", json={"precio": 80, "moneda": "UYU", "stock": 9}).status_code == 200
    with SessionLocal() as db:
        prod = db.query(Producto).filter(Producto.codigo == "PAP-001").one()
        assert prod.precio == 2 and prod.stock == 9
        assert db.query(Movimiento).filter(Movimiento.codigo == "PAP-001", Movimiento.tipo == "ajuste").count() == 1
    # Baja lógica
    assert c.delete("/api/stock/productos/PAP-001").status_code == 200
    assert not any(x["codigo"] == "PAP-001" for x in c.get("/api/stock/resumen").json()["productos"])
    with SessionLocal() as db:
        assert db.query(Producto).filter(Producto.codigo == "PAP-001").one().deleted_at is not None
        acciones = {(a.tabla, a.accion) for a in db.query(Auditoria).filter(Auditoria.codigo == "PAP-001")}
        assert {("productos", "CREAR"), ("movimientos", "ENTRADA"), ("movimientos", "SALIDA"),
                ("productos", "ACTUALIZAR"), ("productos", "ELIMINAR")} <= acciones
        creado = db.query(Auditoria).filter(Auditoria.codigo == "PAP-001", Auditoria.accion == "CREAR").one()
        assert creado.datos_nuevos["moneda_ingresada"] == "UYU" and creado.datos_nuevos["costo_ingresado"] == 400
        assert creado.usuario_email == "insumos@t.uy" and creado.created_at is not None


def test_importar_y_exportar_csv(usuarios):
    c = _login("insumos@t.uy")
    csv = "codigo;descripcion;precio;categoria;stock;stock_minimo;costo\nimp-1;Cinta;1.200,50;Embalaje;4;2;400\n"
    vista = c.post("/api/stock/importar", files={"archivo": ("a.csv", csv.encode())}, data={"moneda": "UYU"}).json()
    assert vista["total"] == 1 and vista["nuevos"] == 1
    assert "precio" not in vista["mapeo"]          # los insumos no se venden: el precio de venta no se importa
    r = c.post("/api/stock/importar", files={"archivo": ("a.csv", csv.encode())},
               data={"aplicar": "true", "moneda": "UYU"}).json()
    assert r["ok"] == 1 and not r["errores"]
    with SessionLocal() as db:
        p = db.query(Producto).filter(Producto.codigo == "IMP-1").one()
        assert p.precio == 0 and p.costo_promedio == 10 and p.stock == 4
    # Segunda importación: solo stock → ajuste
    csv2 = "codigo;descripcion;stock\nIMP-1;Cinta;6\n"
    assert c.post("/api/stock/importar", files={"archivo": ("b.csv", csv2.encode())},
                  data={"aplicar": "true"}).json()["ok"] == 1
    with SessionLocal() as db:
        p = db.query(Producto).filter(Producto.codigo == "IMP-1").one()
        assert p.stock == 6 and p.costo_promedio == 10
        assert db.query(Movimiento).filter(Movimiento.notas == "Importación CSV: stock 4 → 6").count() == 1
    exp = c.get("/api/stock/exportar.csv")
    assert exp.status_code == 200 and exp.text.startswith("﻿Código;") and "IMP-1" in exp.text


def test_solicitud_completa(usuarios):
    ins, aprob = _login("insumos@t.uy"), _login("aprob@t.uy")
    r = ins.post("/api/insumos/solicitudes", json={
        "categoria": "insumos", "proveedor": "MERCADO LIBRE", "fecha_limite": "2030-01-01",
        "emails_notificar": ["aprob@t.uy"],
        "items": [{"descripcion": "Guantes", "cantidad": 3, "es_nuevo": True, "nuevo_codigo": "guan-1",
                   "costo_estimado": 400, "moneda": "UYU"}]})
    assert r.status_code == 200, r.text
    s = r.json()["solicitud"]
    assert s["numero"].startswith("SI-") and s["estado"] == "pendiente" and s["items"][0]["costo_estimado"] == 10
    sid, item = s["id"], s["items"][0]["id"]
    # Notificación al destinatario elegido (y sale en su campana)
    assert any(a.get("notificacion") for a in aprob.get("/api/avisos").json()["avisos"])
    # Mercado Libre: solo quien tiene el permiso de restringidos aprueba
    assert ins.patch(f"/api/insumos/solicitudes/{sid}/estado", json={"estado": "en_gestion"}).status_code == 403
    # Edición (solo pendiente)
    assert ins.put(f"/api/insumos/solicitudes/{sid}", json={"observaciones": "urgente"}).status_code == 200
    assert aprob.patch(f"/api/insumos/solicitudes/{sid}/estado", json={"estado": "en_gestion"}).status_code == 200
    assert ins.put(f"/api/insumos/solicitudes/{sid}", json={"observaciones": "x"}).status_code == 400
    # Transición inválida
    assert ins.patch(f"/api/insumos/solicitudes/{sid}/estado", json={"estado": "cerrada"}).status_code == 400
    assert ins.patch(f"/api/insumos/solicitudes/{sid}/estado", json={"estado": "comprada"}).status_code == 200
    recibir = {"estado": "recibida", "items_recibidos": [{"item_id": item, "cantidad_recibida": 3,
                                                          "costo_unitario": 800, "moneda": "UYU"}]}
    assert ins.patch(f"/api/insumos/solicitudes/{sid}/estado", json=recibir).status_code == 200
    # Repetir la recepción no vuelve a sumar stock
    assert ins.patch(f"/api/insumos/solicitudes/{sid}/estado", json=recibir).status_code == 200
    with SessionLocal() as db:
        p = db.query(Producto).filter(Producto.codigo == "GUAN-1").one()
        assert p.stock == 3 and p.costo_promedio == 20 and p.categoria == "Insumos" and p.stock_minimo == 5
        assert db.query(Lote).filter(Lote.codigo == "GUAN-1").count() == 1
        assert db.query(Movimiento).filter(Movimiento.codigo == "GUAN-1").one().notas.startswith(
            "Ingreso por solicitud de insumo SI-")
        n = db.query(Notificacion).filter(Notificacion.usuario_email == "insumos@t.uy",
                                          Notificacion.entidad_id == sid).count()
        assert n >= 3                                     # aprobado, comprada, recibida
    det = ins.get(f"/api/insumos/solicitudes/{sid}").json()["solicitud"]
    assert det["gestor_asignado"] == "aprob@t.uy" and det["fecha_ingreso"] and det["estado_label"] == "Recibida"
    pdf = ins.get(f"/api/insumos/solicitudes/{sid}/pdf")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"


def test_proveedor_libre_lo_aprueba_cualquiera(usuarios):
    ins = _login("insumos@t.uy")
    s = ins.post("/api/insumos/solicitudes", json={"categoria": "insumos", "proveedor": "TYT DE MARTINI",
                                                  "items": [{"descripcion": "Cinta", "cantidad": 1}]}).json()["solicitud"]
    assert ins.patch(f"/api/insumos/solicitudes/{s['id']}/estado", json={"estado": "en_gestion"}).status_code == 200
    assert ins.patch(f"/api/insumos/solicitudes/{s['id']}/estado",
                     json={"estado": "cancelada", "motivo": "ya no"}).status_code == 200


def test_validaciones_solicitud(usuarios):
    ins = _login("insumos@t.uy")
    assert ins.post("/api/insumos/solicitudes", json={"categoria": "x", "items": []}).status_code == 422
    assert ins.post("/api/insumos/solicitudes", json={"categoria": "x", "proveedor": "HACK",
                                                     "items": [{"descripcion": "a", "cantidad": 1}]}).status_code == 422
    assert ins.post("/api/insumos/solicitudes", json={"categoria": "x", "emails_notificar": ["no-es-email"],
                                                     "items": [{"descripcion": "a", "cantidad": 1}]}).status_code == 422


def test_orden_interna(usuarios):
    ins = _login("insumos@t.uy")
    assert ins.post("/api/insumos/orden-interna", json={"codigo": "GUAN-1", "cantidad": 99}).status_code == 422
    r = ins.post("/api/insumos/orden-interna", json={"codigo": "GUAN-1", "cantidad": 1, "comentario": "taller"})
    assert r.status_code == 200 and r.json()["stock"] == 2
    rec = ins.get("/api/insumos/orden-interna").json()
    assert rec[0]["codigo"] == "GUAN-1" and rec[0]["notas"] == "Orden interna · taller"


def test_routing_y_aviso_diario(usuarios, monkeypatch):
    admin = _login("admin@t.uy")
    r = admin.post("/api/insumos/routing", json={"categoria": "insumos", "gestor_emails": ["aprob@t.uy"]})
    assert r.status_code == 200
    assert TestClient(app).post("/api/cron/insumos-vencimientos").status_code == 503    # sin secreto: apagado
    from backend.app.settings import get_settings
    monkeypatch.setattr(get_settings(), "cron_secret", "s3creto")
    assert TestClient(app).post("/api/cron/insumos-vencimientos",
                                headers={"Authorization": "Bearer otro"}).status_code == 401
    with SessionLocal() as db:
        from datetime import date, timedelta
        from backend.app.models_inv import SolicitudInsumo
        db.add(SolicitudInsumo(numero="SI-1999-0001", categoria="insumos", solicitado_por="insumos@t.uy",
                               fecha_limite=date.today() - timedelta(days=2), estado="pendiente"))
        db.commit()
    r = TestClient(app).post("/api/cron/insumos-vencimientos", headers={"Authorization": "Bearer s3creto"}).json()
    assert r["vencidas"] >= 1 and r["mails_encolados"] >= 1
    r2 = TestClient(app).post("/api/cron/insumos-vencimientos", headers={"Authorization": "Bearer s3creto"}).json()
    assert r2["mails_encolados"] == 0                     # un solo email por solicitud vencida


def test_permisos_desde_usuarios(usuarios):
    admin = _login("admin@t.uy")
    cat = admin.get("/api/usuarios/accesos/catalogo").json()
    assert {m["clave"] for m in cat["modulos"]} == {"compras", "stock", "insumos"}
    uid = next(u["id"] for u in admin.get("/api/usuarios").json() if u["email"] == "mira@t.uy")
    r = admin.put(f"/api/usuarios/{uid}/accesos", json={"modulos": ["stock", "hack"],
                                                       "permisos": ["stock.crear", "insumos.crear", "x"]})
    assert r.status_code == 200 and r.json()["modulos"] == ["stock"] and r.json()["permisos"] == ["stock.crear"]
    assert _login("compra@t.uy").put(f"/api/usuarios/{uid}/accesos", json={"modulos": []}).status_code == 403


def test_auditoria_global(usuarios):
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": "insumos@t.uy", "password": "mal"}).status_code == 401
    ins = _login("insumos@t.uy")
    ins.post("/api/auth/logout")
    admin = _login("admin@t.uy")
    # Un cambio sin registro propio también queda (registro genérico con método y ruta)
    assert admin.delete("/api/asistente/conversaciones/no-existe").status_code == 200
    with SessionLocal() as db:
        acciones = [e.accion for e in db.query(Evento).all()]
        assert "login_fallido" in acciones and "logout" in acciones
        gen = [e for e in db.query(Evento).filter(Evento.accion == "cambio").all()
               if e.detalle.get("ruta") == "/api/asistente/conversaciones/no-existe"]
        assert gen and gen[0].detalle["metodo"] == "DELETE" and gen[0].usuario_id is not None
    filas = admin.get("/api/auditoria").json()["filas"]
    assert any(f["accion"] == "login_fallido" for f in filas)
    assert any(f["modulo"] == "stock" for f in filas) and any(f["modulo"] == "insumos" for f in filas)
    assert all(f["fecha"] and f["usuario"] for f in filas)
    solo = admin.get("/api/auditoria", params={"modulo": "insumos"}).json()["filas"]
    assert solo and all(f["modulo"] == "insumos" for f in solo)


def test_analisis_de_insumos(usuarios):
    """La pestaña Análisis: todo el stock del período, con FIFO, y el puente que cierra."""
    assert _login("compra@t.uy").get("/api/insumos/analisis").status_code == 403
    ins = _login("insumos@t.uy")
    assert ins.get("/api/insumos/analisis", params={"desde": "2026-12-10", "hasta": "2026-12-01"}).status_code == 422
    assert ins.get("/api/insumos/analisis", params={"desde": "1990-01-01", "hasta": "2026-12-01"}).status_code == 422
    assert ins.get("/api/insumos/analisis", params={"categoria": "x" * 65}).status_code == 422
    # Un intento de inyección en un filtro es solo un texto que no coincide con nada
    r = ins.get("/api/insumos/analisis", params={"categoria": "' OR 1=1 --"})
    assert r.status_code == 200 and r.json()["kpis"]["productos"] == 0

    desde = (date.today() - timedelta(days=400)).isoformat()
    r = ins.get("/api/insumos/analisis", params={"desde": desde})
    assert r.status_code == 200, r.text
    a = r.json()
    for clave in ("rango", "kpis", "previo", "serie", "puente", "categorias", "almacenes", "productos", "abc",
                  "cobertura", "personas", "solicitudes", "calidad", "opciones"):
        assert clave in a
    assert a["rango"]["granularidad"] == "mes"
    pasos = {p["id"]: p["valor"] for p in a["puente"]}
    assert pasos["inicio"] + pasos["compras"] + pasos["altas"] + pasos["ajustes"] + pasos["consumo"] \
        + pasos["bajas"] == pytest.approx(pasos["fin"], abs=1e-6)
    assert a["kpis"]["consumo"] > 0 and a["kpis"]["compras"] > 0
    # Con datos que nacieron en este sistema, lo reconstruido coincide con la pantalla de Stock
    assert a["calidad"]["diferencia_stock_hoy"] == pytest.approx(0, abs=0.01)
    assert a["solicitudes"]["total"] >= 1
    assert any(c["nombre"] == "Oficina" for c in a["categorias"])

    solo = ins.get("/api/insumos/analisis", params={"desde": desde, "categoria": "Oficina"}).json()
    assert solo["productos"] and all(f["categoria"] == "Oficina" for f in solo["productos"])
    # El resumen del período lo arma el servidor
    assert a["resumen"] and a["resumen"][0]["id"] == "periodo"

    # Reporte para descargar: PDF y Excel, con los mismos filtros, y queda en la auditoría
    assert _login("compra@t.uy").get("/api/insumos/analisis/reporte").status_code == 403
    assert ins.get("/api/insumos/analisis/reporte", params={"formato": "doc"}).status_code == 422
    r = ins.get("/api/insumos/analisis/reporte", params={"desde": desde, "formato": "pdf"})
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert r.content[:5] == b"%PDF-" and "analisis-insumos_" in r.headers["content-disposition"]
    r = ins.get("/api/insumos/analisis/reporte", params={"desde": desde, "formato": "xlsx", "categoria": "Oficina"})
    assert r.status_code == 200 and r.content[:2] == b"PK"
    with SessionLocal() as db:
        reg = db.query(Auditoria).filter(Auditoria.accion == "DESCARGAR_REPORTE_ANALISIS").all()
        assert len(reg) == 2 and reg[-1].usuario_email == "insumos@t.uy"
