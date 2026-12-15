"""Análisis de insumos: reconstrucción FIFO por período, puente que cierra, ABC y solicitudes."""
from datetime import date, datetime, timedelta, timezone

import pytest

from backend.app.inv import analisis as A

TZ = timezone(timedelta(hours=-3))


def _f(dia: int, hora: int = 12) -> datetime:
    """Día de diciembre de 2026, a la hora local indicada (guardado en UTC, como la base)."""
    return datetime(2026, 12, dia, hora, tzinfo=TZ).astimezone(timezone.utc)


def _p(codigo, stock, costo=0.0, cat="Limpieza", minimo=0, borrado=None):
    return A.ProdA(codigo, f"Producto {codigo}", cat, None, stock, minimo, costo, "unidad", borrado)


def _cierra(out):
    pasos = {p["id"]: p["valor"] for p in out["puente"]}
    suma = pasos["inicio"] + pasos["compras"] + pasos["altas"] + pasos["ajustes"] + pasos["consumo"] + pasos["bajas"]
    assert suma == pytest.approx(pasos["fin"], abs=1e-6)


def test_fifo_con_precios_distintos():
    # Compra 10 a US$10, después 10 a US$20, y retira 15: salen las 10 viejas y 5 nuevas.
    movs = [A.MovA("A", "entrada", 10, 10.0, _f(1)), A.MovA("A", "entrada", 10, 20.0, _f(5)),
            A.MovA("A", "salida", 15, None, _f(8), usuario="Ana@t.uy")]
    out = A.analizar([_p("A", 5, 15.0)], movs, date(2026, 12, 1), date(2026, 12, 10), TZ)
    k = out["kpis"]
    assert k["compras"] == pytest.approx(300)
    assert k["consumo"] == pytest.approx(10 * 10 + 5 * 20)
    assert k["valor_fin"] == pytest.approx(5 * 20)       # quedan 5 de las de US$20, no al promedio
    assert k["unidades_fin"] == pytest.approx(5)
    _cierra(out)
    fila = out["productos"][0]
    assert fila["costo_salida"] == pytest.approx(200 / 15)
    assert fila["precio_primero"] == 10 and fila["precio_ultimo"] == 20
    assert fila["variacion_precio"] == pytest.approx(1.0)
    assert out["personas"] == [{"usuario": "ana@t.uy", "salidas": 1, "unidades": 15, "valor": pytest.approx(200),
                                "productos": 1}]


def test_periodo_a_mitad_toma_valor_de_apertura():
    movs = [A.MovA("A", "entrada", 10, 10.0, _f(1)), A.MovA("A", "entrada", 10, 20.0, _f(5)),
            A.MovA("A", "salida", 15, None, _f(8))]
    out = A.analizar([_p("A", 5)], movs, date(2026, 12, 6), date(2026, 12, 10), TZ)
    assert out["kpis"]["valor_inicio"] == pytest.approx(300)
    assert out["kpis"]["compras"] == 0
    assert out["kpis"]["consumo"] == pytest.approx(200)
    _cierra(out)
    # El período anterior (1 al 5 de diciembre) tiene las dos compras
    assert out["previo"]["compras"] == pytest.approx(300)
    assert out["rango"]["previo_desde"] == "2026-12-01"


def test_stock_previo_sin_lote_vale_el_promedio():
    # Había 10 unidades antes del primer movimiento (costo promedio US$4): se retiran 3.
    movs = [A.MovA("B", "salida", 3, None, _f(4))]
    out = A.analizar([_p("B", 7, 4.0)], movs, date(2026, 12, 1), date(2026, 12, 5), TZ)
    assert out["kpis"]["valor_inicio"] == pytest.approx(40)
    assert out["kpis"]["consumo"] == pytest.approx(12)
    assert out["kpis"]["valor_fin"] == pytest.approx(28)
    _cierra(out)


def test_ajustes_altas_y_bajas():
    movs = [A.MovA("C", "entrada", 4, 5.0, _f(1), notas="Stock inicial al crear producto"),
            A.MovA("C", "ajuste", 2, None, _f(2), notas="Ajuste manual: stock 4 → 6"),
            A.MovA("C", "ajuste", 3, None, _f(3), notas="Importación CSV: stock 6 → 3"),
            A.MovA("C", "ajuste", 0, None, _f(3), notas="Alta del producto · algo"),
            A.MovA("D", "entrada", 2, 8.0, _f(1))]
    prods = [_p("C", 3, 5.0), _p("D", 2, 8.0, borrado=_f(4))]
    out = A.analizar(prods, movs, date(2026, 12, 1), date(2026, 12, 5), TZ)
    pasos = {p["id"]: p["valor"] for p in out["puente"]}
    assert pasos["altas"] == pytest.approx(20)           # stock inicial no es compra
    assert pasos["compras"] == pytest.approx(16)
    assert pasos["ajustes"] == pytest.approx(2 * 5 - 3 * 5)
    assert pasos["bajas"] == pytest.approx(-16)          # el producto eliminado sale del valor
    assert pasos["fin"] == pytest.approx(15)
    _cierra(out)
    assert out["kpis"]["consumo"] == 0                   # los ajustes no son consumo
    assert out["calidad"]["ajustes_sin_direccion"] == 0
    assert [f["codigo"] for f in out["productos"] if f["eliminado"]] == ["D"]
    assert out["kpis"]["productos"] == 1


def test_lo_posterior_al_periodo_no_cuenta():
    movs = [A.MovA("A", "entrada", 10, 10.0, _f(1)), A.MovA("A", "salida", 4, None, _f(9))]
    out = A.analizar([_p("A", 6)], movs, date(2026, 12, 1), date(2026, 12, 5), TZ)
    assert out["kpis"]["valor_fin"] == pytest.approx(100)
    assert out["kpis"]["consumo"] == 0
    assert out["productos"][0]["stock"] == pytest.approx(10)


def test_dia_local_de_uruguay():
    # 01:30 UTC del día 3 es todavía el día 2 en Uruguay
    m = A.MovA("A", "entrada", 1, 1.0, datetime(2026, 12, 3, 1, 30, tzinfo=timezone.utc))
    out = A.analizar([_p("A", 1)], [m], date(2026, 12, 2), date(2026, 12, 2), TZ)
    assert out["kpis"]["compras"] == pytest.approx(1)
    sin_zona = A.MovA("A", "entrada", 1, 1.0, datetime(2026, 12, 3, 1, 30))   # SQLite: UTC sin zona
    out = A.analizar([_p("A", 1)], [sin_zona], date(2026, 12, 2), date(2026, 12, 2), TZ)
    assert out["kpis"]["compras"] == pytest.approx(1)


def test_abc_cobertura_y_granularidad():
    prods = [_p("X", 10), _p("Y", 10), _p("Z", 10), _p("Q", 4)]
    movs = []
    for cod, q in (("X", 80), ("Y", 15), ("Z", 5)):
        movs.append(A.MovA(cod, "entrada", q + 10, 1.0, _f(1)))
        movs.append(A.MovA(cod, "salida", q, None, _f(2)))
    movs.append(A.MovA("Q", "entrada", 4, 3.0, _f(1)))
    out = A.analizar(prods, movs, date(2026, 12, 1), date(2026, 12, 10), TZ)
    clases = {f["codigo"]: f["clase_abc"] for f in out["productos"]}
    assert clases == {"X": "A", "Y": "B", "Z": "C", "Q": None}
    assert out["abc"]["curva"][-1]["y"] == pytest.approx(1)
    assert out["kpis"]["inmovilizado_productos"] == 1     # Q tiene stock y no salió nada
    assert out["kpis"]["inmovilizado"] == pytest.approx(12)
    assert sum(b["productos"] for b in out["cobertura"]) == 3
    assert out["rango"]["granularidad"] == "dia" and len(out["serie"]) == 10
    assert A.granularidad(90) == "semana" and A.granularidad(365) == "mes"
    largo = A.analizar(prods, movs, date(2026, 1, 1), date(2026, 12, 31), TZ)
    assert len(largo["serie"]) == 12
    _cierra(largo)


def test_solicitudes():
    sols = [
        {"numero": "SI-1", "estado": "recibida", "categoria": "limpieza", "proveedor": "Prov A",
         "fecha": date(2026, 12, 1), "fecha_limite": date(2026, 12, 5), "fecha_ingreso": date(2026, 12, 4),
         "estimado": 100.0},
        {"numero": "SI-2", "estado": "cerrada", "categoria": "limpieza", "proveedor": "Prov A",
         "fecha": date(2026, 12, 2), "fecha_limite": date(2026, 12, 3), "fecha_ingreso": date(2026, 12, 8),
         "estimado": 50.0},
        {"numero": "SI-3", "estado": "pendiente", "categoria": "oficina", "proveedor": None,
         "fecha": date(2026, 12, 3), "fecha_limite": date(2026, 12, 6), "fecha_ingreso": None, "estimado": 0.0},
        {"numero": "SI-0", "estado": "pendiente", "categoria": "oficina", "proveedor": None,
         "fecha": date(2026, 11, 1), "fecha_limite": None, "fecha_ingreso": None, "estimado": 0.0},
    ]
    out = A.analizar_solicitudes(sols, date(2026, 12, 1), date(2026, 12, 10), "dia", date(2026, 12, 10),
                                 {"SI-1": 110.0, "SI-2": 45.0})
    assert out["total"] == 3 and out["recibidas"] == 2 and out["abiertas"] == 1
    assert out["ciclo_promedio"] == pytest.approx((3 + 6) / 2)
    assert out["a_tiempo"] == pytest.approx(0.5)
    assert out["vencidas"] == 1
    assert out["desvio"] == pytest.approx((155 - 150) / 150)
    assert out["por_proveedor"][0]["proveedor"] == "Prov A" and out["por_proveedor"][0]["recibidas"] == 2
