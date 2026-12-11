"use client";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  CircleAlert,
  Download,
  FileSpreadsheet,
  Loader2,
  Play,
  Trash2,
  UploadCloud,
  CircleCheck,
  CircleX,
  ChevronRight,
  History,
  FolderOpen,
} from "lucide-react";
import { api, ApiError, type ArchivoInfo, type Archivos, type CorridaResumen } from "@/lib/api";
import { usePuedeEditar } from "@/lib/hooks";
import { duracion, fechaCorta, fechaHora, mesCorto, num, pct, usd, cuenta } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Pill } from "@/components/ui/badges";
import { Dialogo } from "@/components/ui/dialogo";
import { JuegoCarrito } from "@/components/juego/carrito";
import { PanelArchivos, detalleArchivo } from "@/components/datos/panel-archivos";

const FASES = [
  { id: "preparacion", label: "Preparar archivos", desde: 0 },
  { id: "ingesta", label: "Leer planillas", desde: 0.02 },
  { id: "features", label: "Calcular señales", desde: 0.15 },
  { id: "backtest", label: "Medir precisión", desde: 0.35 },
  { id: "modelado", label: "Entrenar modelos", desde: 0.65 },
  { id: "orden", label: "Calcular la orden", desde: 0.85 },
  { id: "aprendizaje", label: "Evaluar órdenes previas", desde: 0.95 },
  { id: "guardado", label: "Guardar e indexar", desde: 0.97 },
];

const DESCRIPCION: Record<string, string> = {
  ventas: "Planilla del ERP con columnas AM aaaamm: ventas por mes, stock, en camino y pendientes.",
  maestro: "Qué máquina es cada familia: código y nombre de las herramientas (hoja «Grilla»).",
  historico: "Ventas de repuestos de años anteriores (EDINTOR) para alargar la historia del pronóstico.",
  taller: "Pedidos de repuestos del taller (señal temprana de demanda).",
  compras_herramientas:
    "Loading list de cada contenedor (Item No. + Qty). El nombre dice contenedor, fecha y marca. Suben un poco la compra de los repuestos de esas máquinas que se venden seguido.",
  pedidos:
    "Lo que pediste cada semana. Nombre: REPINGCO / NUEINGCO / REPWAD / NUEWAD + fecha (ej. REPINGCO10122026). Si un código no figura en camino, el sistema mira acá antes de volver a pedirlo.",
};

/** Qué pasa al subir otro archivo del mismo tipo */
const AL_SUBIR: Record<string, string> = {
  ventas: "Se suman: si un mes está en dos, gana el más nuevo. El stock sale siempre del más nuevo.",
  compras_herramientas: "Quedan todos como historial. Si volvés a subir el mismo contenedor, reemplaza solo a ese.",
  pedidos: "Se suman todas. Si volvés a subir la misma planilla (mismo nombre y fecha), reemplaza a la anterior.",
};

interface Subida {
  id: string;
  nombre: string;
  progreso: number;
  estado: "subiendo" | "ok" | "error";
  mensaje?: string;
}

function subirArchivo(file: File, onProgreso: (p: number) => void): Promise<ArchivoInfo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fd = new FormData();
    fd.append("file", file);
    xhr.open("POST", "/api/archivos");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgreso(e.loaded / e.total);
    xhr.onload = () => {
      let cuerpo: { detail?: string } & Partial<ArchivoInfo> = {};
      try {
        cuerpo = JSON.parse(xhr.responseText);
      } catch {
        /* sin JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(cuerpo as ArchivoInfo);
      else reject(new ApiError(xhr.status, typeof cuerpo.detail === "string" ? cuerpo.detail : `Error ${xhr.status}`));
    };
    xhr.onerror = () => reject(new ApiError(0, "Se cortó la conexión"));
    xhr.send(fd);
  });
}

function ZonaCarga({ puede }: { puede: boolean }) {
  const qc = useQueryClient();
  const [arrastrando, setArrastrando] = useState(false);
  const [subidas, setSubidas] = useState<Subida[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const contador = useRef(0);

  async function procesar(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const id = `${Date.now()}-${file.name}`;
      setSubidas((s): Subida[] => [{ id, nombre: file.name, progreso: 0, estado: "subiendo" as const }, ...s].slice(0, 6));
      try {
        const a = await subirArchivo(file, (p) => setSubidas((s) => s.map((x) => (x.id === id ? { ...x, progreso: p } : x))));
        const det = detalleArchivo(a);
        const rango = det ? ` · ${det}` : "";
        const r = a.resumen ?? {};
        setSubidas((s) => s.map((x) => (x.id === id ? { ...x, progreso: 1, estado: "ok", mensaje: `${a.etiqueta}${rango}` } : x)));
        toast.success(`Detectado: ${a.etiqueta}`, { description: `${file.name}${rango}` });
        (r.avisos ?? []).forEach((av) => toast.warning(av));
      } catch (e) {
        const msg = e instanceof ApiError ? e.message : "No se pudo subir";
        setSubidas((s) => s.map((x) => (x.id === id ? { ...x, estado: "error", mensaje: msg } : x)));
        toast.error(msg, { description: file.name });
      }
    }
    qc.invalidateQueries({ queryKey: ["archivos"] });
    qc.invalidateQueries({ queryKey: ["avisos"] });
  }

  return (
    <div>
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          contador.current++;
          setArrastrando(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => {
          contador.current--;
          if (contador.current <= 0) setArrastrando(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          contador.current = 0;
          setArrastrando(false);
          if (puede && e.dataTransfer.files.length) procesar(e.dataTransfer.files);
        }}
        onClick={() => puede && input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === "Enter" && puede && input.current?.click()}
        className={cn(
          "relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed px-6 py-10 text-center transition-all duration-200",
          arrastrando ? "scale-[1.01] border-accent bg-accent-wash" : "border-border-strong bg-surface-2 hover:border-accent/60 hover:bg-surface",
          !puede && "pointer-events-none opacity-60",
        )}
      >
        <motion.div animate={{ y: arrastrando ? -4 : 0, scale: arrastrando ? 1.08 : 1 }} className="mb-3 flex size-11 items-center justify-center rounded-xl border border-border bg-surface text-accent-strong shadow-card">
          <UploadCloud className="size-5" />
        </motion.div>
        <p className="text-[14px] font-medium">{arrastrando ? "Soltá para subir" : "Arrastrá las planillas o hacé clic"}</p>
        <p className="mt-1 text-[12.5px] text-ink-3">.xls, .xlsx o .csv · se detecta solo qué es cada archivo</p>
        <p className="mt-0.5 text-[12px] text-ink-3">
          Pedidos de la semana: nombralos <span className="font-mono text-ink-2">REPINGCO10122026</span>, <span className="font-mono text-ink-2">NUEINGCO…</span>, <span className="font-mono text-ink-2">REPWAD…</span> o{" "}
          <span className="font-mono text-ink-2">NUEWAD…</span>
        </p>
        <p className="mt-0.5 text-[12px] text-ink-3">
          Contenedores: subí la loading list tal cual (<span className="font-mono text-ink-2">Loading list of IN141N container on NOV. 29 2026…</span>)
        </p>
        <input ref={input} type="file" multiple accept=".xls,.xlsx,.csv" className="hidden" onChange={(e) => e.target.files && procesar(e.target.files)} />
      </div>
      <AnimatePresence initial={false}>
        {subidas.map((s) => (
          <motion.div key={s.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="mt-2 flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
              {s.estado === "subiendo" ? (
                <Loader2 className="size-4 animate-spin text-accent-strong" />
              ) : s.estado === "ok" ? (
                <CircleCheck className="size-4 text-good" />
              ) : (
                <CircleX className="size-4 text-critical" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium">{s.nombre}</div>
                {s.mensaje && <div className={cn("truncate text-[11.5px]", s.estado === "error" ? "text-critical" : "text-ink-3")}>{s.mensaje}</div>}
              </div>
              {s.estado === "subiendo" && (
                <div className="h-1 w-24 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.max(4, s.progreso * 100)}%` }} />
                </div>
              )}
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function Corriendo({ c, enGithub }: { c: CorridaResumen; enGithub?: boolean }) {
  const [ahora, setAhora] = useState(Date.now());
  const inicioFase = useRef<{ fase: string; t: number }>({ fase: c.fase, t: Date.now() });
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  if (inicioFase.current.fase !== c.fase) inicioFase.current = { fase: c.fase, t: Date.now() };
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [c.log]);

  const i = Math.max(0, FASES.findIndex((f) => f.id === c.fase));
  const desde = FASES[i]?.desde ?? 0;
  const hasta = FASES[i + 1]?.desde ?? 1;
  const dt = (ahora - inicioFase.current.t) / 1000;
  // interpolación suave dentro de la fase (la fase real llega del servidor)
  const mostrado = Math.max(c.progreso, desde + (hasta - desde) * (1 - Math.exp(-dt / 28)) * 0.92);

  const esperando = c.estado === "pendiente";
  const segEsperando = Math.max(0, Math.round((ahora - new Date(c.creada).getTime()) / 1000));
  return (
    <div className="space-y-4">
      {esperando && enGithub && (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-[12.5px] text-ink-2">
          <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-accent-strong" />
          <div>
            <div className="font-medium text-ink">GitHub está preparando una máquina para el modelo</div>
            <div className="tnum mt-0.5 text-ink-3">
              Suele tardar menos de un minuto · {segEsperando < 60 ? `${segEsperando} s` : `${Math.floor(segEsperando / 60)} min ${segEsperando % 60} s`}
            </div>
          </div>
        </div>
      )}
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[13px] font-medium">{c.mensaje ?? "En cola"}</span>
          <span className="tnum text-[12.5px] text-ink-3">{Math.round(mostrado * 100)}%</span>
        </div>
        <div className="relative h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${mostrado * 100}%` }} />
          <div className="absolute inset-y-0 left-0 w-1/3 animate-[barrido_1.6s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/30 to-transparent" />
        </div>
      </div>
      <ol className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        {FASES.map((f, j) => {
          const hecho = j < i;
          const actual = j === i;
          return (
            <li key={f.id} className={cn("flex items-center gap-2 text-[12.5px]", hecho ? "text-ink-2" : actual ? "font-medium text-ink" : "text-ink-3")}>
              <span
                className={cn(
                  "flex size-[18px] shrink-0 items-center justify-center rounded-full border text-[10px]",
                  hecho ? "border-good bg-good text-white" : actual ? "border-accent text-accent-strong" : "border-border-strong",
                )}
              >
                {hecho ? <Check className="size-3" strokeWidth={3} /> : actual ? <Loader2 className="size-3 animate-spin" /> : j + 1}
              </span>
              {f.label}
            </li>
          );
        })}
      </ol>
      {c.log && (
        <pre ref={log} className="max-h-48 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11.5px] leading-relaxed text-ink-2">
          {c.log.split("\n").slice(-60).join("\n")}
        </pre>
      )}
    </div>
  );
}

export default function DatosPagina() {
  const qc = useQueryClient();
  const puede = usePuedeEditar();
  const [borrar, setBorrar] = useState<ArchivoInfo | null>(null);
  /** Panel de archivos: undefined = cerrado, null = todos, "tipo" = solo ese tipo */
  const [panel, setPanel] = useState<string | null | undefined>(undefined);
  const [verCorrida, setVerCorrida] = useState<number | null>(null);
  const [juego, setJuego] = useState<{ id: number; cerrado: boolean } | null>(null);
  const { data: a } = useQuery({ queryKey: ["archivos"], queryFn: () => api<Archivos>("/archivos") });
  const { data: corridas } = useQuery({
    queryKey: ["corridas"],
    queryFn: () => api<CorridaResumen[]>("/corridas"),
    refetchInterval: (q) => (q.state.data?.some((c) => c.estado === "corriendo" || c.estado === "pendiente") ? 1500 : 15000),
  });
  const enCurso = corridas?.find((c) => c.estado === "corriendo" || c.estado === "pendiente");
  const { data: detalle } = useQuery({
    queryKey: ["corrida", enCurso?.id ?? verCorrida],
    queryFn: () => api<CorridaResumen>(`/corridas/${enCurso?.id ?? verCorrida}`),
    enabled: !!(enCurso || verCorrida),
    refetchInterval: enCurso ? 1200 : false,
  });

  useEffect(() => {
    if (enCurso && juego?.id !== enCurso.id) setJuego({ id: enCurso.id, cerrado: false });
  }, [enCurso, juego?.id]);
  const finJuego = juego && !enCurso ? corridas?.find((c) => c.id === juego.id)?.estado : undefined;

  const previo = useRef<number | null>(null);
  useEffect(() => {
    // al terminar una corrida, refrescar todo lo que depende de ella
    if (previo.current && !enCurso) {
      const fin = corridas?.find((c) => c.id === previo.current);
      if (fin?.estado === "ok") {
        toast.success("Corrida lista", { description: `${num(Number(fin.resumen?.skus_a_comprar ?? 0))} repuestos a comprar · ${usd(Number(fin.resumen?.inversion_usd ?? 0))}` });
        qc.invalidateQueries();
      } else if (fin?.estado === "error") toast.error("La corrida falló", { description: fin.error ?? undefined });
    }
    previo.current = enCurso?.id ?? null;
  }, [enCurso, corridas, qc]);

  const lanzar = useMutation({
    mutationFn: () => api<CorridaResumen>("/corridas", { method: "POST" }),
    onSuccess: () => {
      toast("Procesando…", {
        description:
          a?.ejecutor === "github"
            ? "Corre en GitHub Actions y tarda unos 5 minutos. Podés cerrar la página."
            : "Tarda un par de minutos. Podés seguir usando el sistema.",
      });
      qc.invalidateQueries({ queryKey: ["corridas"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => {
      toast.error(e instanceof ApiError ? e.message : "No se pudo iniciar");
      qc.invalidateQueries({ queryKey: ["corridas"] });
    },
  });
  const activar = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) => api(`/archivos/${id}`, { method: "PATCH", json: { activo } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["archivos"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo cambiar"),
  });
  const eliminar = useMutation({
    mutationFn: (id: number) => api(`/archivos/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Archivo eliminado");
      setBorrar(null);
      qc.invalidateQueries({ queryKey: ["archivos"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo eliminar"),
  });

  const hayVentas = (a?.tipos.find((t) => t.tipo === "ventas")?.activos ?? 0) > 0;

  return (
    <Pagina>
      <Encabezado titulo="Datos" sub="Subí las planillas, revisá qué está activo y procesá. Cada corrida guarda los archivos que usó." />
      <div className="grid grid-cols-1 gap-4 px-8 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-4">
          <AnimatePresence initial={false}>
            {juego && !juego.cerrado && (
              <motion.div key="juego" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}>
                <JuegoCarrito
                  fin={finJuego === "ok" ? "ok" : finJuego === "error" ? "error" : undefined}
                  onCerrar={() => setJuego((j) => (j ? { ...j, cerrado: true } : j))}
                />
              </motion.div>
            )}
          </AnimatePresence>
          <Card className="p-5">
            <ZonaCarga puede={puede} />
          </Card>

          {/* estado por tipo */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {(a?.tipos ?? []).map((t) => {
              const activos = (a?.archivos ?? []).filter((x) => x.tipo === t.tipo && x.activo);
              const fechas = t.tipo === "pedidos" ? activos.map((x) => String(x.resumen?.fecha ?? "")).filter(Boolean).sort() : [];
              const desde = (t.tipo === "pedidos" ? fechas[0] : activos.map((x) => x.resumen?.desde).filter(Boolean).sort()[0]) as string | undefined;
              const hasta = (t.tipo === "pedidos" ? fechas.at(-1) : activos.map((x) => x.resumen?.hasta).filter(Boolean).sort().at(-1)) as string | undefined;
              const fmt = (v: string) => (t.tipo === "pedidos" ? fechaCorta(v).slice(0, 5) : mesCorto(v));
              return (
                <div key={t.tipo} className={cn("card p-4", t.obligatorio && !t.activos && "border-warning/50")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={cn("flex size-7 items-center justify-center rounded-lg border", t.activos ? "border-good/30 bg-good-wash text-good" : "border-border bg-surface-2 text-ink-3")}>
                        {t.activos ? <Check className="size-3.5" strokeWidth={2.5} /> : <FileSpreadsheet className="size-3.5" />}
                      </span>
                      <span className="text-[13px] font-semibold">{t.etiqueta}</span>
                    </div>
                    {t.obligatorio ? <Pill tono={t.activos ? "neutro" : "aviso"}>Obligatorio</Pill> : <Pill>Opcional</Pill>}
                  </div>
                  <p className="mt-2 text-[12px] leading-snug text-ink-3">{DESCRIPCION[t.tipo]}</p>
                  <p className="mt-1 text-[11.5px] leading-snug text-ink-3">
                    <span className="font-medium text-ink-2">{t.multiple ? "Varios a la vez." : "Uno a la vez."}</span>{" "}
                    {AL_SUBIR[t.tipo] ?? "Al subir uno nuevo, reemplaza al anterior (el viejo queda guardado e inactivo)."}
                  </p>
                  <div className="mt-3 border-t border-border pt-2.5 text-[12px]">
                    {activos.length ? (
                      <div className="flex items-center gap-2">
                        <FileSpreadsheet className="size-3.5 shrink-0 text-good" />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink" title={activos.map((x) => x.nombre).join("\n")}>
                          {activos[0].nombre}
                        </span>
                        {(activos.length > 1 || t.total > activos.length) && (
                          <button
                            onClick={() => setPanel(t.tipo)}
                            className="shrink-0 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent-strong"
                          >
                            {activos.length > 1 ? `+${activos.length - 1} · ver más` : "ver historial"}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-3">Sin cargar</span>
                        {t.total > 0 && (
                          <button onClick={() => setPanel(t.tipo)} className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 hover:border-accent/50 hover:text-accent-strong">
                            {cuenta(t.total, "inactivo")}
                          </button>
                        )}
                      </div>
                    )}
                    {(activos.length > 0 || t.tipo === "compras_herramientas") && (
                      <div className="mt-1 flex items-center justify-between gap-2 pl-[22px] text-[11.5px] text-ink-3">
                        <span className="truncate">{activos.length ? (activos.length > 1 ? `${activos.length} activos` : detalleArchivo(activos[0])) : ""}</span>
                        {desde && hasta && activos.length > 1 ? (
                          <span className="tnum shrink-0">
                            {fmt(desde)} → <span className="font-medium text-ink-2">{fmt(hasta)}</span>
                          </span>
                        ) : t.tipo === "compras_herramientas" ? (
                          <a href="/api/archivos/plantilla/compras_herramientas" className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-strong hover:underline">
                            <Download className="size-3" /> Plantilla
                          </a>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {(() => {
            const todos = a?.archivos ?? [];
            const activosN = todos.filter((x) => x.activo).length;
            const conAvisos = todos.filter((x) => x.activo && (x.resumen?.avisos?.length ?? 0) > 0).length;
            return (
              <button
                onClick={() => setPanel(null)}
                disabled={!todos.length}
                className="card group flex w-full items-center gap-4 p-4 text-left transition-[border-color,box-shadow] hover:border-accent/40 hover:shadow-pop disabled:pointer-events-none disabled:opacity-60"
              >
                <span className="relative grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-surface-2 text-ink-2">
                  <FolderOpen className="size-[18px]" />
                  {todos.length > 0 && (
                    <span className="tnum absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-accent px-1 text-center text-[10.5px] font-semibold leading-[18px] text-white">
                      {todos.length > 99 ? "99+" : todos.length}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-semibold">Archivos cargados</span>
                  <span className="block truncate text-[12px] text-ink-3">
                    {todos.length
                      ? `${cuenta(todos.length, "archivo")} · ${cuenta(activosN, "activo")}${conAvisos ? ` · ${cuenta(conAvisos, "con aviso", "con avisos")}` : ""} · bajar, activar o eliminar`
                      : "Todavía no subiste nada"}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-accent-strong">
                  Ver todos <ChevronRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            );
          })()}
        </div>

        {/* columna derecha: procesar + historial */}
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="p-5">
              <h3 className="text-[13.5px] font-semibold">Procesar</h3>
              <p className="mt-0.5 text-[12.5px] text-ink-3">Recalcula pronósticos, precisión y la orden con los archivos activos. Las decisiones ya tomadas quedan en la corrida anterior.</p>
              <div className="mt-4">
                {enCurso ? (
                  <Corriendo c={detalle && detalle.id === enCurso.id ? detalle : enCurso} enGithub={a?.ejecutor === "github"} />
                ) : (
                  <>
                    {a?.cambios_sin_procesar && (
                      <div className="mb-3 flex items-start gap-2 rounded-lg border border-accent/30 bg-accent-wash px-3 py-2 text-[12.5px]">
                        <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-accent-strong" />
                        Hay cambios en los archivos que la orden actual no incluye.
                      </div>
                    )}
                    {!hayVentas && (
                      <div className="mb-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-wash px-3 py-2 text-[12.5px]">
                        <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
                        Falta la planilla de ventas y stock.
                      </div>
                    )}
                    <Boton variante="primario" tamano="lg" className="w-full" icono={<Play className="size-4" />} disabled={!puede || !hayVentas} cargando={lanzar.isPending} onClick={() => lanzar.mutate()}>
                      Procesar ahora
                    </Boton>
                    {a?.ejecutor === "github" && (
                      <p className="mt-2.5 text-center text-[12px] text-ink-3">
                        Corre en GitHub Actions y tarda unos 5 minutos. Podés cerrar la página: el resultado queda guardado.
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              titulo="Historial de corridas"
              sub="La última correcta es la vigente"
              acciones={
                <Link href="/historial" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent-strong hover:underline">
                  Órdenes anteriores <ChevronRight className="size-3.5" />
                </Link>
              }
            />
            <ul className="mt-3 divide-y divide-border border-t border-border">
              {(corridas ?? []).slice(0, 12).map((c, idx) => {
                const vigente = c.estado === "ok" && corridas?.findIndex((x) => x.estado === "ok") === idx;
                return (
                  <li key={c.id}>
                    <button onClick={() => setVerCorrida(c.id)} className="group flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-surface-2">
                      <span className="flex size-6 items-center justify-center">
                        {c.estado === "ok" ? (
                          <CircleCheck className="size-4 text-good" />
                        ) : c.estado === "error" ? (
                          <CircleX className="size-4 text-critical" />
                        ) : (
                          <Loader2 className="size-4 animate-spin text-accent-strong" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-[12.5px] font-medium">
                          Corrida #{c.id}
                          {vigente && <Pill tono="acento">Vigente</Pill>}
                        </span>
                        <span className="block truncate text-[11.5px] text-ink-3">
                          {fechaHora(c.creada)} · {c.iniciada_por ?? "importación"}
                          {c.estado === "ok" && ` · ${duracion(c.inicio, c.fin)}`}
                        </span>
                      </span>
                      {c.estado === "ok" && c.resumen && (
                        <span className="text-right">
                          <span className="tnum block text-[12.5px] font-medium">{usd(c.orden_limitada ? c.orden_limitada.usd : Number(c.resumen.inversion_usd))}</span>
                          <span className="tnum block text-[11.5px] text-ink-3">
                            {c.orden_limitada ? `límite ${num(c.orden_limitada.limite)} de ${num(c.orden_limitada.sugeridas)}` : c.precision != null ? `WAPE ${pct(c.precision, 1)}` : ""}
                          </span>
                        </span>
                      )}
                      <ChevronRight className="size-3.5 text-ink-3 opacity-0 group-hover:opacity-100" />
                    </button>
                  </li>
                );
              })}
              {!corridas?.length && (
                <li className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-ink-3">
                  <History className="size-4" /> Todavía no se procesó nada.
                </li>
              )}
            </ul>
          </Card>
        </div>
      </div>

      <PanelArchivos
        abierto={panel !== undefined}
        tipoInicial={panel ?? null}
        datos={a}
        puede={puede}
        onCerrar={() => !borrar && setPanel(undefined)}
        onActivar={(id, activo) => activar.mutate({ id, activo })}
        onBorrar={setBorrar}
      />

      <Dialogo
        abierto={!!borrar}
        onCerrar={() => setBorrar(null)}
        titulo="¿Eliminar el archivo?"
        descripcion={borrar ? `«${borrar.nombre}» se borra del servidor. Las corridas pasadas no cambian.` : ""}
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setBorrar(null)}>
              Cancelar
            </Boton>
            <Boton variante="peligro" icono={<Trash2 className="size-3.5" />} cargando={eliminar.isPending} onClick={() => borrar && eliminar.mutate(borrar.id)}>
              Eliminar
            </Boton>
          </>
        }
      />

      <Dialogo abierto={!!verCorrida && !enCurso} onCerrar={() => setVerCorrida(null)} titulo={`Corrida #${verCorrida ?? ""}`} descripcion={detalle ? `${fechaHora(detalle.creada)} · ${detalle.estado === "ok" ? "correcta" : detalle.estado}` : ""} ancho={640}>
        {detalle && detalle.id === verCorrida && (
          <div className="space-y-3">
            {detalle.error && <p className="rounded-lg border border-critical/25 bg-critical-wash px-3 py-2 text-[12.5px]">{detalle.error}</p>}
            {detalle.archivos && (
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-2">Archivos usados</div>
                <ul className="space-y-1 text-[12.5px]">
                  {detalle.archivos.map((f) => (
                    <li key={f.id} className="flex items-center gap-2">
                      <FileSpreadsheet className="size-3.5 text-ink-3" /> {f.nombre} <span className="text-ink-3">· {f.tipo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {detalle.log && <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink-2">{detalle.log}</pre>}
          </div>
        )}
      </Dialogo>
    </Pagina>
  );
}
