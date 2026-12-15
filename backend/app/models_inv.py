"""Tablas de los módulos Stock e Insumos, permisos por usuario y auditoría.

Vienen de Vanguard con solo las columnas que usan estos dos módulos. Todos los
importes están en DÓLARES (los pesos se convirtieron ÷ 40 al migrar y lo que se
carga en pesos se convierte al guardar).
"""
from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (JSON, Boolean, Date, DateTime, ForeignKey, Index, Integer, Numeric,
                        String, Text)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base
from .models import ahora


def nuevo_id() -> str:
    return str(uuid.uuid4())


# Importes: precisión suficiente para que ÷ 40 sea exacto (sin redondeos).
MONTO = Numeric(20, 8, asdecimal=False)


# ───────────────────────── Permisos por usuario ─────────────────────────

class UsuarioAcceso(Base):
    """Módulos que ve cada usuario y acciones que puede hacer en ellos.
    Los administradores ven y pueden todo, tengan o no fila acá."""
    __tablename__ = "usuario_accesos"
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True)
    modulos: Mapped[list] = mapped_column(JSON, default=list)
    permisos: Mapped[list] = mapped_column(JSON, default=list)
    actualizado: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)
    actualizado_por: Mapped[str | None] = mapped_column(String(200), nullable=True)


# ───────────────────────── Auditoría (Stock, Insumos y sistema) ─────────────────────────

class Auditoria(Base):
    """Cada operación con fecha, hora, usuario y el antes/después."""
    __tablename__ = "auditoria"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    tabla: Mapped[str] = mapped_column(String(60), index=True)
    accion: Mapped[str] = mapped_column(String(60))
    codigo: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    datos_anteriores: Mapped[dict | list | None] = mapped_column(JSON, nullable=True)
    datos_nuevos: Mapped[dict | list | None] = mapped_column(JSON, nullable=True)
    usuario_email: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, index=True)
    ip: Mapped[str | None] = mapped_column(String(80), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    # Cadena de hash de Vanguard (se conserva tal cual en los registros migrados).
    hash_actual: Mapped[str | None] = mapped_column(String(128), nullable=True)
    hash_previo: Mapped[str | None] = mapped_column(String(128), nullable=True)


# ───────────────────────── Stock ─────────────────────────

class Almacen(Base):
    __tablename__ = "almacenes"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    codigo: Mapped[str] = mapped_column(String(50), unique=True)
    nombre: Mapped[str] = mapped_column(String(120))
    direccion: Mapped[str | None] = mapped_column(Text, nullable=True)
    ciudad: Mapped[str | None] = mapped_column(String(120), nullable=True)
    telefono: Mapped[str | None] = mapped_column(String(60), nullable=True)
    responsable: Mapped[str | None] = mapped_column(String(120), nullable=True)
    es_principal: Mapped[bool] = mapped_column(Boolean, default=False)
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    es_insumos: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class Producto(Base):
    __tablename__ = "productos"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    codigo: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    descripcion: Mapped[str] = mapped_column(Text)
    precio: Mapped[float] = mapped_column(MONTO, default=0)
    categoria: Mapped[str] = mapped_column(String(64))
    unidad: Mapped[str] = mapped_column(String(32), default="unidad")
    stock: Mapped[int] = mapped_column(Integer, default=0)
    stock_minimo: Mapped[int] = mapped_column(Integer, default=5)
    stock_reservado: Mapped[int] = mapped_column(Integer, default=0)
    costo_promedio: Mapped[float] = mapped_column(MONTO, default=0)
    almacen_id: Mapped[str | None] = mapped_column(ForeignKey("almacenes.id"), nullable=True, index=True)
    creado_por: Mapped[str | None] = mapped_column(String(200), nullable=True)
    creado_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=ahora, nullable=True)
    actualizado_por: Mapped[str | None] = mapped_column(String(200), nullable=True)
    actualizado_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=ahora, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    deleted_por: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)


class Movimiento(Base):
    __tablename__ = "movimientos"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    producto_id: Mapped[str | None] = mapped_column(ForeignKey("productos.id"), nullable=True, index=True)
    codigo: Mapped[str] = mapped_column(String(64), index=True)
    tipo: Mapped[str] = mapped_column(String(10))  # entrada | salida | ajuste
    cantidad: Mapped[int] = mapped_column(Integer)
    costo_compra: Mapped[float | None] = mapped_column(MONTO, nullable=True)
    notas: Mapped[str | None] = mapped_column(Text, nullable=True)
    usuario_email: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, index=True)


class Lote(Base):
    __tablename__ = "lotes"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    codigo: Mapped[str] = mapped_column(ForeignKey("productos.codigo"), index=True)
    cantidad_inicial: Mapped[int] = mapped_column(Integer)
    cantidad_disponible: Mapped[int] = mapped_column(Integer)
    costo_unitario: Mapped[float] = mapped_column(MONTO)
    fecha_compra: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    usuario: Mapped[str | None] = mapped_column(String(200), nullable=True)
    notas: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class HistorialCosto(Base):
    __tablename__ = "historial_costos"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    producto_id: Mapped[str | None] = mapped_column(ForeignKey("productos.id"), nullable=True)
    codigo: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    costo_anterior: Mapped[float | None] = mapped_column(MONTO, nullable=True)
    costo_nuevo: Mapped[float | None] = mapped_column(MONTO, nullable=True)
    cantidad: Mapped[int | None] = mapped_column(Integer, default=0, nullable=True)
    numero_factura: Mapped[str | None] = mapped_column(String(80), nullable=True)
    fecha: Mapped[date | None] = mapped_column(Date, nullable=True)
    usuario: Mapped[str | None] = mapped_column(String(200), nullable=True)
    motivo: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class HistorialPrecio(Base):
    __tablename__ = "historial_precios"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    codigo: Mapped[str] = mapped_column(ForeignKey("productos.codigo"), index=True)
    precio_anterior: Mapped[float | None] = mapped_column(MONTO, nullable=True)
    precio_nuevo: Mapped[float] = mapped_column(MONTO)
    usuario: Mapped[str | None] = mapped_column(String(200), nullable=True)
    motivo: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class Ubicacion(Base):
    """Ubicaciones físicas del depósito (para la columna «Ubicación»)."""
    __tablename__ = "ubicaciones"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    codigo: Mapped[str] = mapped_column(String(60), unique=True)
    codigo_completo: Mapped[str | None] = mapped_column(String(120), nullable=True)
    estado: Mapped[str] = mapped_column(String(30), default="disponible")
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class UbicacionStock(Base):
    __tablename__ = "ubicaciones_stock"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    ubicacion_id: Mapped[str] = mapped_column(ForeignKey("ubicaciones.id"), index=True)
    ubicacion_codigo: Mapped[str | None] = mapped_column(String(120), nullable=True)
    producto_codigo: Mapped[str] = mapped_column(ForeignKey("productos.codigo"), index=True)
    cantidad: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


# ───────────────────────── Insumos ─────────────────────────

class SolicitudInsumo(Base):
    __tablename__ = "solicitudes_insumos"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    numero: Mapped[str] = mapped_column(String(30), unique=True)
    categoria: Mapped[str] = mapped_column(String(64))
    proveedor: Mapped[str | None] = mapped_column(String(64), nullable=True)
    proveedor_nombre: Mapped[str | None] = mapped_column(String(128), nullable=True)
    solicitado_por: Mapped[str] = mapped_column(String(200))
    fecha_solicitud: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    fecha_limite: Mapped[date | None] = mapped_column(Date, nullable=True)
    fecha_ingreso: Mapped[date | None] = mapped_column(Date, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), default="pendiente", index=True)
    estado_motivo: Mapped[str | None] = mapped_column(Text, nullable=True)
    gestor_asignado: Mapped[str | None] = mapped_column(String(200), nullable=True)
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    modificado_por: Mapped[str | None] = mapped_column(String(200), nullable=True)
    modificado_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)


class SolicitudItem(Base):
    __tablename__ = "solicitudes_insumos_items"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    solicitud_id: Mapped[str] = mapped_column(ForeignKey("solicitudes_insumos.id", ondelete="CASCADE"), index=True)
    producto_codigo: Mapped[str | None] = mapped_column(String(64), nullable=True)
    descripcion: Mapped[str] = mapped_column(Text)
    cantidad: Mapped[float] = mapped_column(Numeric(12, 3, asdecimal=False))
    unidad: Mapped[str] = mapped_column(String(32), default="unidad")
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    cantidad_recibida: Mapped[float | None] = mapped_column(Numeric(12, 3, asdecimal=False), nullable=True)
    es_nuevo: Mapped[bool] = mapped_column(Boolean, default=False)
    nuevo_codigo: Mapped[str | None] = mapped_column(String(64), nullable=True)
    nuevo_stock_minimo: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nuevo_categoria: Mapped[str | None] = mapped_column(String(64), nullable=True)
    costo_estimado: Mapped[float | None] = mapped_column(MONTO, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class InsumoRouting(Base):
    """Gestores y referentes por categoría (los usa el aviso diario de vencimientos)."""
    __tablename__ = "insumos_routing"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    categoria: Mapped[str] = mapped_column(String(64), unique=True)
    categoria_label: Mapped[str | None] = mapped_column(String(128), nullable=True)
    gestor_emails: Mapped[list] = mapped_column(JSON, default=list)
    referente_emails: Mapped[list] = mapped_column(JSON, default=list)
    activa: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)


class EmailOutbox(Base):
    """Todo email que el sistema envía (o intenta) queda registrado acá."""
    __tablename__ = "email_outbox"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    to_emails: Mapped[list] = mapped_column(JSON, default=list)
    cc_emails: Mapped[list | None] = mapped_column(JSON, nullable=True)
    reply_to: Mapped[str | None] = mapped_column(String(200), nullable=True)
    subject: Mapped[str] = mapped_column(Text)
    body_html: Mapped[str | None] = mapped_column(Text, nullable=True)
    body_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    entidad_tipo: Mapped[str | None] = mapped_column(String(60), nullable=True)
    entidad_id: Mapped[str | None] = mapped_column(String(60), nullable=True, index=True)
    estado: Mapped[str] = mapped_column(String(20), default="pendiente")
    proveedor: Mapped[str | None] = mapped_column(String(30), nullable=True)
    proveedor_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    intentos: Mapped[int] = mapped_column(Integer, default=0)
    ultimo_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    enviado_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    creado_por: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)


class Notificacion(Base):
    """Avisos de Insumos para la campana (por usuario)."""
    __tablename__ = "notificaciones"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=nuevo_id)
    tipo: Mapped[str] = mapped_column(String(60))
    severidad: Mapped[str] = mapped_column(String(20), default="info")
    titulo: Mapped[str] = mapped_column(Text)
    mensaje: Mapped[str] = mapped_column(Text)
    entidad_tipo: Mapped[str | None] = mapped_column(String(60), nullable=True)
    entidad_id: Mapped[str | None] = mapped_column(String(60), nullable=True)
    entidad_codigo: Mapped[str | None] = mapped_column(String(60), nullable=True)
    usuario_email: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    leida: Mapped[bool] = mapped_column(Boolean, default=False)
    leida_por: Mapped[list] = mapped_column(JSON, default=list)
    descartada: Mapped[bool] = mapped_column(Boolean, default=False)
    descartada_por: Mapped[list] = mapped_column(JSON, default=list)
    dedup_key: Mapped[str | None] = mapped_column(String(300), nullable=True, index=True)
    meta: Mapped[dict | None] = mapped_column("metadata", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, index=True)
    resuelta_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


Index("ix_movimientos_codigo_fecha", Movimiento.codigo, Movimiento.created_at)
Index("ix_lotes_codigo_fecha", Lote.codigo, Lote.fecha_compra)
