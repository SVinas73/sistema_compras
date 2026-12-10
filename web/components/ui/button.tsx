"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

type Variante = "primario" | "secundario" | "fantasma" | "peligro" | "sutil";
type Tamano = "sm" | "md" | "lg" | "icono" | "icono-sm";

const VAR: Record<Variante, string> = {
  primario:
    "bg-accent text-accent-ink hover:bg-accent-hover shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_1px_2px_rgb(0_0_0/0.12)]",
  secundario:
    "bg-surface text-ink border border-border hover:bg-surface-2 hover:border-border-strong shadow-[0_1px_2px_rgb(0_0_0/0.04)]",
  fantasma: "text-ink-2 hover:text-ink hover:bg-surface-3",
  sutil: "bg-surface-3 text-ink hover:bg-border",
  peligro: "bg-critical text-white hover:brightness-110",
};
const TAM: Record<Tamano, string> = {
  sm: "h-7 px-2.5 text-[12.5px] gap-1.5 rounded-[7px]",
  md: "h-8 px-3 text-[13px] gap-2 rounded-lg",
  lg: "h-10 px-4 text-sm gap-2 rounded-[10px]",
  icono: "h-8 w-8 rounded-lg",
  "icono-sm": "h-7 w-7 rounded-[7px]",
};

export interface BotonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: Variante;
  tamano?: Tamano;
  cargando?: boolean;
  icono?: ReactNode;
  atajo?: string;
}

export const Boton = forwardRef<HTMLButtonElement, BotonProps>(function Boton(
  { variante = "secundario", tamano = "md", cargando, icono, atajo, className, children, disabled, ...p },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || cargando}
      className={cn(
        "relative inline-flex select-none items-center justify-center whitespace-nowrap font-medium",
        "transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-out",
        "active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
        VAR[variante],
        TAM[tamano],
        className,
      )}
      {...p}
    >
      {cargando ? <Loader2 className="size-3.5 animate-spin" /> : icono}
      {children}
      {atajo && (
        <kbd
          className={cn(
            "ml-1 rounded px-1 font-sans text-[10.5px] leading-4",
            variante === "primario" ? "bg-white/18 text-white/90" : "bg-surface-3 text-ink-3",
          )}
        >
          {atajo}
        </kbd>
      )}
    </button>
  );
});
