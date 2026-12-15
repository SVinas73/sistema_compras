"use client";
// Auditoría de todo el sistema, en vivo (sólo administradores).
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Pause, Play, ScrollText, Search, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useAccesos, useDebounce } from "@/lib/hooks";
import type { FilaAuditoria } from "@/lib/inv";
import { cuenta, num } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Campo } from "@/components/ui/campo";
import { Pill } from "@/components/ui/badges";
import { Selector } from "@/components/ui/selector";
import { Cargando, Vacio } from "@/components/ui/vacio";

type Mod = FilaAuditoria["modulo"];
const MODULOS: { v: Mod | ""; l: string }[] = [
  { v: "", l: "Todos los módulos" },
  { v: "compras", l: "Compra de Repuestos" },
  { v: "stock", l: "Stock" },
  { v: "insumos", l: "Insumos" },
  { v: "sistema", l: "Usuarios y sesiones" },
  { v: "otros", l: "Otros" },
];
const MOD_LABEL: Record<string, string> = { compras: "Repuestos", stock: "Stock", insumos: "Insumos", sistema: "Sistema", otros: "Otros" };
const MOD_TONO: Record<string, "neutro" | "acento" | "aviso" | "peligro" | "ok"> = { compras: "acento", stock: "ok", insumos: "aviso", sistema: "neutro", otros: "neutro" };

const ACCION: Record<string, string> = {
  login: "Inició sesión",
  logout: "Cerró sesión",
  login_fallido: "Intento de ingreso fallido",
  usuario_creado: "Creó un usuario",
  usuario_editado: "Editó un usuario",
  password_cambiada: "Cambió la contraseña",
  accesos_editados: "Cambió módulos y permisos",
  archivo_subido: "Subió un archivo",
  archivo_borrado: "Borró un archivo",
  archivo_activado: "Activó un archivo",
  corrida_iniciada: "Procesó los datos",
  corrida_borrada: "Borró una orden",
  orden_ajustada: "Ajustó una línea de la orden",
  orden_lote: "Decidió varias líneas de la orden",
  orden_exportada: "Exportó la orden",
  orden_limite: "Cambió el límite de la orden",
  reporte_descargado: "Descargó un reporte",
  cambio: "Hizo un cambio",
  CREAR: "Creó",
  ACTUALIZAR: "Actualizó",
  EDITAR: "Editó",
  ELIMINAR: "Eliminó",
  DESACTIVAR: "Desactivó",
  ENTRADA: "Registró una entrada",
  SALIDA: "Registró una salida",
  AJUSTE: "Registró un ajuste",
  CAMBIO_ESTADO: "Cambió el estado",
  CAMBIO_MASIVO_CATEGORIA: "Cambió la categoría (masivo)",
  CAMBIO_MASIVO_STOCK_MINIMO: "Cambió el stock mínimo (masivo)",
  EXPORTAR_CSV: "Exportó el stock",
  DESCARGAR_PDF: "Descargó el PDF",
  DESCARGAR_REPORTE_ANALISIS: "Descargó el reporte de análisis de insumos",
  MARCAR_INSUMOS: "Marcó como almacén de insumos",
  DESMARCAR_INSUMOS: "Desmarcó el almacén de insumos",
  CONFIGURAR: "Configuró avisos",
  DESCARTAR: "Descartó un aviso",
};
const TABLA: Record<string, string> = {
  productos: "producto",
  movimientos: "movimiento",
  almacenes: "almacén",
  solicitudes_insumos: "solicitud",
  insumos: "insumos",
  insumos_routing: "aviso por categoría",
  notificaciones: "notificación",
  lotes: "lote",
};
const humano = (a: string) => ACCION[a] ?? a.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const fechaSeg = (iso: string) => {
  const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z");
  return {
    dia: d.toLocaleDateString("es-UY", { day: "2-digit", month: "short", year: "numeric" }),
    hora: d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  };
};
/** "2026-12-15" (fecha local) → instante ISO al inicio (o al final) de ese día. */
const limiteDia = (ymd: string, fin = false) => (ymd ? new Date(`${ymd}T${fin ? "23:59:59.999" : "00:00:00"}`).toISOString() : "");

function Valor({ v }: { v: unknown }) {
  if (v == null || v === "") return <span className="text-ink-3">—</span>;
  if (typeof v === "object") return <span className="break-all font-mono text-[11.5px]">{JSON.stringify(v)}</span>;
  return <span className="break-all">{String(v)}</span>;
}

function Detalle({ f }: { f: FilaAuditoria }) {
  const antes = (f.antes && typeof f.antes === "object" ? f.antes : {}) as Record<string, unknown>;
  const despues = (f.despues && typeof f.despues === "object" ? f.despues : {}) as Record<string, unknown>;
  const claves = [...new Set([...Object.keys(antes), ...Object.keys(despues)])];
  const det = f.detalle ?? {};
  const clavesDet = Object.keys(det);
  return (
    <div className="space-y-3 bg-surface-2 px-5 py-4 text-[12.5px]">
      {claves.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border text-left text-[11px] text-ink-3">
                <th className="w-48 px-3 py-1.5 font-medium">Campo</th>
                <th className="px-3 py-1.5 font-medium">Antes</th>
                <th className="px-3 py-1.5 font-medium">Después</th>
              </tr>
            </thead>
            <tbody>
              {claves.map((k) => {
                const cambio = JSON.stringify(antes[k]) !== JSON.stringify(despues[k]);
                return (
                  <tr key={k} className={cn("border-b border-border align-top last:border-0", cambio && k in antes && k in despues && "bg-accent-wash/40")}>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-ink-2">{k}</td>
                    <td className="px-3 py-1.5 text-ink-2">{k in antes ? <Valor v={antes[k]} /> : <span className="text-ink-3">—</span>}</td>
                    <td className="px-3 py-1.5 text-ink">{k in despues ? <Valor v={despues[k]} /> : <span className="text-ink-3">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {clavesDet.length > 0 && (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[160px_minmax(0,1fr)]">
          {clavesDet.map((k) => (
            <Fragment key={k}>
              <dt className="font-mono text-[11.5px] text-ink-3">{k}</dt>
              <dd className="text-ink-2">
                <Valor v={det[k]} />
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {!claves.length && !clavesDet.length && <p className="text-ink-3">Sin más detalle.</p>}
      {f.ip && <p className="text-[11.5px] text-ink-3">IP {f.ip}</p>}
    </div>
  );
}

export default function AuditoriaPagina() {
  const acc = useAccesos();
  const [modulo, setModulo] = useState<Mod | "">("");
  const [usuario, setUsuario] = useState("");
  const [q, setQ] = useState("");
  const qd = useDebounce(q.trim(), 250);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [limite, setLimite] = useState(300);
  const [vivo, setVivo] = useState(true);
  const [abierta, setAbierta] = useState<string | null>(null);

  const ruta = useMemo(() => {
    const p = new URLSearchParams({ limite: String(limite) });
    if (modulo) p.set("modulo", modulo);
    if (usuario) p.set("usuario", usuario);
    if (qd) p.set("q", qd);
    if (desde) p.set("desde", limiteDia(desde));
    if (hasta) p.set("hasta", limiteDia(hasta, true));
    return `/auditoria?${p}`;
  }, [modulo, usuario, qd, desde, hasta, limite]);

  const { data, isLoading, dataUpdatedAt, isFetching } = useQuery({
    queryKey: ["auditoria", ruta],
    queryFn: () => api<{ filas: FilaAuditoria[]; ultima: string | null; usuarios: string[] }>(ruta),
    enabled: acc.admin,
    refetchInterval: vivo ? 4000 : false,
    refetchIntervalInBackground: false,
    placeholderData: (p) => p,
  });

  // Resaltar lo que llega nuevo mientras se mira.
  const vistos = useRef<Set<string> | null>(null);
  const [nuevos, setNuevos] = useState<Set<string>>(new Set());
  useEffect(() => {
    vistos.current = null;
  }, [ruta]);
  useEffect(() => {
    if (!data) return;
    const ids = data.filas.map((f) => f.id);
    if (vistos.current) {
      const n = ids.filter((id) => !vistos.current!.has(id));
      if (n.length) {
        setNuevos(new Set(n));
        const t = setTimeout(() => setNuevos(new Set()), 2600);
        ids.forEach((id) => vistos.current!.add(id));
        return () => clearTimeout(t);
      }
    } else vistos.current = new Set(ids);
  }, [data]);

  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const hace = dataUpdatedAt ? Math.max(0, Math.round((Date.now() - dataUpdatedAt) / 1000)) : null;

  if (acc.cargado && !acc.admin)
    return (
      <Pagina>
        <Encabezado titulo="Auditoría" />
        <Card className="mx-8">
          <Vacio icono={<ShieldCheck />} titulo="Sólo para administradores" />
        </Card>
      </Pagina>
    );

  const filas = data?.filas ?? [];
  const hoy = filas.filter((f) => fechaSeg(f.fecha).dia === fechaSeg(new Date().toISOString()).dia).length;

  return (
    <Pagina>
      <Encabezado
        titulo="Auditoría"
        acciones={
          <>
            <span className="flex items-center gap-2 text-[12.5px] text-ink-2" aria-live="polite">
              <span className="relative flex size-2">
                {vivo && <span className="absolute inline-flex size-full animate-ping rounded-full bg-good opacity-60" />}
                <span className={cn("relative inline-flex size-2 rounded-full", vivo ? "bg-good" : "bg-ink-3")} />
              </span>
              {vivo ? (isFetching ? "Actualizando…" : `En vivo${hace != null ? ` · hace ${hace} s` : ""}`) : "En pausa"}
            </span>
            <Boton icono={vivo ? <Pause className="size-4" /> : <Play className="size-4" />} onClick={() => setVivo((v) => !v)}>
              {vivo ? "Pausar" : "Reanudar"}
            </Boton>
          </>
        }
      />

      <div className="px-8">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <Campo icono={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar acción, objeto o usuario" className="w-full max-w-[260px]" aria-label="Buscar en la auditoría" />
            <Selector value={modulo} onChange={(e) => setModulo(e.target.value as Mod | "")} className="w-48" aria-label="Módulo">
              {MODULOS.map((m) => (
                <option key={m.v} value={m.v}>
                  {m.l}
                </option>
              ))}
            </Selector>
            <Selector value={usuario} onChange={(e) => setUsuario(e.target.value)} className="w-56" aria-label="Usuario">
              <option value="">Todos los usuarios</option>
              {(data?.usuarios ?? []).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </Selector>
            <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <Campo type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} className="w-[140px]" aria-label="Desde" />
              <span>a</span>
              <Campo type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} className="w-[140px]" aria-label="Hasta" />
            </div>
            <span className="tnum ml-auto text-[12px] text-ink-3">
              {cuenta(filas.length, "registro")}
              {!desde && !hasta && hoy > 0 && ` · ${num(hoy)} hoy`}
            </span>
          </div>

          {isLoading ? (
            <div className="p-5">
              <Cargando alto={420} />
            </div>
          ) : !filas.length ? (
            <Vacio icono={<ScrollText />} titulo="No hay registros con esos filtros" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                    <th className="w-8" />
                    <th className="py-2.5 pr-3 font-medium">Fecha y hora</th>
                    <th className="px-3 py-2.5 font-medium">Usuario</th>
                    <th className="px-3 py-2.5 font-medium">Módulo</th>
                    <th className="px-3 py-2.5 font-medium">Qué hizo</th>
                    <th className="px-5 py-2.5 font-medium">Sobre</th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence initial={false}>
                    {filas.map((f) => {
                      const { dia, hora } = fechaSeg(f.fecha);
                      const abiertaFila = abierta === f.id;
                      const fallo = f.accion === "login_fallido";
                      return (
                        <Fragment key={f.id}>
                          <motion.tr
                            layout="position"
                            initial={{ opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            onClick={() => setAbierta(abiertaFila ? null : f.id)}
                            aria-expanded={abiertaFila}
                            className={cn(
                              "cursor-pointer border-b border-border transition-colors hover:bg-surface-2",
                              nuevos.has(f.id) && "bg-accent-wash",
                              abiertaFila && "bg-surface-2",
                            )}
                          >
                            <td className="pl-4">
                              <ChevronRight className={cn("size-3.5 text-ink-3 transition-transform", abiertaFila && "rotate-90")} />
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3">
                              <span className="tnum text-ink">{hora}</span> <span className="text-[11.5px] text-ink-3">{dia}</span>
                            </td>
                            <td className="max-w-[220px] truncate px-3 py-2.5 text-ink-2">{f.usuario}</td>
                            <td className="px-3 py-2.5">
                              <Pill tono={MOD_TONO[f.modulo] ?? "neutro"}>{MOD_LABEL[f.modulo] ?? f.modulo}</Pill>
                            </td>
                            <td className={cn("px-3 py-2.5", fallo ? "font-medium text-critical" : "text-ink")}>
                              {humano(f.accion)}
                              {f.tabla && TABLA[f.tabla] && !["ENTRADA", "SALIDA", "AJUSTE", "CAMBIO_ESTADO", "CONFIGURAR", "DESCARTAR"].includes(f.accion) && (
                                <span className="text-ink-2"> {TABLA[f.tabla]}</span>
                              )}
                              {f.accion === "cambio" && f.detalle?.metodo ? <span className="ml-1.5 font-mono text-[11px] text-ink-3">{String(f.detalle.metodo)}</span> : null}
                            </td>
                            <td className="max-w-[320px] truncate px-5 py-2.5 font-mono text-[12px] text-ink-2" title={f.objeto ?? undefined}>
                              {f.objeto ?? <span className="font-sans text-ink-3">—</span>}
                            </td>
                          </motion.tr>
                          {abiertaFila && (
                            <tr className="border-b border-border">
                              <td colSpan={6} className="p-0">
                                <Detalle f={f} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </AnimatePresence>
                </tbody>
              </table>
              {filas.length >= limite && limite < 1000 && (
                <div className="flex justify-center border-t border-border p-3">
                  <Boton variante="fantasma" onClick={() => setLimite((l) => Math.min(1000, l + 300))}>
                    Ver registros más viejos
                  </Boton>
                </div>
              )}
            </div>
          )}
        </Card>
        <p className="mt-3 text-[12px] text-ink-3">Se actualiza solo cada 4 segundos. Los registros no se pueden editar ni borrar desde la aplicación.</p>
      </div>
    </Pagina>
  );
}
