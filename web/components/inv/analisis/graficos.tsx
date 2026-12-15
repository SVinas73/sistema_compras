"use client";
// Gráficos propios del análisis de insumos (mismo kit que el Tablero: SVG + d3-scale).
import { useState } from "react";
import { scaleBand, scaleLinear } from "d3-scale";
import { line, curveMonotoneX, area } from "d3-shape";
import { compact, num, pct, usd } from "@/lib/format";
import { GrillaY, Leyenda, M, TablaOculta, Tooltip, columna, useAparicion, useMedida, useTrazo } from "@/components/charts/kit";

const signo = (v: number) => (v > 0 ? `+${usd(v)}` : v < 0 ? `−${usd(Math.abs(v))}` : usd(0));

/* ───────────── Puente del valor: inicio → entradas y salidas → fin ───────────── */
const CORTO: Record<string, string> = {
  inicio: "Inicio",
  compras: "Compras",
  altas: "Altas",
  ajustes: "Ajustes",
  consumo: "Consumo",
  bajas: "Bajas",
  fin: "Final",
};

export function PuenteValor({ pasos, alto = 260 }: { pasos: { id: string; label: string; valor: number; tipo: string }[]; alto?: number }) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  // Se ocultan los pasos que no movieron nada (salvo los totales)
  const visibles = pasos.filter((p) => p.tipo === "total" || Math.abs(p.valor) >= 0.005);
  let acum = 0;
  const barras = visibles.map((p) => {
    let a: number, b: number;
    if (p.tipo === "total") {
      a = 0;
      b = p.valor;
      acum = p.valor;
    } else {
      a = acum;
      b = acum + p.valor;
      acum = b;
    }
    return { ...p, a, b };
  });
  const lo = Math.min(0, ...barras.map((d) => Math.min(d.a, d.b)));
  const hi = Math.max(1, ...barras.map((d) => Math.max(d.a, d.b)));
  const x = scaleBand<string>()
    .domain(barras.map((d) => d.id))
    .range([M.left + 10, Math.max(M.left + 11, ancho - M.right)])
    .paddingInner(0.32)
    .paddingOuter(0.1);
  const y = scaleLinear()
    .domain([lo, hi * 1.16])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const w = Math.min(40, x.bandwidth());
  const color = (d: (typeof barras)[number]) => (d.tipo === "total" ? "var(--muted-mark)" : d.b >= d.a ? "var(--s1)" : "var(--s2)");

  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--muted-mark)", label: "Valor del stock", tipo: "rect" },
          { color: "var(--s1)", label: "Entró", tipo: "rect" },
          { color: "var(--s2)", label: "Salió", tipo: "rect" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label="Cómo cambió el valor del stock en el período" className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={(v) => `US$ ${compact(v)}`} />
            <line x1={M.left} x2={ancho - M.right} y1={Math.round(y(0)) + 0.5} y2={Math.round(y(0)) + 0.5} stroke="var(--axis)" />
            <g ref={g}>
              {barras.map((d, i) => {
                const x0 = (x(d.id) ?? 0) + (x.bandwidth() - w) / 2;
                const top = y(Math.max(d.a, d.b));
                const h = Math.max(1, Math.abs(y(d.a) - y(d.b)));
                const sube = d.tipo === "total" ? d.b >= 0 : d.b >= d.a;
                const sig = barras[i + 1];
                return (
                  <g key={d.id} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <rect x={x(d.id)} y={M.top} width={x.bandwidth()} height={alto - M.top - M.bottom} fill="transparent" />
                    <path d={columna(x0, top, w, h, 4, sube)} fill={color(d)} opacity={hover == null || hover === i ? 1 : 0.5} className="transition-opacity duration-150" />
                    {sig && (
                      <line
                        x1={x0 + w}
                        x2={(x(sig.id) ?? 0) + (x.bandwidth() - w) / 2}
                        y1={Math.round(y(d.b)) + 0.5}
                        y2={Math.round(y(d.b)) + 0.5}
                        stroke="var(--axis)"
                        strokeDasharray="2 2"
                      />
                    )}
                    <text x={x0 + w / 2} y={sube ? top - 7 : top + h + 14} textAnchor="middle" className="tnum fill-ink text-[11.5px] font-semibold">
                      {d.tipo === "total" ? `US$ ${compact(d.valor)}` : d.valor > 0 ? `+${compact(d.valor)}` : `−${compact(Math.abs(d.valor))}`}
                    </text>
                  </g>
                );
              })}
            </g>
            {barras.map((d) => (
              <text key={d.id} x={(x(d.id) ?? 0) + x.bandwidth() / 2} y={alto - M.bottom + 17} textAnchor="middle" className={`text-[11px] ${d.tipo === "total" ? "fill-ink-2 font-medium" : "fill-ink-3"}`}>
                {CORTO[d.id] ?? d.id}
              </text>
            ))}
          </svg>
        )}
        {hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={(x(barras[hover].id) ?? 0) + x.bandwidth() / 2}
            y={M.top}
            titulo={barras[hover].label}
            filas={[
              {
                color: color(barras[hover]),
                tipo: "rect" as const,
                valor: barras[hover].tipo === "total" ? usd(barras[hover].valor, true) : signo(barras[hover].valor),
                label: barras[hover].tipo === "total" ? "valor del stock" : "en el período",
              },
            ]}
          />
        )}
      </div>
      <TablaOculta titulo="Puente del valor del stock" columnas={["Paso", "US$"]} filas={pasos.map((p) => [p.label, Math.round(p.valor * 100) / 100])} />
    </div>
  );
}

/* ───────────── Curva de concentración (ABC / Pareto) ───────────── */
export function CurvaABC({
  curva,
  clases,
  alto = 240,
  etiqueta,
}: {
  curva: { x: number; y: number; codigo: string | null }[];
  clases: Record<"A" | "B" | "C", { productos: number; consumo: number }>;
  alto?: number;
  etiqueta: (codigo: string) => string;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const listo = ancho > 0;
  const trazo = useTrazo<SVGPathElement>([listo]);
  const g = useAparicion<SVGGElement>([listo], 0.25);
  const x = scaleLinear().domain([0, 1]).range([M.left + 4, Math.max(M.left + 5, ancho - M.right)]);
  const y = scaleLinear().domain([0, 1]).range([alto - M.bottom, M.top]);
  const gen = line<{ x: number; y: number }>()
    .x((d) => x(d.x))
    .y((d) => y(d.y))
    .curve(curveMonotoneX);
  const relleno = area<{ x: number; y: number }>()
    .x((d) => x(d.x))
    .y0((d) => y(d.x))
    .y1((d) => y(d.y))
    .curve(curveMonotoneX);
  const nA = clases.A.productos;
  const nB = clases.B.productos;
  const total = nA + nB + clases.C.productos || 1;
  const cortes = [
    { c: "A", hasta: nA / total, label: "A" },
    { c: "B", hasta: (nA + nB) / total, label: "B" },
  ];
  const h = hover != null ? curva[hover] : null;

  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--s1)", label: "Consumo acumulado", tipo: "linea" },
          { color: "var(--muted-mark)", label: "Si todos consumieran igual", tipo: "guion" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {listo && (
          <svg width={ancho} height={alto} role="img" aria-label="Concentración del consumo por producto" className="block overflow-visible">
            <GrillaY ticks={[0, 0.25, 0.5, 0.75, 1]} y={y} ancho={ancho} formato={(v) => pct(v)} />
            {/* zonas A y B */}
            {cortes.map((k, i) => {
              const x0 = x(i === 0 ? 0 : cortes[0].hasta);
              const x1 = x(k.hasta);
              return x1 - x0 > 2 ? (
                <g key={k.c}>
                  <rect x={x0} y={M.top} width={x1 - x0} height={alto - M.top - M.bottom} fill="var(--surface-3)" opacity={i === 0 ? 0.9 : 0.45} />
                  <text x={(x0 + x1) / 2} y={M.top + 13} textAnchor="middle" className="fill-ink-2 text-[11px] font-semibold">
                    {k.label}
                  </text>
                </g>
              ) : null;
            })}
            <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--muted-mark)" strokeWidth={1.5} strokeDasharray="4 4" />
            <g ref={g}>
              <path d={relleno(curva) ?? ""} fill="var(--s1)" opacity={0.08} />
            </g>
            <path ref={trazo} d={gen(curva) ?? ""} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" />
            <line x1={M.left} x2={ancho - M.right} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" />
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <text key={t} x={x(t)} y={alto - M.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                {pct(t)}
              </text>
            ))}
            {h && <circle cx={x(h.x)} cy={y(h.y)} r={4.5} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} pointerEvents="none" />}
            <rect
              x={M.left}
              y={0}
              width={Math.max(0, ancho - M.left - M.right)}
              height={alto}
              fill="transparent"
              onPointerMove={(e) => {
                const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                const px = x.invert(e.clientX - r.left);
                let mejor = 1;
                for (let i = 1; i < curva.length; i++) if (Math.abs(curva[i].x - px) < Math.abs(curva[mejor].x - px)) mejor = i;
                setHover(curva.length > 1 ? mejor : null);
              }}
              onPointerLeave={() => setHover(null)}
            />
          </svg>
        )}
        {h && hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={x(h.x)}
            y={Math.max(0, y(h.y) - 76)}
            titulo={h.codigo ? etiqueta(h.codigo) : ""}
            filas={[
              { color: "var(--s1)", tipo: "linea", valor: pct(h.y, 1), label: "del consumo" },
              { valor: `${num(hover)} de ${num(curva.length - 1)}`, label: "productos" },
            ]}
          />
        )}
      </div>
      <p className="mt-1 text-center text-[11.5px] text-ink-3">Productos ordenados de mayor a menor consumo</p>
      <TablaOculta titulo="Curva ABC" columnas={["% de productos", "% del consumo"]} filas={curva.map((p) => [pct(p.x, 1), pct(p.y, 1)])} />
    </div>
  );
}

/* ───────────── Columnas simples (una serie, categorías fijas) ───────────── */
export function Columnas({
  categorias,
  valores,
  color = "var(--s2)",
  colores,
  alto = 220,
  formato = (v: number) => num(v),
  formatoEje = compact,
  titulo,
  etiquetaSerie,
  tituloTooltip = (c: string) => c,
  extra,
  leyenda,
}: {
  categorias: string[];
  valores: number[];
  color?: string;
  colores?: string[];
  alto?: number;
  formato?: (v: number) => string;
  formatoEje?: (v: number) => string;
  titulo: string;
  etiquetaSerie: string;
  tituloTooltip?: (c: string, i: number) => string;
  extra?: (i: number) => { valor: string; label: string } | null;
  leyenda?: { color: string; label: string }[];
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const x = scaleBand<string>()
    .domain(categorias)
    .range([M.left, Math.max(M.left + 1, ancho - M.right)])
    .paddingInner(0.3)
    .paddingOuter(0.12);
  const y = scaleLinear()
    .domain([0, Math.max(1e-9, ...valores) * 1.1])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const w = Math.max(3, Math.min(30, x.bandwidth()));
  const ex = hover != null ? extra?.(hover) : null;
  return (
    <div>
      {leyenda && <Leyenda className="mb-3" items={leyenda.map((l) => ({ ...l, tipo: "rect" as const }))} />}
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label={titulo} className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={formatoEje} />
            <g ref={g}>
              {categorias.map((c, i) => {
                const x0 = (x(c) ?? 0) + (x.bandwidth() - w) / 2;
                const v = valores[i];
                return (
                  <g key={c} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <rect x={(x(c) ?? 0) - 4} y={M.top} width={x.bandwidth() + 8} height={alto - M.top - M.bottom} fill={hover === i ? "var(--surface-3)" : "transparent"} opacity={0.6} rx={6} />
                    <path d={columna(x0, y(v), w, y(0) - y(v))} fill={colores?.[i] ?? color} />
                  </g>
                );
              })}
            </g>
            <line x1={M.left} x2={ancho - M.right} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" />
            {categorias.map((c) => (
              <text key={c} x={(x(c) ?? 0) + x.bandwidth() / 2} y={alto - M.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                {c}
              </text>
            ))}
          </svg>
        )}
        {hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={(x(categorias[hover]) ?? 0) + x.bandwidth() / 2}
            y={M.top}
            titulo={tituloTooltip(categorias[hover], hover)}
            filas={[
              { color: colores?.[hover] ?? color, tipo: "rect" as const, valor: formato(valores[hover]), label: etiquetaSerie },
              ...(ex ? [{ valor: ex.valor, label: ex.label }] : []),
            ]}
          />
        )}
      </div>
      <TablaOculta titulo={titulo} columnas={["", etiquetaSerie]} filas={categorias.map((c, i) => [c, valores[i]])} />
    </div>
  );
}

/* ───────────── Columnas de a dos por intervalo (compras y consumo) ───────────── */
export function ColumnasDobles({
  x: categorias,
  series,
  alto = 240,
  formato = (v: number) => usd(v),
  formatoEje = (v: number) => `US$ ${compact(v)}`,
  formatoX = (v: string) => v,
  tituloTooltip = (v: string) => v,
  pieTooltip,
  titulo,
}: {
  x: string[];
  series: { id: string; label: string; color: string; valores: number[] }[];
  alto?: number;
  formato?: (v: number) => string;
  formatoEje?: (v: number) => string;
  formatoX?: (v: string) => string;
  tituloTooltip?: (v: string, i: number) => string;
  pieTooltip?: (i: number) => React.ReactNode;
  titulo: string;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const xb = scaleBand<string>()
    .domain(categorias)
    .range([M.left, Math.max(M.left + 1, ancho - M.right)])
    .paddingInner(categorias.length > 40 ? 0.18 : 0.28)
    .paddingOuter(0.1);
  const y = scaleLinear()
    .domain([0, Math.max(1e-9, ...series.flatMap((s) => s.valores)) * 1.1])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const n = series.length;
  const hueco = xb.bandwidth() > 10 ? 2 : 1;
  const w = Math.max(1.5, Math.min(18, (xb.bandwidth() - (n - 1) * hueco) / n));
  const grupo = n * w + (n - 1) * hueco;
  const util = ancho - M.left - M.right;
  const paso = Math.max(1, Math.ceil(categorias.length / Math.max(1, Math.floor(util / 52))));

  return (
    <div>
      <Leyenda className="mb-3" items={series.map((s) => ({ color: s.color, label: s.label, tipo: "rect" as const }))} />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label={titulo} className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={formatoEje} />
            <g ref={g}>
              {categorias.map((c, i) => {
                const x0 = (xb(c) ?? 0) + (xb.bandwidth() - grupo) / 2;
                return (
                  <g key={c} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <rect x={(xb(c) ?? 0) - 2} y={M.top} width={xb.bandwidth() + 4} height={alto - M.top - M.bottom} fill={hover === i ? "var(--surface-3)" : "transparent"} opacity={0.7} rx={4} />
                    {series.map((s, j) => {
                      const v = s.valores[i];
                      return <path key={s.id} d={columna(x0 + j * (w + hueco), y(v), w, y(0) - y(v), w > 6 ? 4 : 1.5)} fill={s.color} />;
                    })}
                  </g>
                );
              })}
            </g>
            <line x1={M.left} x2={ancho - M.right} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" />
            {categorias.map((c, i) =>
              (categorias.length - 1 - i) % paso === 0 ? (
                <text key={c} x={(xb(c) ?? 0) + xb.bandwidth() / 2} y={alto - M.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                  {formatoX(c)}
                </text>
              ) : null,
            )}
          </svg>
        )}
        {hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={(xb(categorias[hover]) ?? 0) + xb.bandwidth() / 2}
            y={M.top}
            titulo={tituloTooltip(categorias[hover], hover)}
            filas={series.map((s) => ({ color: s.color, tipo: "rect" as const, valor: formato(s.valores[hover]), label: s.label }))}
            pie={pieTooltip?.(hover)}
          />
        )}
      </div>
      <TablaOculta titulo={titulo} columnas={["", ...series.map((s) => s.label)]} filas={categorias.map((c, i) => [c, ...series.map((s) => Math.round(s.valores[i] * 100) / 100)])} />
    </div>
  );
}
