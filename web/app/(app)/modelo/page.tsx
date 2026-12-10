"use client";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { CircleCheck, CircleX, Target } from "lucide-react";
import { api, type Modelo } from "@/lib/api";
import { mesCorto, mesLargo, num, pct } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Card, CardHeader } from "@/components/ui/card";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { Lineas } from "@/components/charts/lineas";
import { ColumnasAgrupadas } from "@/components/charts/columnas";
import { Calibracion, Treemap } from "@/components/charts/areas";

const ap = (i: number) => ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.45, delay: 0.05 * i, ease: [0.16, 1, 0.3, 1] as const } });

function Tile({ label, valor, pie, i }: { label: string; valor: React.ReactNode; pie: React.ReactNode; i: number }) {
  return (
    <motion.div {...ap(i)} className="card p-5">
      <div className="text-[12.5px] font-medium text-ink-2">{label}</div>
      <div className="mt-3 text-[30px] font-semibold leading-none tracking-[-0.03em]">{valor}</div>
      <div className="mt-2 text-[12px] text-ink-3">{pie}</div>
    </motion.div>
  );
}

export default function ModeloPagina() {
  const { data: m, isLoading, error } = useQuery({ queryKey: ["modelo"], queryFn: () => api<Modelo>("/modelo") });

  if (error)
    return (
      <Pagina>
        <Encabezado titulo="Precisión del pronóstico" />
        <Card className="mx-8">
          <Vacio icono={<Target />} titulo="Todavía no hay mediciones" texto="Se generan al procesar los datos." />
        </Card>
      </Pagina>
    );
  if (isLoading || !m)
    return (
      <Pagina>
        <Encabezado titulo="Precisión del pronóstico" sub="Cargando…" />
        <div className="grid grid-cols-4 gap-4 px-8">
          {[0, 1, 2, 3].map((i) => (
            <Cargando key={i} alto={126} className="rounded-xl" />
          ))}
        </div>
      </Pagina>
    );

  const p = m.promedio;
  const gana = m.cortes.filter((c) => c.wape < c.wape_baseline).length;
  const mejora = 1 - p.wape / p.wape_baseline;
  const cortes = m.cortes.map((c) => c.corte);

  return (
    <Pagina>
      <Encabezado
        titulo="Precisión del pronóstico"
        sub={
          <>
            Medido con backtest: en cada fecha de corte el modelo sólo ve los datos hasta ese mes y se compara con lo que se vendió después. {m.cortes.length} cortes · ~{num(p.n)} repuestos por corte.
          </>
        }
      />
      <div className="space-y-4 px-8">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Tile i={0} label="Menos error que el promedio simple" valor={`${(mejora * 100).toFixed(1).replace(".", ",")}%`} pie={`WAPE ${pct(p.wape, 1)} contra ${pct(p.wape_baseline, 1)} de usar el promedio de 3 meses`} />
          <Tile i={1} label="Cortes donde le gana al promedio" valor={`${gana} de ${m.cortes.length}`} pie="Cada corte es una orden simulada en el pasado" />
          <Tile i={2} label="El rango P90 alcanzó" valor={pct(p.cobertura_p90, 1)} pie="de las veces · lo esperable es 90%" />
          <Tile
            i={3}
            label="Sesgo"
            valor={`${p.sesgo > 0 ? "+" : "−"}${pct(Math.abs(p.sesgo), 1)}`}
            pie={p.sesgo < 0 ? "Pronostica un poco menos de lo que se vende; los rangos lo compensan" : "Pronostica un poco más de lo que se vende"}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <motion.div {...ap(4)}>
            <Card className="h-full">
              <CardHeader titulo="Error en cada corte" sub="WAPE: error absoluto total ÷ unidades vendidas. Más bajo es mejor." />
              <div className="px-5 pb-5 pt-4">
                <Lineas
                  titulo="Error por corte"
                  x={cortes}
                  formatoX={(c) => mesCorto(c)}
                  tituloTooltip={(c) => <span className="capitalize">Corte {mesLargo(c)}</span>}
                  series={[
                    { id: "final", label: "Pronóstico final (combinado)", color: "var(--s1)", valores: m.cortes.map((c) => c.wape), marcadores: true },
                    { id: "base", label: "Promedio de 3 meses", color: "var(--ink-3)", valores: m.cortes.map((c) => c.wape_baseline), marcadores: true, guion: true },
                    { id: "solo", label: "Sólo el modelo", color: "var(--s3)", valores: m.cortes.map((c) => c.wape_modelo_solo), marcadores: true },
                  ]}
                  desdeCero={false}
                  formato={(v) => pct(v, 1)}
                  formatoEje={(v) => pct(v)}
                  alto={250}
                  curva="recta"
                />
              </div>
            </Card>
          </motion.div>
          <motion.div {...ap(5)}>
            <Card className="h-full">
              <CardHeader titulo="¿Los rangos dicen la verdad?" sub="Qué porcentaje de las veces la venta real quedó dentro de cada rango" />
              <div className="px-5 pb-5 pt-4">
                <Calibracion puntos={m.calibracion} alto={250} />
              </div>
            </Card>
          </motion.div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <motion.div {...ap(6)}>
            <Card className="h-full">
              <CardHeader titulo="Total pronosticado contra total vendido" sub="Suma de los próximos 3 meses de todo el catálogo, en cada corte" />
              <div className="px-5 pb-5 pt-4">
                <Lineas
                  titulo="Total pronosticado vs vendido"
                  x={m.agregado.map((a) => a.corte)}
                  formatoX={(c) => mesCorto(c)}
                  tituloTooltip={(c) => <span className="capitalize">Corte {mesLargo(c)}</span>}
                  series={[
                    { id: "real", label: "Vendido", color: "var(--s2)", valores: m.agregado.map((a) => a.real), marcadores: true },
                    { id: "pred", label: "Pronosticado", color: "var(--s1)", valores: m.agregado.map((a) => a.pred), marcadores: true },
                    { id: "base", label: "Promedio de 3 meses", color: "var(--ink-3)", valores: m.agregado.map((a) => a.baseline), guion: true },
                  ]}
                  formato={(v) => `${num(v)} u.`}
                  alto={240}
                  curva="recta"
                />
              </div>
            </Card>
          </motion.div>
          <motion.div {...ap(7)}>
            <Card className="h-full">
              <CardHeader titulo="Error según cuánto rota el repuesto" sub="En los que no se venden hace tiempo el promedio da 0 y acierta por definición; el modelo deja margen a propósito" />
              <div className="px-5 pb-5 pt-4">
                <ColumnasAgrupadas
                  titulo="WAPE por segmento"
                  categorias={m.segmentos.map((s) => s.segmento)}
                  series={[
                    { id: "m", label: "Pronóstico final", color: "var(--s1)", valores: m.segmentos.map((s) => s.wape) },
                    { id: "b", label: "Promedio de 3 meses", color: "var(--muted-mark)", valores: m.segmentos.map((s) => s.wape_baseline) },
                  ]}
                  formato={(v) => pct(v, 1)}
                  formatoEje={(v) => pct(v)}
                  alto={240}
                />
              </div>
            </Card>
          </motion.div>
        </div>

        <motion.div {...ap(8)}>
          <Card>
            <CardHeader titulo="Qué mira el modelo" sub="Peso de cada señal en las decisiones de los árboles (ganancia normalizada). Área proporcional a la importancia." />
            <div className="px-5 pb-5 pt-4">
              <Treemap
                mono={false}
                titulo="Importancia de las señales"
                etiquetaValor="de la importancia"
                items={m.importancia.map((i) => ({ id: i.feature, label: i.etiqueta, valor: i.importancia, detalle: i.feature }))}
                formato={(v) => pct(v, 1)}
                alto={240}
              />
            </div>
          </Card>
        </motion.div>

        {m.boletin.length > 0 && (
          <motion.div {...ap(9)}>
            <Card>
              <CardHeader titulo="Aprendizaje: cómo les fue a las órdenes anteriores" sub="Cada vez que se procesa, el sistema evalúa las predicciones guardadas de corridas pasadas contra lo que se vendió de verdad" />
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                      <th className="px-5 py-2 font-medium">Orden del corte</th>
                      <th className="px-3 py-2 font-medium">Evaluada con datos hasta</th>
                      <th className="px-3 py-2 text-right font-medium">Repuestos</th>
                      <th className="px-3 py-2 text-right font-medium">Error modelo</th>
                      <th className="px-3 py-2 text-right font-medium">Error promedio</th>
                      <th className="px-3 py-2 text-right font-medium">P80</th>
                      <th className="px-3 py-2 text-right font-medium">P90</th>
                      <th className="px-5 py-2 text-right font-medium">P95</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.boletin.map((b) => {
                      const ok = Number(b.mae_modelo) <= Number(b.mae_baseline);
                      return (
                        <tr key={String(b.corte)} className="border-b border-border last:border-0">
                          <td className="px-5 py-2.5 font-medium capitalize">{mesLargo(String(b.corte))}</td>
                          <td className="px-3 py-2.5 capitalize text-ink-2">{mesLargo(String(b.evaluado_con_datos_hasta))}</td>
                          <td className="tnum px-3 py-2.5 text-right">{num(Number(b.n_skus))}</td>
                          <td className="tnum px-3 py-2.5 text-right">
                            <span className="inline-flex items-center gap-1.5">
                              {ok ? <CircleCheck className="size-3.5 text-good" /> : <CircleX className="size-3.5 text-critical" />}
                              {num(Number(b.mae_modelo), 2)}
                            </span>
                          </td>
                          <td className="tnum px-3 py-2.5 text-right text-ink-2">{num(Number(b.mae_baseline), 2)}</td>
                          {(["cobertura_p80", "cobertura_p90", "cobertura_p95"] as const).map((k, i) => (
                            <td key={k} className={cn("tnum py-2.5 text-right", i === 2 ? "px-5" : "px-3")}>
                              {pct(Number(b[k]), 1)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="px-5 py-3 text-[12px] text-ink-3">Error = MAE (unidades por repuesto en 3 meses). ✓ cuando el modelo erra igual o menos que el promedio simple.</p>
            </Card>
          </motion.div>
        )}
      </div>
    </Pagina>
  );
}
