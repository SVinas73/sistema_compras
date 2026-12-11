"use client";
// Presentación animada del login: un «video» de cuatro escenas que explica la
// plataforma (cargar planillas → pronóstico → qué pedir y por qué → aprobar y
// exportar). Es HTML + SVG animado sobre un fondo WebGL: nítido en cualquier
// pantalla, liviano y con los colores del tema (claro u oscuro).
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { Check, FileSpreadsheet, Pause, Play, UploadCloud } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FondoVivo } from "./fondo-vivo";

const DURACION = 6500; // ms por escena
const EASE = [0.16, 1, 0.3, 1] as const;
const NARANJA = "#f59b13";
// colores de la paleta .pres (globals.css): cambian solos con el tema
const C = {
  bg: "var(--p-bg)",
  card2: "var(--p-card-2)",
  linea: "var(--p-linea)",
  barra1: "var(--p-barra-1)",
  barra2: "var(--p-barra-2)",
  acento: "var(--p-acento-txt)",
};

const ESCENAS = [
  {
    id: "datos",
    capitulo: "Cargás",
    titulo: "Subís tus planillas",
    texto: "Ventas y stock del ERP, el maestro de artículos, los pedidos de cada semana y los contenedores de herramientas. El sistema reconoce cada archivo solo.",
  },
  {
    id: "pronostico",
    capitulo: "Pronostica",
    titulo: "Pronóstico por código",
    texto: "Para cada repuesto estima cuánto se va a vender en los próximos 5 meses, con rangos de confianza P80, P90 y P95.",
  },
  {
    id: "calculo",
    capitulo: "Calcula",
    titulo: "Qué pedir y por qué",
    texto: "Al stock objetivo le descuenta el stock, lo que viene en camino y lo que ya pediste esta semana. Lo que falta, se compra.",
  },
  {
    id: "orden",
    capitulo: "Decidís",
    titulo: "Aprobás y sacás el reporte",
    texto: "Elegís cuántos artículos querés en la orden, aprobás o ajustás cada línea y descargás el reporte en PDF, Excel o CSV.",
  },
] as const;

/* ───────────── Escena 1: planillas que entran y se reconocen ───────────── */
function EscenaDatos() {
  const archivos = [
    { nombre: "Planilla_articulos.xlsx", tipo: "Ventas y stock" },
    { nombre: "REPINGCO10122026.xlsx", tipo: "Pedido semanal" },
    { nombre: "Loading list of IN141N….xlsx", tipo: "Contenedor IN141N" },
  ];
  return (
    <div className="flex h-full items-center justify-center">
      <div className="relative w-full max-w-[470px] rounded-2xl border border-dashed border-pres/15 bg-pres/[0.025] p-5 backdrop-blur-[2px]">
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, ease: EASE }} className="mb-4 flex items-center gap-3">
          <motion.span
            className="flex size-10 items-center justify-center rounded-xl border border-pres/10 bg-pres-card text-pres-acento shadow-[var(--p-sombra)]"
            animate={{ y: [0, -3, 0] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
          >
            <UploadCloud className="size-5" />
          </motion.span>
          <div>
            <div className="text-[13.5px] font-medium text-pres">Arrastrá las planillas</div>
            <div className="text-[12px] text-pres/45">.xls · .xlsx · .csv</div>
          </div>
        </motion.div>
        <div className="space-y-2.5">
          {archivos.map((a, i) => (
            <motion.div
              key={a.nombre}
              initial={{ opacity: 0, y: -28, rotate: -2.5, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
              transition={{ duration: 0.75, delay: 0.45 + i * 0.7, ease: EASE }}
              className="relative overflow-hidden rounded-xl border border-pres/10 bg-pres-card px-3.5 py-2.5 shadow-[var(--p-sombra)]"
            >
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400/90" />
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-pres/85">{a.nombre}</span>
                <motion.span
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.45, delay: 1.25 + i * 0.7, ease: EASE }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[rgb(245_155_19/0.14)] px-2 py-0.5 text-[11px] font-medium text-pres-acento"
                >
                  <Check className="size-3" strokeWidth={3} /> {a.tipo}
                </motion.span>
              </div>
              {/* barrido mientras «lee» la planilla */}
              <motion.span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-[rgb(245_155_19/0.16)] to-transparent"
                initial={{ x: "0%" }}
                animate={{ x: "420%" }}
                transition={{ duration: 0.8, delay: 0.55 + i * 0.7, ease: "easeInOut" }}
              />
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ───────────── Escena 2: historia + abanico de pronóstico ───────────── */
const HIST = [19, 26, 22, 30, 27, 33, 29, 25, 31, 36, 28, 34, 39, 33, 37, 42];
function EscenaPronostico() {
  const W = 560;
  const H = 290;
  const izq = 22;
  const der = 18;
  const abajo = 30;
  const n = HIST.length;
  const fut = 5;
  const paso = (W - izq - der) / (n + fut - 1);
  const ymax = 66;
  const X = (i: number) => izq + i * paso;
  const Y = (v: number) => H - abajo - (v / ymax) * (H - abajo - 20);
  const linea = HIST.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const base = HIST[n - 1];
  const esperado = Array.from({ length: fut + 1 }, (_, k) => base + k * 1.2);
  const sup = (a: number, k: number) => esperado[k] + a * k * 1.8;
  const inf = (a: number, k: number) => Math.max(0, esperado[k] - a * k * 1.5);
  const banda = (a: number) => {
    const s = esperado.map((_, k) => `${X(n - 1 + k).toFixed(1)},${Y(sup(a, k)).toFixed(1)}`);
    const i = esperado.map((_, k) => `${X(n - 1 + k).toFixed(1)},${Y(inf(a, k)).toFixed(1)}`).reverse();
    return `M${s.join(" L")} L${i.join(" L")} Z`;
  };
  const hoy = X(n - 1);
  const meses = ["ago", "dic", "abr", "ago", "dic", "abr"];
  // tarjeta a la izquierda de «hoy», con una guía hasta el extremo del P90
  const fx = X(n - 1 + fut);
  const fy = Y(sup(0.78, fut));
  const cw = 132;
  const cx = hoy - 26 - cw;
  const cy = 22;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full overflow-visible text-pres" role="img" aria-label="Ventas pasadas y pronóstico con rangos">
      <defs>
        <clipPath id="sc-futuro">
          <motion.rect x={hoy} y={0} height={H} initial={{ width: 0 }} animate={{ width: W - hoy }} transition={{ duration: 1.6, delay: 1.9, ease: EASE }} />
        </clipPath>
        <linearGradient id="sc-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.13" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map((k) => (
        <line key={k} x1={izq} x2={W - 8} y1={Y((ymax / 3.3) * k)} y2={Y((ymax / 3.3) * k)} stroke="currentColor" strokeOpacity={k ? 0.07 : 0.18} />
      ))}
      {meses.map((m, k) => (
        <text key={k} x={X(k * 4)} y={H - 10} fill="currentColor" fillOpacity={0.4} fontSize={10.5} textAnchor="middle">
          {m}
        </text>
      ))}
      <motion.path d={`${linea} L${X(n - 1)},${Y(0)} L${X(0)},${Y(0)} Z`} fill="url(#sc-area)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: 1.3 }} />
      <motion.path d={linea} fill="none" style={{ stroke: C.linea }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.6, ease: "easeInOut" }} />
      <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, delay: 1.7 }}>
        <line x1={hoy} x2={hoy} y1={16} y2={H - abajo} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="3 4" />
        <text x={hoy} y={11} fill="currentColor" fillOpacity={0.55} fontSize={10.5} textAnchor="middle">
          hoy
        </text>
      </motion.g>
      <g clipPath="url(#sc-futuro)">
        <path d={banda(1)} fill={NARANJA} fillOpacity={0.15} />
        <path d={banda(0.55)} fill={NARANJA} fillOpacity={0.28} />
        <path d={esperado.map((v, k) => `${k ? "L" : "M"}${X(n - 1 + k)},${Y(v)}`).join(" ")} fill="none" stroke={NARANJA} strokeWidth={2.2} strokeDasharray="5 4" />
      </g>
      <motion.g initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 3.6, ease: EASE }}>
        <path d={`M${cx + cw},${cy + 22} C${cx + cw + 60},${cy + 22} ${fx - 30},${fy - 40} ${fx},${fy}`} fill="none" stroke={NARANJA} strokeOpacity={0.75} strokeWidth={1.2} strokeDasharray="2 3" />
        <circle cx={fx} cy={fy} r={3.5} fill={NARANJA} style={{ stroke: C.bg }} strokeWidth={1.5} />
        <rect x={cx} y={cy} width={cw} height={44} rx={9} style={{ fill: C.card2 }} stroke="currentColor" strokeOpacity={0.12} />
        <text x={cx + 12} y={cy + 17} fill="currentColor" fillOpacity={0.55} fontSize={10}>
          P90 · próximos 5 meses
        </text>
        <text x={cx + 12} y={cy + 35} fill="currentColor" fontSize={14} fontWeight={600}>
          238 unidades
        </text>
      </motion.g>
      <motion.circle cx={X(n - 1)} cy={Y(base)} r={4} fill={NARANJA} style={{ stroke: C.bg }} strokeWidth={2} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 1.6, type: "spring", stiffness: 400 }} />
      {/* pulso en el punto de «hoy» */}
      <motion.circle cx={X(n - 1)} cy={Y(base)} r={4} fill="none" stroke={NARANJA} initial={{ scale: 1, opacity: 0 }} animate={{ scale: [1, 3.2], opacity: [0.7, 0] }} transition={{ delay: 1.9, duration: 1.4, repeat: Infinity, repeatDelay: 0.6 }} style={{ transformOrigin: `${X(n - 1)}px ${Y(base)}px` }} />
    </svg>
  );
}

/* ───────────── Escena 3: cascada objetivo → comprar ───────────── */
function EscenaCalculo() {
  const pasos = [
    { label: "Stock objetivo", valor: 60, desde: 0, color: C.barra1, signo: "" },
    { label: "Stock", valor: -18, desde: 60, color: C.barra2, signo: "−" },
    { label: "En camino", valor: -10, desde: 42, color: C.barra2, signo: "−" },
    { label: "Ya pedido", sub: "REPINGCO", valor: -8, desde: 32, color: "transparent", borde: NARANJA, signo: "−" },
    { label: "Comprar", valor: 24, desde: 0, color: NARANJA, signo: "" },
  ];
  const W = 560;
  const H = 290;
  const abajo = 50;
  const top = 26;
  const ymax = 64;
  const Y = (v: number) => H - abajo - (v / ymax) * (H - abajo - top);
  const slot = (W - 20) / pasos.length;
  const bw = Math.min(64, slot * 0.58);
  const tope = (k: number) => (pasos[k].valor >= 0 ? pasos[k].desde + pasos[k].valor : pasos[k].desde + pasos[k].valor);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full overflow-visible text-pres" role="img" aria-label="Cálculo de la compra: objetivo menos stock, en camino y ya pedido">
      <line x1={10} x2={W - 10} y1={Y(0)} y2={Y(0)} stroke="currentColor" strokeOpacity={0.2} />
      {pasos.map((p, i) => {
        const x = 10 + i * slot + (slot - bw) / 2;
        const a = p.valor >= 0 ? p.desde + p.valor : p.desde;
        const b = p.valor >= 0 ? p.desde : p.desde + p.valor;
        const y1 = Y(a);
        const h = Y(b) - Y(a);
        const d = 0.35 + i * 0.6;
        const ultimo = i === pasos.length - 1;
        return (
          <g key={p.label}>
            {i > 0 && !ultimo && (
              <motion.line x1={x - (slot - bw)} x2={x} y1={Y(tope(i - 1))} y2={Y(tope(i - 1))} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: d }} />
            )}
            <motion.rect
              x={x}
              width={bw}
              rx={6}
              style={{ fill: p.color }}
              stroke={p.borde}
              strokeWidth={p.borde ? 1.6 : 0}
              strokeDasharray={p.borde ? "4 3" : undefined}
              initial={{ y: y1 + h, height: 0 }}
              animate={{ y: y1, height: h }}
              transition={{ duration: 0.75, delay: d, ease: EASE }}
            />
            {ultimo && (
              <motion.rect x={x - 4} y={y1 - 4} width={bw + 8} height={h + 8} rx={9} fill="none" stroke={NARANJA} strokeOpacity={0.5} initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0.35] }} transition={{ delay: d + 0.7, duration: 1.2 }} />
            )}
            <motion.text x={x + bw / 2} y={y1 - 9} style={{ fill: ultimo ? C.acento : "currentColor" }} fontSize={ultimo ? 17 : 13} fontWeight={600} textAnchor="middle" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: d + 0.45, duration: 0.4 }}>
              {p.signo}
              {Math.abs(p.valor)}
            </motion.text>
            <text x={x + bw / 2} y={H - abajo + 20} fill="currentColor" fillOpacity={0.7} fontSize={11.5} textAnchor="middle">
              {p.label}
            </text>
            {p.sub && (
              <text x={x + bw / 2} y={H - abajo + 35} style={{ fill: C.acento }} fontSize={10} textAnchor="middle" fontFamily="var(--font-mono)">
                {p.sub}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ───────────── Escena 4: aprobar líneas + reporte PDF ───────────── */
function EscenaOrden() {
  const filas = [
    ["CRSLI1152-SP-4", "Motor", 6],
    ["GE30005-SP-25", "Carburador", 35],
    ["ID11008-SP-20", "Rodamiento 608", 150],
    ["AC25508-SP-59", "Válvula esférica", 60],
  ] as const;
  return (
    <div className="flex h-full items-center justify-center gap-5">
      <div className="w-[300px] overflow-hidden rounded-xl border border-pres/10 bg-pres-card shadow-[var(--p-sombra)]">
        <div className="flex items-center justify-between border-b border-pres/10 px-3.5 py-2 text-[11.5px] font-medium text-pres/55">
          <span>Orden de compra</span>
          <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="rounded-full bg-pres/[0.06] px-1.5 py-px font-mono text-[10.5px] text-pres/60">
            4 de 821
          </motion.span>
        </div>
        {filas.map(([cod, nom, q], i) => (
          <motion.div key={cod} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, delay: 0.2 + i * 0.15, ease: EASE }} className="flex items-center gap-2.5 border-b border-pres/[0.06] px-3.5 py-2.5 last:border-0">
            <span className="relative flex size-[18px] shrink-0 items-center justify-center rounded-md border border-pres/25">
              <motion.span className="absolute -inset-px rounded-md bg-emerald-500" initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 1.1 + i * 0.45, duration: 0.25, ease: EASE }} />
              <motion.span className="relative" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 1.15 + i * 0.45, type: "spring", stiffness: 500 }}>
                <Check className="size-3 text-white" strokeWidth={3.5} />
              </motion.span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[11.5px] text-pres/90">{cod}</span>
              <span className="block truncate text-[11px] text-pres/45">{nom}</span>
            </span>
            <span className="text-[12.5px] font-semibold tabular-nums text-pres">{q}</span>
          </motion.div>
        ))}
      </div>
      <motion.div initial={{ opacity: 0, y: 40, rotate: 4 }} animate={{ opacity: 1, y: 0, rotate: -2 }} transition={{ duration: 0.9, delay: 3.0, ease: EASE }} className="relative w-[190px] rounded-lg bg-white p-3.5 shadow-[var(--p-sombra-doc)]">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/marca/simbolo-192.webp" alt="" className="size-8" />
          <div>
            <div className="h-1.5 w-12 rounded-full" style={{ background: NARANJA }} />
            <div className="mt-1 text-[11px] font-semibold text-[#17171a]">Órdenes de compra</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1">
          {[0, 1, 2].map((k) => (
            <div key={k} className={cn("h-6 rounded", k === 2 ? "bg-[#2b3035]" : "bg-[#f3f3f5]")} />
          ))}
        </div>
        <div className="mt-2 flex h-12 items-end gap-1 rounded bg-[#f7f7f8] px-1.5 pb-1">
          {[40, 65, 50, 85, 70, 95].map((h, k) => (
            <motion.div key={k} className="flex-1 rounded-t-[2px]" style={{ background: NARANJA }} initial={{ height: 0 }} animate={{ height: `${h}%` }} transition={{ delay: 3.6 + k * 0.06, duration: 0.5 }} />
          ))}
        </div>
        <div className="mt-2 space-y-1">
          <div className="h-2 rounded-sm bg-[#2b3035]" />
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="h-1.5 rounded-sm bg-[#ececef]" />
          ))}
        </div>
        <div className="mt-3 flex gap-1">
          {["PDF", "XLSX", "CSV"].map((f, k) => (
            <motion.span key={f} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 4.2 + k * 0.15, type: "spring", stiffness: 420 }} className={cn("rounded px-1.5 py-0.5 text-[9.5px] font-bold", k === 0 ? "text-[#1f1505]" : "bg-[#f0f0f2] text-[#55555e]")} style={k === 0 ? { background: NARANJA } : undefined}>
              {f}
            </motion.span>
          ))}
        </div>
      </motion.div>
    </div>
  );
}

const VISUAL = { datos: EscenaDatos, pronostico: EscenaPronostico, calculo: EscenaCalculo, orden: EscenaOrden };

/** Título que entra palabra por palabra, cada una subiendo desde una máscara. */
function TituloAnimado({ texto }: { texto: string }) {
  return (
    <h2 className="mt-2 text-[30px] font-semibold leading-[1.15] tracking-[-0.025em]" aria-label={texto}>
      {texto.split(" ").map((p, k) => (
        <span key={k} aria-hidden className="mr-[0.24em] inline-block overflow-hidden pb-[0.08em] align-bottom last:mr-0">
          <motion.span className="inline-block" initial={{ y: "105%" }} animate={{ y: "0%" }} exit={{ y: "-105%" }} transition={{ duration: 0.7, delay: 0.08 + k * 0.06, ease: EASE }}>
            {p}
          </motion.span>
        </span>
      ))}
    </h2>
  );
}

/** true cuando el video de portada ya no tapa la pantalla. */
function useIntroTerminado() {
  const [listo, setListo] = useState(false);
  useEffect(() => {
    if (!document.documentElement.classList.contains("sc-intro-activo")) {
      setListo(true);
      return;
    }
    const f = () => setListo(true);
    const t = window.setTimeout(f, 12000); // por las dudas
    window.addEventListener("sc-intro-fin", f);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("sc-intro-fin", f);
    };
  }, []);
  return listo;
}

/** Inclinación 3D suave del escenario siguiendo al mouse. */
function useInclinacion(quieto: boolean) {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-1, 1], [3.5, -3.5]), { stiffness: 70, damping: 18 });
  const ry = useSpring(useTransform(mx, [-1, 1], [-4.5, 4.5]), { stiffness: 70, damping: 18 });
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (quieto) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set(((e.clientX - r.left) / r.width - 0.5) * 2);
    my.set(((e.clientY - r.top) / r.height - 0.5) * 2);
  };
  const onPointerLeave = () => {
    mx.set(0);
    my.set(0);
  };
  return { rx, ry, onPointerMove, onPointerLeave };
}

export function Presentacion({ quieto }: { quieto: boolean }) {
  const listo = useIntroTerminado();
  const [i, setI] = useState(quieto ? 1 : 0);
  const [play, setPlay] = useState(!quieto);
  const acumulado = useRef(0); // 0..1 dentro de la escena
  const barras = useRef<(HTMLDivElement | null)[]>([]);
  const { rx, ry, onPointerMove, onPointerLeave } = useInclinacion(quieto);

  // La barra de progreso se pinta directo en el DOM: no re-renderiza la escena en cada cuadro.
  const pintar = useCallback((actual: number, p: number) => {
    barras.current.forEach((b, k) => {
      if (b) b.style.transform = `scaleX(${k < actual ? 1 : k === actual ? p : 0})`;
    });
  }, []);

  const ir = useCallback(
    (k: number) => {
      const n = (k + ESCENAS.length) % ESCENAS.length;
      acumulado.current = 0;
      pintar(n, 0);
      setI(n);
    },
    [pintar],
  );

  useEffect(() => {
    pintar(i, acumulado.current);
    if (!play || !listo) return;
    let raf = 0;
    const t0 = performance.now();
    const base = acumulado.current;
    let pausa = 0;
    let oculto = 0;
    const tic = (t: number) => {
      if (document.hidden) {
        if (!oculto) oculto = t;
        raf = requestAnimationFrame(tic);
        return;
      }
      if (oculto) {
        pausa += t - oculto;
        oculto = 0;
      }
      const p = base + (t - t0 - pausa) / DURACION;
      acumulado.current = p;
      if (p >= 1) {
        ir(i + 1);
        return;
      }
      pintar(i, p);
      raf = requestAnimationFrame(tic);
    };
    raf = requestAnimationFrame(tic);
    return () => cancelAnimationFrame(raf);
  }, [play, listo, i, ir, pintar]);

  // teclas ← → para moverse entre escenas cuando el panel tiene el foco
  const onKeyDown = (ev: React.KeyboardEvent) => {
    if (ev.key === "ArrowRight") ir(i + 1);
    else if (ev.key === "ArrowLeft") ir(i - 1);
  };

  const e = ESCENAS[i];
  const Visual = VISUAL[e.id];
  return (
    <div className="pres relative flex h-full flex-col overflow-hidden bg-pres-bg text-pres" onPointerMove={onPointerMove} onPointerLeave={onPointerLeave} onKeyDown={onKeyDown}>
      <FondoVivo quieto={quieto} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.05] [background-image:radial-gradient(var(--p-ink)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_at_center,black_40%,transparent_85%)]" />

      <div className="relative flex items-center justify-between px-10 pt-8">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/marca/simbolo-192.webp" alt="" className="size-9 dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/marca/simbolo-192-oscuro.webp" alt="" className="hidden size-9 dark:block" />
          <div className="leading-none">
            <div className="text-[14px] font-bold tracking-[0.04em]">INGCO</div>
            <div className="mt-1 text-[11px] text-pres/50">Sistema de compras</div>
          </div>
        </div>
        <span className="rounded-full border border-pres/10 bg-pres-card/60 px-3 py-1 text-[11.5px] font-medium text-pres/70 backdrop-blur-sm">Cómo funciona</span>
      </div>

      {/* escenario */}
      <div className="relative flex min-h-0 flex-1 flex-col justify-center px-10 [perspective:1400px]">
        <motion.div className="relative mx-auto aspect-[56/29] w-full max-w-[640px]" style={{ rotateX: rx, rotateY: ry, transformStyle: "preserve-3d" }}>
          {/* destello que cruza el escenario en cada cambio de escena */}
          <AnimatePresence>
            {listo && !quieto && (
              <motion.span
                key={`luz-${e.id}`}
                aria-hidden
                className="pointer-events-none absolute -inset-y-6 left-0 z-10 w-40 bg-gradient-to-r from-transparent via-[rgb(245_155_19/0.18)] to-transparent blur-md"
                initial={{ x: "-40%", opacity: 0 }}
                animate={{ x: "460%", opacity: [0, 1, 0] }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.1, ease: "easeInOut" }}
              />
            )}
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {listo && (
              <motion.div
                key={e.id}
                className="absolute inset-0"
                initial={{ opacity: 0, scale: 0.94, y: 18, filter: "blur(10px)" }}
                animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.85, delay: 0.18, ease: EASE } }}
                exit={{ opacity: 0, scale: 1.04, y: -14, filter: "blur(10px)", transition: { duration: 0.5, ease: [0.4, 0, 1, 1] } }}
              >
                {/* acercamiento lento durante la escena, como una cámara */}
                <motion.div className="h-full w-full" initial={{ scale: 1 }} animate={{ scale: quieto || !play ? 1 : 1.03 }} transition={{ duration: DURACION / 1000, ease: "linear" }}>
                  <Visual />
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
        <div className="relative mx-auto mt-8 min-h-[136px] w-full max-w-[640px]">
          <AnimatePresence mode="wait">
            <motion.div key={e.id} initial={{ opacity: 1 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.3 } }}>
              <motion.div className="flex items-center gap-2 font-mono text-[12px] font-medium text-pres-acento" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: EASE }}>
                <span className="h-px w-6 bg-current" />0{i + 1} <span className="text-pres/30">/ 0{ESCENAS.length}</span>
              </motion.div>
              <TituloAnimado texto={e.titulo} />
              <motion.p className="mt-3 max-w-[560px] text-[15px] leading-relaxed text-pres/60" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.35, ease: EASE }}>
                {e.texto}
              </motion.p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* capítulos (como la barra de un video) */}
      <div className="relative flex items-center gap-4 px-10 pb-9 pt-6">
        <button
          onClick={() => setPlay((p) => !p)}
          className="flex size-9 shrink-0 items-center justify-center rounded-full border border-pres/15 bg-pres-card/70 text-pres/80 shadow-[var(--p-sombra)] backdrop-blur-sm transition-colors hover:bg-pres-card hover:text-pres"
          aria-label={play ? "Pausar la presentación" : "Reproducir la presentación"}
        >
          {play ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="size-3.5 translate-x-[1px]" fill="currentColor" />}
        </button>
        <div className="grid flex-1 grid-cols-4 gap-3">
          {ESCENAS.map((x, k) => (
            <button key={x.id} onClick={() => ir(k)} className="group text-left" aria-label={`Ir a: ${x.titulo}`} aria-current={k === i}>
              <div className="h-[3px] overflow-hidden rounded-full bg-pres/12">
                <div
                  ref={(el) => {
                    barras.current[k] = el;
                  }}
                  className="h-full w-full origin-left rounded-full will-change-transform"
                  style={{ background: NARANJA, transform: "scaleX(0)" }}
                />
              </div>
              <div className={cn("mt-2 text-[11.5px] font-medium transition-colors", k === i ? "text-pres" : "text-pres/40 group-hover:text-pres/65")}>{x.capitulo}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
