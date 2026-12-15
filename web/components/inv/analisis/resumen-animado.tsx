"use client";
// «Resumen del período»: una pieza animada (línea de tiempo de GSAP) que cuenta, escena
// por escena, qué pasó con el stock. Con movimiento reducido se muestra todo quieto.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/cn";

export interface Escena {
  id: string;
  rotulo: string;
  valor?: number;
  formato?: (v: number) => string;
  texto?: string;
  pie: string;
  tono?: "neutro" | "sube" | "baja";
}

const DUR_ENTRA = 0.7;
const DUR_QUEDA = 2.6;
const DUR_SALE = 0.45;

export function ResumenAnimado({ escenas, alto = 300 }: { escenas: Escena[]; alto?: number }) {
  const caja = useRef<HTMLDivElement>(null);
  const tl = useRef<gsap.core.Timeline | null>(null);
  const [reducido, setReducido] = useState(false);
  const [pausado, setPausado] = useState(false);
  const [terminado, setTerminado] = useState(false);
  const visto = useRef(false);
  const pausaAuto = useRef(false);

  useEffect(() => {
    setReducido(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useLayoutEffect(() => {
    const el = caja.current;
    if (!el || reducido || !escenas.length) return;
    setTerminado(false);
    setPausado(false);
    const ctx = gsap.context(() => {
      const t = gsap.timeline({ paused: true, onComplete: () => setTerminado(true) });
      escenas.forEach((e, i) => {
        const sel = `[data-escena="${i}"]`;
        const num = el.querySelector<HTMLElement>(`${sel} [data-numero]`);
        const inicio = i * (DUR_ENTRA + DUR_QUEDA + DUR_SALE);
        gsap.set(sel, { autoAlpha: 0 });
        t.fromTo(sel, { autoAlpha: 0, y: 18, filter: "blur(8px)" }, { autoAlpha: 1, y: 0, filter: "blur(0px)", duration: DUR_ENTRA, ease: "expo.out" }, inicio);
        t.fromTo(`${sel} [data-linea]`, { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: "expo.out" }, inicio + 0.1);
        t.fromTo(`${sel} [data-pie]`, { autoAlpha: 0, y: 6 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: "power2.out" }, inicio + 0.35);
        if (num && e.valor != null) {
          const o = { v: 0 };
          const f = e.formato ?? ((v: number) => String(Math.round(v)));
          t.to(o, { v: e.valor, duration: 1.2, ease: "expo.out", onUpdate: () => (num.textContent = f(o.v)) }, inicio + 0.05);
        }
        t.fromTo(`[data-segmento="${i}"]`, { scaleX: 0 }, { scaleX: 1, duration: DUR_ENTRA + DUR_QUEDA + (i < escenas.length - 1 ? DUR_SALE : 0), ease: "none" }, inicio);
        if (i < escenas.length - 1) t.to(sel, { autoAlpha: 0, y: -14, filter: "blur(6px)", duration: DUR_SALE, ease: "power2.in" }, inicio + DUR_ENTRA + DUR_QUEDA);
      });
      tl.current = t;
    }, el);
    // Arranca cuando se ve por primera vez; se pausa fuera de pantalla
    const io = new IntersectionObserver(([en]) => {
      const t = tl.current;
      if (!t) return;
      if (en.isIntersecting) {
        if (!visto.current) {
          visto.current = true;
          t.play(0);
        } else if (pausaAuto.current) {
          pausaAuto.current = false;
          t.resume();
        }
      } else if (t.isActive()) {
        pausaAuto.current = true;
        t.pause();
      }
    }, { threshold: 0.35 });
    io.observe(el);
    if (visto.current) tl.current?.play(0);
    return () => {
      io.disconnect();
      ctx.revert();
      tl.current = null;
    };
  }, [escenas, reducido]);

  if (reducido)
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" style={{ minHeight: alto }}>
        {escenas.map((e) => (
          <div key={e.id} className="rounded-xl border border-border bg-surface-2 p-4">
            <div className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-ink-3">{e.rotulo}</div>
            <div className="tnum mt-1.5 text-[24px] font-semibold tracking-[-0.03em] text-ink">{e.valor != null ? (e.formato ?? String)(e.valor) : e.texto}</div>
            <div className="mt-1 text-[12.5px] text-ink-2">{e.pie}</div>
          </div>
        ))}
      </div>
    );

  const irA = (i: number) => {
    const t = tl.current;
    if (!t) return;
    t.seek(i * (DUR_ENTRA + DUR_QUEDA + DUR_SALE) + 0.01);
    if (pausado) t.pause();
    else t.play();
    setTerminado(false);
  };

  return (
    <div ref={caja} className="relative overflow-hidden rounded-xl" style={{ height: alto }}>
      {/* fondo: un halo suave del color de acento, sin competir con el dato */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 85% 10%, var(--accent-wash) 0%, transparent 55%), radial-gradient(90% 80% at 0% 100%, color-mix(in srgb, var(--s1) 9%, transparent) 0%, transparent 60%)",
        }}
      />
      <div className="relative h-full" aria-hidden>
        {escenas.map((e, i) => (
          <div key={e.id} data-escena={i} className="invisible absolute inset-0 flex flex-col justify-center px-6 pb-12">
            <div className="text-[11.5px] font-medium uppercase tracking-[0.08em] text-ink-3">{e.rotulo}</div>
            <div
              data-numero={e.valor != null ? "" : undefined}
              className={cn(
                "tnum mt-3 font-semibold leading-[1.02] tracking-[-0.04em] text-ink",
                e.valor != null ? "text-[46px]" : "line-clamp-2 text-[28px] tracking-[-0.025em]",
              )}
            >
              {e.valor != null ? (e.formato ?? String)(e.valor) : e.texto}
            </div>
            <div
              data-linea
              className={cn("mt-4 h-[3px] w-16 origin-left rounded-full", e.tono === "baja" ? "bg-[var(--s2)]" : e.tono === "sube" ? "bg-[var(--s1)]" : "bg-accent")}
            />
            <p data-pie className="mt-3 max-w-[34ch] text-[13.5px] leading-snug text-ink-2">
              {e.pie}
            </p>
          </div>
        ))}
      </div>
      {/* controles y progreso, como una historia */}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 px-6 pb-4">
        <div className="flex flex-1 gap-1">
          {escenas.map((e, i) => (
            <button
              key={e.id}
              onClick={() => irA(i)}
              aria-label={`Ir a: ${e.rotulo}`}
              className="group relative h-4 flex-1"
            >
              <span className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-border">
                <span data-segmento={i} className="block h-full origin-left scale-x-0 rounded-full bg-ink-2 group-hover:bg-ink" />
              </span>
            </button>
          ))}
        </div>
        <button
          onClick={() => {
            const t = tl.current;
            if (!t) return;
            if (terminado) {
              t.play(0);
              setTerminado(false);
              setPausado(false);
            } else if (t.paused()) {
              t.play();
              setPausado(false);
            } else {
              t.pause();
              setPausado(true);
            }
          }}
          className="inline-flex size-7 items-center justify-center rounded-full border border-border bg-surface/80 text-ink-2 backdrop-blur transition-colors hover:text-ink"
          aria-label={terminado ? "Ver de nuevo" : pausado ? "Seguir" : "Pausar"}
        >
          {terminado ? <RotateCcw className="size-3.5" /> : pausado ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        </button>
      </div>
      {/* lectura accesible de todo el resumen */}
      <ul className="sr-only">
        {escenas.map((e) => (
          <li key={e.id}>
            {e.rotulo}: {e.valor != null ? (e.formato ?? String)(e.valor) : e.texto}. {e.pie}
          </li>
        ))}
      </ul>
    </div>
  );
}
