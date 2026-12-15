"""Inspección del esquema real de Vanguard, en SOLO LECTURA.

Lee la estructura (columnas, constraints, índices, triggers, funciones, RLS),
la cantidad de filas y algunos conteos agregados de las tablas que usan los
módulos Stock y Solicitudes de insumos. Imprime un reporte sin datos
personales: los usuarios se muestran solo con un hash corto del email.

La conexión se abre en modo solo lectura y se verifica antes de leer nada:
si el servidor no confirma `transaction_read_only = on`, el script se corta.

Uso (en GitHub Actions):  VANGUARD_DB_URL=... python scripts/vanguard/inspeccionar.py
"""
from __future__ import annotations

import hashlib
import json
import os
import sys

import psycopg
from psycopg import sql

# Tablas que usan los dos módulos (si alguna no existe, se informa).
TABLAS = [
    "productos", "almacenes", "movimientos", "lotes", "historial_costos",
    "historial_precios", "imagenes_productos", "reservas_stock", "tipos_cambio",
    "wms_ubicaciones", "wms_stock_ubicacion", "solicitudes_insumos",
    "solicitudes_insumos_items", "org_categorias_insumos_routing", "email_outbox",
    "notificaciones", "auditoria", "organizaciones", "usuario_organizacion",
    "users", "proveedores",
]

# Columnas tipo "lista cerrada" para contar sus valores (si existen).
VALORES = {
    "productos": ["moneda", "categoria", "unidad"],
    "movimientos": ["tipo", "moneda_costo"],
    "lotes": ["moneda"],
    "almacenes": ["es_insumos", "activo", "es_principal"],
    "solicitudes_insumos": ["estado", "proveedor", "categoria"],
    "solicitudes_insumos_items": ["moneda", "unidad", "es_nuevo"],
    "email_outbox": ["estado", "entidad_tipo"],
    "notificaciones": ["tipo", "entidad_tipo"],
    "auditoria": ["tabla"],
    "tipos_cambio": ["moneda_origen", "moneda_destino"],
    "historial_costos": [],
    "reservas_stock": ["estado", "origen_tipo"],
    "users": ["role", "activo"],
}


def h(email: str | None) -> str:
    e = (email or "").strip().lower()
    return hashlib.sha256(e.encode()).hexdigest()[:12] if e else "-"


def main() -> int:
    url = os.environ.get("VANGUARD_DB_URL", "").strip()
    if not url:
        print("Falta VANGUARD_DB_URL", file=sys.stderr)
        return 2

    rep: dict = {}
    with psycopg.connect(url, autocommit=False, connect_timeout=20) as cx:
        cx.read_only = True  # cada transacción arranca READ ONLY
        with cx.cursor() as c:
            c.execute("SET default_transaction_read_only = on")
            c.execute("SET statement_timeout = '120s'")
            c.execute("SHOW transaction_read_only")
            ro = c.fetchone()[0]
            if ro != "on":
                print("ABORTO: la conexión no quedó en solo lectura", file=sys.stderr)
                return 3
            rep["solo_lectura"] = ro
            c.execute("SELECT version(), current_user")
            rep["servidor"], rep["rol_db"] = c.fetchone()

            c.execute("""SELECT table_name FROM information_schema.tables
                         WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1""")
            todas = [r[0] for r in c.fetchall()]
            rep["tablas_public"] = {}
            for t in todas:
                c.execute(sql.SQL("SELECT count(*) FROM public.{}").format(sql.Identifier(t)))
                rep["tablas_public"][t] = c.fetchone()[0]

            c.execute("SELECT extname, extversion FROM pg_extension ORDER BY 1")
            rep["extensiones"] = dict(c.fetchall())

            rep["tablas"] = {}
            for t in TABLAS:
                if t not in todas:
                    rep["tablas"][t] = "NO EXISTE"
                    continue
                d: dict = {"filas": rep["tablas_public"][t]}
                c.execute("""SELECT column_name, data_type, udt_name, is_nullable, column_default,
                                    character_maximum_length, numeric_precision, numeric_scale
                             FROM information_schema.columns
                             WHERE table_schema='public' AND table_name=%s ORDER BY ordinal_position""", (t,))
                d["columnas"] = [
                    {"col": r[0], "tipo": r[2] if r[1] in ("USER-DEFINED", "ARRAY") else r[1],
                     "null": r[3] == "YES", "default": r[4],
                     "len": r[5], "prec": r[6], "escala": r[7]} for r in c.fetchall()]
                c.execute("""SELECT conname, contype, pg_get_constraintdef(oid)
                             FROM pg_constraint WHERE conrelid = ('public.' || quote_ident(%s))::regclass
                             ORDER BY 1""", (t,))
                d["constraints"] = [list(r) for r in c.fetchall()]
                c.execute("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=%s ORDER BY 1", (t,))
                d["indices"] = [list(r) for r in c.fetchall()]
                c.execute("""SELECT t.tgname, pg_get_triggerdef(t.oid), p.proname
                             FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                             WHERE t.tgrelid = ('public.' || quote_ident(%s))::regclass AND NOT t.tgisinternal
                             ORDER BY 1""", (t,))
                d["triggers"] = [list(r) for r in c.fetchall()]
                c.execute("""SELECT relrowsecurity, relforcerowsecurity FROM pg_class
                             WHERE oid = ('public.' || quote_ident(%s))::regclass""", (t,))
                d["rls"] = list(c.fetchone())
                c.execute("""SELECT policyname, cmd, roles::text, qual, with_check FROM pg_policies
                             WHERE schemaname='public' AND tablename=%s ORDER BY 1""", (t,))
                d["politicas"] = [list(r) for r in c.fetchall()]
                # Valores de columnas tipo lista
                cols = {x["col"] for x in d["columnas"]}
                d["valores"] = {}
                for col in VALORES.get(t, []):
                    if col not in cols:
                        continue
                    c.execute(sql.SQL("SELECT {c}::text, count(*) FROM public.{t} GROUP BY 1 ORDER BY 2 DESC LIMIT 40")
                              .format(c=sql.Identifier(col), t=sql.Identifier(t)))
                    d["valores"][col] = c.fetchall()
                # Rango de fechas y nulos de algunas columnas
                for col in ("created_at", "fecha", "fecha_compra", "deleted_at"):
                    if col in cols:
                        c.execute(sql.SQL("SELECT min({c})::text, max({c})::text, count({c}) FROM public.{t}")
                                  .format(c=sql.Identifier(col), t=sql.Identifier(t)))
                        d.setdefault("rangos", {})[col] = c.fetchone()
                rep["tablas"][t] = d

            # Funciones usadas por los triggers de estas tablas (definición completa)
            c.execute("""SELECT DISTINCT p.proname, pg_get_functiondef(p.oid)
                         FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
                         JOIN pg_class k ON k.oid=t.tgrelid JOIN pg_namespace n ON n.oid=k.relnamespace
                         WHERE n.nspname='public' AND k.relname = ANY(%s) AND NOT t.tgisinternal""", (TABLAS,))
            rep["funciones_trigger"] = dict(c.fetchall())
            c.execute("""SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                         WHERE n.nspname='public' ORDER BY 1""")
            rep["funciones_public"] = [r[0] for r in c.fetchall()]

            # FKs que apuntan a las tablas del alcance (para saber dependencias)
            c.execute("""SELECT conrelid::regclass::text, conname, confrelid::regclass::text, pg_get_constraintdef(oid)
                         FROM pg_constraint WHERE contype='f'
                           AND (confrelid::regclass::text = ANY(%s) OR conrelid::regclass::text = ANY(%s))
                         ORDER BY 1""", (TABLAS, TABLAS))
            rep["fks"] = [list(r) for r in c.fetchall()]

            # Usuarios: SIN emails ni nombres; solo hash corto del email.
            if "users" in todas:
                ucols = {x["col"] for x in rep["tablas"]["users"]["columnas"]}
                sel = ["email", "role" if "role" in ucols else "NULL",
                       "activo" if "activo" in ucols else "NULL",
                       "left(password, 4)", "length(password)",
                       "totp_enrolled_at IS NOT NULL" if "totp_enrolled_at" in ucols else "NULL",
                       "created_at::date::text" if "created_at" in ucols else "NULL"]
                c.execute(f"SELECT {', '.join(sel)} FROM public.users ORDER BY created_at NULLS LAST")
                rep["usuarios"] = [
                    {"email_h": h(r[0]), "rol": r[1], "activo": r[2], "hash_prefijo": r[3],
                     "hash_len": r[4], "totp": r[5], "alta": r[6]} for r in c.fetchall()]

            # Storage: buckets y objetos
            try:
                c.execute("""SELECT b.id, b.public, count(o.id), coalesce(sum((o.metadata->>'size')::bigint),0)
                             FROM storage.buckets b LEFT JOIN storage.objects o ON o.bucket_id=b.id
                             GROUP BY b.id, b.public ORDER BY 1""")
                rep["storage"] = [list(r) for r in c.fetchall()]
            except Exception as e:  # noqa: BLE001
                cx.rollback()
                rep["storage"] = f"sin acceso: {type(e).__name__}"

            if "imagenes_productos" in todas:
                c.execute("""SELECT split_part(url, '/storage/v1/object/', 2) LIKE 'public/productos/%',
                                    count(*) FROM imagenes_productos GROUP BY 1""")
                rep["imagenes_url_en_bucket_productos"] = c.fetchall()

            if "tipos_cambio" in todas:
                c.execute("SELECT fecha::text, moneda_origen, moneda_destino, tasa::text FROM tipos_cambio ORDER BY fecha DESC LIMIT 5")
                rep["tipos_cambio_ultimos"] = c.fetchall()

            # Secuencias (ids seriales) de las tablas del alcance
            c.execute("""SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='public' ORDER BY 1""")
            rep["secuencias"] = c.fetchall()
        cx.rollback()

    print("=====REPORTE-VANGUARD-INICIO=====")
    print(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
    print("=====REPORTE-VANGUARD-FIN=====")
    return 0


if __name__ == "__main__":
    sys.exit(main())
