"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "sonner";
import { ArrowLeft, ArrowUpRight, ChevronRight, CircleAlert, Download, History, Search, Trash2 } from "lucide-react";
import { api, ApiError, type FilaOrden, type Orden, type OrdenHistorica } from "@/lib/api";
import { useYo } from "@/lib/hooks";
import { useSku } from "@/lib/navegacion";
import { fechaHora, haceCuanto, mesLargo, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BadgeEstado, Pill } from "@/components/ui/badges";
import { Campo } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { Segmentado } from "@/components/ui/segmentado";
import { Cargando, Vacio } from "@/components/ui/vacio";

const ap = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: 0.04 * i, ease: [0.16, 1, 0.3, 1] as const },
});

/* ---------- borrar una corrida (solo admin) ---------- */
function useBorrar(alTerminar?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api(`/corridas/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => {
      toast.success(`Orden #${id} eliminada`);
      qc.invalidateQueries();
      alTerminar?.();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo eliminar"),
  });
}

function ConfirmarBorrado({ o, onCerrar, alTerminar }: { o: OrdenHistorica | null; onCerrar: () => void; alTerminar?: () => void }) {
  const borrar = useBorrar(() => {
    onCerrar();
    alTerminar?.();
  });
  return (
    <Dialogo
      abierto={!!o}
      onCerrar={onCerrar}
      titulo={`¿Eliminar la orden #${o?.corrida_id ?? ""}?`}
      descripcion={
        o ? (
          <>
            Se borran la orden y sus decisiones ({num(o.aprobado.lineas)} aprobadas, {num(o.descartadas)} descartadas). Las planillas cargadas no se tocan.
            {o.vigente && " Como es la vigente, pasa a ser vigente la orden anterior."} No se puede deshacer.
          </>
        ) : (
          ""
        )
      }
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="peligro" icono={<Trash2 className="size-3.5" />} cargando={borrar.isPending} onClick={() => o && borrar.mutate(o.corrida_id)}>
            Eliminar orden
          </Boton>
        </>
      }
    />
  );
}

/* ---------- lista ---------- */
function Lista({ ordenes }: { ordenes: OrdenHistorica[] }) {
  const router = useRouter();
  const { data: yo } = useYo();
  const [borrar, setBorrar] = useState<OrdenHistorica | null>(null);
  const totalAprobado = ordenes.reduce((s, o) => s + o.aprobado.usd, 0);
  const conDecisiones = ordenes.filter((o) => o.aprobado.lineas > 0).length;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 px-8 md:grid-cols-3">
        {[
          { l: "Órdenes generadas", v: num(ordenes.length), p: `La más reciente con datos hasta ${mesLargo(ordenes[0].datos_hasta)}` },
          { l: "Con líneas aprobadas", v: num(conDecisiones), p: "Órdenes en las que se decidió qué pedir" },
          { l: "Aprobado en total", v: usd(totalAprobado), p: "FOB, suma de todas las órdenes" },
        ].map((t, i) => (
          <motion.div key={t.l} {...ap(i)} className="card p-5">
            <div className="text-[12.5px] font-medium text-ink-2">{t.l}</div>
            <div className="tnum mt-3 text-[28px] font-semibold leading-none tracking-[-0.03em]">{t.v}</div>
            <div className="mt-2 text-[12px] text-ink-3">{t.p}</div>
          </motion.div>
        ))}
      </div>

      <motion.div {...ap(3)} className="mt-4 px-8">
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                  <th className="px-5 py-2.5 font-medium">Orden</th>
                  <th className="px-3 py-2.5 font-medium">Datos hasta</th>
                  <th className="px-3 py-2.5 text-right font-medium">Sugerido</th>
                  <th className="px-3 py-2.5 text-right font-medium">Aprobado</th>
                  <th className="px-3 py-2.5 text-right font-medium">Descartadas</th>
                  <th className="px-3 py-2.5 font-medium">Última decisión</th>
                  <th className="w-20 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {ordenes.map((o) => (
                  <tr
                    key={o.corrida_id}
                    onClick={() => router.push(`/historial?c=${o.corrida_id}`)}
                    className="group cursor-pointer border-b border-border last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2 font-medium">
                        Orden #{o.corrida_id}
                        {o.vigente && <Pill tono="acento">Vigente</Pill>}
                      </div>
                      <div className="text-[11.5px] text-ink-3">
                        {fechaHora(o.fecha)} · {o.por ?? "importación"}
                      </div>
                    </td>
                    <td className="px-3 py-3 capitalize text-ink-2">{mesLargo(o.datos_hasta)}</td>
                    <td className="tnum px-3 py-3 text-right">
                      <div className="font-medium">{usd(o.con_limite ? o.con_limite.usd : o.sugerido.usd)}</div>
                      <div className="text-[11.5px] text-ink-3">
                        {o.con_limite ? `${num(o.con_limite.lineas)} de ${num(o.con_limite.sugeridas)} líneas (límite)` : `${num(o.sugerido.lineas)} líneas`}
                      </div>
                    </td>
                    <td className="tnum px-3 py-3 text-right">
                      {o.aprobado.lineas ? (
                        <>
                          <div className="font-medium">
                            {usd(o.aprobado.usd)}
                            {!o.aprobado.usd_completo && <span className="text-ink-3">*</span>}
                          </div>
                          <div className="text-[11.5px] text-ink-3">
                            {num(o.aprobado.lineas)} líneas · {num(o.aprobado.unidades)} u.
                          </div>
                        </>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                    <td className="tnum px-3 py-3 text-right text-ink-2">{o.descartadas ? num(o.descartadas) : "—"}</td>
                    <td className="px-3 py-3 text-ink-2">{o.ultima_decision ? haceCuanto(o.ultima_decision) : <span className="text-ink-3">Sin decisiones</span>}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {yo?.rol === "admin" && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setBorrar(o);
                            }}
                            className="rounded-md p-1.5 text-ink-3 opacity-0 hover:bg-critical-wash hover:text-critical focus-visible:opacity-100 group-hover:opacity-100"
                            aria-label={`Eliminar la orden #${o.corrida_id}`}
                            title="Eliminar orden"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                        <ChevronRight className="size-4 text-ink-3" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {ordenes.some((o) => o.aprobado.lineas && !o.aprobado.usd_completo) && (
          <p className="mt-2 text-[11.5px] text-ink-3">* Incluye líneas aprobadas antes de que el sistema guardara el precio: el total puede quedar corto.</p>
        )}
      </motion.div>
      <ConfirmarBorrado o={borrar} onCerrar={() => setBorrar(null)} />
    </>
  );
}

/* ---------- detalle de una orden ---------- */
type Filtro = "aprobado" | "todas" | "descartado" | "pendiente";

function Detalle({ id, resumen }: { id: number; resumen?: OrdenHistorica }) {
  const router = useRouter();
  const { abrir } = useSku();
  const { data: yo } = useYo();
  const [filtro, setFiltro] = useState<Filtro>("aprobado");
  const [q, setQ] = useState("");
  const [borrar, setBorrar] = useState<OrdenHistorica | null>(null);
  const { data: o, isLoading, error } = useQuery({ queryKey: ["orden", "historica", id], queryFn: () => api<Orden>(`/orden?corrida=${id}`) });

  const cuenta = useMemo(() => {
    const c = { aprobado: 0, descartado: 0, pendiente: 0, todas: 0 };
    for (const f of o?.filas ?? []) {
      c[f.estado] += 1;
      c.todas += 1;
    }
    return c;
  }, [o]);

  const filas = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (o?.filas ?? [])
      .filter((f) => filtro === "todas" || f.estado === filtro)
      .filter((f) => !t || f.cod.toLowerCase().includes(t) || (f.nom ?? "").toLowerCase().includes(t) || (f.maquina ?? "").toLowerCase().includes(t))
      .sort((a, b) => (a.familia ?? "").localeCompare(b.familia ?? "") || a.cod.localeCompare(b.cod));
  }, [o, filtro, q]);

  const total = (fs: FilaOrden[]) => ({
    unidades: fs.reduce((s, f) => s + (f.cantidad ?? 0), 0),
    usd: fs.reduce((s, f) => s + (f.inversion ?? 0), 0),
  });
  const aprobadas = (o?.filas ?? []).filter((f) => f.estado === "aprobado" && f.cantidad > 0);
  const tAprob = total(aprobadas);
  const tVista = total(filas);

  const volver = (
    <Link href="/historial" className="mb-3 inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">
      <ArrowLeft className="size-3.5" /> Órdenes anteriores
    </Link>
  );

  if (error)
    return (
      <Pagina>
        <Encabezado antes={volver} titulo={`Orden #${id}`} />
        <Card className="mx-8">
          <Vacio icono={<History />} titulo="No se encontró la orden" texto="Puede que se haya eliminado." />
        </Card>
      </Pagina>
    );

  return (
    <Pagina>
      <Encabezado
        antes={volver}
        titulo={
          <span className="flex items-center gap-2.5">
            Orden #{id}
            {o?.editable ? <Pill tono="acento">Vigente</Pill> : <Pill>Solo consulta</Pill>}
          </span>
        }
        sub={o ? <>Datos hasta {mesLargo(o.datos_hasta)}{resumen && <> · generada el {fechaHora(resumen.fecha)} por {resumen.por ?? "importación"}</>}</> : "Cargando…"}
        acciones={
          <>
            {yo?.rol === "admin" && resumen && (
              <Boton variante="fantasma" icono={<Trash2 className="size-3.5" />} onClick={() => setBorrar(resumen)}>
                Eliminar
              </Boton>
            )}
            {o?.completa !== false && (
              <a href={`/api/orden/export.xlsx?corrida=${id}&incluir_pendientes=false`} download>
                <Boton icono={<Download className="size-3.5" />}>Excel de lo aprobado</Boton>
              </a>
            )}
            {o?.editable && (
              <Link href="/orden">
                <Boton variante="primario" icono={<ArrowUpRight className="size-3.5" />}>
                  Abrir para editar
                </Boton>
              </Link>
            )}
          </>
        }
      />

      {isLoading || !o ? (
        <div className="space-y-4 px-8">
          <div className="grid grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <Cargando key={i} alto={110} className="rounded-xl" />
            ))}
          </div>
          <Cargando alto={420} className="rounded-xl" />
        </div>
      ) : (
        <div className="space-y-4 px-8">
          {o.completa === false && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-wash px-3.5 py-2.5 text-[12.5px]">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
              Los resultados completos de esta orden ya no están guardados. Se muestran las líneas en las que se tomó una decisión.
            </div>
          )}
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {[
              { l: "Aprobado", v: usd(tAprob.usd), p: `${num(cuenta.aprobado)} líneas · ${num(tAprob.unidades)} unidades` },
              resumen?.con_limite
                ? { l: "Sugerido con el límite", v: usd(resumen.con_limite.usd), p: `${num(resumen.con_limite.lineas)} de ${num(resumen.con_limite.sugeridas)} líneas · el modelo sugería ${usd(resumen.sugerido.usd)}` }
                : { l: "Sugerido por el sistema", v: resumen ? usd(resumen.sugerido.usd) : "—", p: resumen ? `${num(resumen.sugerido.lineas)} líneas` : "" },
              { l: "Descartadas", v: num(cuenta.descartado), p: "Líneas que se decidió no pedir" },
              { l: "Sin decidir", v: num(cuenta.pendiente), p: o.editable ? "Todavía se pueden revisar en la orden" : "Quedaron pendientes" },
            ].map((t, i) => (
              <motion.div key={t.l} {...ap(i)} className="card p-5">
                <div className="text-[12.5px] font-medium text-ink-2">{t.l}</div>
                <div className="tnum mt-3 text-[26px] font-semibold leading-none tracking-[-0.03em]">{t.v}</div>
                <div className="mt-2 text-[12px] text-ink-3">{t.p}</div>
              </motion.div>
            ))}
          </div>

          <motion.div {...ap(4)}>
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <Segmentado<Filtro>
                  valor={filtro}
                  onChange={setFiltro}
                  opciones={[
                    { valor: "aprobado", label: "Aprobadas", contador: cuenta.aprobado },
                    { valor: "descartado", label: "Descartadas", contador: cuenta.descartado },
                    { valor: "pendiente", label: "Sin decidir", contador: cuenta.pendiente },
                    { valor: "todas", label: "Todas", contador: cuenta.todas },
                  ]}
                />
                <Campo value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, pieza o máquina" icono={<Search className="size-3.5" />} className="w-64" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                      <th className="px-5 py-2 font-medium">Código</th>
                      <th className="px-3 py-2 font-medium">Pieza</th>
                      <th className="px-3 py-2 text-right font-medium">Sugerido</th>
                      <th className="px-3 py-2 text-right font-medium">Pedido</th>
                      <th className="px-3 py-2 text-right font-medium">FOB unit.</th>
                      <th className="px-3 py-2 text-right font-medium">Total</th>
                      <th className="px-3 py-2 font-medium">Estado</th>
                      <th className="px-3 py-2 pr-5 font-medium">Nota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.slice(0, 600).map((f) => (
                      <tr key={f.cod} className="border-b border-border last:border-0 hover:bg-surface-2">
                        <td className="px-5 py-2">
                          <button onClick={() => abrir(f.cod)} className="font-mono text-[12px] font-medium hover:text-accent-strong hover:underline">
                            {f.cod}
                          </button>
                        </td>
                        <td className="max-w-[320px] px-3 py-2">
                          <div className="truncate">{f.nom || "—"}</div>
                          {f.maquina && <div className="truncate text-[11.5px] text-ink-3">{f.maquina}</div>}
                        </td>
                        <td className="tnum px-3 py-2 text-right text-ink-3">{f.sugerido == null ? "—" : num(f.sugerido)}</td>
                        <td className={cn("tnum px-3 py-2 text-right font-medium", f.estado === "descartado" && "text-ink-3 line-through decoration-ink-3/50")}>
                          {num(f.cantidad)}
                          {f.editado && <span className="ml-1 text-[10.5px] font-normal text-accent-strong" title="Cantidad cambiada a mano">editado</span>}
                        </td>
                        <td className="tnum px-3 py-2 text-right text-ink-2">{f.fob == null ? "—" : usd(f.fob, true)}</td>
                        <td className="tnum px-3 py-2 text-right">{f.inversion == null ? "—" : usd(f.inversion)}</td>
                        <td className="px-3 py-2">
                          <BadgeEstado e={f.estado} />
                        </td>
                        <td className="max-w-[220px] truncate px-3 py-2 pr-5 text-ink-2">{f.nota || ""}</td>
                      </tr>
                    ))}
                  </tbody>
                  {filas.length > 0 && (
                    <tfoot>
                      <tr className="border-t border-border bg-surface-2 text-[12.5px] font-medium">
                        <td className="px-5 py-2" colSpan={3}>
                          {num(filas.length)} líneas{filas.length > 600 && " (se muestran 600; usá el buscador)"}
                        </td>
                        <td className="tnum px-3 py-2 text-right">{num(tVista.unidades)}</td>
                        <td />
                        <td className="tnum px-3 py-2 text-right">{usd(tVista.usd)}</td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  )}
                </table>
                {!filas.length && (
                  <Vacio
                    titulo={filtro === "aprobado" ? "No se aprobó ninguna línea en esta orden" : "No hay líneas con este filtro"}
                    texto={filtro === "aprobado" && o.editable ? "Las líneas se aprueban desde la Orden de compra." : undefined}
                    accion={
                      filtro === "aprobado" && o.editable ? (
                        <Boton onClick={() => router.push("/orden")} icono={<ArrowUpRight className="size-3.5" />}>
                          Ir a la orden
                        </Boton>
                      ) : undefined
                    }
                  />
                )}
              </div>
            </Card>
          </motion.div>
        </div>
      )}
      <ConfirmarBorrado o={borrar} onCerrar={() => setBorrar(null)} alTerminar={() => router.push("/historial")} />
    </Pagina>
  );
}

export default function HistorialPagina() {
  const c = Number(useSearchParams().get("c")) || null;
  const { data, isLoading } = useQuery({ queryKey: ["orden", "historial"], queryFn: () => api<{ ordenes: OrdenHistorica[] }>("/orden/historial") });

  if (c) return <Detalle id={c} resumen={data?.ordenes.find((o) => o.corrida_id === c)} />;

  return (
    <Pagina>
      <Encabezado
        titulo="Órdenes anteriores"
        sub="Cada vez que se procesa se genera una orden nueva y pasa a ser la vigente. Las anteriores quedan acá, con lo que se aprobó en cada una."
      />
      {isLoading ? (
        <div className="space-y-4 px-8">
          <div className="grid grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <Cargando key={i} alto={110} className="rounded-xl" />
            ))}
          </div>
          <Cargando alto={320} className="rounded-xl" />
        </div>
      ) : data?.ordenes.length ? (
        <Lista ordenes={data.ordenes} />
      ) : (
        <Card className="mx-8">
          <Vacio icono={<History />} titulo="Todavía no hay órdenes" texto="Se generan al procesar los datos en «Datos»." />
        </Card>
      )}
    </Pagina>
  );
}
