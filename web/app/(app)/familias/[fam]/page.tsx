"use client";
import Link from "next/link";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Boxes } from "lucide-react";
import { api, type Familia } from "@/lib/api";
import { useSku } from "@/lib/navegacion";
import { mesCorto, mesLargo, num, usd } from "@/lib/format";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Card, CardHeader } from "@/components/ui/card";
import { BadgeUrgencia } from "@/components/ui/badges";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Lineas } from "@/components/charts/lineas";

export default function FamiliaPagina({ params }: { params: Promise<{ fam: string }> }) {
  const { fam } = use(params);
  const familia = decodeURIComponent(fam);
  const { abrir } = useSku();
  const { data: f, isLoading, error } = useQuery({ queryKey: ["familia", familia], queryFn: () => api<Familia>(`/familias/${encodeURIComponent(familia)}`) });

  const volver = (
    <Link href="/herramientas" className="mb-3 inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">
      <ArrowLeft className="size-3.5" /> Máquinas
    </Link>
  );
  if (error)
    return (
      <Pagina>
        <Encabezado titulo={familia} />
        <Card className="mx-8">
          <Vacio icono={<Boxes />} titulo="No se encontró la máquina" />
        </Card>
      </Pagina>
    );
  if (isLoading || !f)
    return (
      <Pagina>
        <Encabezado titulo={<span className="font-mono">{familia}</span>} sub="Cargando…" />
        <div className="px-8">
          <Cargando alto={300} className="rounded-xl" />
        </div>
      </Pagina>
    );

  const serie = f.serie.slice(-36);
  const hayHerr = serie.some((s) => (s.herramientas ?? 0) > 0);

  return (
    <Pagina>
      <Encabezado antes={volver} titulo={<span className="font-mono">{f.familia}</span>} sub={f.maquina ?? "Máquina sin nombre en el maestro"} />
      <div className="space-y-4 px-8">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            ["Códigos de repuesto", num(f.totales.skus)],
            ["A comprar", num(f.totales.a_comprar)],
            ["Inversión sugerida", usd(f.totales.inversion)],
            ["Herramientas compradas", f.totales.herramientas_compradas ? num(f.totales.herramientas_compradas) : "—"],
          ].map(([l, v]) => (
            <div key={l} className="card p-5">
              <div className="text-[12.5px] font-medium text-ink-2">{l}</div>
              <div className="mt-2.5 text-[26px] font-semibold leading-none tracking-[-0.03em]">{v}</div>
            </div>
          ))}
        </div>

        {/* múltiplos pequeños: misma X, cada medida con su propio eje (nunca doble eje) */}
        <Card>
          <CardHeader titulo="Repuestos vendidos por mes" sub="Todos los códigos de esta máquina" />
          <div className="px-5 pb-5 pt-4">
            <Lineas
              titulo="Repuestos vendidos por mes"
              x={serie.map((s) => s.mes)}
              formatoX={(m) => mesCorto(m)}
              tituloTooltip={(m) => <span className="capitalize">{mesLargo(m)}</span>}
              series={[{ id: "r", label: "Repuestos", color: "var(--s1)", valores: serie.map((s) => s.repuestos) }]}
              leyenda={false}
              formato={(v) => `${num(v)} u.`}
              alto={200}
            />
          </div>
        </Card>
        {hayHerr && (
          <Card>
            <CardHeader titulo="Herramientas compradas por mes" sub="Según los archivos de compras de herramientas" />
            <div className="px-5 pb-5 pt-4">
              <Lineas
                titulo="Herramientas compradas por mes"
                x={serie.map((s) => s.mes)}
                formatoX={(m) => mesCorto(m)}
                tituloTooltip={(m) => <span className="capitalize">{mesLargo(m)}</span>}
                series={[{ id: "h", label: "Herramientas", color: "var(--s2)", valores: serie.map((s) => s.herramientas ?? 0), marcadores: true }]}
                leyenda={false}
                formato={(v) => `${num(v)} u.`}
                alto={170}
                curva="recta"
              />
            </div>
          </Card>
        )}

        <Card>
          <CardHeader titulo="Repuestos de esta máquina" sub="Primero los que hay que comprar · clic para ver el detalle" />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                  <th className="px-5 py-2 font-medium">Repuesto</th>
                  <th className="px-3 py-2 text-right font-medium">Vendido 3 m</th>
                  <th className="px-3 py-2 text-right font-medium">Stock</th>
                  <th className="px-3 py-2 text-right font-medium">Comprar</th>
                  <th className="px-3 py-2 text-right font-medium">Inversión</th>
                  <th className="px-5 py-2 font-medium">Urgencia</th>
                </tr>
              </thead>
              <tbody>
                {f.skus.map((s) => (
                  <tr key={s.cod} onClick={() => abrir(s.cod)} className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2">
                    <td className="px-5 py-2.5">
                      <span className="font-mono text-[12.5px] font-medium">{s.cod}</span> <span className="text-ink-2">{s.nom}</span>
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">{num(s.ventas_3m)}</td>
                    <td className="tnum px-3 py-2.5 text-right">{num(s.stock)}</td>
                    <td className="tnum px-3 py-2.5 text-right font-semibold">{s.comprar ? num(s.comprar) : <span className="font-normal text-ink-3">—</span>}</td>
                    <td className="tnum px-3 py-2.5 text-right">{s.comprar ? usd(s.inversion) : <span className="text-ink-3">—</span>}</td>
                    <td className="px-5 py-2.5">{s.comprar > 0 ? <BadgeUrgencia u={s.urgencia} /> : <span className="text-[12px] text-ink-3">Sin compra</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </Pagina>
  );
}
