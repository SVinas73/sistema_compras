"use client";
import { motion } from "motion/react";
import { useId } from "react";
import { cn } from "@/lib/cn";

export function Segmentado<T extends string>({
  opciones,
  valor,
  onChange,
  className,
  tamano = "md",
}: {
  opciones: { valor: T; label: React.ReactNode; contador?: number }[];
  valor: T;
  onChange: (v: T) => void;
  className?: string;
  tamano?: "sm" | "md";
}) {
  const id = useId();
  return (
    <div
      role="tablist"
      className={cn("inline-flex items-center rounded-[9px] border border-border bg-surface-3 p-0.5", className)}
    >
      {opciones.map((o) => {
        const activo = o.valor === valor;
        return (
          <button
            key={o.valor}
            role="tab"
            aria-selected={activo}
            onClick={() => onChange(o.valor)}
            className={cn(
              "relative z-0 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] font-medium transition-colors",
              tamano === "sm" ? "h-6 px-2 text-[12px]" : "h-7 px-2.5 text-[12.5px]",
              activo ? "text-ink" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {activo && (
              <motion.span
                layoutId={`seg-${id}`}
                className="absolute inset-0 -z-10 rounded-[7px] border border-border bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06)]"
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
              />
            )}
            {o.label}
            {o.contador != null && (
              <span className={cn("tnum text-[11px]", activo ? "text-ink-2" : "text-ink-3")}>{o.contador}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
