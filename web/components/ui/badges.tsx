import { cn } from "@/lib/cn";
import { URGENCIA } from "@/lib/urgencia";
import type { Estado, Urgencia } from "@/lib/api";
import { Check, X, Circle } from "lucide-react";

export function BadgeUrgencia({ u, compacto, className }: { u: Urgencia; compacto?: boolean; className?: string }) {
  const c = URGENCIA[u];
  const Icono = c.icon;
  return (
    <span
      title={c.desc}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full py-0.5 text-[11.5px] font-medium text-ink",
        compacto ? "px-1.5" : "pl-1.5 pr-2",
        className,
      )}
      style={{ background: c.wash }}
    >
      <Icono className="size-3.5 shrink-0" style={{ color: c.color }} strokeWidth={2.25} aria-hidden />
      {!compacto && c.corto}
      {compacto && <span className="sr-only">{c.corto}</span>}
    </span>
  );
}

export function BadgeClase({ clase }: { clase: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-[22px] items-center justify-center rounded-md border text-[11px] font-semibold",
        clase === "A" ? "border-accent/40 bg-accent-wash text-ink" : "border-border bg-surface-2 text-ink-2",
      )}
      title={`Clase ${clase}`}
    >
      {clase}
    </span>
  );
}

export function BadgeEstado({ e }: { e: Estado }) {
  if (e === "aprobado")
    return (
      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink">
        <span className="flex size-4 items-center justify-center rounded-full bg-good text-white">
          <Check className="size-2.5" strokeWidth={3.5} />
        </span>
        Aprobado
      </span>
    );
  if (e === "descartado")
    return (
      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-3">
        <span className="flex size-4 items-center justify-center rounded-full bg-surface-3 text-ink-3">
          <X className="size-2.5" strokeWidth={3.5} />
        </span>
        Descartado
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-[12px] text-ink-3">
      <Circle className="size-4 text-border-strong" strokeWidth={1.75} />
      Pendiente
    </span>
  );
}

export function Pill({ children, className, tono = "neutro" }: { children: React.ReactNode; className?: string; tono?: "neutro" | "acento" | "aviso" | "peligro" | "ok" }) {
  const t = {
    neutro: "bg-surface-3 text-ink-2",
    acento: "bg-accent-wash text-ink",
    aviso: "bg-warning-wash text-ink",
    peligro: "bg-critical-wash text-ink",
    ok: "bg-good-wash text-ink",
  }[tono];
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium", t, className)}>{children}</span>;
}
