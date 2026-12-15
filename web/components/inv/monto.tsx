"use client";
// Campo de dinero: se puede cargar en dólares o en pesos. Lo que se guarda es
// siempre en dólares (los pesos se dividen entre 40 al aceptar, en el servidor).
import { cn } from "@/lib/cn";
import { aUsd, leerNumero, TASA_UYU_POR_USD, type Moneda } from "@/lib/inv";
import { usd } from "@/lib/format";

export function CampoMonto({
  valor,
  moneda,
  onValor,
  onMoneda,
  placeholder = "0,00",
  id,
  className,
  compacto,
  sinVista,
}: {
  valor: string;
  moneda: Moneda;
  onValor: (v: string) => void;
  onMoneda: (m: Moneda) => void;
  placeholder?: string;
  id?: string;
  className?: string;
  compacto?: boolean;
  sinVista?: boolean;
}) {
  const n = leerNumero(valor);
  return (
    <div className={cn("min-w-0", className)}>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-lg border border-border bg-surface pl-2.5 pr-0.5 transition-[border-color,box-shadow]",
          "focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)] hover:border-border-strong",
          compacto ? "h-7" : "h-8",
        )}
      >
        <span className="text-[12.5px] text-ink-3">{moneda === "USD" ? "US$" : "$"}</span>
        <input
          id={id}
          inputMode="decimal"
          value={valor}
          onChange={(e) => onValor(e.target.value.replace(/[^\d.,]/g, ""))}
          placeholder={placeholder}
          className="tnum h-full min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
        />
        <div role="radiogroup" aria-label="Moneda" className="flex shrink-0 rounded-md bg-surface-3 p-0.5">
          {(["USD", "UYU"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={moneda === m}
              onClick={() => onMoneda(m)}
              title={m === "USD" ? "Dólares" : `Pesos uruguayos (se pasan a dólares: ÷ ${TASA_UYU_POR_USD})`}
              className={cn(
                "rounded-[5px] px-1.5 text-[11px] font-semibold leading-5 transition-colors",
                moneda === m ? "bg-surface text-ink shadow-[0_1px_1px_rgb(0_0_0/0.08)]" : "text-ink-3 hover:text-ink-2",
              )}
            >
              {m === "USD" ? "US$" : "$"}
            </button>
          ))}
        </div>
      </div>
      {!sinVista && moneda === "UYU" && n != null && n > 0 && (
        <div className="tnum mt-1 text-[11.5px] text-ink-3">
          = <span className="font-medium text-ink-2">{usd(aUsd(n, "UYU"), true)}</span> al guardar
        </div>
      )}
    </div>
  );
}

/** Pill de estado de una solicitud, con el color que corresponde. */
export function tonoEstado(e: string): "neutro" | "acento" | "aviso" | "peligro" | "ok" {
  switch (e) {
    case "pendiente":
      return "neutro";
    case "en_gestion":
      return "acento";
    case "comprada":
      return "acento";
    case "recibida":
      return "ok";
    case "cerrada":
      return "ok";
    case "cancelada":
      return "neutro";
    case "vencida":
      return "peligro";
    case "por_vencer":
      return "aviso";
    default:
      return "neutro";
  }
}
