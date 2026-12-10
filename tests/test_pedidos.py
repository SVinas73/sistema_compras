"""Planillas semanales de pedidos (REPINGCO10122026, NUEWAD…): el nombre dice
qué es y de qué fecha, y lo pedido que el ERP todavía no muestra en camino se
descuenta de la compra."""
import pandas as pd
import pytest

from src import pedidos as P


@pytest.mark.parametrize("nombre, clase, marca, fecha", [
    ("REPINGCO10122026.xlsx", "REP", "INGCO", "2026-12-10"),
    ("NUEINGCO03012027.xlsx", "NUE", "INGCO", "2027-01-03"),
    ("REPWAD10122026.xlsx", "REP", "WADFOW", "2026-12-10"),
    ("NUEWAD10122026.xls", "NUE", "WADFOW", "2026-12-10"),
    ("repwadfow 10-12-2026.csv", "REP", "WADFOW", "2026-12-10"),
    ("REPINGCO10122026 (1).xlsx", "REP", "INGCO", "2026-12-10"),
])
def test_nombre_de_planilla(nombre, clase, marca, fecha):
    info = P.interpretar_nombre(nombre)
    assert info["clase"] == clase and info["marca"] == marca
    assert info["fecha"] == pd.Timestamp(fecha)


@pytest.mark.parametrize("nombre", ["ventas.xlsx", "REPINGCO.xlsx", "REPINGCO31022026.xlsx",
                                    "XREPINGCO10122026.xlsx", "REPINGCO101220267.xlsx"])
def test_nombre_que_no_sigue_el_formato(nombre):
    assert P.interpretar_nombre(nombre) is None


def _planilla(path, filas, obs=False):
    """Mismo formato que la planilla de ejemplo: «    Código», «Spare parts name», «Qty»."""
    df = pd.DataFrame(filas, columns=["    Código", "Spare parts name", "Qty"] + (["Observaciones"] if obs else []))
    df.to_excel(path, index=False)
    return path


def test_leer_planilla(tmp_path):
    f = _planilla(tmp_path / "REPINGCO10122026.xlsx", [
        ["ing-mgt1601-sp-ct", "Contact tube", 150, "urgente"],
        ["CIWLI2085-SP-26/39", "Left and right case", 6, ""],
        ["CIWLI2085-SP-26/39", "Left and right case", 4, "segunda tanda"],
        ["SIN-CANTIDAD", "x", None, ""],
        [None, None, None, None],
    ], obs=True)
    t = P.leer(f).set_index("cod_articulo")
    assert list(t.index) == ["ING-MGT1601-SP-CT", "CIWLI2085-SP-26/39"]   # en mayúsculas, como en ventas
    assert t.loc["CIWLI2085-SP-26/39", "cantidad"] == 10                    # repetidos se suman
    assert t.loc["CIWLI2085-SP-26/39", "observaciones"] == "segunda tanda"
    assert t.loc["ING-MGT1601-SP-CT", "descripcion"] == "Contact tube"


def test_planilla_sin_columnas(tmp_path):
    f = tmp_path / "REPINGCO10122026.xlsx"
    pd.DataFrame({"a": [1], "b": [2]}).to_excel(f, index=False)
    with pytest.raises(P.PlanillaPedidoInvalida):
        P.leer(f)


def test_cargar_y_aplicar(tmp_path):
    _planilla(tmp_path / "REPINGCO10122026.xlsx", [["A-1", "x", 6], ["B-2", "y", 20]])
    _planilla(tmp_path / "REPWAD01102026.xlsx", [["A-1", "x", 3], ["C-3", "z", 5]])
    _planilla(tmp_path / "REPINGCO01012026.xlsx", [["A-1", "x", 99]])      # hace 11 meses: ya llegó
    _planilla(tmp_path / "otra_cosa.xlsx", [["A-1", "x", 1000]])            # no sigue el formato: se ignora
    ped = P.cargar(tmp_path)
    assert set(ped["planilla"]) == {"REPINGCO10122026", "REPWAD01102026", "REPINGCO01012026"}

    ult = pd.DataFrame({"cod_articulo": ["A-1", "B-2", "C-3", "D-4"],
                        "compras_encurso": [0.0, 0.0, 8.0, 0.0]})
    # Foto del stock del 15/12: todo lo de diciembre y octubre es anterior.
    r = P.aplicar(ult, ped, fecha_foto="2026-12-15", vigencia_meses=4).set_index("cod_articulo")
    assert r.loc["A-1", "pedido_semanal"] == 9          # 3 (oct) + 6 (dic); el de enero ya llegó
    assert r.loc["A-1", "pedido_ref"] == "REPWAD01102026: 3 u. · REPINGCO10122026: 6 u."
    assert r.loc["B-2", "pedido_semanal"] == 20
    assert r.loc["C-3", "pedido_semanal"] == 0          # el ERP ya lo muestra en camino
    assert r.loc["D-4", "pedido_semanal"] == 0

    # Foto anterior al pedido: lo pedido después se cuenta aunque el ERP muestre algo en camino.
    r = P.aplicar(ult, ped, fecha_foto="2026-09-30", vigencia_meses=4).set_index("cod_articulo")
    assert r.loc["C-3", "pedido_semanal"] == 5
    assert r.loc["A-1", "pedido_semanal"] == 9
    assert P.resumen(r.reset_index()) == {"codigos": 3, "unidades": 34.0}


def test_aplicar_sin_planillas():
    ult = pd.DataFrame({"cod_articulo": ["A-1"], "compras_encurso": [0.0]})
    r = P.aplicar(ult, P.cargar("/no/existe"))
    assert r["pedido_semanal"].tolist() == [0.0] and r["pedido_ref"].tolist() == [""]
