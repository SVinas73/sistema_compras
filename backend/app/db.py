from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .settings import get_settings


class Base(DeclarativeBase):
    pass


def _engine():
    url = get_settings().database_url
    if url.startswith("sqlite"):
        eng = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30})

        @event.listens_for(eng, "connect")
        def _pragmas(conn, _):
            cur = conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL")      # lectores + worker en paralelo
            cur.execute("PRAGMA foreign_keys=ON")
            cur.close()
        return eng
    # Postgres (p. ej. Supabase): pocas conexiones, que el plan gratis tiene un límite.
    return create_engine(url, pool_pre_ping=True, pool_size=3, max_overflow=4, pool_recycle=300)


engine = _engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Columnas agregadas después de la primera versión: se suman a bases ya creadas.
_COLUMNAS_NUEVAS = {"corridas": {"log": "TEXT", "actualizada": "TIMESTAMP WITH TIME ZONE"},
                    "ajustes": {"nom": "VARCHAR(300)", "sugerido": "INTEGER", "fob": "FLOAT"}}


def crear_tablas():
    from . import models, models_inv  # noqa: F401  (registra los modelos)
    Base.metadata.create_all(engine)
    insp = inspect(engine)
    with engine.begin() as con:
        for tabla, cols in _COLUMNAS_NUEVAS.items():
            existentes = {c["name"] for c in insp.get_columns(tabla)}
            for col, tipo in cols.items():
                if col not in existentes:
                    if engine.dialect.name == "sqlite":
                        tipo = "DATETIME" if "TIMESTAMP" in tipo else tipo
                    con.execute(text(f"ALTER TABLE {tabla} ADD COLUMN {col} {tipo}"))
    if engine.dialect.name == "postgresql":
        _cerrar_api_publica()


def _cerrar_api_publica():
    """Supabase expone las tablas de `public` por su API REST con la clave pública.
    Con RLS activado y sin políticas, esa API no puede leer ni escribir nada; el
    backend se conecta como dueño de las tablas y no se ve afectado."""
    tablas = sorted(Base.metadata.tables)
    try:
        with engine.begin() as con:
            activas = {r[0] for r in con.execute(text(
                "SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity"))}
            for t in tablas:
                if t not in activas:
                    con.execute(text(f'ALTER TABLE public."{t}" ENABLE ROW LEVEL SECURITY'))
    except Exception as e:  # sin permisos de dueño: no impide arrancar
        print(f"[db] no se pudo activar RLS: {e}")
