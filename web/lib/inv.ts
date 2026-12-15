// Tipos y utilidades de Stock e Insumos (todo en dólares).
import type { Modulo } from "./api";

export const TASA_UYU_POR_USD = 40;
export type Moneda = "USD" | "UYU";

/** Lo que se cargó en pesos, en dólares (÷ 40, sin redondear: lo redondea solo la vista). */
export const aUsd = (v: number, m: Moneda) => (m === "UYU" ? v / TASA_UYU_POR_USD : v);

/** "1.234,56" / "1234,56" / "1234.56" → número (o null). */
export function leerNumero(s: string): number | null {
  let t = s.replace(/\s/g, "");
  if (!t) return null;
  if (t.includes(",") && t.includes(".")) t = t.replace(/\./g, "").replace(",", ".");
  else if (t.includes(",")) t = t.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface Almacen {
  id: string;
  codigo: string;
  nombre: string;
  direccion: string | null;
  ciudad: string | null;
  telefono: string | null;
  responsable: string | null;
  es_principal: boolean;
  activo: boolean;
  es_insumos: boolean;
  marcado_insumos: boolean;
}

export interface ProductoStock {
  id: string;
  codigo: string;
  descripcion: string;
  categoria: string;
  unidad: string;
  precio: number;
  stock: number;
  stock_minimo: number;
  stock_reservado: number;
  costo_promedio: number;
  ultima_compra: number | null;
  ubicacion: string | null;
  almacen_id: string | null;
  almacen: string | null;
  es_insumo: boolean;
  critico: boolean;
  valor: number | null;
  actualizado_at: string | null;
  actualizado_por: string | null;
}

export interface ValAlmacen {
  id: string;
  nombre: string;
  codigo: string;
  productos: number;
  unidades: number;
  valor: number;
  criticos: number;
}

export interface ResumenStock {
  almacenes: Almacen[];
  productos: ProductoStock[];
  categorias: string[];
  kpis: { productos: number; valor: number; unidades: number; criticos: number };
  valuacion: {
    por_almacen: ValAlmacen[];
    por_categoria: { nombre: string; valor: number }[];
    calidad: { productos_totales: number; con_fifo: number; con_promedio: number; sin_valuar: number; desincronizados: number };
  };
  permisos: string[];
}

export interface EventoHistorial {
  id: string;
  tipo: "costo" | "movimiento";
  fecha: string;
  mov_tipo?: "entrada" | "salida" | "ajuste";
  cantidad?: number | null;
  costo_unitario?: number | null;
  costo_anterior?: number | null;
  costo_nuevo?: number | null;
  numero_factura?: string | null;
  notas?: string | null;
  usuario: string | null;
}

export interface HistorialProducto {
  producto: {
    codigo: string;
    descripcion: string;
    costo_promedio: number;
    stock: number;
    /** Valor de lo que hay en stock, FIFO (cada unidad al costo de su lote). */
    valor_fifo?: number;
    fuente_valor?: "fifo" | "promedio" | "sin_valuar";
  };
  eventos: EventoHistorial[];
  compras: { fecha: string; costo: number }[];
  ultima: number | null;
  anterior: number | null;
  variacion: number | null;
  minimo: number | null;
  maximo: number | null;
  lotes: { id: string; fecha: string | null; cantidad_inicial: number; cantidad_disponible: number; costo_unitario: number; notas: string | null }[];
}

export interface Ubicacion {
  id: string;
  codigo: string;
  codigo_completo: string;
  estado: string;
}

/* ───────── Insumos ───────── */

export type EstadoSolicitud = "pendiente" | "en_gestion" | "comprada" | "recibida" | "cerrada" | "cancelada";
export type EstadoEfectivo = EstadoSolicitud | "vencida" | "por_vencer";

export const ESTADO_LABEL: Record<EstadoEfectivo, string> = {
  pendiente: "Pendiente",
  en_gestion: "Aprobado",
  comprada: "Comprada",
  recibida: "Recibida",
  cerrada: "Cerrada",
  cancelada: "Cancelada",
  vencida: "Vencida",
  por_vencer: "Por vencer",
};

export const TRANSICIONES: Record<EstadoSolicitud, EstadoSolicitud[]> = {
  pendiente: ["en_gestion", "cancelada"],
  en_gestion: ["comprada", "cancelada"],
  comprada: ["recibida", "cancelada"],
  recibida: ["cerrada"],
  cerrada: [],
  cancelada: [],
};

export interface ItemSolicitud {
  id: number;
  producto_codigo: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  observaciones: string | null;
  cantidad_recibida: number | null;
  es_nuevo: boolean;
  nuevo_codigo: string | null;
  nuevo_stock_minimo: number | null;
  nuevo_categoria: string | null;
  costo_estimado: number | null;
}

export interface Solicitud {
  id: string;
  numero: string;
  categoria: string;
  proveedor: string | null;
  proveedor_nombre: string | null;
  proveedor_label: string;
  proveedor_restringido: boolean;
  solicitado_por: string;
  fecha_solicitud: string | null;
  fecha_limite: string | null;
  fecha_ingreso: string | null;
  estado: EstadoSolicitud;
  estado_efectivo: EstadoEfectivo;
  estado_label: string;
  dias_para_limite: number | null;
  estado_motivo: string | null;
  gestor_asignado: string | null;
  observaciones: string | null;
  modificado_por: string | null;
  modificado_at: string | null;
  created_at: string | null;
  items: ItemSolicitud[];
  costo_estimado_total: number;
}

export interface ResumenInsumos {
  proveedores: { value: string; label: string }[];
  restringidos: string[];
  permisos: string[];
  admin: boolean;
  email: string;
  categorias: string[];
  productos: { codigo: string; descripcion: string; stock: number; unidad: string; categoria: string; costo_promedio: number }[];
  usuarios: string[];
}

export interface OrdenInternaReciente {
  id: string;
  codigo: string;
  descripcion: string | null;
  cantidad: number;
  notas: string | null;
  usuario: string | null;
  fecha: string;
}

export interface Routing {
  id: number;
  categoria: string;
  categoria_label: string;
  gestor_emails: string[];
  referente_emails: string[];
  activa: boolean;
}

/* ───────── Auditoría ───────── */

export interface FilaAuditoria {
  id: string;
  fecha: string;
  usuario: string;
  modulo: Modulo | "sistema" | "otros";
  accion: string;
  tabla?: string;
  objeto: string | null;
  detalle: Record<string, unknown> | null;
  antes: unknown;
  despues: unknown;
  ip: string | null;
}
