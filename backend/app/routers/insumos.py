"""Insumos: solicitudes (crear, aprobar, comprar, recibir, cerrar, cancelar, editar),
orden interna, pendientes de aprobación y avisos por categoría.

Misma lógica que Vanguard, en dólares: los costos se pueden cargar en pesos y se
convierten (÷ 40) al aceptar. La recepción suma stock UNA sola vez (en el paso a
«recibida»), crea el producto si es nuevo, el movimiento, el lote y el costo.
"""
from __future__ import annotations

import re
import time
from collections import defaultdict, deque
from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..accesos import accesos_de, requiere_modulo, tiene_permiso
from ..auditoria import registrar_auditoria
from ..db import get_db
from ..inv import analisis as A
from ..inv import email as EM
from ..inv import notificaciones as N
from ..inv.costeo import a_usd, calcular_costo_promedio, js_round
from ..inv.proveedores import OTRO, PROVEEDORES, VALORES, es_restringido, label_proveedor, puede_aprobar
from ..models import Usuario, ahora
from ..models_inv import (Almacen, HistorialCosto, InsumoRouting, Movimiento, Producto, SolicitudInsumo,
                          SolicitudItem)
from .stock import _valuar, crear_lote, es_almacen_insumos, registrar_movimiento

router = APIRouter(prefix="/insumos", tags=["insumos"])
ver_insumos = requiere_modulo("insumos")

ESTADOS = ("pendiente", "en_gestion", "comprada", "recibida", "cerrada", "cancelada")
ACTIVOS = ("pendiente", "en_gestion", "comprada")
TRANSICIONES = {"pendiente": ["en_gestion", "cancelada"], "en_gestion": ["comprada", "cancelada"],
                "comprada": ["recibida", "cancelada"], "recibida": ["cerrada"], "cerrada": [], "cancelada": []}
ESTADO_LABEL = {"pendiente": "Pendiente", "en_gestion": "Aprobado", "comprada": "Comprada", "recibida": "Recibida",
                "cerrada": "Cerrada", "cancelada": "Cancelada", "vencida": "Vencida", "por_vencer": "Por vencer"}
PREFIJO_ORDEN = "Orden interna"
RE_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _permiso(db: Session, u: Usuario, permiso: str, msg: str = "No tenés permiso para esta acción"):
    if not tiene_permiso(db, u, permiso):
        raise HTTPException(403, msg)


def _hoy() -> date:
    return datetime.now(EM.TZ_UY).date()


def estado_efectivo(estado: str, fecha_limite: date | None, dias_aviso: int = 3) -> str:
    if estado not in ACTIVOS or not fecha_limite:
        return estado
    diff = (fecha_limite - _hoy()).days
    if diff < 0:
        return "vencida"
    if diff <= dias_aviso:
        return "por_vencer"
    return estado


def item_out(it: SolicitudItem) -> dict:
    return {"id": it.id, "producto_codigo": it.producto_codigo, "descripcion": it.descripcion,
            "cantidad": it.cantidad, "unidad": it.unidad, "observaciones": it.observaciones,
            "cantidad_recibida": it.cantidad_recibida, "es_nuevo": it.es_nuevo, "nuevo_codigo": it.nuevo_codigo,
            "nuevo_stock_minimo": it.nuevo_stock_minimo, "nuevo_categoria": it.nuevo_categoria,
            "costo_estimado": it.costo_estimado}


def solicitud_out(s: SolicitudInsumo, items: list[SolicitudItem]) -> dict:
    ef = estado_efectivo(s.estado, s.fecha_limite)
    return {"id": s.id, "numero": s.numero, "categoria": s.categoria, "proveedor": s.proveedor,
            "proveedor_nombre": s.proveedor_nombre, "proveedor_label": label_proveedor(s.proveedor, s.proveedor_nombre),
            "proveedor_restringido": es_restringido(s.proveedor),
            "solicitado_por": s.solicitado_por, "fecha_solicitud": s.fecha_solicitud.isoformat() if s.fecha_solicitud else None,
            "fecha_limite": s.fecha_limite.isoformat() if s.fecha_limite else None,
            "fecha_ingreso": s.fecha_ingreso.isoformat() if s.fecha_ingreso else None,
            "estado": s.estado, "estado_efectivo": ef, "estado_label": ESTADO_LABEL.get(ef, ef),
            "dias_para_limite": (s.fecha_limite - _hoy()).days if s.fecha_limite else None,
            "estado_motivo": s.estado_motivo, "gestor_asignado": s.gestor_asignado,
            "observaciones": s.observaciones, "modificado_por": s.modificado_por,
            "modificado_at": s.modificado_at.isoformat() if s.modificado_at else None,
            "created_at": s.created_at.isoformat() if s.created_at else None,
            "items": [item_out(i) for i in sorted(items, key=lambda i: i.id or 0)],
            "costo_estimado_total": sum(float(i.costo_estimado or 0) * float(i.cantidad or 0) for i in items)}


def _items_de(db: Session, ids: list[str]) -> dict[str, list[SolicitudItem]]:
    out: dict[str, list[SolicitudItem]] = defaultdict(list)
    if ids:
        for it in db.query(SolicitudItem).filter(SolicitudItem.solicitud_id.in_(ids)).all():
            out[it.solicitud_id].append(it)
    return out


def _solicitud(db: Session, sid: str, bloquear: bool = False) -> SolicitudInsumo:
    q = db.query(SolicitudInsumo).filter(SolicitudInsumo.id == sid)
    if bloquear:
        q = q.with_for_update()
    s = q.first()
    if not s:
        raise HTTPException(404, "Solicitud no encontrada")
    return s


def productos_insumos(db: Session) -> list[Producto]:
    """Productos de los almacenes de insumos (todos si no hay ninguno marcado)."""
    almacenes = db.query(Almacen).filter(Almacen.activo.is_(True)).all()
    ids = {a.id for a in almacenes if es_almacen_insumos(a)}
    q = db.query(Producto).filter(Producto.deleted_at.is_(None))
    if ids:
        q = q.filter(Producto.almacen_id.in_(ids))
    return q.order_by(Producto.descripcion.asc()).limit(3000).all()


# ───────────────────────────── lectura ─────────────────────────────

@router.get("/resumen")
def resumen(db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    acc = accesos_de(db, u)
    prods = productos_insumos(db)
    cats = sorted({p.categoria for p in db.query(Producto.categoria).distinct() if p.categoria}, key=str.lower)
    return {"proveedores": PROVEEDORES, "restringidos": sorted(r for r in VALORES if es_restringido(r)),
            "permisos": [p for p in acc["permisos"] if p.startswith("insumos.")], "admin": acc["admin"],
            "email": u.email, "categorias": cats,
            "productos": [{"codigo": p.codigo, "descripcion": p.descripcion, "stock": p.stock, "unidad": p.unidad,
                           "categoria": p.categoria, "costo_promedio": p.costo_promedio} for p in prods],
            "usuarios": [x.email for x in db.query(Usuario).filter(Usuario.activo.is_(True)).order_by(Usuario.email)]}


@router.get("/solicitudes")
def listar(estado: str | None = None, categoria: str | None = None, limite: int = 200,
           db: Session = Depends(get_db), _=Depends(ver_insumos)):
    q = db.query(SolicitudInsumo)
    if estado:
        q = q.filter(SolicitudInsumo.estado == estado)
    if categoria:
        q = q.filter(SolicitudInsumo.categoria == categoria)
    sols = q.order_by(SolicitudInsumo.created_at.desc()).limit(max(1, min(limite, 500))).all()
    items = _items_de(db, [s.id for s in sols])
    return {"solicitudes": [solicitud_out(s, items.get(s.id, [])) for s in sols]}


@router.get("/analisis")
def analisis(desde: date | None = None, hasta: date | None = None,
             almacen: str | None = Query(default=None, max_length=64),
             categoria: str | None = Query(default=None, max_length=64),
             db: Session = Depends(get_db), _=Depends(ver_insumos)):
    """Análisis de todo el stock (insumos) en el rango elegido, con costo FIFO.

    Rango por defecto: los últimos 30 días. `almacen`: id de almacén o «sin»
    (productos sin almacén). `categoria`: categoría de producto."""
    return _datos_analisis(db, desde, hasta, almacen, categoria)


@router.get("/analisis/reporte")
def analisis_reporte(desde: date | None = None, hasta: date | None = None,
                     almacen: str | None = Query(default=None, max_length=64),
                     categoria: str | None = Query(default=None, max_length=64),
                     formato: str = Query("pdf", pattern="^(pdf|xlsx)$"),
                     db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    """El mismo análisis, como reporte para descargar (PDF o Excel)."""
    from ..inv import reporte_analisis as RA
    datos = _datos_analisis(db, desde, hasta, almacen, categoria)
    nombre_alm = None
    if almacen == "sin":
        nombre_alm = "Sin almacén"
    elif almacen:
        a = db.get(Almacen, almacen)
        nombre_alm = a.nombre if a else None
    info = RA.Info(por=u.nombre or u.email, almacen=nombre_alm, categoria=categoria)
    contenido = RA.pdf(datos, info) if formato == "pdf" else RA.xlsx(datos, info)
    registrar_auditoria(db, u, "insumos", "DESCARGAR_REPORTE_ANALISIS", None, None,
                        {"formato": formato, "desde": datos["rango"]["desde"], "hasta": datos["rango"]["hasta"],
                         "almacen": nombre_alm, "categoria": categoria})
    db.commit()
    medio = "application/pdf" if formato == "pdf" else \
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(contenido, media_type=medio,
                    headers={"Content-Disposition": f'attachment; filename="{RA.nombre_archivo(datos, formato)}"'})


def _datos_analisis(db: Session, desde: date | None, hasta: date | None, almacen: str | None,
                    categoria: str | None) -> dict:
    hoy = _hoy()
    hasta = min(hasta or hoy, hoy)
    desde = desde or (hasta - timedelta(days=29))
    if desde > hasta:
        raise HTTPException(422, "La fecha «desde» tiene que ser anterior a «hasta»")
    if (hasta - desde).days + 1 > A.MAX_DIAS:
        raise HTTPException(422, "El rango puede tener como máximo 10 años")

    alm = {a.id: a for a in db.query(Almacen).all()}
    q = db.query(Producto)
    if almacen == "sin":
        q = q.filter(Producto.almacen_id.is_(None))
    elif almacen:
        q = q.filter(Producto.almacen_id == almacen)
    if categoria:
        q = q.filter(Producto.categoria == categoria)
    prods = q.all()
    codigos = {p.codigo for p in prods}
    movs = [m for m in db.query(Movimiento).order_by(Movimiento.created_at.asc()).all() if m.codigo in codigos]
    out = A.analizar(
        [A.ProdA(p.codigo, p.descripcion, p.categoria, p.almacen_id, int(p.stock or 0), int(p.stock_minimo or 0),
                 float(p.costo_promedio or 0), p.unidad or "unidad", p.deleted_at) for p in prods],
        [A.MovA(m.codigo, m.tipo, int(m.cantidad or 0), float(m.costo_compra) if m.costo_compra is not None else None,
                m.created_at, m.notas, m.usuario_email) for m in movs],
        desde, hasta, EM.TZ_UY, {k: a.nombre for k, a in alm.items()})
    reales = out.pop("_reales")

    # Conciliación con la pantalla de Stock (que valúa con los lotes guardados) cuando el período llega a hoy
    if hasta == hoy:
        oficial = _valuar(db, [p for p in prods if p.deleted_at is None]).total
        out["calidad"]["valor_stock_hoy"] = oficial
        out["calidad"]["diferencia_stock_hoy"] = oficial - out["kpis"]["valor_fin"]

    sols = db.query(SolicitudInsumo).all()
    items = _items_de(db, [s.id for s in sols])
    filas = [{"numero": s.numero, "estado": s.estado, "categoria": s.categoria,
              "proveedor": label_proveedor(s.proveedor, s.proveedor_nombre) if s.proveedor else None,
              "fecha": A._utc(s.fecha_solicitud or s.created_at).astimezone(EM.TZ_UY).date(),
              "fecha_limite": s.fecha_limite, "fecha_ingreso": s.fecha_ingreso,
              "estimado": sum(float(i.cantidad or 0) * float(i.costo_estimado or 0) for i in items.get(s.id, []))}
             for s in sols]
    out["solicitudes"] = A.analizar_solicitudes(filas, desde, hasta, out["rango"]["granularidad"], hoy, reales)

    primero = db.query(func.min(Movimiento.created_at)).scalar()
    out["rango"]["hoy"] = hoy.isoformat()
    out["rango"]["primer_dato"] = (A._utc(primero).astimezone(EM.TZ_UY).date().isoformat() if primero else None)
    out["filtros"] = {"almacen": almacen, "categoria": categoria}
    out["opciones"] = {
        "almacenes": [{"id": a.id, "nombre": a.nombre} for a in sorted(alm.values(), key=lambda a: a.nombre.lower())
                      if a.activo],
        "categorias": sorted({c for (c,) in db.query(Producto.categoria).distinct() if c}, key=str.lower),
    }
    out["resumen"] = A.resumen(out, hoy)
    return out


@router.get("/solicitudes/{sid}")
def detalle(sid: str, db: Session = Depends(get_db), _=Depends(ver_insumos)):
    s = _solicitud(db, sid)
    return {"solicitud": solicitud_out(s, _items_de(db, [s.id]).get(s.id, []))}


@router.get("/solicitudes/{sid}/pdf")
def pdf(sid: str, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    from ..inv.pdf import solicitud_pdf
    s = _solicitud(db, sid)
    items = sorted(_items_de(db, [s.id]).get(s.id, []), key=lambda i: i.id)
    contenido = solicitud_pdf(s, items, u.email)
    registrar_auditoria(db, u, "solicitudes_insumos", "DESCARGAR_PDF", s.numero, None, None)
    db.commit()
    return Response(contenido, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="solicitud_{s.numero}.pdf"'})


# ───────────────────────────── crear ─────────────────────────────

class ItemIn(BaseModel):
    producto_codigo: str | None = Field(default=None, max_length=64)
    descripcion: str = Field(min_length=1, max_length=500)
    cantidad: float = Field(gt=0, le=10_000_000)
    unidad: str = Field(default="unidad", max_length=32)
    observaciones: str | None = Field(default=None, max_length=500)
    es_nuevo: bool = False
    nuevo_codigo: str | None = Field(default=None, max_length=64)
    nuevo_stock_minimo: int | None = Field(default=None, ge=0, le=10_000_000)
    nuevo_categoria: str | None = Field(default=None, max_length=64)
    costo_estimado: float | None = Field(default=None, ge=0, le=1e12)
    moneda: str = "USD"

    @field_validator("descripcion")
    @classmethod
    def _desc(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("La descripción es obligatoria")
        return v


def _emails(lista: list[str]) -> list[str]:
    out = []
    for e in lista:
        e = (e or "").strip().lower()
        if not e:
            continue
        if not RE_EMAIL.match(e) or len(e) > 200:
            raise HTTPException(422, f"Email inválido: {e[:60]}")
        if e not in out:
            out.append(e)
    return out


class NuevaSolicitud(BaseModel):
    categoria: str = Field(min_length=1, max_length=64)
    proveedor: str | None = Field(default=None, max_length=64)
    proveedor_nombre: str | None = Field(default=None, max_length=128)
    fecha_limite: date | None = None
    observaciones: str | None = Field(default=None, max_length=2000)
    emails_notificar: list[str] = Field(default_factory=list, max_length=20)
    items: list[ItemIn] = Field(min_length=1, max_length=100)


class _Limite:
    """30 solicitudes por hora por usuario (como Vanguard)."""

    def __init__(self, maximo=30, ventana=3600):
        self.maximo, self.ventana, self.q = maximo, ventana, defaultdict(deque)

    def permitir(self, clave: str) -> bool:
        q = self.q[clave]
        while q and time.time() - q[0] > self.ventana:
            q.popleft()
        if len(q) >= self.maximo:
            return False
        q.append(time.time())
        return True


limite_crear = _Limite()


def _siguiente_numero(db: Session, anio: int) -> str:
    mayor = 0
    for (num,) in db.query(SolicitudInsumo.numero).filter(SolicitudInsumo.numero.like(f"SI-{anio}-%")):
        m = re.match(r"^SI-\d{4}-(\d+)$", num or "")
        if m:
            mayor = max(mayor, int(m.group(1)))
    return f"SI-{anio}-{mayor + 1:04d}"


def _item_desde(it: ItemIn, sid: str) -> tuple[SolicitudItem, dict]:
    moneda = (it.moneda or "USD").upper()
    if moneda not in ("USD", "UYU"):
        raise HTTPException(422, "Moneda inválida (USD o UYU)")
    costo = a_usd(it.costo_estimado, moneda) if it.costo_estimado is not None else None
    fila = SolicitudItem(
        solicitud_id=sid, producto_codigo=(it.producto_codigo or "").strip().upper() or None,
        descripcion=it.descripcion, cantidad=it.cantidad, unidad=(it.unidad or "unidad").strip() or "unidad",
        observaciones=(it.observaciones or "").strip() or None, es_nuevo=it.es_nuevo,
        nuevo_codigo=((it.nuevo_codigo or "").strip().upper() or None) if it.es_nuevo else None,
        nuevo_stock_minimo=it.nuevo_stock_minimo if it.es_nuevo else None,
        nuevo_categoria=((it.nuevo_categoria or "").strip() or None) if it.es_nuevo else None,
        costo_estimado=costo)
    ingreso = {"costo_estimado_ingresado": it.costo_estimado, "moneda_ingresada": moneda} if it.costo_estimado else {}
    return fila, ingreso


@router.post("/solicitudes")
def crear(d: NuevaSolicitud, tareas: BackgroundTasks, db: Session = Depends(get_db),
          u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.crear")
    if d.proveedor and d.proveedor not in VALORES:
        raise HTTPException(422, "Proveedor inválido")
    destinatarios = _emails(d.emails_notificar)
    if not limite_crear.permitir(u.email):
        raise HTTPException(429, "Demasiadas solicitudes generadas. Probá más tarde.")
    anio = _hoy().year
    s = None
    for intento in range(6):
        numero = _siguiente_numero(db, anio)
        s = SolicitudInsumo(numero=numero, categoria=d.categoria.strip(), proveedor=d.proveedor or None,
                            proveedor_nombre=(d.proveedor_nombre or "").strip() or None if d.proveedor == OTRO else None,
                            solicitado_por=u.email, fecha_solicitud=ahora(), fecha_limite=d.fecha_limite,
                            observaciones=(d.observaciones or "").strip() or None, estado="pendiente")
        try:
            with db.begin_nested():
                db.add(s)
                db.flush()
            break
        except IntegrityError:
            s = None
            time.sleep(0.04 * (intento + 1))
    if not s:
        raise HTTPException(409, "No se pudo numerar la solicitud. Probá de nuevo.")
    ingresos = []
    for it in d.items:
        fila, ingreso = _item_desde(it, s.id)
        db.add(fila)
        ingresos.append(ingreso)
    registrar_auditoria(db, u, "solicitudes_insumos", "CREAR", s.numero, None,
                        {"id": s.id, "categoria": s.categoria, "proveedor": s.proveedor, "items_count": len(d.items),
                         "destinatarios_count": len(destinatarios),
                         "importes_ingresados": [i for i in ingresos if i] or None})
    for email in destinatarios:
        N.crear(db, tipo="solicitud_insumo_creada", severidad="info", titulo=f"Nueva solicitud {s.numero}",
                mensaje=f"{u.email} solicitó insumos. {len(d.items)} items.", entidad_tipo="solicitudes_insumos",
                entidad_id=s.id, entidad_codigo=s.numero, usuario_email=email,
                dedup_key=f"solicitud_insumo:{s.id}:{email}",
                meta={"solicitante": u.email, "fecha_limite": d.fecha_limite.isoformat() if d.fecha_limite else None})
    correo = None
    if destinatarios:
        tpl = EM.template_solicitud_insumo(
            s.numero, s.categoria, u.email, EM.fecha_hora_uy(s.fecha_solicitud),
            [{"descripcion": i.descripcion, "cantidad": i.cantidad, "unidad": i.unidad,
              "observaciones": i.observaciones} for i in d.items],
            fecha_limite=EM.fecha_uy(d.fecha_limite) or None, observaciones=s.observaciones,
            link=EM.link_solicitud(s.id))
        correo = EM.encolar(db, destinatarios, tpl["subject"], tpl["html"], tpl["text"], reply_to=u.email,
                            tags={"evento": "solicitud_insumo", "solicitud": s.numero},
                            entidad_tipo="solicitudes_insumos", entidad_id=s.id, creado_por=u.email)
    db.commit()
    if correo is not None:
        tareas.add_task(EM.enviar_pendientes, [correo.id])
    return {"ok": True, "solicitud": solicitud_out(s, _items_de(db, [s.id]).get(s.id, [])),
            "destinatarios_notificados": len(destinatarios),
            "aviso": None if destinatarios else "Solicitud creada sin destinatarios de email. Quedó como pendiente."}


# ───────────────────────────── cambiar estado ─────────────────────────────

class Recibido(BaseModel):
    item_id: int
    cantidad_recibida: float = Field(ge=0, le=10_000_000)
    costo_unitario: float | None = Field(default=None, ge=0, le=1e12)
    moneda: str = "USD"


class CambioEstado(BaseModel):
    estado: str
    motivo: str | None = Field(default=None, max_length=2000)
    fecha_ingreso: date | None = None
    items_recibidos: list[Recibido] | None = Field(default=None, max_length=100)


@router.patch("/solicitudes/{sid}/estado")
def cambiar_estado(sid: str, d: CambioEstado, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.gestionar")
    if d.estado not in ESTADOS:
        raise HTTPException(422, "Estado inválido")
    s = _solicitud(db, sid, bloquear=True)
    items = _items_de(db, [s.id]).get(s.id, [])
    if s.estado != d.estado and d.estado not in TRANSICIONES.get(s.estado, []):
        raise HTTPException(400, f"Transición inválida: {s.estado} → {d.estado}")
    if s.estado == "pendiente" and d.estado == "en_gestion":
        if not puede_aprobar(s.proveedor, tiene_permiso(db, u, "insumos.aprobar_restringidos")):
            raise HTTPException(403, f"Solo los aprobadores autorizados pueden aprobar solicitudes de "
                                     f"{label_proveedor(s.proveedor, s.proveedor_nombre)}.")
    for ir in d.items_recibidos or []:
        if ir.cantidad_recibida > 0 and ir.cantidad_recibida != int(ir.cantidad_recibida):
            raise HTTPException(422, "La cantidad recibida debe ser un número entero (el stock va en unidades)")
        if (ir.moneda or "USD").upper() not in ("USD", "UYU"):
            raise HTTPException(422, "Moneda inválida (USD o UYU)")

    anterior = s.estado
    s.estado = d.estado
    s.estado_motivo = (d.motivo or "").strip() or None
    s.modificado_por, s.modificado_at = u.email, ahora()
    if d.estado == "en_gestion" and not s.gestor_asignado:
        s.gestor_asignado = u.email
    if d.estado == "recibida":
        s.fecha_ingreso = d.fecha_ingreso or _hoy()

    if d.estado == "recibida" and anterior != "recibida" and d.items_recibidos:
        _recibir(db, u, s, items, d.items_recibidos)

    registrar_auditoria(db, u, "solicitudes_insumos", "CAMBIO_ESTADO", s.numero, {"estado": anterior},
                        {"estado": d.estado, "motivo": d.motivo, "gestor": s.gestor_asignado,
                         "fecha_ingreso": s.fecha_ingreso.isoformat() if d.estado == "recibida" and s.fecha_ingreso else None})
    N.crear(db, tipo="solicitud_insumo_estado", severidad="warning" if d.estado == "cancelada" else "info",
            titulo=f"Solicitud {s.numero}: {ESTADO_LABEL.get(d.estado, d.estado)}",
            mensaje=f'{u.email} cambió el estado de tu solicitud a "{ESTADO_LABEL.get(d.estado, d.estado)}"'
                    f'{f". Motivo: {d.motivo}" if d.motivo else ""}.',
            entidad_tipo="solicitudes_insumos", entidad_id=s.id, entidad_codigo=s.numero,
            usuario_email=s.solicitado_por, dedup_key=f"solicitud_estado:{s.id}:{d.estado}",
            meta={"estado_anterior": anterior, "estado_nuevo": d.estado})
    db.commit()
    return {"ok": True, "estado": d.estado}


def _recibir(db: Session, u: Usuario, s: SolicitudInsumo, items: list[SolicitudItem], recibidos: list[Recibido]):
    """Recepción: cantidad recibida, producto (o alta), movimiento, stock, costo, auditoría y lote."""
    por_id = {i.id: i for i in items}
    for ir in recibidos:
        item = por_id.get(ir.item_id)
        if not item:
            continue
        item.cantidad_recibida = ir.cantidad_recibida
        if not (ir.cantidad_recibida > 0):
            continue                                   # un artículo nuevo recibido en 0 no crea su código
        cant = int(ir.cantidad_recibida)
        codigo = item.producto_codigo or ((item.nuevo_codigo or "").strip().upper() or f"INS-{s.numero}-{item.id}".upper())
        moneda = (ir.moneda or "USD").upper()
        costo = a_usd(ir.costo_unitario, moneda) if (ir.costo_unitario is not None and ir.costo_unitario > 0) else None
        p = db.query(Producto).filter(Producto.codigo == codigo).with_for_update().first()
        if p and p.deleted_at is not None:
            p.deleted_at, p.deleted_por = None, None            # vuelve a estar activo al recibir
        if not p:
            principal = (db.query(Almacen).filter(Almacen.activo.is_(True))
                         .order_by(Almacen.es_principal.desc()).first())
            p = Producto(codigo=codigo, descripcion=item.descripcion or codigo, precio=0,
                         categoria=item.nuevo_categoria or "Insumos", stock=0,
                         stock_minimo=item.nuevo_stock_minimo if item.nuevo_stock_minimo is not None else 5,
                         costo_promedio=0, almacen_id=principal.id if principal else None, creado_por=u.email,
                         creado_at=ahora(), actualizado_por=u.email, actualizado_at=ahora())
            db.add(p)
            db.flush()
            item.producto_codigo = codigo
        stock_prev, costo_prev = int(p.stock or 0), float(p.costo_promedio or 0)
        stock_nuevo = stock_prev + cant
        db.add(Movimiento(producto_id=p.id, codigo=codigo, tipo="entrada", cantidad=cant, costo_compra=costo,
                          notas=f"Ingreso por solicitud de insumo {s.numero}", usuario_email=u.email))
        p.stock = stock_nuevo
        nuevo_costo = costo_prev
        if costo is not None:
            nuevo_costo = js_round(calcular_costo_promedio(stock_prev, costo_prev, cant, costo), 2)
            p.costo_promedio = nuevo_costo
            db.add(HistorialCosto(producto_id=p.id, codigo=codigo, costo_anterior=costo_prev, costo_nuevo=nuevo_costo,
                                  cantidad=cant, fecha=s.fecha_ingreso or _hoy(), usuario=u.email))
        p.actualizado_por, p.actualizado_at = u.email, ahora()
        registrar_auditoria(db, u, "movimientos", "ENTRADA", codigo,
                            {"stock_anterior": stock_prev, "costo_promedio_anterior": costo_prev},
                            {"stock_nuevo": stock_nuevo, "cantidad": cant, "costo_compra": costo,
                             "costo_promedio_nuevo": nuevo_costo, "origen": f"Solicitud de insumos {s.numero}",
                             **({"costo_ingresado": ir.costo_unitario, "moneda_ingresada": moneda} if costo else {})})
        crear_lote(db, codigo, cant, costo if costo is not None else costo_prev, u.email, f"Solicitud {s.numero}")


# ───────────────────────────── editar ─────────────────────────────

class ItemEdit(ItemIn):
    id: int


class EdicionSolicitud(BaseModel):
    categoria: str | None = Field(default=None, min_length=1, max_length=64)
    proveedor: str | None = Field(default=None, max_length=64)
    proveedor_nombre: str | None = Field(default=None, max_length=128)
    fecha_limite: date | None = None
    observaciones: str | None = Field(default=None, max_length=2000)
    items: list[ItemEdit] | None = Field(default=None, max_length=100)


@router.put("/solicitudes/{sid}")
def editar(sid: str, d: EdicionSolicitud, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.editar", "No tenés permiso para editar solicitudes.")
    s = _solicitud(db, sid, bloquear=True)
    if s.estado != "pendiente":
        raise HTTPException(400, f'No se puede editar una solicitud en estado "{ESTADO_LABEL.get(s.estado, s.estado)}". '
                                 "Solo se edita antes de aprobar.")
    items = _items_de(db, [s.id]).get(s.id, [])
    antes = {"proveedor": s.proveedor, "categoria": s.categoria,
             "fecha_limite": s.fecha_limite.isoformat() if s.fecha_limite else None,
             "items": [{"id": i.id, "descripcion": i.descripcion, "cantidad": i.cantidad} for i in items]}
    dado = d.model_dump(exclude_unset=True)
    if "proveedor" in dado:
        if d.proveedor and d.proveedor not in VALORES:
            raise HTTPException(422, "Proveedor inválido")
        s.proveedor = d.proveedor or None
        s.proveedor_nombre = ((d.proveedor_nombre or "").strip() or None) if d.proveedor == OTRO else None
    if "categoria" in dado and d.categoria:
        s.categoria = d.categoria.strip()
    if "fecha_limite" in dado:
        s.fecha_limite = d.fecha_limite
    if "observaciones" in dado:
        s.observaciones = (d.observaciones or "").strip() or None
    por_id = {i.id: i for i in items}
    for it in d.items or []:
        fila = por_id.get(it.id)
        if not fila:
            continue
        nuevo, _ = _item_desde(it, s.id)
        for campo in ("producto_codigo", "descripcion", "cantidad", "unidad", "observaciones", "costo_estimado",
                      "es_nuevo", "nuevo_codigo", "nuevo_stock_minimo", "nuevo_categoria"):
            setattr(fila, campo, getattr(nuevo, campo))
    s.modificado_por, s.modificado_at = u.email, ahora()
    registrar_auditoria(db, u, "solicitudes_insumos", "EDITAR", s.numero, antes,
                        {"proveedor": s.proveedor, "categoria": s.categoria,
                         "fecha_limite": s.fecha_limite.isoformat() if s.fecha_limite else None,
                         "items": [it.model_dump() for it in d.items] if d.items else None})
    db.commit()
    return {"ok": True}


# ───────────────────────────── orden interna ─────────────────────────────

class OrdenInterna(BaseModel):
    codigo: str = Field(min_length=1, max_length=64)
    cantidad: int = Field(gt=0, le=10_000_000)
    comentario: str | None = Field(default=None, max_length=500)


@router.get("/orden-interna")
def ordenes_recientes(db: Session = Depends(get_db), _=Depends(ver_insumos)):
    movs = (db.query(Movimiento).filter(Movimiento.tipo == "salida", Movimiento.notas.ilike(f"{PREFIJO_ORDEN}%"))
            .order_by(Movimiento.created_at.desc()).limit(20).all())
    desc = {p.codigo: p.descripcion for p in db.query(Producto).filter(Producto.codigo.in_({m.codigo for m in movs}))}
    return [{"id": m.id, "codigo": m.codigo, "descripcion": desc.get(m.codigo), "cantidad": m.cantidad,
             "notas": m.notas, "usuario": m.usuario_email, "fecha": m.created_at.isoformat()} for m in movs]


@router.post("/orden-interna")
def orden_interna(d: OrdenInterna, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.orden_interna")
    codigo = d.codigo.strip().upper()
    validos = {p.codigo for p in productos_insumos(db)}
    if codigo not in validos:
        raise HTTPException(422, "El producto no es un insumo")
    p = db.query(Producto).filter(Producto.codigo == codigo, Producto.deleted_at.is_(None)).with_for_update().first()
    if not p:
        raise HTTPException(404, "Producto no encontrado")
    if d.cantidad > (p.stock or 0):
        raise HTTPException(422, f"No hay stock suficiente (hay {p.stock or 0})")
    comentario = (d.comentario or "").strip()
    registrar_movimiento(db, u.email, p, "salida", d.cantidad, None,
                         f"{PREFIJO_ORDEN} · {comentario}" if comentario else PREFIJO_ORDEN)
    db.commit()
    return {"ok": True, "stock": p.stock}


# ───────────────────────────── avisos por categoría ─────────────────────────────

class RoutingIn(BaseModel):
    categoria: str = Field(min_length=1, max_length=64)
    categoria_label: str | None = Field(default=None, max_length=128)
    gestor_emails: list[str] = Field(default_factory=list, max_length=20)
    referente_emails: list[str] = Field(default_factory=list, max_length=20)
    activa: bool = True


def routing_out(r: InsumoRouting) -> dict:
    return {"id": r.id, "categoria": r.categoria, "categoria_label": r.categoria_label or r.categoria,
            "gestor_emails": r.gestor_emails or [], "referente_emails": r.referente_emails or [], "activa": r.activa}


@router.get("/routing")
def routing(db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.configurar")
    return [routing_out(r) for r in db.query(InsumoRouting).order_by(InsumoRouting.categoria).all()]


@router.post("/routing")
def guardar_routing(d: RoutingIn, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.configurar")
    gest, ref = _emails(d.gestor_emails), _emails(d.referente_emails)
    r = db.query(InsumoRouting).filter(func.lower(InsumoRouting.categoria) == d.categoria.strip().lower()).first()
    antes = routing_out(r) if r else None
    if not r:
        r = InsumoRouting(categoria=d.categoria.strip())
        db.add(r)
    r.categoria_label = (d.categoria_label or "").strip() or d.categoria.strip()
    r.gestor_emails, r.referente_emails, r.activa = gest, ref, d.activa
    db.flush()
    registrar_auditoria(db, u, "insumos_routing", "CONFIGURAR", r.categoria, antes,
                        {"categoria": r.categoria, "gestores_count": len(gest), "referentes_count": len(ref)})
    db.commit()
    return routing_out(r)


@router.delete("/routing/{rid}")
def desactivar_routing(rid: int, db: Session = Depends(get_db), u: Usuario = Depends(ver_insumos)):
    _permiso(db, u, "insumos.configurar")
    r = db.get(InsumoRouting, rid)
    if not r:
        raise HTTPException(404, "No encontrado")
    r.activa = False
    registrar_auditoria(db, u, "insumos_routing", "DESACTIVAR", r.categoria, {"activa": True}, {"activa": False})
    db.commit()
    return {"ok": True}


# ───────────────────────────── aviso diario de vencimientos ─────────────────────────────

DIAS_AVISO_PREVIO = 5
HITOS_AVISO = {5, 3, 2, 1, 0}


def revisar_vencimientos(db: Session) -> dict:
    """Idempotente: avisos «por vencer» en los hitos 5/3/2/1/0 días y «vencida» (1 email por solicitud)."""
    hoy = _hoy()
    sols = (db.query(SolicitudInsumo).filter(SolicitudInsumo.estado.in_(ACTIVOS),
                                             SolicitudInsumo.fecha_limite.isnot(None),
                                             SolicitudInsumo.fecha_limite <= hoy + timedelta(days=DIAS_AVISO_PREVIO))
            .all())
    items = _items_de(db, [s.id for s in sols])
    rutas = {r.categoria: r for r in db.query(InsumoRouting).all()}
    por_vencer = vencidas = mails = 0
    correos = []
    from ..models_inv import EmailOutbox
    for s in sols:
        r = rutas.get(s.categoria)
        gestores = list(r.gestor_emails or []) if r else []
        referentes = list(r.referente_emails or []) if r else []
        etiqueta = (r.categoria_label if r else None) or s.categoria
        destinos = list(dict.fromkeys([s.solicitado_por, *gestores, *referentes]))
        dias = (s.fecha_limite - hoy).days
        if dias < 0:
            vencidas += 1
            for email in destinos:
                N.crear(db, tipo="solicitud_insumo_estado", severidad="error", titulo=f"Solicitud {s.numero} VENCIDA",
                        mensaje=f'La solicitud "{s.numero}" ({etiqueta}) venció el {EM.fecha_uy(s.fecha_limite)}.',
                        entidad_tipo="solicitudes_insumos", entidad_id=s.id, entidad_codigo=s.numero,
                        usuario_email=email, dedup_key=f"solicitud_vencida:{s.id}:{email}:{hoy.isoformat()}",
                        meta={"estado": s.estado, "fecha_limite": s.fecha_limite.isoformat()})
            if gestores or referentes:
                ya = (db.query(EmailOutbox.id).filter(EmailOutbox.entidad_tipo == "solicitudes_insumos",
                                                      EmailOutbox.entidad_id == s.id,
                                                      EmailOutbox.subject.like("%VENCIDA%")).first())
                if not ya:
                    tpl = EM.template_solicitud_insumo(
                        s.numero, s.categoria, s.solicitado_por, EM.fecha_hora_uy(s.fecha_solicitud),
                        [{"descripcion": i.descripcion, "cantidad": i.cantidad, "unidad": i.unidad,
                          "observaciones": i.observaciones} for i in items.get(s.id, [])],
                        categoria_label=etiqueta, fecha_limite=EM.fecha_uy(s.fecha_limite),
                        observaciones=s.observaciones, link=EM.link_solicitud(s.id), titulo="Solicitud vencida")
                    correos.append(EM.encolar(
                        db, gestores or referentes, f"{EM.ASUNTO} [VENCIDA] Solicitud {s.numero} — {etiqueta}",
                        tpl["html"], f"SOLICITUD VENCIDA\n\n{tpl['text']}", cc=referentes if gestores else None,
                        tags={"evento": "solicitud_vencida", "solicitud": s.numero},
                        entidad_tipo="solicitudes_insumos", entidad_id=s.id, creado_por="aviso-diario"))
                    mails += 1
        elif dias in HITOS_AVISO:
            por_vencer += 1
            cuando = "vence hoy" if dias == 0 else f"vence en {dias} {'día' if dias == 1 else 'días'}"
            for email in destinos:
                N.crear(db, tipo="solicitud_insumo_estado", severidad="error" if dias <= 1 else "warning",
                        titulo=f"Solicitud {s.numero} {'vence hoy' if dias == 0 else 'por vencer'}",
                        mensaje=f'La solicitud "{s.numero}" {cuando} ({EM.fecha_uy(s.fecha_limite)}). Estado: '
                                f'{"sin aprobar" if s.estado == "pendiente" else ESTADO_LABEL.get(s.estado, s.estado)}.',
                        entidad_tipo="solicitudes_insumos", entidad_id=s.id, entidad_codigo=s.numero,
                        usuario_email=email, dedup_key=f"solicitud_porvencer:{s.id}:{email}:{dias}",
                        meta={"estado": s.estado, "fecha_limite": s.fecha_limite.isoformat(), "dias_restantes": dias})
    registrar_auditoria(db, "aviso-diario", "solicitudes_insumos", "AVISO_DIARIO", None, None,
                        {"revisadas": len(sols), "por_vencer": por_vencer, "vencidas": vencidas, "mails": mails})
    db.commit()
    return {"ok": True, "revisadas": len(sols), "por_vencer": por_vencer, "vencidas": vencidas,
            "mails_encolados": mails, "_ids": [c.id for c in correos]}
