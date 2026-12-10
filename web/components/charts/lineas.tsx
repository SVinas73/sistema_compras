"use client";
import { useMemo, useState, type ReactNode } from "react";
import { scaleLinear, scalePoint } from "d3-scale";
import { area, curveLinear, curveMonotoneX, line } from "d3-shape";
import { compact, num } from "@/lib/format";
import { EjeX, GrillaY, Leyenda, M, TablaOculta, Tooltip, masCercano, useAparicion, useMedida, useTrazo } from "./kit";

export interface Serie {
  id: string;
  label: string;
  color: string;
  valores: (number | null)[];
  guion?: boolean;
  marcadores?: boolean;
  ancho?: number;
}

function Trazo({ d, s, listo }: { d: string; s: Serie; listo: boolean }) {
  const ref = useTrazo<SVGPathElement>([listo]);
  return (
    <path
      ref={ref}
      d={d}
      fill="none"
      stroke={s.color}
      strokeWidth={s.ancho ?? 2}
      strokeLinejoin="round"
      strokeLinecap="round"
      strokeDasharray={s.guion ? "4 4" : undefined}
      className="marca-serie"
    />
  );
}

/**
 * Gráfico de líneas genérico sobre un eje X categórico (meses, cortes…).
 * Una sola escala Y. Banda opcional, referencias verticales y línea de cero destacada.
 */
export function Lineas({
  x: categorias,
  series,
  banda,
  alto = 240,
  formato = (v: number) => num(v, 1),
  formatoEje = compact,
  formatoX = (v: string) => v,
  tituloTooltip = (v: string) => v,
  desdeCero = true,
  referenciasX = [],
  cero = false,
  zonaNegativa,
  leyenda = true,
  titulo,
  pieTooltip,
  curva = "suave",
  minEspacioX = 48,
}: {
  x: string[];
  series: Serie[];
  banda?: { lo: number[]; hi: number[]; color: string; label: string };
  alto?: number;
  formato?: (v: number) => string;
  formatoEje?: (v: number) => string;
  formatoX?: (v: string) => string;
  tituloTooltip?: (v: string) => ReactNode;
  desdeCero?: boolean;
  referenciasX?: { x: string; label: string }[];
  cero?: boolean;
  zonaNegativa?: string;
  leyenda?: boolean;
  titulo: string;
  pieTooltip?: (i: number) => ReactNode;
  curva?: "suave" | "recta";
  minEspacioX?: number;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const listo = ancho > 0;

  const [ymin, ymax] = useMemo(() => {
    const vals = [
      ...series.flatMap((s) => s.valores.filter((v): v is number => v != null)),
      ...(banda ? [...banda.lo, ...banda.hi] : []),
    ];
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (!isFinite(lo)) [lo, hi] = [0, 1];
    if (desdeCero) lo = Math.min(0, lo);
    if (cero) hi = Math.max(hi, 0);
    const pad = (hi - lo) * 0.08 || 1;
    return [desdeCero && lo >= 0 ? 0 : lo - pad, hi + pad];
  }, [series, banda, desdeCero, cero]);

  const x = scalePoint<string>()
    .domain(categorias)
    .range([M.left + 6, Math.max(M.left + 7, ancho - M.right - 6)]);
  const y = scaleLinear().domain([ymin, ymax]).nice(4).range([alto - M.bottom, M.top]);
  const ticks = y.ticks(4);
  const c = curva === "suave" ? curveMonotoneX : curveLinear;

  const generador = line<number | null>()
    .defined((v) => v != null)
    .x((_, i) => x(categorias[i])!)
    .y((v) => y(v as number))
    .curve(c);
  const genBanda = area<number>()
    .x((_, i) => x(categorias[i])!)
    .y0((_, i) => y(banda!.lo[i]))
    .y1((_, i) => y(banda!.hi[i]))
    .curve(c);

  const areas = useAparicion<SVGGElement>([listo], 0.3);
  const xs = categorias.map((k) => x(k)!);
  const h = hover;

  return (
    <div>
      {leyenda && (
        <Leyenda
          className="mb-3"
          items={[
            ...series.map((s) => ({ color: s.color, label: s.label, tipo: (s.guion ? "guion" : "linea") as "guion" | "linea" })),
            ...(banda ? [{ color: banda.color, label: banda.label, tipo: "area" as const }] : []),
          ]}
        />
      )}
      <div ref={ref} className="relative" style={{ height: alto }}>
        {listo && (
          <svg width={ancho} height={alto} className="block overflow-visible" role="img" aria-label={titulo}>
            <GrillaY ticks={ticks} y={y} ancho={ancho} formato={formatoEje} />
            {zonaNegativa && ymin < 0 && (
              <rect x={M.left} y={y(0)} width={ancho - M.left - M.right} height={Math.max(0, alto - M.bottom - y(0))} fill={zonaNegativa} />
            )}
            {cero && ymin < 0 && <line x1={M.left} x2={ancho - M.right} y1={Math.round(y(0)) + 0.5} y2={Math.round(y(0)) + 0.5} stroke="var(--ink-3)" strokeWidth={1} />}
            {referenciasX.map((r) =>
              x(r.x) != null ? (
                <g key={r.x}>
                  <line x1={x(r.x)! + 0.5} x2={x(r.x)! + 0.5} y1={M.top} y2={alto - M.bottom} stroke="var(--axis)" />
                  <text x={x(r.x)! + 6} y={M.top + 10} className="fill-ink-3 text-[11px] font-medium">
                    {r.label}
                  </text>
                </g>
              ) : null,
            )}
            <g ref={areas}>{banda && <path d={genBanda(banda.lo) ?? ""} fill={banda.color} opacity={0.14} />}</g>
            {series.map((s) => (
              <Trazo key={s.id} d={generador(s.valores) ?? ""} s={s} listo={listo} />
            ))}
            {series
              .filter((s) => s.marcadores)
              .map((s) =>
                s.valores.map((v, i) =>
                  v == null ? null : (
                    <circle key={`${s.id}-${i}`} cx={x(categorias[i])} cy={y(v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                  ),
                ),
              )}
            <EjeX items={categorias} x={(k) => x(k)!} y0={alto - M.bottom} formato={formatoX} ancho={ancho} minEspacio={minEspacioX} />
            {h != null && (
              <g pointerEvents="none">
                <line x1={xs[h] + 0.5} x2={xs[h] + 0.5} y1={M.top} y2={alto - M.bottom} stroke="var(--ink-3)" />
                {series.map((s) =>
                  s.valores[h] == null ? null : (
                    <circle key={s.id} cx={xs[h]} cy={y(s.valores[h] as number)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                  ),
                )}
              </g>
            )}
            <rect
              x={M.left}
              y={0}
              width={Math.max(0, ancho - M.left - M.right)}
              height={alto}
              fill="transparent"
              tabIndex={0}
              style={{ outline: "none" }}
              aria-label={`${titulo}: usá las flechas para recorrer`}
              onPointerMove={(e) => {
                const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                setHover(masCercano(xs, e.clientX - r.left));
              }}
              onPointerLeave={() => setHover(null)}
              onBlur={() => setHover(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setHover((v) => Math.min(categorias.length - 1, (v ?? -1) + 1));
                if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? categorias.length) - 1));
              }}
            />
          </svg>
        )}
        {h != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={xs[h]}
            y={M.top}
            titulo={tituloTooltip(categorias[h])}
            filas={[
              ...series
                .filter((s) => s.valores[h] != null)
                .map((s) => ({ color: s.color, tipo: (s.guion ? "guion" : "linea") as "guion" | "linea", valor: formato(s.valores[h] as number), label: s.label })),
              ...(banda ? [{ color: banda.color, tipo: "area" as const, valor: `${formato(banda.lo[h])}–${formato(banda.hi[h])}`, label: banda.label }] : []),
            ]}
            pie={pieTooltip?.(h)}
          />
        )}
      </div>
      <TablaOculta
        titulo={titulo}
        columnas={["", ...series.map((s) => s.label), ...(banda ? [banda.label] : [])]}
        filas={categorias.map((k, i) => [k, ...series.map((s) => s.valores[i] ?? ""), ...(banda ? [`${banda.lo[i]}–${banda.hi[i]}`] : [])])}
      />
    </div>
  );
}
