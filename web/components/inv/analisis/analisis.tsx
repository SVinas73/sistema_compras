"use client";
// Análisis de insumos: todo el stock en el rango de fechas que se elija, con costo FIFO
// (cada unidad al precio al que entró). Mismo lenguaje visual que el Tablero.
import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  CalendarRange,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  Minus,
  PackageSearch,
  Search,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError, leerError } from "@/lib/api";
import { useAccesos, useDebounce } from "@/lib/hooks";
import type { AnalisisInsumos, EstadoSolicitud, ProductoAnalisis, PuntoAnalisis } from "@/lib/inv";
import { compact, cuenta, fechaCorta, num, pct, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Numero } from "@/components/ui/numero";
import { Pill } from "@/components/ui/badges";
import { Segmentado } from "@/components/ui/segmentado";
import { Selector } from "@/components/ui/selector";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Lineas } from "@/components/charts/lineas";
import { Sparkline, Treemap } from "@/components/charts/areas";
import { HistorialStock } from "@/components/inv/stock-historial";
import { ColumnasDobles, Columnas, CurvaABC, PuenteValor } from "./graficos";
import { ResumenAnimado, type Escena } from "./resumen-animado";
import type { MatrizRelieve } from "./relieve";

const Relieve = dynamic(() => import("./relieve"), { ssr: false, loading: () => <Cargando alto={300} className="rounded-xl" /> });

/* ───────────── fechas ───────────── */

type Preset = "7" | "30" | "90" | "mes" | "mesant" | "anio" | "12m" | "todo";
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MES_L = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIA_L = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const partes = (s: string) => s.split("-").map(Number) as [number, number, number];
const fecha = (s: string) => {
  const [a, m, d] = partes(s);
  return new Date(a, m - 1, d);
};
const mover = (s: string, dias: number) => {
  const f = fecha(s);
  f.setDate(f.getDate() + dias);
  return iso(f);
};
const hoyLocal = () => iso(new Date());

function rangoPreset(p: Preset, hoy: string, primero: string | null): [string, string] {
  const [a, m] = partes(hoy);
  switch (p) {
    case "7":
      return [mover(hoy, -6), hoy];
    case "30":
      return [mover(hoy, -29), hoy];
    case "90":
      return [mover(hoy, -89), hoy];
    case "mes":
      return [iso(new Date(a, m - 1, 1)), hoy];
    case "mesant":
      return [iso(new Date(a, m - 2, 1)), iso(new Date(a, m - 1, 0))];
    case "anio":
      return [iso(new Date(a, 0, 1)), hoy];
    case "12m":
      return [mover(hoy, -364), hoy];
    case "todo": {
      const min = mover(hoy, -3650);
      return [primero && primero > min ? primero : min, hoy];
    }
  }
}

const PRESETS: { valor: Preset; label: string }[] = [
  { valor: "7", label: "7 días" },
  { valor: "30", label: "30 días" },
  { valor: "90", label: "90 días" },
  { valor: "mes", label: "Este mes" },
  { valor: "mesant", label: "Mes pasado" },
  { valor: "anio", label: "Este año" },
  { valor: "12m", label: "12 meses" },
  { valor: "todo", label: "Todo" },
];

const fechaTexto = (s: string, conAnio = true) => {
  const [a, m, d] = partes(s);
  return `${d} ${MES[m - 1]}${conAnio ? ` ${a}` : ""}`;
};
const rangoTexto = (desde: string, hasta: string) =>
  desde === hasta ? fechaTexto(desde) : `${fechaTexto(desde, desde.slice(0, 4) !== hasta.slice(0, 4))} – ${fechaTexto(hasta)}`;

type Gran = AnalisisInsumos["rango"]["granularidad"];
const etiquetaIntervalo = (f: string, g: Gran) => {
  const [a, m, d] = partes(f);
  return g === "mes" ? `${MES[m - 1]} ${String(a).slice(2)}` : `${d} ${MES[m - 1]}`;
};
const tituloIntervalo = (p: Pick<PuntoAnalisis, "fecha" | "hasta">, g: Gran) => {
  const [a, m, d] = partes(p.fecha);
  if (g === "mes") return `${MES_L[m - 1]} ${a}`;
  if (g === "semana") {
    const [, m2, d2] = partes(p.hasta);
    return `Semana del ${d} ${MES[m - 1]} al ${d2} ${MES[m2 - 1]}`;
  }
  return `${DIA_L[fecha(p.fecha).getDay()]} ${d} de ${MES_L[m - 1]}`;
};
const NOMBRE_INTERVALO: Record<Gran, string> = { dia: "día", semana: "semana", mes: "mes" };

/* ───────────── piezas ───────────── */

const ap = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.45, delay: 0.04 * i, ease: [0.16, 1, 0.3, 1] as const },
});

function Kpi({ label, children, pie, className, i = 0 }: { label: React.ReactNode; children: React.ReactNode; pie?: React.ReactNode; className?: string; i?: number }) {
  return (
    <motion.div {...ap(i)} className={cn("card flex flex-col justify-between p-5", className)}>
      <div className="text-[12.5px] font-medium text-ink-2">{label}</div>
      <div className="mt-3">{children}</div>
      {pie && <div className="mt-2 text-[12px] text-ink-3">{pie}</div>}
    </motion.div>
  );
}

/** Cambio contra el período anterior: flecha y porcentaje en tinta neutra (subir no es bueno ni malo). */
function Cambio({ actual, previo, sufijo = "vs. período anterior" }: { actual: number; previo: number; sufijo?: string }) {
  if (!previo && !actual) return <span className="text-ink-3">Sin movimiento en ninguno de los dos períodos</span>;
  if (!previo) return <span className="text-ink-3">Sin datos en el período anterior</span>;
  const r = (actual - previo) / Math.abs(previo);
  const Icono = Math.abs(r) < 0.005 ? Minus : r > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-flex items-center gap-0.5 rounded-full bg-surface-3 px-1.5 py-px text-[11.5px] font-medium text-ink-2">
        <Icono className="size-3" />
        <span className="tnum">{pct(Math.abs(r), Math.abs(r) < 0.1 ? 1 : 0)}</span>
      </span>
      <span className="text-ink-3">{sufijo}</span>
    </span>
  );
}

const ESTADOS: { k: EstadoSolicitud; label: string; color: string }[] = [
  { k: "pendiente", label: "Pendientes", color: "var(--surface-3)" },
  { k: "en_gestion", label: "Aprobadas", color: "var(--seq-2)" },
  { k: "comprada", label: "Compradas", color: "var(--seq-3)" },
  { k: "recibida", label: "Recibidas", color: "var(--seq-4)" },
  { k: "cerrada", label: "Cerradas", color: "var(--seq-5)" },
  { k: "cancelada", label: "Canceladas", color: "var(--ink-3)" },
];

function BarraEstados({ d }: { d: Partial<Record<EstadoSolicitud, number>> }) {
  const total = ESTADOS.reduce((t, e) => t + (d[e.k] ?? 0), 0) || 1;
  return (
    <div>
      <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
        {ESTADOS.map((e) =>
          d[e.k] ? (
            <motion.span
              key={e.k}
              initial={{ width: 0 }}
              animate={{ width: `${((d[e.k] ?? 0) / total) * 100}%` }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
              className="h-full min-w-[3px] first:rounded-l-full last:rounded-r-full"
              style={{ background: e.color, boxShadow: e.k === "pendiente" ? "inset 0 0 0 1px var(--border-strong)" : undefined }}
              title={`${e.label}: ${d[e.k]}`}
            />
          ) : null,
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        {ESTADOS.filter((e) => d[e.k]).map((e) => (
          <span key={e.k} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="size-2 rounded-full" style={{ background: e.color, boxShadow: e.k === "pendiente" ? "inset 0 0 0 1px var(--border-strong)" : undefined }} />
            <span className="tnum">{num(d[e.k] ?? 0)}</span> {e.label.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

function Abc({ c }: { c: ProductoAnalisis["clase_abc"] }) {
  if (!c) return <span className="text-ink-3">—</span>;
  return (
    <span
      className={cn(
        "inline-flex size-5 items-center justify-center rounded-md text-[11px] font-semibold",
        c === "A" ? "bg-ink text-surface" : c === "B" ? "bg-surface-3 text-ink" : "border border-border text-ink-3",
      )}
      title={c === "A" ? "Clase A: los que suman el 80% del consumo" : c === "B" ? "Clase B: el siguiente 15%" : "Clase C: el último 5%"}
    >
      {c}
    </span>
  );
}

function Variacion({ v }: { v: number | null }) {
  if (v == null) return <span className="text-ink-3">—</span>;
  const Icono = Math.abs(v) < 0.0005 ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="tnum inline-flex items-center justify-end gap-0.5 font-medium text-ink">
      <Icono className="size-3.5 text-ink-3" />
      {v > 0 ? "+" : v < 0 ? "−" : ""}
      {pct(Math.abs(v), 1)}
    </span>
  );
}

/** Para ver la forma de la evolución del precio: escala entre el mínimo y el máximo del producto. */
const escalaPrecios = (vs: number[]) => {
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  return vs.map((v) => (hi - lo < 1e-9 ? 50 : 15 + ((v - lo) / (hi - lo)) * 85));
};
const nombreUsuario = (e: string) => (e.includes("@") ? e.split("@")[0] : e);
const usdCorto = (v: number) => (Math.abs(v) >= 10000 ? `US$ ${compact(v)}` : usd(v));

function descargarCsv(a: AnalisisInsumos) {
  const n2 = (v: number | null | undefined) => (v == null ? "" : v.toFixed(2).replace(".", ","));
  // Texto entre comillas; si empieza como una fórmula (=, +, -, @) se antepone ' para que Excel no la ejecute.
  const txt = (s: string | null | undefined) => {
    const t = (s ?? "").replace(/"/g, '""');
    return `"${/^[=+\-@\t\r]/.test(t) ? `'${t}` : t}"`;
  };
  const cab = [
    "Código", "Descripción", "Categoría", "Almacén", "Clase ABC", "Consumo (u.)", "Consumo FIFO (US$)", "Costo unitario de salida (US$)",
    "Compras (u.)", "Compras (US$)", "Primer precio (US$)", "Último precio (US$)", "Variación de precio (%)", "Stock al final", "Valor al final FIFO (US$)",
    "Cobertura (días)", "Última salida", "Eliminado",
  ];
  const filas = a.productos.map((p) =>
    [
      txt(p.codigo), txt(p.descripcion), txt(p.categoria), txt(p.almacen), p.clase_abc ?? "", n2(p.consumo_u), n2(p.consumo), n2(p.costo_salida),
      n2(p.compras_u), n2(p.compras), n2(p.precio_primero), n2(p.precio_ultimo), p.variacion_precio == null ? "" : n2(p.variacion_precio * 100),
      n2(p.stock), n2(p.valor), p.cobertura_dias == null ? "" : n2(p.cobertura_dias), p.ultima_salida ? fechaCorta(p.ultima_salida) : "", p.eliminado ? "Sí" : "No",
    ].join(";"),
  );
  const blob = new Blob(["﻿" + [cab.map(txt).join(";"), ...filas].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const el = document.createElement("a");
  el.href = url;
  el.download = `analisis-insumos_${a.rango.desde}_${a.rango.hasta}.csv`;
  el.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ───────────── tabla de productos ───────────── */

type Vista = "consumo" | "precios" | "inmovilizado" | "agotarse";

function TablaProductos({ a, onAbrir }: { a: AnalisisInsumos; onAbrir?: (codigo: string) => void }) {
  const [vista, setVista] = useState<Vista>("consumo");
  const [q, setQ] = useState("");
  const [ver, setVer] = useState(12);
  const qd = useDebounce(q.trim().toLowerCase(), 150);
  const busca = (p: ProductoAnalisis) => !qd || p.codigo.toLowerCase().includes(qd) || p.descripcion.toLowerCase().includes(qd) || p.categoria.toLowerCase().includes(qd);
  const listas: Record<Vista, ProductoAnalisis[]> = useMemo(
    () => ({
      consumo: a.productos.filter((p) => p.consumo_u > 0),
      precios: a.productos.filter((p) => p.compras_con_precio > 0).sort((x, y) => Math.abs(y.variacion_precio ?? 0) - Math.abs(x.variacion_precio ?? 0) || y.compras - x.compras),
      inmovilizado: a.productos.filter((p) => !p.eliminado && p.stock > 0 && p.salidas === 0).sort((x, y) => y.valor - x.valor),
      agotarse: a.productos
        .filter((p) => !p.eliminado && (p.critico || (p.cobertura_dias != null && p.cobertura_dias < 30)))
        .sort((x, y) => (x.cobertura_dias ?? (x.critico ? -1 : 1e9)) - (y.cobertura_dias ?? (y.critico ? -1 : 1e9))),
    }),
    [a],
  );
  const lista = listas[vista].filter(busca);
  const max = Math.max(1, ...a.productos.flatMap((p) => p.serie));
  const fila = "group border-b border-border last:border-0 hover:bg-surface-2" + (onAbrir ? " cursor-pointer" : "");
  const th = "px-3 py-2 font-medium";
  const producto = (p: ProductoAnalisis) => (
    <td className="max-w-[360px] px-5 py-2.5">
      <div className="flex items-baseline gap-2">
        <span className="font-mono text-[12.5px] font-medium">{p.codigo}</span>
        <span className="truncate text-ink-2">{p.descripcion}</span>
      </div>
      <div className="truncate text-[11.5px] text-ink-3">
        {p.categoria}
        {p.almacen ? ` · ${p.almacen}` : ""}
        {p.eliminado ? " · eliminado" : ""}
      </div>
    </td>
  );

  return (
    <Card>
      <CardHeader
        titulo="Productos en el período"
        sub="Consumo a costo FIFO, precios de compra, stock quieto y lo que se está por agotar · clic para ver su historia"
        acciones={
          <Boton tamano="sm" variante="fantasma" icono={<Download className="size-3.5" />} onClick={() => descargarCsv(a)}>
            Descargar CSV
          </Boton>
        }
      />
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
        <Segmentado
          tamano="sm"
          opciones={[
            { valor: "consumo" as const, label: "Más consumidos", contador: listas.consumo.length },
            { valor: "precios" as const, label: "Precios de compra", contador: listas.precios.length },
            { valor: "inmovilizado" as const, label: "Sin salidas", contador: listas.inmovilizado.length },
            { valor: "agotarse" as const, label: "Por agotarse", contador: listas.agotarse.length },
          ]}
          valor={vista}
          onChange={(v) => {
            setVista(v);
            setVer(12);
          }}
        />
        <label className="relative ml-auto w-full max-w-[260px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar producto o categoría"
            maxLength={80}
            className="h-7 w-full rounded-lg border border-border bg-surface pl-8 pr-2.5 text-[12.5px] outline-none transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-border-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-wash)]"
          />
        </label>
      </div>
      <div className="mt-3 overflow-x-auto">
        {lista.length === 0 ? (
          <Vacio
            icono={<PackageSearch />}
            titulo={qd ? "Nada coincide con la búsqueda" : "No hay productos en esta vista"}
            texto={
              vista === "consumo"
                ? "No hubo salidas en el período."
                : vista === "precios"
                  ? "No hubo compras con precio en el período."
                  : vista === "inmovilizado"
                    ? "Todo lo que tiene stock tuvo al menos una salida."
                    : "Ningún producto se agota en los próximos 30 días al ritmo del período."
            }
            className="py-10"
          />
        ) : (
          <table className="w-full text-[13px] [&_td.tnum]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <thead>
              <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] font-medium text-ink-3">
                <th className="px-5 py-2 font-medium">Producto</th>
                {vista === "consumo" && (
                  <>
                    <th className={th}>ABC</th>
                    <th className={cn(th, "text-right")}>Consumo</th>
                    <th className={cn(th, "text-right")}>Valor consumido</th>
                    <th className={cn(th, "text-right")}>Costo unitario</th>
                    <th className={th}>Por {NOMBRE_INTERVALO[a.rango.granularidad]}</th>
                    <th className={cn(th, "text-right")}>Stock</th>
                    <th className="px-5 py-2 text-right font-medium">Alcanza</th>
                  </>
                )}
                {vista === "precios" && (
                  <>
                    <th className={cn(th, "text-right")}>Comprado</th>
                    <th className={cn(th, "text-right")}>Primer precio</th>
                    <th className={cn(th, "text-right")}>Último precio</th>
                    <th className={cn(th, "text-right")}>Variación</th>
                    <th className={cn(th, "text-right")}>Mín – máx</th>
                    <th className="px-5 py-2 font-medium">Evolución</th>
                  </>
                )}
                {vista === "inmovilizado" && (
                  <>
                    <th className={cn(th, "text-right")}>Stock</th>
                    <th className={cn(th, "text-right")}>Valor (FIFO)</th>
                    <th className={cn(th, "text-right")}>Costo unitario</th>
                    <th className="px-5 py-2 text-right font-medium">Última salida</th>
                  </>
                )}
                {vista === "agotarse" && (
                  <>
                    <th className={cn(th, "text-right")}>Stock</th>
                    <th className={cn(th, "text-right")}>Mínimo</th>
                    <th className={cn(th, "text-right")}>Consumo por día</th>
                    <th className="px-5 py-2 text-right font-medium">Alcanza</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {lista.slice(0, ver).map((p) => (
                <tr key={p.codigo} className={fila} onClick={() => onAbrir?.(p.codigo)}>
                  {producto(p)}
                  {vista === "consumo" && (
                    <>
                      <td className="px-3 py-2.5">
                        <Abc c={p.clase_abc} />
                      </td>
                      <td className="tnum px-3 py-2.5 text-right">
                        {num(p.consumo_u)} <span className="text-ink-3">{p.unidad === "unidad" ? "u." : p.unidad}</span>
                      </td>
                      <td className="tnum px-3 py-2.5 text-right font-semibold">{usd(p.consumo, true)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{usd(p.costo_salida, true)}</td>
                      <td className="px-3 py-2.5">{p.serie.length > 1 ? <Sparkline valores={p.serie.map((v) => (v / max) * 100)} ancho={88} /> : <span className="text-ink-3">—</span>}</td>
                      <td className={cn("tnum px-3 py-2.5 text-right", p.critico && "font-semibold")}>{num(p.stock)}</td>
                      <td className="tnum px-5 py-2.5 text-right text-ink-2">{p.cobertura_dias == null ? "—" : p.cobertura_dias > 365 ? "+1 año" : `${num(p.cobertura_dias)} días`}</td>
                    </>
                  )}
                  {vista === "precios" && (
                    <>
                      <td className="tnum px-3 py-2.5 text-right">{num(p.compras_u)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{usd(p.precio_primero, true)}</td>
                      <td className="tnum px-3 py-2.5 text-right font-semibold">{usd(p.precio_ultimo, true)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <Variacion v={p.variacion_precio} />
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">
                        {usd(p.precio_min, true)} – {usd(p.precio_max, true)}
                      </td>
                      <td className="px-5 py-2.5">
                        {p.precios.length > 1 ? (
                          <Sparkline valores={escalaPrecios(p.precios.map((x) => x.costo))} ancho={88} />
                        ) : (
                          <span className="text-[11.5px] text-ink-3">1 compra</span>
                        )}
                      </td>
                    </>
                  )}
                  {vista === "inmovilizado" && (
                    <>
                      <td className="tnum px-3 py-2.5 text-right">{num(p.stock)}</td>
                      <td className="tnum px-3 py-2.5 text-right font-semibold">{usd(p.valor, true)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{usd(p.costo_unitario, true)}</td>
                      <td className="tnum px-5 py-2.5 text-right text-ink-2">{p.ultima_salida ? `${fechaCorta(p.ultima_salida)} · hace ${num(p.dias_sin_salida)} días` : "Nunca tuvo salidas"}</td>
                    </>
                  )}
                  {vista === "agotarse" && (
                    <>
                      <td className={cn("tnum px-3 py-2.5 text-right", p.critico && "font-semibold")}>{num(p.stock)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{num(p.stock_minimo)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{num(p.consumo_u / a.rango.dias, 2)}</td>
                      <td className="px-5 py-2.5 text-right">
                        {p.critico ? (
                          <Pill tono="peligro">
                            <TriangleAlert className="size-3" /> En el mínimo
                          </Pill>
                        ) : (
                          <span className="tnum font-medium">{num(p.cobertura_dias)} días</span>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {lista.length > ver && (
        <div className="border-t border-border px-5 py-2.5">
          <button onClick={() => setVer((v) => v + 25)} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-2 hover:text-ink">
            Ver {num(Math.min(25, lista.length - ver))} más de {num(lista.length - ver)} <ChevronDown className="size-3.5" />
          </button>
        </div>
      )}
    </Card>
  );
}

/* ───────────── pantalla ───────────── */

const FORMATO_PUNTO: Record<"usd" | "num" | "pct", (v: number) => string> = {
  usd: (v) => usd(v),
  num: (v) => num(v),
  pct: (v) => `${num(v * 100, 1)}%`,
};

/** Reporte del análisis (PDF o Excel) con los mismos filtros. Se baja como archivo; si falla, avisa. */
function BotonesReporte({ consulta }: { consulta: string }) {
  const [bajando, setBajando] = useState<"pdf" | "xlsx" | null>(null);
  const bajar = async (formato: "pdf" | "xlsx") => {
    if (bajando) return;
    setBajando(formato);
    try {
      const r = await fetch(`/api/insumos/analisis/reporte?${consulta}&formato=${formato}`, { credentials: "same-origin" });
      if (!r.ok) throw new ApiError(r.status, await leerError(r));
      const nombre = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? `analisis-insumos.${formato}`;
      const url = URL.createObjectURL(await r.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = nombre;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo armar el reporte");
    } finally {
      setBajando(null);
    }
  };
  return (
    <div className="ml-auto flex items-center gap-2">
      <Boton tamano="sm" icono={bajando === "xlsx" ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />} onClick={() => bajar("xlsx")} disabled={!!bajando}>
        Excel
      </Boton>
      <Boton tamano="sm" variante="primario" icono={bajando === "pdf" ? <Loader2 className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />} onClick={() => bajar("pdf")} disabled={!!bajando}>
        {bajando === "pdf" ? "Armando el reporte…" : "Reporte PDF"}
      </Boton>
    </div>
  );
}

export function PanelAnalisis() {
  const acc = useAccesos();
  const hoy = hoyLocal();
  const [preset, setPreset] = useState<Preset | null>("30");
  const [[desde, hasta], setRango] = useState<[string, string]>(() => rangoPreset("30", hoy, null));
  const [almacen, setAlmacen] = useState("");
  const [categoria, setCategoria] = useState("");
  const [historial, setHistorial] = useState<string | null>(null);

  const params = new URLSearchParams({ desde, hasta });
  if (almacen) params.set("almacen", almacen);
  if (categoria) params.set("categoria", categoria);
  const { data: a, error, isLoading, isFetching } = useQuery({
    queryKey: ["insumos", "analisis", desde, hasta, almacen, categoria],
    queryFn: () => api<AnalisisInsumos>(`/insumos/analisis?${params.toString()}`),
    placeholderData: (p) => p,
    staleTime: 30_000,
  });

  const elegir = (p: Preset) => {
    setPreset(p);
    setRango(rangoPreset(p, hoy, a?.rango.primer_dato ?? null));
  };
  const cambiarFecha = (cual: 0 | 1, v: string) => {
    if (!v) return;
    setPreset(null);
    setRango(([d, h]) => {
      let nd = cual === 0 ? v : d;
      let nh = cual === 1 ? v : h;
      if (nh > hoy) nh = hoy;
      if (nd > nh) [nd, nh] = cual === 0 ? [nd, nd] : [nh, nh];
      return [nd, nh];
    });
  };

  const g = a?.rango.granularidad ?? "dia";
  const xs = useMemo(() => (a ? a.serie.map((p) => p.fecha) : []), [a]);

  const matriz = useMemo<MatrizRelieve | null>(() => {
    if (!a) return null;
    const conConsumo = a.categorias.filter((c) => c.consumo > 0).sort((x, y) => y.consumo - x.consumo);
    if (!conConsumo.length) return null;
    const top = conConsumo.slice(0, 6);
    const resto = conConsumo.slice(6);
    const filas = top.map((c) => ({ nombre: c.nombre, serie: c.serie }));
    if (resto.length)
      filas.push({ nombre: `Otras (${resto.length})`, serie: a.serie.map((_, j) => resto.reduce((t, c) => t + (c.serie[j] ?? 0), 0)) });
    return { filas: filas.map((f) => f.nombre), columnas: a.serie.map((p) => etiquetaIntervalo(p.fecha, g)), valores: filas.map((f) => f.serie) };
  }, [a, g]);

  // El resumen lo arma el servidor según los datos del período (el mismo que va en el reporte PDF)
  const escenas = useMemo<Escena[]>(
    () =>
      (a?.resumen ?? []).map((p) => ({
        id: p.id,
        rotulo: p.rotulo,
        valor: p.valor ?? undefined,
        formato: p.formato ? FORMATO_PUNTO[p.formato] : undefined,
        texto: p.texto ?? undefined,
        pie: p.pie,
        tono: p.tono,
      })),
    [a],
  );

  const etiquetaProducto = useMemo(() => {
    const m = new Map(a?.productos.map((p) => [p.codigo, `${p.codigo} · ${p.descripcion}`]) ?? []);
    return (c: string) => m.get(c) ?? c;
  }, [a]);

  const filtros = (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="overflow-x-auto">
        <Segmentado tamano="sm" opciones={PRESETS} valor={preset ?? ("" as Preset)} onChange={elegir} />
      </div>
      <div className="flex items-center gap-1.5 rounded-[9px] border border-border bg-surface px-2 py-0.5">
        <CalendarRange className="size-3.5 text-ink-3" />
        <input
          type="date"
          aria-label="Desde"
          value={desde}
          max={hasta}
          onChange={(e) => cambiarFecha(0, e.target.value)}
          className="tnum h-6 bg-transparent text-[12.5px] text-ink outline-none [color-scheme:light] dark:[color-scheme:dark]"
        />
        <span className="text-ink-3">–</span>
        <input
          type="date"
          aria-label="Hasta"
          value={hasta}
          min={desde}
          max={hoy}
          onChange={(e) => cambiarFecha(1, e.target.value)}
          className="tnum h-6 bg-transparent text-[12.5px] text-ink outline-none [color-scheme:light] dark:[color-scheme:dark]"
        />
      </div>
      <Selector compacto value={almacen} onChange={(e) => setAlmacen(e.target.value)} aria-label="Almacén" className="w-[170px]">
        <option value="">Todos los almacenes</option>
        {a?.opciones.almacenes.map((x) => (
          <option key={x.id} value={x.id}>
            {x.nombre}
          </option>
        ))}
        <option value="sin">Sin almacén</option>
      </Selector>
      <Selector compacto value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoría" className="w-[170px]">
        <option value="">Todas las categorías</option>
        {a?.opciones.categorias.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Selector>
      {(almacen || categoria) && (
        <button
          onClick={() => {
            setAlmacen("");
            setCategoria("");
          }}
          className="text-[12.5px] font-medium text-ink-3 hover:text-ink"
        >
          Limpiar filtros
        </button>
      )}
    </div>
  );

  if (error)
    return (
      <div className="space-y-4">
        {filtros}
        <Card>
          <Vacio icono={<TriangleAlert />} titulo="No se pudo armar el análisis" texto={error instanceof ApiError ? error.message : "Probá de nuevo en un momento."} />
        </Card>
      </div>
    );

  if (isLoading || !a)
    return (
      <div className="space-y-4">
        {filtros}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Cargando key={i} alto={132} className="rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Cargando alto={380} className="rounded-xl" />
          <Cargando alto={380} className="rounded-xl" />
        </div>
      </div>
    );

  const k = a.kpis;
  const p = a.previo;
  const dif = k.valor_fin - k.valor_inicio;
  const conConsumo = a.categorias.filter((c) => c.consumo > 0);
  const treemapItems = (conConsumo.length ? conConsumo : a.categorias.filter((c) => c.valor > 0)).map((c) => ({
    id: c.nombre,
    label: c.nombre,
    valor: conConsumo.length ? c.consumo : c.valor,
    extra: `${cuenta(c.productos, "producto")}${c.criticos ? ` · ${num(c.criticos)} en el mínimo` : ""}`,
  }));
  const cobertura = a.cobertura;
  const etiquetasCob = cobertura.map((b) => (b.hasta == null ? `${b.desde}+` : `${b.desde}`));
  const semanaOrden = [1, 2, 3, 4, 5, 6, 0];
  const s = a.solicitudes;
  const dif_hoy = a.calidad.diferencia_stock_hoy ?? 0;
  const totalPersonas = a.personas.reduce((t, x) => t + x.valor, 0) || 1;
  const vacio = k.productos === 0 && a.productos.length === 0;

  return (
    <div className={cn("space-y-4 transition-opacity", isFetching && "opacity-80")}>
      {filtros}
      <div className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-[12.5px] text-ink-3">
          {rangoTexto(a.rango.desde, a.rango.hasta)} · {cuenta(a.rango.dias, "día")} · comparado con {rangoTexto(a.rango.previo_desde, a.rango.previo_hasta)}
          {categoria ? ` · categoría ${categoria}` : ""}
          {almacen ? ` · ${almacen === "sin" ? "sin almacén" : (a.opciones.almacenes.find((x) => x.id === almacen)?.nombre ?? "")}` : ""}
        </p>
        <BotonesReporte consulta={params.toString()} />
      </div>

      {vacio ? (
        <Card>
          <Vacio icono={<Boxes />} titulo="No hay productos con esos filtros" texto="Probá con otra categoría u otro almacén." />
        </Card>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.35fr)_repeat(3,minmax(0,1fr))]">
            <Kpi
              label={`Valor del stock al ${fechaTexto(a.rango.hasta)}`}
              i={0}
              pie={
                <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Cambio actual={k.valor_fin} previo={k.valor_inicio} sufijo={`vs. el ${fechaTexto(mover(a.rango.desde, -1), false)}`} />
                  <span>
                    · <span className="tnum">{num(k.unidades_fin)}</span> unidades
                  </span>
                </span>
              }
            >
              <Numero valor={k.valor_fin} formato={(v) => usd(v)} className="tnum text-[44px] font-semibold leading-none tracking-[-0.035em]" />
            </Kpi>
            <Kpi label="Consumo del período (FIFO)" i={1} pie={<Cambio actual={k.consumo} previo={p.consumo} />}>
              <div className="flex items-baseline gap-2">
                <Numero valor={k.consumo} formato={(v) => usd(v)} className="tnum text-[30px] font-semibold leading-none tracking-[-0.03em]" />
              </div>
              <div className="mt-1.5 text-[12px] text-ink-3">
                <span className="tnum">{num(k.consumo_u)}</span> unidades · <span className="tnum">{usd(k.consumo_diario)}</span> por día
              </div>
            </Kpi>
            <Kpi label="Compras del período" i={2} pie={<Cambio actual={k.compras} previo={p.compras} />}>
              <Numero valor={k.compras} formato={(v) => usd(v)} className="tnum text-[30px] font-semibold leading-none tracking-[-0.03em]" />
              <div className="mt-1.5 text-[12px] text-ink-3">
                <span className="tnum">{num(k.compras_u)}</span> unidades
                {k.altas > 0.005 && (
                  <>
                    {" "}
                    · <span className="tnum">{usd(k.altas)}</span> de altas
                  </>
                )}
              </div>
            </Kpi>
            <Kpi
              label="Rotación"
              i={3}
              pie={k.dias_inventario == null ? "Sin consumo en el período" : `Al ritmo del período, el stock alcanza para ${num(k.dias_inventario)} días`}
            >
              <div className="flex items-baseline gap-2">
                <span className="tnum text-[30px] font-semibold leading-none tracking-[-0.03em]">{k.rotacion_anual == null ? "—" : num(k.rotacion_anual, 1)}</span>
                <span className="text-[13px] text-ink-3">veces por año</span>
              </div>
              <div className="mt-1.5 text-[12px] text-ink-3">
                Período anterior: <span className="tnum">{p.rotacion_anual == null ? "—" : num(p.rotacion_anual, 1)}</span>
              </div>
            </Kpi>
          </div>

          {/* relieve 3D + resumen animado */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <motion.div {...ap(4)}>
              <Card className="h-full overflow-hidden">
                <CardHeader
                  titulo="Relieve del consumo"
                  sub={`Consumo valuado a costo FIFO por categoría y ${NOMBRE_INTERVALO[g]} · arrastrá para girar, doble clic para volver`}
                />
                <div className="px-3 pb-3 pt-1">
                  {matriz ? (
                    <>
                      <Relieve m={matriz} alto={318} titulo="Consumo por categoría e intervalo" />
                      <div className="flex items-center justify-end gap-2 px-2 text-[11.5px] text-ink-3">
                        <span>Menos</span>
                        <span className="h-2 w-28 rounded-full" style={{ background: "linear-gradient(90deg, var(--seq-1), var(--seq-2), var(--seq-3), var(--seq-4), var(--seq-5))" }} />
                        <span>Más consumo (US$)</span>
                      </div>
                    </>
                  ) : (
                    <Vacio icono={<Boxes />} titulo="No hubo consumo en el período" texto="Cuando haya salidas de stock, acá se ve cuánto se consumió de cada categoría a lo largo del tiempo." className="py-20" />
                  )}
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(5)}>
              <Card className="h-full">
                <CardHeader titulo="Resumen del período" sub="Lo más importante, en una pasada" />
                <div className="p-3">
                  <ResumenAnimado escenas={escenas} alto={344} />
                </div>
              </Card>
            </motion.div>
          </div>

          {/* valor + puente */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <motion.div {...ap(6)}>
              <Card className="h-full">
                <CardHeader
                  titulo="Valor del stock"
                  sub={`Al cierre de cada ${NOMBRE_INTERVALO[g]}, a costo FIFO · promedio del período ${usd(k.valor_promedio)}`}
                />
                <div className="px-5 pb-5 pt-4">
                  <Lineas
                    x={xs}
                    series={[
                      { id: "valor", label: "Este período", color: "var(--s1)", valores: a.serie.map((p) => p.valor) },
                      { id: "previo", label: "Período anterior", color: "var(--muted-mark)", valores: a.serie.map((p) => p.valor_previo), guion: true },
                    ]}
                    alto={262}
                    formato={(v) => usd(v)}
                    formatoEje={(v) => `US$ ${compact(v)}`}
                    formatoX={(f) => etiquetaIntervalo(f, g)}
                    tituloTooltip={(f) => tituloIntervalo(a.serie[xs.indexOf(f)], g)}
                    desdeCero={false}
                    titulo="Valor del stock en el período"
                    curva="recta"
                    minEspacioX={56}
                  />
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(7)}>
              <Card className="h-full">
                <CardHeader
                  titulo="Cómo cambió el valor"
                  sub={
                    Math.abs(dif) < 0.5
                      ? "El valor terminó igual que empezó"
                      : `${dif > 0 ? "Subió" : "Bajó"} ${usd(Math.abs(dif))}: lo que entró menos lo que salió`
                  }
                />
                <div className="px-5 pb-5 pt-4">
                  <PuenteValor pasos={a.puente} alto={262} />
                </div>
              </Card>
            </motion.div>
          </div>

          {/* compras vs consumo + treemap */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <motion.div {...ap(8)}>
              <Card className="h-full">
                <CardHeader titulo="Compras y consumo" sub={`Por ${NOMBRE_INTERVALO[g]}, en dólares · el consumo, a costo FIFO`} />
                <div className="px-5 pb-5 pt-4">
                  <ColumnasDobles
                    x={xs}
                    series={[
                      { id: "compras", label: "Compras y altas", color: "var(--s1)", valores: a.serie.map((p) => p.compras) },
                      { id: "consumo", label: "Consumo", color: "var(--s2)", valores: a.serie.map((p) => p.consumo) },
                    ]}
                    alto={262}
                    formato={(v) => usd(v, true)}
                    formatoX={(f) => etiquetaIntervalo(f, g)}
                    tituloTooltip={(_, i) => tituloIntervalo(a.serie[i], g)}
                    pieTooltip={(i) => (
                      <>
                        {num(a.serie[i].compras_u)} u. compradas · {num(a.serie[i].consumo_u)} u. consumidas
                        <br />
                        Período anterior: {usd(a.serie[i].compras_previo)} / {usd(a.serie[i].consumo_previo)}
                      </>
                    )}
                    titulo="Compras y consumo por intervalo"
                  />
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(9)}>
              <Card className="h-full">
                <CardHeader
                  titulo={conConsumo.length ? "Consumo por categoría" : "Valor por categoría"}
                  sub={
                    categoria
                      ? "Filtrando por una categoría · tocá «Limpiar filtros» para ver todas"
                      : `${conConsumo.length ? "A costo FIFO" : "Sin consumo en el período: valor del stock"} · clic para filtrar por la categoría`
                  }
                />
                <div className="px-5 pb-5 pt-4">
                  {treemapItems.length ? (
                    <Treemap items={treemapItems} alto={286} titulo="Consumo por categoría" etiquetaValor={conConsumo.length ? "consumo" : "valor"} onClick={(id) => setCategoria(id)} />
                  ) : (
                    <Vacio icono={<Boxes />} titulo="Sin datos" className="py-16" />
                  )}
                </div>
              </Card>
            </motion.div>
          </div>

          {/* ABC + cobertura + días de la semana */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <motion.div {...ap(10)}>
              <Card className="h-full">
                <CardHeader
                  titulo="Concentración del consumo"
                  sub={
                    a.abc.total > 0
                      ? `${cuenta(a.abc.clases.A.productos, "producto")} (${pct(a.abc.clases.A.productos / Math.max(1, k.productos_con_consumo))}) explican el ${pct(a.abc.clases.A.consumo / a.abc.total)} del consumo`
                      : "Sin consumo en el período"
                  }
                />
                <div className="px-5 pb-4 pt-4">
                  {a.abc.total > 0 ? (
                    <CurvaABC curva={a.abc.curva} clases={a.abc.clases} alto={220} etiqueta={etiquetaProducto} />
                  ) : (
                    <Vacio icono={<Boxes />} titulo="Sin consumo" className="py-16" />
                  )}
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(11)}>
              <Card className="h-full">
                <CardHeader
                  titulo="Cuánto alcanza el stock"
                  sub={`Productos según los días que dura su stock al ritmo de consumo del período · ${cuenta(a.sin_consumo_con_stock.productos, "producto")} con stock no tuvieron consumo (no se muestran)`}
                />
                <div className="px-5 pb-4 pt-4">
                  <Columnas
                    categorias={etiquetasCob}
                    valores={cobertura.map((b) => b.productos)}
                    colores={cobertura.map((b) => (b.desde < 15 ? "var(--s1)" : "var(--muted-mark)"))}
                    leyenda={[
                      { color: "var(--s1)", label: "Menos de 15 días" },
                      { color: "var(--muted-mark)", label: "15 días o más" },
                    ]}
                    alto={220}
                    titulo="Productos por días de cobertura"
                    etiquetaSerie="productos"
                    tituloTooltip={(_, i) => (cobertura[i].hasta == null ? `${cobertura[i].desde} días o más` : `Entre ${cobertura[i].desde} y ${cobertura[i].hasta} días`)}
                    extra={(i) => ({ valor: usd(cobertura[i].valor), label: "en stock" })}
                  />
                  <p className="mt-1 text-center text-[11.5px] text-ink-3">Días que alcanza el stock (desde)</p>
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(12)}>
              <Card className="h-full">
                <CardHeader titulo="Consumo por día de la semana" sub="Valor de las salidas a costo FIFO, sumado en el período" />
                <div className="px-5 pb-4 pt-4">
                  <Columnas
                    categorias={semanaOrden.map((d) => DIA_L[d].slice(0, 3))}
                    valores={semanaOrden.map((d) => a.dias_semana[(d + 6) % 7].valor)}
                    color="var(--s2)"
                    leyenda={[{ color: "var(--s2)", label: "Consumo" }]}
                    alto={220}
                    formato={(v) => usd(v, true)}
                    formatoEje={(v) => `US$ ${compact(v)}`}
                    titulo="Consumo por día de la semana"
                    etiquetaSerie="consumido"
                    tituloTooltip={(_, i) => DIA_L[semanaOrden[i]]}
                    extra={(i) => ({ valor: num(a.dias_semana[(semanaOrden[i] + 6) % 7].salidas), label: "salidas" })}
                  />
                  <p className="mt-1 text-center text-[11.5px] text-ink-3">&nbsp;</p>
                </div>
              </Card>
            </motion.div>
          </div>

          {/* productos */}
          <motion.div {...ap(13)}>
            <TablaProductos a={a} onAbrir={acc.modulos.includes("stock") ? setHistorial : undefined} />
          </motion.div>

          {/* personas + solicitudes */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <motion.div {...ap(14)}>
              <Card className="h-full">
                <CardHeader titulo="Quién retira" sub={`Salidas de stock por persona en el período · ${cuenta(a.personas.length, "persona")}`} />
                <div className="mt-3 overflow-x-auto">
                  {a.personas.length ? (
                    <table className="w-full text-[13px] [&_td.tnum]:whitespace-nowrap [&_th]:whitespace-nowrap">
                      <thead>
                        <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                          <th className="px-5 py-2 font-medium">Persona</th>
                          <th className="px-3 py-2 text-right font-medium">Salidas</th>
                          <th className="px-3 py-2 text-right font-medium">Unidades</th>
                          <th className="px-3 py-2 text-right font-medium">Valor</th>
                          <th className="px-5 py-2 text-right font-medium">Del total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {a.personas.slice(0, 10).map((x) => (
                          <tr key={x.usuario} className="border-b border-border last:border-0">
                            <td className="px-5 py-2.5">
                              <div className="font-medium">{nombreUsuario(x.usuario)}</div>
                              <div className="text-[11.5px] text-ink-3">{cuenta(x.productos, "producto")} distintos</div>
                            </td>
                            <td className="tnum px-3 py-2.5 text-right">{num(x.salidas)}</td>
                            <td className="tnum px-3 py-2.5 text-right">{num(x.unidades)}</td>
                            <td className="tnum px-3 py-2.5 text-right font-semibold">{usd(x.valor, true)}</td>
                            <td className="tnum px-5 py-2.5 text-right text-ink-2">{pct(x.valor / totalPersonas)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <Vacio icono={<Boxes />} titulo="Nadie retiró stock en el período" className="py-12" />
                  )}
                </div>
              </Card>
            </motion.div>
            <motion.div {...ap(15)}>
              <Card className="h-full">
                <CardHeader
                  titulo="Solicitudes de insumos"
                  sub={`Creadas en el período${almacen || categoria ? " (las solicitudes no se filtran por almacén ni categoría de producto)" : ""}`}
                />
                {s.total === 0 ? (
                  <Vacio icono={<Boxes />} titulo="No hubo solicitudes en el período" className="py-12" />
                ) : (
                  <div className="px-5 pb-5 pt-4">
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                      {[
                        { l: "Solicitudes", v: num(s.total), sub: `${num(s.abiertas)} abiertas${s.vencidas ? ` · ${num(s.vencidas)} vencidas` : ""}` },
                        { l: "Recibidas", v: num(s.recibidas), sub: s.real_recibido ? `${usdCorto(s.real_recibido)} ingresados` : "—" },
                        { l: "Demora típica", v: s.ciclo_mediana == null ? "—" : `${num(s.ciclo_mediana)} días`, sub: s.ciclo_promedio == null ? "de pedido a ingreso" : `promedio ${num(s.ciclo_promedio, 1)} días` },
                        { l: "Llegaron a tiempo", v: s.a_tiempo == null ? "—" : pct(s.a_tiempo), sub: s.con_limite ? `de ${cuenta(s.con_limite, "solicitud", "solicitudes")} con fecha límite` : "sin fechas límite" },
                      ].map((x) => (
                        <div key={x.l}>
                          <div className="text-[12px] text-ink-3">{x.l}</div>
                          <div className="tnum mt-1 text-[22px] font-semibold leading-none tracking-[-0.025em]">{x.v}</div>
                          <div className="mt-1 text-[11.5px] text-ink-3">{x.sub}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-5">
                      <BarraEstados d={s.por_estado} />
                    </div>
                    {s.desvio != null && (
                      <p className="mt-4 flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-ink-2">
                        <Info className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
                        <span>
                          Lo recibido costó <b className="tnum font-semibold text-ink">{usd(s.real_comparable)}</b> contra <span className="tnum">{usd(s.estimado_comparable)}</span> estimados (
                          <span className="tnum">
                            {s.desvio > 0 ? "+" : s.desvio < 0 ? "−" : ""}
                            {pct(Math.abs(s.desvio), 1)}
                          </span>
                          ), en {cuenta(s.comparables, "solicitud", "solicitudes")} con costo estimado.
                        </span>
                      </p>
                    )}
                    {s.por_proveedor.length > 0 && (
                      <div className="-mx-5 mt-4 overflow-x-auto">
                        <table className="w-full text-[13px] [&_td.tnum]:whitespace-nowrap [&_th]:whitespace-nowrap">
                          <thead>
                            <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                              <th className="px-5 py-2 font-medium">Proveedor</th>
                              <th className="px-3 py-2 text-right font-medium">Solicitudes</th>
                              <th className="px-3 py-2 text-right font-medium">Recibidas</th>
                              <th className="px-3 py-2 text-right font-medium">Demora</th>
                              <th className="px-3 py-2 text-right font-medium">Estimado</th>
                              <th className="px-5 py-2 text-right font-medium">Real</th>
                            </tr>
                          </thead>
                          <tbody>
                            {s.por_proveedor.slice(0, 8).map((x) => (
                              <tr key={x.proveedor} className="border-b border-border last:border-0">
                                <td className="max-w-[220px] truncate px-5 py-2.5 font-medium">{x.proveedor}</td>
                                <td className="tnum px-3 py-2.5 text-right">{num(x.solicitudes)}</td>
                                <td className="tnum px-3 py-2.5 text-right">{num(x.recibidas)}</td>
                                <td className="tnum px-3 py-2.5 text-right text-ink-2">{x.ciclo_promedio == null ? "—" : `${num(x.ciclo_promedio, 1)} d`}</td>
                                <td className="tnum px-3 py-2.5 text-right text-ink-2">{x.estimado ? usd(x.estimado) : "—"}</td>
                                <td className="tnum px-5 py-2.5 text-right">{x.real ? usd(x.real) : "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            </motion.div>
          </div>

          {/* cómo se calcula */}
          <div className="space-y-1.5 pt-2 text-[12px] text-ink-3">
            <p className="flex items-start gap-1.5">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Todo en dólares y con costo FIFO: cada compra entra con su precio y cada salida consume primero lo más viejo, así que el consumo y el valor del stock reflejan
                lo que realmente se pagó por cada unidad, aunque el precio haya cambiado entre una compra y otra. Las unidades que ya estaban antes del primer movimiento valen el
                costo promedio del producto, igual que en Stock.
              </span>
            </p>
            {Math.abs(dif_hoy) >= 0.5 && (
              <p className="flex items-start gap-1.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  El valor de hoy reconstruido desde los movimientos ({usd(k.valor_fin, true)}) difiere en {usd(Math.abs(dif_hoy), true)} del que muestra Stock ({usd(a.calidad.valor_stock_hoy, true)}).
                  Pasa cuando hay movimientos viejos incompletos (por ejemplo, de antes de la migración).
                </span>
              </p>
            )}
            {(a.calidad.salidas_sin_stock > 0 || a.calidad.ajustes_sin_direccion > 0) && (
              <p className="flex items-start gap-1.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  {a.calidad.salidas_sin_stock > 0 && `${cuenta(a.calidad.salidas_sin_stock, "salida")} registraron más unidades de las que había en stock (se valuó solo lo que había). `}
                  {a.calidad.ajustes_sin_direccion > 0 && `${cuenta(a.calidad.ajustes_sin_direccion, "ajuste")} no indican si sumaron o restaron y no se tuvieron en cuenta.`}
                </span>
              </p>
            )}
          </div>
        </>
      )}
      <HistorialStock codigo={historial} onCerrar={() => setHistorial(null)} />
    </div>
  );
}
