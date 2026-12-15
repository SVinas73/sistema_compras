"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  Download,
  History,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Tag,
  Trash2,
  TriangleAlert,
  Upload,
  Warehouse,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAccesos, useDebounce } from "@/lib/hooks";
import type { ProductoStock, ResumenStock } from "@/lib/inv";
import { cuenta, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Campo } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { Pill } from "@/components/ui/badges";
import { Segmentado } from "@/components/ui/segmentado";
import { Selector } from "@/components/ui/selector";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Almacenes, EditarProducto, Importar, Masivo, Movimiento, NuevoProducto } from "@/components/inv/stock-dialogos";
import { HistorialStock } from "@/components/inv/stock-historial";

const ap = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: 0.04 * i, ease: [0.16, 1, 0.3, 1] as const },
});
const PASO = 100;
const SIN_ALMACEN = "__sin_almacen__";

function MenuFila({ p, puede, onAccion }: { p: ProductoStock; puede: (x: string) => boolean; onAccion: (a: "editar" | "borrar") => void }) {
  const [abierto, setAbierto] = useState(false);
  if (!puede("stock.editar") && !puede("stock.borrar")) return null;
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setAbierto(false)}>
      <Boton tamano="icono-sm" variante="fantasma" aria-label={`Más acciones para ${p.codigo}`} aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}>
        <MoreHorizontal className="size-4" />
      </Boton>
      {abierto && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-40 rounded-xl border border-border bg-surface p-1 shadow-pop">
          {puede("stock.editar") && (
            <button
              role="menuitem"
              onClick={() => {
                setAbierto(false);
                onAccion("editar");
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] text-ink-2 hover:bg-surface-3 hover:text-ink"
            >
              <Pencil className="size-3.5" /> Editar
            </button>
          )}
          {puede("stock.borrar") && (
            <button
              role="menuitem"
              onClick={() => {
                setAbierto(false);
                onAccion("borrar");
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] text-critical hover:bg-critical-wash"
            >
              <Trash2 className="size-3.5" /> Eliminar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function StockPagina() {
  const qc = useQueryClient();
  const params = useSearchParams();
  const acc = useAccesos();
  const { data: r, isLoading, error } = useQuery({ queryKey: ["stock", "resumen"], queryFn: () => api<ResumenStock>("/stock/resumen"), refetchInterval: 60_000 });

  const [q, setQ] = useState("");
  const qd = useDebounce(q.trim().toLowerCase(), 150);
  const [categoria, setCategoria] = useState("");
  const [almacen, setAlmacen] = useState<string>("todos");
  const [soloCriticos, setSoloCriticos] = useState(params.get("criticos") === "1");
  const [limite, setLimite] = useState(PASO);
  const [sel, setSel] = useState<Set<string>>(new Set());

  const [nuevo, setNuevo] = useState(false);
  const [importar, setImportar] = useState(false);
  const [almacenes, setAlmacenes] = useState(false);
  const [editar, setEditar] = useState<ProductoStock | null>(null);
  const [borrar, setBorrar] = useState<ProductoStock | null>(null);
  const [mov, setMov] = useState<{ p: ProductoStock; tipo: "entrada" | "salida" } | null>(null);
  const [historial, setHistorial] = useState<string | null>(null);
  const [masivo, setMasivo] = useState<"categoria" | "stock_minimo" | null>(null);

  useEffect(() => {
    if (params.get("criticos") === "1") setSoloCriticos(true);
  }, [params]);
  useEffect(() => setLimite(PASO), [qd, categoria, almacen, soloCriticos]);

  const puede = acc.puede;
  const productos = useMemo(() => r?.productos ?? [], [r]);
  const filtrados = useMemo(
    () =>
      productos.filter(
        (p) =>
          (!qd || p.codigo.toLowerCase().includes(qd) || p.descripcion.toLowerCase().includes(qd)) &&
          (!categoria || p.categoria === categoria) &&
          (almacen === "todos" || (almacen === SIN_ALMACEN ? !p.almacen_id : p.almacen_id === almacen)) &&
          (!soloCriticos || p.critico),
      ),
    [productos, qd, categoria, almacen, soloCriticos],
  );
  const visibles = filtrados.slice(0, limite);
  const cats = useMemo(() => [...new Set(productos.map((p) => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")), [productos]);

  const quitar = useMutation({
    mutationFn: (p: ProductoStock) => api(`/stock/productos/${encodeURIComponent(p.codigo)}`, { method: "DELETE" }),
    onSuccess: (_, p) => {
      toast.success("Producto eliminado", { description: p.codigo });
      setBorrar(null);
      qc.invalidateQueries({ queryKey: ["stock"] });
      qc.invalidateQueries({ queryKey: ["avisos"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo eliminar"),
  });

  const seleccionables = puede("stock.editar");
  const todosVisiblesSel = visibles.length > 0 && visibles.every((p) => sel.has(p.codigo));
  const alternarTodos = () =>
    setSel((s) => {
      const n = new Set(s);
      if (todosVisiblesSel) visibles.forEach((p) => n.delete(p.codigo));
      else visibles.forEach((p) => n.add(p.codigo));
      return n;
    });
  const alternar = (c: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });

  const almacenesActivos = r?.almacenes ?? [];
  const porAlmacen = r?.valuacion.por_almacen ?? [];

  if (error)
    return (
      <Pagina>
        <Encabezado titulo="Stock" />
        <Card className="mx-8">
          <Vacio icono={<TriangleAlert />} titulo="No se pudo cargar el stock" texto={error instanceof ApiError ? error.message : undefined} />
        </Card>
      </Pagina>
    );

  return (
    <Pagina>
      <Encabezado
        titulo="Stock"
        sub="Productos, almacenes y movimientos. Todos los importes en dólares."
        acciones={
          <>
            {puede("stock.almacenes") && (
              <Boton icono={<Settings2 className="size-4" />} onClick={() => setAlmacenes(true)}>
                Almacenes
              </Boton>
            )}
            {puede("stock.crear") && puede("stock.editar") && (
              <Boton icono={<Upload className="size-4" />} onClick={() => setImportar(true)}>
                Importar
              </Boton>
            )}
            <Boton icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/stock/exportar.csv")}>
              Exportar
            </Boton>
            {puede("stock.crear") && (
              <Boton variante="primario" icono={<Plus className="size-4" />} onClick={() => setNuevo(true)}>
                Nuevo producto
              </Boton>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 px-8 lg:grid-cols-4">
        {[
          { l: "Productos", v: r ? num(r.kpis.productos) : "—", p: r ? `${cuenta(cats.length, "categoría")}` : "" },
          { l: "Valor del inventario", v: r ? usd(r.kpis.valor) : "—", p: "Lotes FIFO; si no hay, costo promedio" },
          { l: "Unidades", v: r ? num(r.kpis.unidades) : "—", p: r ? `en ${cuenta(almacenesActivos.length, "almacén", "almacenes")}` : "" },
        ].map((t, i) => (
          <motion.div key={t.l} {...ap(i)} className="card p-5">
            <div className="text-[12.5px] font-medium text-ink-2">{t.l}</div>
            <div className="tnum mt-3 text-[28px] font-semibold leading-none tracking-[-0.03em]">{t.v}</div>
            <div className="mt-2 text-[12px] text-ink-3">{t.p}</div>
          </motion.div>
        ))}
        <motion.button
          {...ap(3)}
          onClick={() => setSoloCriticos((v) => !v)}
          aria-pressed={soloCriticos}
          className={cn(
            "card p-5 text-left transition-[border-color,box-shadow] hover:border-border-strong",
            soloCriticos && "border-critical/50 shadow-[0_0_0_3px_var(--critical-wash)]",
          )}
        >
          <div className="flex items-center justify-between text-[12.5px] font-medium text-ink-2">
            En stock crítico
            <TriangleAlert className={cn("size-4", (r?.kpis.criticos ?? 0) > 0 ? "text-critical" : "text-ink-3")} />
          </div>
          <div className={cn("tnum mt-3 text-[28px] font-semibold leading-none tracking-[-0.03em]", (r?.kpis.criticos ?? 0) > 0 && "text-critical")}>
            {r ? num(r.kpis.criticos) : "—"}
          </div>
          <div className="mt-2 text-[12px] text-ink-3">{soloCriticos ? "Mostrando sólo críticos · tocá para ver todos" : "Stock en o bajo el mínimo · tocá para filtrar"}</div>
        </motion.button>
      </div>

      {porAlmacen.length > 0 && (
        <motion.div {...ap(4)} className="mt-4 flex gap-3 overflow-x-auto px-8 pb-1">
          {[{ id: "todos", nombre: "Todos los almacenes", codigo: "", productos: r?.kpis.productos ?? 0, valor: r?.kpis.valor ?? 0, criticos: r?.kpis.criticos ?? 0, unidades: 0 }, ...porAlmacen].map((a) => {
            const activo = almacen === a.id;
            const insumos = almacenesActivos.find((x) => x.id === a.id)?.es_insumos;
            return (
              <button
                key={a.id}
                onClick={() => setAlmacen(a.id)}
                aria-pressed={activo}
                className={cn(
                  "min-w-[190px] shrink-0 rounded-xl border bg-surface px-4 py-3 text-left transition-[border-color,box-shadow]",
                  activo ? "border-accent shadow-[0_0_0_3px_var(--accent-wash)]" : "border-border hover:border-border-strong",
                )}
              >
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
                  {a.id === "todos" ? <Boxes className="size-3.5 text-ink-3" /> : <Warehouse className="size-3.5 text-ink-3" />}
                  <span className="truncate">{a.nombre}</span>
                  {insumos && <Pill className="ml-auto py-0 text-[10.5px]">insumos</Pill>}
                </div>
                <div className="tnum mt-1.5 text-[17px] font-semibold tracking-[-0.02em]">{usd(a.valor)}</div>
                <div className="tnum mt-0.5 flex gap-2 text-[11.5px] text-ink-3">
                  <span>{cuenta(a.productos, "producto")}</span>
                  {a.criticos > 0 && <span className="text-critical">{num(a.criticos)} críticos</span>}
                </div>
              </button>
            );
          })}
        </motion.div>
      )}

      <motion.div {...ap(5)} className="mt-4 px-8">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <Campo icono={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por código o descripción" className="w-full max-w-[320px]" aria-label="Buscar productos" />
            <Selector value={categoria} onChange={(e) => setCategoria(e.target.value)} className="w-48" aria-label="Categoría">
              <option value="">Todas las categorías</option>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Selector>
            <Segmentado
              tamano="sm"
              opciones={[
                { valor: "todos" as const, label: "Todos" },
                { valor: "criticos" as const, label: "Críticos", contador: r?.kpis.criticos },
              ]}
              valor={soloCriticos ? "criticos" : "todos"}
              onChange={(v) => setSoloCriticos(v === "criticos")}
            />
            <span className="tnum ml-auto text-[12px] text-ink-3">{cuenta(filtrados.length, "producto")}</span>
          </div>

          {sel.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-accent-wash px-4 py-2">
              <span className="tnum text-[12.5px] font-medium">{cuenta(sel.size, "seleccionado")}</span>
              <Boton tamano="sm" icono={<Tag className="size-3.5" />} onClick={() => setMasivo("categoria")}>
                Cambiar categoría
              </Boton>
              <Boton tamano="sm" icono={<TriangleAlert className="size-3.5" />} onClick={() => setMasivo("stock_minimo")}>
                Cambiar stock mínimo
              </Boton>
              <Boton tamano="sm" variante="fantasma" icono={<X className="size-3.5" />} onClick={() => setSel(new Set())} className="ml-auto">
                Quitar selección
              </Boton>
            </div>
          )}

          {isLoading ? (
            <div className="p-5">
              <Cargando alto={360} />
            </div>
          ) : !filtrados.length ? (
            <Vacio
              icono={<Boxes />}
              titulo={productos.length ? "Nada coincide con los filtros" : "Todavía no hay productos"}
              texto={productos.length ? "Probá con otra búsqueda, categoría o almacén." : puede("stock.crear") ? "Creá el primero o importá una planilla CSV." : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                    {seleccionables && (
                      <th className="w-10 py-2.5 pl-4">
                        <input type="checkbox" checked={todosVisiblesSel} onChange={alternarTodos} aria-label="Seleccionar todos" className="size-3.5 accent-[var(--accent)]" />
                      </th>
                    )}
                    <th className={cn("py-2.5 pr-3 font-medium", !seleccionables && "pl-5")}>Código</th>
                    <th className="px-3 py-2.5 font-medium">Descripción</th>
                    <th className="px-3 py-2.5 font-medium">Categoría</th>
                    <th className="px-3 py-2.5 font-medium">Almacén</th>
                    <th className="px-3 py-2.5 text-right font-medium">Costo prom.</th>
                    <th className="px-3 py-2.5 text-right font-medium">Últ. compra</th>
                    <th className="px-3 py-2.5 text-right font-medium">Stock / mín.</th>
                    <th className="w-[148px] px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((p) => (
                    <tr key={p.codigo} className={cn("group border-b border-border last:border-0 hover:bg-surface-2", sel.has(p.codigo) && "bg-accent-wash/50")}>
                      {seleccionables && (
                        <td className="py-2.5 pl-4">
                          <input type="checkbox" checked={sel.has(p.codigo)} onChange={() => alternar(p.codigo)} aria-label={`Seleccionar ${p.codigo}`} className="size-3.5 accent-[var(--accent)]" />
                        </td>
                      )}
                      <td className={cn("whitespace-nowrap py-2.5 pr-3 font-mono text-[12.5px]", !seleccionables && "pl-5")}>{p.codigo}</td>
                      <td className="max-w-[320px] px-3 py-2.5">
                        <div className="truncate" title={p.descripcion}>
                          {p.descripcion}
                        </div>
                        {p.ubicacion && (
                          <div className="mt-0.5 flex items-center gap-1 text-[11.5px] text-ink-3">
                            <MapPin className="size-3" /> {p.ubicacion}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{p.categoria}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{p.almacen ?? <span className="text-ink-3">—</span>}</td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">{p.costo_promedio ? usd(p.costo_promedio, true) : <span className="text-ink-3">—</span>}</td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right text-ink-2">{p.ultima_compra != null ? usd(p.ultima_compra, true) : <span className="text-ink-3">—</span>}</td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">
                        <span className={cn("font-semibold", p.critico ? "text-critical" : "text-ink")}>{num(p.stock)}</span>
                        <span className="text-ink-3"> / {num(p.stock_minimo)}</span>
                        {p.critico && <TriangleAlert className="ml-1 inline size-3.5 -translate-y-px text-critical" aria-label="Stock crítico" />}
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center justify-end gap-0.5">
                          {puede("stock.entradas") && (
                            <Boton tamano="icono-sm" variante="fantasma" aria-label={`Entrada de ${p.codigo}`} title="Registrar entrada" onClick={() => setMov({ p, tipo: "entrada" })}>
                              <ArrowDownToLine className="size-3.5 text-good" />
                            </Boton>
                          )}
                          {puede("stock.salidas") && (
                            <Boton tamano="icono-sm" variante="fantasma" aria-label={`Salida de ${p.codigo}`} title="Registrar salida" onClick={() => setMov({ p, tipo: "salida" })}>
                              <ArrowUpFromLine className="size-3.5 text-serious" />
                            </Boton>
                          )}
                          <Boton tamano="icono-sm" variante="fantasma" aria-label={`Historial de ${p.codigo}`} title="Historial" onClick={() => setHistorial(p.codigo)}>
                            <History className="size-3.5" />
                          </Boton>
                          <MenuFila p={p} puede={puede} onAccion={(a) => (a === "editar" ? setEditar(p) : setBorrar(p))} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtrados.length > limite && (
                <div className="flex justify-center border-t border-border p-3">
                  <Boton variante="fantasma" onClick={() => setLimite((l) => l + PASO)}>
                    Ver {num(Math.min(PASO, filtrados.length - limite))} más · quedan {num(filtrados.length - limite)}
                  </Boton>
                </div>
              )}
            </div>
          )}
        </Card>
      </motion.div>

      {r && (
        <>
          <NuevoProducto abierto={nuevo} onCerrar={() => setNuevo(false)} almacenes={almacenesActivos} categorias={r.categorias} />
          <EditarProducto p={editar} onCerrar={() => setEditar(null)} almacenes={almacenesActivos} categorias={r.categorias} puedeAjustar={puede("stock.ajustar")} />
          <Masivo codigos={[...sel]} campo={masivo} onCerrar={() => setMasivo(null)} categorias={r.categorias} alTerminar={() => setSel(new Set())} />
        </>
      )}
      <Movimiento p={mov?.p ?? null} tipo={mov?.tipo ?? "entrada"} onCerrar={() => setMov(null)} onTipo={(t) => setMov((m) => (m ? { ...m, tipo: t } : m))} />
      <HistorialStock codigo={historial} onCerrar={() => setHistorial(null)} />
      <Importar abierto={importar} onCerrar={() => setImportar(false)} />
      <Almacenes abierto={almacenes} onCerrar={() => setAlmacenes(false)} />
      <Dialogo
        abierto={!!borrar}
        onCerrar={() => setBorrar(null)}
        titulo={`¿Eliminar ${borrar?.codigo ?? ""}?`}
        descripcion="El producto deja de aparecer, pero su historial y sus movimientos se conservan. Queda registrado en la auditoría."
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setBorrar(null)}>
              Cancelar
            </Boton>
            <Boton variante="peligro" icono={<Trash2 className="size-3.5" />} cargando={quitar.isPending} onClick={() => borrar && quitar.mutate(borrar)}>
              Eliminar
            </Boton>
          </>
        }
      />
    </Pagina>
  );
}
