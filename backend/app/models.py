from datetime import datetime, timezone

from sqlalchemy import (JSON, Boolean, DateTime, Float, ForeignKey, Integer,
                        LargeBinary, String, Text, UniqueConstraint)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def ahora():
    return datetime.now(timezone.utc)


ROLES = ("admin", "comprador", "lector")
TIPOS_ARCHIVO = ("ventas", "maestro", "historico", "taller", "compras_herramientas", "pedidos")


class Usuario(Base):
    __tablename__ = "usuarios"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    nombre: Mapped[str] = mapped_column(String(120))
    rol: Mapped[str] = mapped_column(String(20), default="lector")
    password_hash: Mapped[str] = mapped_column(String(300))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    ultimo_acceso: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Archivo(Base):
    __tablename__ = "archivos"
    id: Mapped[int] = mapped_column(primary_key=True)
    tipo: Mapped[str] = mapped_column(String(40), index=True)
    nombre: Mapped[str] = mapped_column(String(300))
    ruta: Mapped[str] = mapped_column(String(500))
    bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    subido_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    subido: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    resumen: Mapped[dict] = mapped_column(JSON, default=dict)


class Corrida(Base):
    __tablename__ = "corridas"
    id: Mapped[int] = mapped_column(primary_key=True)
    estado: Mapped[str] = mapped_column(String(20), default="pendiente", index=True)
    fase: Mapped[str] = mapped_column(String(40), default="")
    progreso: Mapped[float] = mapped_column(Float, default=0.0)
    mensaje: Mapped[str] = mapped_column(String(300), default="")
    iniciada_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    creada: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    inicio: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    fin: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    datos_hasta: Mapped[str | None] = mapped_column(String(10), nullable=True)
    resumen: Mapped[dict] = mapped_column(JSON, default=dict)
    metricas: Mapped[dict] = mapped_column(JSON, default=dict)
    archivos: Mapped[list] = mapped_column(JSON, default=list)
    pid: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Últimas líneas del registro (también cuando corre en GitHub Actions)
    log: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Última señal de vida del proceso que la ejecuta
    actualizada: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Ajuste(Base):
    """Decisión del comprador sobre una línea de la orden."""
    __tablename__ = "ajustes"
    __table_args__ = (UniqueConstraint("corrida_id", "cod"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    corrida_id: Mapped[int] = mapped_column(ForeignKey("corridas.id", ondelete="CASCADE"), index=True)
    cod: Mapped[str] = mapped_column(String(80))
    cantidad: Mapped[int | None] = mapped_column(Integer, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), default="pendiente")
    nota: Mapped[str] = mapped_column(String(500), default="")
    # Copia de la línea al momento de decidir (para el historial de órdenes)
    nom: Mapped[str | None] = mapped_column(String(300), nullable=True)
    sugerido: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fob: Mapped[float | None] = mapped_column(Float, nullable=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    actualizado: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)


class OrdenConfig(Base):
    """Cuántos artículos lleva la orden de una corrida (None = todos los sugeridos)
    y con qué criterio se eligen. Tabla aparte: create_all no agrega columnas."""
    __tablename__ = "orden_config"
    corrida_id: Mapped[int] = mapped_column(ForeignKey("corridas.id", ondelete="CASCADE"), primary_key=True)
    limite: Mapped[int | None] = mapped_column(Integer, nullable=True)
    criterio: Mapped[str] = mapped_column(String(20), default="prioridad")
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    actualizado: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)


class CompraHerramienta(Base):
    __tablename__ = "compras_herramientas"
    id: Mapped[int] = mapped_column(primary_key=True)
    archivo_id: Mapped[int] = mapped_column(ForeignKey("archivos.id", ondelete="CASCADE"), index=True)
    cod_herramienta: Mapped[str] = mapped_column(String(80), index=True)
    familia: Mapped[str] = mapped_column(String(80), index=True)
    nombre: Mapped[str] = mapped_column(String(300), default="")
    mes: Mapped[str] = mapped_column(String(7), index=True)          # YYYY-MM
    cantidad: Mapped[float] = mapped_column(Float)


class PedidoLinea(Base):
    """Una línea de una planilla semanal de pedido (REPINGCO10122026, etc.)."""
    __tablename__ = "pedidos_lineas"
    id: Mapped[int] = mapped_column(primary_key=True)
    archivo_id: Mapped[int] = mapped_column(ForeignKey("archivos.id", ondelete="CASCADE"), index=True)
    fecha: Mapped[str] = mapped_column(String(10), index=True)        # YYYY-MM-DD (del nombre)
    clase: Mapped[str] = mapped_column(String(3))                     # REP | NUE
    marca: Mapped[str] = mapped_column(String(20))                    # INGCO | WADFOW
    cod: Mapped[str] = mapped_column(String(80), index=True)
    descripcion: Mapped[str] = mapped_column(String(300), default="")
    cantidad: Mapped[float] = mapped_column(Float)
    observaciones: Mapped[str] = mapped_column(String(500), default="")


class Vector(Base):
    """Almacén vectorial: un embedding por documento (repuesto o familia)."""
    __tablename__ = "vectores"
    id: Mapped[int] = mapped_column(primary_key=True)
    corrida_id: Mapped[int] = mapped_column(ForeignKey("corridas.id", ondelete="CASCADE"), index=True)
    coleccion: Mapped[str] = mapped_column(String(30), index=True)
    ref: Mapped[str] = mapped_column(String(120), index=True)
    texto: Mapped[str] = mapped_column(Text)
    meta: Mapped[dict] = mapped_column(JSON, default=dict)
    emb: Mapped[bytes] = mapped_column(LargeBinary)


class Evento(Base):
    """Auditoría: quién hizo qué y cuándo."""
    __tablename__ = "eventos"
    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    accion: Mapped[str] = mapped_column(String(60))
    detalle: Mapped[dict] = mapped_column(JSON, default=dict)
    fecha: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, index=True)


class Conversacion(Base):
    """Conversación con el asistente. `mensajes` es el historial EXACTO que se
    envía a la API (solo se agrega al final: nunca se reescribe)."""
    __tablename__ = "conversaciones"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), index=True)
    titulo: Mapped[str] = mapped_column(String(200), default="Nueva conversación")
    mensajes: Mapped[list] = mapped_column(JSON, default=list)
    creada: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora)
    actualizada: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora, onupdate=ahora)
