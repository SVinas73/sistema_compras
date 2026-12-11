"use client";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "motion/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Check, Download, Keyboard, RotateCcw, Search, TriangleAlert, X, Circle, ListFilter, PackageCheck } from "lucide-react";
import { api, type Estado, type FilaOrden, type Orden, type Urgencia } from "@/lib/api";
import { useDebounce, usePuedeEditar } from "@/lib/hooks";
import { useSku } from "@/lib/navegacion";
import { useAjustar, useLote } from "@/lib/orden";
import { mesLargo, num, usd, cuenta } from "@/lib/format";
import { URGENCIA, URGENCIAS } from "@/lib/urgencia";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Campo } from "@/components/ui/campo";
import { Segmentado } from "@/components/ui/segmentado";
import { BadgeClase, BadgeUrgencia } from "@/components/ui/badges";
import { Stepper } from "@/components/ui/stepper";
import { Kbd } from "@/components/ui/kbd";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Dialogo } from "@/components/ui/dialogo";
import { Sparkline } from "@/components/charts/areas";
import { BotonLimite, DialogoFuera, DialogoLimite } from "@/components/orden/limite";

type Orden_ = "urgencia" | "cod" | "ventas_3m" | "stock" | "alcance" | "cantidad" | "inversion";
const COLS = "grid-cols-[40px_minmax(280px,2.6fr)_112px_44px_86px_72px_62px_72px_70px_118px_90px_96px]";
const ALTO_FILA = 54;

function Encab({ id, children, orden, setOrden, className }: { id?: Orden_; children: React.ReactNode; orden: { c: Orden_; asc: boolean }; setOrden: (o: { c: Orden_; asc: boolean }) => void; className?: string }) {
  const activo = id && orden.c === id;
  if (!id) return <div className={cn("px-2", className)}>{children}</div>;
  return (
    <button
      onClick={() => setOrden({ c: id, asc: activo ? !orden.asc : id === "cod" || id === "alcance" || id === "urgencia" })}
      className={cn("group flex items-center gap-1 px-2 hover:text-ink", activo && "text-ink", className)}
      aria-sort={activo ? (orden.asc ? "ascending" : "descending") : "none"}
    >
      {children}
      {activo ? (orden.asc ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowDown className="size-3 opacity-0 group-hover:opacity-40" />}
    </button>
  );
}

function Chip({ activo, onClick, children, contador }: { activo: boolean; onClick: () => void; children: React.ReactNode; contador?: number }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={activo}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border pl-2 pr-2.5 text-[12.5px] font-medium transition-all active:scale-[0.97]",
        activo ? "border-accent/50 bg-accent-wash text-ink" : "border-border bg-surface text-ink-2 hover:border-border-strong hover:text-ink",
      )}
    >
      {children}
      {contador != null && <span className="tnum text-[11px] text-ink-3">{contador}</span>}
    </button>
  );
}

function Fila({
  f,
  i,
  sel,
  foco,
  onSel,
  onFoco,
  puede,
  inicio,
}: {
  f: FilaOrden;
  i: number;
  sel: boolean;
  foco: boolean;
  onSel: (cod: string, shift: boolean) => void;
  onFoco: (i: number) => void;
  puede: boolean;
  inicio: number;
}) {
  const { abrir } = useSku();
  const ajustar = useAjustar();
  const descartado = f.estado === "descartado";
  return (
    <div
      role="row"
      aria-selected={sel}
      data-indice={i}
      onClick={() => {
        onFoco(i);
        abrir(f.cod);
      }}
      className={cn(
        "absolute left-0 right-0 grid cursor-pointer items-center border-b border-border text-[13px] transition-colors",
        COLS,
        sel ? "bg-accent-wash" : foco ? "bg-surface-2" : "hover:bg-surface-2",
        descartado && "text-ink-3",
      )}
      style={{ height: ALTO_FILA, transform: `translateY(${inicio}px)` }}
    >
      {foco && <span className="absolute inset-y-0 left-0 w-[2px] bg-accent" />}
      <div className="flex justify-center" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={sel}
          onChange={(e) => onSel(f.cod, (e.nativeEvent as MouseEvent).shiftKey)}
          className="size-[15px] cursor-pointer rounded accent-[var(--accent)]"
          aria-label={`Seleccionar ${f.cod}`}
        />
      </div>
      <div className="min-w-0 px-2">
        <div className="flex items-baseline gap-2">
          <span className={cn("shrink-0 whitespace-nowrap font-mono text-[12.5px] font-medium", descartado && "line-through decoration-ink-3/60")}>{f.cod}</span>
          <span className="min-w-0 truncate text-ink-2">{f.nom}</span>
          {f.alerta && <TriangleAlert className="size-3.5 shrink-0 translate-y-[2px] text-critical" aria-label={f.alerta} />}
          {!!f.ya_pedido && (
            <span className="inline-flex shrink-0 translate-y-[1px] items-center gap-1 rounded-full border border-accent/40 bg-accent-wash px-1.5 text-[10.5px] font-medium text-accent-strong" title={`Ya pedido: ${f.ya_pedido_ref ?? ""}`}>
              <PackageCheck className="size-3" /> ya pedido {num(f.ya_pedido)}
            </span>
          )}
        </div>
        <div className="truncate text-[11.5px] text-ink-3">{f.maquina ?? f.familia}</div>
      </div>
      <div className="px-2">
        <BadgeUrgencia u={f.urgencia} />
      </div>
      <div className="px-2">
        <BadgeClase clase={f.clase} />
      </div>
      <div className="px-2">
        <Sparkline valores={f.spark} />
      </div>
      <div className="tnum px-2 text-right">{num(f.ventas_3m)}</div>
      <div className={cn("tnum px-2 text-right", f.stock <= 0 && !descartado && "font-medium text-critical")}>{num(f.stock)}</div>
      <div className="tnum px-2 text-right text-ink-2">{f.alcance == null ? "—" : `${num(Math.max(0, f.alcance), 1)} m`}</div>
      <div className="tnum px-2 text-right text-ink-3">{num(f.sugerido)}</div>
      <div className="flex justify-end px-2">
        <Stepper etiqueta={`Cantidad a comprar de ${f.cod}`} valor={f.cantidad} paso={f.caja} deshabilitado={!puede || descartado} onCambiar={(v) => ajustar.mutate({ cod: f.cod, cambio: { cantidad: v } })} />
      </div>
      <div className={cn("tnum px-2 text-right font-medium", descartado && "font-normal line-through decoration-ink-3/60")}>{usd(f.inversion)}</div>
      <div className="flex items-center justify-end gap-1 pr-3" onClick={(e) => e.stopPropagation()}>
        <button
          disabled={!puede}
          onClick={() => ajustar.mutate({ cod: f.cod, cambio: { estado: f.estado === "descartado" ? "pendiente" : "descartado" } })}
          className={cn(
            "flex size-7 items-center justify-center rounded-lg border transition-all active:scale-90 disabled:opacity-40",
            descartado ? "border-ink-3/40 bg-surface-3 text-ink" : "border-transparent text-ink-3 hover:border-border hover:bg-surface hover:text-ink",
          )}
          title={descartado ? "Volver a pendiente (D)" : "Descartar (D)"}
          aria-label={descartado ? "Volver a pendiente" : "Descartar"}
        >
          <X className="size-3.5" strokeWidth={2.5} />
        </button>
        <button
          disabled={!puede}
          onClick={() => ajustar.mutate({ cod: f.cod, cambio: { estado: f.estado === "aprobado" ? "pendiente" : "aprobado" } })}
          className={cn(
            "flex size-7 items-center justify-center rounded-lg border transition-all active:scale-90 disabled:opacity-40",
            f.estado === "aprobado" ? "border-good bg-good text-white shadow-[0_1px_6px_-1px_var(--good)]" : "border-border bg-surface text-ink-3 hover:border-good/60 hover:text-good",
          )}
          title={f.estado === "aprobado" ? "Volver a pendiente (A)" : "Aprobar (A)"}
          aria-label={f.estado === "aprobado" ? "Volver a pendiente" : "Aprobar"}
        >
          <Check className="size-3.5" strokeWidth={3} />
        </button>
      </div>
    </div>
  );
}

function OrdenInner() {
  const params = useSearchParams();
  const router = useRouter();
  const puede = usePuedeEditar();
  const { abrir, sku } = useSku();
  const ajustar = useAjustar();
  const lote = useLote();
  const { data, isLoading } = useQuery({ queryKey: ["orden"], queryFn: () => api<Orden>("/orden"), staleTime: 60_000 });

  const [q, setQ] = useState(params.get("q") ?? "");
  const qd = useDebounce(q.toLowerCase().trim(), 120);
  const [estado, setEstado] = useState<"todos" | Estado>((params.get("estado") as Estado) ?? "todos");
  const [urg, setUrg] = useState<Set<Urgencia>>(() => new Set((params.get("urgencia")?.split(",").filter(Boolean) as Urgencia[]) ?? []));
  const [clases, setClases] = useState<Set<string>>(() => new Set(params.get("clase")?.split(",").filter(Boolean) ?? []));
  const [soloAlerta, setSoloAlerta] = useState(false);
  const [orden, setOrden] = useState<{ c: Orden_; asc: boolean }>({ c: "urgencia", asc: true });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [foco, setFoco] = useState(-1);
  const [ayuda, setAyuda] = useState(false);
  const [verCubiertos, setVerCubiertos] = useState(false);
  const [verLimite, setVerLimite] = useState(false);
  const [verFuera, setVerFuera] = useState(false);
  const cubiertos = data?.cubiertos ?? [];
  const lim = data?.limite;
  const dialogo = ayuda || verCubiertos || verLimite || verFuera;
  const ultimoSel = useRef<string | null>(null);

  // reflejar filtros en la URL (compartibles)
  useEffect(() => {
    const p = new URLSearchParams();
    if (urg.size) p.set("urgencia", [...urg].join(","));
    if (clases.size) p.set("clase", [...clases].join(","));
    if (estado !== "todos") p.set("estado", estado);
    if (qd) p.set("q", qd);
    if (sku) p.set("sku", sku);
    const s = p.toString();
    router.replace(s ? `/orden?${s}` : "/orden", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urg, clases, estado, qd]);

  const filas = data?.filas ?? [];
  const base = useMemo(
    () =>
      filas.filter(
        (f) =>
          (!urg.size || urg.has(f.urgencia)) &&
          (!clases.size || clases.has(f.clase)) &&
          (!soloAlerta || !!f.alerta) &&
          (!qd || f.cod.toLowerCase().includes(qd) || (f.nom ?? "").toLowerCase().includes(qd) || (f.maquina ?? "").toLowerCase().includes(qd) || f.familia.toLowerCase().includes(qd)),
      ),
    [filas, urg, clases, soloAlerta, qd],
  );
  const conteoEstado = useMemo(() => {
    const c = { todos: base.length, pendiente: 0, aprobado: 0, descartado: 0 } as Record<string, number>;
    base.forEach((f) => c[f.estado]++);
    return c;
  }, [base]);
  const visibles = useMemo(() => {
    const v = estado === "todos" ? base : base.filter((f) => f.estado === estado);
    const dir = orden.asc ? 1 : -1;
    const val = (f: FilaOrden): number | string => {
      switch (orden.c) {
        case "urgencia":
          return URGENCIA[f.urgencia].orden * 1e6 - f.ventas_3m;
        case "cod":
          return f.cod;
        case "alcance":
          return f.alcance ?? 999;
        default:
          return f[orden.c] as number;
      }
    };
    return [...v].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }, [base, estado, orden]);

  const conteoUrg = useMemo(() => {
    const c: Record<string, number> = {};
    filas.forEach((f) => (c[f.urgencia] = (c[f.urgencia] ?? 0) + 1));
    return c;
  }, [filas]);

  const totales = useMemo(() => {
    let usdT = 0,
      uds = 0,
      aprob = 0;
    visibles.forEach((f) => {
      if (f.estado !== "descartado") {
        usdT += f.inversion;
        uds += f.cantidad;
      }
      if (f.estado === "aprobado") aprob += f.inversion;
    });
    return { usd: usdT, uds, aprob };
  }, [visibles]);

  const selFilas = visibles.filter((f) => sel.has(f.cod));
  const usdSel = selFilas.reduce((a, f) => a + f.inversion, 0);

  const contenedor = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: visibles.length, getScrollElement: () => contenedor.current, estimateSize: () => ALTO_FILA, overscan: 12 });

  const seleccionar = useCallback(
    (cod: string, shift: boolean) => {
      setSel((s) => {
        const n = new Set(s);
        if (shift && ultimoSel.current) {
          const a = visibles.findIndex((f) => f.cod === ultimoSel.current);
          const b = visibles.findIndex((f) => f.cod === cod);
          const [i, j] = a < b ? [a, b] : [b, a];
          visibles.slice(i, j + 1).forEach((f) => n.add(f.cod));
        } else if (n.has(cod)) n.delete(cod);
        else n.add(cod);
        ultimoSel.current = cod;
        return n;
      });
    },
    [visibles],
  );

  const aplicarLote = (e: Estado) => {
    const cods = [...sel];
    lote.mutate(
      { cods, estado: e },
      {
        onSuccess: (r) => {
          toast.success(`${cuenta(r.actualizados, "repuesto")} ${r.actualizados === 1 ? (e === "aprobado" ? "aprobado" : e === "descartado" ? "descartado" : "vuelve a pendiente") : e === "aprobado" ? "aprobados" : e === "descartado" ? "descartados" : "vuelven a pendiente"}`);
          setSel(new Set());
        },
      },
    );
  };

  // atajos de teclado
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (sku || dialogo) return; // con el panel o un diálogo abierto no se navega la tabla
      const k = e.key.toLowerCase();
      const mover = (d: number) => {
        e.preventDefault();
        setFoco((i) => {
          const n = Math.max(0, Math.min(visibles.length - 1, i + d));
          v.scrollToIndex(n, { align: "auto" });
          return n;
        });
      };
      const actual = visibles[foco];
      if (k === "j" || e.key === "ArrowDown") mover(1);
      else if (k === "k" || e.key === "ArrowUp") mover(-1);
      else if (e.key === "Enter" && actual) abrir(actual.cod);
      else if (k === "x" && actual) seleccionar(actual.cod, e.shiftKey);
      else if (k === "a" && puede) {
        if (e.shiftKey && sel.size) aplicarLote("aprobado");
        else if (actual) {
          ajustar.mutate({ cod: actual.cod, cambio: { estado: actual.estado === "aprobado" ? "pendiente" : "aprobado" } });
          setFoco((i) => Math.min(visibles.length - 1, i + 1));
        }
      } else if (k === "d" && puede) {
        if (e.shiftKey && sel.size) aplicarLote("descartado");
        else if (actual) {
          ajustar.mutate({ cod: actual.cod, cambio: { estado: actual.estado === "descartado" ? "pendiente" : "descartado" } });
          setFoco((i) => Math.min(visibles.length - 1, i + 1));
        }
      } else if (e.key === "Escape") setSel(new Set());
      else if (e.key === "?") setAyuda(true);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibles, foco, sel, puede, sku, dialogo]);

  const toggle = <T,>(s: Set<T>, x: T) => {
    const n = new Set(s);
    if (n.has(x)) n.delete(x);
    else n.add(x);
    return n;
  };
  const hayFiltros = urg.size || clases.size || soloAlerta || qd || estado !== "todos";
  const todosSel = visibles.length > 0 && visibles.every((f) => sel.has(f.cod));

  return (
    <div className="flex h-dvh flex-col">
      <header className="px-8 pb-4 pt-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.022em]">Orden de compra</h1>
            <p className="mt-1 text-[13.5px] text-ink-2">
              {data ? (
                <>
                  {lim?.limite != null ? (
                    <>
                      {num(filas.length)} de {num(lim.sugeridas)} repuestos sugeridos
                    </>
                  ) : (
                    <>{num(filas.length)} repuestos sugeridos</>
                  )}{" "}
                  con ventas hasta <span className="capitalize">{mesLargo(data.datos_hasta)}</span>. Ajustá cantidades, aprobá y exportá.
                  {lim?.limite != null && lim.fuera > 0 && (
                    <button
                      onClick={() => setVerFuera(true)}
                      className="ml-2 inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-0.5 align-[1px] text-[12px] font-medium text-ink-2 transition-colors hover:bg-border"
                    >
                      <ListFilter className="size-3.5" />
                      {cuenta(lim.fuera, "sugerido", "sugeridos")} afuera por el límite
                    </button>
                  )}
                  {cubiertos.length > 0 && (
                    <button
                      onClick={() => setVerCubiertos(true)}
                      className="ml-2 inline-flex items-center gap-1 rounded-full bg-accent-wash px-2 py-0.5 align-[1px] text-[12px] font-medium text-accent-strong transition-colors hover:bg-accent/25"
                    >
                      <PackageCheck className="size-3.5" />
                      {cuenta(cubiertos.length, "código ya pedido", "códigos ya pedidos")} en planillas semanales
                    </button>
                  )}
                </>
              ) : (
                "Cargando…"
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Boton variante="fantasma" icono={<Keyboard className="size-4" />} onClick={() => setAyuda(true)}>
              Atajos
            </Boton>
            {data?.editable !== false && <BotonLimite lim={lim} puede={puede} onAbrir={() => setVerLimite(true)} />}
            <Boton icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/orden/export.xlsx?incluir_pendientes=false")}>
              Sólo aprobados
            </Boton>
            <Boton variante="primario" icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/orden/export.xlsx")}>
              Exportar Excel
            </Boton>
          </div>
        </div>

        {/* filtros: una sola fila, arriba de todo lo que afectan */}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Campo icono={<Search />} placeholder="Código, nombre o máquina" value={q} onChange={(e) => setQ(e.target.value)} className="w-[220px]" fin={q ? <button onClick={() => setQ("")} className="text-ink-3 hover:text-ink" aria-label="Limpiar"><X className="size-3.5" /></button> : undefined} />
          <Segmentado
            valor={estado}
            onChange={setEstado}
            opciones={[
              { valor: "todos", label: "Todos", contador: conteoEstado.todos },
              { valor: "pendiente", label: "Pendientes", contador: conteoEstado.pendiente },
              { valor: "aprobado", label: "Aprobados", contador: conteoEstado.aprobado },
              { valor: "descartado", label: "Descartados", contador: conteoEstado.descartado },
            ]}
          />
          <div className="mx-1 h-5 w-px bg-border" />
          {URGENCIAS.map((u) => {
            const I = URGENCIA[u].icon;
            return (
              <Chip key={u} activo={urg.has(u)} onClick={() => setUrg((s) => toggle(s, u))} contador={conteoUrg[u] ?? 0}>
                <I className="size-3.5" style={{ color: URGENCIA[u].color }} strokeWidth={2.25} />
                {URGENCIA[u].corto}
              </Chip>
            );
          })}
          <div className="mx-1 h-5 w-px bg-border" />
          <div className="inline-flex h-7 items-center rounded-full border border-border bg-surface pl-2.5 pr-0.5 text-[12.5px] text-ink-3">
            Clase
            {["A", "B", "C"].map((c) => (
              <button
                key={c}
                onClick={() => setClases((s) => toggle(s, c))}
                aria-pressed={clases.has(c)}
                className={cn(
                  "ml-0.5 flex size-6 items-center justify-center rounded-full text-[12px] font-semibold transition-colors",
                  clases.has(c) ? "bg-accent text-accent-ink" : "text-ink-2 hover:bg-surface-3 hover:text-ink",
                )}
              >
                {c}
              </button>
            ))}
          </div>
          <Chip activo={soloAlerta} onClick={() => setSoloAlerta((v) => !v)}>
            <TriangleAlert className="size-3.5 text-critical" />
            Con alerta
          </Chip>
          {hayFiltros ? (
            <button
              onClick={() => {
                setUrg(new Set());
                setClases(new Set());
                setSoloAlerta(false);
                setQ("");
                setEstado("todos");
              }}
              className="ml-1 inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-3 hover:text-ink"
            >
              <RotateCcw className="size-3.5" /> Limpiar filtros
            </button>
          ) : null}
        </div>
      </header>

      {/* tabla */}
      <div className="mx-8 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <div role="row" className={cn("grid h-10 shrink-0 items-center border-b border-border bg-surface-2 text-[11.5px] font-medium text-ink-3", COLS)}>
          <div className="flex justify-center">
            <input
              type="checkbox"
              checked={todosSel}
              onChange={() => setSel(todosSel ? new Set() : new Set(visibles.map((f) => f.cod)))}
              className="size-[15px] cursor-pointer accent-[var(--accent)]"
              aria-label="Seleccionar todos los visibles"
            />
          </div>
          <Encab id="cod" orden={orden} setOrden={setOrden}>Repuesto</Encab>
          <Encab id="urgencia" orden={orden} setOrden={setOrden}>Urgencia</Encab>
          <Encab orden={orden} setOrden={setOrden}>ABC</Encab>
          <Encab orden={orden} setOrden={setOrden}>12 meses</Encab>
          <Encab id="ventas_3m" orden={orden} setOrden={setOrden} className="justify-end whitespace-nowrap">Vend. 3m</Encab>
          <Encab id="stock" orden={orden} setOrden={setOrden} className="justify-end">Stock</Encab>
          <Encab id="alcance" orden={orden} setOrden={setOrden} className="justify-end">Alcanza</Encab>
          <Encab orden={orden} setOrden={setOrden} className="text-right">Sugerido</Encab>
          <Encab id="cantidad" orden={orden} setOrden={setOrden} className="justify-end">Comprar</Encab>
          <Encab id="inversion" orden={orden} setOrden={setOrden} className="justify-end">Inversión</Encab>
          <Encab orden={orden} setOrden={setOrden} className="pr-3 text-right">Decisión</Encab>
        </div>
        <div ref={contenedor} className="relative min-h-0 flex-1 overflow-auto" role="grid" aria-rowcount={visibles.length}>
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 10 }).map((_, i) => (
                <Cargando key={i} alto={42} />
              ))}
            </div>
          ) : visibles.length === 0 ? (
            <Vacio icono={<ListFilter />} titulo="Ningún repuesto coincide" texto="Probá sacar algún filtro." />
          ) : (
            <div style={{ height: v.getTotalSize(), position: "relative" }}>
              {v.getVirtualItems().map((it) => {
                const f = visibles[it.index];
                return <Fila key={f.cod} f={f} i={it.index} inicio={it.start} sel={sel.has(f.cod)} foco={foco === it.index} onSel={seleccionar} onFoco={setFoco} puede={puede} />;
              })}
            </div>
          )}
        </div>
        {/* totales del conjunto filtrado */}
        <div className="flex h-11 shrink-0 items-center gap-6 border-t border-border bg-surface-2 px-4 text-[12.5px]">
          <span className="text-ink-3">
            <span className="tnum font-medium text-ink">{num(visibles.length)}</span> repuestos
          </span>
          <span className="text-ink-3">
            <span className="tnum font-medium text-ink">{num(totales.uds)}</span> unidades
          </span>
          <span className="flex items-center gap-1.5 text-ink-3">
            <Circle className="size-2 fill-good text-good" />
            Aprobado <span className="tnum font-medium text-ink">{usd(totales.aprob)}</span>
          </span>
          <span className="ml-auto text-ink-3">
            Total sin descartados <span className="tnum ml-1 text-[14px] font-semibold text-ink">{usd(totales.usd)}</span>
          </span>
        </div>
      </div>
      <div className="h-6 shrink-0" />

      {/* barra de selección flotante */}
      <AnimatePresence>
        {sel.size > 0 && (
          <motion.div
            initial={{ y: 24, opacity: 0, x: "-50%" }}
            animate={{ y: 0, opacity: 1, x: "-50%" }}
            exit={{ y: 24, opacity: 0, x: "-50%" }}
            transition={{ type: "spring", stiffness: 500, damping: 36 }}
            className="fixed bottom-8 left-1/2 z-40 flex items-center gap-1 rounded-2xl border border-border bg-surface p-1.5 pl-4 shadow-pop"
          >
            <span className="mr-3 text-[13px]">
              <span className="tnum font-semibold">{sel.size}</span> <span className="text-ink-2">seleccionados ·</span> <span className="tnum font-medium">{usd(usdSel)}</span>
            </span>
            {puede && (
              <>
                <Boton tamano="sm" variante="fantasma" onClick={() => aplicarLote("pendiente")} cargando={lote.isPending && lote.variables?.estado === "pendiente"}>
                  Pendiente
                </Boton>
                <Boton tamano="sm" variante="secundario" icono={<X className="size-3.5" />} onClick={() => aplicarLote("descartado")} atajo="⇧D">
                  Descartar
                </Boton>
                <Boton tamano="sm" variante="primario" icono={<Check className="size-3.5" />} onClick={() => aplicarLote("aprobado")} atajo="⇧A">
                  Aprobar
                </Boton>
              </>
            )}
            <Boton tamano="icono-sm" variante="fantasma" onClick={() => setSel(new Set())} aria-label="Limpiar selección">
              <X className="size-4" />
            </Boton>
          </motion.div>
        )}
      </AnimatePresence>

      <Dialogo
        abierto={verCubiertos}
        onCerrar={() => setVerCubiertos(false)}
        ancho={620}
        titulo="Ya pedidos en las planillas semanales"
        descripcion={`Estos ${num(cubiertos.length)} códigos no se vuelven a pedir: lo que figura en las planillas (${num(cubiertos.reduce((a, c) => a + c.ya_pedido, 0))} u.) ya cubre el stock objetivo.`}
      >
        <div className="-mx-1 max-h-[55vh] overflow-y-auto px-1">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-surface text-left text-[11.5px] text-ink-3">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-medium">Código</th>
                <th className="py-2 pr-3 font-medium">Planilla</th>
                <th className="py-2 pr-3 text-right font-medium">Stock</th>
                <th className="py-2 pr-3 text-right font-medium">Objetivo</th>
                <th className="py-2 text-right font-medium">Ya pedido</th>
              </tr>
            </thead>
            <tbody>
              {cubiertos.map((c) => (
                <tr key={c.cod} className="border-b border-border last:border-0">
                  <td className="max-w-[220px] py-2 pr-3">
                    <button
                      onClick={() => {
                        setVerCubiertos(false);
                        abrir(c.cod);
                      }}
                      className="block truncate font-mono text-[12px] text-ink hover:text-accent-strong hover:underline"
                    >
                      {c.cod}
                    </button>
                    <span className="block truncate text-[11.5px] text-ink-3">{c.nom}</span>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11.5px] text-ink-2">{c.ref}</td>
                  <td className="py-2 pr-3 text-right tabular-nums text-ink-2">{num(c.stock)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums text-ink-2">{num(c.objetivo)}</td>
                  <td className="py-2 text-right font-semibold tabular-nums">{num(c.ya_pedido)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Dialogo>
      <DialogoLimite abierto={verLimite} onCerrar={() => setVerLimite(false)} lim={lim} puede={puede} />
      <DialogoFuera abierto={verFuera} onCerrar={() => setVerFuera(false)} orden={data} puede={puede} />
      <Dialogo abierto={ayuda} onCerrar={() => setAyuda(false)} titulo="Atajos de teclado" descripcion="Para revisar la orden sin soltar el teclado.">
        <dl className="space-y-2 text-[13px]">
          {[
            [["J", "↓"], "Bajar"],
            [["K", "↑"], "Subir"],
            [["↵"], "Abrir el detalle"],
            [["A"], "Aprobar / volver a pendiente"],
            [["D"], "Descartar / volver a pendiente"],
            [["X"], "Seleccionar (⇧ para rango)"],
            [["⇧", "A"], "Aprobar la selección"],
            [["⇧", "D"], "Descartar la selección"],
            [["Esc"], "Limpiar la selección"],
            [["⌘", "K"], "Buscar en todo"],
          ].map(([teclas, d]) => (
            <div key={d as string} className="flex items-center justify-between border-b border-border pb-2 last:border-0">
              <dt className="text-ink-2">{d as string}</dt>
              <dd className="flex gap-1">
                {(teclas as string[]).map((t) => (
                  <Kbd key={t}>{t}</Kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </Dialogo>
    </div>
  );
}

export default function OrdenPagina() {
  return (
    <Suspense>
      <OrdenInner />
    </Suspense>
  );
}
