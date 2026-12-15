"""Prueba de punta a punta sobre una base de PRUEBA ya copiada con copiar.py.

Levanta la API de verdad (sin servidor, con TestClient) contra esa base y usa
los datos copiados como lo haría una persona: entra, mira el stock, abre una
solicitud, crea una nueva, registra una entrada en pesos, revisa la auditoría,
la campana y los permisos de los usuarios migrados.

Escribe en la base (crea un administrador temporal, una solicitud y un
movimiento), así que SOLO corre contra una base local de prueba: si
SC_DATABASE_URL no apunta a localhost, se corta sin tocar nada.

Uso:  SC_DATABASE_URL=postgresql://...@localhost/... python scripts/vanguard/comprobar_destino.py
"""
from __future__ import annotations

import os
import secrets
import sys
from pathlib import Path
from urllib.parse import urlparse

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

fallas: list[str] = []


def chequear(ok: bool, que: str) -> None:
    print(("  ok   " if ok else "  FALLA ") + que)
    if not ok:
        fallas.append(que)


def main() -> int:
    url = os.environ.get("SC_DATABASE_URL", "")
    host = urlparse(url.replace("+psycopg", "")).hostname or ""
    if host not in ("localhost", "127.0.0.1"):
        print("ABORTO: esta prueba escribe en la base y solo corre contra una base local de prueba.")
        return 2

    from fastapi.testclient import TestClient
    from sqlalchemy import func

    from app.db import SessionLocal
    from app.inv.costeo import LoteV, ProductoV, valuar_inventario
    from app.main import app
    from app.models import Usuario
    from app.models_inv import (Auditoria, Lote, Movimiento, Producto, SolicitudInsumo, SolicitudItem,
                                UsuarioAcceso)
    from app.security import hash_password
    from copiar import USUARIOS, hash_email

    db = SessionLocal()
    email = f"e2e-{secrets.token_hex(4)}@prueba.local"
    clave = secrets.token_urlsafe(16)
    db.add(Usuario(email=email, nombre="Prueba E2E", rol="admin", password_hash=hash_password(clave)))
    db.commit()

    with TestClient(app) as c:
        print("Entrar")
        r = c.post("/api/auth/login", json={"email": email, "password": clave})
        chequear(r.status_code == 200, "login del administrador de prueba")

        print("Stock")
        r = c.get("/api/stock/resumen")
        chequear(r.status_code == 200, "GET /api/stock/resumen")
        res = r.json()
        activos = db.query(Producto).filter(Producto.deleted_at.is_(None)).all()
        chequear(res["kpis"]["productos"] == len(activos),
                 f"productos activos: API {res['kpis']['productos']} = base {len(activos)}")
        lotes = db.query(Lote).filter(Lote.cantidad_disponible > 0).all()
        val = valuar_inventario(
            [ProductoV(p.codigo, p.stock or 0, p.costo_promedio or 0, p.stock_minimo or 0, p.categoria,
                       p.almacen_id, None, None) for p in activos],
            [LoteV(l.codigo, l.cantidad_disponible, l.costo_unitario or 0,
                   l.fecha_compra.isoformat() if l.fecha_compra else None) for l in lotes])
        chequear(abs(res["kpis"]["valor"] - val.total) < 0.01,
                 f"valor del inventario en USD: API {res['kpis']['valor']} = cálculo {val.total}")
        chequear(res["kpis"]["unidades"] == sum(p.stock or 0 for p in activos), "unidades en stock")

        print("Historial de un producto")
        p = max(activos, key=lambda p: db.query(Movimiento).filter(Movimiento.codigo == p.codigo).count())
        r = c.get(f"/api/stock/productos/{p.codigo}/historial")
        chequear(r.status_code == 200, f"historial de {p.codigo}")

        print("Entrada en pesos (se guarda en dólares)")
        antes = p.stock or 0
        r = c.post("/api/stock/movimientos", json={"codigo": p.codigo, "tipo": "entrada", "cantidad": 2,
                                                   "costo": 400, "moneda": "UYU"})
        chequear(r.status_code == 200 and r.json()["stock"] == antes + 2, "entrada registrada y stock sumado")
        db.expire_all()
        ult = (db.query(Movimiento).filter(Movimiento.codigo == p.codigo)
               .order_by(Movimiento.created_at.desc()).first())
        chequear(ult is not None and abs((ult.costo_compra or 0) - 10.0) < 1e-9, "400 pesos se guardaron como 10 USD")
        chequear(db.query(Lote).filter(Lote.codigo == p.codigo, Lote.cantidad_inicial == 2).count() >= 1,
                 "se creó el lote de la entrada")

        print("Insumos")
        r = c.get("/api/insumos/solicitudes")
        total = db.query(func.count(SolicitudInsumo.id)).scalar()
        chequear(r.status_code == 200 and len(r.json()["solicitudes"]) == min(total, 200),
                 f"solicitudes listadas: {len(r.json().get('solicitudes', []))} de {total}")
        s = db.query(SolicitudInsumo).order_by(SolicitudInsumo.created_at.desc()).first()
        if s:
            r = c.get(f"/api/insumos/solicitudes/{s.id}")
            chequear(r.status_code == 200, f"detalle de {s.numero}")
            r = c.get(f"/api/insumos/solicitudes/{s.id}/pdf")
            chequear(r.status_code == 200 and r.content[:4] == b"%PDF", f"PDF de {s.numero}")
        max_item = db.query(func.max(SolicitudItem.id)).scalar() or 0
        r = c.post("/api/insumos/solicitudes", json={
            "categoria": "insumos", "proveedor": "OTRO", "proveedor_nombre": "Prueba",
            "items": [{"descripcion": "Prueba E2E", "cantidad": 1, "es_nuevo": True}]})
        chequear(r.status_code == 200, "crear solicitud nueva")
        if r.status_code == 200:
            nueva = r.json()["solicitud"]
            chequear(nueva["numero"].startswith("SI-"), f"numeración: {nueva['numero']}")
            chequear(all(i["id"] > max_item for i in nueva["items"]), "los ítems nuevos siguen la numeración")

        print("Auditoría y campana")
        r = c.get("/api/auditoria", params={"limite": 1000})
        chequear(r.status_code == 200, "GET /api/auditoria")
        mods = {f["modulo"] for f in r.json()["filas"] if f.get("tabla")}
        chequear("otros" not in mods, f"historial copiado clasificado por módulo: {sorted(mods)}")
        chequear(db.query(Auditoria).count() > 0, "hay historial de auditoría")
        r = c.get("/api/avisos")
        chequear(r.status_code == 200, "GET /api/avisos")

    print("Usuarios migrados")
    por_hash = {hash_email(u.email): u for u in db.query(Usuario).all()}
    for h, cfg in USUARIOS.items():
        u = por_hash.get(h)
        if u is None:
            print(f"  --   {h[:12]} no está (no existía en ninguna base)")
            continue
        chequear(u.rol == cfg["rol"], f"{h[:12]} rol {u.rol}")
        if cfg["rol"] != "admin":
            a = db.get(UsuarioAcceso, u.id)
            chequear(a is not None and sorted(a.modulos) == sorted(cfg["modulos"]),
                     f"{h[:12]} módulos {a.modulos if a else None}")
            chequear(a is not None and sorted(a.permisos) == sorted(cfg["permisos"]), f"{h[:12]} permisos")
    db.close()

    print("\n" + ("TODO OK" if not fallas else f"{len(fallas)} FALLAS"))
    return 1 if fallas else 0


if __name__ == "__main__":
    sys.exit(main())
