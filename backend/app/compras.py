"""
Compras de herramientas (contenedores) guardadas en la base.

Solo cuentan las de archivos ACTIVOS: un contenedor subido de nuevo deja al
anterior inactivo (queda en el historial pero no suma dos veces).
"""
import pandas as pd
from sqlalchemy import func

from .models import Archivo, CompraHerramienta


def activas(db, *cols):
    return (db.query(*cols).select_from(CompraHerramienta)
            .join(Archivo, Archivo.id == CompraHerramienta.archivo_id)
            .filter(Archivo.activo.is_(True)))


def por_mes(db, familia: str) -> list[tuple[str, float]]:
    return (activas(db, CompraHerramienta.mes, func.sum(CompraHerramienta.cantidad))
            .filter(func.upper(CompraHerramienta.familia) == familia.upper())
            .group_by(CompraHerramienta.mes).order_by(CompraHerramienta.mes).all())


def tabla(db) -> pd.DataFrame:
    """Una fila por herramienta y archivo activo, con el contenedor, la fecha y
    la marca (las de formato viejo, sin contenedor, usan el día 1 del mes)."""
    filas = activas(db, CompraHerramienta, Archivo).all()
    if not filas:
        return pd.DataFrame(columns=["cod_herramienta", "familia", "nombre", "cantidad", "fecha",
                                     "contenedor", "marca", "archivo_id", "archivo"])
    out = []
    for c, a in filas:
        r = a.resumen or {}
        out.append({"cod_herramienta": c.cod_herramienta, "familia": c.familia, "nombre": c.nombre,
                    "cantidad": c.cantidad, "fecha": r.get("fecha") or f"{c.mes}-01",
                    "contenedor": r.get("contenedor") or "", "marca": r.get("marca") or "",
                    "archivo_id": a.id, "archivo": a.nombre})
    return pd.DataFrame(out)


def contenedores_de(db, familia: str) -> list[dict]:
    """En qué contenedores viene (o vino) la herramienta de esta familia."""
    t = tabla(db)
    if t.empty:
        return []
    t = t[t["familia"].str.upper() == familia.upper()]
    g = (t.groupby(["contenedor", "fecha", "marca", "archivo_id"], as_index=False)
         .agg(cantidad=("cantidad", "sum"), cod=("cod_herramienta", "first"), nombre=("nombre", "first"))
         .sort_values("fecha", ascending=False))
    return g.to_dict(orient="records")
