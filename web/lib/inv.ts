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

/* ───────────── Análisis de insumos (todo el stock, costo FIFO) ───────────── */

export interface PeriodoAnalisis {
  valor_inicio: number;
  valor_fin: number;
  valor_promedio: number;
  compras: number;
  compras_u: number;
  altas: number;
  consumo: number;
  consumo_u: number;
  ajustes: number;
  bajas: number;
  movimientos: number;
  consumo_diario: number;
  rotacion_anual: number | null;
  dias_inventario: number | null;
}

export interface KpisAnalisis extends PeriodoAnalisis {
  unidades_inicio: number;
  unidades_fin: number;
  productos: number;
  productos_con_stock: number;
  productos_con_consumo: number;
  criticos: number;
  inmovilizado: number;
  inmovilizado_productos: number;
  variacion_precios: number | null;
  productos_con_suba: number;
  productos_con_baja: number;
  productos_con_precio: number;
  personas: number;
}

export interface PuntoAnalisis {
  fecha: string;
  hasta: string;
  valor: number;
  valor_previo: number;
  unidades: number;
  compras: number;
  compras_previo: number;
  consumo: number;
  consumo_previo: number;
  compras_u: number;
  consumo_u: number;
  movimientos: number;
}

export interface ProductoAnalisis {
  codigo: string;
  descripcion: string;
  categoria: string;
  unidad: string;
  almacen_id: string | null;
  almacen: string | null;
  eliminado: boolean;
  stock: number;
  valor: number;
  valor_inicio: number;
  costo_unitario: number | null;
  stock_minimo: number;
  critico: boolean;
  consumo_u: number;
  consumo: number;
  salidas: number;
  compras_u: number;
  compras: number;
  costo_salida: number | null;
  cobertura_dias: number | null;
  precio_primero: number | null;
  precio_ultimo: number | null;
  precio_min: number | null;
  precio_max: number | null;
  compras_con_precio: number;
  variacion_precio: number | null;
  precios: { fecha: string; costo: number; cantidad: number }[];
  ultima_salida: string | null;
  dias_sin_salida: number | null;
  serie: number[];
  clase_abc: "A" | "B" | "C" | null;
}

export interface CategoriaAnalisis {
  nombre: string;
  valor: number;
  valor_inicio: number;
  consumo: number;
  consumo_u: number;
  compras: number;
  productos: number;
  criticos: number;
  serie: number[];
}

export interface SolicitudesAnalisis {
  total: number;
  por_estado: Partial<Record<EstadoSolicitud, number>>;
  abiertas: number;
  estimado: number;
  recibidas: number;
  real_recibido: number;
  comparables: number;
  estimado_comparable: number;
  real_comparable: number;
  desvio: number | null;
  ciclo_promedio: number | null;
  ciclo_mediana: number | null;
  a_tiempo: number | null;
  con_limite: number;
  vencidas: number;
  por_proveedor: { proveedor: string; solicitudes: number; recibidas: number; estimado: number; real: number; ciclo_promedio: number | null }[];
  por_categoria: { categoria: string; solicitudes: number }[];
  serie: { fecha: string; solicitudes: number }[];
}

/** Un punto del resumen del período (lo elige el servidor según los datos). */
export interface PuntoResumen {
  id: string;
  rotulo: string;
  valor: number | null;
  formato: "usd" | "num" | "pct" | null;
  texto: string | null;
  pie: string;
  tono: "neutro" | "sube" | "baja";
}

export interface AnalisisInsumos {
  rango: {
    desde: string;
    hasta: string;
    dias: number;
    granularidad: "dia" | "semana" | "mes";
    previo_desde: string;
    previo_hasta: string;
    hoy: string;
    primer_dato: string | null;
  };
  kpis: KpisAnalisis;
  previo: PeriodoAnalisis;
  serie: PuntoAnalisis[];
  puente: { id: string; label: string; valor: number; tipo: "total" | "suma" | "resta" }[];
  categorias: CategoriaAnalisis[];
  almacenes: { id: string; nombre: string; valor: number; consumo: number; compras: number; productos: number }[];
  productos: ProductoAnalisis[];
  abc: { clases: Record<"A" | "B" | "C", { productos: number; consumo: number }>; curva: { x: number; y: number; codigo: string | null }[]; total: number };
  cobertura: { desde: number; hasta: number | null; productos: number; valor: number }[];
  sin_consumo_con_stock: { productos: number; valor: number };
  personas: { usuario: string; salidas: number; unidades: number; valor: number; productos: number }[];
  dias_semana: { salidas: number; unidades: number; valor: number }[];
  solicitudes: SolicitudesAnalisis;
  calidad: {
    ajustes_sin_direccion: number;
    salidas_sin_stock: number;
    productos_con_faltante_inicial: number;
    valor_stock_hoy?: number;
    diferencia_stock_hoy?: number;
  };
  filtros: { almacen: string | null; categoria: string | null };
  resumen: PuntoResumen[];
  opciones: { almacenes: { id: string; nombre: string }[]; categorias: string[] };
}
