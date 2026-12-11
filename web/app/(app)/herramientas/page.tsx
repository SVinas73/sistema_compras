"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowDown, ArrowUp, Container, Download, Upload, Wrench, ChevronRight, PackageX } from "lucide-react";
import { rutaFamilia } from "@/lib/navegacion";
import { api, type Herramientas } from "@/lib/api";
import { cuenta, fechaCorta, num, pct, usd } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Campo } from "@/components/ui/campo";
import { Segmentado } from "@/components/ui/segmentado";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Dispersion } from "@/components/charts/areas";
import { Dialogo } from "@/components/ui/dialogo";

function Delta({ actual, previo }: { actual: number | null; previo: number | null }) {
  if (actual == null || !previo) return null;
  const d = actual / previo - 1;
  const sube = d >= 0;
  return (
    <span className="tnum inline-flex items-center gap-0.5 text-[11.5px] text-ink-3" title="Contra los 12 meses anteriores">
      {sube ? <ArrowUp className="size-3 text-good" /> : <ArrowDown className="size-3 text-serious" />}
      {pct(Math.abs(d), 0)}
    </span>
  );
}

type Col = "contenedor" | "herr12" | "rep12" | "ratio" | "inversion";

export default function HerramientasPagina() {
  const router = useRouter();
  const { data, isLoading } = useQuery({ queryKey: ["herramientas"], queryFn: () => api<Herramientas>("/herramientas") });
  const [vista, setVista] = useState<"con" | "todas">("con");
  const [q, setQ] = useState("");
  const [orden, setOrden] = useState<Col>("contenedor");
  const [verSin, setVerSin] = useState(false);

  const fams = useMemo(() => data?.familias ?? [], [data]);
  const conHerr = fams.filter((f) => (f.herr12 ?? 0) > 0 || (f.en_contenedor ?? 0) > 0);
  const filas = useMemo(() => {
    const base = (vista === "con" ? conHerr : fams).filter(
      (f) => !q || f.familia.toLowerCase().includes(q.toLowerCase()) || (f.maquina ?? "").toLowerCase().includes(q.toLowerCase()),
    );
    const v = (f: (typeof fams)[number]) =>
      orden === "ratio"
        ? f.repuestos_por_herramienta ?? -1
        : orden === "herr12"
          ? f.herr12 ?? -1
          : orden === "contenedor"
            ? (f.en_contenedor ?? 0) * 1e6 + (f.herr12 ?? 0) * 1e3 + f.rep12 / 1e3
            : (f[orden] as number);
    return [...base].sort((a, b) => v(b) - v(a));
  }, [fams, conHerr, vista, q, orden]);

  if (isLoading || !data)
    return (
      <Pagina>
        <Encabezado titulo="Herramientas" sub="Cargando…" />
        <div className="px-8">
          <Cargando alto={380} className="rounded-xl" />
        </div>
      </Pagina>
    );

  const totHerr = conHerr.reduce((a, f) => a + (f.herr12 ?? 0), 0);
  const totRep = conHerr.reduce((a, f) => a + f.rep12, 0);
  const totExtra = fams.reduce((a, f) => a + (f.extra_u ?? 0), 0);
  const totAjust = fams.reduce((a, f) => a + (f.ajustados ?? 0), 0);

  const Th = ({ c, children }: { c?: Col; children: React.ReactNode }) => (
    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
      {c ? (
        <button onClick={() => setOrden(c)} className={cn("inline-flex items-center gap-1 hover:text-ink", orden === c && "text-ink")}>
          {children}
          {orden === c && <ArrowDown className="size-3" />}
        </button>
      ) : (
        children
      )}
    </th>
  );

  return (
    <Pagina>
      <Encabezado
        titulo="Herramientas"
        sub="Contenedores de herramientas que llegan y cuánto se venden los repuestos de cada máquina. Lo que viene en contenedores sube un poco la compra de los repuestos que se venden seguido; lo principal siempre es lo que vendió cada código."
        acciones={
          <>
            <Boton icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/archivos/plantilla/compras_herramientas")}>
              Plantilla
            </Boton>
            <Link href="/datos">
              <Boton variante="primario" icono={<Upload className="size-4" />}>
                Cargar loading list
              </Boton>
            </Link>
          </>
        }
      />
      <div className="space-y-4 px-8">
        {!data.hay_datos ? (
          <Card>
            <Vacio
              icono={<Wrench />}
              titulo="Todavía no cargaste contenedores de herramientas"
              texto="Subí la loading list de cada contenedor tal cual llega (por ejemplo «Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx»). Quedan todas guardadas como historial y se usan para la compra de repuestos de esas máquinas."
              accion={
                <div className="flex gap-2">
                  <Boton icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/archivos/plantilla/compras_herramientas")}>
                    Bajar plantilla
                  </Boton>
                  <Link href="/datos">
                    <Boton variante="primario" icono={<Upload className="size-4" />}>
                      Ir a Datos
                    </Boton>
                  </Link>
                </div>
              }
            />
          </Card>
        ) : (
          <>
            {!!data.contenedores?.length && (
              <Card>
                <CardHeader
                  titulo="Contenedores cargados"
                  sub={`Los de los últimos ${data.ventana_meses ?? 6} meses y los que vienen suben hasta ${data.tope_pct ?? 30}% el objetivo de los repuestos de sus máquinas`}
                  acciones={
                    data.sin_repuestos?.length ? (
                      <Boton tamano="sm" icono={<PackageX className="size-3.5" />} onClick={() => setVerSin(true)}>
                        {cuenta(data.sin_repuestos.length, "herramienta")} sin repuestos
                      </Boton>
                    ) : undefined
                  }
                />
                <div className="grid grid-cols-1 gap-3 px-5 pb-5 pt-3 sm:grid-cols-2 xl:grid-cols-3">
                  {data.contenedores.slice(0, 9).map((c, i) => (
                    <motion.div
                      key={c.archivo_id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.04 }}
                      className={cn("rounded-xl border p-4", c.vigente ? "border-accent/35 bg-accent-wash/60" : "border-border bg-surface-2")}
                      title={c.archivo}
                    >
                      <div className="flex items-center gap-2">
                        <span className={cn("grid size-8 place-items-center rounded-lg", c.vigente ? "bg-accent text-white" : "bg-surface-3 text-ink-3")}>
                          <Container className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[13px] font-semibold">{c.contenedor || "Compra"}</div>
                          <div className="text-[11.5px] text-ink-3">{[c.marca, fechaCorta(c.fecha)].filter(Boolean).join(" · ")}</div>
                        </div>
                        <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", c.vigente ? "bg-accent/15 text-accent-strong" : "bg-surface-3 text-ink-3")}>
                          {c.vigente ? "Suma a la compra" : "Historial"}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 text-[11.5px] text-ink-3">
                        <div>
                          <div className="tnum text-[15px] font-semibold text-ink">{num(c.unidades)}</div>
                          unidades
                        </div>
                        <div>
                          <div className="tnum text-[15px] font-semibold text-ink">{num(c.herramientas)}</div>
                          códigos
                        </div>
                        <div>
                          <div className="tnum text-[15px] font-semibold text-ink">{num(c.con_repuestos)}</div>
                          con repuestos
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </Card>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                ["Máquinas con contenedores", num(conHerr.length), `de ${num(fams.length)} máquinas con repuestos`],
                ["Herramientas compradas (12 meses)", num(totHerr), totExtra > 0 ? `+${num(totExtra)} u. de repuestos en el objetivo (${cuenta(totAjust, "código")})` : "según los contenedores cargados"],
                ["Repuestos vendidos de esas máquinas", num(totRep), totHerr ? `${num(totRep / totHerr, 2)} repuestos por herramienta` : ""],
              ].map(([l, v, p], i) => (
                <motion.div key={l} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="card p-5">
                  <div className="text-[12.5px] font-medium text-ink-2">{l}</div>
                  <div className="mt-3 text-[30px] font-semibold leading-none tracking-[-0.03em]">{v}</div>
                  <div className="mt-2 text-[12px] text-ink-3">{p}</div>
                </motion.div>
              ))}
            </div>

            {conHerr.length > 0 && (
              <Card>
                <CardHeader titulo="Herramientas compradas contra repuestos vendidos" sub="Cada punto es una máquina (últimos 12 meses, escala logarítmica) · clic para abrirla" />
                <div className="px-5 pb-5 pt-4">
                  <Dispersion
                    puntos={conHerr.map((f) => ({ id: f.familia, x: f.herr12 ?? 0, y: f.rep12, label: f.familia, detalle: f.maquina, destacado: f.a_comprar > 0 }))}
                    etiquetaX="Herramientas compradas"
                    etiquetaY="Repuestos vendidos"
                    onClick={(id) => router.push(rutaFamilia(id))}
                  />
                </div>
              </Card>
            )}
          </>
        )}

        <Card>
          <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
            <h3 className="mr-auto text-[13.5px] font-semibold">Máquinas</h3>
            <Campo placeholder="Buscar máquina" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
            <Segmentado
              valor={vista}
              onChange={setVista}
              opciones={[
                { valor: "con", label: "Con contenedores", contador: conHerr.length },
                { valor: "todas", label: "Todas", contador: fams.length },
              ]}
            />
          </div>
          <div className="mt-3 max-h-[560px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10 bg-surface-2">
                <tr className="border-y border-border text-left text-[11.5px] text-ink-3">
                  <th className="px-5 py-2 font-medium">Máquina</th>
                  <Th c="contenedor">En contenedor</Th>
                  <Th c="herr12">Herramientas 12 m</Th>
                  <Th c="rep12">Repuestos 12 m</Th>
                  <Th c="ratio">Rep. / herram.</Th>
                  <Th>A comprar</Th>
                  <Th c="inversion">Inversión</Th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {filas.slice(0, 300).map((f) => (
                  <tr key={f.familia} onClick={() => router.push(rutaFamilia(f.familia))} className="group cursor-pointer border-b border-border last:border-0 hover:bg-surface-2">
                    <td className="max-w-[380px] px-5 py-2.5">
                      <div className="font-mono text-[12.5px] font-medium">{f.familia}</div>
                      <div className="truncate text-[11.5px] text-ink-3">{f.maquina}</div>
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">
                      {f.en_contenedor ? (
                        <>
                          <div className="font-medium text-accent-strong">{num(f.en_contenedor)}</div>
                          <div className="truncate text-[11px] text-ink-3" title={f.proximo ?? ""}>
                            {f.ajustados ? `${cuenta(f.ajustados, "repuesto")} suben` : f.proximo}
                          </div>
                        </>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">
                      <div className="font-medium">{f.herr12 == null ? <span className="font-normal text-ink-3">—</span> : num(f.herr12)}</div>
                      <Delta actual={f.herr12} previo={f.herr_prev} />
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">
                      <div>{num(f.rep12)}</div>
                      <Delta actual={f.rep12} previo={f.rep_prev} />
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">{f.repuestos_por_herramienta == null ? <span className="text-ink-3">—</span> : num(f.repuestos_por_herramienta, 2)}</td>
                    <td className="tnum px-3 py-2.5 text-right">
                      {f.a_comprar} <span className="text-ink-3">de {f.skus}</span>
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2.5 text-right">{usd(f.inversion)}</td>
                    <td className="pr-3">
                      <ChevronRight className="size-4 text-ink-3 opacity-0 group-hover:opacity-100" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filas.length === 0 && <Vacio titulo="Sin máquinas para mostrar" />}
          </div>
        </Card>
      </div>
      <Dialogo
        abierto={verSin}
        onCerrar={() => setVerSin(false)}
        titulo="Herramientas sin repuestos en el sistema"
        descripcion="Vienen en los contenedores pero ningún repuesto de la planilla de ventas lleva su código. No cambian la compra; si son máquinas nuevas, sus repuestos se pedirán en las planillas NUE."
        ancho={560}
      >
        <div className="max-h-[52vh] overflow-auto px-5 pb-5">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-surface text-left text-[11px] text-ink-3">
              <tr className="border-b border-border">
                <th className="py-2 font-medium">Código</th>
                <th className="py-2 font-medium">Producto</th>
                <th className="py-2 font-medium">Contenedor</th>
                <th className="py-2 text-right font-medium">Cant.</th>
              </tr>
            </thead>
            <tbody>
              {(data.sin_repuestos ?? []).map((r, i) => (
                <tr key={`${r.cod}-${i}`} className="border-b border-border last:border-0">
                  <td className="py-1.5 font-mono">{r.cod}</td>
                  <td className="max-w-[200px] truncate py-1.5 text-ink-2">{r.nombre}</td>
                  <td className="py-1.5 font-mono text-ink-3">{r.contenedor}</td>
                  <td className="tnum py-1.5 text-right">{num(r.cantidad)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Dialogo>
    </Pagina>
  );
}
