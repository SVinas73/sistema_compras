"use client";
import { useEffect, useRef } from "react";
import gsap from "gsap";

// Cifra que "cuenta" hasta su valor la primera vez y transiciona en cambios.
export function Numero({ valor, formato, className }: { valor: number; formato: (v: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const actual = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reducido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const desde = actual.current ?? 0;
    if (reducido || desde === valor) {
      el.textContent = formato(valor);
      actual.current = valor;
      return;
    }
    const o = { v: desde };
    const tw = gsap.to(o, {
      v: valor,
      duration: actual.current == null ? 1.1 : 0.6,
      ease: "expo.out",
      onUpdate: () => {
        el.textContent = formato(o.v);
      },
      onComplete: () => {
        actual.current = valor;
      },
    });
    return () => {
      tw.kill();
      actual.current = o.v;
    };
  }, [valor, formato]);
  return (
    <span ref={ref} className={className}>
      {formato(valor)}
    </span>
  );
}
