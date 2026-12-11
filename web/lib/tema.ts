"use client";
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export type Tema = "claro" | "oscuro";
const CLAVE = "sc-tema";

function leer(): Tema {
  if (typeof document === "undefined") return "oscuro";
  return document.documentElement.classList.contains("dark") ? "oscuro" : "claro";
}

const subs = new Set<() => void>();

type Origen = { clientX: number; clientY: number };
type ConTransicion = Document & {
  startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
};

/**
 * Cambia el tema sin trancar la pantalla. Antes se animaba el color de cada
 * elemento (miles en una orden grande) y el navegador no daba abasto. Ahora:
 * - con View Transitions: se saca una "foto" del tema viejo y el nuevo aparece
 *   en un círculo que crece desde donde se hizo clic (lo anima la placa de video);
 * - sin ese soporte o con movimiento reducido: el cambio es instantáneo.
 * En ambos casos se apagan las transiciones CSS mientras dura el cambio.
 */
export function cambiarTema(t?: Tema, origen?: Origen) {
  const nuevo = t ?? (leer() === "oscuro" ? "claro" : "oscuro");
  if (nuevo === leer()) return;
  const el = document.documentElement;
  const aplicar = () => {
    el.classList.toggle("dark", nuevo === "oscuro");
    localStorage.setItem(CLAVE, nuevo);
    flushSync(() => subs.forEach((f) => f()));
  };
  el.classList.add("tema-sin-transicion");
  const soltar = () => requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("tema-sin-transicion")));

  const doc = document as ConTransicion;
  const reducir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!doc.startViewTransition || reducir) {
    aplicar();
    soltar();
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const x = origen?.clientX ?? w / 2;
  const y = origen?.clientY ?? h / 2;
  const r = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
  const tr = doc.startViewTransition(aplicar);
  tr.ready
    .then(() => {
      el.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
  tr.finished.finally(soltar);
}

export function useTema(): Tema {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    leer,
    () => "oscuro",
  );
}

// Se inyecta en <head> para evitar el destello de tema incorrecto.
export const SCRIPT_TEMA = `(function(){try{var t=localStorage.getItem('${CLAVE}');var d=t?t==='oscuro':window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
