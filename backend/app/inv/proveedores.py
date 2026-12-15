"""Proveedores de las solicitudes de insumos y quién puede aprobarlas.

Mercado Libre, Ynter Industrial, Edintor y «Otro proveedor» solo los aprueba
quien tenga el permiso `insumos.aprobar_restringidos` (los administradores lo
tienen siempre). TyT De Martini y Estación Hogar los aprueba cualquiera que
gestione solicitudes.
"""
PROVEEDORES = [
    {"value": "TYT DE MARTINI", "label": "TyT De Martini"},
    {"value": "YNTER INDUSTRIAL", "label": "Ynter Industrial"},
    {"value": "MERCADO LIBRE", "label": "Mercado Libre"},
    {"value": "EDINTOR", "label": "Edintor"},
    {"value": "ESTACION HOGAR", "label": "Estación Hogar"},
    {"value": "OTRO", "label": "Otro proveedor"},
]
VALORES = {p["value"] for p in PROVEEDORES}
OTRO = "OTRO"
RESTRINGIDOS = {"MERCADO LIBRE", "YNTER INDUSTRIAL", "EDINTOR", "OTRO"}


def es_restringido(proveedor: str | None) -> bool:
    return bool(proveedor) and proveedor in RESTRINGIDOS


def puede_aprobar(proveedor: str | None, tiene_permiso_restringidos: bool) -> bool:
    return not es_restringido(proveedor) or tiene_permiso_restringidos


def label_proveedor(proveedor: str | None, nombre: str | None = None) -> str:
    if not proveedor:
        return "—"
    if proveedor == OTRO:
        return (nombre or "").strip() or "Otro proveedor"
    return next((p["label"] for p in PROVEEDORES if p["value"] == proveedor), proveedor)
