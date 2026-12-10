import { cn } from "@/lib/cn";

export function MarcaLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-7", className)} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--ink)" />
      <path d="M9 21.5V14l7-4 7 4v7.5" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M12.5 22v-5h7v5" fill="none" stroke="var(--surface)" strokeWidth="2.2" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ compacto }: { compacto?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <MarcaLogo />
      {!compacto && (
        <div className="leading-none">
          <div className="text-[13.5px] font-semibold tracking-[-0.01em]">Compras</div>
          <div className="mt-0.5 text-[11px] text-ink-3">Repuestos</div>
        </div>
      )}
    </div>
  );
}
