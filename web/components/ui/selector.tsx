import { forwardRef, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";

/** <select> nativo con el estilo de los campos del sistema (accesible y sin dependencias). */
export const Selector = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { compacto?: boolean }>(function Selector(
  { className, children, compacto, ...p },
  ref,
) {
  return (
    <div className={cn("relative", className)}>
      <select
        ref={ref}
        className={cn(
          "w-full appearance-none rounded-lg border border-border bg-surface pl-2.5 pr-8 text-[13px] text-ink outline-none transition-[border-color,box-shadow]",
          "hover:border-border-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-wash)] disabled:opacity-60",
          compacto ? "h-7" : "h-8",
        )}
        {...p}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
    </div>
  );
});

export const AreaTexto = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function AreaTexto({ className, ...p }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "block w-full resize-y rounded-lg border border-border bg-surface px-2.5 py-2 text-[13px] text-ink outline-none transition-[border-color,box-shadow] placeholder:text-ink-3",
        "hover:border-border-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-wash)]",
        className,
      )}
      rows={3}
      {...p}
    />
  );
});

/** Interruptor accesible (role=switch). */
export function Interruptor({ activo, onChange, etiqueta, disabled }: { activo: boolean; onChange: (v: boolean) => void; etiqueta: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      disabled={disabled}
      onClick={() => onChange(!activo)}
      className={cn(
        "relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
        activo ? "bg-accent" : "bg-border-strong",
      )}
    >
      <span className={cn("absolute size-3.5 rounded-full bg-white shadow-sm transition-transform", activo ? "translate-x-[16px]" : "translate-x-[2px]")} />
    </button>
  );
}
