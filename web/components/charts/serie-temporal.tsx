"use client";
import { useMemo, useState } from "react";
import { scaleLinear, scalePoint } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import { max } from "d3-array";
import { mesCorto, mesLargo, num, compact } from "@/lib/format";
import { EjeX, GrillaY, Leyenda, M, TablaOculta, Tooltip, masCercano, useAparicion, useMedida, useTrazo } from "./kit";

export interface PuntoPronostico {
  mes: string;
  esperado: number;
  bandas: { lo: number; hi: number }[]; // de la más angosta a la más ancha
}

/**
 * Historia (línea sólida + lavado) y pronóstico (línea punteada + abanico de bandas).
 * Una sola escala Y. El abanico se dibuja de la banda más ancha (más tenue) a la más angosta.
 */
export function SerieTemporal({
  historia,
  pronostico = [],
  alto = 260,
  etiquetaReal = "Real",
  etiquetaEsperado = "Pronóstico",
  etiquetasBandas = [],
  formato = (v: number) => num(v),
  unidad = "u.",
  mostrarLeyenda = true,
  titulo = "Serie mensual",
}: {
  historia: { mes: string; v: number }[];
  pronostico?: PuntoPronostico[];
  alto?: number;
  etiquetaReal?: string;
  etiquetaEsperado?: string;
  etiquetasBandas?: string[];
  formato?: (v: number) => string;
  unidad?: string;
  mostrarLeyenda?: boolean;
  titulo?: string;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const datos = useMemo(() => {
    const ult = historia[historia.length - 1];
    let pron = pronostico;
    // conecta el pronóstico con el último dato real
    if (ult && pron.length && pron[0].mes !== ult.mes) {
      pron = [{ mes: ult.mes, esperado: ult.v, bandas: pron[0].bandas.map(() => ({ lo: ult.v, hi: ult.v })) }, ...pron];
    }
    const meses = Array.from(new Set([...historia.map((h) => h.mes), ...pron.map((p) => p.mes)])).sort();
    const real = new Map(historia.map((h) => [h.mes, h.v]));
    const pr = new Map(pron.map((p) => [p.mes, p]));
    return { meses, real, pr, pron, ultMes: ult?.mes };
  }, [historia, pronostico]);

  const nb = datos.pron[0]?.bandas.length ?? 0;
  const yMax =
    max([
      ...historia.map((h) => h.v),
      ...datos.pron.map((p) => Math.max(p.esperado, ...p.bandas.map((b) => b.hi))),
    ]) ?? 1;

  const x = scalePoint<string>()
    .domain(datos.meses)
    .range([M.left, Math.max(M.left + 1, ancho - M.right)]);
  const y = scaleLinear()
    .domain([0, yMax * 1.06 || 1])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const ticks = y.ticks(4);

  const lReal = line<{ mes: string; v: number }>()
    .x((d) => x(d.mes)!)
    .y((d) => y(d.v))
    .curve(curveMonotoneX);
  const aReal = area<{ mes: string; v: number }>()
    .x((d) => x(d.mes)!)
    .y0(y(0))
    .y1((d) => y(d.v))
    .curve(curveMonotoneX);
  const lPron = line<PuntoPronostico>()
    .x((d) => x(d.mes)!)
    .y((d) => y(d.esperado))
    .curve(curveMonotoneX);
  const aBanda = (i: number) =>
    area<PuntoPronostico>()
      .x((d) => x(d.mes)!)
      .y0((d) => y(d.bandas[i].lo))
      .y1((d) => y(d.bandas[i].hi))
      .curve(curveMonotoneX);

  const trazoReal = useTrazo<SVGPathElement>([ancho > 0]);
  const trazoPron = useTrazo<SVGPathElement>([ancho > 0], 0.9);
  const grupoAreas = useAparicion<SVGGElement>([ancho > 0], 0.35);

  const xs = datos.meses.map((m) => x(m)!);
  const mesH = hover != null ? datos.meses[hover] : null;
  const realH = mesH ? datos.real.get(mesH) : undefined;
  const prH = mesH ? datos.pr.get(mesH) : undefined;
  const esPronostico = prH && mesH !== datos.ultMes;
  const xUlt = datos.ultMes ? x(datos.ultMes)! : 0;
  const ultReal = historia[historia.length - 1];
  const ultPron = datos.pron[datos.pron.length - 1];

  const filasTooltip = [];
  if (realH != null) filasTooltip.push({ color: "var(--s1)", valor: `${formato(realH)} ${unidad}`, label: etiquetaReal });
  if (esPronostico && prH) {
    filasTooltip.push({ color: "var(--s1)", tipo: "guion" as const, valor: `${formato(prH.esperado)} ${unidad}`, label: etiquetaEsperado });
    prH.bandas.forEach((b, i) =>
      filasTooltip.push({
        color: "var(--s1)",
        tipo: "area" as const,
        valor: `${formato(b.lo)}–${formato(b.hi)}`,
        label: etiquetasBandas[i] ?? "Rango",
      }),
    );
  }

  const leyenda = [
    { color: "var(--s1)", label: etiquetaReal, tipo: "linea" as const },
    ...(datos.pron.length ? [{ color: "var(--s1)", label: etiquetaEsperado, tipo: "guion" as const }] : []),
    ...etiquetasBandas.slice(0, nb).map((l) => ({ color: "var(--s1)", label: l, tipo: "area" as const })),
  ];

  return (
    <div>
      {mostrarLeyenda && <Leyenda items={leyenda} className="mb-3" />}
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} className="block overflow-visible" role="img" aria-label={titulo}>
            <GrillaY ticks={ticks} y={y} ancho={ancho} formato={compact} />
            {/* zona de pronóstico */}
            {datos.pron.length > 0 && (
              <g>
                <rect x={xUlt} y={M.top} width={Math.max(0, ancho - M.right - xUlt)} height={alto - M.top - M.bottom} fill="var(--surface-3)" opacity={0.5} />
                <line x1={xUlt + 0.5} x2={xUlt + 0.5} y1={M.top} y2={alto - M.bottom} stroke="var(--axis)" />
                {ancho - M.right - xUlt > 84 ? (
                  <text x={xUlt + 6} y={M.top + 11} className="fill-ink-3 text-[10.5px] font-medium uppercase tracking-[0.06em]">
                    Pronóstico
                  </text>
                ) : (
                  <text x={ancho - M.right} y={M.top - 4} textAnchor="end" className="fill-ink-3 text-[10.5px] font-medium uppercase tracking-[0.06em]">
                    Pronóstico
                  </text>
                )}
              </g>
            )}
            <g ref={grupoAreas}>
              <path d={aReal(historia) ?? ""} fill="var(--s1)" opacity={0.08} />
              {Array.from({ length: nb })
                .map((_, i) => nb - 1 - i)
                .map((i) => (
                  <path key={i} d={aBanda(i)(datos.pron) ?? ""} fill="var(--s1)" opacity={0.1 + (nb - 1 - i) * 0.07} />
                ))}
            </g>
            <path ref={trazoReal} d={lReal(historia) ?? ""} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {datos.pron.length > 0 && (
              <path ref={trazoPron} d={lPron(datos.pron) ?? ""} fill="none" stroke="var(--s1)" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" />
            )}
            {/* etiquetas selectivas: último real y último pronóstico */}
            {ultReal && hover == null && (
              <g transform={`translate(${x(ultReal.mes)},${y(ultReal.v)})`}>
                <circle r={4.5} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
              </g>
            )}
            {ultPron && datos.pron.length > 1 && hover == null && (
              <text x={x(ultPron.mes)! - 4} y={y(ultPron.esperado) - 10} textAnchor="end" className="tnum fill-ink text-[11.5px] font-semibold">
                {formato(ultPron.esperado)}
              </text>
            )}
            <EjeX items={datos.meses} x={(m) => x(m)!} y0={alto - M.bottom} formato={(m) => mesCorto(m)} ancho={ancho} minEspacio={52} />
            {/* crosshair */}
            {mesH && (
              <g pointerEvents="none">
                <line x1={x(mesH)! + 0.5} x2={x(mesH)! + 0.5} y1={M.top} y2={alto - M.bottom} stroke="var(--ink-3)" strokeWidth={1} />
                {realH != null && <circle cx={x(mesH)} cy={y(realH)} r={4.5} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />}
                {esPronostico && prH && <circle cx={x(mesH)} cy={y(prH.esperado)} r={4.5} fill="var(--surface)" stroke="var(--s1)" strokeWidth={2} />}
              </g>
            )}
            <rect
              x={M.left}
              y={0}
              width={Math.max(0, ancho - M.left - M.right)}
              height={alto}
              fill="transparent"
              tabIndex={0}
              aria-label="Explorar valores mes a mes con las flechas"
              onPointerMove={(e) => {
                const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                setHover(masCercano(xs, e.clientX - r.left));
              }}
              onPointerLeave={() => setHover(null)}
              onBlur={() => setHover(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setHover((h) => Math.min(datos.meses.length - 1, (h ?? datos.meses.length - 1) + 1));
                if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? datos.meses.length) - 1));
              }}
              style={{ outline: "none" }}
            />
          </svg>
        )}
        {mesH && (
          <Tooltip
            visible
            ancho={ancho}
            x={x(mesH)!}
            y={M.top}
            titulo={<span className="capitalize">{mesLargo(mesH)}</span>}
            filas={filasTooltip}
          />
        )}
      </div>
      <TablaOculta
        titulo={titulo}
        columnas={["Mes", etiquetaReal, etiquetaEsperado]}
        filas={datos.meses.map((m) => [m, datos.real.get(m) ?? "", datos.pr.get(m)?.esperado ?? ""])}
      />
    </div>
  );
}
