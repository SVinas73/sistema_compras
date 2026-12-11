"""
Herramientas del asistente: consultas de SOLO LECTURA sobre los datos reales
de la corrida vigente. Es la única fuente de información del asistente: lo
que no devuelven estas funciones, el asistente no lo sabe.
"""
import sys

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from . import resultados as R
from .indice import indice_de
from .models import Archivo, Corrida
from .routers.orden import filas_orden
from .settings import RAIZ_REPO

sys.path.insert(0, str(RAIZ_REPO))
from src import config as cfg  # noqa: E402

URG = ["critico", "alto", "medio", "bajo"]

DEFINICIONES = [
    {
        "name": "buscar_articulos",
        "description": (
            "Busca repuestos o familias (máquinas) en el catálogo real por texto libre: código, nombre de la "
            "pieza o de la máquina. Las piezas están en inglés en el ERP (p. ej. 'Carbon Brush', 'Fuel Tank Cap'); "
            "las máquinas en español ('AMOLADORA', 'GENERADOR 5KW'). Conviene incluir ambos idiomas en la consulta. "
            "Devuelve solo artículos que existen, con su recomendación de compra."),
        "input_schema": {"type": "object", "properties": {
            "consulta": {"type": "string", "description": "Texto a buscar"},
            "tipo": {"type": "string", "enum": ["repuesto", "familia"], "description": "Filtrar por tipo"},
            "limite": {"type": "integer", "minimum": 1, "maximum": 25}},
            "required": ["consulta"], "additionalProperties": False},
    },
    {
        "name": "detalle_articulo",
        "description": (
            "Ficha completa de UN repuesto por su código exacto: stock, en camino, pendiente, demanda prevista, "
            "escenarios P80/P90/P95, cantidad sugerida y el cálculo paso a paso, ventas de los últimos 12 meses "
            "y el desempeño histórico del modelo con ese código."),
        "input_schema": {"type": "object", "properties": {"codigo": {"type": "string"}},
                         "required": ["codigo"], "additionalProperties": False},
    },
    {
        "name": "resumen_orden",
        "description": (
            "Resumen de la orden de compra vigente (con los ajustes de los compradores): totales en USD y "
            "unidades por urgencia y clase, y las líneas principales. Filtros opcionales."),
        "input_schema": {"type": "object", "properties": {
            "urgencia": {"type": "string", "enum": URG},
            "clase": {"type": "string", "enum": ["A", "B", "C"]},
            "familia": {"type": "string", "description": "Código de familia (modelo de máquina)"},
            "limite": {"type": "integer", "minimum": 1, "maximum": 40}},
            "additionalProperties": False},
    },
    {
        "name": "ranking_repuestos",
        "description": (
            "Ranking de repuestos del catálogo por un criterio: ventas_3m (más vendidos), inversion (compra "
            "sugerida en USD), alcance (meses que cubre el stock; ascendente = los más urgentes), "
            "tendencia (crecimiento), prob (probabilidad de venta)."),
        "input_schema": {"type": "object", "properties": {
            "criterio": {"type": "string", "enum": ["ventas_3m", "inversion", "alcance", "tendencia", "prob"]},
            "ascendente": {"type": "boolean"},
            "familia": {"type": "string"},
            "solo_a_comprar": {"type": "boolean"},
            "limite": {"type": "integer", "minimum": 1, "maximum": 40}},
            "required": ["criterio"], "additionalProperties": False},
    },
    {
        "name": "resumen_familia",
        "description": (
            "Datos de una familia (modelo de máquina, prefijo del código antes de -SP-): nombre de la máquina, "
            "sus repuestos, ventas mensuales de repuestos de los últimos 12 meses y compras de esa herramienta "
            "(si se cargaron archivos de compras de herramientas)."),
        "input_schema": {"type": "object", "properties": {"familia": {"type": "string"}},
                         "required": ["familia"], "additionalProperties": False},
    },
    {
        "name": "estado_sistema",
        "description": (
            "Hasta qué mes llegan los datos, qué archivos están cargados, la política de compra vigente "
            "(demora del proveedor, horizonte, niveles de servicio) y la precisión medida del modelo."),
        "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
]
for d in DEFINICIONES:
    d["eager_input_streaming"] = True


class EntradaInvalida(ValueError):
    pass


def validar(nombre: str, args) -> dict:
    """La entrada llega del modelo (y con streaming puede venir incompleta):
    se valida contra el esquema antes de ejecutar nada."""
    esquema = next((d["input_schema"] for d in DEFINICIONES if d["name"] == nombre), None)
    if esquema is None:
        raise EntradaInvalida(f"Herramienta desconocida: {nombre}")
    if not isinstance(args, dict):
        raise EntradaInvalida("La entrada debe ser un objeto")
    props = esquema["properties"]
    for k in esquema.get("required", []):
        if k not in args:
            raise EntradaInvalida(f"Falta el campo '{k}'")
    for k, v in args.items():
        if k not in props:
            raise EntradaInvalida(f"Campo no permitido: '{k}'")
        t = props[k].get("type")
        ok = {"string": isinstance(v, str), "integer": isinstance(v, int) and not isinstance(v, bool),
              "boolean": isinstance(v, bool)}.get(t, True)
        if not ok:
            raise EntradaInvalida(f"'{k}' debe ser {t}")
        if "enum" in props[k] and v not in props[k]["enum"]:
            raise EntradaInvalida(f"'{k}' debe ser uno de {props[k]['enum']}")
    return args


def _n(v, nd=1):
    v = R.limpiar(v)
    return None if v is None else round(v, nd)


def _linea(r) -> dict:
    return {"codigo": r["cod_articulo"], "nombre": r["nom_articulo"], "maquina": R.limpiar(r.get("maquina")),
            "familia": r["familia"], "urgencia": R.codigo_urgencia(r["urgencia"]), "clase": r["clase_abc"],
            "comprar": int(r.get("cantidad", r["comprar"])), "inversion_usd": _n(r.get("inversion_final", r["inversion_usd"]), 2),
            "stock": _n(r["stock_fisico"]), "ventas_ult_3m": _n(r["ventas_ult_3m"]),
            "alcance_meses": _n(r["alcance_meses"])}


def ejecutar(db: Session, corrida: Corrida, nombre: str, args: dict) -> dict:
    p = R.panel(corrida.id)
    if nombre == "buscar_articulos":
        idx = indice_de(corrida.id)
        k, tipo = args.get("limite", 10), args.get("tipo")
        if not idx:
            res = pd.DataFrame()
        elif tipo:
            res = idx.buscar(args["consulta"], k=k, coleccion=tipo)
        else:
            # Repuestos primero; las máquinas van aparte para que no desplacen a las piezas.
            res = pd.concat([idx.buscar(args["consulta"], k=k, coleccion="repuesto"),
                             idx.buscar(args["consulta"], k=min(3, k), coleccion="familia")], ignore_index=True)
        pi = p.set_index("cod_articulo")
        out = []
        for _, r in res.iterrows():
            if r["coleccion"] == "repuesto" and r["ref"] in pi.index:
                out.append({"tipo": "repuesto"} | _linea(pi.loc[r["ref"]].to_dict() | {"cod_articulo": r["ref"]}))
            elif r["coleccion"] == "familia":
                f = p[p["familia"] == r["ref"]]
                out.append({"tipo": "familia", "familia": r["ref"],
                            "maquina": R.limpiar(f["maquina"].dropna().iloc[0]) if f["maquina"].notna().any() else None,
                            "repuestos": int(len(f)), "a_comprar": int((f["comprar"] > 0).sum())})
        return {"resultados": out, "nota": "Sin coincidencias" if not out else None}

    if nombre == "detalle_articulo":
        cod = args["codigo"].strip()
        f = p[p["cod_articulo"].str.upper() == cod.upper()]
        if f.empty:
            return {"error": f"No existe el código {cod} entre los repuestos con ventas. Usá buscar_articulos."}
        from .routers.articulos import _cascada, _explicacion
        x = f.iloc[0].to_dict()
        m = R.matriz_ventas(corrida.id)
        serie = m.loc[x["cod_articulo"]].iloc[-12:] if x["cod_articulo"] in m.index else pd.Series(dtype=float)
        ped = filas_orden(db, corrida.id, todos=True)
        aj = ped[ped["cod_articulo"] == x["cod_articulo"]].iloc[0]
        bt = R.tabla(corrida.id, "backtest_preds")
        track = bt[bt["cod_articulo"] == x["cod_articulo"]] if not bt.empty else bt
        return {
            "codigo": x["cod_articulo"], "nombre": x["nom_articulo"], "maquina": R.limpiar(x.get("maquina")),
            "familia": x["familia"], "tamano": R.limpiar(x.get("tamano")), "clase_abc": x["clase_abc"],
            "urgencia": x["urgencia"], "alerta": x.get("alerta") or None,
            "sugerido_por_modelo": int(x["comprar"]), "cantidad_en_orden": int(aj["cantidad"]),
            "estado_en_orden": "fuera del límite de artículos" if aj.get("fuera_limite") else aj["estado"],
            "nota_comprador": aj["nota"] or None,
            "caja": int(x["cant_master"] or 1), "fob_usd": _n(x["Fob"], 2),
            "stock_fisico": _n(x["stock_fisico"]), "en_camino": _n(x["en_camino"]),
            "pendiente_entregar": _n(x["pendiente_entregar"]), "posicion": _n(x["posicion"]),
            "demanda_esperada_horizonte": _n(x["pred_esperada"]), "escenario_p80": _n(x["p80"]),
            "escenario_p90": _n(x["p90"]), "escenario_p95": _n(x["p95"]), "stock_objetivo": _n(x["objetivo"]),
            "alcance_meses": _n(x["alcance_meses"]), "probabilidad_venta_3m_pct": _n(x["prob_demanda"], 0),
            "tendencia": _n(x["tendencia"], 2), "meses_sin_venta": _n(x["meses_desde_ultima_venta"], 0),
            "ventas_ultimos_12_meses": {d.strftime("%Y-%m"): float(v) for d, v in serie.items()},
            "calculo_paso_a_paso": [{"paso": s["label"], "valor": s["valor"]} for s in _cascada(x)],
            "razones": [e["texto"] for e in _explicacion(x, serie.tolist())],
            "historial_modelo": [{"corte": r.corte, "real": float(r.real), "previsto": round(float(r.pred), 1)}
                                 for r in track.itertuples()],
        }

    if nombre == "resumen_orden":
        o = filas_orden(db, corrida.id)
        o = o[(o["cantidad"] > 0) & (o["estado"] != "descartado")]
        if args.get("urgencia"):
            o = o[o["urg"] == args["urgencia"]]
        if args.get("clase"):
            o = o[o["clase_abc"] == args["clase"]]
        if args.get("familia"):
            o = o[o["familia"].str.upper() == args["familia"].upper()]
        por = o.groupby("urg").agg(lineas=("cantidad", "size"), unidades=("cantidad", "sum"),
                                   usd=("inversion_final", "sum"))
        top = o.sort_values(["inversion_final"], ascending=False).head(args.get("limite", 15))
        from .routers.orden import info_limite
        lim = info_limite(db, corrida.id)
        return {"lineas": int(len(o)), "unidades": int(o["cantidad"].sum()),
                "inversion_usd": round(float(o["inversion_final"].sum()), 2),
                "limite_de_articulos": ({"limite": lim["limite"], "criterio": lim["criterios"][lim["criterio"]],
                                         "sugeridas_por_el_modelo": lim["sugeridas"], "fuera_del_limite": lim["fuera"]}
                                        if lim["limite"] else None),
                "por_urgencia": {k: {"lineas": int(v.lineas), "unidades": int(v.unidades), "usd": round(float(v.usd), 2)}
                                 for k, v in por.iterrows()},
                "estados": o["estado"].value_counts().to_dict(),
                "principales_lineas": [_linea(r) for r in top.to_dict(orient="records")]}

    if nombre == "ranking_repuestos":
        o = filas_orden(db, corrida.id, todos=True)
        if args.get("familia"):
            o = o[o["familia"].str.upper() == args["familia"].upper()]
        if args.get("solo_a_comprar"):
            o = o[o["cantidad"] > 0]
        col = {"ventas_3m": "ventas_ult_3m", "inversion": "inversion_final", "alcance": "alcance_meses",
               "tendencia": "tendencia", "prob": "prob_demanda"}[args["criterio"]]
        asc = args.get("ascendente", args["criterio"] == "alcance")
        o = o.replace([np.inf, -np.inf], np.nan).dropna(subset=[col]).sort_values(col, ascending=asc)
        return {"criterio": args["criterio"], "ascendente": asc,
                "resultados": [_linea(r) for r in o.head(args.get("limite", 15)).to_dict(orient="records")]}

    if nombre == "resumen_familia":
        fam = args["familia"].strip().upper()
        f = p[p["familia"].str.upper() == fam]
        if f.empty:
            return {"error": f"No existe la familia {fam}. Usá buscar_articulos con tipo='familia'."}
        m = R.matriz_ventas(corrida.id)
        serie = m.loc[m.index.intersection(f["cod_articulo"])].sum().iloc[-12:]
        from . import compras as CH
        from .archivos import familia_de
        comp = CH.por_mes(db, familia_de(fam))
        conts = CH.contenedores_de(db, familia_de(fam))
        return {"familia": fam, "maquina": R.limpiar(f["maquina"].dropna().iloc[0]) if f["maquina"].notna().any() else None,
                "repuestos": int(len(f)), "a_comprar": int((f["comprar"] > 0).sum()),
                "inversion_sugerida_usd": round(float(f["inversion_usd"].sum()), 2),
                "ventas_repuestos_12m": {d.strftime("%Y-%m"): float(v) for d, v in serie.items()},
                "compras_herramienta_por_mes": {mm: float(q) for mm, q in comp} or None,
                "contenedores_de_la_herramienta": [{"contenedor": r["contenedor"], "fecha": r["fecha"],
                                                    "marca": r["marca"], "unidades": float(r["cantidad"])}
                                                   for r in conts] or None,
                "repuestos_mas_vendidos": [_linea(r) for r in f.sort_values("ventas_ult_3m", ascending=False)
                                           .head(10).to_dict(orient="records")]}

    if nombre == "estado_sistema":
        from .routers.tablero import frescura
        met = (corrida.metricas or {}).get("backtest_promedio", {})
        arch = db.query(Archivo).filter(Archivo.activo.is_(True)).all()
        return {"datos_hasta": corrida.datos_hasta, "frescura": frescura(corrida.datos_hasta),
                "corrida": corrida.id, "archivos_activos": [{"tipo": a.tipo, "nombre": a.nombre} for a in arch],
                "politica": {"demora_proveedor_meses": cfg.LEAD_TIME_MESES, "horizonte_meses": cfg.HORIZONTE,
                             "nivel_servicio_por_clase": cfg.PERCENTIL_POR_CLASE,
                             "tope_factor": cfg.TOPE_FACTOR},
                "precision_backtest": {"error_wape": _n(met.get("wape"), 3),
                                       "error_promedio_simple": _n(met.get("wape_baseline"), 3),
                                       "sesgo": _n(met.get("sesgo"), 3),
                                       "cobertura_p90_real": _n(met.get("cobertura_p90"), 3)}}
    raise EntradaInvalida(f"Herramienta desconocida: {nombre}")


def resumen_resultado(nombre: str, res: dict) -> str:
    """Texto corto para mostrar en la interfaz mientras el asistente trabaja."""
    if "error" in res:
        return res["error"]
    if nombre == "buscar_articulos":
        return f"{len(res['resultados'])} coincidencias"
    if nombre == "detalle_articulo":
        return f"{res['codigo']} · {res['nombre']}"
    if nombre == "resumen_orden":
        return f"{res['lineas']} líneas · USD {res['inversion_usd']:,.0f}"
    if nombre == "ranking_repuestos":
        return f"Top {len(res['resultados'])} por {res['criterio']}"
    if nombre == "resumen_familia":
        return f"{res['familia']} · {res['repuestos']} repuestos"
    return "Listo"
