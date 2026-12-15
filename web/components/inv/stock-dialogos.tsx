"use client";
// Ventanas de Stock: alta, edición, entrada/salida, cambios masivos, importar CSV y almacenes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDownToLine, ArrowUpFromLine, Check, FileSpreadsheet, Pencil, Plus, Power, Star, Upload, Warehouse } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { aUsd, leerNumero, type Almacen, type Moneda, type ProductoStock, type Ubicacion } from "@/lib/inv";
import { num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { Pill } from "@/components/ui/badges";
import { AreaTexto, Interruptor, Selector } from "@/components/ui/selector";
import { Segmentado } from "@/components/ui/segmentado";
import { CampoMonto } from "./monto";

const err = (e: unknown, def: string) => (e instanceof ApiError ? e.message : def);
const entero = (s: string) => {
  const n = leerNumero(s);
  return n == null ? null : Math.round(n);
};

function useRefrescarStock() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["stock"] });
    qc.invalidateQueries({ queryKey: ["avisos"] });
    qc.invalidateQueries({ queryKey: ["insumos"] });
  };
}

function Fila({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid gap-3 sm:grid-cols-2", className)}>{children}</div>;
}

/* ───────────── Nuevo producto ───────────── */

export function NuevoProducto({
  abierto,
  onCerrar,
  almacenes,
  categorias,
}: {
  abierto: boolean;
  onCerrar: () => void;
  almacenes: Almacen[];
  categorias: string[];
}) {
  const refrescar = useRefrescarStock();
  const vacio = {
    codigo: "",
    descripcion: "",
    categoria: categorias[0] ?? "",
    unidad: "unidad",
    stock_minimo: "10",
    almacen_id: almacenes.find((a) => a.es_principal)?.id ?? almacenes[0]?.id ?? "",
    stock_inicial: "0",
    costo: "",
    moneda: "USD" as Moneda,
    pack: false,
    unidades_pack: "",
    ubicacion_id: "",
    comentarios: "",
  };
  const [f, setF] = useState(vacio);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (abierto) setF(vacio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const alm = almacenes.find((a) => a.id === f.almacen_id);
  const inicial = entero(f.stock_inicial) ?? 0;
  const pideUbicacion = inicial > 0 && !alm?.es_insumos;
  const { data: ubicaciones } = useQuery({
    queryKey: ["stock", "ubicaciones"],
    queryFn: () => api<Ubicacion[]>("/stock/ubicaciones"),
    enabled: abierto && pideUbicacion,
    staleTime: 60_000,
  });

  const costo = leerNumero(f.costo);
  const uPack = entero(f.unidades_pack);
  const unitario = costo != null && f.pack && uPack ? costo / uPack : costo;

  const crear = useMutation({
    mutationFn: () =>
      api("/stock/productos", {
        method: "POST",
        json: {
          codigo: f.codigo.trim(),
          descripcion: f.descripcion.trim(),
          categoria: f.categoria.trim(),
          unidad: f.unidad.trim() || "unidad",
          stock_minimo: entero(f.stock_minimo),
          almacen_id: f.almacen_id || null,
          stock_inicial: inicial,
          costo,
          moneda: f.moneda,
          compra_por_pack: f.pack,
          unidades_por_pack: f.pack ? uPack : null,
          ubicacion_id: pideUbicacion && f.ubicacion_id ? f.ubicacion_id : null,
          comentarios: f.comentarios.trim() || null,
        },
      }),
    onSuccess: () => {
      toast.success("Producto creado", { description: f.codigo.trim().toUpperCase() });
      refrescar();
      onCerrar();
    },
    onError: (e) => toast.error(err(e, "No se pudo crear el producto")),
  });

  const valido = f.codigo.trim() && f.descripcion.trim() && f.categoria.trim() && (!f.pack || (uPack ?? 0) > 0);

  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={620}
      titulo="Nuevo producto"
      descripcion="El costo se guarda en dólares. Si lo cargás en pesos, se divide entre 40 al guardar."
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="primario" icono={<Check className="size-4" />} disabled={!valido} cargando={crear.isPending} onClick={() => crear.mutate()}>
            Crear producto
          </Boton>
        </>
      }
    >
      <div className="max-h-[58vh] space-y-3.5 overflow-y-auto pr-1">
        <Fila>
          <div>
            <Etiqueta htmlFor="np-codigo">Código</Etiqueta>
            <Campo id="np-codigo" value={f.codigo} onChange={(e) => set("codigo", e.target.value.toUpperCase())} placeholder="Ej. INS-0001" maxLength={50} className="font-mono" />
          </div>
          <div>
            <Etiqueta htmlFor="np-cat">Categoría</Etiqueta>
            <Campo id="np-cat" list="np-categorias" value={f.categoria} onChange={(e) => set("categoria", e.target.value)} placeholder="Elegí o escribí una" maxLength={64} />
            <datalist id="np-categorias">
              {categorias.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
        </Fila>
        <div>
          <Etiqueta htmlFor="np-desc">Descripción</Etiqueta>
          <Campo id="np-desc" value={f.descripcion} onChange={(e) => set("descripcion", e.target.value)} placeholder="Nombre del producto" maxLength={500} />
        </div>
        <Fila className="sm:grid-cols-3">
          <div>
            <Etiqueta htmlFor="np-alm">Almacén</Etiqueta>
            <Selector id="np-alm" value={f.almacen_id} onChange={(e) => set("almacen_id", e.target.value)}>
              <option value="">Sin almacén</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                  {a.es_insumos ? " · insumos" : ""}
                </option>
              ))}
            </Selector>
          </div>
          <div>
            <Etiqueta htmlFor="np-unidad">Unidad</Etiqueta>
            <Campo id="np-unidad" value={f.unidad} onChange={(e) => set("unidad", e.target.value)} maxLength={32} />
          </div>
          <div>
            <Etiqueta htmlFor="np-min">Stock mínimo</Etiqueta>
            <Campo id="np-min" inputMode="numeric" value={f.stock_minimo} onChange={(e) => set("stock_minimo", e.target.value.replace(/\D/g, ""))} />
          </div>
        </Fila>

        <div className="rounded-xl border border-border bg-surface-2 p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[12.5px] font-medium text-ink">Se compra por pack</div>
              <div className="text-[11.5px] text-ink-3">El costo unitario sale de dividir el precio del pack entre sus unidades.</div>
            </div>
            <Interruptor activo={f.pack} onChange={(v) => set("pack", v)} etiqueta="Se compra por pack" />
          </div>
          <Fila className="mt-3">
            <div>
              <Etiqueta>{f.pack ? "Precio del pack" : "Costo unitario"}</Etiqueta>
              <CampoMonto valor={f.costo} moneda={f.moneda} onValor={(v) => set("costo", v)} onMoneda={(m) => set("moneda", m)} sinVista />
            </div>
            {f.pack ? (
              <div>
                <Etiqueta htmlFor="np-upack">Unidades por pack</Etiqueta>
                <Campo id="np-upack" inputMode="numeric" value={f.unidades_pack} onChange={(e) => set("unidades_pack", e.target.value.replace(/\D/g, ""))} placeholder="Ej. 12" />
              </div>
            ) : (
              <div />
            )}
          </Fila>
          {unitario != null && unitario > 0 && (
            <div className="tnum mt-2 text-[12px] text-ink-3">
              Costo unitario que se guarda: <span className="font-medium text-ink">{usd(aUsd(unitario, f.moneda), true)}</span>
            </div>
          )}
        </div>

        <Fila>
          <div>
            <Etiqueta htmlFor="np-ini">Stock inicial</Etiqueta>
            <Campo id="np-ini" inputMode="numeric" value={f.stock_inicial} onChange={(e) => set("stock_inicial", e.target.value.replace(/\D/g, ""))} />
          </div>
          {pideUbicacion ? (
            <div>
              <Etiqueta htmlFor="np-ub">Ubicación (opcional)</Etiqueta>
              <Selector id="np-ub" value={f.ubicacion_id} onChange={(e) => set("ubicacion_id", e.target.value)}>
                <option value="">Sin ubicación</option>
                {(ubicaciones ?? [])
                  .filter((u) => u.estado !== "bloqueada")
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.codigo_completo}
                      {u.estado === "ocupada" ? " · ocupada" : ""}
                    </option>
                  ))}
              </Selector>
            </div>
          ) : (
            <div />
          )}
        </Fila>
        <div>
          <Etiqueta htmlFor="np-com">Comentarios (opcional)</Etiqueta>
          <AreaTexto id="np-com" value={f.comentarios} onChange={(e) => set("comentarios", e.target.value)} maxLength={2000} rows={2} placeholder="Queda en el historial del producto" />
        </div>
      </div>
    </Dialogo>
  );
}

/* ───────────── Editar producto ───────────── */

export function EditarProducto({
  p,
  onCerrar,
  almacenes,
  categorias,
  puedeAjustar,
}: {
  p: ProductoStock | null;
  onCerrar: () => void;
  almacenes: Almacen[];
  categorias: string[];
  puedeAjustar: boolean;
}) {
  const refrescar = useRefrescarStock();
  const [f, setF] = useState({ descripcion: "", categoria: "", unidad: "", stock_minimo: "", almacen_id: "", costo: "", moneda: "USD" as Moneda, stock: "" });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (p)
      setF({
        descripcion: p.descripcion,
        categoria: p.categoria,
        unidad: p.unidad || "unidad",
        stock_minimo: String(p.stock_minimo ?? 0),
        almacen_id: p.almacen_id ?? "",
        costo: p.costo_promedio ? String(Math.round(p.costo_promedio * 10000) / 10000).replace(".", ",") : "",
        moneda: "USD",
        stock: String(p.stock ?? 0),
      });
  }, [p]);

  const guardar = useMutation({
    mutationFn: () => {
      if (!p) return Promise.resolve(null);
      const cambio: Record<string, unknown> = {};
      if (f.descripcion.trim() !== p.descripcion) cambio.descripcion = f.descripcion.trim();
      if (f.categoria.trim() !== p.categoria) cambio.categoria = f.categoria.trim();
      if ((f.unidad.trim() || "unidad") !== (p.unidad || "unidad")) cambio.unidad = f.unidad.trim() || "unidad";
      const min = entero(f.stock_minimo);
      if (min != null && min !== p.stock_minimo) cambio.stock_minimo = min;
      if ((f.almacen_id || null) !== (p.almacen_id || null)) cambio.almacen_id = f.almacen_id || null;
      const costo = leerNumero(f.costo);
      const costoUsd = costo == null ? null : aUsd(costo, f.moneda);
      if (costoUsd != null && Math.abs(costoUsd - (p.costo_promedio || 0)) > 1e-9) {
        cambio.costo_promedio = costo;
        cambio.moneda = f.moneda;
      }
      const stock = entero(f.stock);
      if (puedeAjustar && stock != null && stock !== p.stock) cambio.stock = stock;
      if (!Object.keys(cambio).length) return Promise.resolve(null);
      return api(`/stock/productos/${encodeURIComponent(p.codigo)}`, { method: "PATCH", json: cambio });
    },
    onSuccess: (r) => {
      if (r) {
        toast.success("Cambios guardados", { description: p?.codigo });
        refrescar();
      }
      onCerrar();
    },
    onError: (e) => toast.error(err(e, "No se pudo guardar")),
  });

  const stockNuevo = entero(f.stock);
  const cambiaStock = p && stockNuevo != null && stockNuevo !== p.stock;

  return (
    <Dialogo
      abierto={!!p}
      onCerrar={onCerrar}
      ancho={600}
      titulo={
        <span className="flex items-center gap-2">
          Editar <span className="font-mono text-[14px] text-ink-2">{p?.codigo}</span>
        </span>
      }
      descripcion="Cada cambio queda en la auditoría con tu usuario, la fecha y la hora."
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="primario" icono={<Check className="size-4" />} cargando={guardar.isPending} disabled={!f.descripcion.trim() || !f.categoria.trim()} onClick={() => guardar.mutate()}>
            Guardar
          </Boton>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <Etiqueta htmlFor="ep-desc">Descripción</Etiqueta>
          <Campo id="ep-desc" value={f.descripcion} onChange={(e) => set("descripcion", e.target.value)} maxLength={500} />
        </div>
        <Fila>
          <div>
            <Etiqueta htmlFor="ep-cat">Categoría</Etiqueta>
            <Campo id="ep-cat" list="ep-categorias" value={f.categoria} onChange={(e) => set("categoria", e.target.value)} maxLength={64} />
            <datalist id="ep-categorias">
              {categorias.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <Etiqueta htmlFor="ep-alm">Almacén</Etiqueta>
            <Selector id="ep-alm" value={f.almacen_id} onChange={(e) => set("almacen_id", e.target.value)}>
              <option value="">Sin almacén</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                </option>
              ))}
            </Selector>
          </div>
        </Fila>
        <Fila className="sm:grid-cols-3">
          <div>
            <Etiqueta htmlFor="ep-unidad">Unidad</Etiqueta>
            <Campo id="ep-unidad" value={f.unidad} onChange={(e) => set("unidad", e.target.value)} maxLength={32} />
          </div>
          <div>
            <Etiqueta htmlFor="ep-min">Stock mínimo</Etiqueta>
            <Campo id="ep-min" inputMode="numeric" value={f.stock_minimo} onChange={(e) => set("stock_minimo", e.target.value.replace(/\D/g, ""))} />
          </div>
          <div>
            <Etiqueta htmlFor="ep-stock">Stock actual</Etiqueta>
            <Campo
              id="ep-stock"
              inputMode="numeric"
              value={f.stock}
              disabled={!puedeAjustar}
              title={puedeAjustar ? undefined : "No tenés permiso para corregir el stock a mano"}
              onChange={(e) => set("stock", e.target.value.replace(/\D/g, ""))}
            />
          </div>
        </Fila>
        <div>
          <Etiqueta>Costo promedio</Etiqueta>
          <CampoMonto valor={f.costo} moneda={f.moneda} onValor={(v) => set("costo", v)} onMoneda={(m) => set("moneda", m)} />
        </div>
        {cambiaStock && (
          <div className="rounded-lg border border-warning/40 bg-warning-wash px-3 py-2 text-[12.5px] text-ink">
            Se registra un ajuste manual: stock {num(p!.stock)} → {num(stockNuevo)}.
          </div>
        )}
      </div>
    </Dialogo>
  );
}

/* ───────────── Entrada / salida ───────────── */

export function Movimiento({ p, tipo, onCerrar, onTipo }: { p: ProductoStock | null; tipo: "entrada" | "salida"; onCerrar: () => void; onTipo: (t: "entrada" | "salida") => void }) {
  const refrescar = useRefrescarStock();
  const [f, setF] = useState({ cantidad: "", costo: "", moneda: "USD" as Moneda, factura: "", notas: "" });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (p) setF({ cantidad: "", costo: "", moneda: "USD", factura: "", notas: "" });
  }, [p]);
  const cant = entero(f.cantidad) ?? 0;
  const excede = tipo === "salida" && p && cant > p.stock;

  const mover = useMutation({
    mutationFn: () =>
      api("/stock/movimientos", {
        method: "POST",
        json: {
          codigo: p!.codigo,
          tipo,
          cantidad: cant,
          costo: tipo === "entrada" ? leerNumero(f.costo) : null,
          moneda: f.moneda,
          factura: tipo === "entrada" ? f.factura.trim() || null : null,
          notas: f.notas.trim() || null,
        },
      }),
    onSuccess: () => {
      toast.success(tipo === "entrada" ? "Entrada registrada" : "Salida registrada", { description: `${p?.codigo} · ${num(cant)} u.` });
      refrescar();
      onCerrar();
    },
    onError: (e) => toast.error(err(e, "No se pudo registrar")),
  });

  return (
    <Dialogo
      abierto={!!p}
      onCerrar={onCerrar}
      ancho={500}
      titulo={tipo === "entrada" ? "Registrar entrada" : "Registrar salida"}
      descripcion={
        p ? (
          <>
            <span className="font-mono">{p.codigo}</span> · {p.descripcion} · stock actual <span className="tnum font-medium text-ink">{num(p.stock)}</span>
          </>
        ) : null
      }
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton
            variante="primario"
            icono={tipo === "entrada" ? <ArrowDownToLine className="size-4" /> : <ArrowUpFromLine className="size-4" />}
            disabled={cant <= 0}
            cargando={mover.isPending}
            onClick={() => mover.mutate()}
          >
            {tipo === "entrada" ? "Registrar entrada" : "Registrar salida"}
          </Boton>
        </>
      }
    >
      <div className="space-y-3.5">
        <Segmentado
          opciones={[
            { valor: "entrada" as const, label: "Entrada" },
            { valor: "salida" as const, label: "Salida" },
          ]}
          valor={tipo}
          onChange={onTipo}
        />
        <Fila>
          <div>
            <Etiqueta htmlFor="mv-cant">Cantidad</Etiqueta>
            <Campo id="mv-cant" inputMode="numeric" value={f.cantidad} onChange={(e) => set("cantidad", e.target.value.replace(/\D/g, ""))} placeholder="0" data-autofoco />
          </div>
          {tipo === "entrada" && (
            <div>
              <Etiqueta>Costo unitario (opcional)</Etiqueta>
              <CampoMonto valor={f.costo} moneda={f.moneda} onValor={(v) => set("costo", v)} onMoneda={(m) => set("moneda", m)} />
            </div>
          )}
        </Fila>
        {tipo === "entrada" && (
          <div>
            <Etiqueta htmlFor="mv-fac">N° de factura (opcional)</Etiqueta>
            <Campo id="mv-fac" value={f.factura} onChange={(e) => set("factura", e.target.value)} maxLength={80} />
          </div>
        )}
        <div>
          <Etiqueta htmlFor="mv-notas">Notas (opcional)</Etiqueta>
          <AreaTexto id="mv-notas" value={f.notas} onChange={(e) => set("notas", e.target.value)} maxLength={1000} rows={2} />
        </div>
        {excede && (
          <div className="rounded-lg border border-warning/40 bg-warning-wash px-3 py-2 text-[12.5px] text-ink">
            Sale más de lo que hay: el stock queda en 0.
          </div>
        )}
        {tipo === "entrada" && !leerNumero(f.costo) && cant > 0 && (
          <p className="text-[12px] text-ink-3">Sin costo, el lote entra al costo promedio actual y el promedio no cambia.</p>
        )}
      </div>
    </Dialogo>
  );
}

/* ───────────── Cambios masivos ───────────── */

export function Masivo({ codigos, campo, onCerrar, categorias, alTerminar }: { codigos: string[]; campo: "categoria" | "stock_minimo" | null; onCerrar: () => void; categorias: string[]; alTerminar: () => void }) {
  const refrescar = useRefrescarStock();
  const [v, setV] = useState("");
  useEffect(() => setV(""), [campo]);
  const aplicar = useMutation({
    mutationFn: () =>
      api<{ actualizados: number }>("/stock/masivo", {
        method: "POST",
        json: { codigos, ...(campo === "categoria" ? { categoria: v.trim() } : { stock_minimo: entero(v) }) },
      }),
    onSuccess: (r) => {
      toast.success(`${num(r.actualizados)} productos actualizados`);
      refrescar();
      alTerminar();
      onCerrar();
    },
    onError: (e) => toast.error(err(e, "No se pudo aplicar")),
  });
  const valido = campo === "categoria" ? !!v.trim() : entero(v) != null;
  return (
    <Dialogo
      abierto={!!campo}
      onCerrar={onCerrar}
      titulo={campo === "categoria" ? "Cambiar categoría" : "Cambiar stock mínimo"}
      descripcion={`Se aplica a ${num(codigos.length)} productos seleccionados.`}
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton variante="primario" disabled={!valido} cargando={aplicar.isPending} onClick={() => aplicar.mutate()}>
            Aplicar a {num(codigos.length)}
          </Boton>
        </>
      }
    >
      {campo === "categoria" ? (
        <>
          <Campo list="ms-categorias" value={v} onChange={(e) => setV(e.target.value)} placeholder="Nueva categoría" maxLength={64} data-autofoco />
          <datalist id="ms-categorias">
            {categorias.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </>
      ) : (
        <Campo inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} placeholder="Nuevo stock mínimo" data-autofoco />
      )}
    </Dialogo>
  );
}

/* ───────────── Importar CSV ───────────── */

interface Vista {
  columnas: string[];
  mapeo: Record<string, string>;
  total: number;
  nuevos: number;
  vista: Record<string, string>[];
}
interface Resultado {
  total: number;
  ok: number;
  errores: { fila: number; error: string }[];
}
const CAMPOS: Record<string, string> = {
  codigo: "Código",
  descripcion: "Descripción",
  categoria: "Categoría",
  precio: "Precio",
  stock: "Stock",
  stock_minimo: "Stock mínimo",
  costo: "Costo",
};

export function Importar({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const refrescar = useRefrescarStock();
  const input = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [moneda, setMoneda] = useState<Moneda>("USD");
  const [vista, setVista] = useState<Vista | null>(null);
  const [res, setRes] = useState<Resultado | null>(null);
  useEffect(() => {
    if (!abierto) {
      setArchivo(null);
      setVista(null);
      setRes(null);
      setMoneda("USD");
    }
  }, [abierto]);

  const enviar = (aplicar: boolean, a: File | null = archivo) => {
    const fd = new FormData();
    fd.append("archivo", a!);
    fd.append("aplicar", aplicar ? "true" : "false");
    fd.append("moneda", moneda);
    return api<Vista | Resultado>("/stock/importar", { method: "POST", body: fd });
  };
  const previa = useMutation({
    mutationFn: (a: File) => enviar(false, a) as Promise<Vista>,
    onSuccess: setVista,
    onError: (e) => {
      setArchivo(null);
      toast.error(err(e, "No se pudo leer el archivo"));
    },
  });
  const aplicar = useMutation({
    mutationFn: () => enviar(true) as Promise<Resultado>,
    onSuccess: (r) => {
      setRes(r);
      refrescar();
      if (!r.errores.length) toast.success(`${num(r.ok)} productos importados`);
    },
    onError: (e) => toast.error(err(e, "No se pudo importar")),
  });

  const columnas = vista ? Object.entries(vista.mapeo) : [];

  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={680}
      titulo="Importar productos desde CSV"
      descripcion="Actualiza solo las columnas que trae el archivo y crea los códigos nuevos. Primero ves una vista previa."
      pie={
        res ? (
          <Boton variante="primario" onClick={onCerrar}>
            Listo
          </Boton>
        ) : (
          <>
            <Boton variante="fantasma" onClick={onCerrar}>
              Cancelar
            </Boton>
            <Boton variante="primario" icono={<Upload className="size-4" />} disabled={!vista} cargando={aplicar.isPending} onClick={() => aplicar.mutate()}>
              Importar {vista ? num(vista.total) : ""} filas
            </Boton>
          </>
        )
      }
    >
      {res ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            {[
              { l: "Filas", v: res.total },
              { l: "Importadas", v: res.ok },
              { l: "Con error", v: res.errores.length },
            ].map((t) => (
              <div key={t.l} className="rounded-xl border border-border bg-surface-2 p-3">
                <div className="text-[11.5px] text-ink-3">{t.l}</div>
                <div className="tnum mt-1 text-[20px] font-semibold">{num(t.v)}</div>
              </div>
            ))}
          </div>
          {res.errores.length > 0 && (
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-border text-[12.5px]">
              {res.errores.map((e, i) => (
                <li key={i} className="flex gap-3 border-b border-border px-3 py-1.5 last:border-0">
                  <span className="tnum w-14 shrink-0 text-ink-3">Fila {e.fila}</span>
                  <span className="text-ink-2">{e.error}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const a = e.target.files?.[0] ?? null;
                e.target.value = "";
                if (!a) return;
                setArchivo(a);
                setVista(null);
                previa.mutate(a);
              }}
            />
            <Boton icono={<FileSpreadsheet className="size-4" />} cargando={previa.isPending} onClick={() => input.current?.click()}>
              {archivo ? "Elegir otro archivo" : "Elegir archivo CSV"}
            </Boton>
            {archivo && <span className="truncate text-[12.5px] text-ink-2">{archivo.name}</span>}
            <a href="/api/stock/plantilla.csv" className="ml-auto text-[12.5px] font-medium text-accent-strong hover:underline">
              Descargar plantilla
            </a>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[12.5px] text-ink-2">Precios y costos del archivo en</span>
            <Segmentado
              tamano="sm"
              opciones={[
                { valor: "USD" as const, label: "Dólares" },
                { valor: "UYU" as const, label: "Pesos (÷ 40)" },
              ]}
              valor={moneda}
              onChange={setMoneda}
            />
          </div>
          {vista && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {columnas.map(([campo, col]) => (
                  <Pill key={campo} tono="ok">
                    <Check className="size-3" /> {CAMPOS[campo] ?? campo} ← «{col}»
                  </Pill>
                ))}
              </div>
              <div className="text-[12.5px] text-ink-2">
                <span className="tnum font-medium text-ink">{num(vista.total)}</span> filas · <span className="tnum font-medium text-ink">{num(vista.nuevos)}</span> códigos nuevos ·{" "}
                <span className="tnum font-medium text-ink">{num(vista.total - vista.nuevos)}</span> se actualizan
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="border-b border-border bg-surface-2 text-left text-[11px] text-ink-3">
                      {columnas.map(([campo]) => (
                        <th key={campo} className="whitespace-nowrap px-2.5 py-1.5 font-medium">
                          {CAMPOS[campo] ?? campo}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {vista.vista.map((f, i) => (
                      <tr key={i} className="border-b border-border last:border-0">
                        {columnas.map(([campo, col]) => (
                          <td key={campo} className={cn("max-w-[220px] truncate px-2.5 py-1.5", campo === "codigo" && "font-mono")}>
                            {f[col]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {vista.total > vista.vista.length && <p className="text-[11.5px] text-ink-3">Se muestran las primeras {vista.vista.length} filas.</p>}
            </>
          )}
        </div>
      )}
    </Dialogo>
  );
}

/* ───────────── Almacenes ───────────── */

type FormAlmacen = { codigo: string; nombre: string; direccion: string; ciudad: string; telefono: string; responsable: string; es_principal: boolean };
const almVacio: FormAlmacen = { codigo: "", nombre: "", direccion: "", ciudad: "", telefono: "", responsable: "", es_principal: false };

export function Almacenes({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const refrescar = useRefrescarStock();
  const qc = useQueryClient();
  const { data: lista } = useQuery({ queryKey: ["stock", "almacenes"], queryFn: () => api<Almacen[]>("/stock/almacenes"), enabled: abierto });
  const [edit, setEdit] = useState<Almacen | "nuevo" | null>(null);
  const [f, setF] = useState<FormAlmacen>(almVacio);
  useEffect(() => {
    if (!abierto) setEdit(null);
  }, [abierto]);
  useEffect(() => {
    if (edit === "nuevo") setF(almVacio);
    else if (edit)
      setF({
        codigo: edit.codigo,
        nombre: edit.nombre,
        direccion: edit.direccion ?? "",
        ciudad: edit.ciudad ?? "",
        telefono: edit.telefono ?? "",
        responsable: edit.responsable ?? "",
        es_principal: edit.es_principal,
      });
  }, [edit]);
  const listo = () => {
    refrescar();
    qc.invalidateQueries({ queryKey: ["stock", "almacenes"] });
  };

  const guardar = useMutation({
    mutationFn: () => {
      const cuerpo = {
        nombre: f.nombre.trim(),
        direccion: f.direccion.trim() || null,
        ciudad: f.ciudad.trim() || null,
        telefono: f.telefono.trim() || null,
        responsable: f.responsable.trim() || null,
        es_principal: f.es_principal,
      };
      return edit === "nuevo"
        ? api("/stock/almacenes", { method: "POST", json: { ...cuerpo, codigo: f.codigo.trim() || null } })
        : api(`/stock/almacenes/${(edit as Almacen).id}`, { method: "PATCH", json: cuerpo });
    },
    onSuccess: () => {
      toast.success(edit === "nuevo" ? "Almacén creado" : "Almacén actualizado");
      setEdit(null);
      listo();
    },
    onError: (e) => toast.error(err(e, "No se pudo guardar")),
  });
  const desactivar = useMutation({
    mutationFn: (a: Almacen) => api(`/stock/almacenes/${a.id}/desactivar`, { method: "POST" }),
    onSuccess: () => {
      toast.success("Almacén desactivado");
      listo();
    },
    onError: (e) => toast.error(err(e, "No se pudo desactivar")),
  });
  const insumos = useMutation({
    mutationFn: ({ a, v }: { a: Almacen; v: boolean }) => api(`/stock/almacenes/${a.id}/insumos`, { method: "POST", json: { es_insumos: v } }),
    onSuccess: listo,
    onError: (e) => toast.error(err(e, "No se pudo cambiar")),
  });

  const activos = useMemo(() => (lista ?? []).filter((a) => a.activo), [lista]);

  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={640}
      titulo="Almacenes"
      descripcion="Los almacenes marcados como «de insumos» alimentan las solicitudes y la orden interna."
      pie={
        edit ? (
          <>
            <Boton variante="fantasma" onClick={() => setEdit(null)}>
              Volver
            </Boton>
            <Boton variante="primario" icono={<Check className="size-4" />} disabled={!f.nombre.trim() || (edit === "nuevo" && !f.codigo.trim())} cargando={guardar.isPending} onClick={() => guardar.mutate()}>
              {edit === "nuevo" ? "Crear almacén" : "Guardar"}
            </Boton>
          </>
        ) : (
          <Boton variante="primario" icono={<Plus className="size-4" />} onClick={() => setEdit("nuevo")}>
            Nuevo almacén
          </Boton>
        )
      }
    >
      {edit ? (
        <div className="space-y-3.5">
          <Fila>
            <div>
              <Etiqueta htmlFor="al-cod">Código</Etiqueta>
              <Campo
                id="al-cod"
                value={f.codigo}
                disabled={edit !== "nuevo"}
                title={edit !== "nuevo" ? "El código no se cambia" : undefined}
                onChange={(e) => setF((x) => ({ ...x, codigo: e.target.value.toUpperCase() }))}
                placeholder="Ej. DEP-02"
                maxLength={50}
                className="font-mono"
              />
            </div>
            <div>
              <Etiqueta htmlFor="al-nom">Nombre</Etiqueta>
              <Campo id="al-nom" value={f.nombre} onChange={(e) => setF((x) => ({ ...x, nombre: e.target.value }))} maxLength={120} data-autofoco />
            </div>
          </Fila>
          <Fila>
            <div>
              <Etiqueta htmlFor="al-dir">Dirección</Etiqueta>
              <Campo id="al-dir" value={f.direccion} onChange={(e) => setF((x) => ({ ...x, direccion: e.target.value }))} maxLength={300} />
            </div>
            <div>
              <Etiqueta htmlFor="al-ciu">Ciudad</Etiqueta>
              <Campo id="al-ciu" value={f.ciudad} onChange={(e) => setF((x) => ({ ...x, ciudad: e.target.value }))} maxLength={120} />
            </div>
          </Fila>
          <Fila>
            <div>
              <Etiqueta htmlFor="al-tel">Teléfono</Etiqueta>
              <Campo id="al-tel" value={f.telefono} onChange={(e) => setF((x) => ({ ...x, telefono: e.target.value }))} maxLength={60} />
            </div>
            <div>
              <Etiqueta htmlFor="al-resp">Responsable</Etiqueta>
              <Campo id="al-resp" value={f.responsable} onChange={(e) => setF((x) => ({ ...x, responsable: e.target.value }))} maxLength={120} />
            </div>
          </Fila>
          <label className="flex items-center gap-2.5 text-[13px] text-ink-2">
            <Interruptor activo={f.es_principal} onChange={(v) => setF((x) => ({ ...x, es_principal: v }))} etiqueta="Almacén principal" />
            Almacén principal (recibe los productos nuevos de las solicitudes)
          </label>
        </div>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
          {activos.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-ink-2">
                <Warehouse className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px] font-medium">
                  <span className="truncate">{a.nombre}</span>
                  {a.es_principal && (
                    <Pill tono="acento">
                      <Star className="size-3" /> Principal
                    </Pill>
                  )}
                </div>
                <div className="truncate text-[11.5px] text-ink-3">
                  <span className="font-mono">{a.codigo}</span>
                  {a.ciudad ? ` · ${a.ciudad}` : ""}
                  {a.responsable ? ` · ${a.responsable}` : ""}
                </div>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-[12px] text-ink-2" title={a.es_insumos && !a.marcado_insumos ? "Es de insumos por su nombre" : undefined}>
                De insumos
                <Interruptor
                  activo={a.es_insumos}
                  disabled={insumos.isPending || (a.es_insumos && !a.marcado_insumos)}
                  onChange={(v) => insumos.mutate({ a, v })}
                  etiqueta={`Marcar ${a.nombre} como almacén de insumos`}
                />
              </label>
              <Boton tamano="icono-sm" variante="fantasma" aria-label={`Editar ${a.nombre}`} onClick={() => setEdit(a)}>
                <Pencil className="size-3.5" />
              </Boton>
              <Boton
                tamano="icono-sm"
                variante="fantasma"
                aria-label={`Desactivar ${a.nombre}`}
                title="Desactivar"
                onClick={() => {
                  if (confirm(`¿Desactivar el almacén «${a.nombre}»? Los productos no se borran.`)) desactivar.mutate(a);
                }}
              >
                <Power className="size-3.5" />
              </Boton>
            </li>
          ))}
          {!activos.length && <li className="px-4 py-8 text-center text-[13px] text-ink-3">No hay almacenes activos.</li>}
        </ul>
      )}
    </Dialogo>
  );
}
