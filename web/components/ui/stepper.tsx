"use client";
import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";

/** Campo numérico con pasos del tamaño de la caja. Enter/blur confirma, Esc cancela. */
export function Stepper({
  valor,
  paso = 1,
  onCambiar,
  deshabilitado,
  className,
  grande,
  etiqueta = "Cantidad a comprar",
}: {
  etiqueta?: string;
  valor: number;
  paso?: number;
  onCambiar: (v: number) => void;
  deshabilitado?: boolean;
  className?: string;
  grande?: boolean;
}) {
  const [txt, setTxt] = useState(String(valor));
  useEffect(() => setTxt(String(valor)), [valor]);
  const confirmar = (v: number) => {
    const n = Math.max(0, Math.round(v));
    setTxt(String(n));
    if (n !== valor) onCambiar(n);
  };
  const p = Math.max(1, paso);
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-lg border border-border bg-surface transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)]",
        grande ? "h-9" : "h-7",
        deshabilitado && "opacity-60",
        className,
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        disabled={deshabilitado || valor <= 0}
        onClick={() => confirmar(Math.max(0, Math.ceil(valor / p) * p - p))}
        className={cn("flex h-full items-center justify-center text-ink-3 hover:text-ink disabled:opacity-40", grande ? "w-8" : "w-6")}
        aria-label={`Restar ${p}`}
      >
        <Minus className="size-3.5" />
      </button>
      <input
        value={txt}
        disabled={deshabilitado}
        inputMode="numeric"
        onChange={(e) => setTxt(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={() => confirmar(Number(txt || 0))}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setTxt(String(valor));
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            confirmar(Math.floor(valor / p) * p + p);
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            confirmar(Math.max(0, Math.ceil(valor / p) * p - p));
          }
        }}
        className={cn("tnum w-11 bg-transparent text-center font-semibold text-ink outline-none focus-visible:outline-none", grande ? "text-[15px]" : "text-[13px]")}
        aria-label={etiqueta}
      />
      <button
        type="button"
        disabled={deshabilitado}
        onClick={() => confirmar(Math.floor(valor / p) * p + p)}
        className={cn("flex h-full items-center justify-center text-ink-3 hover:text-ink disabled:opacity-40", grande ? "w-8" : "w-6")}
        aria-label={`Sumar ${p}`}
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}
