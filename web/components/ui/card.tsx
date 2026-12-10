import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("card", className)} {...p} />;
}

export function CardHeader({
  titulo,
  sub,
  acciones,
  className,
}: {
  titulo: ReactNode;
  sub?: ReactNode;
  acciones?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-4 px-5 pt-4", className)}>
      <div className="min-w-0">
        <h3 className="text-[13.5px] font-semibold tracking-[-0.005em] text-ink">{titulo}</h3>
        {sub && <p className="mt-0.5 text-[12.5px] text-ink-3">{sub}</p>}
      </div>
      {acciones && <div className="flex shrink-0 items-center gap-1.5">{acciones}</div>}
    </div>
  );
}
