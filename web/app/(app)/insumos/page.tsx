"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ArrowUpFromLine,
  BellRing,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  Hourglass,
  Pencil,
  Plus,
  Power,
  Search,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAccesos, useDebounce } from "@/lib/hooks";
import { ESTADO_LABEL, type EstadoSolicitud, type OrdenInternaReciente, type ResumenInsumos, type Routing, type Solicitud } from "@/lib/inv";
import { cuenta, fechaCorta, fechaHora, haceCuanto, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { Pill } from "@/components/ui/badges";
import { Segmentado } from "@/components/ui/segmentado";
import { AreaTexto, Interruptor, Selector } from "@/components/ui/selector";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { FormSolicitud } from "@/components/inv/insumos-solicitud";
import { DetalleSolicitud, PillEstado } from "@/components/inv/insumos-detalle";
import { BuscadorProducto, CampoEmails } from "@/components/inv/entradas";
import { PanelAnalisis } from "@/components/inv/analisis/analisis";

type Tab = "solicitudes" | "orden" | "pendientes" | "analisis" | "avisos";
const TABS: Tab[] = ["solicitudes", "orden", "pendientes", "analisis", "avisos"];
const esTab = (t: string | null): t is Tab => !!t && (TABS as string[]).includes(t);
const ap = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: 0.04 * i, ease: [0.16, 1, 0.3, 1] as const },
});
const err = (e: unknown, def: string) => (e instanceof ApiError ? e.message : def);

function useSolicitudes() {
  return useQuery({
    queryKey: ["insumos", "solicitudes"],
    queryFn: () => api<{ solicitudes: Solicitud[] }>("/insumos/solicitudes?limite=500"),
    refetchInterval: 30_000,
    select: (d) => d.solicitudes,
  });
}

/* ───────────── Solicitudes ───────────── */

type FiltroEstado = "todas" | "activas" | EstadoSolicitud;

function Solicitudes({ onAbrir }: { onAbrir: (id: string) => void }) {
  const { data: sols, isLoading } = useSolicitudes();
  const [estado, setEstado] = useState<FiltroEstado>("activas");
  const [categoria, setCategoria] = useState("");
  const [q, setQ] = useState("");
  const qd = useDebounce(q.trim().toLowerCase(), 150);
  const lista = useMemo(() => sols ?? [], [sols]);
  const cats = useMemo(() => [...new Set(lista.map((s) => s.categoria))].sort((a, b) => a.localeCompare(b, "es")), [lista]);
  const cuenta_ = (f: (s: Solicitud) => boolean) => lista.filter(f).length;
  const activas = (s: Solicitud) => ["pendiente", "en_gestion", "comprada"].includes(s.estado);
  const filtradas = lista.filter(
    (s) =>
      (estado === "todas" || (estado === "activas" ? activas(s) : s.estado === estado)) &&
      (!categoria || s.categoria === categoria) &&
      (!qd ||
        s.numero.toLowerCase().includes(qd) ||
        s.solicitado_por.toLowerCase().includes(qd) ||
        s.proveedor_label.toLowerCase().includes(qd) ||
        s.items.some((i) => i.descripcion.toLowerCase().includes(qd) || (i.producto_codigo ?? "").toLowerCase().includes(qd))),
  );
  const vencidas = cuenta_((s) => s.estado_efectivo === "vencida");
  const porVencer = cuenta_((s) => s.estado_efectivo === "por_vencer");

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { l: "Pendientes de aprobación", v: cuenta_((s) => s.estado === "pendiente"), i: Hourglass, f: "pendiente" as const },
          { l: "Aprobadas", v: cuenta_((s) => s.estado === "en_gestion"), i: ClipboardCheck, f: "en_gestion" as const },
          { l: "Compradas, sin recibir", v: cuenta_((s) => s.estado === "comprada"), i: ClipboardList, f: "comprada" as const },
          { l: "Vencidas o por vencer", v: vencidas + porVencer, i: CalendarClock, f: "activas" as const, alerta: vencidas > 0 },
        ].map((t, i) => (
          <motion.button
            key={t.l}
            {...ap(i)}
            onClick={() => setEstado(t.f)}
            aria-pressed={estado === t.f && t.f !== "activas"}
            className={cn(
              "card p-5 text-left transition-[border-color,box-shadow] hover:border-border-strong",
              estado === t.f && t.f !== "activas" && "border-accent shadow-[0_0_0_3px_var(--accent-wash)]",
            )}
          >
            <div className="flex items-center justify-between text-[12.5px] font-medium text-ink-2">
              {t.l}
              <t.i className={cn("size-4", t.alerta ? "text-critical" : "text-ink-3")} />
            </div>
            <div className={cn("tnum mt-3 text-[28px] font-semibold leading-none tracking-[-0.03em]", t.alerta && "text-critical")}>{isLoading ? "—" : num(t.v)}</div>
            {t.f === "activas" && <div className="mt-2 text-[12px] text-ink-3">{vencidas ? `${num(vencidas)} vencidas · ${num(porVencer)} vencen en 3 días` : "Aviso 3 días antes de la fecha límite"}</div>}
          </motion.button>
        ))}
      </div>

      <motion.div {...ap(4)} className="mt-4">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <Campo icono={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número, solicitante, proveedor o insumo" className="w-full max-w-[300px]" aria-label="Buscar solicitudes" />
            <Selector value={estado} onChange={(e) => setEstado(e.target.value as FiltroEstado)} className="w-44" aria-label="Estado">
              <option value="activas">Activas</option>
              <option value="todas">Todas</option>
              {(["pendiente", "en_gestion", "comprada", "recibida", "cerrada", "cancelada"] as const).map((e) => (
                <option key={e} value={e}>
                  {ESTADO_LABEL[e]}
                </option>
              ))}
            </Selector>
            <Selector value={categoria} onChange={(e) => setCategoria(e.target.value)} className="w-44" aria-label="Categoría">
              <option value="">Todas las categorías</option>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Selector>
            <span className="tnum ml-auto text-[12px] text-ink-3">{cuenta(filtradas.length, "solicitud", "solicitudes")}</span>
          </div>
          {isLoading ? (
            <div className="p-5">
              <Cargando alto={300} />
            </div>
          ) : !filtradas.length ? (
            <Vacio icono={<ClipboardList />} titulo={lista.length ? "Nada coincide con los filtros" : "Todavía no hay solicitudes"} texto={lista.length ? "Probá con «Todas» o con otra búsqueda." : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                    <th className="px-5 py-2.5 font-medium">Solicitud</th>
                    <th className="px-3 py-2.5 font-medium">Proveedor</th>
                    <th className="px-3 py-2.5 font-medium">Insumos</th>
                    <th className="px-3 py-2.5 text-right font-medium">Estimado</th>
                    <th className="px-3 py-2.5 font-medium">Fecha límite</th>
                    <th className="px-5 py-2.5 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filtradas.map((s) => (
                    <tr key={s.id} onClick={() => onAbrir(s.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2">
                      <td className="px-5 py-3">
                        <div className="font-mono text-[12.5px] font-medium">{s.numero}</div>
                        <div className="text-[11.5px] text-ink-3">
                          {fechaHora(s.fecha_solicitud)} · {s.solicitado_por}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink-2">{s.proveedor_label}</td>
                      <td className="max-w-[280px] px-3 py-3">
                        <div className="truncate text-ink-2" title={s.items.map((i) => i.descripcion).join(" · ")}>
                          {s.items[0]?.descripcion}
                          {s.items.length > 1 && <span className="text-ink-3"> y {s.items.length - 1} más</span>}
                        </div>
                        <div className="text-[11.5px] text-ink-3">{s.categoria}</div>
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-3 text-right">{s.costo_estimado_total > 0 ? usd(s.costo_estimado_total, true) : <span className="text-ink-3">—</span>}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink-2">{s.fecha_limite ? fechaCorta(s.fecha_limite) : <span className="text-ink-3">—</span>}</td>
                      <td className="px-5 py-3">
                        <PillEstado s={s} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </motion.div>
    </>
  );
}

/* ───────────── Pendientes de aprobación (un renglón por insumo) ───────────── */

function Pendientes({ onAbrir }: { onAbrir: (id: string) => void }) {
  const { data: sols, isLoading } = useSolicitudes();
  const [q, setQ] = useState("");
  const qd = useDebounce(q.trim().toLowerCase(), 150);
  const pendientes = useMemo(() => (sols ?? []).filter((s) => s.estado === "pendiente"), [sols]);
  const items = useMemo(
    () =>
      pendientes
        .flatMap((s) => s.items.map((it) => ({ it, s })))
        .filter(
          ({ it, s }) =>
            !qd ||
            it.descripcion.toLowerCase().includes(qd) ||
            (it.producto_codigo ?? "").toLowerCase().includes(qd) ||
            s.numero.toLowerCase().includes(qd) ||
            s.solicitado_por.toLowerCase().includes(qd) ||
            s.categoria.toLowerCase().includes(qd),
        ),
    [pendientes, qd],
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {[
          { l: "Insumos esperando aprobación", v: pendientes.reduce((t, s) => t + s.items.length, 0) },
          { l: "Solicitudes pendientes", v: pendientes.length },
        ].map((t, i) => (
          <motion.div key={t.l} {...ap(i)} className="card p-5">
            <div className="text-[12.5px] font-medium text-ink-2">{t.l}</div>
            <div className="tnum mt-3 text-[28px] font-semibold leading-none tracking-[-0.03em]">{isLoading ? "—" : num(t.v)}</div>
          </motion.div>
        ))}
      </div>
      <motion.div {...ap(2)} className="mt-4">
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Campo icono={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Insumo, solicitud, solicitante o categoría" className="w-full max-w-[320px]" aria-label="Buscar insumos pendientes" />
            <span className="tnum ml-auto text-[12px] text-ink-3">{cuenta(items.length, "insumo")}</span>
          </div>
          {isLoading ? (
            <div className="p-5">
              <Cargando alto={260} />
            </div>
          ) : !items.length ? (
            <Vacio icono={<ClipboardCheck />} titulo={pendientes.length ? "Nada coincide con la búsqueda" : "No hay insumos pendientes de aprobación"} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                    <th className="px-5 py-2.5 font-medium">Insumo</th>
                    <th className="px-3 py-2.5 text-right font-medium">Cantidad</th>
                    <th className="px-3 py-2.5 font-medium">Solicitud</th>
                    <th className="px-3 py-2.5 font-medium">Solicitante</th>
                    <th className="px-3 py-2.5 font-medium">Categoría</th>
                    <th className="px-5 py-2.5 font-medium">Fecha límite</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(({ it, s }) => (
                    <tr key={`${s.id}-${it.id}`} onClick={() => onAbrir(s.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2">
                      <td className="max-w-[340px] px-5 py-2.5">
                        <div className="truncate">{it.descripcion}</div>
                        {(it.producto_codigo || it.es_nuevo) && <div className="font-mono text-[11.5px] text-ink-3">{it.producto_codigo ?? "artículo nuevo"}</div>}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">
                        {num(it.cantidad, 3)} <span className="text-ink-3">{it.unidad}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12.5px]">{s.numero}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{s.solicitado_por}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{s.categoria}</td>
                      <td className="whitespace-nowrap px-5 py-2.5">
                        {s.fecha_limite ? (
                          <span className={cn(s.estado_efectivo === "vencida" ? "text-critical" : s.estado_efectivo === "por_vencer" ? "text-warning" : "text-ink-2")}>{fechaCorta(s.fecha_limite)}</span>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </motion.div>
    </>
  );
}

/* ───────────── Orden interna ───────────── */

function OrdenInterna({ resumen }: { resumen: ResumenInsumos }) {
  const qc = useQueryClient();
  const acc = useAccesos();
  const { data: recientes, isLoading } = useQuery({ queryKey: ["insumos", "orden-interna"], queryFn: () => api<OrdenInternaReciente[]>("/insumos/orden-interna") });
  const [prod, setProd] = useState<ResumenInsumos["productos"][number] | null>(null);
  const [cantidad, setCantidad] = useState("");
  const [comentario, setComentario] = useState("");
  const cant = Number(cantidad || 0);
  const excede = !!prod && cant > prod.stock;
  const registrar = useMutation({
    mutationFn: () => api<{ stock: number }>("/insumos/orden-interna", { method: "POST", json: { codigo: prod!.codigo, cantidad: cant, comentario: comentario.trim() || null } }),
    onSuccess: (r) => {
      toast.success("Orden interna registrada", { description: `${prod?.codigo} · quedan ${num(r.stock)}` });
      setProd(null);
      setCantidad("");
      setComentario("");
      qc.invalidateQueries({ queryKey: ["insumos"] });
      qc.invalidateQueries({ queryKey: ["stock"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => toast.error(err(e, "No se pudo registrar")),
  });
  const puede = acc.puede("insumos.orden_interna");

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <motion.div {...ap(0)}>
        <Card className="p-5">
          <h3 className="text-[13.5px] font-semibold">Registrar orden interna</h3>
          <p className="mt-0.5 text-[12.5px] text-ink-3">Saca insumos del stock para uso interno. Queda como salida en el historial del producto.</p>
          {!puede ? (
            <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2.5 text-[12.5px] text-ink-2">No tenés permiso para registrar órdenes internas.</p>
          ) : (
            <div className="mt-4 space-y-3.5">
              <div>
                <Etiqueta>Insumo</Etiqueta>
                {prod ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-2.5 py-1.5">
                    <span className="font-mono text-[12px]">{prod.codigo}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{prod.descripcion}</span>
                    <button onClick={() => setProd(null)} className="rounded p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cambiar insumo" title="Cambiar">
                      <Undo2 className="size-3.5" />
                    </button>
                  </div>
                ) : (
                  <BuscadorProducto productos={resumen.productos} onElegir={setProd} placeholder="Buscar insumo" />
                )}
                {prod && (
                  <div className="tnum mt-1.5 text-[12px] text-ink-3">
                    Stock disponible: <span className={cn("font-semibold", prod.stock > 0 ? "text-ink" : "text-critical")}>{num(prod.stock)}</span> {prod.unidad}
                  </div>
                )}
              </div>
              <div className="w-40">
                <Etiqueta htmlFor="oi-cant">Cantidad</Etiqueta>
                <Campo id="oi-cant" inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/\D/g, ""))} className="tnum" />
              </div>
              {excede && (
                <p className="flex items-center gap-1.5 text-[12.5px] text-critical">
                  <TriangleAlert className="size-3.5" /> No hay stock suficiente (hay {num(prod!.stock)}).
                </p>
              )}
              <div>
                <Etiqueta htmlFor="oi-com">Comentario (opcional)</Etiqueta>
                <AreaTexto id="oi-com" value={comentario} onChange={(e) => setComentario(e.target.value)} maxLength={500} rows={2} placeholder="Para qué o para quién" />
              </div>
              <Boton
                variante="primario"
                icono={<ArrowUpFromLine className="size-4" />}
                disabled={!prod || cant <= 0 || excede}
                cargando={registrar.isPending}
                onClick={() => registrar.mutate()}
                className="w-full"
              >
                Registrar salida
              </Boton>
            </div>
          )}
        </Card>
      </motion.div>
      <motion.div {...ap(1)}>
        <Card className="overflow-hidden">
          <CardHeader titulo="Últimas órdenes internas" sub="Las 20 más recientes" className="pb-3" />
          {isLoading ? (
            <div className="p-5">
              <Cargando alto={220} />
            </div>
          ) : !recientes?.length ? (
            <Vacio icono={<ArrowUpFromLine />} titulo="Todavía no hay órdenes internas" />
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                  <th className="px-5 py-2 font-medium">Insumo</th>
                  <th className="px-3 py-2 text-right font-medium">Cantidad</th>
                  <th className="px-5 py-2 font-medium">Quién y cuándo</th>
                </tr>
              </thead>
              <tbody>
                {recientes.map((o) => {
                  const nota = (o.notas ?? "").replace(/^Orden interna( · )?/, "");
                  return (
                    <tr key={o.id} className="border-b border-border last:border-0">
                      <td className="max-w-[320px] px-5 py-2.5">
                        <div className="truncate">{o.descripcion ?? o.codigo}</div>
                        <div className="truncate text-[11.5px] text-ink-3">
                          <span className="font-mono">{o.codigo}</span>
                          {nota ? ` · ${nota}` : ""}
                        </div>
                      </td>
                      <td className="tnum px-3 py-2.5 text-right font-medium">{num(o.cantidad)}</td>
                      <td className="px-5 py-2.5">
                        <div className="text-ink-2">{o.usuario}</div>
                        <div className="text-[11.5px] text-ink-3" title={fechaHora(o.fecha)}>
                          {haceCuanto(o.fecha)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </motion.div>
    </div>
  );
}

/* ───────────── Avisos por categoría (sólo quien configura) ───────────── */

function AvisosCategoria({ resumen }: { resumen: ResumenInsumos }) {
  const qc = useQueryClient();
  const { data: reglas, isLoading } = useQuery({ queryKey: ["insumos", "routing"], queryFn: () => api<Routing[]>("/insumos/routing") });
  const [edit, setEdit] = useState<Routing | "nueva" | null>(null);
  const [f, setF] = useState({ categoria: "", categoria_label: "", gestor_emails: [] as string[], referente_emails: [] as string[], activa: true });
  useEffect(() => {
    if (edit === "nueva") setF({ categoria: "", categoria_label: "", gestor_emails: [], referente_emails: [], activa: true });
    else if (edit) setF({ categoria: edit.categoria, categoria_label: edit.categoria_label, gestor_emails: edit.gestor_emails, referente_emails: edit.referente_emails, activa: edit.activa });
  }, [edit]);
  const guardar = useMutation({
    mutationFn: (cuerpo: typeof f) => api("/insumos/routing", { method: "POST", json: { ...cuerpo, categoria_label: cuerpo.categoria_label.trim() || null } }),
    onSuccess: () => {
      toast.success("Aviso guardado");
      setEdit(null);
      qc.invalidateQueries({ queryKey: ["insumos", "routing"] });
    },
    onError: (e) => toast.error(err(e, "No se pudo guardar")),
  });
  return (
    <motion.div {...ap(0)}>
      <Card className="overflow-hidden">
        <CardHeader
          titulo="Avisos por categoría"
          sub="A quién avisar cuando se pide un insumo de cada categoría. Sólo lo ven quienes configuran Insumos."
          acciones={
            <Boton variante="primario" tamano="sm" icono={<Plus className="size-3.5" />} onClick={() => setEdit("nueva")}>
              Nueva regla
            </Boton>
          }
          className="pb-3"
        />
        {isLoading ? (
          <div className="p-5">
            <Cargando alto={160} />
          </div>
        ) : !reglas?.length ? (
          <Vacio icono={<BellRing />} titulo="No hay reglas de aviso" texto="Creá una para que se avise automáticamente por categoría." />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {reglas.map((r) => (
              <li key={r.id} className={cn("flex items-start gap-4 px-5 py-3.5", !r.activa && "opacity-60")}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium">
                    {r.categoria_label}
                    {r.categoria_label !== r.categoria && <span className="font-mono text-[11.5px] text-ink-3">{r.categoria}</span>}
                    {!r.activa && <Pill>inactiva</Pill>}
                  </div>
                  <div className="mt-1 space-y-0.5 text-[12px] text-ink-2">
                    <div>
                      <span className="text-ink-3">Gestores:</span> {r.gestor_emails.join(", ") || "—"}
                    </div>
                    <div>
                      <span className="text-ink-3">Referentes:</span> {r.referente_emails.join(", ") || "—"}
                    </div>
                  </div>
                </div>
                <Boton tamano="icono-sm" variante="fantasma" aria-label={`Editar ${r.categoria_label}`} onClick={() => setEdit(r)}>
                  <Pencil className="size-3.5" />
                </Boton>
                {r.activa && (
                  <Boton tamano="icono-sm" variante="fantasma" aria-label={`Desactivar ${r.categoria_label}`} title="Desactivar" onClick={() => guardar.mutate({ ...r, activa: false })}>
                    <Power className="size-3.5" />
                  </Boton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialogo
        abierto={!!edit}
        onCerrar={() => setEdit(null)}
        ancho={560}
        titulo={edit === "nueva" ? "Nueva regla de aviso" : "Editar regla de aviso"}
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setEdit(null)}>
              Cancelar
            </Boton>
            <Boton variante="primario" disabled={!f.categoria.trim()} cargando={guardar.isPending} onClick={() => guardar.mutate(f)}>
              Guardar
            </Boton>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Etiqueta htmlFor="rt-cat">Categoría</Etiqueta>
              <Campo id="rt-cat" list="rt-cats" value={f.categoria} disabled={edit !== "nueva"} onChange={(e) => setF((x) => ({ ...x, categoria: e.target.value }))} maxLength={64} />
              <datalist id="rt-cats">
                {resumen.categorias.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <Etiqueta htmlFor="rt-label">Nombre a mostrar</Etiqueta>
              <Campo id="rt-label" value={f.categoria_label} onChange={(e) => setF((x) => ({ ...x, categoria_label: e.target.value }))} maxLength={128} placeholder="Igual que la categoría" />
            </div>
          </div>
          <div>
            <Etiqueta htmlFor="rt-gest">Gestores</Etiqueta>
            <CampoEmails id="rt-gest" valor={f.gestor_emails} onChange={(v) => setF((x) => ({ ...x, gestor_emails: v }))} sugerencias={resumen.usuarios} />
          </div>
          <div>
            <Etiqueta htmlFor="rt-ref">Referentes</Etiqueta>
            <CampoEmails id="rt-ref" valor={f.referente_emails} onChange={(v) => setF((x) => ({ ...x, referente_emails: v }))} sugerencias={resumen.usuarios} />
          </div>
          <label className="flex items-center gap-2.5 text-[13px] text-ink-2">
            <Interruptor activo={f.activa} onChange={(v) => setF((x) => ({ ...x, activa: v }))} etiqueta="Regla activa" />
            Activa
          </label>
        </div>
      </Dialogo>
    </motion.div>
  );
}

/* ───────────── Página ───────────── */

export default function InsumosPagina() {
  const router = useRouter();
  const params = useSearchParams();
  const acc = useAccesos();
  const { data: resumen, error } = useQuery({ queryKey: ["insumos", "resumen"], queryFn: () => api<ResumenInsumos>("/insumos/resumen"), staleTime: 30_000 });
  const { data: sols } = useSolicitudes();

  const tabUrl = params.get("tab");
  const [tab, setTab] = useState<Tab>(esTab(tabUrl) ? tabUrl : "solicitudes");
  const [abierta, setAbierta] = useState<string | null>(params.get("solicitud"));
  const [nueva, setNueva] = useState(params.get("nueva") === "1");
  const [editando, setEditando] = useState<Solicitud | null>(null);

  useEffect(() => {
    const s = params.get("solicitud");
    if (s) setAbierta(s);
    if (params.get("nueva") === "1") setNueva(true);
    const t = params.get("tab");
    if (esTab(t)) setTab(t);
  }, [params]);

  const cambiarTab = (t: Tab) => {
    setTab(t);
    router.replace(t === "solicitudes" ? "/insumos" : `/insumos?tab=${t}`, { scroll: false });
  };
  const cerrarDetalle = () => {
    setAbierta(null);
    if (params.get("solicitud")) router.replace(tab === "solicitudes" ? "/insumos" : `/insumos?tab=${tab}`, { scroll: false });
  };

  const configura = acc.puede("insumos.configurar");
  const pendientes = (sols ?? []).filter((s) => s.estado === "pendiente");
  const itemsPendientes = pendientes.reduce((t, s) => t + s.items.length, 0);

  if (error)
    return (
      <Pagina>
        <Encabezado titulo="Insumos" />
        <Card className="mx-8">
          <Vacio icono={<TriangleAlert />} titulo="No se pudo cargar Insumos" texto={err(error, "")} />
        </Card>
      </Pagina>
    );

  return (
    <Pagina>
      <Encabezado
        titulo="Insumos"
        sub="Solicitudes de insumos, órdenes internas y aprobaciones. Todo en dólares."
        acciones={
          acc.puede("insumos.crear") && (
            <Boton variante="primario" icono={<Plus className="size-4" />} onClick={() => setNueva(true)} disabled={!resumen}>
              Nueva solicitud
            </Boton>
          )
        }
      >
        <div className="mt-5 overflow-x-auto">
          <Segmentado
            opciones={[
              { valor: "solicitudes" as const, label: "Solicitud de insumos" },
              { valor: "orden" as const, label: "Orden interna" },
              { valor: "pendientes" as const, label: "Pendientes de aprobación", contador: itemsPendientes || undefined },
              { valor: "analisis" as const, label: "Análisis de insumos" },
              ...(configura ? [{ valor: "avisos" as const, label: "Avisos por categoría" }] : []),
            ]}
            valor={tab === "avisos" && !configura ? "solicitudes" : tab}
            onChange={cambiarTab}
          />
        </div>
      </Encabezado>

      <div className="px-8">
        {tab === "solicitudes" && <Solicitudes onAbrir={setAbierta} />}
        {tab === "pendientes" && <Pendientes onAbrir={setAbierta} />}
        {tab === "orden" && (resumen ? <OrdenInterna resumen={resumen} /> : <Cargando alto={300} />)}
        {tab === "analisis" && <PanelAnalisis />}
        {tab === "avisos" && configura && (resumen ? <AvisosCategoria resumen={resumen} /> : <Cargando alto={200} />)}
      </div>

      {resumen && (
        <FormSolicitud
          abierto={nueva || !!editando}
          editando={editando}
          resumen={resumen}
          onCerrar={() => {
            setNueva(false);
            setEditando(null);
            if (params.get("nueva")) router.replace("/insumos", { scroll: false });
          }}
        />
      )}
      <DetalleSolicitud
        id={abierta}
        onCerrar={cerrarDetalle}
        onEditar={(s) => {
          setAbierta(null);
          setEditando(s);
        }}
      />
    </Pagina>
  );
}
