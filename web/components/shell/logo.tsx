import { cn } from "@/lib/cn";

/** Engranaje del símbolo INGCO (sin el texto): barra lateral, encabezados, ícono. */
export function MarcaLogo({ className }: { className?: string }) {
  const base = cn("size-10 shrink-0 select-none object-contain", className);
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/marca/simbolo-192.webp" alt="" width={40} height={40} draggable={false} className={cn(base, "dark:hidden")} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/marca/simbolo-192-oscuro.webp" alt="" width={40} height={40} draggable={false} className={cn(base, "hidden dark:block")} />
    </>
  );
}

/** Símbolo completo (engranaje + INGCO + SISTEMA DE COMPRAS), con versión para fondo oscuro. */
export function SimboloCompleto({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-block aspect-[1422/1824]", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/marca/simbolo-completo.webp" alt="INGCO Sistema de compras" draggable={false} className="absolute inset-0 size-full select-none object-contain dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/marca/simbolo-completo-oscuro.webp" alt="INGCO Sistema de compras" draggable={false} className="absolute inset-0 hidden size-full select-none object-contain dark:block" />
    </span>
  );
}

export function Logo({ compacto }: { compacto?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <MarcaLogo />
      {!compacto && (
        <div className="leading-none">
          <div className="text-[15px] font-bold tracking-[0.04em]">INGCO</div>
          <div className="mt-1 text-[11px] font-medium text-ink-3">Sistema de compras</div>
        </div>
      )}
    </div>
  );
}
