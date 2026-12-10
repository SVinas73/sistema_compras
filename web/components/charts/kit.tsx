"use client";
// Piezas compartidas por todos los gráficos (SVG + d3-scale/d3-shape).
// Reglas: marcas finas, grilla y ejes en hairline sólido, texto con tokens de texto
// (nunca el color de la serie), tooltip con valores primero, crosshair en series.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import gsap from "gsap";
import { cn } from "@/lib/cn";

export const M = { top: 14, right: 16, bottom: 28, left: 46 };

export function useMedida<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [ancho, setAncho] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAncho(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setAncho(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, ancho];
}

/** Dibuja un path de izquierda a derecha la primera vez que aparece. */
export function useTrazo<T extends SVGPathElement>(deps: unknown[] = [], duracion = 1.1) {
  const ref = useRef<T>(null);
  const hecho = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || hecho.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const largo = el.getTotalLength();
    if (!largo) return;
    hecho.current = true;
    gsap.fromTo(
      el,
      { strokeDasharray: largo, strokeDashoffset: largo },
      { strokeDashoffset: 0, duration: duracion, ease: "power2.out", clearProps: "strokeDasharray,strokeDashoffset" },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** Hace aparecer un grupo (áreas, columnas) con un fundido y leve subida. */
export function useAparicion<T extends SVGGElement>(deps: unknown[] = [], retraso = 0.15) {
  const ref = useRef<T>(null);
  const hecho = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || hecho.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    hecho.current = true;
    gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.6, delay: retraso, ease: "power1.out" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

export function GrillaY({ ticks, y, ancho, formato }: { ticks: number[]; y: (v: number) => number; ancho: number; formato: (v: number) => string }) {
  return (
    <g>
      {ticks.map((t) => (
        <g key={t} transform={`translate(0,${Math.round(y(t)) + 0.5})`}>
          <line x1={M.left} x2={ancho - M.right} stroke="var(--grid)" strokeWidth={1} />
          <text x={M.left - 8} dy="0.32em" textAnchor="end" className="tnum fill-ink-3 text-[11px]">
            {formato(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

export function EjeX({
  items,
  x,
  y0,
  formato,
  minEspacio = 44,
  ancho,
}: {
  items: string[];
  x: (v: string) => number;
  y0: number;
  formato: (v: string) => string;
  minEspacio?: number;
  ancho: number;
}) {
  const util = ancho - M.left - M.right;
  const paso = Math.max(1, Math.ceil(items.length / Math.max(1, Math.floor(util / minEspacio))));
  return (
    <g>
      <line x1={M.left} x2={ancho - M.right} y1={Math.round(y0) + 0.5} y2={Math.round(y0) + 0.5} stroke="var(--axis)" />
      {items.map((it, i) =>
        (items.length - 1 - i) % paso === 0 ? (
          <text key={it} x={x(it)} y={y0 + 17} textAnchor="middle" className="tnum fill-ink-3 text-[11px]">
            {formato(it)}
          </text>
        ) : null,
      )}
    </g>
  );
}

/** Tooltip flotante: el valor manda, la etiqueta acompaña; claves de línea, no cajas. */
export function Tooltip({
  x,
  y,
  ancho,
  titulo,
  filas,
  visible,
  pie,
}: {
  x: number;
  y: number;
  ancho: number;
  titulo: ReactNode;
  filas: { color?: string; tipo?: "linea" | "area" | "punto" | "guion" | "rect"; valor: ReactNode; label: ReactNode }[];
  visible: boolean;
  pie?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(180);
  useLayoutEffect(() => {
    if (ref.current) setW(ref.current.offsetWidth);
  });
  const izq = x + 14 + w > ancho ? x - 14 - w : x + 14;
  return (
    <div
      ref={ref}
      role="status"
      className={cn(
        "pointer-events-none absolute top-0 z-20 min-w-[150px] rounded-[10px] border border-border bg-surface/95 px-3 py-2.5 shadow-pop backdrop-blur-md",
        "transition-[opacity,transform] duration-100",
        visible ? "opacity-100" : "opacity-0",
      )}
      style={{ transform: `translate(${Math.max(0, izq)}px, ${Math.max(0, y)}px)` }}
    >
      <div className="mb-1.5 text-[11.5px] font-medium text-ink-3">{titulo}</div>
      <div className="space-y-1">
        {filas.map((f, i) => (
          <div key={i} className="flex items-center gap-2 text-[12.5px]">
            {f.color && <Clave color={f.color} tipo={f.tipo ?? "linea"} />}
            <span className="tnum font-semibold text-ink">{f.valor}</span>
            <span className="text-ink-3">{f.label}</span>
          </div>
        ))}
      </div>
      {pie && <div className="mt-2 border-t border-border pt-1.5 text-[11.5px] text-ink-3">{pie}</div>}
    </div>
  );
}

export function Clave({ color, tipo = "linea" }: { color: string; tipo?: "linea" | "area" | "punto" | "guion" | "rect" }) {
  if (tipo === "punto") return <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: color }} />;
  if (tipo === "area" || tipo === "rect")
    return (
      <span
        className="inline-block h-2.5 w-3 shrink-0 rounded-[3px]"
        style={{ background: tipo === "area" ? `color-mix(in srgb, ${color} 22%, transparent)` : color, boxShadow: tipo === "area" ? `inset 0 0 0 1px color-mix(in srgb, ${color} 40%, transparent)` : undefined }}
      />
    );
  if (tipo === "guion")
    return (
      <svg width="14" height="4" className="shrink-0" aria-hidden>
        <line x1="1" x2="13" y1="2" y2="2" stroke={color} strokeWidth="2" strokeDasharray="3 2.5" strokeLinecap="round" />
      </svg>
    );
  return <span className="inline-block h-[2px] w-3 shrink-0 rounded-full" style={{ background: color }} />;
}

export function Leyenda({ items, className }: { items: { color: string; label: string; tipo?: "linea" | "area" | "punto" | "guion" | "rect" }[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
          <Clave color={i.color} tipo={i.tipo} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Índice del ítem más cercano a la posición x del puntero (para el crosshair). */
export function masCercano(xs: number[], px: number) {
  let mejor = 0;
  let d = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const di = Math.abs(xs[i] - px);
    if (di < d) {
      d = di;
      mejor = i;
    }
  }
  return mejor;
}

/** Texto blanco o casi-negro según la luminancia del relleno (para etiquetas dentro de marcas). */
export function tintaSobre(hex: string) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return L > 0.4 ? "#141415" : "#ffffff";
}

/** Lee un token CSS (para colores que necesitan cálculo en JS). */
export function useToken(nombre: string, dep?: unknown) {
  const [v, setV] = useState("#888888");
  useEffect(() => {
    const leer = () => setV(getComputedStyle(document.documentElement).getPropertyValue(nombre).trim() || "#888888");
    leer();
    const mo = new MutationObserver(leer);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, [nombre, dep]);
  return v;
}

/** Path de columna con extremo de dato redondeado (4px) y base recta. */
export function columna(x: number, y: number, w: number, h: number, r = 4, haciaArriba = true) {
  if (h <= 0.5) return "";
  const rr = Math.min(r, w / 2, h);
  if (haciaArriba) {
    return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
  }
  return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

/** Contenedor estándar: mantiene el último render al refrescar (opacidad reducida). */
export function MarcoGrafico({ children, cargando, alto, className }: { children: ReactNode; cargando?: boolean; alto: number; className?: string }) {
  return (
    <div className={cn("relative transition-opacity duration-200", cargando && "opacity-50", className)} style={{ minHeight: alto }}>
      {children}
    </div>
  );
}

/** Tabla accesible gemela de cada gráfico (para lectores de pantalla y lectura exacta). */
export function TablaOculta({ titulo, columnas, filas }: { titulo: string; columnas: string[]; filas: (string | number)[][] }) {
  return (
    <table className="sr-only">
      <caption>{titulo}</caption>
      <thead>
        <tr>
          {columnas.map((c) => (
            <th key={c}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {filas.map((f, i) => (
          <tr key={i}>
            {f.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
