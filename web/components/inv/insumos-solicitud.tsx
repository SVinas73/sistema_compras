"use client";
// Nueva solicitud de insumos (y edición mientras está pendiente).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, PackagePlus, Plus, ShieldAlert, Trash2, Undo2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { aUsd, leerNumero, type Moneda, type ResumenInsumos, type Solicitud } from "@/lib/inv";
import { num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { AreaTexto, Selector } from "@/components/ui/selector";
import { CampoMonto } from "./monto";
import { BuscadorProducto, CampoEmails } from "./entradas";

const UNIDADES = ["unidad", "caja", "paquete", "pack", "par", "rollo", "metro", "litro", "kg", "bolsa", "resma", "juego"];

interface ItemForm {
  key: string;
  id?: number;
  producto_codigo: string;
  descripcion: string;
  stock: number | null;
  categoria: string | null;
  cantidad: string;
  unidad: string;
  costo: string;
  moneda: Moneda;
  observaciones: string;
  es_nuevo: boolean;
  nuevo_codigo: string;
  nuevo_categoria: string;
  nuevo_stock_minimo: string;
}

let n = 0;
const itemVacio = (): ItemForm => ({
  key: `i${++n}`,
  producto_codigo: "",
  descripcion: "",
  stock: null,
  categoria: null,
  cantidad: "1",
  unidad: "unidad",
  costo: "",
  moneda: "UYU",
  observaciones: "",
  es_nuevo: false,
  nuevo_codigo: "",
  nuevo_categoria: "",
  nuevo_stock_minimo: "",
});

const aTexto = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v * 10000) / 10000).replace(".", ","));

export function FormSolicitud({
  abierto,
  onCerrar,
  resumen,
  editando,
}: {
  abierto: boolean;
  onCerrar: () => void;
  resumen: ResumenInsumos;
  editando?: Solicitud | null;
}) {
  const qc = useQueryClient();
  const [proveedor, setProveedor] = useState("");
  const [proveedorNombre, setProveedorNombre] = useState("");
  const [fechaLimite, setFechaLimite] = useState("");
  const [emails, setEmails] = useState<string[]>([]);
  const [observaciones, setObservaciones] = useState("");
  const [items, setItems] = useState<ItemForm[]>([itemVacio()]);

  const porCodigo = useMemo(() => new Map(resumen.productos.map((p) => [p.codigo, p])), [resumen.productos]);

  useEffect(() => {
    if (!abierto) return;
    if (editando) {
      setProveedor(editando.proveedor ?? "");
      setProveedorNombre(editando.proveedor_nombre ?? "");
      setFechaLimite(editando.fecha_limite ?? "");
      setObservaciones(editando.observaciones ?? "");
      setEmails([]);
      setItems(
        editando.items.map((it) => {
          const p = it.producto_codigo ? porCodigo.get(it.producto_codigo) : undefined;
          return {
            ...itemVacio(),
            id: it.id,
            producto_codigo: it.producto_codigo ?? "",
            descripcion: it.descripcion,
            stock: p?.stock ?? null,
            categoria: p?.categoria ?? null,
            cantidad: aTexto(it.cantidad),
            unidad: it.unidad || "unidad",
            costo: aTexto(it.costo_estimado),
            moneda: "USD",
            observaciones: it.observaciones ?? "",
            es_nuevo: it.es_nuevo,
            nuevo_codigo: it.nuevo_codigo ?? "",
            nuevo_categoria: it.nuevo_categoria ?? "",
            nuevo_stock_minimo: it.nuevo_stock_minimo != null ? String(it.nuevo_stock_minimo) : "",
          };
        }),
      );
    } else {
      setProveedor("");
      setProveedorNombre("");
      setFechaLimite("");
      setEmails([]);
      setObservaciones("");
      setItems([itemVacio()]);
    }
  }, [abierto, editando, porCodigo]);

  const set = (key: string, cambio: Partial<ItemForm>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...cambio } : x)));

  const restringido = resumen.restringidos.includes(proveedor);
  const total = items.reduce((s, it) => {
    const c = leerNumero(it.costo);
    const q = leerNumero(it.cantidad);
    return s + (c && q ? aUsd(c, it.moneda) * q : 0);
  }, 0);

  const problema = (() => {
    if (!proveedor && !editando) return "Elegí un proveedor";
    if (proveedor === "OTRO" && !proveedorNombre.trim()) return "Indicá el nombre del proveedor";
    if (!items.length) return "Agregá al menos un insumo";
    for (const it of items) {
      if (!it.descripcion.trim()) return "Todos los insumos necesitan producto o descripción";
      const q = leerNumero(it.cantidad);
      if (!q || q <= 0) return "Las cantidades deben ser mayores que cero";
    }
    return null;
  })();

  const cuerpoItem = (it: ItemForm) => ({
    producto_codigo: it.es_nuevo ? null : it.producto_codigo.trim() || null,
    descripcion: it.descripcion.trim(),
    cantidad: leerNumero(it.cantidad),
    unidad: it.unidad,
    observaciones: it.observaciones.trim() || null,
    costo_estimado: leerNumero(it.costo),
    moneda: it.moneda,
    es_nuevo: it.es_nuevo,
    nuevo_codigo: it.es_nuevo ? it.nuevo_codigo.trim() || null : null,
    nuevo_stock_minimo: it.es_nuevo && it.nuevo_stock_minimo ? Number(it.nuevo_stock_minimo) : null,
    nuevo_categoria: it.es_nuevo ? it.nuevo_categoria.trim() || null : null,
  });
  // Como en Vanguard: la categoría es la del primer producto elegido; si no hay, «insumos».
  const categoria = items.find((i) => !i.es_nuevo && i.producto_codigo && i.categoria)?.categoria || editando?.categoria || "insumos";

  const guardar = useMutation({
    mutationFn: () =>
      editando
        ? api(`/insumos/solicitudes/${editando.id}`, {
            method: "PUT",
            json: {
              categoria,
              proveedor: proveedor || null,
              proveedor_nombre: proveedor === "OTRO" ? proveedorNombre.trim() || null : null,
              fecha_limite: fechaLimite || null,
              observaciones: observaciones.trim() || null,
              items: items.filter((i) => i.id != null).map((i) => ({ id: i.id, ...cuerpoItem(i) })),
            },
          })
        : api<{ solicitud: Solicitud; aviso: string | null; destinatarios_notificados: number }>("/insumos/solicitudes", {
            method: "POST",
            json: {
              categoria,
              proveedor: proveedor || null,
              proveedor_nombre: proveedor === "OTRO" ? proveedorNombre.trim() || null : null,
              fecha_limite: fechaLimite || null,
              observaciones: observaciones.trim() || null,
              emails_notificar: emails,
              items: items.map(cuerpoItem),
            },
          }),
    onSuccess: (r) => {
      if (editando) toast.success("Solicitud actualizada", { description: editando.numero });
      else {
        const res = r as { solicitud: Solicitud; aviso: string | null; destinatarios_notificados: number };
        toast.success(`Solicitud ${res.solicitud.numero} creada`, {
          description: res.aviso ?? `Se avisó a ${num(res.destinatarios_notificados)} ${res.destinatarios_notificados === 1 ? "persona" : "personas"} por email.`,
        });
      }
      qc.invalidateQueries({ queryKey: ["insumos"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
      onCerrar();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo guardar la solicitud"),
  });

  const hoy = new Date().toISOString().slice(0, 10);

  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={860}
      titulo={editando ? `Editar ${editando.numero}` : "Nueva solicitud de insumos"}
      descripcion={editando ? "Sólo se puede editar antes de aprobarla." : "Los costos se pueden cargar en pesos: al guardar se pasan a dólares (÷ 40)."}
      pie={
        <div className="flex w-full items-center gap-3">
          <div className="tnum mr-auto text-[12.5px] text-ink-2">
            {total > 0 && (
              <>
                Costo estimado <span className="font-semibold text-ink">{usd(total, true)}</span>
              </>
            )}
          </div>
          {problema && <span className="hidden text-[12px] text-ink-3 sm:inline">{problema}</span>}
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="primario" icono={<Check className="size-4" />} disabled={!!problema} cargando={guardar.isPending} onClick={() => guardar.mutate()}>
            {editando ? "Guardar cambios" : "Crear solicitud"}
          </Boton>
        </div>
      }
    >
      <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className={cn(proveedor === "OTRO" ? "" : "sm:col-span-2")}>
            <Etiqueta htmlFor="si-prov">Proveedor</Etiqueta>
            <Selector id="si-prov" data-autofoco value={proveedor} onChange={(e) => setProveedor(e.target.value)}>
              <option value="">{editando ? "Sin proveedor" : "Elegí un proveedor…"}</option>
              {resumen.proveedores.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Selector>
          </div>
          {proveedor === "OTRO" && (
            <div>
              <Etiqueta htmlFor="si-provn">Nombre del proveedor</Etiqueta>
              <Campo id="si-provn" value={proveedorNombre} onChange={(e) => setProveedorNombre(e.target.value)} maxLength={128} />
            </div>
          )}
          <div>
            <Etiqueta htmlFor="si-lim">Fecha límite (opcional)</Etiqueta>
            <Campo id="si-lim" type="date" min={editando ? undefined : hoy} value={fechaLimite} onChange={(e) => setFechaLimite(e.target.value)} />
          </div>
        </div>
        {restringido && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-wash px-3 py-2 text-[12.5px] text-ink">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
            Las compras a este proveedor sólo las aprueban los aprobadores autorizados.
          </div>
        )}
        {!editando && (
          <div>
            <Etiqueta htmlFor="si-emails">Avisar por email a</Etiqueta>
            <CampoEmails id="si-emails" valor={emails} onChange={setEmails} sugerencias={resumen.usuarios} />
            <p className="mt-1 text-[11.5px] text-ink-3">Reciben el aviso por email y en la campana. Si no ponés a nadie, la solicitud queda pendiente igual.</p>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold">Insumos</h3>
            {!editando && (
              <Boton tamano="sm" icono={<Plus className="size-3.5" />} onClick={() => setItems((xs) => [...xs, itemVacio()])} disabled={items.length >= 100}>
                Agregar insumo
              </Boton>
            )}
          </div>
          <ol className="space-y-2.5">
            {items.map((it, idx) => (
              <li key={it.key} className="rounded-xl border border-border bg-surface-2 p-3">
                <div className="flex items-start gap-2.5">
                  <span className="tnum mt-1 grid size-5 shrink-0 place-items-center rounded-md bg-surface-3 text-[11px] font-semibold text-ink-2">{idx + 1}</span>
                  <div className="min-w-0 flex-1 space-y-2.5">
                    {it.es_nuevo ? (
                      <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
                        <Campo value={it.descripcion} onChange={(e) => set(it.key, { descripcion: e.target.value })} placeholder="Descripción del artículo nuevo" maxLength={500} aria-label="Descripción del artículo nuevo" />
                        <Campo value={it.nuevo_codigo} onChange={(e) => set(it.key, { nuevo_codigo: e.target.value.toUpperCase() })} placeholder="Código (opcional)" maxLength={64} className="font-mono" aria-label="Código nuevo" />
                        <Campo value={it.nuevo_categoria} onChange={(e) => set(it.key, { nuevo_categoria: e.target.value })} placeholder="Categoría (opcional)" maxLength={64} list="si-cats" aria-label="Categoría" />
                        <Campo
                          value={it.nuevo_stock_minimo}
                          onChange={(e) => set(it.key, { nuevo_stock_minimo: e.target.value.replace(/\D/g, "") })}
                          placeholder="Stock mínimo"
                          inputMode="numeric"
                          aria-label="Stock mínimo"
                        />
                      </div>
                    ) : it.producto_codigo ? (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5">
                        <span className="font-mono text-[12px] text-ink">{it.producto_codigo}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px]">{it.descripcion}</span>
                        {it.stock != null && <span className={cn("tnum shrink-0 text-[11.5px]", it.stock > 0 ? "text-ink-3" : "text-critical")}>stock {num(it.stock)}</span>}
                        <button
                          type="button"
                          onClick={() => set(it.key, { producto_codigo: "", descripcion: "", stock: null, categoria: null })}
                          className="rounded p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
                          aria-label="Cambiar producto"
                          title="Cambiar producto"
                        >
                          <Undo2 className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <BuscadorProducto
                        productos={resumen.productos}
                        placeholder="Buscar insumo por código o descripción"
                        onElegir={(p) =>
                          set(it.key, {
                            producto_codigo: p.codigo,
                            descripcion: p.descripcion,
                            stock: p.stock,
                            categoria: p.categoria,
                            unidad: p.unidad || it.unidad,
                            costo: it.costo || (p.costo_promedio ? aTexto(p.costo_promedio) : ""),
                            moneda: it.costo ? it.moneda : p.costo_promedio ? "USD" : it.moneda,
                          })
                        }
                      />
                    )}
                    <div className="grid gap-2 sm:grid-cols-[96px_120px_minmax(0,1fr)]">
                      <Campo
                        value={it.cantidad}
                        onChange={(e) => set(it.key, { cantidad: e.target.value.replace(/[^\d.,]/g, "") })}
                        inputMode="decimal"
                        aria-label="Cantidad"
                        placeholder="Cant."
                        className="tnum"
                      />
                      <Selector value={it.unidad} onChange={(e) => set(it.key, { unidad: e.target.value })} aria-label="Unidad">
                        {[...new Set([...UNIDADES, it.unidad])].map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </Selector>
                      <CampoMonto valor={it.costo} moneda={it.moneda} onValor={(v) => set(it.key, { costo: v })} onMoneda={(m) => set(it.key, { moneda: m })} placeholder="Costo unitario estimado" />
                    </div>
                    <Campo value={it.observaciones} onChange={(e) => set(it.key, { observaciones: e.target.value })} placeholder="Observaciones del insumo (opcional)" maxLength={500} aria-label="Observaciones del insumo" />
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    {!editando && (
                      <Boton
                        tamano="icono-sm"
                        variante="fantasma"
                        aria-label={it.es_nuevo ? "Elegir un producto existente" : "Es un artículo nuevo"}
                        title={it.es_nuevo ? "Elegir un producto existente" : "Es un artículo nuevo (no está en stock)"}
                        onClick={() => set(it.key, { es_nuevo: !it.es_nuevo, producto_codigo: "", descripcion: "", stock: null, categoria: null })}
                        className={cn(it.es_nuevo && "bg-accent-wash text-ink")}
                      >
                        <PackagePlus className="size-3.5" />
                      </Boton>
                    )}
                    {!editando && items.length > 1 && (
                      <Boton tamano="icono-sm" variante="fantasma" aria-label={`Quitar insumo ${idx + 1}`} title="Quitar" onClick={() => setItems((xs) => xs.filter((x) => x.key !== it.key))}>
                        <Trash2 className="size-3.5" />
                      </Boton>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <datalist id="si-cats">
            {resumen.categorias.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div>
          <Etiqueta htmlFor="si-obs">Observaciones generales (opcional)</Etiqueta>
          <AreaTexto id="si-obs" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} maxLength={2000} rows={2} />
        </div>
      </div>
    </Dialogo>
  );
}
