"use client";
// Campana de avisos: todo lo que el sistema tiene para decir (datos viejos,
// corridas que fallaron, cambios sin procesar, archivos con problemas, lo que
// falta cargar, el límite de la orden…). Los críticos nuevos también salen
// como notificación una vez por sesión.
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Bell, BellRing, CheckCheck, ChevronRight, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { api, type Avisos, type Aviso, type Modulo } from "@/lib/api";
import { useAccesos, useYo } from "@/lib/hooks";
import { haceCuanto } from "@/lib/format";
import { cn } from "@/lib/cn";

const MODULO_LABEL: Record<Modulo, string> = { compras: "Repuestos", stock: "Stock", insumos: "Insumos" };
const ESTILO: Record<Aviso["nivel"], { icono: typeof Info; color: string; fondo: string; nombre: string }> = {
  critico: { icono: CircleX, color: "text-critical", fondo: "bg-critical-wash", nombre: "Críticos" },
  atencion: { icono: TriangleAlert, color: "text-warning", fondo: "bg-warning-wash", nombre: "Para atender" },
  info: { icono: Info, color: "text-ink-3", fondo: "bg-surface-3", nombre: "Para saber" },
};

// Vistos en localStorage, POR USUARIO (cada uno tiene su campana), compartidos entre componentes
const subs = new Set<() => void>();
let clave = "";
let cache: string | null = null;
function usarClave(k: string) {
  if (k !== clave) {
    clave = k;
    cache = null;
  }
}
function leerVistos(): string {
  if (typeof window === "undefined" || !clave) return "[]";
  if (cache === null) cache = localStorage.getItem(clave) ?? "[]";
  return cache;
}
function guardarVistos(ids: string[]) {
  if (!clave) return;
  cache = JSON.stringify(ids.slice(-400));
  localStorage.setItem(clave, cache);
  subs.forEach((f) => f());
}
function useVistos(usuario: number | undefined): Set<string> {
  usarClave(usuario ? `sc-avisos-vistos-${usuario}` : "");
  const raw = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    leerVistos,
    () => "[]",
  );
  return useMemo(() => new Set<string>(JSON.parse(raw)), [raw]);
}

export function useAvisos() {
  return useQuery({ queryKey: ["avisos"], queryFn: () => api<Avisos>("/avisos"), refetchInterval: 30_000, staleTime: 15_000 });
}

/** Una notificación guardada (Insumos) cuenta como nueva hasta que se lee; el resto, si no es «info». */
const esNuevo = (a: Aviso, vistos: Set<string>) => (a.notificacion ? !a.leida && !vistos.has(a.id) : a.nivel !== "info" && !vistos.has(a.id));

export function CampanaAvisos({ colapsado }: { colapsado: boolean }) {
  const { data } = useAvisos();
  const { data: yo } = useYo();
  const acc = useAccesos();
  const qc = useQueryClient();
  const vistos = useVistos(yo?.id);
  const variosModulos = acc.admin || acc.modulos.length > 1;
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 240, top: 12 });
  const lista = useMemo(() => data?.avisos ?? [], [data]);
  const nuevos = lista.filter((a) => esNuevo(a, vistos));
  const hayCritico = nuevos.some((a) => a.nivel === "critico");

  // Críticos nuevos: una notificación por sesión
  useEffect(() => {
    for (const a of lista) {
      if (a.nivel !== "critico") continue;
      const k = `sc-aviso-${a.id}`;
      if (sessionStorage.getItem(k)) continue;
      sessionStorage.setItem(k, "1");
      toast.error(a.titulo, { description: a.texto || undefined, duration: 9000 });
    }
  }, [lista]);

  useEffect(() => {
    if (!abierto) return;
    const r = boton.current?.getBoundingClientRect();
    if (r) setPos({ left: Math.min(r.right + 10, window.innerWidth - 400), top: Math.max(10, Math.min(r.top - 8, window.innerHeight - 520)) });
    const fuera = (e: MouseEvent) => !panel.current?.contains(e.target as Node) && !boton.current?.contains(e.target as Node) && setAbierto(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [abierto]);

  const refrescar = () => qc.invalidateQueries({ queryKey: ["avisos"] });
  const marcarTodos = () => {
    guardarVistos([...new Set([...vistos, ...lista.map((a) => a.id)])]);
    if (lista.some((a) => a.notificacion && !a.leida))
      api("/avisos/notificaciones/leidas", { method: "POST" }).then(refrescar, () => null);
  };
  const leer = (a: Aviso) => {
    guardarVistos([...vistos, a.id]);
    if (a.notificacion && !a.leida) api(`/avisos/notificaciones/${a.notificacion}/leida`, { method: "POST" }).then(refrescar, () => null);
  };
  const descartar = (a: Aviso) => {
    if (!a.notificacion) return;
    qc.setQueryData<Avisos>(["avisos"], (d) => (d ? { ...d, avisos: d.avisos.filter((x) => x.id !== a.id) } : d));
    api(`/avisos/notificaciones/${a.notificacion}/descartar`, { method: "POST" }).then(refrescar, refrescar);
  };
  const Icono = nuevos.length ? BellRing : Bell;

  return (
    <>
      <button
        ref={boton}
        onClick={() => setAbierto((v) => !v)}
        aria-label={`Avisos${nuevos.length ? `: ${nuevos.length} sin ver` : ""}`}
        aria-expanded={abierto}
        title="Avisos"
        className={cn(
          "relative flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-ink-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-colors hover:border-border-strong hover:text-ink",
          abierto && "border-border-strong text-ink",
          colapsado && "w-full",
        )}
      >
        <Icono className={cn("size-4", nuevos.length > 0 && (hayCritico ? "text-critical" : "text-warning"))} />
        {nuevos.length > 0 && (
          <span
            className={cn(
              "tnum absolute -right-1.5 -top-1.5 min-w-[17px] rounded-full px-1 text-center text-[10px] font-semibold leading-[17px] text-white ring-2 ring-bg",
              hayCritico ? "bg-critical" : "bg-warning",
            )}
          >
            {nuevos.length > 9 ? "9+" : nuevos.length}
          </span>
        )}
      </button>
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {abierto && (
              <motion.div
                ref={panel}
                role="dialog"
                aria-label="Avisos"
                initial={{ opacity: 0, x: -6, scale: 0.98 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -4, scale: 0.985 }}
                transition={{ type: "spring", stiffness: 520, damping: 36 }}
                style={{ left: pos.left, top: pos.top }}
                className="fixed z-[90] flex max-h-[min(560px,calc(100dvh-20px))] w-[380px] max-w-[calc(100vw-20px)] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-pop"
              >
                <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                  <Bell className="size-4 text-ink-2" />
                  <span className="flex-1 text-[13.5px] font-semibold">Avisos</span>
                  {lista.length > 0 && (
                    <button onClick={marcarTodos} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-ink-3 hover:bg-surface-3 hover:text-ink">
                      <CheckCheck className="size-3.5" /> Marcar vistos
                    </button>
                  )}
                  <button onClick={() => setAbierto(false)} className="rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cerrar">
                    <X className="size-3.5" />
                  </button>
                </div>
                <div className="overflow-y-auto">
                  {(["critico", "atencion", "info"] as const).map((nivel) => {
                    const grupo = lista.filter((a) => a.nivel === nivel);
                    if (!grupo.length) return null;
                    const E = ESTILO[nivel];
                    return (
                      <div key={nivel}>
                        <div className="sticky top-0 z-10 bg-surface-2/95 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3 backdrop-blur">
                          {E.nombre} · {grupo.length}
                        </div>
                        <ul>
                          {grupo.map((a) => {
                            const I = E.icono;
                            const visto = !esNuevo(a, vistos);
                            return (
                              <li key={a.id} className={cn("group/aviso flex gap-3 border-b border-border px-4 py-3 last:border-0", visto && "opacity-70")}>
                                <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", E.fondo)}>
                                  <I className={cn("size-4", E.color)} />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start gap-1.5">
                                    <span className="flex-1 text-[12.5px] font-medium leading-snug text-ink">{a.titulo}</span>
                                    {!visto && (
                                      <span
                                        className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", nivel === "critico" ? "bg-critical" : nivel === "atencion" ? "bg-warning" : "bg-accent")}
                                      />
                                    )}
                                    {a.notificacion && (
                                      <button
                                        onClick={() => descartar(a)}
                                        className="-mr-1 -mt-0.5 rounded p-0.5 text-ink-3 opacity-0 transition-opacity hover:bg-surface-3 hover:text-ink focus-visible:opacity-100 group-hover/aviso:opacity-100"
                                        aria-label="Descartar aviso"
                                        title="Descartar"
                                      >
                                        <X className="size-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {a.texto && <p className="mt-0.5 text-[12px] leading-snug text-ink-3">{a.texto}</p>}
                                  {(variosModulos || a.fecha) && (
                                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-3">
                                      {variosModulos && a.modulo && <span className="rounded bg-surface-3 px-1.5 py-px font-medium text-ink-2">{MODULO_LABEL[a.modulo]}</span>}
                                      {a.fecha && <span>{haceCuanto(a.fecha)}</span>}
                                    </div>
                                  )}
                                  {a.accion?.href && (
                                    <Link
                                      href={a.accion.href}
                                      onClick={() => {
                                        leer(a);
                                        setAbierto(false);
                                      }}
                                      className="mt-1.5 inline-flex items-center gap-0.5 text-[12px] font-medium text-accent-strong hover:underline"
                                    >
                                      {a.accion.label} <ChevronRight className="size-3.5" />
                                    </Link>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                  {!lista.length && (
                    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-[12.5px] text-ink-3">
                      <CheckCheck className="size-6 text-good" />
                      Todo en orden: no hay nada para avisar.
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
