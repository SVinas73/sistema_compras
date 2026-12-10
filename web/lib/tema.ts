"use client";
import { useSyncExternalStore } from "react";

export type Tema = "claro" | "oscuro";
const CLAVE = "sc-tema";

function leer(): Tema {
  if (typeof document === "undefined") return "oscuro";
  return document.documentElement.classList.contains("dark") ? "oscuro" : "claro";
}

const subs = new Set<() => void>();
export function cambiarTema(t?: Tema) {
  const nuevo = t ?? (leer() === "oscuro" ? "claro" : "oscuro");
  const el = document.documentElement;
  el.classList.add("tema-cambiando");
  el.classList.toggle("dark", nuevo === "oscuro");
  localStorage.setItem(CLAVE, nuevo);
  subs.forEach((f) => f());
  window.setTimeout(() => el.classList.remove("tema-cambiando"), 320);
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
