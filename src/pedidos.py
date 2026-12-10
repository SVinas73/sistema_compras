"""
pedidos.py — Planillas semanales de pedidos al proveedor.

Cada semana se sube un Excel con lo que se pidió. El NOMBRE dice qué es y de
qué fecha (DDMMAAAA):

    REPINGCO10122026   reposición INGCO del 10/12/2026
    NUEINGCO10122026   repuestos nuevos INGCO
    REPWAD10122026     reposición WADFOW
    NUEWAD10122026     repuestos nuevos WADFOW

Columnas: código, descripción, cantidad y (opcional) observaciones.

Para qué sirven en la orden: la planilla de ventas trae lo que está «en camino»
según el ERP, pero un pedido recién hecho puede no figurar todavía. Antes de
sugerir comprar un código, el sistema mira estas planillas:

  1. Si el ERP NO muestra nada en camino para ese código, cuenta lo pedido en
     las planillas de los últimos LEAD_TIME_MESES (lo más viejo ya debería
     haber llegado y estar en el stock).
  2. Lo pedido DESPUÉS de la fecha de la planilla de ventas (la foto del
     stock) se cuenta siempre: el ERP todavía no podía tenerlo.

Lo que se cuenta se suma a la posición de inventario (como «ya pedido») y se
muestra con la planilla y la fecha de donde salió.
"""
import re
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd

from . import config

CLASES = {"REP": "Reposición", "NUE": "Repuestos nuevos"}
MARCAS = {"INGCO": "INGCO", "WAD": "WADFOW", "WADFOW": "WADFOW"}
PATRON = re.compile(
    r"(?<![A-Z])(REP|NUE)[\s_-]*(INGCO|WADFOW|WAD)[\s_-]*(\d{2})[\s._-]*(\d{2})[\s._-]*(\d{4})(?!\d)",
    re.IGNORECASE)
COLUMNAS = ["cod_articulo", "descripcion", "cantidad", "observaciones"]


class PlanillaPedidoInvalida(ValueError):
    pass


def interpretar_nombre(nombre: str) -> dict | None:
    """'REPINGCO10122026.xlsx' -> {clase, marca, fecha, ...}; None si no sigue el formato."""
    m = PATRON.search(Path(str(nombre)).stem.upper())
    if not m:
        return None
    clase, marca, dd, mm, aaaa = m.groups()
    try:
        fecha = pd.Timestamp(year=int(aaaa), month=int(mm), day=int(dd))
    except ValueError:
        return None
    return {"clase": clase, "clase_nombre": CLASES[clase], "marca": MARCAS[marca],
            "fecha": fecha, "clave": f"{clase}{MARCAS[marca]}{fecha:%Y%m%d}"}


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _columna(cols: list[str], *patrones) -> str | None:
    for p in patrones:
        for c in cols:
            if re.search(p, _norm(c)):
                return c
    return None


def leer(path: Path) -> pd.DataFrame:
    """Lee una planilla de pedido. Devuelve una fila por código (si un código
    aparece dos veces se suman las cantidades)."""
    path = Path(path)
    if path.suffix.lower() == ".csv":
        raw = pd.read_csv(path, header=None, sep=None, engine="python", dtype=str)
    else:
        raw = pd.read_excel(path, header=None, dtype=object,
                            engine="xlrd" if path.suffix.lower() == ".xls" else "openpyxl")
    # Fila de encabezado: la primera (de las 10 de arriba) con código y cantidad
    enc = None
    for i in range(min(10, len(raw))):
        fila = [str(v) for v in raw.iloc[i].tolist()]
        if _columna(fila, r"\bcod", r"codigo", r"\bsku\b", r"part n") and \
                _columna(fila, r"\bqty\b", r"cantidad", r"\bcant\b", r"quantity", r"unidades"):
            enc = i
            break
    if enc is None:
        raise PlanillaPedidoInvalida(
            "No encontré las columnas de código y cantidad (por ejemplo «Código» y «Qty»).")
    df = raw.iloc[enc + 1:].copy()
    df.columns = [str(c).strip() for c in raw.iloc[enc].tolist()]
    cols = list(df.columns)
    cod = _columna(cols, r"^codigo", r"\bcod", r"\bsku\b", r"part n")
    cant = _columna(cols, r"\bqty\b", r"cantidad", r"\bcant\b", r"quantity", r"unidades")
    desc = _columna(cols, r"descrip", r"spare parts name", r"\bname\b", r"nombre", r"detalle", r"articulo")
    obs = _columna(cols, r"observ", r"\bobs\b", r"remark", r"\bnotas?\b", r"comentario", r"\bnote")
    out = pd.DataFrame({
        "cod_articulo": df[cod].astype(str).str.strip().str.upper(),
        "descripcion": df[desc].fillna("").astype(str).str.strip() if desc and desc != cod else "",
        "cantidad": pd.to_numeric(df[cant], errors="coerce"),
        "observaciones": df[obs].fillna("").astype(str).str.strip() if obs else "",
    })
    out = out[(out["cod_articulo"].str.len() > 0) & ~out["cod_articulo"].isin(["NAN", "NONE"])]
    out = out.dropna(subset=["cantidad"])
    out = out[out["cantidad"] > 0]
    if out.empty:
        raise PlanillaPedidoInvalida("La planilla no tiene filas con código y cantidad mayor a 0.")
    return (out.groupby("cod_articulo", as_index=False, sort=False)
            .agg(descripcion=("descripcion", "first"), cantidad=("cantidad", "sum"),
                 observaciones=("observaciones", lambda s: " · ".join(x for x in s if x))))


def cargar(carpeta: Path | None = None) -> pd.DataFrame:
    """Todas las planillas de pedidos de la carpeta (las que no siguen el
    formato de nombre se ignoran con un aviso)."""
    carpeta = Path(carpeta or config.RUTA_PEDIDOS)
    tablas = []
    if carpeta.exists():
        for f in sorted(carpeta.glob("*")):
            if f.suffix.lower() not in (".xls", ".xlsx", ".csv"):
                continue
            info = interpretar_nombre(f.name)
            if not info:
                print(f"  - {f.name}: ignorado (el nombre no es REP/NUE + INGCO/WAD + fecha)")
                continue
            try:
                t = leer(f)
            except Exception as e:      # una planilla rota no frena la corrida
                print(f"  - {f.name}: ignorado ({e})")
                continue
            t["fecha"], t["clase"], t["marca"] = info["fecha"], info["clase"], info["marca"]
            t["planilla"] = f"{info['clase']}{'WAD' if info['marca'] == 'WADFOW' else 'INGCO'}{info['fecha']:%d%m%Y}"
            tablas.append(t)
    if not tablas:
        return pd.DataFrame(columns=COLUMNAS + ["fecha", "clase", "marca", "planilla"])
    return pd.concat(tablas, ignore_index=True)


def aplicar(ult: pd.DataFrame, pedidos: pd.DataFrame, fecha_foto=None,
            vigencia_meses: int | None = None) -> pd.DataFrame:
    """Agrega a `ult` (una fila por SKU) las columnas:
       pedido_semanal  unidades ya pedidas que el ERP no muestra en camino
       pedido_ref      de qué planillas salen (ej. «REPINGCO10122026: 6 u.»)
    """
    ult = ult.copy()
    ult["pedido_semanal"] = 0.0
    ult["pedido_ref"] = ""
    if pedidos is None or pedidos.empty:
        return ult
    foto = pd.Timestamp(fecha_foto).normalize() if fecha_foto is not None else pd.Timestamp.today().normalize()
    vigencia = config.LEAD_TIME_MESES if vigencia_meses is None else vigencia_meses
    desde = foto - pd.DateOffset(months=vigencia)

    en_camino = dict(zip(ult["cod_articulo"].astype(str).str.upper(), ult["compras_encurso"].fillna(0)))
    p = pedidos.copy()
    p["cod_articulo"] = p["cod_articulo"].astype(str).str.upper()
    p["erp"] = p["cod_articulo"].map(en_camino).fillna(0)
    posterior = p["fecha"] > foto
    reciente_sin_erp = (p["fecha"] >= desde) & (p["fecha"] <= foto) & (p["erp"] <= 0)
    p = p[posterior | reciente_sin_erp].sort_values("fecha")
    if p.empty:
        return ult
    p["ref"] = p["planilla"] + ": " + p["cantidad"].map(lambda q: f"{q:g}") + " u."
    agg = p.groupby("cod_articulo").agg(pedido_semanal=("cantidad", "sum"),
                                        pedido_ref=("ref", lambda s: " · ".join(s)))
    clave = ult["cod_articulo"].astype(str).str.upper()
    ult["pedido_semanal"] = clave.map(agg["pedido_semanal"]).fillna(0).astype(float)
    ult["pedido_ref"] = clave.map(agg["pedido_ref"]).fillna("")
    n = int((ult["pedido_semanal"] > 0).sum())
    print(f"  ✔ Pedidos semanales: {n} códigos con pedidos recientes "
          f"({ult['pedido_semanal'].sum():,.0f} u.) se descuentan de la compra")
    return ult


def resumen(ult: pd.DataFrame) -> dict:
    if "pedido_semanal" not in ult:
        return {"codigos": 0, "unidades": 0.0}
    c = ult["pedido_semanal"].fillna(0)
    return {"codigos": int((c > 0).sum()), "unidades": float(np.round(c.sum(), 1))}
