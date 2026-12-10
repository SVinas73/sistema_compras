"use client";
import { useState } from "react";
import { scaleBand, scaleLinear } from "d3-scale";
import { max, min } from "d3-array";
import { compact, num } from "@/lib/format";
import { GrillaY, Leyenda, M, TablaOculta, Tooltip, columna, useAparicion, useMedida } from "./kit";

/* ───────────── Histograma de cobertura (columnas verticales) ───────────── */
export function Histograma({
  bins,
  umbral,
  alto = 220,
  etiquetaUmbral,
  ultimoAbierto = true,
}: {
  bins: { desde: number; skus: number }[];
  umbral: number;
  alto?: number;
  etiquetaUmbral: string;
  ultimoAbierto?: boolean;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const etiqueta = (d: number, i: number) => (d < 0 ? "<0" : ultimoAbierto && i === bins.length - 1 ? `${d}+` : `${d}`);
  const x = scaleBand<number>()
    .domain(bins.map((b) => b.desde))
    .range([M.left, Math.max(M.left + 1, ancho - M.right)])
    .paddingInner(0)
    .paddingOuter(0.1);
  const y = scaleLinear()
    .domain([0, (max(bins, (b) => b.skus) ?? 1) * 1.08])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const slot = x.bandwidth();
  const w = Math.max(2, Math.min(24, slot - 2));
  const xU = x(umbral) ?? M.left;
  const b = hover != null ? bins[hover] : null;

  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--s1)", label: `Cobertura menor a ${umbral} meses`, tipo: "rect" },
          { color: "var(--muted-mark)", label: "Cobertura suficiente", tipo: "rect" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label="Distribución de repuestos por meses de cobertura" className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={compact} />
            <g ref={g}>
              {bins.map((d, i) => {
                const x0 = (x(d.desde) ?? 0) + (slot - w) / 2;
                const y0 = y(d.skus);
                const activo = hover === i;
                return (
                  <g key={d.desde} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <rect x={x(d.desde)} y={M.top} width={slot} height={alto - M.top - M.bottom} fill="transparent" />
                    <path
                      d={columna(x0, y0, w, y(0) - y0)}
                      fill={d.desde < umbral ? "var(--s1)" : "var(--muted-mark)"}
                      opacity={hover == null || activo ? 1 : 0.55}
                      className="transition-opacity duration-150"
                    />
                  </g>
                );
              })}
            </g>
            {/* referencia: plazo del proveedor */}
            <g pointerEvents="none">
              <line x1={Math.round(xU) + 0.5} x2={Math.round(xU) + 0.5} y1={M.top - 4} y2={alto - M.bottom} stroke="var(--ink-3)" />
              <text x={xU + 6} y={M.top + 6} className="fill-ink-2 text-[11px] font-medium">
                {etiquetaUmbral}
              </text>
            </g>
            <line x1={M.left} x2={ancho - M.right} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" />
            {bins.map((d, i) =>
              i % Math.max(1, Math.ceil(bins.length / Math.floor((ancho - M.left - M.right) / 26))) === 0 || i === bins.length - 1 ? (
                <text key={d.desde} x={(x(d.desde) ?? 0) + slot / 2} y={alto - M.bottom + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
                  {etiqueta(d.desde, i)}
                </text>
              ) : null,
            )}
          </svg>
        )}
        {b && hover != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={(x(b.desde) ?? 0) + slot / 2}
            y={Math.max(0, y(b.skus) - 64)}
            titulo={b.desde < 0 ? "Posición negativa (debe mercadería)" : ultimoAbierto && hover === bins.length - 1 ? `${b.desde} meses o más de cobertura` : `Entre ${b.desde} y ${b.desde + 1} meses de cobertura`}
            filas={[{ color: b.desde < umbral ? "var(--s1)" : "var(--muted-mark)", tipo: "rect" as const, valor: num(b.skus), label: "repuestos" }]}
          />
        )}
      </div>
      <p className="mt-1 text-center text-[11.5px] text-ink-3">Meses de cobertura con el stock actual</p>
      <TablaOculta titulo="Repuestos por meses de cobertura" columnas={["Meses", "Repuestos"]} filas={bins.map((d, i) => [etiqueta(d.desde, i), d.skus])} />
    </div>
  );
}

/* ───────────── Columnas agrupadas (2–3 series por categoría) ───────────── */
export function ColumnasAgrupadas({
  categorias,
  series,
  alto = 240,
  formato = (v: number) => num(v, 2),
  formatoEje = compact,
  titulo,
  partirEtiquetas = true,
}: {
  categorias: string[];
  series: { id: string; label: string; color: string; valores: number[] }[];
  alto?: number;
  formato?: (v: number) => string;
  formatoEje?: (v: number) => string;
  titulo: string;
  partirEtiquetas?: boolean;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);
  const abajo = partirEtiquetas ? 40 : 28;
  const x = scaleBand<string>()
    .domain(categorias)
    .range([M.left, Math.max(M.left + 1, ancho - M.right)])
    .paddingInner(0.28)
    .paddingOuter(0.14);
  const y = scaleLinear()
    .domain([0, (max(series.flatMap((s) => s.valores)) ?? 1) * 1.1])
    .nice(4)
    .range([alto - abajo, M.top]);
  const n = series.length;
  const w = Math.max(3, Math.min(24, (x.bandwidth() - (n - 1) * 2) / n));
  const grupo = n * w + (n - 1) * 2;

  const partir = (s: string) => {
    if (!partirEtiquetas || s.length < 12) return [s];
    const p = s.split(" ");
    const mitad = Math.ceil(p.length / 2);
    return [p.slice(0, mitad).join(" "), p.slice(mitad).join(" ")];
  };

  return (
    <div>
      <Leyenda className="mb-3" items={series.map((s) => ({ color: s.color, label: s.label, tipo: "rect" as const }))} />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label={titulo} className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={formatoEje} />
            <g ref={g}>
              {categorias.map((c, i) => {
                const x0 = (x(c) ?? 0) + (x.bandwidth() - grupo) / 2;
                return (
                  <g key={c} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                    <rect x={(x(c) ?? 0) - 6} y={M.top} width={x.bandwidth() + 12} height={alto - M.top - abajo} fill={hover === i ? "var(--surface-3)" : "transparent"} opacity={0.6} rx={6} />
                    {series.map((s, j) => {
                      const v = s.valores[i];
                      return <path key={s.id} d={columna(x0 + j * (w + 2), y(v), w, y(0) - y(v))} fill={s.color} />;
                    })}
                  </g>
                );
              })}
            </g>
            <line x1={M.left} x2={ancho - M.right} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" />
            {categorias.map((c) => (
              <text key={c} x={(x(c) ?? 0) + x.bandwidth() / 2} y={alto - abajo + 16} textAnchor="middle" className="fill-ink-3 text-[11px]">
                {partir(c).map((l, k) => (
                  <tspan key={k} x={(x(c) ?? 0) + x.bandwidth() / 2} dy={k === 0 ? 0 : 13}>
                    {l}
                  </tspan>
                ))}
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
            titulo={categorias[hover]}
            filas={series.map((s) => ({ color: s.color, tipo: "rect" as const, valor: formato(s.valores[hover]), label: s.label }))}
          />
        )}
      </div>
      <TablaOculta titulo={titulo} columnas={["", ...series.map((s) => s.label)]} filas={categorias.map((c, i) => [c, ...series.map((s) => s.valores[i])])} />
    </div>
  );
}

/* ───────────── Cascada: de la demanda a la cantidad a comprar ───────────── */
const CORTO: Record<string, string> = {
  demanda: "Demanda",
  seguridad: "Colchón",
  tope: "Tope",
  objetivo: "Objetivo",
  stock: "Stock",
  camino: "En camino",
  pendiente: "Pendiente",
  necesidad: "Necesidad",
  caja: "Caja",
  comprar: "Comprar",
};

export function Cascada({
  pasos,
  alto = 250,
}: {
  pasos: { id: string; label: string; valor: number; tipo: string }[];
  alto?: number;
}) {
  const [ref, ancho] = useMedida<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const g = useAparicion<SVGGElement>([ancho > 0], 0.1);

  // Se ocultan los pasos que no mueven nada (salvo los totales)
  const visibles = pasos.filter((p) => p.tipo === "total" || Math.abs(p.valor) >= 0.05);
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
  const lo = Math.min(0, min(barras, (d) => Math.min(d.a, d.b)) ?? 0);
  const hi = Math.max(1, max(barras, (d) => Math.max(d.a, d.b)) ?? 1);
  const x = scaleBand<string>()
    .domain(barras.map((d) => d.id))
    .range([M.left, Math.max(M.left + 1, ancho - M.right)])
    .paddingInner(0.3)
    .paddingOuter(0.12);
  const y = scaleLinear()
    .domain([lo - (hi - lo) * 0.06, hi * 1.14])
    .nice(4)
    .range([alto - M.bottom, M.top]);
  const w = Math.min(28, x.bandwidth());
  const color = (d: (typeof barras)[number]) =>
    d.id === "comprar" ? "var(--ink)" : d.tipo === "total" ? "var(--muted-mark)" : d.b >= d.a ? "var(--s1)" : "var(--s2)";
  const fmt = (v: number) => (Math.abs(v) >= 100 || Math.abs(v - Math.round(v)) < 0.05 ? num(v) : num(v, 1));
  const signo = (v: number) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(Math.abs(v))}` : "0");

  return (
    <div>
      <Leyenda
        className="mb-3"
        items={[
          { color: "var(--s1)", label: "Suma", tipo: "rect" },
          { color: "var(--s2)", label: "Resta", tipo: "rect" },
          { color: "var(--muted-mark)", label: "Subtotal", tipo: "rect" },
          { color: "var(--ink)", label: "A comprar", tipo: "rect" },
        ]}
      />
      <div ref={ref} className="relative" style={{ height: alto }}>
        {ancho > 0 && (
          <svg width={ancho} height={alto} role="img" aria-label="Cascada de cálculo de la cantidad a comprar" className="block overflow-visible">
            <GrillaY ticks={y.ticks(4)} y={y} ancho={ancho} formato={(v) => num(v)} />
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
                    <path d={columna(x0, top, w, h, 4, sube)} fill={color(d)} opacity={hover == null || hover === i ? 1 : 0.55} className="transition-opacity duration-150" />
                    {sig && sig.tipo !== "total" && (
                      <line x1={x0 + w} x2={(x(sig.id) ?? 0) + (x.bandwidth() - w) / 2} y1={Math.round(y(d.b)) + 0.5} y2={Math.round(y(d.b)) + 0.5} stroke="var(--axis)" />
                    )}
                    <text x={x0 + w / 2} y={sube ? top - 6 : top + h + 14} textAnchor="middle" className="tnum fill-ink text-[11.5px] font-semibold">
                      {d.tipo === "total" ? fmt(d.valor) : signo(d.valor)}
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
                valor: barras[hover].tipo === "total" ? `${fmt(barras[hover].valor)} u.` : `${signo(barras[hover].valor)} u.`,
                label: barras[hover].tipo === "total" ? "subtotal" : "en este paso",
              },
            ]}
          />
        )}
      </div>
      <TablaOculta titulo="Cálculo de la compra" columnas={["Paso", "Unidades"]} filas={pasos.map((p) => [p.label, p.valor])} />
    </div>
  );
}
