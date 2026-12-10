"""
main.py — Corre el sistema completo desde la línea de comandos.

Uso mensual:
  1. Exportar la planilla nueva del sistema a data/raw/
  2. Ejecutar:  python main.py
  3. Revisar:   data/processed/orden_de_compra.csv

(La app web en backend/ + web/ hace lo mismo con carga de archivos y login.)
"""
import pandas as pd

from src import pipeline


def main():
    print("=" * 50)
    print("SISTEMA DE OPTIMIZACIÓN DE COMPRAS — REPUESTOS")
    print("=" * 50)
    r = pipeline.ejecutar()
    meses = (pd.Timestamp.today().to_period("M") - r.datos_hasta.to_period("M")).n
    if meses > 1:
        print(f"⚠  ATENCIÓN: el último mes cargado es {r.datos_hasta:%Y-%m} "
              f"(hace {meses} meses). La orden usa esa foto de stock.")
    if not r.backtest.empty:
        b = r.backtest
        print(f"  Precisión (backtest): error {b['wape'].mean():.1%} vs "
              f"promedio simple {b['wape_baseline'].mean():.1%}")
    print("=" * 50)
    print("LISTO ✔")


if __name__ == "__main__":
    main()
