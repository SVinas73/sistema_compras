"""Inspección de la base DESTINO (sistema_compras), en SOLO LECTURA.

Lista tablas con cantidad de filas, los usuarios actuales (solo hash corto del
email, rol y estado) y las claves foráneas que apuntan a `usuarios`, para
planificar la migración sin tocar nada. No imprime datos personales.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys

import psycopg
from psycopg import sql


def _url() -> str:
    u = os.environ.get("SC_DATABASE_URL", "").strip()
    # SQLAlchemy usa "postgresql+psycopg://"; psycopg quiere "postgresql://".
    return u.replace("postgresql+psycopg://", "postgresql://").replace("postgres+psycopg://", "postgresql://")


def h(email: str | None) -> str:
    e = (email or "").strip().lower()
    return hashlib.sha256(e.encode()).hexdigest()[:12] if e else "-"


def main() -> int:
    url = _url()
    if not url:
        print("Falta SC_DATABASE_URL", file=sys.stderr)
        return 2
    rep: dict = {}
    with psycopg.connect(url, autocommit=False, connect_timeout=20) as cx:
        cx.read_only = True
        with cx.cursor() as c:
            c.execute("SET default_transaction_read_only = on")
            c.execute("SHOW transaction_read_only")
            if c.fetchone()[0] != "on":
                print("ABORTO: la conexión no quedó en solo lectura", file=sys.stderr)
                return 3
            c.execute("SELECT version()")
            rep["servidor"] = c.fetchone()[0]
            c.execute("""SELECT table_schema, table_name FROM information_schema.tables
                         WHERE table_type='BASE TABLE' AND table_schema NOT IN
                         ('pg_catalog','information_schema') AND table_schema NOT LIKE 'pg!_%' ESCAPE '!'
                         ORDER BY 1,2""")
            tablas = c.fetchall()
            rep["tablas"] = {}
            for s, t in tablas:
                if s not in ("public",):
                    rep["tablas"][f"{s}.{t}"] = "-"
                    continue
                c.execute(sql.SQL("SELECT count(*) FROM {}.{}").format(sql.Identifier(s), sql.Identifier(t)))
                rep["tablas"][f"{s}.{t}"] = c.fetchone()[0]
            c.execute("""SELECT relname, relrowsecurity FROM pg_class k JOIN pg_namespace n ON n.oid=k.relnamespace
                         WHERE n.nspname='public' AND relkind='r' ORDER BY 1""")
            rep["rls_public"] = dict(c.fetchall())
            c.execute("""SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid) FROM pg_constraint
                         WHERE contype='f' AND confrelid = 'public.usuarios'::regclass""")
            rep["fks_a_usuarios"] = [list(r) for r in c.fetchall()]
            c.execute("SELECT email, rol, activo, left(password_hash, 7), creado::date::text, ultimo_acceso::date::text FROM usuarios ORDER BY id")
            rep["usuarios"] = [{"email_h": h(r[0]), "rol": r[1], "activo": r[2], "hash": r[3],
                                "alta": r[4], "ultimo_acceso": r[5]} for r in c.fetchall()]
            try:
                c.execute("""SELECT b.id, b.public, count(o.id) FROM storage.buckets b
                             LEFT JOIN storage.objects o ON o.bucket_id=b.id GROUP BY 1,2 ORDER BY 1""")
                rep["storage"] = [list(r) for r in c.fetchall()]
            except Exception as e:  # noqa: BLE001
                cx.rollback()
                rep["storage"] = f"sin acceso: {type(e).__name__}"
        cx.rollback()
    print("=====REPORTE-DESTINO-INICIO=====")
    print(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
    print("=====REPORTE-DESTINO-FIN=====")
    return 0


if __name__ == "__main__":
    sys.exit(main())
