"use client";
// Cuántos artículos lleva la orden. El modelo puede sugerir cientos de líneas;
// el comprador elige cuántas quiere y con qué criterio se eligen. Se guarda en
// el servidor, así el tablero, las gráficas, el Excel y los reportes usan lo mismo.
import { useEffect, useState } from "react";
import { ListOrdered, PackageMinus, Plus } from "lucide-react";
import type { LimiteOrden, Orden } from "@/lib/api";
import { useAjustar, useLimite } from "@/lib/orden";
import { cuenta, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Dialogo } from "@/components/ui/dialogo";
import { BadgeUrgencia } from "@/components/ui/badges";

const RAPIDOS = [50, 100, 200, 300, 500];
const CRITERIOS: { valor: LimiteOrden["criterio"]; titulo: string; texto: string }[] = [
  { valor: "prioridad", titulo: "Más urgentes", texto: "Primero lo que se queda sin stock antes de que llegue el pedido." },
  { valor: "ventas", titulo: "Más vendidos", texto: "Primero lo que más se vendió en los últimos 3 meses." },
  { valor: "valor", titulo: "Mayor facturación", texto: "Primero los repuestos que más facturan (clase A)." },
];

export function BotonLimite({ lim, puede, onAbrir }: { lim?: LimiteOrden; puede: boolean; onAbrir: () => void }) {
  if (!lim) return null;
  const n = lim.sugeridas - lim.fuera;
  return (
    <Boton icono={<ListOrdered className="size-4" />} onClick={onAbrir} disabled={!puede && lim.limite == null} title="Elegir cuántos artículos lleva la orden">
      <span className="tnum">
        {lim.limite == null ? `${num(lim.sugeridas)} artículos` : `${num(n)} de ${num(lim.sugeridas)}`}
      </span>
    </Boton>
  );
}

export function DialogoLimite({ abierto, onCerrar, lim, puede }: { abierto: boolean; onCerrar: () => void; lim?: LimiteOrden; puede: boolean }) {
  const cambiar = useLimite();
  const [todos, setTodos] = useState(true);
  const [n, setN] = useState("200");
  const [criterio, setCriterio] = useState<LimiteOrden["criterio"]>("prioridad");
  useEffect(() => {
    if (!abierto || !lim) return;
    setTodos(lim.limite == null);
    setN(String(lim.limite ?? Math.min(200, lim.sugeridas)));
    setCriterio(lim.criterio ?? "prioridad");
  }, [abierto, lim]);
  if (!lim) return null;
  const valor = Math.max(1, Math.round(Number(n) || 0));
  const valido = todos || (Number.isFinite(Number(n)) && Number(n) >= 1);
  const aplicar = () =>
    cambiar.mutate(
      { limite: todos ? null : valor, criterio },
      { onSuccess: onCerrar },
    );
  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={520}
      titulo="¿Cuántos artículos lleva la orden?"
      descripcion={`El modelo sugiere ${cuenta(lim.sugeridas, "artículo")}. Elegí cuántos querés comprar: se queda con los primeros según el criterio. Lo que aprobás o editás a mano siempre queda.`}
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="primario" disabled={!puede || !valido} cargando={cambiar.isPending} onClick={aplicar}>
            Aplicar
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setTodos(true)}
            className={cn("rounded-xl border px-3 py-2.5 text-left transition-colors", todos ? "border-accent bg-accent-wash" : "border-border hover:border-border-strong")}
          >
            <div className="text-[13px] font-semibold">Todo lo sugerido</div>
            <div className="tnum text-[12px] text-ink-3">{cuenta(lim.sugeridas, "artículo")}</div>
          </button>
          <button
            onClick={() => setTodos(false)}
            className={cn("rounded-xl border px-3 py-2.5 text-left transition-colors", !todos ? "border-accent bg-accent-wash" : "border-border hover:border-border-strong")}
          >
            <div className="text-[13px] font-semibold">Una cantidad fija</div>
            <div className="text-[12px] text-ink-3">Los primeros N artículos</div>
          </button>
        </div>

        {!todos && (
          <>
            <div>
              <label htmlFor="limite-n" className="mb-1.5 block text-[12px] font-medium text-ink-2">
                Cantidad de artículos
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="limite-n"
                  data-autofoco
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={n}
                  onChange={(e) => setN(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && valido && aplicar()}
                  className="tnum h-9 w-28 rounded-lg border border-border bg-surface px-3 text-[14px] font-semibold outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-wash)]"
                />
                {RAPIDOS.filter((r) => r < lim.sugeridas).map((r) => (
                  <button
                    key={r}
                    onClick={() => setN(String(r))}
                    className={cn("tnum h-7 rounded-full border px-2.5 text-[12px] font-medium transition-colors", valor === r ? "border-accent bg-accent-wash text-accent-strong" : "border-border text-ink-2 hover:border-border-strong")}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {valor >= lim.sugeridas && <p className="mt-1.5 text-[12px] text-ink-3">Es igual o más que lo sugerido: entra todo.</p>}
            </div>
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-2">¿Cuáles entran primero?</div>
              <div className="space-y-1.5">
                {CRITERIOS.map((c) => (
                  <label
                    key={c.valor}
                    className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors", criterio === c.valor ? "border-accent/60 bg-accent-wash/60" : "border-border hover:border-border-strong")}
                  >
                    <input type="radio" name="criterio" className="mt-0.5 accent-[var(--accent)]" checked={criterio === c.valor} onChange={() => setCriterio(c.valor)} />
                    <span>
                      <span className="block text-[13px] font-medium">{c.titulo}</span>
                      <span className="block text-[12px] text-ink-3">{c.texto}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
        {!puede && <p className="text-[12px] text-ink-3">Tu usuario es de solo lectura: no puede cambiar el límite.</p>}
      </div>
    </Dialogo>
  );
}

export function DialogoFuera({ abierto, onCerrar, orden, puede }: { abierto: boolean; onCerrar: () => void; orden?: Orden; puede: boolean }) {
  const ajustar = useAjustar();
  const fuera = orden?.fuera_limite ?? [];
  const lim = orden?.limite;
  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={680}
      titulo="Sugeridos que quedaron afuera"
      descripcion={
        lim
          ? `La orden está limitada a ${cuenta(lim.limite ?? 0, "artículo")}. Estos ${num(fuera.length)} también los sugiere el modelo (${usd(lim.usd_fuera)}). Si sumás uno, sale el último por el criterio para respetar el límite; para sumar sin sacar, subí el límite.`
          : ""
      }
    >
      <div className="-mx-5 -mb-5 max-h-[56vh] overflow-y-auto border-t border-border">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-surface-2 text-left text-[11px] text-ink-3">
            <tr className="border-b border-border">
              <th className="px-5 py-2 font-medium">Código</th>
              <th className="px-2 py-2 font-medium">Urgencia</th>
              <th className="px-2 py-2 text-right font-medium">Vendió 3 m</th>
              <th className="px-2 py-2 text-right font-medium">Sugerido</th>
              <th className="px-2 py-2 text-right font-medium">US$</th>
              <th className="w-24 px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {fuera.slice(0, 500).map((f) => (
              <tr key={f.cod} className="border-b border-border last:border-0 hover:bg-surface-2">
                <td className="max-w-[220px] px-5 py-1.5">
                  <div className="font-mono text-[12px]">{f.cod}</div>
                  <div className="truncate text-[11px] text-ink-3">{f.nom}</div>
                </td>
                <td className="px-2 py-1.5">
                  <BadgeUrgencia u={f.urgencia} compacto />
                </td>
                <td className="tnum px-2 py-1.5 text-right">{num(f.ventas_3m)}</td>
                <td className="tnum px-2 py-1.5 text-right">{num(f.sugerido)}</td>
                <td className="tnum px-2 py-1.5 text-right">{usd((f.fob ?? 0) * f.sugerido)}</td>
                <td className="px-5 py-1.5 text-right">
                  {puede && (
                    <button
                      onClick={() => ajustar.mutate({ cod: f.cod, cambio: { estado: "aprobado" } })}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-accent-strong hover:bg-accent-wash"
                    >
                      <Plus className="size-3.5" /> Sumar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!fuera.length && (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-[12.5px] text-ink-3">
            <PackageMinus className="size-5" /> No quedó nada afuera.
          </div>
        )}
      </div>
    </Dialogo>
  );
}
