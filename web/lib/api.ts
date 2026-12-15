// Cliente HTTP tipado. Todo pasa por /api (reescrito por Next al backend FastAPI).

export class ApiError extends Error {
  status: number;
  constructor(status: number, mensaje: string) {
    super(mensaje);
    this.status = status;
  }
}

export async function leerError(r: Response): Promise<string> {
  try {
    const j = await r.json();
    if (typeof j?.detail === "string") return j.detail;
    if (Array.isArray(j?.detail)) return j.detail.map((d: { msg?: string }) => d.msg).join(" · ");
  } catch {
    /* sin cuerpo */
  }
  return r.statusText || `Error ${r.status}`;
}

export async function api<T>(ruta: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...resto } = init;
  const r = await fetch(`/api${ruta}`, {
    credentials: "same-origin",
    ...resto,
    headers: {
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : init.body,
  });
  if (r.status === 401 && typeof window !== "undefined" && !location.pathname.startsWith("/login")) {
    const volver = encodeURIComponent(location.pathname + location.search);
    location.href = `/login?volver=${volver}`;
    throw new ApiError(401, "Sesión vencida");
  }
  if (!r.ok) throw new ApiError(r.status, await leerError(r));
  if (r.status === 204) return undefined as T;
  return r.json() as Promise<T>;
}

/* ───────────── Tipos de las respuestas ───────────── */

export type Rol = "admin" | "comprador" | "lector";
export type Urgencia = "critico" | "alto" | "medio" | "bajo";
export type Estado = "pendiente" | "aprobado" | "descartado";

export type Modulo = "compras" | "stock" | "insumos";

export interface Usuario {
  id: number;
  email: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  ultimo_acceso: string | null;
  creado: string;
  modulos?: Modulo[];
  permisos?: string[];
}

export interface Frescura {
  meses: number;
  nivel: "ok" | "atencion" | "vieja" | "sin_datos" | string;
  datos_hasta: string;
}

export interface CorridaResumen {
  id: number;
  estado: "pendiente" | "corriendo" | "ok" | "error";
  fase: string;
  progreso: number;
  mensaje: string | null;
  creada: string;
  inicio: string | null;
  fin: string | null;
  error: string | null;
  datos_hasta: string | null;
  resumen: Record<string, unknown> | null;
  archivos: { id: number; tipo: string; nombre: string }[] | null;
  iniciada_por: string | null;
  precision: number | null;
  log?: string;
  /** Totales con el límite de artículos aplicado (null si esa orden no tiene límite). */
  orden_limitada?: TotalesLimite | null;
}

export interface TotalesLimite {
  limite: number;
  sugeridas: number;
  lineas: number;
  unidades: number;
  usd: number;
}

export interface Tablero {
  vacio: boolean;
  corrida_id?: number;
  corrida_fin?: string;
  en_curso: number | null;
  hay_ventas?: boolean;
  frescura?: Frescura;
  kpis?: {
    inversion: number;
    skus: number;
    unidades: number;
    criticos: number;
    alertas: number;
    skus_activos: number;
    wape: number | null;
    wape_baseline: number | null;
    cobertura_p90: number | null;
  };
  serie?: { mes: string; real: number }[];
  pronostico?: { mes: string; esperado: number; bajo: number; alto: number }[];
  error_total_rel?: number;
  urgencias?: { urgencia: Urgencia; skus: number; usd: number }[];
  clases?: { clase: string; skus: number; usd: number }[];
  familias?: { familia: string; maquina: string | null; usd: number; skus: number }[];
  familias_otras?: { usd: number; familias: number };
  matriz?: { urgencia: Urgencia; clase: string; skus: number; usd: number }[];
  alcance?: { desde: number; skus: number }[];
  decisiones?: Record<Estado, number>;
  urgentes?: { cod: string; nom: string | null; maquina: string | null; urgencia: Urgencia; cantidad: number; inversion: number; stock: number; ventas_3m: number; alcance: number | null }[];
  hay_compras_herramientas?: boolean;
  /** Límite de artículos de la orden */
  limite?: LimiteOrden;
  /** Repuestos cuyo objetivo subió por herramientas en contenedores */
  contenedores?: { repuestos: number; ajustados: number; unidades_extra: number };
}

export interface FilaOrden {
  cod: string;
  nom: string | null;
  familia: string;
  maquina: string | null;
  clase: string;
  urgencia: Urgencia;
  motivo: string | null;
  alerta: string | null;
  sugerido: number;
  cantidad: number;
  caja: number;
  fob: number;
  inversion: number;
  alcance: number | null;
  prob: number | null;
  demanda_horizonte: number;
  objetivo: number;
  posicion: number;
  stock: number;
  en_camino: number;
  /** Unidades ya pedidas en planillas semanales que el ERP todavía no muestra en camino */
  ya_pedido?: number | null;
  ya_pedido_ref?: string | null;
  pendiente: number;
  ventas_3m: number;
  tendencia: number | null;
  meses_sin_venta: number | null;
  tamano: string | null;
  estado: Estado;
  nota: string | null;
  editado: boolean;
  spark: number[];
}

export interface Orden {
  corrida_id: number;
  datos_hasta: string;
  meses_spark: string[];
  filas: FilaOrden[];
  /** Solo la orden vigente se puede editar; las anteriores son de consulta */
  editable?: boolean;
  /** false: los resultados ya no están y se muestran solo las decisiones guardadas */
  completa?: boolean;
  /** Códigos que no se piden porque ya están en las planillas semanales */
  cubiertos?: { cod: string; nom: string; ya_pedido: number; ref: string; stock: number; objetivo: number }[];
  /** Límite de artículos elegido por el comprador */
  limite?: LimiteOrden;
  /** Sugeridos que quedaron fuera del límite (ordenados por el criterio) */
  fuera_limite?: { cod: string; nom: string; urgencia: Urgencia; sugerido: number; fob: number | null; ventas_3m: number; alcance: number | null }[];
}

export interface LimiteOrden {
  /** null = todos los sugeridos */
  limite: number | null;
  criterio: "prioridad" | "ventas" | "valor";
  criterios: Record<string, string>;
  /** Líneas que sugiere el modelo (sin las descartadas) */
  sugeridas: number;
  fuera: number;
  usd_fuera: number;
}

export interface OrdenHistorica {
  corrida_id: number;
  vigente: boolean;
  datos_hasta: string;
  fecha: string;
  por: string | null;
  sugerido: { lineas: number; unidades: number; usd: number };
  /** Lo que lleva la orden con el límite de artículos (null si no tiene límite). */
  con_limite?: TotalesLimite | null;
  aprobado: { lineas: number; unidades: number; usd: number; usd_completo: boolean };
  descartadas: number;
  ultima_decision: string | null;
}

export interface Articulo {
  cod: string;
  nom: string | null;
  familia: string;
  maquina: string | null;
  tamano: string | null;
  clase: string;
  urgencia: Urgencia;
  urgencia_label: string;
  motivo: string | null;
  alerta: string | null;
  nivel_servicio: number;
  lead_time: number;
  horizonte: number;
  datos_hasta: string;
  numeros: Record<string, number | null>;
  ajuste: { cantidad: number; estado: Estado; nota: string | null; editado: boolean };
  historia: { mes: string; ventas: number }[];
  pronostico: { mes: string; esperado: number; p80: number; p90: number; p95: number }[];
  cobertura: { mes: string; k: number; demanda: number; prudente: number; stock: number; con_compra: number }[];
  cascada: { id: string; label: string; valor: number; tipo: "suma" | "resta" | "total" | "ajuste" | string }[];
  explicacion: { tono: "neutro" | "sube" | "baja" | "alerta" | "ok" | string; texto: string }[];
  backtest: { corte: string; real: number; pred: number; p90: number }[];
  hermanos: { cod: string; nom: string | null; ventas_3m: number; comprar: number; urgencia: Urgencia }[];
  compras_herramienta: { mes: string; cantidad: number }[];
  /** Lo aprobado de este código en órdenes anteriores */
  pedidos_anteriores?: { corrida_id: number; datos_hasta: string; fecha: string; cantidad: number | null; sugerido: number | null }[];
  /** Planillas semanales (REPINGCO…) donde aparece el código */
  pedidos_semanales?: { fecha: string; planilla: string; clase: "REP" | "NUE"; marca: string; cantidad: number; observaciones: string }[];
  ya_pedido?: { unidades: number | null; detalle: string };
  /** Contenedores (loading lists) donde viene la herramienta de este repuesto */
  contenedores?: { contenedor: string; fecha: string; marca: string; cantidad: number; herramienta: string; nombre: string }[];
  /** Ajuste por contenedores aplicado en la corrida (unidades de la herramienta y extra al objetivo) */
  contenedor?: { unidades: number | null; extra: number | null; detalle: string };
}

export interface ReporteColumna {
  clave: string;
  titulo: string;
  tipo: "texto" | "codigo" | "entero" | "decimal" | "usd" | "fecha" | "fechahora";
}

export interface Reporte {
  tipo: string;
  titulo: string;
  periodo: string;
  filtros: string[];
  notas: string[];
  kpis: { label: string; valor: string }[];
  grafico: { titulo: string; etiquetas: string[]; valores: number[]; formato: "u" | "usd" } | null;
  columnas: ReporteColumna[];
  filas: Record<string, string | number | null>[];
  total_filas: number;
  totales: Record<string, number>;
}

export interface Familia {
  familia: string;
  maquina: string | null;
  serie: { mes: string; repuestos: number; herramientas: number | null }[];
  skus: { cod: string; nom: string | null; ventas_3m: number; comprar: number; inversion: number; urgencia: Urgencia; stock: number }[];
  totales: { skus: number; a_comprar: number; inversion: number; herramientas_compradas: number };
}

export interface Modelo {
  corrida_id: number;
  datos_hasta: string;
  promedio: Record<string, number>;
  cortes: (Record<string, number> & { corte: string })[];
  calibracion: { nominal: number; real: number }[];
  importancia: { feature: string; importancia: number; etiqueta: string }[];
  segmentos: { segmento: string; n: number; wape: number; wape_baseline: number; cobertura_p90: number; volumen: number }[];
  agregado: { corte: string; real: number; pred: number; baseline: number; p90: number }[];
  boletin: Record<string, string | number>[];
}

export interface Herramientas {
  hay_datos: boolean;
  familias: {
    familia: string;
    maquina: string | null;
    skus: number;
    a_comprar: number;
    inversion: number;
    rep12: number;
    rep_prev: number | null;
    herr12: number | null;
    herr_prev: number | null;
    repuestos_por_herramienta: number | null;
    /** Unidades en contenedores recientes o que vienen */
    en_contenedor?: number | null;
    proximo?: string | null;
    /** Repuestos de la máquina cuyo objetivo subió por los contenedores */
    ajustados?: number;
    extra_u?: number;
  }[];
  contenedores?: {
    archivo_id: number;
    contenedor: string;
    fecha: string;
    marca: string;
    archivo: string;
    herramientas: number;
    unidades: number;
    con_repuestos: number;
    vigente: boolean;
  }[];
  sin_repuestos?: { cod: string; nombre: string; cantidad: number; contenedor: string }[];
  ventana_meses?: number;
  tope_pct?: number;
}

export interface ArchivoInfo {
  id: number;
  tipo: string;
  etiqueta: string;
  nombre: string;
  bytes: number;
  activo: boolean;
  resumen: Record<string, unknown> & { avisos?: string[]; desde?: string; hasta?: string; filas?: number };
  subido: string;
  subido_por: string | null;
}

export interface Archivos {
  archivos: ArchivoInfo[];
  tipos: { tipo: string; etiqueta: string; multiple: boolean; obligatorio: boolean; activos: number; total: number }[];
  cambios_sin_procesar: boolean;
  /** Dónde corre «Procesar»: en el servidor o en GitHub Actions */
  ejecutor?: "local" | "github";
}

export type ResultadoBusqueda =
  | { tipo: "familia"; ref: string; score: number; nom: string | null; skus: number; comprar: number }
  | {
      tipo: "repuesto";
      ref: string;
      score: number;
      nom: string | null;
      maquina: string | null;
      familia: string;
      comprar: number;
      urgencia: Urgencia;
      stock: number;
    };

export interface Aviso {
  id: string;
  nivel: "critico" | "atencion" | "info";
  titulo: string;
  texto: string;
  accion: { href: string; label: string } | null;
  /** Módulo que avisa, y si es una notificación guardada (Insumos), su id y si ya se leyó. */
  modulo?: Modulo;
  notificacion?: string;
  fecha?: string | null;
  leida?: boolean;
}

export interface Avisos {
  avisos: Aviso[];
  cuenta: Record<Aviso["nivel"], number>;
}
