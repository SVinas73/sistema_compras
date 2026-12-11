"""
Detección y lectura de los archivos que sube el usuario.

Reconoce solo, por el CONTENIDO (no por el nombre), qué es cada archivo:
  ventas               planilla del ERP con columnas AMyyyymm de repuestos (-SP-)
  maestro              maestro de artículos (código + nombre de herramientas)
  historico            reporte EDINTOR (hojas VENTAREP / CONSGAR / CONSPRE)
  taller               planilla "Solicitud de repuestos"
  compras_herramientas compras de herramientas: loading lists de contenedores
                       («Loading list of IN141N container on NOV. 29 2026 for
                       Uruguay INGCO»), formato transaccional o AMyyyymm
  pedidos              planilla semanal de pedido al proveedor: se reconoce por el
                       NOMBRE (REPINGCO10122026, NUEINGCO…, REPWAD…, NUEWAD…)
"""
import re
import sys
import unicodedata
from pathlib import Path

import pandas as pd

from .settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))
from src import contenedores as cont, pedidos as ped  # noqa: E402

ETIQUETAS = {
    "ventas": "Ventas y stock de repuestos",
    "maestro": "Maestro de artículos",
    "historico": "Histórico EDINTOR",
    "taller": "Solicitudes de taller",
    "compras_herramientas": "Compras de herramientas",
    "pedidos": "Pedidos semanales",
}
# Tipos de los que puede haber varios activos a la vez (períodos distintos).
MULTIPLES = {"ventas", "compras_herramientas", "pedidos"}


class ArchivoInvalido(ValueError):
    pass


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def familia_de(cod: str) -> str:
    """ING_AC202411 -> AC202411 ; AC202411-SP-12 -> AC202411."""
    return cont.familia_de(cod)


def _engine(path: Path):
    return "xlrd" if path.suffix.lower() == ".xls" else "openpyxl"


def _hojas(path: Path) -> list[str]:
    if path.suffix.lower() == ".csv":
        return ["csv"]
    return pd.ExcelFile(path, engine=_engine(path)).sheet_names


def _leer(path: Path, hoja=0, **kw) -> pd.DataFrame:
    if path.suffix.lower() == ".csv":
        for sep in (",", ";", "\t"):
            df = pd.read_csv(path, sep=sep, **kw)
            if df.shape[1] > 1:
                return df
        return df
    return pd.read_excel(path, sheet_name=hoja, engine=_engine(path), **kw)


def _con_encabezado(df_raw: pd.DataFrame, claves: set[str]) -> pd.DataFrame | None:
    """Busca la fila de encabezado (las exportaciones del ERP traen filas de
    título arriba) y devuelve la tabla con esos nombres de columna."""
    for i in range(min(15, len(df_raw))):
        fila = [_norm(v) for v in df_raw.iloc[i].tolist()]
        if sum(any(k in c for k in claves) for c in fila if c) >= 2:
            out = df_raw.iloc[i + 1:].copy()
            out.columns = [str(v).strip() for v in df_raw.iloc[i].tolist()]
            return out.dropna(how="all")
    return None


def _cols_am(df) -> list[str]:
    return [c for c in df.columns if re.fullmatch(r"AM2\d{5}", str(c))]


def _buscar_col(df, *patrones) -> str | None:
    for p in patrones:
        for c in df.columns:
            if re.search(p, _norm(c)):
                return c
    return None


# ---------------------------------------------------------------- detección
MSJ_NOMBRE_PEDIDO = ("Las planillas de pedidos se reconocen por el nombre: REP o NUE + INGCO o WAD "
                     "+ la fecha DDMMAAAA (por ejemplo REPINGCO10122026 o NUEWAD10122026). "
                     "Renombrá el archivo y volvé a subirlo.")


def _parece_pedido(path: Path) -> bool:
    """¿Tiene el formato de planilla de pedido (código + Qty)? Para avisar del nombre."""
    try:
        ped.leer(path)
        return True
    except Exception:
        return False


def analizar(path: Path, tipo_forzado: str | None = None, nombre: str | None = None) -> tuple[str, dict]:
    """Devuelve (tipo, resumen). Lanza ArchivoInvalido con un mensaje claro.
    `nombre` es el nombre original del archivo: las planillas semanales de
    pedidos se reconocen por él (REPINGCO10122026...)."""
    info = ped.interpretar_nombre(nombre or path.name)
    if tipo_forzado == "pedidos" or (info and tipo_forzado is None):
        if not info:
            raise ArchivoInvalido(MSJ_NOMBRE_PEDIDO)
        return "pedidos", _resumen_pedidos(path, info)
    # Loading list de un contenedor de herramientas (por el nombre o el título)
    if tipo_forzado in (None, "compras_herramientas") and cont.es_loading_list(path, nombre):
        return "compras_herramientas", _resumen_loading(path, nombre)
    try:
        hojas = _hojas(path)
    except Exception as e:
        raise ArchivoInvalido(f"No se pudo abrir el archivo ({e.__class__.__name__}). "
                              "Formatos aceptados: .xls, .xlsx, .csv") from e

    hojas_up = {h.strip().upper() for h in hojas}
    candidatos = []
    if {"VENTAREP", "CONSGAR", "CONSPRE"} & hojas_up:
        candidatos.append("historico")
    if any(_norm(h) == "solicitud de repuestos" for h in hojas):
        candidatos.append("taller")

    tabla = None
    if not candidatos:
        raw = _leer(path, header=None, nrows=400 if path.suffix.lower() != ".csv" else None)
        tabla = _con_encabezado(raw, {"cod articulo", "codigo", "cod", "articulo", "cantidad",
                                      "fecha", "nom articulo", "descripcion", "sku"})
        if tabla is None:
            if _parece_pedido(path):
                raise ArchivoInvalido(MSJ_NOMBRE_PEDIDO)
            raise ArchivoInvalido("No encontré una fila de encabezados (código, cantidad, fecha...).")
        am = _cols_am(tabla)
        cod = _buscar_col(tabla, r"^cod articulo$", r"^codigo", r"^cod\b", r"sku", r"articulo")
        if am and cod:
            codigos = tabla[cod].dropna().astype(str)
            es_rep = codigos.str.contains("-SP-").mean() if len(codigos) else 0
            candidatos.append("ventas" if es_rep > 0.5 else "compras_herramientas")
        elif cod and _buscar_col(tabla, r"cantidad", r"unidades", r"^cant"):
            candidatos.append("compras_herramientas")
        elif cod and _buscar_col(tabla, r"nom articulo", r"descripcion", r"nombre"):
            candidatos.append("maestro")

    tipo = tipo_forzado or (candidatos[0] if candidatos else None)
    if tipo is None:
        if _parece_pedido(path):
            raise ArchivoInvalido(MSJ_NOMBRE_PEDIDO)
        raise ArchivoInvalido("No reconozco este archivo. Esperaba la planilla de ventas del ERP, "
                              "el maestro de artículos, el histórico EDINTOR, la planilla de taller "
                              "o un archivo de compras de herramientas.")
    resumen = {"ventas": _resumen_ventas, "maestro": _resumen_maestro,
               "historico": _resumen_historico, "taller": _resumen_taller,
               "compras_herramientas": lambda p: _resumen_compras(p, nombre)}[tipo](path)
    resumen["etiqueta"] = ETIQUETAS[tipo]
    return tipo, resumen


# --------------------------------------------------------------- resúmenes
def _periodos(cols):
    ps = sorted(c[2:6] + "-" + c[6:8] for c in cols)
    return (ps[0], ps[-1], len(ps)) if ps else (None, None, 0)


def _resumen_ventas(path: Path) -> dict:
    df = _leer(path, skiprows=4)
    if "cod_articulo" not in df.columns:
        raw = _leer(path, header=None)
        df = _con_encabezado(raw, {"cod articulo", "nom articulo", "stock"})
    am = _cols_am(df)
    if not am:
        raise ArchivoInvalido("La planilla de ventas no tiene columnas de meses (AMyyyymm).")
    desde, hasta, n = _periodos(am)
    ventas = df[am].apply(pd.to_numeric, errors="coerce").fillna(0)
    activos = int((ventas.sum(axis=1) > 0).sum())
    avisos = []
    for c in ("stock", "compras_encurso", "pedidos_pendientes", "Fob", "cant_master"):
        if c not in df.columns:
            avisos.append(f"Falta la columna '{c}': se tomará como 0.")
    return {"filas": int(len(df)), "skus": int(df["cod_articulo"].nunique()),
            "skus_con_ventas": activos, "desde": desde, "hasta": hasta, "meses": n,
            "unidades_vendidas": float(ventas.sum().sum()),
            "stock_total": float(pd.to_numeric(df.get("stock", 0), errors="coerce").fillna(0).sum()),
            "avisos": avisos}


def _resumen_maestro(path: Path) -> dict:
    df = leer_maestro(path)
    return {"filas": int(len(df)), "herramientas": int(df["familia"].nunique()), "avisos": []}


def _resumen_historico(path: Path) -> dict:
    xl = pd.ExcelFile(path, engine=_engine(path))
    hojas, fechas = {}, []
    for h, col in (("VENTAREP", "Fecha"), ("CONSGAR", "Fecha"), ("CONSPRE", "Fecha")):
        if h in xl.sheet_names:
            d = pd.read_excel(xl, sheet_name=h, usecols=lambda c: str(c).strip() == col)
            hojas[h] = int(len(d))
            if col in d:
                fechas.append(pd.to_datetime(d[col], errors="coerce"))
    f = pd.concat(fechas).dropna() if fechas else pd.Series(dtype="datetime64[ns]")
    return {"hojas": hojas, "filas": int(sum(hojas.values())),
            "desde": f.min().strftime("%Y-%m") if len(f) else None,
            "hasta": f.max().strftime("%Y-%m") if len(f) else None, "avisos": []}


def _resumen_taller(path: Path) -> dict:
    hoja = next(h for h in _hojas(path) if _norm(h) == "solicitud de repuestos")
    d = _leer(path, hoja=hoja)
    fcol = _buscar_col(d, r"^fecha")
    f = pd.to_datetime(d[fcol], errors="coerce").dropna() if fcol else pd.Series(dtype="datetime64[ns]")
    return {"filas": int(len(d)), "desde": f.min().strftime("%Y-%m") if len(f) else None,
            "hasta": f.max().strftime("%Y-%m") if len(f) else None, "avisos": []}


def _resumen_loading(path: Path, nombre: str | None) -> dict:
    try:
        t, info = cont.leer(path, nombre)
    except cont.LoadingListInvalida as e:
        raise ArchivoInvalido(str(e)) from e
    avisos = []
    if not nombre or not cont.interpretar_nombre(nombre):
        avisos.append("El nombre del archivo no dice el contenedor: se tomó del título de la planilla.")
    if info.get("marca") is None:
        avisos.append("No pude leer la marca (INGCO o WADFOW) del nombre ni del título.")
    return {"etiqueta": ETIQUETAS["compras_herramientas"], "formato": "loading_list",
            "contenedor": info["contenedor"], "fecha": info["fecha"].strftime("%Y-%m-%d"),
            "marca": info["marca"], "clave": info["clave"],
            "filas": int(len(t)), "herramientas": int(t["cod_herramienta"].nunique()),
            "unidades": float(t["cantidad"].sum()),
            "desde": info["fecha"].strftime("%Y-%m"), "hasta": info["fecha"].strftime("%Y-%m"),
            "avisos": avisos}


def _resumen_compras(path: Path, nombre: str | None = None) -> dict:
    if cont.es_loading_list(path, nombre):
        return _resumen_loading(path, nombre)
    filas = leer_compras(path)
    meses = sorted(filas["mes"].unique())
    return {"filas": int(len(filas)), "herramientas": int(filas["cod_herramienta"].nunique()),
            "unidades": float(filas["cantidad"].sum()),
            "desde": meses[0] if meses else None, "hasta": meses[-1] if meses else None,
            "avisos": [] if len(filas) else ["No se encontraron filas con cantidad > 0."]}


def _resumen_pedidos(path: Path, info: dict) -> dict:
    try:
        t = ped.leer(path)
    except ped.PlanillaPedidoInvalida as e:
        raise ArchivoInvalido(str(e)) from e
    return {"etiqueta": ETIQUETAS["pedidos"], "filas": int(len(t)), "codigos": int(t["cod_articulo"].nunique()),
            "unidades": float(t["cantidad"].sum()), "fecha": info["fecha"].strftime("%Y-%m-%d"),
            "clase": info["clase"], "clase_nombre": info["clase_nombre"], "marca": info["marca"],
            "clave": info["clave"], "con_observaciones": int((t["observaciones"] != "").sum()), "avisos": []}


def leer_pedido(path: Path) -> pd.DataFrame:
    return ped.leer(path)


# ----------------------------------------------------------------- lectores
def leer_maestro(path: Path) -> pd.DataFrame:
    hojas = _hojas(path)
    hoja = "Grilla" if "Grilla" in hojas else 0
    df = _leer(path, hoja=hoja)
    if "cod_articulo" not in df.columns:
        df = _con_encabezado(_leer(path, hoja=hoja, header=None),
                             {"cod articulo", "codigo", "nom articulo", "descripcion"})
    cod = _buscar_col(df, r"^cod articulo$", r"^codigo", r"^cod")
    nom = _buscar_col(df, r"^nom articulo$", r"descripcion", r"nombre")
    if not cod or not nom:
        raise ArchivoInvalido("El maestro necesita columnas de código y nombre.")
    out = pd.DataFrame({"cod_articulo": df[cod].astype(str).str.strip(),
                        "nombre": df[nom].astype(str).str.strip()})
    out["familia"] = out["cod_articulo"].map(familia_de)
    return out.drop_duplicates("familia")


def leer_compras(path: Path, nombre: str | None = None) -> pd.DataFrame:
    """Normaliza un archivo de compras de herramientas a filas
    (cod_herramienta, familia, nombre, mes, cantidad). Acepta loading lists de
    contenedores (Item No. + Qty; el mes es el del contenedor), formato
    transaccional (fecha, código, cantidad) o ancho (columnas AMyyyymm)."""
    if cont.es_loading_list(path, nombre):
        t, info = cont.leer(path, nombre)
        return pd.DataFrame({"cod_herramienta": t["cod_herramienta"], "familia": t["familia"],
                             "nombre": t["nombre"], "mes": info["fecha"].strftime("%Y-%m"),
                             "cantidad": t["cantidad"].astype(float)})
    raw = _leer(path, header=None)
    df = _con_encabezado(raw, {"cod articulo", "codigo", "cod", "articulo", "cantidad",
                               "fecha", "descripcion", "sku", "herramienta"})
    if df is None:
        raise ArchivoInvalido("No encontré encabezados en el archivo de compras.")
    cod = _buscar_col(df, r"^cod articulo$", r"codigo", r"^cod\b", r"sku", r"herramienta", r"articulo")
    nom = _buscar_col(df, r"^nom articulo$", r"descripcion", r"nombre", r"detalle")
    if not cod:
        raise ArchivoInvalido("Falta la columna de código de la herramienta.")
    am = _cols_am(df)
    if am:
        largo = df.melt(id_vars=[c for c in (cod, nom) if c], value_vars=am,
                        var_name="per", value_name="cantidad")
        largo["mes"] = largo["per"].str[2:6] + "-" + largo["per"].str[6:8]
    else:
        cant = _buscar_col(df, r"^cantidad", r"unidades", r"^cant")
        fecha = _buscar_col(df, r"^fecha", r"^mes", r"periodo")
        if not cant or not fecha:
            raise ArchivoInvalido("Las compras necesitan columnas de fecha y cantidad "
                                  "(o columnas de meses AMyyyymm).")
        largo = df.rename(columns={cant: "cantidad"})
        f = pd.to_datetime(largo[fecha], errors="coerce", dayfirst=True)
        largo["mes"] = f.dt.strftime("%Y-%m")
    largo["cantidad"] = pd.to_numeric(largo["cantidad"], errors="coerce")
    largo = largo.dropna(subset=["mes", "cantidad"])
    largo = largo[largo["cantidad"] > 0]
    out = pd.DataFrame({
        "cod_herramienta": largo[cod].astype(str).str.strip(),
        "nombre": largo[nom].astype(str).str.strip() if nom else "",
        "mes": largo["mes"], "cantidad": largo["cantidad"].astype(float)})
    out = out[out["cod_herramienta"].str.len() > 0]
    out["familia"] = out["cod_herramienta"].map(familia_de)
    return (out.groupby(["cod_herramienta", "familia", "mes"], as_index=False)
            .agg(nombre=("nombre", "first"), cantidad=("cantidad", "sum")))


def plantilla_compras(destino: Path) -> Path:
    """Excel vacío con el formato sugerido para cargar compras de herramientas."""
    with pd.ExcelWriter(destino, engine="openpyxl") as xw:
        pd.DataFrame(columns=["Fecha", "Código", "Descripción", "Cantidad"]).to_excel(
            xw, sheet_name="Compras", index=False)
        pd.DataFrame({"Instrucciones": [
            "Lo más simple: subí la loading list del contenedor tal cual llega "
            "(«Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx»).",
            "Si no, una fila por compra (o por herramienta y mes).",
            "Fecha: cualquier día del mes de la compra (dd/mm/aaaa).",
            "Código: el código de la herramienta, con o sin prefijo de marca (ING_AC202411 o AC202411).",
            "Cantidad: unidades compradas.",
            "También se acepta la exportación del ERP con columnas de meses AMyyyymm.",
        ]}).to_excel(xw, sheet_name="Instrucciones", index=False)
    return destino


def sin_procesar(corrida, activos) -> tuple[list, set]:
    """(archivos activos que la corrida no usó, ids que usó y ya no están activos).

    Se compara por id y además por fecha: SQLite reutiliza el id de un archivo
    borrado, así que uno subido después de que arrancó la corrida cuenta como
    nuevo aunque tenga el mismo número."""
    if corrida is None:
        return list(activos), set()
    usados = {a["id"] for a in (corrida.archivos or [])}
    desde = corrida.inicio or corrida.creada

    def _naive(d):
        return d.replace(tzinfo=None) if d is not None and d.tzinfo else d

    corte = _naive(desde)
    nuevos = [a for a in activos if a.id not in usados or (corte is not None and a.subido is not None and _naive(a.subido) > corte)]
    quitados = usados - {a.id for a in activos}
    return nuevos, quitados
