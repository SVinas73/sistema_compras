"""Reglas de Stock e Insumos portadas de Vanguard (costeo.test.ts, inventory-valuation.test.ts,
insumos-proveedores.test.ts y email-templates-insumos.test.ts), adaptadas a un sistema en dólares."""
import pytest

from backend.app.inv.costeo import (LoteV, ProductoV, a_usd, calcular_costo_promedio, convertir_costo, js_round,
                                    normalizar_moneda, valuar_inventario)
from backend.app.inv.email import template_solicitud_insumo
from backend.app.inv.proveedores import label_proveedor, puede_aprobar


# ── costeo ──────────────────────────────────────────────
def test_normalizar_moneda():
    assert normalizar_moneda("USD") == "USD"
    assert normalizar_moneda("UYU") == "UYU"
    assert normalizar_moneda(None) == "UYU"
    assert normalizar_moneda("") == "UYU"


def test_convertir_costo():
    assert convertir_costo(123, "USD", "USD", 40) == 123
    assert convertir_costo(10, "USD", "UYU", 40) == 400
    assert convertir_costo(400, "UYU", "USD", 40) == 10
    assert convertir_costo(10, "USD", "UYU", 0) == 400          # tasa inválida → 40


def test_pesos_a_dolares_divide_por_40():
    assert a_usd(400, "UYU") == 10
    assert a_usd(12.5, "USD") == 12.5
    assert a_usd(1, "UYU") == 0.025                               # sin redondear
    assert a_usd(None, "UYU") is None


def test_costo_promedio_pondera():
    assert calcular_costo_promedio(10, 100, 10, 200) == 150


def test_entrada_sin_costo_no_diluye():
    assert calcular_costo_promedio(10, 100, 5, None) == 100
    assert calcular_costo_promedio(10, 100, 5, 0) == 100


def test_sin_stock_previo_toma_el_costo_de_la_entrada():
    assert calcular_costo_promedio(0, 0, 4, 55) == 55


def test_stock_previo_negativo_es_cero():
    assert calcular_costo_promedio(-3, 80, 2, 100) == 100


def test_compra_en_pesos_se_convierte_antes_de_promediar():
    # Producto en dólares: 10 u a US$ 2,5; compra 10 u a $ 200 (= US$ 5) → US$ 3,75
    assert calcular_costo_promedio(10, 2.5, 10, a_usd(200, "UYU")) == 3.75


def test_redondeo_como_javascript():
    assert js_round(2.5) == 3 and js_round(-2.5) == -2 and js_round(1.00005, 4) == 1.0001
    assert calcular_costo_promedio(3, 1, 1, 2) == 1.25
    assert calcular_costo_promedio(3, 1, 3, 1.00003) == js_round((3 * 1 + 3 * 1.00003) / 6, 4)


# ── valuación ──────────────────────────────────────────────
def P(codigo, stock, costo, **kw):
    return ProductoV(codigo, stock, costo, **kw)


def test_fifo_con_lotes():
    r = valuar_inventario([P("A1", 10, 5)], [LoteV("A1", 6, 100), LoteV("A1", 4, 120)])
    assert r.total == 1080 and r.por_producto[0]["fuente"] == "fifo" and r.por_producto[0]["valor_fifo"] == 1080


def test_sin_lotes_usa_promedio():
    r = valuar_inventario([P("B1", 8, 50)], [])
    assert r.total == 400 and r.por_producto[0]["fuente"] == "promedio"


def test_sin_lotes_ni_costo_queda_en_cero():
    r = valuar_inventario([P("C1", 5, 0)], [])
    assert r.total == 0 and r.por_producto[0]["fuente"] == "sin_valuar" and r.calidad["sin_valuar"] == 1


def test_mezcla():
    r = valuar_inventario([P("A1", 10, 5), P("B1", 8, 50), P("C1", 5, 0)], [LoteV("A1", 10, 100)])
    assert r.total == 1400
    assert (r.calidad["con_fifo"], r.calidad["con_promedio"], r.calidad["sin_valuar"]) == (1, 1, 1)


def test_desincronizado_valua_faltantes_al_promedio():
    r = valuar_inventario([P("X1", 100, 10)], [LoteV("X1", 30, 100)])
    assert r.total == 3000 + 70 * 10 and r.por_producto[0]["desincronizado"] and r.calidad["desincronizados"] == 1


def test_lotes_de_mas_descarta_los_mas_viejos():
    r = valuar_inventario([P("F1", 5, 0)], [LoteV("F1", 10, 100, "2025-01-01"), LoteV("F1", 3, 200, "2025-06-01")])
    assert r.total == 800


def test_por_almacen():
    r = valuar_inventario(
        [P("A", 5, 0, almacen_id="w1", almacen_nombre="Principal", almacen_codigo="P1"),
         P("B", 3, 0, almacen_id="w2", almacen_nombre="Sucursal", almacen_codigo="S1")],
        [LoteV("A", 5, 200), LoteV("B", 3, 100)])
    assert r.total == 1300 and len(r.por_almacen) == 2
    assert {a["id"]: a["valor"] for a in r.por_almacen} == {"w1": 1000, "w2": 300}


def test_sin_almacen_aparte():
    r = valuar_inventario([P("X", 10, 50)], [])
    assert r.por_almacen[0]["id"] == "__sin_almacen__" and r.por_almacen[0]["nombre"] == "Sin almacén asignado"


def test_inventario_vacio():
    r = valuar_inventario([], [])
    assert (r.total, r.total_unidades, r.por_producto, r.por_almacen) == (0, 0, [], [])


def test_misma_funcion_mismo_numero():
    prods, lotes = [P("P1", 10, 50), P("P2", 5, 100)], [LoteV("P1", 10, 80)]
    assert valuar_inventario(prods, lotes).total == valuar_inventario(prods, lotes).total == 1300


# ── proveedores ──────────────────────────────────────────────
@pytest.mark.parametrize("prov", ["MERCADO LIBRE", "YNTER INDUSTRIAL", "EDINTOR", "OTRO"])
def test_restringidos_solo_con_permiso(prov):
    assert puede_aprobar(prov, True) is True
    assert puede_aprobar(prov, False) is False


@pytest.mark.parametrize("prov", ["TYT DE MARTINI", "ESTACION HOGAR", None])
def test_libres_cualquiera(prov):
    assert puede_aprobar(prov, False) is True


def test_label_proveedor():
    assert label_proveedor("OTRO", "Proveedor X") == "Proveedor X"
    assert label_proveedor("OTRO", " ") == "Otro proveedor"
    assert label_proveedor("MERCADO LIBRE") == "Mercado Libre"
    assert label_proveedor(None) == "—"


# ── email ──────────────────────────────────────────────
BASE = dict(numero="SI-2026-0001", categoria="papeleria", categoria_label="Papelería",
            solicitado_por="juan@empresa.com", fecha_solicitud="18/05/2026 10:30", fecha_limite="25/05/2026",
            observaciones="Para uso de oficina",
            items=[{"descripcion": "Resma A4", "cantidad": 5, "unidad": "paquete", "observaciones": "blanca"},
                   {"descripcion": "Birome azul", "cantidad": 20, "unidad": "unidad"}])


def test_email_asunto():
    t = template_solicitud_insumo(**BASE)
    assert t["subject"].startswith("[INGCO]")
    assert "SI-2026-0001" in t["subject"] and "Papelería" in t["subject"] and "juan@empresa.com" in t["subject"]


def test_email_items_y_fecha_limite():
    t = template_solicitud_insumo(**BASE)
    for x in ("Resma A4", "Birome azul", "paquete", "unidad", "Fecha límite", "25/05/2026"):
        assert x in t["html"]
    assert "Fecha límite" not in template_solicitud_insumo(**{**BASE, "fecha_limite": None})["html"]


def test_email_escapa_html():
    t = template_solicitud_insumo(**{**BASE, "items": [{"descripcion": "<script>alert(1)</script>", "cantidad": 1,
                                                         "unidad": "unidad"}]})
    assert "<script>alert" not in t["html"] and "&lt;script&gt;" in t["html"]


def test_email_texto_plano_y_categoria_sin_label():
    t = template_solicitud_insumo(**BASE)
    assert "- Resma A4 — 5 paquete" in t["text"] and "- Birome azul — 20 unidad" in t["text"]
    assert "papeleria" in template_solicitud_insumo(**{**BASE, "categoria_label": None})["subject"]
