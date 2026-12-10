"use client";
// Minijuego para la espera del procesamiento: el carrito del símbolo corre por el
// depósito y salta cajas y engranajes (estilo «dinosaurio sin conexión»).
// Un solo <canvas>, sin dependencias. Sólo anima mientras se juega y la pestaña
// está visible; quieto no consume nada.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Gamepad2, RotateCcw, X } from "lucide-react";
import { cn } from "@/lib/cn";

const ALTO = 168;
const SUELO = 138;
const CARRO_X = 64;
const CARRO_W = 46;
const CARRO_H = 30;
const GRAVEDAD = 0.0027; // px/ms²
const SALTO = 0.66; // px/ms
const VEL_INICIAL = 0.34; // px/ms
const VEL_MAX = 0.78;
const CLAVE_RECORD = "sc-juego-record";

type Tipo = "caja" | "pila" | "engranaje";
interface Obstaculo {
  x: number;
  w: number;
  h: number;
  tipo: Tipo;
}
type Estado = "listo" | "jugando" | "perdio";

function colores() {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return {
    ink: v("--ink", "#17171a"),
    ink3: v("--ink-3", "#8b8b94"),
    borde: v("--border-strong", "#d6d6db"),
    grid: v("--grid", "#ececef"),
    superficie: v("--surface-2", "#fafafa"),
    naranja: "#f59b13",
    gris: document.documentElement.classList.contains("dark") ? "#5a626b" : "#3d434a",
    caja: document.documentElement.classList.contains("dark") ? "#a8834f" : "#d2a86b",
    cinta: document.documentElement.classList.contains("dark") ? "#7c5f37" : "#b98b4c",
  };
}

export function JuegoCarrito({ fin, onCerrar, className }: { fin?: "ok" | "error"; onCerrar?: () => void; className?: string }) {
  const terminado = !!fin;
  const lienzo = useRef<HTMLCanvasElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const [estado, setEstado] = useState<Estado>("listo");
  const [puntos, setPuntos] = useState(0);
  const [record, setRecord] = useState(0);
  const juego = useRef({
    ancho: 640,
    y: 0, // altura del carrito sobre el suelo
    vy: 0,
    vel: VEL_INICIAL,
    dist: 0,
    obst: [] as Obstaculo[],
    proximo: 420,
    estado: "listo" as Estado,
    raf: 0,
    ultimo: 0,
    c: null as ReturnType<typeof colores> | null,
  });

  useEffect(() => {
    setRecord(Number(localStorage.getItem(CLAVE_RECORD) || 0));
  }, []);

  const dibujar = useCallback(() => {
    const cv = lienzo.current;
    const g = juego.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const c = (g.c ??= colores());
    const W = g.ancho;
    ctx.clearRect(0, 0, W, ALTO);

    // Estanterías del fondo (paralaje lento)
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 2;
    const off = (g.dist * 0.25) % 180;
    for (let x = -off; x < W + 180; x += 180) {
      ctx.strokeRect(x + 10, 34, 120, 92);
      ctx.beginPath();
      ctx.moveTo(x + 10, 65);
      ctx.lineTo(x + 130, 65);
      ctx.moveTo(x + 10, 96);
      ctx.lineTo(x + 130, 96);
      ctx.stroke();
    }

    // Suelo con marcas que corren
    ctx.strokeStyle = c.borde;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, SUELO + 0.5);
    ctx.lineTo(W, SUELO + 0.5);
    ctx.stroke();
    ctx.fillStyle = c.borde;
    const marca = g.dist % 36;
    for (let x = -marca; x < W; x += 36) ctx.fillRect(x, SUELO + 9, 12, 1.5);

    // Obstáculos
    for (const o of g.obst) {
      const top = SUELO - o.h;
      if (o.tipo === "engranaje") {
        const r = o.w / 2;
        const cx = o.x + r;
        const cy = SUELO - r;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-g.dist / 30);
        ctx.fillStyle = c.gris;
        for (let k = 0; k < 8; k++) {
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-3.2, -r - 1, 6.4, 6);
        }
        ctx.beginPath();
        ctx.arc(0, 0, r - 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.naranja;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        const filas = o.tipo === "pila" ? 2 : 1;
        const hh = o.h / filas;
        for (let k = 0; k < filas; k++) {
          const y = top + k * hh;
          ctx.fillStyle = c.caja;
          ctx.beginPath();
          ctx.roundRect(o.x, y + 1, o.w, hh - 2, 2.5);
          ctx.fill();
          ctx.fillStyle = c.cinta;
          ctx.fillRect(o.x + o.w / 2 - 2, y + 1, 4, hh - 2);
        }
      }
    }

    // Carrito
    const base = SUELO - g.y;
    const x = CARRO_X;
    const enAire = g.y > 0.5;
    // líneas de velocidad
    if (g.estado === "jugando") {
      ctx.strokeStyle = c.naranja;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (const [dy, largo] of [
        [-22, 14],
        [-15, 20],
        [-8, 10],
      ]) {
        ctx.beginPath();
        ctx.moveTo(x - 10 - largo, base + dy);
        ctx.lineTo(x - 8, base + dy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // manija
    ctx.strokeStyle = c.gris;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x - 6, base - CARRO_H - 4);
    ctx.lineTo(x + 2, base - CARRO_H + 2);
    ctx.stroke();
    // canasto
    ctx.fillStyle = c.naranja;
    ctx.beginPath();
    ctx.moveTo(x, base - CARRO_H + 2);
    ctx.lineTo(x + CARRO_W, base - CARRO_H + 2);
    ctx.lineTo(x + CARRO_W - 6, base - 11);
    ctx.lineTo(x + 6, base - 11);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = c.gris;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.35;
    for (let k = 1; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(x + 4 + k * 10, base - CARRO_H + 4);
      ctx.lineTo(x + 6 + k * 9, base - 12);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // ruedas
    const giro = enAire ? 0 : g.dist / 7;
    for (const rx of [x + 12, x + CARRO_W - 10]) {
      ctx.fillStyle = c.gris;
      ctx.beginPath();
      ctx.arc(rx, base - 5, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = c.superficie;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(rx + Math.cos(giro) * 3.2, base - 5 + Math.sin(giro) * 3.2);
      ctx.lineTo(rx - Math.cos(giro) * 3.2, base - 5 - Math.sin(giro) * 3.2);
      ctx.stroke();
    }
  }, []);

  const terminar = useCallback(() => {
    const g = juego.current;
    g.estado = "perdio";
    setEstado("perdio");
    const p = Math.floor(g.dist / 10);
    setPuntos(p);
    setRecord((r) => {
      const nuevo = Math.max(r, p);
      localStorage.setItem(CLAVE_RECORD, String(nuevo));
      return nuevo;
    });
    cancelAnimationFrame(g.raf);
    dibujar();
  }, [dibujar]);

  const cuadro = useCallback(
    (t: number) => {
      const g = juego.current;
      if (g.estado !== "jugando") return;
      const dt = Math.min(34, t - (g.ultimo || t));
      g.ultimo = t;
      g.vel = Math.min(VEL_MAX, g.vel + dt * 0.0000075);
      const avance = g.vel * dt;
      g.dist += avance;
      // física del salto
      if (g.y > 0 || g.vy > 0) {
        g.y += g.vy * dt;
        g.vy -= GRAVEDAD * dt;
        if (g.y <= 0) {
          g.y = 0;
          g.vy = 0;
        }
      }
      // obstáculos
      for (const o of g.obst) o.x -= avance;
      g.obst = g.obst.filter((o) => o.x + o.w > -10);
      g.proximo -= avance;
      if (g.proximo <= 0) {
        const r = Math.random();
        const tipo: Tipo = r < 0.45 ? "caja" : r < 0.75 ? "engranaje" : "pila";
        const w = tipo === "engranaje" ? 26 : tipo === "pila" ? 22 : 18 + Math.random() * 14;
        const h = tipo === "engranaje" ? 26 : tipo === "pila" ? 36 : 18 + Math.random() * 8;
        g.obst.push({ x: g.ancho + 10, w, h, tipo });
        const minimo = 260 + g.vel * 380;
        g.proximo = minimo + Math.random() * 360;
      }
      // choque (cajas un poco más chicas que el dibujo: se siente justo)
      const cx1 = CARRO_X + 6;
      const cx2 = CARRO_X + CARRO_W - 6;
      const cyAbajo = SUELO - g.y;
      for (const o of g.obst) {
        const m = o.tipo === "engranaje" ? 5 : 3;
        if (cx2 > o.x + m && cx1 < o.x + o.w - m && cyAbajo > SUELO - o.h + m) {
          terminar();
          return;
        }
      }
      const p = Math.floor(g.dist / 10);
      if (p % 5 === 0) setPuntos(p);
      dibujar();
      g.raf = requestAnimationFrame(cuadro);
    },
    [dibujar, terminar],
  );

  const empezar = useCallback(() => {
    const g = juego.current;
    g.c = colores();
    Object.assign(g, { y: 0, vy: 0, vel: VEL_INICIAL, dist: 0, obst: [], proximo: 380, estado: "jugando", ultimo: 0 });
    setEstado("jugando");
    setPuntos(0);
    cancelAnimationFrame(g.raf);
    g.raf = requestAnimationFrame(cuadro);
  }, [cuadro]);

  const accion = useCallback(() => {
    const g = juego.current;
    if (terminado) return;
    if (g.estado !== "jugando") return empezar();
    if (g.y <= 0.5) g.vy = SALTO;
  }, [empezar, terminado]);

  // Tamaño del lienzo (nítido en pantallas de alta densidad)
  useEffect(() => {
    const el = caja.current;
    const cv = lienzo.current;
    if (!el || !cv) return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.clientWidth);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      juego.current.ancho = w;
      cv.width = w * dpr;
      cv.height = ALTO * dpr;
      cv.style.width = `${w}px`;
      cv.style.height = `${ALTO}px`;
      cv.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
      juego.current.c = colores();
      dibujar();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [dibujar]);

  // Teclado (espacio / flecha arriba) sin tapar los campos de texto
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.code !== "ArrowUp") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, button, [contenteditable=true]") || t.isContentEditable)) return;
      const r = caja.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return;
      e.preventDefault();
      accion();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accion]);

  // Pausa al cambiar de pestaña; limpia al desmontar
  useEffect(() => {
    const g = juego.current;
    const onVis = () => {
      if (document.hidden && g.estado === "jugando") {
        g.estado = "listo";
        setEstado("listo");
        cancelAnimationFrame(g.raf);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      cancelAnimationFrame(g.raf);
    };
  }, []);

  // Al terminar la corrida, el juego se detiene solo
  useEffect(() => {
    if (terminado && juego.current.estado === "jugando") terminar();
  }, [terminado, terminar]);

  return (
    <div className={cn("card overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2 text-[12.5px]">
          <Gamepad2 className="size-4 text-accent-strong" />
          <span className="font-medium">Mientras se procesa…</span>
          <span className="hidden text-ink-3 sm:inline">saltá con espacio, ↑ o tocando el juego</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="tnum font-mono text-[12px] text-ink-3">
            Récord {String(record).padStart(5, "0")} · <span className="text-ink">{String(puntos).padStart(5, "0")}</span>
          </span>
          {onCerrar && (
            <button onClick={onCerrar} className="rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cerrar el juego">
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      <div
        ref={caja}
        className="relative cursor-pointer select-none bg-surface"
        onPointerDown={(e) => {
          e.preventDefault();
          accion();
        }}
        role="application"
        aria-label="Minijuego: el carrito salta cajas y engranajes"
      >
        <canvas ref={lienzo} className="block" />
        {(estado !== "jugando" || terminado) && (
          <div className={cn("absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface/55 backdrop-blur-[1px]", !terminado && "pointer-events-none")}>
            {fin === "ok" ? (
              <>
                <span className="text-[13.5px] font-semibold">¡La orden está lista!</span>
                <Link href="/orden" onPointerDown={(e) => e.stopPropagation()} className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-[12.5px] font-medium text-accent-ink hover:bg-accent-hover">
                  Ver la orden <ArrowRight className="size-3.5" />
                </Link>
              </>
            ) : fin === "error" ? (
              <span className="text-[13.5px] font-semibold">El procesamiento terminó con un error. Mirá el detalle al costado.</span>
            ) : estado === "perdio" ? (
              <>
                <span className="text-[13.5px] font-semibold">¡Chocaste! {puntos >= record && puntos > 0 ? "Nuevo récord 🎉" : ""}</span>
                <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
                  <RotateCcw className="size-3" /> Tocá o apretá espacio para reintentar
                </span>
              </>
            ) : (
              <>
                <span className="text-[13.5px] font-semibold">Llevá el carrito hasta el depósito</span>
                <span className="text-[12px] text-ink-3">Tocá o apretá espacio para empezar</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
