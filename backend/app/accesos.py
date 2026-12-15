"""Qué módulos ve cada usuario y qué acciones puede hacer.

  compras   Compra de Repuestos (todo lo que ya existía)
  stock     Stock
  insumos   Insumos (solicitudes, orden interna, pendientes de aprobación)

Los administradores ven y pueden todo. Un usuario sin fila en
`usuario_accesos` ve solo Compra de Repuestos (como hasta ahora).
"""
from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from .db import get_db
from .deps import usuario_actual
from .models import Usuario
from .models_inv import UsuarioAcceso

MODULOS = {
    "compras": "Compra de Repuestos",
    "stock": "Stock",
    "insumos": "Insumos",
}

PERMISOS = {
    "stock.crear": ("stock", "Crear productos e importar planillas"),
    "stock.editar": ("stock", "Editar productos y cambios masivos"),
    "stock.borrar": ("stock", "Eliminar productos"),
    "stock.entradas": ("stock", "Registrar entradas"),
    "stock.salidas": ("stock", "Registrar salidas"),
    "stock.ajustar": ("stock", "Corregir el stock a mano"),
    "stock.almacenes": ("stock", "Administrar almacenes"),
    "insumos.crear": ("insumos", "Crear solicitudes"),
    "insumos.gestionar": ("insumos", "Aprobar, comprar, recibir y cancelar solicitudes"),
    "insumos.aprobar_restringidos": ("insumos", "Aprobar compras a Mercado Libre, Ynter, Edintor y Otro"),
    "insumos.editar": ("insumos", "Editar solicitudes pendientes"),
    "insumos.orden_interna": ("insumos", "Registrar órdenes internas"),
    "insumos.configurar": ("insumos", "Configurar avisos por categoría"),
}

SIN_FILA = {"modulos": ["compras"], "permisos": []}


def accesos_de(db: Session, u: Usuario) -> dict:
    """{"admin", "modulos", "permisos"} del usuario (se calcula una vez por request)."""
    cache = getattr(u, "_accesos_cache", None)
    if cache is not None:
        return cache
    if u.rol == "admin":
        out = {"admin": True, "modulos": list(MODULOS), "permisos": list(PERMISOS)}
    else:
        fila = db.get(UsuarioAcceso, u.id)
        base = {"modulos": fila.modulos or [], "permisos": fila.permisos or []} if fila else SIN_FILA
        modulos = [m for m in MODULOS if m in base["modulos"]]
        permisos = [p for p in PERMISOS if p in base["permisos"] and PERMISOS[p][0] in modulos]
        out = {"admin": False, "modulos": modulos, "permisos": permisos}
    try:
        u._accesos_cache = out
    except Exception:
        pass
    return out


def ve_modulo(db: Session, u: Usuario, modulo: str) -> bool:
    return modulo in accesos_de(db, u)["modulos"]


def tiene_permiso(db: Session, u: Usuario, permiso: str) -> bool:
    return permiso in accesos_de(db, u)["permisos"]


def requiere_modulo(modulo: str):
    def _dep(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)) -> Usuario:
        if not ve_modulo(db, u, modulo):
            raise HTTPException(403, f"No tenés acceso a {MODULOS[modulo]}")
        return u
    return _dep


def requiere_permiso(permiso: str):
    def _dep(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)) -> Usuario:
        if not tiene_permiso(db, u, permiso):
            raise HTTPException(403, "No tenés permiso para esta acción")
        return u
    return _dep


def limpiar(modulos: list[str], permisos: list[str]) -> tuple[list[str], list[str]]:
    """Normaliza lo que manda el administrador: solo claves conocidas, sin repetidos,
    y ningún permiso de un módulo que el usuario no ve."""
    mods = [m for m in MODULOS if m in set(modulos)]
    perms = [p for p in PERMISOS if p in set(permisos) and PERMISOS[p][0] in mods]
    return mods, perms


def usuarios_con_modulo(db: Session, modulo: str) -> list[Usuario]:
    """Usuarios activos que ven un módulo (para repartir avisos)."""
    return [u for u in db.query(Usuario).filter(Usuario.activo.is_(True)).all() if ve_modulo(db, u, modulo)]


def usuarios_con_permiso(db: Session, permiso: str) -> list[Usuario]:
    return [u for u in db.query(Usuario).filter(Usuario.activo.is_(True)).all() if tiene_permiso(db, u, permiso)]
