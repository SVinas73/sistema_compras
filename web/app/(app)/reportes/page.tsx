"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { CalendarRange, ClipboardCheck, FileSpreadsheet, FileText, ListChecks, PackageSearch, ShoppingCart, TrendingUp } from "lucide-react";
import { api, ApiError, type Reporte, type ReporteColumna } from "@/lib/api";
import { compact, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Segmentado } from "@/components/ui/segmentado";
import { Cargando, Vacio } from "@/components/ui/vacio";

type Tipo = "pedidos" | "orden" | "decisiones" | "ventas";

const TIPOS: { tipo: Tipo; titulo: string; texto: string; icono: typeof ShoppingCart }[] = [
  { tipo: "pedidos", titulo: "Pedidos realizados", texto: "Lo que pediste en las planillas semanales (REPINGCO, NUEWAD…).", icono: ShoppingCart },
  { tipo: "orden", titulo: "Órdenes de compra", texto: "Las órdenes generadas en el período: lo aprobado o todo lo sugerido.", icono: ClipboardCheck },
  { tipo: "decisiones", titulo: "Decisiones", texto: "Quién aprobó, descartó o cambió cada línea, y cuándo.", icono: ListChecks },
  { tipo: "ventas", titulo: "Ventas por código", texto: "Unidades vendidas por repuesto en los meses del período.", icono: TrendingUp },
];

/* ---------- fechas (en hora local, formato AAAA-MM-DD) ---------- */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dma = (s: string) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");

function presets(): { id: string; label: string; desde: string; hasta: string }[] {
  const hoy = new Date();
  const d = (y: number, m: number, dd: number) => new Date(y, m, dd);
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
  const menos = (dias: number) => {
    const x = new Date(hoy);
    x.setDate(hoy.getDate() - dias);
    return x;
  };
  return [
    { id: "semana", label: "Esta semana", desde: iso(lunes), hasta: iso(hoy) },
    { id: "30", label: "Últimos 30 días", desde: iso(menos(30)), hasta: iso(hoy) },
    { id: "mes", label: "Este mes", desde: iso(d(y, m, 1)), hasta: iso(hoy) },
    { id: "mespasado", label: "Mes pasado", desde: iso(d(y, m - 1, 1)), hasta: iso(d(y, m, 0)) },
    { id: "3m", label: "Últimos 3 meses", desde: iso(d(y, m - 2, 1)), hasta: iso(hoy) },
    { id: "anio", label: "Este año", desde: iso(d(y, 0, 1)), hasta: iso(hoy) },
  ];
}

function valorCelda(c: ReporteColumna, v: string | number | null | undefined) {
  if (v == null || v === "") return "";
  switch (c.tipo) {
    case "entero":
      return num(Number(v));
    case "decimal":
      return num(Number(v), 1);
    case "usd":
      return usd(Number(v), true);
    case "fecha":
      return dma(String(v).slice(0, 10));
    case "fechahora": {
      const s = String(v);
      return `${dma(s.slice(0, 10))} ${s.slice(11, 16)}`;
    }
    default:
      return String(v);
  }
}

const NUMERICAS = new Set(["entero", "decimal", "usd"]);

/* ---------- mini gráfico de columnas (una serie, eje único) ---------- */
function Columnas({ g }: { g: NonNullable<Reporte["grafico"]> }) {
  const max = Math.max(...g.valores, 1);
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-[12.5px] font-medium text-ink-2">{g.titulo}</span>
        <span className="tnum text-[12px] text-ink-3">
          {hover != null ? `${g.etiquetas[hover]} · ${g.formato === "usd" ? usd(g.valores[hover]) : `${num(g.valores[hover])} u.`}` : `Total ${g.formato === "usd" ? usd(g.valores.reduce((a, b) => a + b, 0)) : num(g.valores.reduce((a, b) => a + b, 0))}`}
        </span>
      </div>
      <div className="flex h-32 items-end gap-[2px] border-b border-[var(--axis)]" onMouseLeave={() => setHover(null)}>
        {g.valores.map((v, i) => (
          <div key={i} className="group flex h-full min-w-0 flex-1 cursor-default items-end justify-center" onMouseEnter={() => setHover(i)}>
            <motion.div
              initial={{ height: 0 }}
              animate={{ height: `${(v / max) * 100}%` }}
              transition={{ duration: 0.5, delay: i * 0.02, ease: [0.16, 1, 0.3, 1] }}
              className={cn("w-full max-w-7 rounded-t-[4px] transition-colors", hover === i ? "bg-accent-hover" : "bg-accent")}
              style={{ minHeight: v > 0 ? 2 : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px]">
        {g.etiquetas.map((e, i) => (
          <div key={i} className="min-w-0 flex-1 truncate text-center text-[10.5px] text-ink-3">
            {g.etiquetas.length <= 16 || i % Math.ceil(g.etiquetas.length / 16) === 0 ? e : ""}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ReportesPagina() {
  const [tipo, setTipo] = useState<Tipo>("pedidos");
  const lista = useMemo(presets, []);
  const [preset, setPreset] = useState("30");
  const [desde, setDesde] = useState(lista[1].desde);
  const [hasta, setHasta] = useState(lista[1].hasta);
  const [marca, setMarca] = useState<"" | "INGCO" | "WADFOW">("");
  const [clase, setClase] = useState<"" | "REP" | "NUE">("");
  const [estado, setEstado] = useState<"aprobado" | "decidido" | "todo">("aprobado");

  const params = useMemo(() => {
    const p = new URLSearchParams({ desde, hasta });
    if (tipo === "pedidos") {
      if (marca) p.set("marca", marca);
      if (clase) p.set("clase", clase);
    }
    if (tipo === "orden") p.set("estado", estado);
    return p;
  }, [tipo, desde, hasta, marca, clase, estado]);

  const valido = !!desde && !!hasta && desde <= hasta;
  const { data, isLoading, error } = useQuery({
    queryKey: ["reporte", tipo, params.toString()],
    queryFn: () => api<Reporte>(`/reportes/${tipo}?${params}`),
    enabled: valido,
    placeholderData: (prev) => (prev?.tipo === tipo ? prev : undefined),
  });
  const url = (formato: string) => `/api/reportes/${tipo}?${params}&formato=${formato}`;
  const elegido = TIPOS.find((t) => t.tipo === tipo)!;

  return (
    <Pagina>
      <Encabezado titulo="Reportes" sub="Elegí qué querés ver y entre qué fechas. Sale en PDF, Excel o CSV." />
      <div className="space-y-4 px-8">
        {/* qué reporte */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TIPOS.map((t, i) => {
            const I = t.icono;
            const activo = t.tipo === tipo;
            return (
              <motion.button
                key={t.tipo}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.04 * i, ease: [0.16, 1, 0.3, 1] }}
                onClick={() => setTipo(t.tipo)}
                aria-pressed={activo}
                className={cn(
                  "card relative flex items-start gap-3 p-4 text-left transition-[border-color,box-shadow]",
                  activo ? "border-accent shadow-[0_0_0_3px_var(--accent-wash)]" : "hover:border-border-strong",
                )}
              >
                <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl border", activo ? "border-accent/40 bg-accent text-accent-ink" : "border-border bg-surface-2 text-ink-3")}>
                  <I className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold">{t.titulo}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{t.texto}</span>
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* período, filtros y descarga */}
        <Card className="p-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            <div>
              <Etiqueta>Período</Etiqueta>
              <div className="flex items-center gap-2">
                <Campo type="date" value={desde} max={hasta || undefined} onChange={(e) => (setDesde(e.target.value), setPreset(""))} icono={<CalendarRange />} className="w-[168px]" aria-label="Desde" />
                <span className="text-[12.5px] text-ink-3">al</span>
                <Campo type="date" value={hasta} min={desde || undefined} onChange={(e) => (setHasta(e.target.value), setPreset(""))} className="w-[150px]" aria-label="Hasta" />
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {lista.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setPreset(p.id);
                    setDesde(p.desde);
                    setHasta(p.hasta);
                  }}
                  className={cn(
                    "h-7 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
                    preset === p.id ? "border-accent bg-accent-wash text-accent-strong" : "border-border text-ink-2 hover:border-border-strong hover:text-ink",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {(tipo === "pedidos" || tipo === "orden") && (
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border pt-4">
              {tipo === "pedidos" && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] text-ink-3">Marca</span>
                    <Segmentado tamano="sm" valor={marca} onChange={setMarca} opciones={[{ valor: "", label: "Todas" }, { valor: "INGCO", label: "INGCO" }, { valor: "WADFOW", label: "WADFOW" }]} />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] text-ink-3">Tipo</span>
                    <Segmentado tamano="sm" valor={clase} onChange={setClase} opciones={[{ valor: "", label: "Todos" }, { valor: "REP", label: "Reposición" }, { valor: "NUE", label: "Nuevos" }]} />
                  </div>
                </>
              )}
              {tipo === "orden" && (
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] text-ink-3">Líneas</span>
                  <Segmentado
                    tamano="sm"
                    valor={estado}
                    onChange={setEstado}
                    opciones={[
                      { valor: "aprobado", label: "Aprobadas" },
                      { valor: "decidido", label: "Aprobadas y pendientes" },
                      { valor: "todo", label: "Todo lo sugerido" },
                    ]}
                  />
                </div>
              )}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-[12.5px] text-ink-3">
              <span className="font-medium text-ink">{elegido.titulo}</span> · {valido ? `del ${dma(desde)} al ${dma(hasta)}` : "revisá las fechas"}
              {data && valido && ` · ${num(data.total_filas)} ${data.total_filas === 1 ? "fila" : "filas"}`}
            </p>
            <div className="flex items-center gap-2">
              <a href={valido ? url("csv") : undefined} download aria-disabled={!valido}>
                <Boton disabled={!valido} icono={<FileText className="size-4" />}>CSV</Boton>
              </a>
              <a href={valido ? url("xlsx") : undefined} download aria-disabled={!valido}>
                <Boton disabled={!valido} icono={<FileSpreadsheet className="size-4" />}>Excel</Boton>
              </a>
              <a href={valido ? url("pdf") : undefined} download aria-disabled={!valido}>
                <Boton variante="primario" disabled={!valido} icono={<FileText className="size-4" />}>Descargar PDF</Boton>
              </a>
            </div>
          </div>
        </Card>

        {/* vista previa */}
        {error ? (
          <Vacio titulo="No se pudo armar el reporte" texto={error instanceof ApiError ? error.message : "Probá de nuevo."} />
        ) : isLoading || !data ? (
          valido ? <Cargando alto={320} /> : <Vacio icono={<CalendarRange className="size-5" />} titulo="Elegí un período válido" texto="La fecha «desde» tiene que ser anterior o igual a «hasta»." />
        ) : (
          <motion.div key={tipo} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }} className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {data.kpis.map((k, i) => (
                <div key={k.label} className={cn("rounded-xl p-4", i === data.kpis.length - 1 ? "bg-[#2b3035] text-white" : "card")}>
                  <div className={cn("flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em]", i === data.kpis.length - 1 ? "text-[#b9bfc5]" : "text-ink-3")}>
                    {i === data.kpis.length - 1 && <span className="h-[3px] w-3.5 rounded-full bg-accent" />}
                    {k.label}
                  </div>
                  <div className="tnum mt-1.5 text-[22px] font-semibold tracking-[-0.02em]">{k.valor}</div>
                </div>
              ))}
            </div>

            {data.grafico && data.grafico.valores.length >= 2 && (
              <Card className="p-5">
                <Columnas g={data.grafico} />
              </Card>
            )}

            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="text-[13px] font-semibold">
                  Vista previa
                  <span className="ml-2 font-normal text-ink-3">
                    {data.total_filas > data.filas.length ? `primeras ${num(data.filas.length)} de ${num(data.total_filas)} filas · el archivo trae todas` : `${num(data.total_filas)} filas`}
                  </span>
                </div>
                {!!data.filtros.length && <div className="text-[12px] text-ink-3">{data.filtros.join(" · ")}</div>}
              </div>
              {data.filas.length ? (
                <div className="max-h-[520px] overflow-auto border-t border-border">
                  <table className="w-full text-[12.5px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#2b3035] text-left text-[11.5px] text-white">
                        {data.columnas.map((c) => (
                          <th key={c.clave} className={cn("whitespace-nowrap px-3 py-2 font-medium first:pl-5 last:pr-5", NUMERICAS.has(c.tipo) && "text-right")}>
                            {c.titulo}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.filas.map((f, i) => (
                        <tr key={i} className="border-b border-border even:bg-surface-2">
                          {data.columnas.map((c) => (
                            <td
                              key={c.clave}
                              className={cn(
                                "px-3 py-1.5 first:pl-5 last:pr-5",
                                NUMERICAS.has(c.tipo) ? "tnum whitespace-nowrap text-right" : "max-w-[280px] truncate",
                                c.tipo === "codigo" && "whitespace-nowrap font-mono text-[12px]",
                              )}
                              title={typeof f[c.clave] === "string" ? String(f[c.clave]) : undefined}
                            >
                              {valorCelda(c, f[c.clave])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {!!Object.keys(data.totales).length && (
                      <tfoot className="sticky bottom-0">
                        <tr className="border-t-2 border-accent bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] font-semibold">
                          {data.columnas.map((c, j) => (
                            <td key={c.clave} className={cn("px-3 py-2 first:pl-5 last:pr-5", NUMERICAS.has(c.tipo) && "tnum text-right")}>
                              {j === 0 ? "Total" : c.clave in data.totales ? (c.tipo === "usd" ? usd(data.totales[c.clave]) : compact(data.totales[c.clave])) : ""}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              ) : (
                <Vacio className="border-t border-border" icono={<PackageSearch className="size-5" />} titulo="No hay datos en el período elegido" texto="Probá con otro rango de fechas o con otros filtros." />
              )}
              {!!data.notas.length && (
                <div className="space-y-1 border-t border-border px-5 py-3 text-[12px] text-ink-3">
                  {data.notas.map((n) => (
                    <p key={n}>{n}</p>
                  ))}
                </div>
              )}
            </Card>
          </motion.div>
        )}
      </div>
    </Pagina>
  );
}
