"""
contenedores.py — Contenedores de herramientas que vienen en camino (loading lists).

Cada compra de herramientas al proveedor llega en un contenedor y viene con su
«loading list». El NOMBRE del archivo (y el título de la planilla) dice qué
contenedor es, de qué fecha y de qué marca:

    Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx
        -> contenedor IN141N, 29/11/2026, INGCO

Columnas que se usan: A «Item No.» (código de la herramienta) y F «Qty»
(cantidad). Se saltean las filas sin código o sin cantidad: «ORDER NUMBER…»,
«SP / Spare parts» y «TOTAL».

Para qué sirven en la orden de REPUESTOS: cada repuesto lleva el código de su
máquina antes de «-SP-» (GHPW2003-SP-34 es un repuesto de la GHPW2003). Si
llegan 100 GHPW2003, habrá más máquinas en la calle y, más adelante, más
demanda de sus repuestos. Es un dato EXTRA: lo principal sigue siendo lo que
vendió cada repuesto. Por eso el ajuste:

  - solo mira contenedores recientes o futuros (fecha >= foto - VENTANA meses;
    lo más viejo ya está reflejado en las ventas);
  - crece con las unidades pero se satura (U / (U + K)) y nunca pasa del TOPE;
  - se multiplica por la regularidad de venta del repuesto (meses con venta en
    el último año): un repuesto que no vende no recibe nada;
  - sube el objetivo de cobertura en ese porcentaje y queda escrito de qué
    contenedor sale (columna contenedor_ref).
"""
import re
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd

from . import config

MESES = {"JAN": 1, "ENE": 1, "FEB": 2, "MAR": 3, "APR": 4, "ABR": 4, "MAY": 5, "JUN": 6,
         "JUL": 7, "AUG": 8, "AGO": 8, "SEP": 9, "SET": 9, "OCT": 10, "NOV": 11,
         "DEC": 12, "DIC": 12}
MARCAS = {"INGCO": "INGCO", "WADFOW": "WADFOW", "WAD": "WADFOW"}
PATRON = re.compile(
    r"loading\s*list\s*(?:of\s+)?(?P<cont>[A-Z0-9][A-Z0-9-]{1,19})\s+container"
    r"(?:\s+on)?\s+(?P<mes>[A-Z]{3,9})\.?\s*(?P<dia>\d{1,2})\s*(?:ST|ND|RD|TH)?\s*[,.]?\s*(?P<anio>\d{4})"
    r"(?P<resto>.*)$", re.IGNORECASE)
COLUMNAS = ["cod_herramienta", "nombre", "unidad", "cantidad"]
SALTEAR = {"SP", "TOTAL", "NAN", "NONE", ""}


class LoadingListInvalida(ValueError):
    pass


def _limpio(s) -> str:
    """Normaliza el texto (la coma china «，» y otros caracteres anchos)."""
    s = unicodedata.normalize("NFKC", str(s))
    return re.sub(r"\s+", " ", s).strip()


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def familia_de(cod: str) -> str:
    """ING-MGT1601-SP-CT -> MGT1601 ; GHPW2003 -> GHPW2003."""
    c = re.sub(r"^[A-Z]{1,4}[-_]", "", str(cod).strip().upper())
    return c.split("-SP-")[0]


def interpretar_nombre(texto: str) -> dict | None:
    """'Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO'
    -> {contenedor, fecha, marca, clave}; None si no sigue el formato."""
    t = Path(str(texto)).stem if str(texto).lower().endswith((".xlsx", ".xls", ".csv")) else str(texto)
    # los navegadores y WhatsApp suelen cambiar los espacios por «_» al bajar el archivo
    t = _limpio(t.replace("_", " "))
    m = PATRON.search(t)
    if not m:
        return None
    mes = MESES.get(m["mes"][:3].upper())
    if not mes:
        return None
    try:
        fecha = pd.Timestamp(year=int(m["anio"]), month=mes, day=int(m["dia"]))
    except ValueError:
        return None
    marca = next((MARCAS[p] for p in re.findall(r"[A-Z]+", m["resto"].upper()) if p in MARCAS), None)
    cont = m["cont"].upper()
    return {"contenedor": cont, "fecha": fecha, "marca": marca, "clave": cont}


def _abrir(path: Path, nrows: int | None = None) -> pd.DataFrame:
    path = Path(path)
    if path.suffix.lower() == ".csv":
        return pd.read_csv(path, header=None, sep=None, engine="python", dtype=object, nrows=nrows)
    motor = "xlrd" if path.suffix.lower() == ".xls" else "openpyxl"
    xl = pd.ExcelFile(path, engine=motor)
    hoja = next((h for h in xl.sheet_names if "loading" in _norm(h)), xl.sheet_names[0])
    return pd.read_excel(xl, sheet_name=hoja, header=None, dtype=object, nrows=nrows)


def _encabezado(raw: pd.DataFrame) -> int | None:
    for i in range(min(12, len(raw))):
        fila = [_norm(v) for v in raw.iloc[i].tolist()]
        if any(re.search(r"\bitem no\b|\bitem\b|\bcodigo\b|\bmodel\b", c) for c in fila) and \
                any(re.fullmatch(r"qty|quantity|cantidad|pcs", c) for c in fila):
            return i
    return None


def titulo(raw: pd.DataFrame) -> dict | None:
    """Busca «Loading list of … container on …» en las primeras filas."""
    for i in range(min(6, len(raw))):
        for v in raw.iloc[i].tolist():
            if isinstance(v, str) and "loading" in v.lower():
                info = interpretar_nombre(v)
                if info:
                    return info
    return None


def es_loading_list(path: Path, nombre: str | None = None) -> bool:
    if nombre and interpretar_nombre(nombre):
        return True
    try:
        raw = _abrir(path, nrows=15)      # solo el encabezado: no lee planillas enormes enteras
    except Exception:
        return False
    if titulo(raw) is not None:
        return True
    enc = _encabezado(raw)
    return enc is not None and any("item no" in _norm(v) for v in raw.iloc[enc].tolist())


def leer(path: Path, nombre: str | None = None) -> tuple[pd.DataFrame, dict]:
    """Lee una loading list. Devuelve (filas, info): una fila por código de
    herramienta (repetidos se suman) e info del contenedor (del nombre del
    archivo o, si no, del título de la planilla)."""
    raw = _abrir(path)
    enc = _encabezado(raw)
    if enc is None:
        raise LoadingListInvalida("No encontré las columnas «Item No.» y «Qty» de la loading list.")
    cols = [_norm(v) for v in raw.iloc[enc].tolist()]

    def col(*patrones, defecto=None):
        for p in patrones:
            for j, c in enumerate(cols):
                if re.search(p, c):
                    return j
        return defecto

    j_cod = col(r"\bitem no\b", r"^item$", r"codigo", r"^model", defecto=0)
    j_qty = col(r"^qty$", r"quantity", r"cantidad", defecto=5)
    j_nom = col(r"product name", r"^name$", r"descripcion", r"producto")
    j_uni = col(r"^unit$", r"unidad")
    df = raw.iloc[enc + 1:]
    out = pd.DataFrame({
        "cod_herramienta": df.iloc[:, j_cod].map(lambda v: _limpio(v).upper() if pd.notna(v) else ""),
        "nombre": df.iloc[:, j_nom].map(lambda v: _limpio(v) if pd.notna(v) else "") if j_nom is not None else "",
        "unidad": df.iloc[:, j_uni].map(lambda v: _limpio(v).upper() if pd.notna(v) else "") if j_uni is not None else "",
        "cantidad": pd.to_numeric(df.iloc[:, j_qty], errors="coerce"),
    })
    cod = out["cod_herramienta"]
    out = out[~cod.isin(SALTEAR) & ~cod.str.startswith(("ORDER", "TOTAL", "SPARE"))
              & ~cod.str.contains(r"\s", regex=True)]
    out = out.dropna(subset=["cantidad"])
    out = out[out["cantidad"] > 0]
    if out.empty:
        raise LoadingListInvalida("La loading list no tiene filas con código y cantidad mayor a 0.")
    out = (out.groupby("cod_herramienta", as_index=False, sort=False)
           .agg(nombre=("nombre", "first"), unidad=("unidad", "first"), cantidad=("cantidad", "sum")))
    info = interpretar_nombre(nombre) if nombre else None
    info = info or titulo(raw)
    if info is None:
        raise LoadingListInvalida(
            "No pude leer el contenedor y la fecha. El nombre del archivo tiene que ser como "
            "«Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO».")
    if info.get("marca") is None:
        t = titulo(raw)
        info["marca"] = (t or {}).get("marca")
    out["familia"] = out["cod_herramienta"].map(familia_de)
    return out, info


# ------------------------------------------------------------ uso en la orden
def cargar(carpeta: Path | None = None) -> pd.DataFrame:
    """Compras de herramientas de la corrida: el CSV que arma la app web
    (compras.csv, una fila por herramienta y archivo) y/o las loading lists
    sueltas en la carpeta (uso por línea de comandos)."""
    carpeta = Path(carpeta or config.RUTA_CONTENEDORES)
    tablas = []
    if carpeta.exists():
        for f in sorted(carpeta.glob("*")):
            try:
                if f.name == "compras.csv":
                    t = pd.read_csv(f, dtype={"cod_herramienta": str, "contenedor": str})
                    t["fecha"] = pd.to_datetime(t["fecha"], errors="coerce")
                    tablas.append(t)
                elif f.suffix.lower() in (".xls", ".xlsx"):
                    t, info = leer(f, f.name)
                    t["fecha"], t["contenedor"], t["marca"] = info["fecha"], info["contenedor"], info["marca"]
                    tablas.append(t)
            except Exception as e:      # un archivo roto no frena la corrida
                print(f"  - {f.name}: ignorado ({e})")
    if not tablas:
        return pd.DataFrame(columns=["cod_herramienta", "familia", "cantidad", "fecha", "contenedor", "marca"])
    t = pd.concat(tablas, ignore_index=True)
    t["familia"] = t["cod_herramienta"].map(familia_de)
    t["contenedor"] = t["contenedor"].fillna("").astype(str)
    return t.dropna(subset=["fecha"])


def _texto_fecha(f) -> str:
    return pd.Timestamp(f).strftime("%d/%m/%Y")


def aplicar(ult: pd.DataFrame, compras: pd.DataFrame, fecha_foto=None) -> pd.DataFrame:
    """Agrega a `ult` (una fila por SKU) y ajusta el objetivo:
       herr_contenedor     unidades de SU herramienta en contenedores recientes/futuros
       contenedor_ref      de qué contenedores salen (ej. «IN141N 29/11/2026: 100 u.»)
       factor_contenedor   multiplicador aplicado al objetivo (1 = sin cambio)
       extra_contenedor    unidades que el ajuste sumó al objetivo
    """
    ult = ult.copy()
    ult["herr_contenedor"] = 0.0
    ult["contenedor_ref"] = ""
    ult["factor_contenedor"] = 1.0
    ult["extra_contenedor"] = 0.0
    if compras is None or compras.empty:
        return ult
    foto = pd.Timestamp(fecha_foto).normalize() if fecha_foto is not None else pd.Timestamp.today().normalize()
    desde = foto - pd.DateOffset(months=config.CONTENEDORES_VENTANA_MESES)
    c = compras[pd.to_datetime(compras["fecha"]) >= desde].copy()
    if c.empty:
        return ult
    c["fecha"] = pd.to_datetime(c["fecha"])
    c = c.sort_values("fecha")
    por_cont = (c.groupby(["familia", "contenedor", "fecha"], as_index=False)["cantidad"].sum()
                .sort_values("fecha"))
    por_cont["ref"] = (por_cont["contenedor"].where(por_cont["contenedor"] != "", "Compra") + " "
                       + por_cont["fecha"].map(_texto_fecha) + ": "
                       + por_cont["cantidad"].map(lambda q: f"{q:g}") + " u.")
    agg = por_cont.groupby("familia").agg(u=("cantidad", "sum"), ref=("ref", lambda s: " · ".join(s)))

    fam = ult["cod_articulo"].map(familia_de)
    u = fam.map(agg["u"]).fillna(0).astype(float)
    intensidad = u / (u + config.CONTENEDORES_K)
    regularidad = ult.get("tasa_actividad_12m", pd.Series(0.0, index=ult.index)).fillna(0).clip(0, 1)
    factor = 1 + config.CONTENEDORES_TOPE * intensidad * regularidad
    base = ult["objetivo"].astype(float)
    ult["objetivo"] = base * factor
    ult["herr_contenedor"] = u
    ult["contenedor_ref"] = fam.map(agg["ref"]).fillna("")
    ult["factor_contenedor"] = factor.round(3)
    ult["extra_contenedor"] = (ult["objetivo"] - base).round(2)
    n = int((ult["extra_contenedor"] > 0).sum())
    print(f"  ✔ Contenedores: {int((u > 0).sum())} repuestos tienen su herramienta en camino; "
          f"{n} suben su objetivo (+{ult['extra_contenedor'].sum():,.0f} u.)")
    return ult


def resumen(ult: pd.DataFrame) -> dict:
    if "herr_contenedor" not in ult:
        return {"repuestos": 0, "ajustados": 0, "unidades_extra": 0.0}
    return {"repuestos": int((ult["herr_contenedor"] > 0).sum()),
            "ajustados": int((ult["extra_contenedor"] > 0).sum()),
            "unidades_extra": float(np.round(ult["extra_contenedor"].sum(), 1))}
