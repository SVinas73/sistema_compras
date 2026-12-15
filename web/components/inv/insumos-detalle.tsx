"use client";
// Detalle de una solicitud: datos, insumos, cambios de estado y recepción.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Ban,
  CalendarClock,
  Check,
  CheckCheck,
  CircleCheck,
  Download,
  PackageCheck,
  Pencil,
  ShieldAlert,
  ShoppingBag,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAccesos } from "@/lib/hooks";
import { ESTADO_LABEL, TRANSICIONES, aUsd, leerNumero, type EstadoSolicitud, type Moneda, type Solicitud } from "@/lib/inv";
import { fechaCorta, fechaHora, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Hoja } from "@/components/ui/dialogo";
import { Boton } from "@/components/ui/button";
import { Pill } from "@/components/ui/badges";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { AreaTexto } from "@/components/ui/selector";
import { Cargando } from "@/components/ui/vacio";
import { CampoMonto, tonoEstado } from "./monto";

const ACCION: Record<EstadoSolicitud, { label: string; icono: typeof Check; variante: "primario" | "secundario" | "peligro" }> = {
  en_gestion: { label: "Aprobar", icono: Check, variante: "primario" },
  comprada: { label: "Marcar comprada", icono: ShoppingBag, variante: "primario" },
  recibida: { label: "Recibir", icono: PackageCheck, variante: "primario" },
  cerrada: { label: "Cerrar", icono: CheckCheck, variante: "primario" },
  cancelada: { label: "Cancelar solicitud", icono: Ban, variante: "secundario" },
  pendiente: { label: "Pendiente", icono: Check, variante: "secundario" },
};

export function PillEstado({ s }: { s: Pick<Solicitud, "estado_efectivo" | "estado_label" | "dias_para_limite"> }) {
  return (
    <Pill tono={tonoEstado(s.estado_efectivo)}>
      {s.estado_efectivo === "vencida" || s.estado_efectivo === "por_vencer" ? <CalendarClock className="size-3" /> : null}
      {s.estado_label}
    </Pill>
  );
}

function Dato({ l, children }: { l: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] text-ink-3">{l}</div>
      <div className="mt-0.5 truncate text-[13px] text-ink">{children || <span className="text-ink-3">—</span>}</div>
    </div>
  );
}

interface Recepcion {
  item_id: number;
  cantidad: string;
  costo: string;
  moneda: Moneda;
}

const hoyUy = () => {
  const d = new Date(Date.now() - 3 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
};

export function DetalleSolicitud({ id, onCerrar, onEditar }: { id: string | null; onCerrar: () => void; onEditar: (s: Solicitud) => void }) {
  const qc = useQueryClient();
  const acc = useAccesos();
  const { data, isLoading } = useQuery({
    queryKey: ["insumos", "solicitud", id],
    queryFn: () => api<{ solicitud: Solicitud }>(`/insumos/solicitudes/${id}`),
    enabled: !!id,
  });
  const s = data?.solicitud;
  const [destino, setDestino] = useState<EstadoSolicitud | null>(null);
  const [motivo, setMotivo] = useState("");
  const [fechaIngreso, setFechaIngreso] = useState(hoyUy());
  const [recep, setRecep] = useState<Recepcion[]>([]);

  useEffect(() => {
    setDestino(null);
    setMotivo("");
  }, [id]);
  useEffect(() => {
    if (destino === "recibida" && s) {
      setFechaIngreso(hoyUy());
      setRecep(
        s.items.map((it) => ({
          item_id: it.id,
          cantidad: String(it.cantidad_recibida ?? Math.round(it.cantidad)),
          costo: it.costo_estimado ? String(Math.round(it.costo_estimado * 100) / 100).replace(".", ",") : "",
          moneda: "USD",
        })),
      );
    }
  }, [destino, s]);

  const cambiar = useMutation({
    mutationFn: () =>
      api(`/insumos/solicitudes/${id}/estado`, {
        method: "PATCH",
        json: {
          estado: destino,
          motivo: motivo.trim() || null,
          ...(destino === "recibida"
            ? {
                fecha_ingreso: fechaIngreso || null,
                items_recibidos: recep.map((r) => ({
                  item_id: r.item_id,
                  cantidad_recibida: leerNumero(r.cantidad) ?? 0,
                  costo_unitario: leerNumero(r.costo),
                  moneda: r.moneda,
                })),
              }
            : {}),
        },
      }),
    onSuccess: () => {
      toast.success(`${s?.numero}: ${ESTADO_LABEL[destino!]}`);
      setDestino(null);
      setMotivo("");
      qc.invalidateQueries({ queryKey: ["insumos"] });
      qc.invalidateQueries({ queryKey: ["stock"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo cambiar el estado"),
  });

  const gestiona = acc.puede("insumos.gestionar");
  const bloqueaAprobar = !!s && s.proveedor_restringido && !acc.puede("insumos.aprobar_restringidos");
  const siguientes = s ? TRANSICIONES[s.estado] : [];
  const recepInvalida =
    destino === "recibida" &&
    recep.some((r) => {
      const q = leerNumero(r.cantidad);
      return q == null || q < 0 || !Number.isInteger(q);
    });
  const totalRecep = recep.reduce((t, r) => {
    const c = leerNumero(r.costo);
    const q = leerNumero(r.cantidad);
    return t + (c && q ? aUsd(c, r.moneda) * q : 0);
  }, 0);

  return (
    <Hoja abierto={!!id} onCerrar={onCerrar} etiqueta={`Solicitud ${s?.numero ?? ""}`} ancho={780}>
      <header className="flex items-start gap-4 border-b border-border bg-surface px-6 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-[15px] font-semibold tracking-[-0.01em]">{s?.numero ?? "…"}</h2>
            {s && <PillEstado s={s} />}
            {s?.proveedor_restringido && (
              <Pill tono="aviso">
                <ShieldAlert className="size-3" /> Aprobación restringida
              </Pill>
            )}
          </div>
          <div className="mt-0.5 text-[13px] text-ink-2">
            {s ? (
              <>
                {s.proveedor_label} · {s.items.length} {s.items.length === 1 ? "insumo" : "insumos"}
                {s.costo_estimado_total > 0 && <> · estimado {usd(s.costo_estimado_total, true)}</>}
              </>
            ) : (
              "…"
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {s && s.estado === "pendiente" && acc.puede("insumos.editar") && (
            <Boton tamano="sm" icono={<Pencil className="size-3.5" />} onClick={() => onEditar(s)}>
              Editar
            </Boton>
          )}
          {s && (
            <Boton tamano="sm" icono={<Download className="size-3.5" />} onClick={() => (window.location.href = `/api/insumos/solicitudes/${s.id}/pdf`)}>
              PDF
            </Boton>
          )}
          <button onClick={onCerrar} className="rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Cerrar">
            <X className="size-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {isLoading || !s ? (
          <Cargando alto={360} />
        ) : (
          <>
            <div className="card grid grid-cols-2 gap-x-5 gap-y-3.5 p-4 sm:grid-cols-4">
              <Dato l="Solicitado por">{s.solicitado_por}</Dato>
              <Dato l="Fecha">{fechaHora(s.fecha_solicitud)}</Dato>
              <Dato l="Fecha límite">
                {s.fecha_limite ? (
                  <span className={cn(s.estado_efectivo === "vencida" && "text-critical", s.estado_efectivo === "por_vencer" && "text-warning")}>
                    {fechaCorta(s.fecha_limite)}
                    {s.dias_para_limite != null && ["pendiente", "en_gestion", "comprada"].includes(s.estado) && (
                      <span className="text-ink-3">
                        {" "}
                        · {s.dias_para_limite < 0 ? `venció hace ${-s.dias_para_limite} d` : s.dias_para_limite === 0 ? "vence hoy" : `faltan ${s.dias_para_limite} d`}
                      </span>
                    )}
                  </span>
                ) : null}
              </Dato>
              <Dato l="Categoría">{s.categoria}</Dato>
              <Dato l="Proveedor">{s.proveedor_label}</Dato>
              <Dato l="Aprobado por">{s.gestor_asignado}</Dato>
              <Dato l="Ingreso">{s.fecha_ingreso ? fechaCorta(s.fecha_ingreso) : null}</Dato>
              <Dato l="Última modificación">{s.modificado_por ? `${fechaHora(s.modificado_at)} · ${s.modificado_por}` : null}</Dato>
            </div>

            {(s.observaciones || s.estado_motivo) && (
              <div className="space-y-2">
                {s.observaciones && (
                  <div className="rounded-xl border border-border bg-surface-2 px-4 py-3">
                    <div className="text-[11.5px] font-medium text-ink-3">Observaciones</div>
                    <p className="mt-0.5 whitespace-pre-line text-[13px] text-ink">{s.observaciones}</p>
                  </div>
                )}
                {s.estado_motivo && (
                  <div className="rounded-xl border border-border bg-surface-2 px-4 py-3">
                    <div className="text-[11.5px] font-medium text-ink-3">Nota del último cambio de estado</div>
                    <p className="mt-0.5 whitespace-pre-line text-[13px] text-ink">{s.estado_motivo}</p>
                  </div>
                )}
              </div>
            )}

            <div className="card overflow-hidden">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-[11px] text-ink-3">
                    <th className="px-4 py-2 font-medium">Insumo</th>
                    <th className="px-3 py-2 text-right font-medium">Pedido</th>
                    <th className="px-3 py-2 text-right font-medium">Recibido</th>
                    <th className="px-4 py-2 text-right font-medium">Costo est.</th>
                  </tr>
                </thead>
                <tbody>
                  {s.items.map((it) => (
                    <tr key={it.id} className="border-b border-border align-top last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          {(it.producto_codigo || it.nuevo_codigo) && <span className="font-mono text-[11.5px] text-ink-2">{it.producto_codigo || it.nuevo_codigo}</span>}
                          {it.es_nuevo && <Pill tono="acento" className="py-0 text-[10.5px]">nuevo</Pill>}
                        </div>
                        <div className="text-ink">{it.descripcion}</div>
                        {it.observaciones && <div className="text-[11.5px] text-ink-3">{it.observaciones}</div>}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">
                        {num(it.cantidad, 3)} <span className="text-ink-3">{it.unidad}</span>
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">{it.cantidad_recibida != null ? num(it.cantidad_recibida, 3) : <span className="text-ink-3">—</span>}</td>
                      <td className="tnum whitespace-nowrap px-4 py-2.5 text-right">{it.costo_estimado != null ? usd(it.costo_estimado, true) : <span className="text-ink-3">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {gestiona && siguientes.length > 0 && (
              <div className="card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mr-1 text-[12.5px] font-medium text-ink-2">Pasar a</span>
                  {siguientes.map((e) => {
                    const A = ACCION[e];
                    const bloqueado = e === "en_gestion" && bloqueaAprobar;
                    return (
                      <Boton
                        key={e}
                        tamano="sm"
                        variante={destino === e ? "primario" : A.variante === "primario" ? "secundario" : "fantasma"}
                        icono={<A.icono className="size-3.5" />}
                        disabled={bloqueado}
                        title={bloqueado ? `Sólo los aprobadores autorizados aprueban compras a ${s.proveedor_label}` : undefined}
                        onClick={() => setDestino((d) => (d === e ? null : e))}
                        className={cn(e === "cancelada" && destino !== e && "text-critical hover:bg-critical-wash hover:text-critical")}
                      >
                        {A.label}
                      </Boton>
                    );
                  })}
                </div>
                {bloqueaAprobar && s.estado === "pendiente" && (
                  <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
                    <ShieldAlert className="size-3.5 text-warning" /> Las compras a {s.proveedor_label} las aprueban sólo los aprobadores autorizados.
                  </p>
                )}

                {destino && (
                  <div className="mt-4 space-y-3.5 border-t border-border pt-4">
                    {destino === "recibida" && (
                      <>
                        <div className="w-48">
                          <Etiqueta htmlFor="rc-fecha">Fecha de ingreso</Etiqueta>
                          <Campo id="rc-fecha" type="date" value={fechaIngreso} onChange={(e) => setFechaIngreso(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                          <div className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,210px)] gap-2 px-1 text-[11px] font-medium text-ink-3">
                            <span>Insumo</span>
                            <span className="text-right">Recibido</span>
                            <span>Costo unitario real</span>
                          </div>
                          {s.items.map((it) => {
                            const r = recep.find((x) => x.item_id === it.id);
                            if (!r) return null;
                            const upd = (c: Partial<Recepcion>) => setRecep((xs) => xs.map((x) => (x.item_id === it.id ? { ...x, ...c } : x)));
                            return (
                              <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,210px)] items-start gap-2 rounded-lg bg-surface-2 p-2">
                                <div className="min-w-0 pt-1">
                                  <div className="truncate text-[12.5px] text-ink">{it.descripcion}</div>
                                  <div className="tnum text-[11px] text-ink-3">
                                    pedido {num(it.cantidad, 3)} {it.unidad}
                                  </div>
                                </div>
                                <Campo value={r.cantidad} onChange={(e) => upd({ cantidad: e.target.value.replace(/[^\d]/g, "") })} inputMode="numeric" className="tnum" aria-label={`Recibido de ${it.descripcion}`} />
                                <CampoMonto valor={r.costo} moneda={r.moneda} onValor={(v) => upd({ costo: v })} onMoneda={(m) => upd({ moneda: m })} />
                              </div>
                            );
                          })}
                        </div>
                        <p className="text-[12px] text-ink-3">
                          Al recibir se suma el stock (una sola vez), se crea el lote y se recalcula el costo promedio. Los artículos nuevos se dan de alta. Recibido en 0 no suma
                          nada.
                          {totalRecep > 0 && (
                            <>
                              {" "}
                              Total: <span className="tnum font-medium text-ink">{usd(totalRecep, true)}</span>.
                            </>
                          )}
                        </p>
                      </>
                    )}
                    <div>
                      <Etiqueta htmlFor="rc-motivo">{destino === "cancelada" ? "Motivo (opcional)" : "Nota (opcional)"}</Etiqueta>
                      <AreaTexto id="rc-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={2000} rows={2} />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Boton variante="fantasma" onClick={() => setDestino(null)}>
                        Volver
                      </Boton>
                      <Boton
                        variante={destino === "cancelada" ? "peligro" : "primario"}
                        icono={<CircleCheck className="size-4" />}
                        disabled={recepInvalida}
                        cargando={cambiar.isPending}
                        onClick={() => cambiar.mutate()}
                      >
                        Confirmar: {ESTADO_LABEL[destino]}
                      </Boton>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Hoja>
  );
}
