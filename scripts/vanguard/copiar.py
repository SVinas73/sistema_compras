"""Copia de Vanguard → sistema_compras: Stock, Insumos y los usuarios elegidos.

ORIGEN (Vanguard, VANGUARD_DB_URL): SOLO LECTURA. La conexión se abre en modo
solo lectura y el script se corta si el servidor no lo confirma. Todo se lee
dentro de una única foto consistente (REPEATABLE READ), así los números de
todas las tablas son del mismo instante. Nunca se escribe nada en Vanguard.

DESTINO (sistema_compras, SC_DATABASE_URL): se escribe todo en UNA sola
transacción. Antes de confirmarla se verifica la copia (cantidades, stock por
almacén, movimientos por tipo, valor del inventario, solicitudes por estado,
ítems por solicitud y 20 registros campo por campo). Si algo no cierra, se
deshace todo: no queda nada a medias.

Monedas: el sistema trabaja solo en dólares. Todo importe en pesos (UYU) se
divide por 40, exacto, sin redondear. Lo que ya estaba en dólares queda igual.
Si un costo no dice su moneda se toma la del producto (igual que Vanguard).

Usuarios: se eligen por hash del email (no hay emails en el repositorio).
  - Si ya existe en sistema_compras, conserva su contraseña.
  - Si no existe, se crea con la contraseña de Vanguard (bcrypt, sin resetear).
  - No se borra ningún usuario.

Modos:
  (por defecto)   SIMULACRO: lee, transforma y revisa el destino. No escribe nada.
  --ejecutar      Copia y verifica. Sin esto no se escribe nada.
  --reemplazar    Con --ejecutar: si el destino ya tiene datos de Stock/Insumos,
                  los reemplaza (solo esas tablas). Sin esto, el script se corta.

Uso:  VANGUARD_DB_URL=... SC_DATABASE_URL=... python scripts/vanguard/copiar.py [--ejecutar]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "backend"))

TASA = Decimal(40)          # pesos uruguayos por dólar
OCHO = Decimal("1e-8")      # precisión de los importes en el destino

# ───────────────────────── Usuarios elegidos (por hash del email) ─────────────────────────
# sha256 del email en minúsculas. Permisos: los 4 tienen todas las acciones de
# Stock e Insumos; aprobar a proveedores restringidos solo los administradores
# y quien se marca acá.
_STOCK = ["stock.crear", "stock.editar", "stock.borrar", "stock.entradas", "stock.salidas",
          "stock.ajustar", "stock.almacenes"]
_INSUMOS = ["insumos.crear", "insumos.gestionar", "insumos.editar", "insumos.orden_interna",
            "insumos.configurar"]
USUARIOS = {
    # administrador: ve y hace todo
    "0ed3ec048ee44a53edb49740d82ae9066206a9f17b1b45f4d34a002143ecc699":
        {"rol": "admin", "modulos": ["compras", "stock", "insumos"], "permisos": []},
    # ve todo, comprador en Repuestos, aprueba proveedores restringidos
    "3ca98e39809ba07672ef12587d68cde72155327d38f0f7e9bf11011c167894de":
        {"rol": "comprador", "modulos": ["compras", "stock", "insumos"],
         "permisos": _STOCK + _INSUMOS + ["insumos.aprobar_restringidos"]},
    # ve todo, comprador en Repuestos
    "e7b47c8d6b8569d6ff9cead33a1ed618a57f72cead78c5c485da9c4cc1b01d89":
        {"rol": "comprador", "modulos": ["compras", "stock", "insumos"], "permisos": _STOCK + _INSUMOS},
    # solo Stock e Insumos
    "004a44635a9942d738c8ca4e6770d5d737c83cb53a3eaec2d1c33542350179f8":
        {"rol": "lector", "modulos": ["stock", "insumos"], "permisos": _STOCK + _INSUMOS},
}


def hash_email(email: str | None) -> str:
    return hashlib.sha256((email or "").strip().lower().encode()).hexdigest()


# ───────────────────────── Lectura del origen (solo lectura) ─────────────────────────

# Solo las columnas que se usan. Nombres fijos (no vienen de afuera).
LECTURAS = {
    "almacenes": ["id", "codigo", "nombre", "direccion", "ciudad", "telefono", "responsable",
                  "es_principal", "activo", "es_insumos", "created_at"],
    "productos": ["id", "codigo", "descripcion", "precio", "categoria", "unidad", "stock",
                  "stock_minimo", "stock_reservado", "costo_promedio", "almacen_id", "moneda",
                  "creado_por", "creado_at", "actualizado_por", "actualizado_at", "deleted_at",
                  "created_at", "updated_at"],
    "movimientos": ["id", "producto_id", "codigo", "tipo", "cantidad", "costo_compra", "moneda_costo",
                    "notas", "usuario_email", "created_at"],
    "lotes": ["id", "codigo", "cantidad_inicial", "cantidad_disponible", "costo_unitario", "moneda",
              "fecha_compra", "usuario", "notas", "created_at"],
    "historial_costos": ["id", "producto_id", "codigo", "costo_anterior", "costo_nuevo", "cantidad",
                         "numero_factura", "fecha", "usuario", "motivo", "created_at"],
    "historial_precios": ["id", "codigo", "precio_anterior", "precio_nuevo", "usuario", "motivo",
                          "created_at"],
    "wms_ubicaciones": ["id", "codigo", "codigo_completo", "estado", "activo", "creado_at", "deleted_at"],
    "wms_stock_ubicacion": ["id", "ubicacion_id", "ubicacion_codigo", "producto_codigo", "cantidad",
                            "creado_at"],
    "solicitudes_insumos": ["id", "numero", "categoria", "proveedor", "proveedor_nombre", "solicitado_por",
                            "fecha_solicitud", "fecha_limite", "fecha_ingreso", "estado", "estado_motivo",
                            "gestor_asignado", "observaciones", "modificado_por", "modificado_at",
                            "created_at", "updated_at"],
    "solicitudes_insumos_items": ["id", "solicitud_id", "producto_codigo", "descripcion", "cantidad", "unidad",
                                  "observaciones", "cantidad_recibida", "es_nuevo", "nuevo_codigo",
                                  "nuevo_stock_minimo", "nuevo_categoria", "costo_estimado", "moneda",
                                  "created_at"],
    "org_categorias_insumos_routing": ["id", "categoria", "categoria_label", "gestor_emails",
                                       "referente_emails", "activa", "created_at", "updated_at"],
    "email_outbox": ["id", "to_emails", "cc_emails", "reply_to", "subject", "body_html", "body_text", "tags",
                     "entidad_tipo", "entidad_id", "estado", "proveedor", "proveedor_id", "intentos",
                     "ultimo_error", "enviado_at", "creado_por", "created_at"],
    "notificaciones": ["id", "tipo", "severidad", "titulo", "mensaje", "entidad_tipo", "entidad_id",
                       "entidad_codigo", "usuario_email", "leida", "leida_por", "descartada",
                       "descartada_por", "dedup_key", "metadata", "created_at", "resuelta_at"],
    "auditoria": ["id", "tabla", "accion", "codigo", "datos_anteriores", "datos_nuevos", "usuario_email",
                  "created_at", "ip", "user_agent", "request_id", "hash_actual", "hash_previo"],
    "users": ["id", "name", "email", "password", "activo"],
}

# Filtros (solo lo de estos módulos).
FILTROS = {
    "email_outbox": "entidad_tipo = 'solicitudes_insumos'",
    "notificaciones": "entidad_tipo = 'solicitudes_insumos'",
    "auditoria": ("tabla IN ('productos','movimientos','almacenes','lotes','historial_costos',"
                  "'historial_precios','wms_ubicaciones','wms_stock_ubicacion','solicitudes_insumos',"
                  "'solicitudes_insumos_items','org_categorias_insumos_routing')"),
}


class Aborto(Exception):
    pass


def leer_origen(url: str) -> dict[str, list[dict]]:
    datos: dict[str, list[dict]] = {}
    with psycopg.connect(url, autocommit=False, connect_timeout=20, row_factory=dict_row) as cx:
        cx.read_only = True
        cx.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ  # una sola foto para todo
        with cx.cursor() as c:
            c.execute("SET default_transaction_read_only = on")
            c.execute("SET statement_timeout = '120s'")
            c.execute("SHOW transaction_read_only")
            if c.fetchone()["transaction_read_only"] != "on":
                raise Aborto("la conexión a Vanguard no quedó en solo lectura")
            for tabla, cols in LECTURAS.items():
                q = sql.SQL("SELECT {} FROM public.{}").format(
                    sql.SQL(", ").join(sql.Identifier(x) for x in cols), sql.Identifier(tabla))
                if tabla in FILTROS:
                    q = q + sql.SQL(" WHERE ") + sql.SQL(FILTROS[tabla])
                q = q + sql.SQL(" ORDER BY {}").format(sql.Identifier("id"))
                c.execute(q)
                datos[tabla] = [dict(r) for r in c.fetchall()]
            c.execute("SHOW transaction_read_only")
            if c.fetchone()["transaction_read_only"] != "on":
                raise Aborto("la conexión a Vanguard dejó de estar en solo lectura")
        cx.rollback()  # no hay nada que confirmar: solo se leyó
    return datos


# ───────────────────────── Transformación ─────────────────────────

class Conversor:
    """Pesos → dólares, exacto. Cuenta lo convertido y cualquier caso raro."""

    def __init__(self) -> None:
        self.cuenta: Counter = Counter()
        self.inexactos: list[str] = []

    def usd(self, valor, moneda: str | None, donde: str) -> Decimal | None:
        if valor is None:
            return None
        d = Decimal(str(valor))
        m = (moneda or "").upper()
        if m == "USD":
            r = d
        elif m == "UYU":
            r = d / TASA
        else:
            raise Aborto(f"moneda no soportada '{moneda}' en {donde}")
        self.cuenta[m] += 1
        q = r.quantize(OCHO)
        if q != r:
            self.inexactos.append(donde)
        return q


def _s(v):
    """Texto limpio (o None)."""
    if v is None:
        return None
    v = str(v)
    return v if v.strip() else None


def transformar(src: dict[str, list[dict]]) -> tuple[dict[str, list[dict]], dict]:
    conv = Conversor()
    avisos: list[str] = []
    out: dict[str, list[dict]] = {}

    out["almacenes"] = [{
        "id": str(a["id"]), "codigo": a["codigo"], "nombre": a["nombre"], "direccion": a["direccion"],
        "ciudad": a["ciudad"], "telefono": a["telefono"], "responsable": a["responsable"],
        "es_principal": bool(a["es_principal"]), "activo": a["activo"] is not False,
        "es_insumos": bool(a["es_insumos"]), "created_at": a["created_at"],
    } for a in src["almacenes"]]
    almacenes = {a["id"] for a in out["almacenes"]}

    moneda_de: dict[str, str] = {}
    id_de: dict[str, str] = {}
    productos = []
    for p in src["productos"]:
        cod = p["codigo"]
        moneda_de[cod] = p["moneda"]
        id_de[cod] = str(p["id"])
        alm = str(p["almacen_id"]) if p["almacen_id"] else None
        if alm and alm not in almacenes:
            avisos.append(f"producto {cod}: almacén inexistente, queda sin almacén")
            alm = None
        productos.append({
            "id": str(p["id"]), "codigo": cod, "descripcion": p["descripcion"],
            "precio": conv.usd(p["precio"] if p["precio"] is not None else 0, p["moneda"], f"productos.precio {cod}"),
            "categoria": p["categoria"], "unidad": p["unidad"] or "unidad",
            "stock": p["stock"] if p["stock"] is not None else 0,
            "stock_minimo": p["stock_minimo"] if p["stock_minimo"] is not None else 5,
            "stock_reservado": p["stock_reservado"] if p["stock_reservado"] is not None else 0,
            "costo_promedio": conv.usd(p["costo_promedio"] if p["costo_promedio"] is not None else 0,
                                       p["moneda"], f"productos.costo_promedio {cod}"),
            "almacen_id": alm, "creado_por": p["creado_por"], "creado_at": p["creado_at"],
            "actualizado_por": p["actualizado_por"], "actualizado_at": p["actualizado_at"],
            "deleted_at": p["deleted_at"], "deleted_por": None,
            "created_at": p["created_at"], "updated_at": p["updated_at"] or p["created_at"],
        })
    out["productos"] = productos

    movs = []
    for m in src["movimientos"]:
        cod = m["codigo"]
        if cod not in moneda_de:
            avisos.append(f"movimiento {m['id']}: el producto {cod} no existe, se omite")
            continue
        moneda = m["moneda_costo"] or moneda_de[cod]
        movs.append({
            "id": str(m["id"]), "producto_id": id_de[cod], "codigo": cod, "tipo": m["tipo"],
            "cantidad": m["cantidad"],
            "costo_compra": conv.usd(m["costo_compra"], moneda, f"movimientos {m['id']}"),
            "notas": m["notas"], "usuario_email": m["usuario_email"], "created_at": m["created_at"],
        })
    out["movimientos"] = movs

    lotes = []
    for lo in src["lotes"]:
        cod = lo["codigo"]
        if cod not in moneda_de:
            avisos.append(f"lote {lo['id']}: el producto {cod} no existe, se omite")
            continue
        lotes.append({
            "id": str(lo["id"]), "codigo": cod, "cantidad_inicial": lo["cantidad_inicial"],
            "cantidad_disponible": lo["cantidad_disponible"],
            "costo_unitario": conv.usd(lo["costo_unitario"], lo["moneda"] or moneda_de[cod], f"lotes {lo['id']}"),
            "fecha_compra": lo["fecha_compra"] or lo["created_at"], "usuario": lo["usuario"],
            "notas": lo["notas"], "created_at": lo["created_at"],
        })
    out["lotes"] = lotes

    hc = []
    for h in src["historial_costos"]:
        cod = h["codigo"]
        moneda = moneda_de.get(cod) if cod else None
        if moneda is None:
            avisos.append(f"historial_costos {h['id']}: sin producto conocido, se omite")
            continue
        hc.append({
            "id": str(h["id"]), "producto_id": id_de[cod], "codigo": cod,
            "costo_anterior": conv.usd(h["costo_anterior"], moneda, f"historial_costos {h['id']}"),
            "costo_nuevo": conv.usd(h["costo_nuevo"], moneda, f"historial_costos {h['id']}"),
            "cantidad": h["cantidad"], "numero_factura": h["numero_factura"], "fecha": h["fecha"],
            "usuario": h["usuario"], "motivo": h["motivo"], "created_at": h["created_at"],
        })
    out["historial_costos"] = hc

    hp = []
    for h in src["historial_precios"]:
        cod = h["codigo"]
        if cod not in moneda_de:
            avisos.append(f"historial_precios {h['id']}: el producto {cod} no existe, se omite")
            continue
        hp.append({
            "id": str(h["id"]), "codigo": cod,
            "precio_anterior": conv.usd(h["precio_anterior"], moneda_de[cod], f"historial_precios {h['id']}"),
            "precio_nuevo": conv.usd(h["precio_nuevo"], moneda_de[cod], f"historial_precios {h['id']}"),
            "usuario": h["usuario"], "motivo": h["motivo"], "created_at": h["created_at"],
        })
    out["historial_precios"] = hp

    out["ubicaciones"] = [{
        "id": str(u["id"]), "codigo": u["codigo"], "codigo_completo": u["codigo_completo"],
        "estado": u["estado"] or "disponible", "activo": u["activo"] is not False,
        "created_at": u["creado_at"],
    } for u in src["wms_ubicaciones"] if u["deleted_at"] is None]
    ubic = {u["id"] for u in out["ubicaciones"]}

    us = []
    for s in src["wms_stock_ubicacion"]:
        if str(s["ubicacion_id"]) not in ubic or s["producto_codigo"] not in moneda_de:
            avisos.append(f"stock en ubicación {s['id']}: ubicación o producto inexistente, se omite")
            continue
        us.append({"id": str(s["id"]), "ubicacion_id": str(s["ubicacion_id"]),
                   "ubicacion_codigo": s["ubicacion_codigo"], "producto_codigo": s["producto_codigo"],
                   "cantidad": s["cantidad"], "created_at": s["creado_at"]})
    out["ubicaciones_stock"] = us

    out["solicitudes_insumos"] = [{
        "id": str(s["id"]), "numero": s["numero"], "categoria": s["categoria"], "proveedor": s["proveedor"],
        "proveedor_nombre": s["proveedor_nombre"], "solicitado_por": s["solicitado_por"],
        "fecha_solicitud": s["fecha_solicitud"], "fecha_limite": s["fecha_limite"],
        "fecha_ingreso": s["fecha_ingreso"], "estado": s["estado"], "estado_motivo": s["estado_motivo"],
        "gestor_asignado": s["gestor_asignado"], "observaciones": s["observaciones"],
        "modificado_por": s["modificado_por"], "modificado_at": s["modificado_at"],
        "created_at": s["created_at"], "updated_at": s["updated_at"],
    } for s in src["solicitudes_insumos"]]
    sols = {s["id"] for s in out["solicitudes_insumos"]}

    items = []
    for it in src["solicitudes_insumos_items"]:
        if str(it["solicitud_id"]) not in sols:
            avisos.append(f"ítem {it['id']}: la solicitud no existe, se omite")
            continue
        moneda = it["moneda"]
        if moneda is None and it["costo_estimado"] is not None:
            moneda = "UYU"  # en Vanguard el formulario arranca en pesos
            avisos.append(f"ítem {it['id']}: costo sin moneda, se tomó como pesos")
        items.append({
            "id": int(it["id"]), "solicitud_id": str(it["solicitud_id"]), "producto_codigo": it["producto_codigo"],
            "descripcion": it["descripcion"], "cantidad": it["cantidad"], "unidad": it["unidad"] or "unidad",
            "observaciones": it["observaciones"], "cantidad_recibida": it["cantidad_recibida"],
            "es_nuevo": bool(it["es_nuevo"]), "nuevo_codigo": it["nuevo_codigo"],
            "nuevo_stock_minimo": it["nuevo_stock_minimo"], "nuevo_categoria": it["nuevo_categoria"],
            "costo_estimado": conv.usd(it["costo_estimado"], moneda, f"ítem {it['id']}"),
            "created_at": it["created_at"],
        })
    out["solicitudes_insumos_items"] = items

    out["insumos_routing"] = [{
        "id": int(r["id"]), "categoria": r["categoria"], "categoria_label": r["categoria_label"],
        "gestor_emails": list(r["gestor_emails"] or []), "referente_emails": list(r["referente_emails"] or []),
        "activa": bool(r["activa"]), "created_at": r["created_at"], "updated_at": r["updated_at"],
    } for r in src["org_categorias_insumos_routing"]]

    out["email_outbox"] = [{
        "id": int(e["id"]), "to_emails": list(e["to_emails"] or []),
        "cc_emails": list(e["cc_emails"]) if e["cc_emails"] is not None else None,
        "reply_to": e["reply_to"], "subject": e["subject"], "body_html": e["body_html"],
        "body_text": e["body_text"], "tags": e["tags"], "entidad_tipo": e["entidad_tipo"],
        "entidad_id": e["entidad_id"], "estado": e["estado"], "proveedor": e["proveedor"],
        "proveedor_id": e["proveedor_id"], "intentos": e["intentos"] or 0, "ultimo_error": e["ultimo_error"],
        "enviado_at": e["enviado_at"], "creado_por": e["creado_por"], "created_at": e["created_at"],
    } for e in src["email_outbox"]]

    out["notificaciones"] = [{
        "id": str(n["id"]), "tipo": n["tipo"], "severidad": n["severidad"], "titulo": n["titulo"],
        "mensaje": n["mensaje"], "entidad_tipo": n["entidad_tipo"], "entidad_id": n["entidad_id"],
        "entidad_codigo": n["entidad_codigo"], "usuario_email": n["usuario_email"], "leida": bool(n["leida"]),
        "leida_por": list(n["leida_por"] or []), "descartada": bool(n["descartada"]),
        "descartada_por": list(n["descartada_por"] or []), "dedup_key": n["dedup_key"],
        "metadata": n["metadata"], "created_at": n["created_at"], "resuelta_at": n["resuelta_at"],
    } for n in src["notificaciones"]]

    # Auditoría: historial tal cual pasó (con la moneda original de cada registro).
    out["auditoria"] = [{
        "id": str(a["id"]), "tabla": a["tabla"], "accion": a["accion"], "codigo": a["codigo"],
        "datos_anteriores": a["datos_anteriores"], "datos_nuevos": a["datos_nuevos"],
        "usuario_email": a["usuario_email"], "created_at": a["created_at"], "ip": a["ip"],
        "user_agent": a["user_agent"], "request_id": a["request_id"], "hash_actual": a["hash_actual"],
        "hash_previo": a["hash_previo"],
    } for a in src["auditoria"]]

    info = {"convertidos": dict(conv.cuenta), "inexactos": conv.inexactos, "avisos": avisos}
    return out, info


# ───────────────────────── Escritura en el destino ─────────────────────────

# Orden de carga (respeta las referencias entre tablas).
ORDEN = ["almacenes", "productos", "movimientos", "lotes", "historial_costos", "historial_precios",
         "ubicaciones", "ubicaciones_stock", "solicitudes_insumos", "solicitudes_insumos_items",
         "insumos_routing", "email_outbox", "notificaciones", "auditoria"]
# Tablas que son solo de Stock/Insumos (se pueden reemplazar enteras).
PROPIAS = ["ubicaciones_stock", "ubicaciones", "historial_precios", "historial_costos", "lotes",
           "movimientos", "solicitudes_insumos_items", "solicitudes_insumos", "insumos_routing",
           "productos", "almacenes"]
# Tablas compartidas con lo nuevo: solo se reemplazan los registros que vienen de Vanguard.
COMPARTIDAS = ["email_outbox", "notificaciones", "auditoria"]


def tablas_destino():
    from app import models_inv as M
    return {
        "almacenes": M.Almacen.__table__, "productos": M.Producto.__table__,
        "movimientos": M.Movimiento.__table__, "lotes": M.Lote.__table__,
        "historial_costos": M.HistorialCosto.__table__, "historial_precios": M.HistorialPrecio.__table__,
        "ubicaciones": M.Ubicacion.__table__, "ubicaciones_stock": M.UbicacionStock.__table__,
        "solicitudes_insumos": M.SolicitudInsumo.__table__,
        "solicitudes_insumos_items": M.SolicitudItem.__table__,
        "insumos_routing": M.InsumoRouting.__table__, "email_outbox": M.EmailOutbox.__table__,
        "notificaciones": M.Notificacion.__table__, "auditoria": M.Auditoria.__table__,
    }


def conteos_destino(con, T) -> dict[str, int]:
    from sqlalchemy import func, select
    return {n: con.execute(select(func.count()).select_from(t)).scalar_one() for n, t in T.items()}


def escribir(con, T, filas: dict[str, list[dict]], reemplazar: bool) -> None:
    from sqlalchemy import delete, insert
    previos = conteos_destino(con, T)
    ocupadas = [n for n in PROPIAS if previos[n]]
    if ocupadas and not reemplazar:
        raise Aborto("el destino ya tiene datos en " + ", ".join(ocupadas) +
                     ". Para reemplazarlos hay que pedirlo explícitamente (--reemplazar).")
    if reemplazar:
        for n in PROPIAS:
            con.execute(delete(T[n]))
        for n in COMPARTIDAS:
            ids = [f["id"] for f in filas[n]]
            for i in range(0, len(ids), 500):
                con.execute(delete(T[n]).where(T[n].c.id.in_(ids[i:i + 500])))
    for n in ORDEN:
        rows = filas[n]
        for i in range(0, len(rows), 500):
            con.execute(insert(T[n]), rows[i:i + 500])
    if con.dialect.name == "postgresql":
        from sqlalchemy import text
        for n in ("solicitudes_insumos_items", "insumos_routing", "email_outbox"):
            con.execute(text(
                f"SELECT setval(pg_get_serial_sequence('{n}', 'id'), "
                f"GREATEST((SELECT COALESCE(MAX(id), 0) FROM {n}), 1), "
                f"(SELECT COUNT(*) > 0 FROM {n}))"))


def usuarios(con, src_users: list[dict], ejecutar: bool) -> list[str]:
    """Crea o ajusta los 4 usuarios elegidos y sus accesos. No borra a nadie."""
    from sqlalchemy import insert, select, update

    from app.models import Usuario
    from app.models_inv import UsuarioAcceso
    U, A = Usuario.__table__, UsuarioAcceso.__table__
    log: list[str] = []
    vanguard = {hash_email(u["email"]): u for u in src_users}
    destino = {hash_email(r.email): r for r in con.execute(select(U.c.id, U.c.email, U.c.rol))}
    for h, cfg in USUARIOS.items():
        etiqueta = h[:12]
        if h in destino:
            fila = destino[h]
            uid = fila.id
            if fila.rol != cfg["rol"]:
                log.append(f"usuario {etiqueta}: rol {fila.rol} → {cfg['rol']}")
                if ejecutar:
                    con.execute(update(U).where(U.c.id == uid).values(rol=cfg["rol"]))
            else:
                log.append(f"usuario {etiqueta}: ya existe, conserva su contraseña y rol {fila.rol}")
        elif h in vanguard:
            v = vanguard[h]
            pw = v["password"] or ""
            if not pw.startswith(("$2a$", "$2b$", "$2y$")):
                raise Aborto(f"usuario {etiqueta}: la contraseña de Vanguard no es bcrypt")
            log.append(f"usuario {etiqueta}: se crea con su contraseña de Vanguard, rol {cfg['rol']}")
            if not ejecutar:
                continue
            uid = con.execute(insert(U).values(
                email=v["email"].strip().lower(), nombre=(v["name"] or v["email"].split("@")[0]).strip(),
                rol=cfg["rol"], password_hash=pw, activo=v["activo"] is not False).returning(U.c.id)).scalar_one()
        else:
            log.append(f"usuario {etiqueta}: NO está en ninguna de las dos bases (lo crea el administrador)")
            continue
        if cfg["rol"] == "admin" or not ejecutar:
            continue
        valores = {"modulos": cfg["modulos"], "permisos": cfg["permisos"], "actualizado_por": "migración Vanguard"}
        if con.execute(select(A.c.usuario_id).where(A.c.usuario_id == uid)).first():
            con.execute(update(A).where(A.c.usuario_id == uid).values(**valores))
        else:
            con.execute(insert(A).values(usuario_id=uid, **valores))
    otros = [h[:12] for h in destino if h not in USUARIOS]
    if otros:
        log.append(f"otros usuarios en el destino (no se tocan): {len(otros)} {otros}")
    return log


# ───────────────────────── Verificación ─────────────────────────

def _usd(v, moneda):
    """Conversión de referencia, escrita aparte de la de la copia."""
    if v is None:
        return None
    return Decimal(str(v)) if (moneda or "").upper() == "USD" else Decimal(str(v)) / TASA


def _dec(v):
    return None if v is None else Decimal(str(v)).quantize(OCHO)


VISIBLES = {"precio", "costo_promedio", "costo_compra", "costo_unitario", "costo_estimado", "costo_anterior",
            "costo_nuevo", "precio_anterior", "precio_nuevo", "stock", "stock_minimo", "stock_reservado",
            "cantidad", "cantidad_inicial", "cantidad_disponible", "cantidad_recibida", "tipo", "estado",
            "codigo", "numero", "categoria", "unidad", "almacen_id", "created_at", "fecha_compra"}


def verificar(con, T, src: dict[str, list[dict]], filas: dict[str, list[dict]]) -> tuple[list[str], dict]:
    from sqlalchemy import select
    errores: list[str] = []
    res: dict = {}

    def leer(n):
        return [dict(r._mapping) for r in con.execute(select(T[n]))]

    d = {n: leer(n) for n in ORDEN}

    # 1) Cantidades
    res["cantidades"] = {}
    for n in ORDEN:
        esperado = len(filas[n])
        if n in COMPARTIDAS:
            ids = {f["id"] for f in filas[n]}
            real = sum(1 for r in d[n] if r["id"] in ids)
        else:
            real = len(d[n])
        res["cantidades"][n] = {"origen": esperado, "destino": real}
        if real != esperado:
            errores.append(f"cantidad {n}: origen {esperado}, destino {real}")

    # 2) Stock por almacén (productos activos)
    def stock_por(prods, campo_alm="almacen_id"):
        c = defaultdict(int)
        for p in prods:
            if p["deleted_at"] is None:
                c[str(p[campo_alm]) if p[campo_alm] else "-"] += p["stock"] or 0
        return dict(c)
    so, sd = stock_por(src["productos"]), stock_por(d["productos"])
    res["stock_por_almacen"] = {"origen": so, "destino": sd}
    if so != sd:
        errores.append(f"stock por almacén distinto: {so} vs {sd}")

    # 3) Movimientos por tipo (cantidad de movimientos y unidades)
    def por_tipo(ms):
        c: dict = defaultdict(lambda: [0, 0])
        for m in ms:
            c[m["tipo"]][0] += 1
            c[m["tipo"]][1] += m["cantidad"]
        return {k: tuple(v) for k, v in c.items()}
    mo, md = por_tipo(src["movimientos"]), por_tipo(d["movimientos"])
    res["movimientos_por_tipo"] = {"origen": mo, "destino": md}
    if mo != md:
        errores.append(f"movimientos por tipo distinto: {mo} vs {md}")

    # 4) Valor del inventario: en dólares = pesos ÷ 40 (+ lo que ya era en dólares)
    vo_uyu = sum((Decimal(p["stock"] or 0) * Decimal(str(p["costo_promedio"] or 0))
                  for p in src["productos"] if p["deleted_at"] is None and p["moneda"] == "UYU"), Decimal(0))
    vo_usd = sum((Decimal(p["stock"] or 0) * Decimal(str(p["costo_promedio"] or 0))
                  for p in src["productos"] if p["deleted_at"] is None and p["moneda"] == "USD"), Decimal(0))
    vd = sum((Decimal(p["stock"] or 0) * _dec(p["costo_promedio"] or 0)
              for p in d["productos"] if p["deleted_at"] is None), Decimal(0))
    esperado = vo_uyu / TASA + vo_usd
    res["valor_inventario"] = {"origen_pesos": str(vo_uyu), "origen_dolares": str(vo_usd),
                               "esperado_usd": str(esperado), "destino_usd": str(vd)}
    if (vd - esperado).copy_abs() > Decimal("0.000001"):
        errores.append(f"valor del inventario: esperado {esperado} USD, destino {vd} USD")

    # 4b) Valor por lotes (FIFO): Σ disponible × costo, en dólares
    mon = {p["codigo"]: p["moneda"] for p in src["productos"]}
    lo = sum((Decimal(x["cantidad_disponible"]) * _usd(x["costo_unitario"], x["moneda"] or mon.get(x["codigo"]))
              for x in src["lotes"] if x["codigo"] in mon), Decimal(0))
    ld = sum((Decimal(x["cantidad_disponible"]) * _dec(x["costo_unitario"]) for x in d["lotes"]), Decimal(0))
    res["valor_lotes"] = {"esperado_usd": str(lo), "destino_usd": str(ld)}
    if (ld - lo).copy_abs() > Decimal("0.000001"):
        errores.append(f"valor por lotes: esperado {lo} USD, destino {ld} USD")

    # 5) Solicitudes por estado e ítems por solicitud
    eo = Counter(s["estado"] for s in src["solicitudes_insumos"])
    ed = Counter(s["estado"] for s in d["solicitudes_insumos"])
    res["solicitudes_por_estado"] = {"origen": dict(eo), "destino": dict(ed)}
    if eo != ed:
        errores.append(f"solicitudes por estado: {dict(eo)} vs {dict(ed)}")
    io = Counter(str(i["solicitud_id"]) for i in src["solicitudes_insumos_items"])
    idd = Counter(str(i["solicitud_id"]) for i in d["solicitudes_insumos_items"])
    if io != idd:
        errores.append("ítems por solicitud distintos")
    res["items_por_solicitud_ok"] = io == idd

    # 6) Registros campo por campo (20, repartidos entre tablas)
    def igual(a, b):
        if isinstance(a, (Decimal, float)) or isinstance(b, (Decimal, float)):
            return _dec(a) == _dec(b)
        if hasattr(a, "isoformat") and hasattr(b, "isoformat"):
            return a == b or str(a)[:19] == str(b)[:19]
        return a == b

    muestras = [("productos", 6), ("movimientos", 5), ("lotes", 3), ("solicitudes_insumos", 2),
                ("solicitudes_insumos_items", 2), ("notificaciones", 1), ("ubicaciones", 1)]
    revisados = 0
    for n, k in muestras:
        por_id = {r["id"]: r for r in d[n]}
        base = sorted(filas[n], key=lambda f: hashlib.sha256(str(f["id"]).encode()).hexdigest())[:k]
        for f in base:
            r = por_id.get(f["id"])
            if r is None:
                errores.append(f"{n} {f['id']}: no está en el destino")
                continue
            for campo, v in f.items():
                rv = r.get(campo)
                if not igual(v, rv):
                    # Valores solo de campos sin datos personales (el log de Actions se guarda).
                    det = f": {v!r} vs {rv!r}" if campo in VISIBLES else ""
                    errores.append(f"{n} {f['id']} campo {campo} distinto{det}")
            revisados += 1
    # y que la conversión de esos productos sea la esperada desde el origen
    src_p = {str(p["id"]): p for p in src["productos"]}
    for f in sorted(filas["productos"], key=lambda f: hashlib.sha256(f["id"].encode()).hexdigest())[:6]:
        p = src_p[f["id"]]
        for campo in ("precio", "costo_promedio"):
            if _dec(_usd(p[campo] or 0, p["moneda"])) != _dec(f[campo]):
                errores.append(f"conversión {campo} de {p['codigo']}")
    res["registros_revisados"] = revisados
    return errores, res


# ───────────────────────── Principal ─────────────────────────

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ejecutar", action="store_true", help="copiar (sin esto es un simulacro)")
    ap.add_argument("--reemplazar", action="store_true", help="reemplazar datos de Stock/Insumos ya copiados")
    a = ap.parse_args()

    url_origen = os.environ.get("VANGUARD_DB_URL", "").strip()
    if not url_origen or not os.environ.get("SC_DATABASE_URL", "").strip():
        print("Faltan VANGUARD_DB_URL y/o SC_DATABASE_URL", file=sys.stderr)
        return 2

    rep: dict = {"modo": "copia" if a.ejecutar else "simulacro (no escribe nada)"}
    try:
        src = leer_origen(url_origen)
        rep["leidas_origen"] = {n: len(v) for n, v in src.items() if n != "users"}
        filas, info = transformar(src)
        rep["conversion"] = {"importes_convertidos": info["convertidos"],
                             "no_exactos_a_8_decimales": len(info["inexactos"]),
                             "ejemplos_no_exactos": info["inexactos"][:5]}
        rep["avisos"] = info["avisos"]
        rep["stock_minimo_0"] = sum(1 for p in src["productos"] if p["stock_minimo"] == 0)

        from sqlalchemy import inspect as sa_inspect

        from app.db import crear_tablas, engine
        T = tablas_destino()
        if a.ejecutar:
            crear_tablas()  # crea las tablas nuevas si faltan (y activa RLS en Postgres)
            with engine.begin() as con:
                escribir(con, T, filas, a.reemplazar)
                rep["usuarios"] = usuarios(con, src["users"], ejecutar=True)
                errores, res = verificar(con, T, src, filas)
                rep["verificacion"] = res
                if errores:
                    rep["errores"] = errores
                    raise Aborto(f"la verificación encontró {len(errores)} diferencias; se deshizo todo")
            rep["resultado"] = "OK: copia confirmada y verificada"
        else:
            existentes = set(sa_inspect(engine).get_table_names())
            with engine.connect() as con:
                if "productos" in existentes:
                    rep["destino_actual"] = conteos_destino(con, T)
                else:
                    rep["destino_actual"] = "las tablas de Stock/Insumos todavía no existen (se crean al copiar)"
                if "usuarios" in existentes:
                    rep["usuarios"] = usuarios(con, src["users"], ejecutar=False)
                con.rollback()
            rep["a_copiar"] = {n: len(filas[n]) for n in ORDEN}
            rep["resultado"] = "SIMULACRO: no se escribió nada"
    except Aborto as e:
        rep["resultado"] = f"ABORTADO: {e}"
        print(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
        return 3
    print(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
