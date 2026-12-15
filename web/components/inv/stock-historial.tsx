"use client";
// Historial de un producto: precio de compra, movimientos y lotes (FIFO).
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowDownToLine, ArrowUpFromLine, ArrowUpRight, Layers, Scale, SlidersHorizontal, X } from "lucide-react";
import { api } from "@/lib/api";
import type { HistorialProducto, EventoHistorial } from "@/lib/inv";
import { fechaCorta, fechaHora, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Hoja } from "@/components/ui/dialogo";
import { Pill } from "@/components/ui/badges";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Lineas } from "@/components/charts/lineas";

const ICONO: Record<string, { i: typeof Scale; tono: string; label: string }> = {
  entrada: { i: ArrowDownToLine, tono: "text-good bg-good-wash", label: "Entrada" },
  salida: { i: ArrowUpFromLine, tono: "text-serious bg-serious-wash", label: "Salida" },
  ajuste: { i: SlidersHorizontal, tono: "text-ink-2 bg-surface-3", label: "Ajuste" },
  costo: { i: Scale, tono: "text-accent-strong bg-accent-wash", label: "Costo" },
};

function Evento({ e }: { e: EventoHistorial }) {
  const k = e.tipo === "costo" ? "costo" : e.mov_tipo ?? "ajuste";
  const E = ICONO[k];
  return (
    <li className="relative flex gap-3 pb-4 pl-1 last:pb-0">
      <span className={cn("relative z-10 grid size-7 shrink-0 place-items-center rounded-lg", E.tono)}>
        <E.i className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
          <span className="font-medium text-ink">
            {e.tipo === "costo" ? (
              <>
                Costo {usd(e.costo_anterior ?? 0, true)} → {usd(e.costo_nuevo ?? 0, true)}
              </>
            ) : (
              <>
                {E.label} de <span className="tnum">{num(e.cantidad ?? 0)}</span> u.
                {e.costo_unitario ? <span className="font-normal text-ink-2"> a {usd(e.costo_unitario, true)}</span> : null}
              </>
            )}
          </span>
          <span className="text-[11.5px] text-ink-3">{fechaHora(e.fecha)}</span>
        </div>
        {(e.notas || e.numero_factura) && <p className="mt-0.5 text-[12px] leading-snug text-ink-2">{e.notas || `Factura ${e.numero_factura}`}</p>}
        {e.usuario && <p className="text-[11.5px] text-ink-3">{e.usuario}</p>}
      </div>
    </li>
  );
}

export function HistorialStock({ codigo, onCerrar }: { codigo: string | null; onCerrar: () => void }) {
  const { data: h, isLoading } = useQuery({
    queryKey: ["stock", "historial", codigo],
    queryFn: () => api<HistorialProducto>(`/stock/productos/${encodeURIComponent(codigo!)}/historial`),
    enabled: !!codigo,
  });
  const compras = [...(h?.compras ?? [])].reverse(); // viejo → nuevo
  const sube = (h?.variacion ?? 0) > 0;

  return (
    <Hoja abierto={!!codigo} onCerrar={onCerrar} etiqueta={`Historial de ${codigo ?? ""}`} ancho={720}>
      <header className="flex items-start gap-4 border-b border-border bg-surface px-6 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[15px] font-semibold tracking-[-0.01em]">{codigo}</div>
          <div className="mt-0.5 truncate text-[13px] text-ink-2">{h?.producto.descripcion ?? "…"}</div>
        </div>
        <button onClick={onCerrar} className="rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cerrar">
          <X className="size-4" />
        </button>
      </header>
      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {isLoading || !h ? (
          <Cargando alto={320} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { l: "Stock", v: num(h.producto.stock) },
                {
                  l: "Valor en stock",
                  v: (
                    <span title={h.producto.fuente_valor === "fifo" ? "FIFO: cada unidad al precio del lote en que entró" : "Al costo promedio (sin lotes)"}>
                      {usd(h.producto.valor_fifo ?? 0, true)}
                    </span>
                  ),
                },
                { l: "Costo promedio", v: usd(h.producto.costo_promedio, true) },
                { l: "Última compra", v: h.ultima != null ? usd(h.ultima, true) : "—" },
                {
                  l: "Vs. compra anterior",
                  v:
                    h.variacion != null ? (
                      <span className={cn("inline-flex items-center gap-0.5", sube ? "text-critical" : "text-good")}>
                        {sube ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                        {num(Math.abs(h.variacion), 1)}%
                      </span>
                    ) : (
                      "—"
                    ),
                },
              ].map((t) => (
                <div key={t.l} className="card p-3.5">
                  <div className="text-[11.5px] font-medium text-ink-3">{t.l}</div>
                  <div className="tnum mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">{t.v}</div>
                </div>
              ))}
            </div>

            {compras.length >= 2 && (
              <div className="card p-4">
                <div className="mb-1 flex items-baseline justify-between">
                  <h3 className="text-[13px] font-semibold">Precio de compra por unidad</h3>
                  <span className="tnum text-[11.5px] text-ink-3">
                    mín. {usd(h.minimo, true)} · máx. {usd(h.maximo, true)}
                  </span>
                </div>
                <Lineas
                  titulo="Precio de compra por unidad"
                  alto={180}
                  x={compras.map((c) => c.fecha)}
                  formatoX={(f) => fechaCorta(f.slice(0, 10)).slice(0, 5)}
                  tituloTooltip={(f) => fechaCorta(f.slice(0, 10))}
                  formato={(v) => usd(v, true)}
                  formatoEje={(v) => usd(v)}
                  desdeCero={false}
                  leyenda={false}
                  curva="recta"
                  series={[{ id: "costo", label: "Costo unitario", color: "var(--s1)", valores: compras.map((c) => c.costo), marcadores: true }]}
                />
              </div>
            )}

            {h.lotes.some((l) => l.cantidad_disponible > 0) && (
              <div className="card overflow-hidden">
                <div className="flex items-center gap-2 px-4 pt-3.5">
                  <Layers className="size-4 text-ink-3" />
                  <h3 className="text-[13px] font-semibold">Lotes con stock</h3>
                  <span className="text-[11.5px] text-ink-3">sale primero el más viejo</span>
                </div>
                <table className="mt-2 w-full text-[12.5px]">
                  <thead>
                    <tr className="border-y border-border bg-surface-2 text-left text-[11px] text-ink-3">
                      <th className="px-4 py-1.5 font-medium">Fecha</th>
                      <th className="px-3 py-1.5 text-right font-medium">Disponible</th>
                      <th className="px-3 py-1.5 text-right font-medium">Inicial</th>
                      <th className="px-4 py-1.5 text-right font-medium">Costo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.lotes
                      .filter((l) => l.cantidad_disponible > 0)
                      .map((l) => (
                        <tr key={l.id} className="border-b border-border last:border-0">
                          <td className="px-4 py-1.5 text-ink-2">{fechaCorta(l.fecha?.slice(0, 10))}</td>
                          <td className="tnum px-3 py-1.5 text-right font-medium">{num(l.cantidad_disponible)}</td>
                          <td className="tnum px-3 py-1.5 text-right text-ink-3">{num(l.cantidad_inicial)}</td>
                          <td className="tnum px-4 py-1.5 text-right">{usd(l.costo_unitario, true)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            <div>
              <div className="mb-3 flex items-center gap-2">
                <h3 className="text-[13px] font-semibold">Movimientos</h3>
                <Pill>{num(h.eventos.length)}</Pill>
              </div>
              {h.eventos.length ? (
                <ol className="relative before:absolute before:bottom-3 before:left-[17px] before:top-3 before:w-px before:bg-border">
                  {h.eventos.map((e) => (
                    <Evento key={e.id} e={e} />
                  ))}
                </ol>
              ) : (
                <Vacio titulo="Sin movimientos" texto="Este producto todavía no tiene entradas ni salidas." />
              )}
            </div>
          </>
        )}
      </div>
    </Hoja>
  );
}
