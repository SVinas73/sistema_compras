"""Stock: productos, movimientos (con lotes FIFO), almacenes, importación/exportación.

Misma lógica que Vanguard, en dólares. Los importes se pueden cargar en pesos
(moneda "UYU"): se convierten a dólares (÷ 40) antes de guardar, y la auditoría
registra lo que se cargó y en qué moneda.
"""
from __future__ import annotations

import csv
import io
import re
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from ..accesos import requiere_modulo, tiene_permiso
from ..auditoria import registrar_auditoria
from ..db import get_db
from ..inv.costeo import LoteV, ProductoV, a_usd, calcular_costo_promedio, valuar_inventario
from ..models import Usuario, ahora
from ..models_inv import (Almacen, HistorialCosto, HistorialPrecio, Lote, Movimiento, Producto, Ubicacion,
                          UbicacionStock)

router = APIRouter(prefix="/stock", tags=["stock"])
ver_stock = requiere_modulo("stock")

CATEGORIAS_BASE = ["Estación de Servicio", "Ferretería", "Edintor", "Papelería", "Oficina", "Embalaje"]
RE_CODIGO = re.compile(r"^[A-Za-z0-9\-_.]+$")
MONEDAS = ("USD", "UYU")


def _permiso(db: Session, u: Usuario, permiso: str):
    if not tiene_permiso(db, u, permiso):
        raise HTTPException(403, "No tenés permiso para esta acción")


def _moneda(m: str | None) -> str:
    m = (m or "USD").upper()
    if m not in MONEDAS:
        raise HTTPException(422, "Moneda inválida (USD o UYU)")
    return m


def es_almacen_insumos(a: Almacen | None) -> bool:
    return bool(a) and (bool(a.es_insumos) or "insumo" in (a.nombre or "").lower())


def _producto(db: Session, codigo: str, bloquear: bool = False) -> Producto:
    q = db.query(Producto).filter(Producto.codigo == codigo.strip().upper(), Producto.deleted_at.is_(None))
    if bloquear:
        q = q.with_for_update()
    p = q.first()
    if not p:
        raise HTTPException(404, "Producto no encontrado")
    return p


def snapshot(p: Producto) -> dict:
    return {"id": p.id, "codigo": p.codigo, "descripcion": p.descripcion, "precio": p.precio,
            "categoria": p.categoria, "unidad": p.unidad, "stock": p.stock, "stock_minimo": p.stock_minimo,
            "costo_promedio": p.costo_promedio, "almacen_id": p.almacen_id}


def crear_lote(db: Session, codigo: str, cantidad: int, costo: float, usuario: str | None, notas: str | None):
    db.add(Lote(codigo=codigo, cantidad_inicial=cantidad, cantidad_disponible=cantidad,
                costo_unitario=costo or 0, fecha_compra=ahora(), usuario=usuario, notas=notas))


def consumir_lotes(db: Session, codigo: str, cantidad: int, costo_promedio: float = 0.0) -> float:
    """Salida: descuenta de los lotes más viejos primero (FIFO) y devuelve lo que
    costaron esas unidades (cada una al precio de su lote; las que no tienen lote,
    al costo promedio)."""
    resto = cantidad
    costo = 0.0
    lotes = (db.query(Lote).filter(Lote.codigo == codigo, Lote.cantidad_disponible > 0)
             .order_by(Lote.fecha_compra.asc(), Lote.created_at.asc()).all())
    for l in lotes:
        if resto <= 0:
            break
        quita = min(resto, l.cantidad_disponible)
        l.cantidad_disponible -= quita
        costo += quita * float(l.costo_unitario or 0)
        resto -= quita
    return costo + max(0, resto) * float(costo_promedio or 0)


def registrar_movimiento(db: Session, usuario: str, p: Producto, tipo: str, cantidad: int,
                         costo_usd: float | None, notas: str | None, extra_audit: dict | None = None) -> Movimiento:
    """Entrada o salida con su lote, su costo promedio y su auditoría (como el «+/−» de Vanguard)."""
    stock_ant = int(p.stock or 0)
    costo_ant = float(p.costo_promedio or 0)
    costo = costo_usd if (tipo == "entrada" and costo_usd and costo_usd > 0) else None
    if tipo == "entrada":
        # Sin costo informado, el lote entra al promedio vigente (no a 0).
        crear_lote(db, p.codigo, cantidad, costo if costo is not None else costo_ant, usuario, notas or None)
        p.stock = stock_ant + cantidad
        p.costo_promedio = calcular_costo_promedio(stock_ant, costo_ant, cantidad, costo)
    else:
        costo_fifo = consumir_lotes(db, p.codigo, min(cantidad, stock_ant), costo_ant)
        extra_audit = {**(extra_audit or {}), "costo_salida_fifo": round(costo_fifo, 6)}
        p.stock = max(0, stock_ant - cantidad)
    p.actualizado_por, p.actualizado_at = usuario, ahora()
    mov = Movimiento(producto_id=p.id, codigo=p.codigo, tipo=tipo, cantidad=cantidad, costo_compra=costo,
                     notas=notas or None, usuario_email=usuario)
    db.add(mov)
    registrar_auditoria(db, usuario, "movimientos", tipo.upper(), p.codigo,
                        {"stock_anterior": stock_ant, "costo_promedio_anterior": costo_ant},
                        {"stock_nuevo": p.stock, "cantidad": cantidad, "costo_compra": costo,
                         "costo_promedio_nuevo": p.costo_promedio, "notas": notas or None, **(extra_audit or {})})
    return mov


# ───────────────────────────── lectura ─────────────────────────────

def _ultimas_compras(db: Session) -> dict[str, float]:
    filas = (db.query(Movimiento.codigo, Movimiento.costo_compra)
             .filter(Movimiento.tipo == "entrada", Movimiento.costo_compra > 0)
             .order_by(Movimiento.created_at.desc()).all())
    out: dict[str, float] = {}
    for cod, costo in filas:
        out.setdefault(cod, float(costo))
    return out


def _ubicaciones(db: Session) -> dict[str, str]:
    out: dict[str, str] = {}
    for us in db.query(UbicacionStock).order_by(UbicacionStock.created_at.asc()).all():
        out.setdefault(us.producto_codigo, us.ubicacion_codigo or "")
    return out


def _almacenes(db: Session, solo_activos: bool = True) -> list[Almacen]:
    q = db.query(Almacen)
    if solo_activos:
        q = q.filter(Almacen.activo.is_(True))
    return q.order_by(Almacen.es_principal.desc(), Almacen.nombre.asc()).all()


def almacen_out(a: Almacen) -> dict:
    return {"id": a.id, "codigo": a.codigo, "nombre": a.nombre, "direccion": a.direccion, "ciudad": a.ciudad,
            "telefono": a.telefono, "responsable": a.responsable, "es_principal": a.es_principal,
            "activo": a.activo, "es_insumos": es_almacen_insumos(a), "marcado_insumos": bool(a.es_insumos)}


def producto_out(p: Producto, alm: dict[str, Almacen], ultimas: dict[str, float], ubic: dict[str, str],
                 valor: float | None = None) -> dict:
    a = alm.get(p.almacen_id) if p.almacen_id else None
    return {"id": p.id, "codigo": p.codigo, "descripcion": p.descripcion, "categoria": p.categoria,
            "unidad": p.unidad, "precio": p.precio, "stock": p.stock, "stock_minimo": p.stock_minimo,
            "stock_reservado": p.stock_reservado, "costo_promedio": p.costo_promedio,
            "ultima_compra": ultimas.get(p.codigo), "ubicacion": ubic.get(p.codigo),
            "almacen_id": p.almacen_id, "almacen": a.nombre if a else None,
            "es_insumo": es_almacen_insumos(a), "critico": (p.stock or 0) <= (p.stock_minimo or 0),
            "valor": valor, "actualizado_at": p.actualizado_at.isoformat() if p.actualizado_at else None,
            "actualizado_por": p.actualizado_por}


def _valuar(db: Session, prods: list[Producto]):
    """Valuación FIFO: cada unidad al precio del lote en que entró (con promedio si no tiene lote)."""
    alm = {a.id: a for a in _almacenes(db, solo_activos=False)}
    codigos = {p.codigo for p in prods}
    lotes = [l for l in db.query(Lote).filter(Lote.cantidad_disponible > 0).all() if l.codigo in codigos]
    return valuar_inventario(
        [ProductoV(p.codigo, p.stock or 0, p.costo_promedio or 0, p.stock_minimo or 0, p.categoria, p.almacen_id,
                   alm[p.almacen_id].nombre if p.almacen_id in alm else None,
                   alm[p.almacen_id].codigo if p.almacen_id in alm else None) for p in prods],
        [LoteV(l.codigo, l.cantidad_disponible, l.costo_unitario or 0,
               l.fecha_compra.isoformat() if l.fecha_compra else None) for l in lotes])


@router.get("/resumen")
def resumen(db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    """Todo lo que necesita la pantalla de Stock: almacenes, productos, KPIs y valuación."""
    almacenes = _almacenes(db, solo_activos=False)
    alm = {a.id: a for a in almacenes}
    prods = (db.query(Producto).filter(Producto.deleted_at.is_(None)).order_by(Producto.codigo.asc()).all())
    val = _valuar(db, prods)
    valores = {f["codigo"]: f["valor"] for f in val.por_producto}
    ultimas, ubic = _ultimas_compras(db), _ubicaciones(db)
    cats = sorted({p.categoria for p in prods if p.categoria} | set(CATEGORIAS_BASE), key=str.lower)
    from ..accesos import accesos_de
    return {
        "almacenes": [almacen_out(a) for a in almacenes if a.activo],
        "productos": [producto_out(p, alm, ultimas, ubic, valores.get(p.codigo)) for p in prods],
        "categorias": cats,
        "kpis": {"productos": len(prods), "valor": val.total, "unidades": val.total_unidades,
                 "criticos": sum(1 for p in prods if (p.stock or 0) <= (p.stock_minimo or 0))},
        "valuacion": {"por_almacen": val.por_almacen, "por_categoria": val.por_categoria, "calidad": val.calidad},
        "permisos": [p for p in accesos_de(db, u)["permisos"] if p.startswith("stock.")],
    }


@router.get("/productos/{codigo}/historial")
def historial(codigo: str, db: Session = Depends(get_db), _=Depends(ver_stock)):
    """Cambios de costo + movimientos (más nuevo primero) y la evolución del precio de compra."""
    p = db.query(Producto).filter(Producto.codigo == codigo.strip().upper()).first()
    if not p:
        raise HTTPException(404, "Producto no encontrado")
    costos = db.query(HistorialCosto).filter(HistorialCosto.codigo == p.codigo).limit(200).all()
    movs = (db.query(Movimiento).filter(Movimiento.codigo == p.codigo)
            .order_by(Movimiento.created_at.desc()).limit(500).all())
    eventos = [{"id": f"c-{h.id}", "tipo": "costo", "fecha": (h.fecha.isoformat() if h.fecha else
                                                               h.created_at.isoformat()),
                "costo_anterior": h.costo_anterior, "costo_nuevo": h.costo_nuevo,
                "numero_factura": h.numero_factura, "usuario": h.usuario} for h in costos]
    eventos += [{"id": f"m-{m.id}", "tipo": "movimiento", "fecha": m.created_at.isoformat(), "mov_tipo": m.tipo,
                 "cantidad": m.cantidad, "costo_unitario": m.costo_compra, "notas": m.notas,
                 "usuario": m.usuario_email} for m in movs]
    eventos.sort(key=lambda e: e["fecha"], reverse=True)
    compras = sorted(((m.created_at.isoformat(), float(m.costo_compra)) for m in movs
                      if m.tipo == "entrada" and (m.costo_compra or 0) > 0), reverse=True)
    ultima = compras[0][1] if compras else None
    anterior = compras[1][1] if len(compras) > 1 else None
    lotes = (db.query(Lote).filter(Lote.codigo == p.codigo).order_by(Lote.fecha_compra.desc()).limit(100).all())
    fifo = _valuar(db, [p]).por_producto[0]
    return {"producto": {"codigo": p.codigo, "descripcion": p.descripcion, "costo_promedio": p.costo_promedio,
                         "stock": p.stock, "valor_fifo": fifo["valor"], "fuente_valor": fifo["fuente"]},
            "eventos": eventos,
            "compras": [{"fecha": f, "costo": c} for f, c in compras],
            "ultima": ultima, "anterior": anterior,
            "variacion": ((ultima - anterior) / anterior * 100) if (ultima is not None and anterior) else None,
            "minimo": min((c for _, c in compras), default=None), "maximo": max((c for _, c in compras), default=None),
            "lotes": [{"id": l.id, "fecha": l.fecha_compra.isoformat() if l.fecha_compra else None,
                       "cantidad_inicial": l.cantidad_inicial, "cantidad_disponible": l.cantidad_disponible,
                       "costo_unitario": l.costo_unitario, "notas": l.notas} for l in lotes]}


@router.get("/movimientos")
def movimientos(codigo: str | None = None, limite: int = 200, db: Session = Depends(get_db), _=Depends(ver_stock)):
    q = db.query(Movimiento)
    if codigo:
        q = q.filter(Movimiento.codigo == codigo.strip().upper())
    filas = q.order_by(Movimiento.created_at.desc()).limit(max(1, min(limite, 1000))).all()
    return [{"id": m.id, "codigo": m.codigo, "tipo": m.tipo, "cantidad": m.cantidad, "costo_compra": m.costo_compra,
             "notas": m.notas, "usuario": m.usuario_email, "fecha": m.created_at.isoformat()} for m in filas]


@router.get("/ubicaciones")
def ubicaciones(db: Session = Depends(get_db), _=Depends(ver_stock)):
    filas = db.query(Ubicacion).filter(Ubicacion.activo.is_(True)).order_by(Ubicacion.codigo.asc()).all()
    return [{"id": x.id, "codigo": x.codigo, "codigo_completo": x.codigo_completo or x.codigo, "estado": x.estado}
            for x in filas]


# ───────────────────────────── productos ─────────────────────────────

class NuevoProducto(BaseModel):
    codigo: str = Field(min_length=1, max_length=50)
    descripcion: str = Field(min_length=1, max_length=500)
    categoria: str = Field(min_length=1, max_length=64)
    unidad: str = Field(default="unidad", max_length=32)
    stock_minimo: int | None = Field(default=None, ge=0, le=10_000_000)
    almacen_id: str | None = None
    stock_inicial: int = Field(default=0, ge=0, le=10_000_000)
    costo: float | None = Field(default=None, ge=0, le=1e12)       # precio de compra (unitario o del pack)
    moneda: str = "USD"
    compra_por_pack: bool = False
    unidades_por_pack: int | None = Field(default=None, ge=0, le=1_000_000)
    ubicacion_id: str | None = None
    comentarios: str | None = Field(default=None, max_length=2000)

    @field_validator("codigo")
    @classmethod
    def _cod(cls, v: str) -> str:
        v = v.strip().upper()
        if not RE_CODIGO.match(v):
            raise ValueError("El código solo puede tener letras, números, guiones, puntos y guiones bajos")
        return v


@router.post("/productos")
def crear_producto(d: NuevoProducto, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.crear")
    moneda = _moneda(d.moneda)
    if db.query(Producto).filter(Producto.codigo == d.codigo).first():
        raise HTTPException(409, f"Ya existe un producto con el código {d.codigo}")
    almacenes = _almacenes(db)
    alm_id = d.almacen_id or next((a.id for a in almacenes if "insumo" not in (a.nombre or "").lower()), None)
    alm = db.get(Almacen, alm_id) if alm_id else None
    if alm_id and not alm:
        raise HTTPException(422, "Almacén inválido")
    precio_compra = d.costo or 0
    costo_moneda = (precio_compra / d.unidades_por_pack) if (d.compra_por_pack and d.unidades_por_pack) else precio_compra
    costo = a_usd(costo_moneda, moneda) or 0
    comentarios = (d.comentarios or "").strip()
    p = Producto(codigo=d.codigo, descripcion=d.descripcion.strip(), precio=0, categoria=d.categoria.strip(),
                 unidad=(d.unidad or "unidad").strip() or "unidad", stock=0,
                 stock_minimo=d.stock_minimo if d.stock_minimo is not None else 10,
                 costo_promedio=costo if costo > 0 else 0, almacen_id=alm_id, creado_por=u.email,
                 creado_at=ahora(), actualizado_por=u.email, actualizado_at=ahora())
    db.add(p)
    db.flush()
    if d.stock_inicial > 0:
        nota = f"Alta del producto · {comentarios}" if comentarios else "Stock inicial al crear producto"
        db.add(Movimiento(producto_id=p.id, codigo=p.codigo, tipo="entrada", cantidad=d.stock_inicial,
                          costo_compra=costo if costo > 0 else None, notas=nota, usuario_email=u.email))
        p.stock = d.stock_inicial
        crear_lote(db, p.codigo, d.stock_inicial, costo if costo > 0 else 0, u.email, "Stock inicial al crear producto")
        if d.ubicacion_id and not es_almacen_insumos(alm):
            ub = db.get(Ubicacion, d.ubicacion_id)
            if ub:
                db.add(UbicacionStock(ubicacion_id=ub.id, ubicacion_codigo=ub.codigo_completo or ub.codigo,
                                      producto_codigo=p.codigo, cantidad=d.stock_inicial))
                ub.estado = "ocupada"
    elif comentarios:
        db.add(Movimiento(producto_id=p.id, codigo=p.codigo, tipo="ajuste", cantidad=0,
                          notas=f"Alta del producto · {comentarios}", usuario_email=u.email))
    registrar_auditoria(db, u, "productos", "CREAR", p.codigo, None,
                        {**snapshot(p), "stock_inicial": d.stock_inicial, "costo_inicial": costo if costo > 0 else None,
                         "costo_ingresado": d.costo, "moneda_ingresada": moneda,
                         "compra_por_pack": d.compra_por_pack, "unidades_por_pack": d.unidades_por_pack,
                         "observaciones": comentarios or None})
    db.commit()
    return {"ok": True, "codigo": p.codigo}


class CambioProducto(BaseModel):
    descripcion: str | None = Field(default=None, min_length=1, max_length=500)
    categoria: str | None = Field(default=None, min_length=1, max_length=64)
    unidad: str | None = Field(default=None, max_length=32)
    stock_minimo: int | None = Field(default=None, ge=0, le=10_000_000)
    almacen_id: str | None = None
    precio: float | None = Field(default=None, ge=0, le=1e12)
    costo_promedio: float | None = Field(default=None, ge=0, le=1e12)
    moneda: str = "USD"                                              # de precio y costo
    stock: int | None = Field(default=None, ge=0, le=10_000_000)


@router.patch("/productos/{codigo}")
def editar_producto(codigo: str, d: CambioProducto, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.editar")
    if d.stock is not None:
        _permiso(db, u, "stock.ajustar")
    moneda = _moneda(d.moneda)
    p = _producto(db, codigo, bloquear=True)
    antes = snapshot(p)
    cambios = d.model_dump(exclude_unset=True, exclude={"moneda"})
    if "almacen_id" in cambios and d.almacen_id and not db.get(Almacen, d.almacen_id):
        raise HTTPException(422, "Almacén inválido")
    if d.precio is not None:
        precio = a_usd(d.precio, moneda)
        if p.precio != precio:
            db.add(HistorialPrecio(codigo=p.codigo, precio_anterior=p.precio, precio_nuevo=precio, usuario=u.email,
                                   motivo="Actualización manual"))
        p.precio = precio
    if d.costo_promedio is not None:
        p.costo_promedio = a_usd(d.costo_promedio, moneda)
    for campo in ("descripcion", "categoria", "unidad", "stock_minimo"):
        if campo in cambios and cambios[campo] is not None:
            setattr(p, campo, cambios[campo].strip() if isinstance(cambios[campo], str) else cambios[campo])
    if "almacen_id" in cambios:
        p.almacen_id = d.almacen_id or None
    if d.stock is not None and d.stock != (p.stock or 0):
        anterior = int(p.stock or 0)
        dif = d.stock - anterior
        db.add(Movimiento(producto_id=p.id, codigo=p.codigo, tipo="ajuste", cantidad=abs(dif),
                          notas=f"Ajuste manual: stock {anterior} → {d.stock}", usuario_email=u.email))
        if dif > 0:
            crear_lote(db, p.codigo, dif, p.costo_promedio or 0, u.email, "Ajuste manual")
        else:
            consumir_lotes(db, p.codigo, -dif)
        p.stock = d.stock
    p.actualizado_por, p.actualizado_at = u.email, ahora()
    despues = {**snapshot(p)}
    if d.precio is not None or d.costo_promedio is not None:
        despues.update({"importe_ingresado": {"precio": d.precio, "costo_promedio": d.costo_promedio},
                        "moneda_ingresada": moneda})
    registrar_auditoria(db, u, "productos", "ACTUALIZAR", p.codigo, antes, despues)
    db.commit()
    return {"ok": True}


@router.delete("/productos/{codigo}")
def borrar_producto(codigo: str, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    """Baja lógica: el producto deja de verse pero su historia queda."""
    _permiso(db, u, "stock.borrar")
    p = _producto(db, codigo)
    antes = snapshot(p)
    p.deleted_at, p.deleted_por = ahora(), u.email
    registrar_auditoria(db, u, "productos", "ELIMINAR", p.codigo, antes, None)
    db.commit()
    return {"ok": True}


class Masivo(BaseModel):
    codigos: list[str] = Field(min_length=1, max_length=5000)
    categoria: str | None = Field(default=None, min_length=1, max_length=64)
    stock_minimo: int | None = Field(default=None, ge=0, le=10_000_000)


@router.post("/masivo")
def cambio_masivo(d: Masivo, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.editar")
    if (d.categoria is None) == (d.stock_minimo is None):
        raise HTTPException(422, "Indicá categoría o stock mínimo")
    codigos = sorted({c.strip().upper() for c in d.codigos if c.strip()})
    prods = db.query(Producto).filter(Producto.codigo.in_(codigos), Producto.deleted_at.is_(None)).all()
    for p in prods:
        if d.categoria is not None:
            p.categoria = d.categoria.strip()
        else:
            p.stock_minimo = d.stock_minimo
        p.actualizado_por, p.actualizado_at = u.email, ahora()
    hechos = [p.codigo for p in prods]
    if d.categoria is not None:
        registrar_auditoria(db, u, "productos", "CAMBIO_MASIVO_CATEGORIA", None,
                            {"codigos": hechos, "cantidad": len(hechos)}, {"categoria": d.categoria, "codigos": hechos})
    else:
        registrar_auditoria(db, u, "productos", "CAMBIO_MASIVO_STOCK_MINIMO", None,
                            {"codigos": hechos, "cantidad": len(hechos)}, {"stock_minimo": d.stock_minimo, "codigos": hechos})
    db.commit()
    return {"ok": True, "actualizados": len(hechos)}


# ───────────────────────────── movimientos ─────────────────────────────

class NuevoMovimiento(BaseModel):
    codigo: str = Field(min_length=1, max_length=64)
    tipo: str
    cantidad: int = Field(gt=0, le=10_000_000)
    costo: float | None = Field(default=None, ge=0, le=1e12)
    moneda: str = "USD"
    factura: str | None = Field(default=None, max_length=80)
    notas: str | None = Field(default=None, max_length=1000)


@router.post("/movimientos")
def nuevo_movimiento(d: NuevoMovimiento, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    if d.tipo not in ("entrada", "salida"):
        raise HTTPException(422, "Tipo inválido (entrada o salida)")
    _permiso(db, u, "stock.entradas" if d.tipo == "entrada" else "stock.salidas")
    moneda = _moneda(d.moneda)
    p = _producto(db, d.codigo, bloquear=True)
    notas = (d.notas or "").strip()
    if d.factura and d.factura.strip():
        notas = f"{notas} | Factura: {d.factura.strip()}" if notas else f"Factura: {d.factura.strip()}"
    costo = a_usd(d.costo, moneda) if d.tipo == "entrada" and d.costo else None
    extra = {"costo_ingresado": d.costo, "moneda_ingresada": moneda} if costo else {}
    registrar_movimiento(db, u.email, p, d.tipo, d.cantidad, costo, notas, extra)
    db.commit()
    return {"ok": True, "stock": p.stock, "costo_promedio": p.costo_promedio}


# ───────────────────────────── almacenes ─────────────────────────────

class AlmacenIn(BaseModel):
    codigo: str | None = Field(default=None, min_length=1, max_length=50)
    nombre: str = Field(min_length=1, max_length=120)
    direccion: str | None = Field(default=None, max_length=300)
    ciudad: str | None = Field(default=None, max_length=120)
    telefono: str | None = Field(default=None, max_length=60)
    responsable: str | None = Field(default=None, max_length=120)
    es_principal: bool = False


@router.get("/almacenes")
def listar_almacenes(db: Session = Depends(get_db), _=Depends(ver_stock)):
    return [almacen_out(a) for a in _almacenes(db)]


@router.post("/almacenes")
def crear_almacen(d: AlmacenIn, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.almacenes")
    codigo = (d.codigo or "").strip().upper()
    if not codigo:
        raise HTTPException(422, "Falta el código")
    if db.query(Almacen).filter(Almacen.codigo == codigo).first():
        raise HTTPException(409, "Ya existe un almacén con ese código")
    a = Almacen(codigo=codigo, nombre=d.nombre.strip(), direccion=d.direccion, ciudad=d.ciudad,
                telefono=d.telefono, responsable=d.responsable, es_principal=d.es_principal, activo=True)
    db.add(a)
    db.flush()
    registrar_auditoria(db, u, "almacenes", "CREAR", a.codigo, None, almacen_out(a))
    db.commit()
    return almacen_out(a)


@router.patch("/almacenes/{aid}")
def editar_almacen(aid: str, d: AlmacenIn, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.almacenes")
    a = db.get(Almacen, aid)
    if not a:
        raise HTTPException(404, "Almacén no encontrado")
    antes = almacen_out(a)
    a.nombre, a.direccion, a.ciudad = d.nombre.strip(), d.direccion, d.ciudad   # el código no cambia
    a.telefono, a.responsable, a.es_principal = d.telefono, d.responsable, d.es_principal
    registrar_auditoria(db, u, "almacenes", "ACTUALIZAR", a.codigo, antes, almacen_out(a))
    db.commit()
    return almacen_out(a)


@router.post("/almacenes/{aid}/desactivar")
def desactivar_almacen(aid: str, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.almacenes")
    a = db.get(Almacen, aid)
    if not a:
        raise HTTPException(404, "Almacén no encontrado")
    a.activo = False
    registrar_auditoria(db, u, "almacenes", "DESACTIVAR", a.codigo, {"activo": True}, {"activo": False})
    db.commit()
    return {"ok": True}


class MarcaInsumos(BaseModel):
    es_insumos: bool


@router.post("/almacenes/{aid}/insumos")
def marcar_insumos(aid: str, d: MarcaInsumos, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    _permiso(db, u, "stock.almacenes")
    a = db.get(Almacen, aid)
    if not a:
        raise HTTPException(404, "Almacén no encontrado")
    a.es_insumos = d.es_insumos
    registrar_auditoria(db, u, "almacenes", "MARCAR_INSUMOS" if d.es_insumos else "DESMARCAR_INSUMOS", a.codigo,
                        None, {"es_insumos": d.es_insumos, "almacen": a.nombre})
    db.commit()
    return almacen_out(a)


# ───────────────────────────── CSV ─────────────────────────────

ALIAS = {
    "codigo": ["codigo", "code", "sku", "id", "producto_id", "product_id"],
    "descripcion": ["descripcion", "description", "nombre", "name", "producto", "product"],
    "precio": ["precio", "price", "precio_venta", "sale_price", "pvp"],
    "categoria": ["categoria", "category", "tipo", "type", "grupo", "group"],
    "stock": ["stock", "cantidad", "quantity", "qty", "inventario", "inventory"],
    "stock_minimo": ["stock_minimo", "min_stock", "minimo", "minimum", "reorder_point"],
    "costo": ["costo", "cost", "precio_compra", "purchase_price", "costo_unitario"],
}
PLANTILLA = ("codigo;descripcion;precio;categoria;stock;stock_minimo;costo\n"
             "PROD-001;Producto de ejemplo;100.00;General;50;10;80.00\n"
             "PROD-002;Otro producto;250.50;Herramientas;25;5;200.00\n")
MAX_CSV = 5 * 1024 * 1024


def parse_numero(v) -> float | None:
    """Acepta «1234.56», «1234,56» y «1.234,56»."""
    s = re.sub(r"\s", "", str(v if v is not None else ""))
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".", 1)
    elif "," in s:
        s = s.replace(",", ".", 1)
    m = re.match(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def leer_csv(texto: str) -> tuple[list[str], list[dict]]:
    lineas = [l for l in texto.replace("\r\n", "\n").replace("\r", "\n").split("\n") if l.strip()]
    if len(lineas) < 2:
        raise HTTPException(422, "El archivo debe tener al menos una fila de encabezados y una de datos")
    sep = ";" if ";" in lineas[0] else ","
    lector = csv.reader(lineas, delimiter=sep)
    cab = [h.strip().lower().replace('"', "") for h in next(lector)]
    filas = []
    for i, vals in enumerate(lector):
        fila = {"_fila": i + 2}
        for j, h in enumerate(cab):
            fila[h] = (vals[j] if j < len(vals) else "").strip().replace('"', "")
        if any(v for k, v in fila.items() if k != "_fila"):
            filas.append(fila)
    return cab, filas


def mapear(cab: list[str]) -> dict[str, str]:
    return {campo: next(h for h in cab if h in alias) for campo, alias in ALIAS.items() if any(h in alias for h in cab)}


@router.get("/plantilla.csv")
def plantilla(_=Depends(ver_stock)):
    return Response(PLANTILLA, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="plantilla_productos.csv"'})


@router.post("/importar")
async def importar(archivo: UploadFile = File(...), aplicar: bool = Form(False), moneda: str = Form("USD"),
                   db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    """Sin `aplicar`, devuelve la vista previa. Con `aplicar`, importa: actualiza solo
    las columnas que trae el archivo y crea los productos nuevos."""
    _permiso(db, u, "stock.crear")
    _permiso(db, u, "stock.editar")
    moneda = _moneda(moneda)
    crudo = await archivo.read(MAX_CSV + 1)
    if len(crudo) > MAX_CSV:
        raise HTTPException(413, "El archivo supera 5 MB")
    try:
        texto = crudo.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = crudo.decode("latin-1")
    cab, filas = leer_csv(texto)
    mapa = mapear(cab)
    if "codigo" not in mapa or "descripcion" not in mapa:
        raise HTTPException(422, 'El CSV debe tener al menos columnas de "codigo" y "descripcion"')
    filas = [f for f in filas if (f.get(mapa["codigo"]) or "").strip()]
    if not aplicar:
        existentes = {c for (c,) in db.query(Producto.codigo).filter(
            Producto.codigo.in_([f[mapa["codigo"]].strip().upper() for f in filas]))}
        return {"columnas": cab, "mapeo": mapa, "total": len(filas),
                "nuevos": sum(1 for f in filas if f[mapa["codigo"]].strip().upper() not in existentes),
                "vista": filas[:10]}

    res = {"total": len(filas), "ok": 0, "errores": []}
    for f in filas:
        celda = lambda campo: f.get(mapa[campo]) if campo in mapa else None  # noqa: E731
        codigo = (f.get(mapa["codigo"]) or "").strip().upper()
        descripcion = (f.get(mapa["descripcion"]) or "").strip()
        if not codigo or not descripcion:
            res["errores"].append({"fila": f["_fila"], "error": "Código o descripción vacío"})
            continue
        if len(codigo) > 64 or len(descripcion) > 500:
            res["errores"].append({"fila": f["_fila"], "error": "Código o descripción demasiado largos"})
            continue
        precio = parse_numero(celda("precio"))
        precio = a_usd(precio, moneda) if precio is not None else None
        categoria = (celda("categoria") or "").strip()[:64] or None
        stock_csv = parse_numero(celda("stock"))
        min_csv = parse_numero(celda("stock_minimo"))
        costo = parse_numero(celda("costo"))
        costo = a_usd(costo, moneda) if costo is not None else None
        try:
            with db.begin_nested():
                p = db.query(Producto).filter(Producto.codigo == codigo).first()
                if p and p.deleted_at is None:
                    antes = snapshot(p)
                    p.descripcion = descripcion
                    if precio is not None:
                        p.precio = precio
                    if categoria:
                        p.categoria = categoria
                    nuevo_stock = max(0, int(round(stock_csv))) if stock_csv is not None else None
                    if min_csv is not None:
                        p.stock_minimo = max(0, int(round(min_csv)))
                    if costo is not None:
                        p.costo_promedio = costo
                    anterior = int(p.stock or 0)
                    if nuevo_stock is not None and nuevo_stock != anterior:
                        dif = nuevo_stock - anterior
                        db.add(Movimiento(producto_id=p.id, codigo=codigo, tipo="ajuste", cantidad=abs(dif),
                                          notas=f"Importación CSV: stock {anterior} → {nuevo_stock}", usuario_email=u.email))
                        if dif > 0:
                            crear_lote(db, codigo, dif, costo if costo is not None else (p.costo_promedio or 0),
                                       u.email, "Importación CSV")
                        p.stock = nuevo_stock
                    p.actualizado_por, p.actualizado_at = u.email, ahora()
                    registrar_auditoria(db, u, "productos", "ACTUALIZAR", codigo, antes,
                                        {**snapshot(p), "origen": "Importación CSV", "moneda_ingresada": moneda})
                elif p:
                    raise ValueError("El código pertenece a un producto eliminado")
                else:
                    p = Producto(codigo=codigo, descripcion=descripcion, precio=precio or 0,
                                 categoria=categoria or "General", stock=0,
                                 stock_minimo=max(0, int(round(min_csv))) if min_csv is not None else 10,
                                 costo_promedio=costo or 0, creado_por=u.email, creado_at=ahora(),
                                 actualizado_por=u.email, actualizado_at=ahora())
                    db.add(p)
                    db.flush()
                    inicial = max(0, int(round(stock_csv))) if stock_csv is not None else 0
                    if inicial > 0:
                        db.add(Movimiento(producto_id=p.id, codigo=codigo, tipo="entrada", cantidad=inicial,
                                          costo_compra=costo, notas="Stock inicial por importación CSV",
                                          usuario_email=u.email))
                        p.stock = inicial
                        crear_lote(db, codigo, inicial, costo or 0, u.email, "Importación CSV")
                    registrar_auditoria(db, u, "productos", "CREAR", codigo, None,
                                        {**snapshot(p), "origen": "Importación CSV", "moneda_ingresada": moneda})
            res["ok"] += 1
        except Exception as e:
            res["errores"].append({"fila": f["_fila"], "error": str(e)[:200]})
    db.commit()
    return res


@router.get("/exportar.csv")
def exportar(almacen: str | None = None, db: Session = Depends(get_db), u: Usuario = Depends(ver_stock)):
    alm = {a.id: a for a in _almacenes(db, solo_activos=False)}
    q = db.query(Producto).filter(Producto.deleted_at.is_(None))
    if almacen == "sin":
        q = q.filter(Producto.almacen_id.is_(None))
    elif almacen:
        q = q.filter(Producto.almacen_id == almacen)
    ultimas = _ultimas_compras(db)
    prods = q.order_by(Producto.codigo.asc()).all()
    valores = {f["codigo"]: f for f in _valuar(db, prods).por_producto}
    out = io.StringIO()
    w = csv.writer(out, delimiter=";")
    w.writerow(["Código", "Descripción", "Categoría", "Almacén", "Costo promedio (US$)", "Última compra (US$)",
                "Stock", "Stock Mínimo", "Valor en stock FIFO (US$)", "Costo unitario FIFO (US$)"])

    def n(v):
        return "" if v is None else f"{float(v):.2f}".replace(".", ",")
    total = 0.0
    for p in prods:
        a = alm.get(p.almacen_id)
        v = valores.get(p.codigo, {}).get("valor") or 0.0
        total += v
        w.writerow([_seguro(p.codigo), _seguro(p.descripcion), _seguro(p.categoria), _seguro(a.nombre if a else ""),
                    n(p.costo_promedio), n(ultimas.get(p.codigo)), p.stock, p.stock_minimo,
                    n(v), n(v / p.stock) if (p.stock or 0) > 0 else ""])
    w.writerow(["TOTAL", "", "", "", "", "", sum(p.stock or 0 for p in prods), "", n(total), ""])
    registrar_auditoria(db, u, "productos", "EXPORTAR_CSV", None, None, {"almacen": almacen or "todos"})
    db.commit()
    nombre = f"stock_{date.today().isoformat()}.csv"
    return Response("﻿" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


def _seguro(v) -> str:
    """Evita fórmulas al abrir el CSV en Excel (=, +, -, @)."""
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@") else s
