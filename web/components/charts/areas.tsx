"use client";
import { useMemo, useState } from "react";
import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import { scaleLinear, scaleLog, scaleQuantize } from "d3-scale";
import { max } from "d3-array";
import { useRouter } from "next/navigation";
import { compact, num, usd, pct, cuenta } from "@/lib/format";
import { URGENCIA, URGENCIAS } from "@/lib/urgencia";
import type { Urgencia } from "@/lib/api";
import { Leyenda, M, TablaOculta, Tooltip, tintaSobre, useAparicion, useMedida, useToken } from "./kit";

function useRampa() {
  const r1 = useToken("--seq-1");
  const r2 = useToken("--seq-2");
  const r3 = useToken("--seq-3");
  const r4 = useToken("--seq-4");
  const r5 = useToken("--seq-5");
  return [r1, r2, r3, r4, r5];
}

function LeyendaRampa({ rampa, min, max: mx, formato }: { rampa: string[]; min: number; max: number; formato: (v: number) => string }) {
  return (
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[11.5px] text-ink-3">
      <span className="tnum">{formato(min)}</span>
      <div className="flex gap-[2px]">
        {rampa.map((c, i) => (
          <span key={i} className="h-2 w-5 first:rounded-l-[3px] last:rounded-r-[3px]" style={{ background: c }} />
        ))}
      </div>
      <span className="tnum">{formato(mx)}</span>
    </div>
  );
}

/* ───────────── Mapa de calor: urgencia × clase ABC ───────────── */
export function MapaCalor({
  celdas,
  alto = 236,
}: {
  celdas: { urgencia: Urgencia; clase: string; skus: number; usd: number }[];
  alto?: number;
}) {
  const router = useRouter();
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const rampa = useRampa();
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const clases = ["A", "B", "C"];
  const mapa = new Map(celdas.map((c) => [`${c.urgencia}-${c.clase}`, c]));
  const maximo = max(celdas, (c) => c.usd) ?? 1;
  const q = scaleQuantize<string>().domain([0, maximo]).range(rampa);
  const izq = 112;
  const arriba = 22;
  const cw = Math.max(40, (ancho - izq) / clases.length);
  const ch = (alto - arriba) / URGENCIAS.length;
  const actual = hover ? mapa.get(hover) : undefined;

  return (
    <div>
      <div className="mb-3 flex items-center justify-end">
        <LeyendaRampa rampa={rampa} min={0} max={maximo} formato={(v) => usd(v)} />
      </div>
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label="Inversión por urgencia y clase" className="block">
            {clases.map((c, j) => (
              <text key={c} x={izq + j * cw + cw / 2} y={13} textAnchor="middle" className="fill-ink-2 text-[11.5px] font-medium">
                Clase {c}
              </text>
            ))}
            {URGENCIAS.map((u, i) => (
              <foreignObject key={u} x={0} y={arriba + i * ch} width={izq - 8} height={ch}>
                <div className="flex h-full items-center gap-1.5 text-[12px] font-medium text-ink-2">
                  {(() => {
                    const I = URGENCIA[u].icon;
                    return <I className="size-3.5 shrink-0" style={{ color: URGENCIA[u].color }} strokeWidth={2.25} />;
                  })()}
                  {URGENCIA[u].corto}
                </div>
              </foreignObject>
            ))}
            <g ref={g}>
              {URGENCIAS.map((u, i) =>
                clases.map((c, j) => {
                  const k = `${u}-${c}`;
                  const d = mapa.get(k);
                  const fill = d && d.usd > 0 ? q(d.usd) : "var(--surface-3)";
                  const tinta = d && d.usd > 0 ? tintaSobre(fill) : undefined;
                  const x0 = izq + j * cw + 1;
                  const y0 = arriba + i * ch + 1;
                  const w = cw - 2;
                  const h = ch - 2;
                  return (
                    <g
                      key={k}
                      className="cursor-pointer"
                      tabIndex={0}
                      role="button"
                      aria-label={`${URGENCIA[u].corto}, clase ${c}: ${d ? `${cuenta(d.skus, "repuesto")}, ${usd(d.usd)}` : "sin repuestos"}`}
                      onPointerEnter={() => setHover(k)}
                      onPointerLeave={() => setHover(null)}
                      onFocus={() => setHover(k)}
                      onBlur={() => setHover(null)}
                      onClick={() => router.push(`/orden?urgencia=${u}&clase=${c}`)}
                      onKeyDown={(e) => e.key === "Enter" && router.push(`/orden?urgencia=${u}&clase=${c}`)}
                      style={{ outline: "none" }}
                    >
                      <rect x={x0} y={y0} width={w} height={h} rx={6} fill={fill} className="transition-[filter] duration-150" style={{ filter: hover === k ? "brightness(1.12)" : undefined }} />
                      {hover === k && <rect x={x0 + 0.75} y={y0 + 0.75} width={w - 1.5} height={h - 1.5} rx={5.5} fill="none" stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.5} />}
                      {d && d.usd > 0 && w > 70 && h > 34 && (
                        <>
                          <text x={x0 + 10} y={y0 + h / 2 - 2} fill={tinta} className="tnum text-[13px] font-semibold">
                            {usd(d.usd)}
                          </text>
                          <text x={x0 + 10} y={y0 + h / 2 + 13} fill={tinta} opacity={0.8} className="tnum text-[11px]">
                            {cuenta(d.skus, "repuesto")}
                          </text>
                        </>
                      )}
                      {(!d || d.usd === 0) && (
                        <text x={x0 + w / 2} y={y0 + h / 2 + 4} textAnchor="middle" className="fill-ink-3 text-[11px]">
                          —
                        </text>
                      )}
                    </g>
                  );
                }),
              )}
            </g>
          </svg>
        )}
        {actual && hover && (
          <Tooltip
            visible
            ancho={ancho}
            x={izq + ["A", "B", "C"].indexOf(actual.clase) * cw + cw / 2}
            y={arriba + URGENCIAS.indexOf(actual.urgencia) * ch + ch * 0.6}
            titulo={`${URGENCIA[actual.urgencia].corto} · clase ${actual.clase}`}
            filas={[
              { valor: usd(actual.usd), label: "inversión" },
              { valor: num(actual.skus), label: "repuestos" },
            ]}
            pie="Clic para ver estos repuestos"
          />
        )}
      </div>
      <TablaOculta titulo="Inversión por urgencia y clase" columnas={["Urgencia", "Clase", "Repuestos", "USD"]} filas={celdas.map((c) => [c.urgencia, c.clase, c.skus, c.usd])} />
    </div>
  );
}

/* ───────────── Treemap (parte de un todo con muchas partes) ───────────── */
export function Treemap({
  items,
  alto = 300,
  formato = (v: number) => usd(v),
  onClick,
  titulo,
  etiquetaValor = "inversión",
  mono = true,
}: {
  items: { id: string; label: string; detalle?: string | null; valor: number; extra?: string; clickable?: boolean }[];
  alto?: number;
  formato?: (v: number) => string;
  onClick?: (id: string) => void;
  titulo: string;
  etiquetaValor?: string;
  mono?: boolean;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const rampa = useRampa();
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const total = items.reduce((a, b) => a + b.valor, 0);
  const hojas = useMemo(() => {
    if (!ancho) return [];
    const raiz = hierarchy<{ children?: typeof items } & Partial<(typeof items)[number]>>({ children: items })
      .sum((d) => Math.max(0, d.valor ?? 0))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    treemap<typeof raiz.data>().size([ancho, alto]).paddingInner(2).round(true).tile(treemapSquarify.ratio(1.4))(raiz);
    return raiz.leaves() as unknown as { x0: number; y0: number; x1: number; y1: number; data: (typeof items)[number] }[];
  }, [items, ancho, alto]);
  const maximo = max(items, (i) => i.valor) ?? 1;
  const q = scaleQuantize<string>().domain([0, maximo]).range(rampa);
  const actual = hojas.find((h) => h.data.id === hover);

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <LeyendaRampa rampa={rampa} min={0} max={maximo} formato={formato} />
      </div>
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label={titulo} className="block">
            <g ref={g}>
              {hojas.map((h) => {
                const w = h.x1 - h.x0;
                const hh = h.y1 - h.y0;
                const fill = h.data.id === "__otras" ? "var(--surface-3)" : q(h.data.valor);
                const tinta = h.data.id === "__otras" ? "var(--ink-2)" : tintaSobre(fill);
                const clic = onClick && h.data.clickable !== false;
                return (
                  <g
                    key={h.data.id}
                    onPointerEnter={() => setHover(h.data.id)}
                    onPointerLeave={() => setHover(null)}
                    onClick={() => clic && onClick?.(h.data.id)}
                    className={clic ? "cursor-pointer" : undefined}
                  >
                    <rect x={h.x0} y={h.y0} width={w} height={hh} rx={5} fill={fill} style={{ filter: hover === h.data.id ? "brightness(1.12)" : undefined }} className="transition-[filter] duration-150" />
                    {hover === h.data.id && <rect x={h.x0 + 0.75} y={h.y0 + 0.75} width={w - 1.5} height={hh - 1.5} rx={4.5} fill="none" stroke="var(--ink)" strokeOpacity={0.5} strokeWidth={1.5} />}
                    {w > 74 && hh > 36 && (
                      <>
                        <text x={h.x0 + 9} y={h.y0 + 18} fill={tinta} className={mono ? "font-mono text-[11.5px] font-semibold" : "text-[12px] font-semibold"}>
                          {h.data.label.length * 7 > w - 16 ? h.data.label.slice(0, Math.max(3, Math.floor((w - 16) / 7) - 1)) + "…" : h.data.label}
                        </text>
                        <text x={h.x0 + 9} y={h.y0 + 34} fill={tinta} opacity={0.82} className="tnum text-[11.5px]">
                          {formato(h.data.valor)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        {actual && (
          <Tooltip
            visible
            ancho={ancho}
            x={(actual.x0 + actual.x1) / 2}
            y={Math.min(alto - 90, actual.y0 + 10)}
            titulo={<span className={mono ? "font-mono" : undefined}>{actual.data.label}</span>}
            filas={[
              { valor: formato(actual.data.valor), label: etiquetaValor },
              { valor: pct(actual.data.valor / (total || 1), 1), label: "del total" },
              ...(actual.data.extra ? [{ valor: actual.data.extra, label: "" }] : []),
            ]}
            pie={actual.data.detalle ?? undefined}
          />
        )}
      </div>
      <TablaOculta titulo={titulo} columnas={["", etiquetaValor]} filas={items.map((i) => [i.label, i.valor])} />
    </div>
  );
}

/* ───────────── Calibración de rangos (nominal vs real) ───────────── */
export function Calibracion({ puntos, alto = 230 }: { puntos: { nominal: number; real: number }[]; alto?: number }) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const x = scaleLinear().domain([75, 100]).range([M.left, Math.max(M.left + 1, ancho - M.right)]);
  const y = scaleLinear().domain([70, 100]).range([alto - M.bottom, M.top]);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.2);
  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--s1)", label: "Cobertura real medida", tipo: "punto" },
          { color: "var(--ink-3)", label: "Calibración perfecta", tipo: "linea" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label="Calibración de los rangos de pronóstico" className="block overflow-visible">
            {[70, 80, 90, 100].map((t) => (
              <g key={t} transform={`translate(0,${Math.round(y(t)) + 0.5})`}>
                <line x1={M.left} x2={ancho - M.right} stroke="var(--grid)" />
                <text x={M.left - 8} dy="0.32em" textAnchor="end" className="tnum fill-ink-3 text-[11px]">
                  {t}%
                </text>
              </g>
            ))}
            {[80, 90, 95].map((t) => (
              <text key={t} x={x(t)} y={alto - M.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                P{t}
              </text>
            ))}
            <line x1={M.left} x2={ancho - M.right} y1={alto - M.bottom + 0.5} y2={alto - M.bottom + 0.5} stroke="var(--axis)" />
            <line x1={x(75)} y1={y(75)} x2={x(100)} y2={y(100)} stroke="var(--ink-3)" strokeWidth={1} />
            <g ref={g}>
              {puntos.map((p, i) => {
                const r = p.real * 100;
                return (
                  <g key={p.nominal} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <line x1={x(p.nominal)} x2={x(p.nominal)} y1={y(p.nominal)} y2={y(r)} stroke="var(--s1)" strokeWidth={2} strokeOpacity={0.35} />
                    <circle cx={x(p.nominal)} cy={y(r)} r={14} fill="transparent" />
                    <circle cx={x(p.nominal)} cy={y(r)} r={5.5} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
                    <text x={x(p.nominal) + 11} y={y(r) + 4} className="tnum fill-ink text-[11.5px] font-semibold">
                      {r.toFixed(1).replace(".", ",")}%
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        {hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={x(puntos[hover].nominal)}
            y={y(puntos[hover].real * 100) - 70}
            titulo={`Rango P${puntos[hover].nominal}`}
            filas={[
              { color: "var(--s1)", tipo: "punto", valor: pct(puntos[hover].real, 1), label: "de las veces la venta quedó por debajo" },
              { valor: `${puntos[hover].nominal}%`, label: "esperado" },
            ]}
          />
        )}
      </div>
      <TablaOculta titulo="Calibración" columnas={["Nominal", "Real"]} filas={puntos.map((p) => [`P${p.nominal}`, pct(p.real, 1)])} />
    </div>
  );
}

/* ───────────── Dispersión log-log: herramientas vs repuestos ───────────── */
export function Dispersion({
  puntos,
  alto = 340,
  onClick,
  etiquetaX,
  etiquetaY,
}: {
  puntos: { id: string; x: number; y: number; label: string; detalle?: string | null; destacado?: boolean }[];
  alto?: number;
  onClick?: (id: string) => void;
  etiquetaX: string;
  etiquetaY: string;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const m = { ...M, bottom: 40, left: 52 };
  const xs = puntos.map((p) => Math.max(1, p.x));
  const ys = puntos.map((p) => Math.max(1, p.y));
  const x = scaleLog()
    .domain([1, Math.max(10, (max(xs) ?? 10) * 1.3)])
    .range([m.left, Math.max(m.left + 1, ancho - m.right)])
    .nice();
  const y = scaleLog()
    .domain([1, Math.max(10, (max(ys) ?? 10) * 1.3)])
    .range([alto - m.bottom, m.top])
    .nice();
  const ticksX = x.ticks(5).filter((t) => [1, 2, 5].includes(Number(String(t)[0])) && String(t).replace(/0/g, "").length === 1);
  const ticksY = y.ticks(5).filter((t) => [1, 2, 5].includes(Number(String(t)[0])) && String(t).replace(/0/g, "").length === 1);
  const p = hover != null ? puntos[hover] : null;

  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--s1)", label: "Máquina con repuestos a comprar", tipo: "punto" },
          { color: "var(--muted-mark)", label: "Sin compra sugerida", tipo: "punto" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg
            width={ancho}
            height={alto}
            role="img"
            aria-label="Herramientas compradas contra repuestos vendidos por máquina"
            className="block overflow-visible"
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const px = e.clientX - r.left;
              const py = e.clientY - r.top;
              let mejor = -1;
              let d = 24 * 24;
              puntos.forEach((q, i) => {
                const dx = x(Math.max(1, q.x)) - px;
                const dy = y(Math.max(1, q.y)) - py;
                const dd = dx * dx + dy * dy;
                if (dd < d) {
                  d = dd;
                  mejor = i;
                }
              });
              setHover(mejor >= 0 ? mejor : null);
            }}
            onPointerLeave={() => setHover(null)}
            onClick={() => p && onClick?.(p.id)}
            style={{ cursor: p && onClick ? "pointer" : "default" }}
          >
            {ticksY.map((t) => (
              <g key={t} transform={`translate(0,${Math.round(y(t)) + 0.5})`}>
                <line x1={m.left} x2={ancho - m.right} stroke="var(--grid)" />
                <text x={m.left - 8} dy="0.32em" textAnchor="end" className="tnum fill-ink-3 text-[11px]">
                  {compact(t)}
                </text>
              </g>
            ))}
            {ticksX.map((t) => (
              <g key={t} transform={`translate(${Math.round(x(t)) + 0.5},0)`}>
                <line y1={m.top} y2={alto - m.bottom} stroke="var(--grid)" />
                <text y={alto - m.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                  {compact(t)}
                </text>
              </g>
            ))}
            <text x={ancho - m.right} y={alto - 4} textAnchor="end" className="fill-ink-2 text-[11.5px]">
              {etiquetaX} →
            </text>
            <text x={m.left} y={m.top - 2} className="fill-ink-2 text-[11.5px]">
              ↑ {etiquetaY}
            </text>
            <g ref={g}>
              {puntos
                .map((q, i) => ({ q, i }))
                .sort((a, b) => Number(a.q.destacado) - Number(b.q.destacado))
                .map(({ q, i }) => (
                  <circle
                    key={q.id}
                    cx={x(Math.max(1, q.x))}
                    cy={y(Math.max(1, q.y))}
                    r={hover === i ? 6.5 : 4.5}
                    fill={q.destacado ? "var(--s1)" : "var(--muted-mark)"}
                    stroke="var(--surface)"
                    strokeWidth={2}
                    className="transition-[r] duration-100"
                  />
                ))}
            </g>
          </svg>
        )}
        {p && (
          <Tooltip
            visible
            ancho={ancho}
            x={x(Math.max(1, p.x))}
            y={Math.max(0, y(Math.max(1, p.y)) - 90)}
            titulo={<span className="font-mono">{p.label}</span>}
            filas={[
              { color: p.destacado ? "var(--s1)" : "var(--muted-mark)", tipo: "punto", valor: num(p.x), label: "herramientas compradas" },
              { valor: num(p.y), label: "repuestos vendidos" },
              { valor: p.x > 0 ? num(p.y / p.x, 2) : "—", label: "repuestos por herramienta" },
            ]}
            pie={p.detalle ?? undefined}
          />
        )}
      </div>
      <TablaOculta titulo="Herramientas y repuestos por máquina" columnas={["Máquina", etiquetaX, etiquetaY]} filas={puntos.map((q) => [q.label, q.x, q.y])} />
    </div>
  );
}

/* ───────────── Sparkline para filas de tabla ───────────── */
export function Sparkline({ valores, ancho = 72, alto = 22 }: { valores: number[]; ancho?: number; alto?: number }) {
  const mx = Math.max(1, ...valores);
  const paso = valores.length > 1 ? (ancho - 4) / (valores.length - 1) : 0;
  const pts = valores.map((v, i) => [2 + i * paso, alto - 3 - (v / mx) * (alto - 6)] as const);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  const ult = pts[pts.length - 1];
  return (
    <svg width={ancho} height={alto} aria-hidden className="block overflow-visible">
      <path d={`${d}L${ult[0]},${alto - 2}L2,${alto - 2}Z`} fill="var(--ink-3)" opacity={0.08} />
      <path d={d} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={ult[0]} cy={ult[1]} r={2.5} fill="var(--accent)" />
    </svg>
  );
}
