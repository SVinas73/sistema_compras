"use client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

const nada = () => () => {};
/** true solo en el cliente, sin desajuste de hidratación (el servidor y el primer render dan false). */
export function useMontado() {
  return useSyncExternalStore(nada, () => true, () => false);
}

function useEscape(abierto: boolean, cerrar: () => void) {
  useEffect(() => {
    if (!abierto) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && cerrar();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [abierto, cerrar]);
}

function useFocoAtrapado(abierto: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const previo = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>("[data-autofoco], input, textarea, button:not([data-cerrar])");
      el?.focus();
    }, 30);
    return () => {
      clearTimeout(t);
      previo?.focus?.();
    };
  }, [abierto]);
  return ref;
}

export function Dialogo({
  abierto,
  onCerrar,
  titulo,
  descripcion,
  children,
  pie,
  ancho = 440,
}: {
  abierto: boolean;
  onCerrar: () => void;
  titulo: ReactNode;
  descripcion?: ReactNode;
  children?: ReactNode;
  pie?: ReactNode;
  ancho?: number;
}) {
  useEscape(abierto, onCerrar);
  const ref = useFocoAtrapado(abierto);
  const montado = useMontado();
  if (!montado) return null;
  return createPortal(
    <AnimatePresence>
      {abierto && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center p-4 pt-[12vh]">
          <motion.div
            className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onCerrar}
          />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal
            className="relative w-full overflow-hidden rounded-2xl border border-border bg-surface shadow-pop"
            style={{ maxWidth: ancho }}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.985 }}
            transition={{ type: "spring", stiffness: 480, damping: 34 }}
          >
            <div className="flex items-start justify-between gap-4 px-5 pt-5">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{titulo}</h2>
                {descripcion && <p className="mt-1 text-[13px] text-ink-2">{descripcion}</p>}
              </div>
              <button data-cerrar onClick={onCerrar} className="-mr-1 -mt-1 rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cerrar">
                <X className="size-4" />
              </button>
            </div>
            <div className="px-5 pb-5 pt-4">{children}</div>
            {pie && <div className="flex justify-end gap-2 border-t border-border bg-surface-2 px-5 py-3">{pie}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Hoja({
  abierto,
  onCerrar,
  children,
  ancho = 760,
  etiqueta,
}: {
  abierto: boolean;
  onCerrar: () => void;
  children: ReactNode;
  ancho?: number;
  etiqueta: string;
}) {
  useEscape(abierto, onCerrar);
  const montado = useMontado();
  if (!montado) return null;
  return createPortal(
    <AnimatePresence>
      {abierto && (
        <div className="fixed inset-0 z-[70]">
          <motion.div
            className="absolute inset-0 bg-black/30"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onCerrar}
          />
          <motion.aside
            role="dialog"
            aria-modal
            aria-label={etiqueta}
            className={cn("absolute inset-y-0 right-0 flex w-full flex-col border-l border-border bg-bg shadow-pop")}
            style={{ maxWidth: ancho }}
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 40, mass: 0.9 }}
          >
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
