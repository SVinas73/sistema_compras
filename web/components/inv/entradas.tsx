"use client";
// Entradas compartidas de Insumos: lista de emails (chips) y buscador de productos.
import { useMemo, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { num } from "@/lib/format";
import { cn } from "@/lib/cn";

const RE_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function CampoEmails({
  valor,
  onChange,
  sugerencias = [],
  id,
  placeholder = "nombre@empresa.com",
}: {
  valor: string[];
  onChange: (v: string[]) => void;
  sugerencias?: string[];
  id?: string;
  placeholder?: string;
}) {
  const [txt, setTxt] = useState("");
  const lista = `${id ?? "emails"}-sugerencias`;
  const agregar = (crudo: string) => {
    const nuevos = crudo
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => RE_EMAIL.test(e) && !valor.includes(e));
    if (nuevos.length) onChange([...valor, ...new Set(nuevos)].slice(0, 20));
    setTxt("");
  };
  const valido = RE_EMAIL.test(txt.trim());
  return (
    <div
      className={cn(
        "flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-border bg-surface px-1.5 py-1 transition-[border-color,box-shadow]",
        "focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)] hover:border-border-strong",
      )}
    >
      {valor.map((e) => (
        <span key={e} className="inline-flex items-center gap-1 rounded-md bg-surface-3 py-0.5 pl-2 pr-1 text-[12px] text-ink">
          {e}
          <button type="button" onClick={() => onChange(valor.filter((x) => x !== e))} className="rounded p-0.5 text-ink-3 hover:bg-border hover:text-ink" aria-label={`Quitar ${e}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        list={lista}
        value={txt}
        onChange={(e) => {
          const v = e.target.value;
          if (/[,;\s]$/.test(v)) agregar(v);
          else setTxt(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            agregar(txt);
          } else if (e.key === "Backspace" && !txt && valor.length) onChange(valor.slice(0, -1));
        }}
        onBlur={() => valido && agregar(txt)}
        placeholder={valor.length ? "" : placeholder}
        className="h-6 min-w-[160px] flex-1 bg-transparent px-1 text-[13px] text-ink outline-none placeholder:text-ink-3"
      />
      {valido && (
        <button type="button" onClick={() => agregar(txt)} className="rounded p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Agregar email">
          <Plus className="size-3.5" />
        </button>
      )}
      <datalist id={lista}>
        {sugerencias
          .filter((s) => !valor.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  );
}

export interface ProductoBuscable {
  codigo: string;
  descripcion: string;
  stock: number;
  unidad?: string;
  categoria?: string;
  costo_promedio?: number;
}

const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Buscador de productos con lista desplegable (teclado: ↑ ↓ Enter Esc). */
export function BuscadorProducto<T extends ProductoBuscable>({
  productos,
  onElegir,
  placeholder = "Buscar por código o descripción",
  autoFocus,
  id,
  compacto,
}: {
  productos: T[];
  onElegir: (p: T) => void;
  placeholder?: string;
  autoFocus?: boolean;
  id?: string;
  compacto?: boolean;
}) {
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [i, setI] = useState(0);
  const caja = useRef<HTMLDivElement>(null);
  const res = useMemo(() => {
    const t = normal(q.trim());
    if (!t) return productos.slice(0, 8);
    const partes = t.split(/\s+/);
    return productos.filter((p) => {
      const h = normal(`${p.codigo} ${p.descripcion}`);
      return partes.every((x) => h.includes(x));
    }).slice(0, 8);
  }, [q, productos]);
  const elegir = (p: T) => {
    onElegir(p);
    setQ("");
    setAbierto(false);
  };
  return (
    <div ref={caja} className="relative" onBlur={(e) => !caja.current?.contains(e.relatedTarget as Node) && setAbierto(false)}>
      <div
        className={cn(
          "flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 transition-[border-color,box-shadow]",
          "focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)] hover:border-border-strong",
          compacto ? "h-7" : "h-8",
        )}
      >
        <Search className="size-3.5 shrink-0 text-ink-3" />
        <input
          id={id}
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded={abierto}
          aria-autocomplete="list"
          value={q}
          onFocus={() => setAbierto(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
            setAbierto(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setI((x) => Math.min(x + 1, res.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setI((x) => Math.max(x - 1, 0));
            } else if (e.key === "Enter" && res[i]) {
              e.preventDefault();
              elegir(res[i]);
            } else if (e.key === "Escape") setAbierto(false);
          }}
          placeholder={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
        />
      </div>
      {abierto && (
        <ul role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-pop">
          {res.map((p, k) => (
            <li key={p.codigo} role="option" aria-selected={k === i}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setI(k)}
                onClick={() => elegir(p)}
                className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px]", k === i ? "bg-surface-3 text-ink" : "text-ink-2")}
              >
                <span className="w-24 shrink-0 truncate font-mono text-[12px] text-ink">{p.codigo}</span>
                <span className="min-w-0 flex-1 truncate">{p.descripcion}</span>
                <span className={cn("tnum shrink-0 text-[11.5px]", p.stock > 0 ? "text-ink-3" : "text-critical")}>stock {num(p.stock)}</span>
              </button>
            </li>
          ))}
          {!res.length && <li className="px-3 py-4 text-center text-[12.5px] text-ink-3">Sin coincidencias.</li>}
        </ul>
      )}
    </div>
  );
}
