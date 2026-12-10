import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Encabezado({
  titulo,
  sub,
  acciones,
  className,
  children,
  antes,
}: {
  titulo: ReactNode;
  sub?: ReactNode;
  acciones?: ReactNode;
  className?: string;
  children?: ReactNode;
  antes?: ReactNode;
}) {
  return (
    <header className={cn("px-8 pb-5 pt-7", className)}>
      {antes}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.022em]">{titulo}</h1>
          {sub && <p className="mt-1 text-[13.5px] text-ink-2">{sub}</p>}
        </div>
        {acciones && <div className="flex items-center gap-2">{acciones}</div>}
      </div>
      {children}
    </header>
  );
}

export function Pagina({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[1480px] pb-16", className)}>{children}</div>;
}
