import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export const Campo = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { icono?: ReactNode; fin?: ReactNode }>(
  function Campo({ className, icono, fin, ...p }, ref) {
    return (
      <div
        className={cn(
          "group flex h-8 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 transition-[border-color,box-shadow]",
          "focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)] hover:border-border-strong",
          className,
        )}
      >
        {icono && <span className="text-ink-3 [&>svg]:size-4">{icono}</span>}
        <input
          ref={ref}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
          {...p}
        />
        {fin}
      </div>
    );
  },
);

export function Etiqueta({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[12.5px] font-medium text-ink-2">
      {children}
    </label>
  );
}
