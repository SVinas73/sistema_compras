import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Vacio({ icono, titulo, texto, accion, className }: { icono?: ReactNode; titulo: string; texto?: ReactNode; accion?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icono && (
        <div className="mb-4 flex size-11 items-center justify-center rounded-xl border border-border bg-surface-2 text-ink-2 [&>svg]:size-5">
          {icono}
        </div>
      )}
      <h3 className="text-[14px] font-semibold">{titulo}</h3>
      {texto && <p className="mt-1 max-w-sm text-[13px] text-ink-2">{texto}</p>}
      {accion && <div className="mt-5">{accion}</div>}
    </div>
  );
}

export function Cargando({ className, alto = 240 }: { className?: string; alto?: number }) {
  return (
    <div className={cn("relative overflow-hidden rounded-lg bg-surface-3/60", className)} style={{ height: alto }}>
      <div className="absolute inset-0 -translate-x-full animate-[barrido_1.4s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/5 to-transparent dark:via-white/[0.04]" />
    </div>
  );
}
