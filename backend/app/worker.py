"""
Worker de corridas: `python -m backend.app.worker <corrida_id>`.

Corre en un PROCESO aparte: en la misma máquina que el servidor o en GitHub
Actions (ver .github/workflows/procesar.yml). Arma una carpeta de trabajo con
los archivos activos, ejecuta src.pipeline, guarda los resultados (parquet) y
reconstruye el índice vectorial. Con Supabase configurado, baja las planillas
del bucket y sube allí los resultados.

`python -m backend.app.worker --fallo <corrida_id> "motivo"` marca una corrida
como fallida (lo usa el workflow si el proceso muere sin avisar).
"""
import os
import shutil
import sys
import traceback
from pathlib import Path

import numpy as np
import pandas as pd

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ))

from src import config as cfg, contenedores as cont, pedidos as ped, pipeline, tamano  # noqa: E402

from . import archivos as arch, compras  # noqa: E402
from .almacen import almacen, clave_archivo, clave_corrida  # noqa: E402
from .db import SessionLocal, crear_tablas  # noqa: E402
from .fechas import fecha_local  # noqa: E402
from .indice import construir as construir_indice  # noqa: E402
from .models import Archivo, Corrida, OrdenConfig, Vector, ahora  # noqa: E402
from .settings import get_settings  # noqa: E402

DESTINO = {"ventas": "raw", "maestro": "raw", "historico": "historico", "taller": "taller",
           "pedidos": "pedidos"}

RESULTADOS = ("panel", "historia", "backtest", "backtest_preds", "boletin", "importancia")
MAX_LOG = 8000

COLS_PANEL = [
    "cod_articulo", "nom_articulo", "familia", "maquina", "tamano", "clase_abc", "urgencia",
    "motivo", "alerta", "comprar", "cant_master", "inversion_usd", "Fob", "ingresos",
    "ventas_ult_3m", "pred_3m", "pred_modelo_3m", "baseline_3m", "pred_esperada",
    "p80", "p90", "p95", "p80_3m", "p90_3m", "p95_3m", "objetivo", "tope", "stock_seguridad",
    "posicion", "stock_fisico", "en_camino", "pedido_semanal", "pedido_ref", "pendiente_entregar",
    "herr_contenedor", "contenedor_ref", "factor_contenedor", "extra_contenedor",
    "necesidad", "alcance_meses",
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
        try:
            src = almacen().asegurar(clave_archivo(a))
        except FileNotFoundError:
            raise RuntimeError(f"No se encontró el archivo «{a.nombre}». Volvé a subirlo en «Datos».")
        nombre = f"{a.id:05d}_{Path(a.nombre).name}"
        shutil.copy2(src, work / DESTINO[a.tipo] / nombre)
        usados.append({"id": a.id, "tipo": a.tipo, "nombre": a.nombre})
    # Contenedores de herramientas: ya están leídos en la base (una fila por
    # herramienta). Se pasan como una tabla al pipeline (src/contenedores.py).
    t = compras.tabla(db)
    if not t.empty:
        t.drop(columns=["archivo"]).to_csv(work / "contenedores" / "compras.csv", index=False)
        for a in activos:
            if a.tipo == "compras_herramientas":
                usados.append({"id": a.id, "tipo": a.tipo, "nombre": a.nombre})
    if not any(u["tipo"] == "ventas" for u in usados):
        raise RuntimeError("No hay una planilla de ventas activa. Cargá una en «Datos».")
    # Foto del stock = día en que se subió la planilla de ventas más nueva: los
    # pedidos semanales posteriores todavía no pueden figurar «en camino» en el ERP.
    ventas = [a for a in activos if a.tipo == "ventas"]
    cfg.FECHA_FOTO = fecha_local(max(a.subido for a in ventas))
    # Memoria del boletín de aprendizaje (la primera vez se parte de la del repo)
    hist = almacen().bajar_carpeta("historial")
    semilla = RAIZ / "data" / "processed" / "historial"
    if not any(hist.iterdir()) and semilla.exists():
        shutil.copytree(semilla, hist, dirs_exist_ok=True)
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
            m = arch.leer_maestro(almacen().asegurar(clave_archivo(maestro)))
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
        "pedidos_semanales": ped.resumen(panel),
        "contenedores": cont.resumen(panel),
        "datos_hasta": pd.Timestamp(datos_hasta).strftime("%Y-%m"),
        "fecha_foto": str(cfg.FECHA_FOTO) if cfg.FECHA_FOTO else None,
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


# Lo pesado de una corrida que ya no es reciente. La orden (panel) y las ventas
# (historia) se conservan siempre: ocupan menos de 1 MB y permiten verla después.
PESADOS = ("indice.joblib", "backtest_preds.parquet", "backtest.parquet", "importancia.parquet")


def _retener(db, actual: int) -> None:
    """Las últimas N corridas quedan completas; de las anteriores se borra lo
    pesado (el plan gratis de Supabase tiene poco espacio). Sus órdenes y
    decisiones se siguen pudiendo ver en el historial."""
    n = get_settings().corridas_a_guardar
    ok = [c.id for c in db.query(Corrida.id).filter(Corrida.estado == "ok").order_by(Corrida.id.desc())]
    viejas = [cid for cid in ok[n:] if cid != actual]
    for cid in viejas:
        try:
            almacen().borrar(*[clave_corrida(cid, f) for f in PESADOS])
        except Exception as e:   # nunca rompe una corrida que salió bien
            print(f"  (no se pudo aligerar la corrida {cid}: {e})", flush=True)
    if viejas:
        db.query(Vector).filter(Vector.corrida_id.in_(viejas)).delete(synchronize_session=False)
        db.commit()
        print(f"  Corridas viejas archivadas: {', '.join(map(str, viejas))}", flush=True)


def marcar_fallo(corrida_id: int, motivo: str) -> None:
    crear_tablas()
    with SessionLocal() as db:
        c = db.get(Corrida, corrida_id)
        if c and c.estado in ("pendiente", "corriendo"):
            c.estado, c.fin, c.error = "error", ahora(), motivo
            c.mensaje = motivo[:290]
            db.commit()


def _heredar_limite(db, corrida_id: int) -> int | None:
    """La corrida nueva sigue con el límite de artículos que el comprador eligió
    en la anterior (es una preferencia; las decisiones línea por línea no pasan)."""
    if db.get(OrdenConfig, corrida_id):
        return None
    prev = (db.query(OrdenConfig).filter(OrdenConfig.corrida_id < corrida_id)
            .order_by(OrdenConfig.corrida_id.desc()).first())
    if not prev or prev.limite is None:
        return None
    db.add(OrdenConfig(corrida_id=corrida_id, limite=prev.limite, criterio=prev.criterio, usuario_id=prev.usuario_id))
    return prev.limite


def ejecutar(corrida_id: int) -> None:
    crear_tablas()
    s = get_settings()
    carpeta = s.runs / str(corrida_id)
    carpeta.mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    corrida = db.get(Corrida, corrida_id)
    if corrida is None:
        sys.exit(f"No existe la corrida {corrida_id}")
    if corrida.estado not in ("pendiente", "corriendo"):
        sys.exit(f"La corrida {corrida_id} ya terminó ({corrida.estado})")
    corrida.estado, corrida.inicio, corrida.actualizada = "corriendo", ahora(), ahora()
    lineas: list[str] = []

    def anotar(texto: str) -> None:
        print(texto, flush=True)
        lineas.append(texto)
        corrida.log = "\n".join(lineas)[-MAX_LOG:]

    donde = os.getenv("SC_DONDE_CORRE")
    anotar(f"Corrida #{corrida_id}" + (f" · {donde}" if donde else ""))
    db.commit()

    def progreso(fase, pct, msg):
        # El pipeline llega a "listo" (100%) antes de que se guarden los resultados:
        # ese tramo final lo reporta el worker.
        if fase == "listo":
            return
        pct = min(float(pct), 0.96) if fase != "guardado" else float(pct)
        corrida.fase, corrida.progreso, corrida.mensaje = fase, pct, msg
        corrida.actualizada = ahora()
        anotar(f"[{int(pct * 100):3d}%] {msg}")
        db.commit()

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
        if almacen().remoto:
            progreso("guardado", 0.98, "Subiendo resultados a Supabase")
            for nombre in [f"{r}.parquet" for r in RESULTADOS] + ["indice.joblib"]:
                almacen().subir(clave_corrida(corrida_id, nombre))
            almacen().subir_carpeta("historial")
        orden = panel[panel["comprar"] > 0]
        corrida.resumen = _resumen(panel, orden, r.datos_hasta)
        corrida.metricas = _metricas(r) | {"importancia": r.importancia.head(15).to_dict(orient="records")}
        corrida.datos_hasta = pd.Timestamp(r.datos_hasta).strftime("%Y-%m")
        corrida.estado, corrida.progreso, corrida.fase = "ok", 1.0, "listo"
        corrida.mensaje = "Corrida completa"
        corrida.fin = corrida.actualizada = ahora()
        heredado = _heredar_limite(db, corrida_id)
        if heredado:
            anotar(f"La orden sigue limitada a {heredado} artículos, como la anterior")
        anotar("[100%] Corrida completa")
        db.commit()
        shutil.rmtree(carpeta / "work", ignore_errors=True)
        _retener(db, corrida_id)
        print("OK", flush=True)
    except Exception as e:
        traceback.print_exc()
        db.rollback()
        corrida = db.get(Corrida, corrida_id)
        corrida.estado, corrida.fin = "error", ahora()
        corrida.error = f"{e.__class__.__name__}: {e}"
        corrida.mensaje = str(e)[:290]
        corrida.log = ("\n".join(lineas) + f"\nERROR: {corrida.error}")[-MAX_LOG:]
        db.commit()
        sys.exit(1)
    finally:
        db.close()


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--fallo":
        marcar_fallo(int(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else "La corrida falló")
    else:
        ejecutar(int(sys.argv[1]))
