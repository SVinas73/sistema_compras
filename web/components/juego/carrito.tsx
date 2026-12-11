"use client";
// Minijuego para la espera del procesamiento: el carrito del símbolo corre por el
// depósito y salta cajas, engranajes y drones (estilo «dinosaurio sin conexión»):
// acelera sin parar y cada nivel suma obstáculos nuevos y achica los huecos.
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
const PICO = 82; // altura máxima del salto (px): igual a cualquier velocidad
const GRAVEDAD_BASE = 0.0027; // px/ms² a la velocidad inicial; crece con la velocidad
const VEL_INICIAL = 0.36; // px/ms
const VEL_MAX = 1.25;
const ACELERACION = 0.0000105; // px/ms por ms: como el dinosaurio, nunca deja de acelerar
const CLAVE_RECORD = "sc-juego-record";

type Tipo = "caja" | "pila" | "grupo" | "engranaje" | "dron-bajo" | "dron-alto";
interface Obstaculo {
  x: number;
  w: number;
  h: number;
  /** altura de la base sobre el suelo (0 = apoyado) */
  base: number;
  tipo: Tipo;
  /** cajas en fila (grupo) */
  n?: number;
}
type Estado = "listo" | "jugando" | "perdio";

/** Nivel según los puntos: cada nivel suma obstáculos nuevos y achica los huecos. */
const NIVELES = [0, 120, 280, 480, 750, 1100];
const nivelDe = (p: number) => NIVELES.filter((n) => p >= n).length;

function colores() {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  const oscuro = document.documentElement.classList.contains("dark");
  return {
    ink: v("--ink", "#17171a"),
    ink3: v("--ink-3", "#8b8b94"),
    borde: v("--border-strong", "#d6d6db"),
    grid: v("--grid", "#ececef"),
    superficie: v("--surface-2", "#fafafa"),
    naranja: "#f59b13",
    gris: oscuro ? "#5a626b" : "#3d434a",
    caja: oscuro ? "#a8834f" : "#d2a86b",
    cinta: oscuro ? "#7c5f37" : "#b98b4c",
  };
}

/** Física del salto a una velocidad: gravedad más fuerte cuanto más rápido (salto más corto y seco). */
function fisica(vel: number) {
  const g = GRAVEDAD_BASE * (vel / VEL_INICIAL);
  return { g, salto: Math.sqrt(2 * g * PICO) };
}

function nuevoObstaculo(nivel: number, ancho: number): Obstaculo {
  const opciones: [Tipo, number][] = [
    ["caja", 4],
    ["engranaje", 3],
    ["pila", nivel >= 2 ? 2.5 : 0],
    ["grupo", nivel >= 2 ? 2 : 0],
    ["dron-bajo", nivel >= 3 ? 2 : 0],
    ["dron-alto", nivel >= 3 ? 1.6 : 0],
  ];
  const total = opciones.reduce((a, [, p]) => a + p, 0);
  let r = Math.random() * total;
  const tipo = (opciones.find(([, p]) => (r -= p) < 0) ?? opciones[0])[0];
  const x = ancho + 10;
  switch (tipo) {
    case "engranaje":
      return { x, w: 26, h: 26, base: 0, tipo };
    case "pila":
      return { x, w: 22, h: nivel >= 4 ? 44 : 36, base: 0, tipo };
    case "grupo": {
      const n = nivel >= 4 && Math.random() < 0.5 ? 3 : 2;
      return { x, w: n * 19, h: 22, base: 0, tipo, n };
    }
    case "dron-bajo": // vuela bajo: hay que saltarlo
      return { x, w: 34, h: 16, base: 12, tipo };
    case "dron-alto": // vuela alto: hay que quedarse en el piso
      return { x, w: 34, h: 16, base: 44, tipo };
    default:
      return { x, w: 18 + Math.random() * 14, h: 18 + Math.random() * 8, base: 0, tipo: "caja" };
  }
}

export function JuegoCarrito({ fin, onCerrar, className }: { fin?: "ok" | "error"; onCerrar?: () => void; className?: string }) {
  const terminado = !!fin;
  const lienzo = useRef<HTMLCanvasElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const marcador = useRef<HTMLSpanElement>(null);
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
    nivel: 1,
    avisoNivel: 0, // ms restantes del cartel «Nivel N»
    apretado: false,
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
    const rapidez = (g.vel - VEL_INICIAL) / (VEL_MAX - VEL_INICIAL); // 0..1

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
      const abajo = SUELO - o.base;
      const top = abajo - o.h;
      if (o.tipo === "engranaje") {
        const r = o.w / 2;
        ctx.save();
        ctx.translate(o.x + r, SUELO - r);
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
      } else if (o.tipo === "dron-bajo" || o.tipo === "dron-alto") {
        // Dron de reparto: cuerpo, dos hélices que giran y luz naranja
        const cx = o.x + o.w / 2;
        ctx.fillStyle = c.gris;
        ctx.beginPath();
        ctx.roundRect(o.x + 6, top + 5, o.w - 12, o.h - 6, 4);
        ctx.fill();
        ctx.strokeStyle = c.gris;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(o.x + 2, top + 4);
        ctx.lineTo(o.x + o.w - 2, top + 4);
        ctx.stroke();
        const aspa = 6 + Math.abs(Math.sin(g.dist / 6)) * 5;
        for (const hx of [o.x + 3, o.x + o.w - 3]) {
          ctx.beginPath();
          ctx.moveTo(hx - aspa, top + 1);
          ctx.lineTo(hx + aspa, top + 1);
          ctx.stroke();
        }
        ctx.fillStyle = c.naranja;
        ctx.beginPath();
        ctx.arc(cx, top + o.h / 2 + 2, 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const filas = o.tipo === "pila" ? 2 : 1;
        const cols = o.tipo === "grupo" ? o.n ?? 2 : 1;
        const hh = o.h / filas;
        const ww = o.w / cols;
        for (let k = 0; k < filas; k++)
          for (let j = 0; j < cols; j++) {
            const y = top + k * hh;
            const x = o.x + j * ww;
            ctx.fillStyle = c.caja;
            ctx.beginPath();
            ctx.roundRect(x + 0.5, y + 1, ww - 1, hh - 2, 2.5);
            ctx.fill();
            ctx.fillStyle = c.cinta;
            ctx.fillRect(x + ww / 2 - 2, y + 1, 4, hh - 2);
          }
      }
    }

    // Carrito
    const base = SUELO - g.y;
    const x = CARRO_X;
    const enAire = g.y > 0.5;
    // líneas de velocidad: más largas cuanto más rápido
    if (g.estado === "jugando") {
      ctx.strokeStyle = c.naranja;
      ctx.globalAlpha = 0.4 + rapidez * 0.45;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (const [dy, largo] of [
        [-22, 14],
        [-15, 20],
        [-8, 10],
      ]) {
        const l = largo * (1 + rapidez * 1.6);
        ctx.beginPath();
        ctx.moveTo(x - 10 - l, base + dy);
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

    // Puntaje (titila al pasar cada 100, como el dinosaurio) y nivel
    if (g.estado !== "listo") {
      const p = Math.floor(g.dist / 10);
      const titila = g.estado === "jugando" && p >= 100 && p % 100 < 12 && Math.floor(g.dist / 40) % 2 === 0;
      ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "right";
      ctx.fillStyle = c.ink3;
      if (!titila) ctx.fillText(String(p).padStart(5, "0"), W - 14, 22);
      ctx.fillText(`NIVEL ${g.nivel}`, W - 14, 38);
      if (g.avisoNivel > 0) {
        ctx.globalAlpha = Math.min(1, g.avisoNivel / 400);
        ctx.textAlign = "center";
        ctx.font = "700 15px ui-sans-serif, system-ui, sans-serif";
        ctx.fillStyle = c.naranja;
        ctx.fillText(`¡Nivel ${g.nivel}! ${g.nivel === 3 ? "Cuidado con los drones" : "Más rápido"}`, W / 2, 30);
        ctx.globalAlpha = 1;
      }
      ctx.textAlign = "start";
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
      g.vel = Math.min(VEL_MAX, g.vel + dt * ACELERACION);
      const { g: grav } = fisica(g.vel);
      const avance = g.vel * dt;
      g.dist += avance;
      const p = Math.floor(g.dist / 10);
      const nivel = nivelDe(p);
      if (nivel !== g.nivel) {
        g.nivel = nivel;
        g.avisoNivel = 1600;
      }
      g.avisoNivel = Math.max(0, g.avisoNivel - dt);
      // física del salto (soltar antes = salto corto)
      if (g.y > 0 || g.vy > 0) {
        g.y += g.vy * dt;
        g.vy -= grav * dt * (g.vy > 0 && !g.apretado ? 2.2 : 1);
        if (g.y <= 0) {
          g.y = 0;
          g.vy = 0;
        }
      }
      // obstáculos (los drones vuelan un poco más rápido que el piso)
      for (const o of g.obst) o.x -= o.tipo.startsWith("dron") ? avance * 1.12 : avance;
      g.obst = g.obst.filter((o) => o.x + o.w > -10);
      g.proximo -= avance;
      if (g.proximo <= 0) {
        g.obst.push(nuevoObstaculo(nivel, g.ancho));
        // Hueco mínimo: lo que recorre el carrito en el aire, con margen que se
        // achica de nivel en nivel; en los niveles altos a veces llegan en combo.
        const { g: gg, salto } = fisica(g.vel);
        const aire = g.vel * ((2 * salto) / gg);
        const margen = [1.55, 1.4, 1.28, 1.18, 1.1, 1.04][Math.min(nivel, 6) - 1];
        const extra = [420, 340, 280, 220, 170, 130][Math.min(nivel, 6) - 1];
        const combo = nivel >= 4 && Math.random() < 0.22;
        g.proximo = aire * margen + 40 + (combo ? 0 : Math.random() * extra);
      }
      // choque (cajas un poco más chicas que el dibujo: se siente justo)
      const cx1 = CARRO_X + 6;
      const cx2 = CARRO_X + CARRO_W - 6;
      const abajo = SUELO - g.y;
      const arriba = abajo - CARRO_H - 2;
      for (const o of g.obst) {
        const m = o.tipo === "engranaje" ? 5 : 3;
        const oAbajo = SUELO - o.base;
        const oArriba = oAbajo - o.h;
        if (cx2 > o.x + m && cx1 < o.x + o.w - m && abajo > oArriba + m && arriba < oAbajo - m) {
          terminar();
          return;
        }
      }
      if (marcador.current) marcador.current.textContent = String(p).padStart(5, "0");
      dibujar();
      g.raf = requestAnimationFrame(cuadro);
    },
    [dibujar, terminar],
  );

  const empezar = useCallback(() => {
    const g = juego.current;
    g.c = colores();
    Object.assign(g, { y: 0, vy: 0, vel: VEL_INICIAL, dist: 0, obst: [], proximo: 380, estado: "jugando", ultimo: 0, nivel: 1, avisoNivel: 0 });
    setEstado("jugando");
    setPuntos(0);
    cancelAnimationFrame(g.raf);
    g.raf = requestAnimationFrame(cuadro);
  }, [cuadro]);

  const accion = useCallback(() => {
    const g = juego.current;
    if (terminado) return;
    g.apretado = true;
    if (g.estado !== "jugando") return empezar();
    if (g.y <= 0.5) g.vy = fisica(g.vel).salto;
  }, [empezar, terminado]);

  const soltar = useCallback(() => {
    juego.current.apretado = false;
  }, []);

  /** Flecha abajo en el aire: baja de golpe. */
  const bajar = useCallback(() => {
    const g = juego.current;
    if (g.estado === "jugando" && g.y > 0.5) g.vy = Math.min(g.vy, -fisica(g.vel).salto * 0.9);
  }, []);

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

  // Teclado (espacio / ↑ salta, mantener = más alto, ↓ baja de golpe) sin tapar los campos de texto
  useEffect(() => {
    const valido = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, button, [contenteditable=true]") || t.isContentEditable)) return false;
      const r = caja.current?.getBoundingClientRect();
      return !!r && r.bottom >= 0 && r.top <= window.innerHeight;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "ArrowDown" && juego.current.estado === "jugando" && valido(e)) {
        e.preventDefault();
        return bajar();
      }
      if (e.code !== "Space" && e.code !== "ArrowUp") return;
      if (!valido(e)) return;
      e.preventDefault();
      if (!e.repeat) accion();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp") soltar();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
    };
  }, [accion, soltar, bajar]);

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
          <span className="hidden text-ink-3 sm:inline">saltá con espacio o tocando · mantené para saltar más alto · ↓ baja</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="tnum font-mono text-[12px] text-ink-3">
            Récord {String(record).padStart(5, "0")} ·{" "}
            <span ref={marcador} className="text-ink">
              {String(puntos).padStart(5, "0")}
            </span>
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
        onPointerUp={soltar}
        onPointerLeave={soltar}
        onPointerCancel={soltar}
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
                <span className="text-[13.5px] font-semibold">
                  ¡Chocaste en el nivel {nivelDe(puntos)}! {puntos >= record && puntos > 0 ? "Nuevo récord 🎉" : ""}
                </span>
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
