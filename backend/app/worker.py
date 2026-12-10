"""
Worker de corridas: `python -m backend.app.worker <corrida_id>`.

Corre en un PROCESO aparte (el servidor web no se bloquea ni comparte
memoria con el entrenamiento). Arma una carpeta de trabajo con los archivos
activos, ejecuta src.pipeline, guarda los resultados (parquet) y reconstruye
el índice vectorial.
"""
import shutil
import sys
import traceback
from pathlib import Path

import numpy as np
import pandas as pd

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ))

from src import config as cfg, pipeline, tamano  # noqa: E402

from . import archivos as arch  # noqa: E402
from .db import SessionLocal, crear_tablas  # noqa: E402
from .indice import construir as construir_indice  # noqa: E402
from .models import Archivo, Corrida, ahora  # noqa: E402
from .settings import get_settings  # noqa: E402

DESTINO = {"ventas": "raw", "maestro": "raw", "historico": "historico", "taller": "taller"}

COLS_PANEL = [
    "cod_articulo", "nom_articulo", "familia", "maquina", "tamano", "clase_abc", "urgencia",
    "motivo", "alerta", "comprar", "cant_master", "inversion_usd", "Fob", "ingresos",
    "ventas_ult_3m", "pred_3m", "pred_modelo_3m", "baseline_3m", "pred_esperada",
    "p80", "p90", "p95", "p80_3m", "p90_3m", "p95_3m", "objetivo", "tope", "stock_seguridad",
    "posicion", "stock_fisico", "en_camino", "pendiente_entregar", "necesidad", "alcance_meses",
    "prob_demanda", "tendencia", "tendencia_larga", "meses_desde_ultima_venta", "edad_meses",
    "tasa_actividad_12m", "pedidos_taller_3m", "factor_horizonte", "max_horizonte_historico",
    "indice_estacional", "media_movil_3", "media_movil_12",
]


def _armar_carpeta(db, corrida: Corrida, work: Path) -> list[dict]:
    if work.exists():
        shutil.rmtree(work)
    cfg.usar_directorio(work)
    usados = []
    activos = db.query(Archivo).filter(Archivo.activo.is_(True)).order_by(Archivo.subido).all()
    for a in activos:
        if a.tipo not in DESTINO:
            continue
        src = Path(a.ruta)
        nombre = f"{a.id:05d}_{Path(a.nombre).name}"
        shutil.copy2(src, work / DESTINO[a.tipo] / nombre)
        usados.append({"id": a.id, "tipo": a.tipo, "nombre": a.nombre})
    if not any(u["tipo"] == "ventas" for u in usados):
        raise RuntimeError("No hay una planilla de ventas activa. Cargá una en «Datos».")
    # Memoria del boletín de aprendizaje
    hist = get_settings().historial
    shutil.copytree(hist, work / "processed" / "historial", dirs_exist_ok=True)
    return usados


def _enriquecer(panel: pd.DataFrame, db) -> pd.DataFrame:
    """Nombre de la máquina (maestro) y tamaño físico (clasificación IA si
    existe, si no por reglas)."""
    maestro = db.query(Archivo).filter(Archivo.tipo == "maestro", Archivo.activo.is_(True)) \
        .order_by(Archivo.subido.desc()).first()
    mapa = {}
    if maestro:
        try:
            m = arch.leer_maestro(Path(maestro.ruta))
            mapa = dict(zip(m["familia"], m["nombre"]))
        except Exception as e:  # el maestro es opcional: nunca rompe la corrida
            print(f"  (maestro ignorado: {e})")
    panel["maquina"] = panel["cod_articulo"].map(arch.familia_de).map(mapa)
    ia = RAIZ / "data" / "processed" / "clasificacion_tamano_ia.csv"
    tam = {}
    if ia.exists():
        t = pd.read_csv(ia)
        tam = dict(zip(t["cod_articulo"].astype(str), t["tamano"]))
    panel["tamano"] = [tam.get(c) or tamano.clasificar(n, m)[0]
                       for c, n, m in zip(panel["cod_articulo"], panel["nom_articulo"], panel["maquina"])]
    return panel


def _resumen(panel: pd.DataFrame, orden: pd.DataFrame, datos_hasta) -> dict:
    por_urg = orden.groupby("urgencia").agg(skus=("comprar", "size"), usd=("inversion_usd", "sum"))
    por_clase = orden.groupby("clase_abc").agg(skus=("comprar", "size"), usd=("inversion_usd", "sum"))
    return {
        "skus_activos": int(len(panel)), "skus_a_comprar": int(len(orden)),
        "unidades": int(orden["comprar"].sum()), "inversion_usd": float(orden["inversion_usd"].sum()),
        "por_urgencia": {k: {"skus": int(v.skus), "usd": float(v.usd)} for k, v in por_urg.iterrows()},
        "por_clase": {k: {"skus": int(v.skus), "usd": float(v.usd)} for k, v in por_clase.iterrows()},
        "alertas_sin_stock": int((panel["alerta"] != "").sum()),
        "datos_hasta": pd.Timestamp(datos_hasta).strftime("%Y-%m"),
    }


def _metricas(r) -> dict:
    bt = r.backtest
    if bt.empty:
        return {}
    num = bt.select_dtypes("number")
    prom = num.mean().to_dict()
    # Error del TOTAL agregado (para la banda del pronóstico general)
    agg = r.backtest_preds.groupby("corte")[["real", "pred"]].sum()
    prom["error_total_rel"] = float((np.abs(agg["pred"] - agg["real"]) / agg["real"]).mean())
    return {"backtest_promedio": {k: float(v) for k, v in prom.items()},
            "cortes": bt.to_dict(orient="records")}


def ejecutar(corrida_id: int) -> None:
    crear_tablas()
    s = get_settings()
    carpeta = s.runs / str(corrida_id)
    carpeta.mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    corrida = db.get(Corrida, corrida_id)
    corrida.estado, corrida.inicio = "corriendo", ahora()
    db.commit()

    def progreso(fase, pct, msg):
        # El pipeline llega a "listo" (100%) antes de que se guarden los resultados:
        # ese tramo final lo reporta el worker.
        if fase == "listo":
            return
        pct = min(float(pct), 0.96) if fase != "guardado" else float(pct)
        corrida.fase, corrida.progreso, corrida.mensaje = fase, pct, msg
        db.commit()
        print(f"[{int(pct * 100):3d}%] {msg}", flush=True)

    try:
        progreso("preparacion", 0.01, "Preparando archivos activos")
        corrida.archivos = _armar_carpeta(db, corrida, carpeta / "work")
        db.commit()
        r = pipeline.ejecutar(progreso=progreso)

        progreso("guardado", 0.97, "Guardando resultados e índice de búsqueda")
        panel = _enriquecer(r.panel, db)
        panel = panel[[c for c in COLS_PANEL if c in panel.columns]].copy()
        panel["alerta"] = panel["alerta"].fillna("")
        panel.to_parquet(carpeta / "panel.parquet", index=False)
        r.largo[["cod_articulo", "fecha", "ventas"]].to_parquet(carpeta / "historia.parquet", index=False)
        r.backtest.to_parquet(carpeta / "backtest.parquet", index=False)
        r.backtest_preds.to_parquet(carpeta / "backtest_preds.parquet", index=False)
        (r.boletin if r.boletin is not None else pd.DataFrame()).to_parquet(
            carpeta / "boletin.parquet", index=False)
        r.importancia.to_parquet(carpeta / "importancia.parquet", index=False)
        shutil.copytree(cfg.RUTA_PROCESSED / "historial", s.historial, dirs_exist_ok=True)

        construir_indice(db, corrida_id, panel, carpeta / "indice.joblib")
        orden = panel[panel["comprar"] > 0]
        corrida.resumen = _resumen(panel, orden, r.datos_hasta)
        corrida.metricas = _metricas(r) | {"importancia": r.importancia.head(15).to_dict(orient="records")}
        corrida.datos_hasta = pd.Timestamp(r.datos_hasta).strftime("%Y-%m")
        corrida.estado, corrida.progreso, corrida.fase = "ok", 1.0, "listo"
        corrida.mensaje = "Corrida completa"
        corrida.fin = ahora()
        db.commit()
        shutil.rmtree(carpeta / "work", ignore_errors=True)
        print("OK", flush=True)
    except Exception as e:
        traceback.print_exc()
        db.rollback()
        corrida = db.get(Corrida, corrida_id)
        corrida.estado, corrida.fin = "error", ahora()
        corrida.error = f"{e.__class__.__name__}: {e}"
        corrida.mensaje = str(e)[:290]
        db.commit()
        sys.exit(1)
    finally:
        db.close()


if __name__ == "__main__":
    ejecutar(int(sys.argv[1]))
