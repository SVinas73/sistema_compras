"""Loading lists de contenedores de herramientas (src/contenedores.py)."""
import io

import numpy as np
import pandas as pd
import pytest
from openpyxl import Workbook

from src import config, contenedores as cont


def loading_list(filas, titulo="Loading list of IN141N container on NOV. 29，2026 for Uruguay INGCO",
                 orden=False) -> bytes:
    """Arma una loading list con el formato del proveedor (datos inventados)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "loading list"
    ws["E1"] = titulo
    ws.append(["Item No.", "Picture", "Product name", "Description & Features", "Unit", "Qty",
               "Carton", "GW", "NW", "CBM", "COMMENTS"])
    if orden:
        ws.append(["ORDER NUMBER: WAD-0001", None, None, None, None, None])
    for cod, nombre, unidad, qty in filas:
        ws.append([cod, None, nombre, "texto", unidad, qty, 1, 1, 1, 0.1, None])
    ws.append(["SP", None, "Spare parts", None, None, None])
    ws.append([None, None, None, None, None, "TOTAL:"])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.mark.parametrize("texto, esperado", [
    ("Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx", ("IN141N", "2026-11-29", "INGCO")),
    ("Loading list of WA63N container on DEC. 02，2026 for Uruguay WADFOW", ("WA63N", "2026-12-02", "WADFOW")),
    ("loading list of in99x container on ene 5, 2027 for uruguay wad.xls", ("IN99X", "2027-01-05", "WADFOW")),
    ("Loading list of AB12 container on SEPT. 30 2026", ("AB12", "2026-09-30", None)),
    # así llegan al bajarlos del navegador o de WhatsApp
    ("Loading_list_of_IN141N_container_on_NOV._29_2026_for_Uruguay_INGCO.xlsx", ("IN141N", "2026-11-29", "INGCO")),
    ("Loading_list_of_WA63N_container_on_DEC._02_2026_for_Uruguay_WADFOW (1).xlsx", ("WA63N", "2026-12-02", "WADFOW")),
])
def test_nombre_dice_contenedor_fecha_y_marca(texto, esperado):
    info = cont.interpretar_nombre(texto)
    assert (info["contenedor"], info["fecha"].strftime("%Y-%m-%d"), info["marca"]) == esperado


@pytest.mark.parametrize("texto", ["REPINGCO10122026.xlsx", "Loading list of X container on FOO. 1 2026",
                                   "Loading list of IN1 container on FEB. 30 2026", "compras.xlsx"])
def test_nombres_que_no_son_loading_list(texto):
    assert cont.interpretar_nombre(texto) is None


def test_leer_saltea_order_sp_y_total_y_suma_repetidos(tmp_path):
    f = tmp_path / "Loading list of WA63N container on DEC. 02 2026 for Uruguay WADFOW.xlsx"
    f.write_bytes(loading_list([("WCDP5281", "Impact drill", "PCS", 50), ("ghpw2003", "Pressure washer", "SET", 30),
                                ("GHPW2003", "Pressure washer", "SET", 70), ("HGMG62-XL", "Gloves", "PAIR", 0)],
                               titulo="Loading list of WA63N container on DEC. 02，2026 for Uruguay WADFOW",
                               orden=True))
    t, info = cont.leer(f, f.name)
    assert info["contenedor"] == "WA63N" and info["marca"] == "WADFOW"
    assert info["fecha"] == pd.Timestamp("2026-12-02")
    assert dict(zip(t["cod_herramienta"], t["cantidad"])) == {"WCDP5281": 50, "GHPW2003": 100}
    assert t.set_index("cod_herramienta").loc["GHPW2003", "unidad"] == "SET"
    assert cont.es_loading_list(f) and cont.es_loading_list(f, f.name)


def test_sin_nombre_usa_el_titulo(tmp_path):
    f = tmp_path / "contenedor.xlsx"
    f.write_bytes(loading_list([("RH150028", "Rotary hammer", "PCS", 16)]))
    t, info = cont.leer(f, f.name)
    assert info["contenedor"] == "IN141N" and info["marca"] == "INGCO"
    assert cont.es_loading_list(f, f.name)


def test_sin_filas_validas(tmp_path):
    f = tmp_path / "Loading list of IN1N container on NOV. 1 2026.xlsx"
    f.write_bytes(loading_list([("RH150028", "Rotary hammer", "PCS", None)]))
    with pytest.raises(cont.LoadingListInvalida):
        cont.leer(f, f.name)


def test_familia_del_repuesto_es_el_codigo_de_la_herramienta():
    assert cont.familia_de("GHPW2003-SP-34") == "GHPW2003"
    assert cont.familia_de("GCP125-2-SP-5") == "GCP125-2"
    assert cont.familia_de("ING-MGT1601-SP-CT") == "MGT1601"
    assert cont.familia_de("ghpw2003") == "GHPW2003"


def _ult():
    return pd.DataFrame({
        "cod_articulo": ["GHPW2003-SP-34", "GHPW2003-SP-35", "GHPW2003-SP-36", "AG7-SP-1"],
        "objetivo": [10.0, 10.0, 0.0, 10.0],
        "tasa_actividad_12m": [1.0, 0.0, 0.5, 1.0],
    })


def test_aplicar_sube_solo_repuestos_que_se_venden():
    compras = pd.DataFrame({"cod_herramienta": ["GHPW2003", "AG7"], "familia": ["GHPW2003", "AG7"],
                            "cantidad": [100.0, 500.0], "contenedor": ["IN141N", "VIEJO"],
                            "fecha": pd.to_datetime(["2026-11-29", "2025-01-10"])})
    out = cont.aplicar(_ult(), compras, fecha_foto="2026-12-10")
    r = out.set_index("cod_articulo")
    esperado = 1 + config.CONTENEDORES_TOPE * 100 / (100 + config.CONTENEDORES_K)
    assert r.loc["GHPW2003-SP-34", "objetivo"] == pytest.approx(10 * esperado)
    assert r.loc["GHPW2003-SP-34", "herr_contenedor"] == 100
    assert r.loc["GHPW2003-SP-34", "contenedor_ref"] == "IN141N 29/11/2026: 100 u."
    # no se vende → nada; objetivo 0 → sigue en 0; contenedor viejo (fuera de la ventana) → nada
    assert r.loc["GHPW2003-SP-35", "objetivo"] == 10 and r.loc["GHPW2003-SP-35", "herr_contenedor"] == 100
    assert r.loc["GHPW2003-SP-36", "objetivo"] == 0
    assert r.loc["AG7-SP-1", "objetivo"] == 10 and r.loc["AG7-SP-1", "herr_contenedor"] == 0
    assert out["factor_contenedor"].max() <= 1 + config.CONTENEDORES_TOPE
    assert cont.resumen(out) == {"repuestos": 3, "ajustados": 1, "unidades_extra": pytest.approx(1.5)}


def test_aplicar_nunca_pasa_del_tope():
    compras = pd.DataFrame({"cod_herramienta": ["GHPW2003"], "familia": ["GHPW2003"], "cantidad": [1e9],
                            "contenedor": ["X"], "fecha": pd.to_datetime(["2027-03-01"])})
    out = cont.aplicar(_ult(), compras, fecha_foto="2026-12-10")
    assert out["objetivo"].iloc[0] <= 10 * (1 + config.CONTENEDORES_TOPE) + 1e-9


def test_sin_contenedores_no_cambia_nada():
    out = cont.aplicar(_ult(), cont.cargar(carpeta="/no/existe"), fecha_foto="2026-12-10")
    assert out["objetivo"].tolist() == [10.0, 10.0, 0.0, 10.0]
    assert (out["extra_contenedor"] == 0).all() and np.all(out["contenedor_ref"] == "")


def test_cargar_lee_tabla_de_la_app_y_loading_lists(tmp_path):
    pd.DataFrame({"cod_herramienta": ["GHPW2003"], "familia": ["GHPW2003"], "nombre": [""],
                  "cantidad": [5.0], "fecha": ["2026-11-29"], "contenedor": ["IN141N"], "marca": ["INGCO"],
                  "archivo_id": [1]}).to_csv(tmp_path / "compras.csv", index=False)
    (tmp_path / "Loading list of WA63N container on DEC. 02 2026 for Uruguay WADFOW.xlsx").write_bytes(
        loading_list([("WCDP5281", "Impact drill", "PCS", 50)]))
    (tmp_path / "roto.xlsx").write_bytes(b"no es excel")
    t = cont.cargar(tmp_path)
    assert sorted(t["contenedor"]) == ["IN141N", "WA63N"]
    assert t["cantidad"].sum() == 55
