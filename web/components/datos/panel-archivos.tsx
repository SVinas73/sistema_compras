"use client";
// Lista completa de archivos cargados, en un panel que se abre a pedido: así la
// pestaña Datos no se alarga aunque haya cientos de planillas (contenedores,
// pedidos semanales…). Permite filtrar por tipo, buscar, activar, bajar y borrar.
import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { Container, Download, FileSpreadsheet, Search, Trash2, TriangleAlert } from "lucide-react";
import type { ArchivoInfo, Archivos } from "@/lib/api";
import { bytes, cuenta, fechaCorta, haceCuanto, mesCorto } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Dialogo } from "@/components/ui/dialogo";
import { Campo } from "@/components/ui/campo";
import { Segmentado } from "@/components/ui/segmentado";

/** Período o fecha que cubre un archivo, para tarjetas y listas */
export function periodoArchivo(x: ArchivoInfo) {
  const r = x.resumen ?? {};
  if (x.tipo === "pedidos" || (x.tipo === "compras_herramientas" && r.fecha)) return fechaCorta(String(r.fecha ?? ""));
  return r.desde && r.hasta ? (r.desde === r.hasta ? mesCorto(String(r.desde)) : `${mesCorto(String(r.desde))} → ${mesCorto(String(r.hasta))}`) : "";
}

/** Lo que dice el archivo en pocas palabras (contenedor, planilla, período…) */
export function detalleArchivo(x: ArchivoInfo) {
  const r = x.resumen ?? {};
  if (x.tipo === "compras_herramientas" && r.contenedor)
    return [`Contenedor ${r.contenedor}`, r.marca, fechaCorta(String(r.fecha ?? "")), r.unidades != null ? cuenta(Number(r.unidades), "unidad", "unidades") : null]
      .filter(Boolean)
      .join(" · ");
  if (x.tipo === "pedidos") return [r.clase_nombre, r.marca, fechaCorta(String(r.fecha ?? "")), r.codigos != null ? cuenta(Number(r.codigos), "código") : null].filter(Boolean).join(" · ");
  const per = periodoArchivo(x);
  return [per, r.filas != null ? cuenta(Number(r.filas), "fila") : null].filter(Boolean).join(" · ");
}

export function Interruptor({ activo, onChange, deshabilitado, etiqueta }: { activo: boolean; onChange: (v: boolean) => void; deshabilitado?: boolean; etiqueta?: string }) {
  return (
    <button
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      disabled={deshabilitado}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!activo);
      }}
      className={cn("relative h-[18px] w-8 shrink-0 rounded-full transition-colors disabled:opacity-50", activo ? "bg-accent" : "bg-border-strong")}
    >
      <motion.span layout transition={{ type: "spring", stiffness: 700, damping: 40 }} className={cn("absolute top-[2px] size-[14px] rounded-full bg-white shadow-sm", activo ? "right-[2px]" : "left-[2px]")} />
    </button>
  );
}

export function FilaArchivo({
  x,
  puede,
  conTipo,
  onActivar,
  onBorrar,
}: {
  x: ArchivoInfo;
  puede: boolean;
  conTipo?: boolean;
  onActivar: (id: number, activo: boolean) => void;
  onBorrar: (x: ArchivoInfo) => void;
}) {
  const avisos = x.resumen?.avisos ?? [];
  const Icono = x.tipo === "compras_herramientas" && x.resumen?.contenedor ? Container : FileSpreadsheet;
  return (
    <li className={cn("flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-surface-2", !x.activo && "opacity-70")}>
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border", x.activo ? "border-good/30 bg-good-wash text-good" : "border-border bg-surface-2 text-ink-3")}>
        <Icono className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium" title={x.nombre}>
            {x.nombre}
          </span>
          {avisos.length > 0 && (
            <span title={avisos.join("\n")} className="shrink-0 text-warning">
              <TriangleAlert className="size-3.5" />
            </span>
          )}
        </div>
        <div className="truncate text-[11.5px] text-ink-3">
          {[conTipo ? x.etiqueta : null, detalleArchivo(x), bytes(x.bytes), `${haceCuanto(x.subido)}${x.subido_por ? ` · ${x.subido_por}` : ""}`].filter(Boolean).join(" · ")}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className={cn("mr-1 hidden text-[11px] sm:inline", x.activo ? "text-good" : "text-ink-3")}>{x.activo ? "Activo" : "Inactivo"}</span>
        <Interruptor activo={x.activo} deshabilitado={!puede} etiqueta={`${x.activo ? "Desactivar" : "Activar"} ${x.nombre}`} onChange={(v) => onActivar(x.id, v)} />
        <a href={`/api/archivos/${x.id}/descargar`} download className="ml-1 rounded-md p-1.5 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label={`Descargar ${x.nombre}`} title="Descargar">
          <Download className="size-3.5" />
        </a>
        {puede && (
          <button onClick={() => onBorrar(x)} className="rounded-md p-1.5 text-ink-3 hover:bg-critical-wash hover:text-critical" aria-label={`Eliminar ${x.nombre}`} title="Eliminar">
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    </li>
  );
}

// nombres cortos para las pestañas (los largos están en cada fila)
const CORTO: Record<string, string> = {
  ventas: "Ventas",
  maestro: "Maestro",
  historico: "EDINTOR",
  taller: "Taller",
  compras_herramientas: "Contenedores",
  pedidos: "Pedidos",
};

export function PanelArchivos({
  abierto,
  tipoInicial,
  datos,
  puede,
  onCerrar,
  onActivar,
  onBorrar,
}: {
  abierto: boolean;
  /** null = todos los tipos (con pestañas); un tipo = la ventanita chica de ese tipo */
  tipoInicial: string | null;
  datos: Archivos | undefined;
  puede: boolean;
  onCerrar: () => void;
  onActivar: (id: number, activo: boolean) => void;
  onBorrar: (x: ArchivoInfo) => void;
}) {
  const [tipo, setTipo] = useState<string>("todos");
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState<"todos" | "activos" | "inactivos">("todos");
  const solo = tipoInicial;
  const tipoVer = solo ?? tipo;
  const archivos = useMemo(() => datos?.archivos ?? [], [datos]);
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return archivos.filter(
      (x) =>
        (tipoVer === "todos" || x.tipo === tipoVer) &&
        (estado === "todos" || (estado === "activos") === x.activo) &&
        (!t || x.nombre.toLowerCase().includes(t) || detalleArchivo(x).toLowerCase().includes(t)),
    );
  }, [archivos, tipoVer, estado, q]);
  const etiqueta = solo ? datos?.tipos.find((t) => t.tipo === solo)?.etiqueta : null;
  const nActivos = lista.filter((x) => x.activo).length;

  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      ancho={solo ? 640 : 900}
      titulo={etiqueta ?? "Archivos cargados"}
      descripcion={
        solo
          ? `${cuenta(lista.length, "archivo")} · ${cuenta(nActivos, "activo")}. Desactivá uno para que la próxima corrida no lo use, sin borrarlo.`
          : "Todo lo que se subió. Desactivá un archivo para que la próxima corrida no lo use, sin borrarlo."
      }
    >
      <div className="-mx-5 -mb-5">
      <div className="flex flex-wrap items-center gap-2 border-y border-border bg-surface-2 px-5 py-2.5">
        {!solo && (
          <div className="max-w-full overflow-x-auto">
            <Segmentado
              tamano="sm"
              valor={tipo}
              onChange={setTipo}
              opciones={[
                { valor: "todos", label: "Todos", contador: archivos.length },
                ...(datos?.tipos ?? [])
                  .filter((t) => archivos.some((x) => x.tipo === t.tipo))
                  .map((t) => ({ valor: t.tipo, label: CORTO[t.tipo] ?? t.etiqueta, contador: archivos.filter((x) => x.tipo === t.tipo).length })),
              ]}
            />
          </div>
        )}
        <Segmentado
          tamano="sm"
          valor={estado}
          onChange={setEstado}
          opciones={[
            { valor: "todos", label: "Todos" },
            { valor: "activos", label: "Activos" },
            { valor: "inactivos", label: "Inactivos" },
          ]}
        />
        <Campo icono={<Search className="size-3.5" />} placeholder="Buscar por nombre o contenedor" value={q} onChange={(e) => setQ(e.target.value)} className="ml-auto h-7 w-full text-[12.5px] sm:w-56" />
      </div>
      <ul className="max-h-[56vh] divide-y divide-border overflow-y-auto">
        {lista.map((x) => (
          <FilaArchivo key={x.id} x={x} puede={puede} conTipo={!solo && tipoVer === "todos"} onActivar={onActivar} onBorrar={onBorrar} />
        ))}
        {!lista.length && <li className="px-5 py-10 text-center text-[12.5px] text-ink-3">No hay archivos con ese filtro.</li>}
      </ul>
      </div>
    </Dialogo>
  );
}
