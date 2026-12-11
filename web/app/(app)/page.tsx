"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowRight, Download, TriangleAlert, Upload, Database, ChevronRight, Target, Container } from "lucide-react";
import { api, type Tablero } from "@/lib/api";
import { useSku, rutaFamilia } from "@/lib/navegacion";
import { fechaHora, mesLargo, num, pct, usd } from "@/lib/format";
import { URGENCIA } from "@/lib/urgencia";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Numero } from "@/components/ui/numero";
import { BadgeUrgencia } from "@/components/ui/badges";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { SerieTemporal } from "@/components/charts/serie-temporal";
import { Histograma } from "@/components/charts/columnas";
import { MapaCalor, Treemap } from "@/components/charts/areas";

const aparecer = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.45, delay: 0.05 * i, ease: [0.16, 1, 0.3, 1] as const },
});

function Kpi({ label, children, pie, className, i = 0 }: { label: string; children: React.ReactNode; pie?: React.ReactNode; className?: string; i?: number }) {
  return (
    <motion.div {...aparecer(i)} className={cn("card flex flex-col justify-between p-5", className)}>
      <div className="text-[12.5px] font-medium text-ink-2">{label}</div>
      <div className="mt-3">{children}</div>
      {pie && <div className="mt-2 text-[12px] text-ink-3">{pie}</div>}
    </motion.div>
  );
}

function BarraDecisiones({ d }: { d: Record<string, number> }) {
  const total = (d.pendiente ?? 0) + (d.aprobado ?? 0) + (d.descartado ?? 0) || 1;
  const partes = [
    { k: "aprobado", color: "var(--good)", label: "Aprobados" },
    { k: "descartado", color: "var(--ink-3)", label: "Descartados" },
    { k: "pendiente", color: "var(--surface-3)", label: "Pendientes" },
  ];
  return (
    <div>
      <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
        {partes.map((p) =>
          d[p.k] ? (
            <motion.span
              key={p.k}
              initial={{ width: 0 }}
              animate={{ width: `${(d[p.k] / total) * 100}%` }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
              className="h-full min-w-[3px] first:rounded-l-full last:rounded-r-full"
              style={{ background: p.color, boxShadow: p.k === "pendiente" ? "inset 0 0 0 1px var(--border)" : undefined }}
              title={`${p.label}: ${d[p.k]}`}
            />
          ) : null,
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        {partes.map((p) => (
          <span key={p.k} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="size-2 rounded-full" style={{ background: p.color, boxShadow: p.k === "pendiente" ? "inset 0 0 0 1px var(--border-strong)" : undefined }} />
            <span className="tnum">{num(d[p.k] ?? 0)}</span> {p.label.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function TableroPagina() {
  const router = useRouter();
  const { abrir } = useSku();
  const { data: t, isLoading, isFetching } = useQuery({ queryKey: ["tablero"], queryFn: () => api<Tablero>("/tablero"), placeholderData: (p) => p });

  if (isLoading || !t)
    return (
      <Pagina>
        <Encabezado titulo="Tablero" sub="Cargando…" />
        <div className="grid grid-cols-4 gap-4 px-8">
          {[0, 1, 2, 3].map((i) => (
            <Cargando key={i} alto={132} className="rounded-xl" />
          ))}
          <Cargando alto={360} className="col-span-3 rounded-xl" />
          <Cargando alto={360} className="rounded-xl" />
        </div>
      </Pagina>
    );

  if (t.vacio)
    return (
      <Pagina>
        <Encabezado titulo="Tablero" />
        <Card className="mx-8">
          <Vacio
            icono={<Database />}
            titulo={t.en_curso ? "Procesando los datos…" : t.hay_ventas ? "Los datos están cargados, falta procesarlos" : "Todavía no hay datos"}
            texto={
              t.en_curso
                ? "En un par de minutos vas a ver la orden sugerida acá."
                : "Subí la planilla de ventas y stock (y si querés, el maestro de artículos y las compras de herramientas). Después tocá «Procesar»."
            }
            accion={
              <Link href="/datos">
                <Boton variante="primario" icono={<Upload className="size-4" />}>
                  Ir a Datos
                </Boton>
              </Link>
            }
          />
        </Card>
      </Pagina>
    );

  const k = t.kpis!;
  const f = t.frescura!;
  const mejora = k.wape != null && k.wape_baseline ? 1 - k.wape / k.wape_baseline : null;
  const vieja = f.nivel === "vieja" || f.nivel === "atencion";
  const fams = (t.familias ?? []).map((x) => ({ id: x.familia, label: x.familia, detalle: x.maquina, valor: x.usd, extra: `${x.skus} códigos` }));
  const usdTop = fams.reduce((a, b) => a + b.valor, 0);
  const binsCerca = (t.alcance ?? []).filter((b) => b.desde < 12);
  const masDeUnAnio = (t.alcance ?? []).filter((b) => b.desde >= 12).reduce((a, b) => a + b.skus, 0);
  const enRiesgo = (t.alcance ?? []).filter((b) => b.desde < 4).reduce((a, b) => a + b.skus, 0);

  return (
    <Pagina className={cn("transition-opacity", isFetching && "opacity-90")}>
      <Encabezado
        titulo="Tablero"
        sub={
          <>
            Orden sugerida con ventas hasta <span className="font-medium capitalize text-ink">{mesLargo(f.datos_hasta)}</span> · procesada {fechaHora(t.corrida_fin)}
          </>
        }
        acciones={
          <>
            <Boton icono={<Download className="size-4" />} onClick={() => (window.location.href = "/api/orden/export.xlsx")}>
              Exportar Excel
            </Boton>
            <Link href="/orden">
              <Boton variante="primario">
                Revisar la orden <ArrowRight className="size-4" />
              </Boton>
            </Link>
          </>
        }
      />

      <div className="space-y-4 px-8">
        {vieja && (
          <motion.div {...aparecer(0)} className="flex items-center gap-3 rounded-xl border border-warning/30 bg-warning-wash px-4 py-3">
            <TriangleAlert className="size-4 shrink-0 text-warning" />
            <p className="flex-1 text-[13px]">
              Las ventas cargadas llegan hasta <b className="font-semibold capitalize">{mesLargo(f.datos_hasta)}</b> (hace {f.meses} meses). La orden está calculada a esa fecha: el stock real hoy puede ser distinto.
            </p>
            <Link href="/datos">
              <Boton tamano="sm" icono={<Upload className="size-3.5" />}>
                Cargar ventas nuevas
              </Boton>
            </Link>
          </motion.div>
        )}

        {(t.contenedores?.ajustados ?? 0) > 0 && (
          <motion.div {...aparecer(0)} className="flex items-center gap-3 rounded-xl border border-accent/25 bg-accent-wash/60 px-4 py-2.5">
            <Container className="size-4 shrink-0 text-accent-strong" />
            <p className="flex-1 text-[12.5px] text-ink-2">
              Llegan herramientas en contenedores: <b className="font-semibold text-ink">{num(t.contenedores!.ajustados)}</b> repuestos de esas máquinas suben su objetivo (
              <span className="tnum">+{num(t.contenedores!.unidades_extra)}</span> u.). Lo principal sigue siendo lo que vendió cada repuesto.
            </p>
            <Link href="/herramientas" className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-accent-strong hover:underline">
              Ver contenedores <ChevronRight className="size-3.5" />
            </Link>
          </motion.div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.35fr)_repeat(3,minmax(0,1fr))]">
          <Kpi
            label="Inversión sugerida"
            i={0}
            pie={
              <>
                <span className="tnum">{num(k.skus)}</span> repuestos · <span className="tnum">{num(k.unidades)}</span> unidades
                {t.limite?.limite != null && (
                  <Link href="/orden" className="ml-1 rounded-full bg-surface-3 px-1.5 py-px text-[11px] font-medium text-ink-2 hover:text-ink" title={`${num(t.limite.fuera)} sugeridos quedan afuera (${usd(t.limite.usd_fuera)})`}>
                    límite {num(t.limite.limite)} de {num(t.limite.sugeridas)}
                  </Link>
                )}
              </>
            }
          >
            <Numero valor={k.inversion} formato={(v) => usd(v)} className="text-[44px] font-semibold leading-none tracking-[-0.035em]" />
          </Kpi>
          <Kpi label="Urgentes" i={1} pie="Críticos + altos: se agotan antes de que llegue el pedido">
            <div className="flex items-baseline gap-2">
              <Numero valor={k.criticos} formato={(v) => num(v)} className="text-[30px] font-semibold leading-none tracking-[-0.03em]" />
              <span className="text-[13px] text-ink-3">repuestos</span>
            </div>
          </Kpi>
          <Kpi label="Avance de la revisión" i={2}>
            <div className="mb-3 flex items-baseline gap-2">
              <span className="text-[30px] font-semibold leading-none tracking-[-0.03em]">
                {pct(((t.decisiones?.aprobado ?? 0) + (t.decisiones?.descartado ?? 0)) / Math.max(1, (t.decisiones?.pendiente ?? 0) + (t.decisiones?.aprobado ?? 0) + (t.decisiones?.descartado ?? 0)))}
              </span>
              <span className="text-[13px] text-ink-3">decidido</span>
            </div>
            <BarraDecisiones d={t.decisiones ?? {}} />
          </Kpi>
          <Kpi
            label="Precisión del pronóstico"
            i={3}
            pie={
              <Link href="/modelo" className="inline-flex items-center gap-1 hover:text-ink">
                Rango P90 acertó {pct(k.cobertura_p90, 0)} de las veces <ChevronRight className="size-3" />
              </Link>
            }
          >
            <div className="flex items-baseline gap-2">
              <span className="text-[30px] font-semibold leading-none tracking-[-0.03em]">{mejora == null ? "—" : `${(mejora * 100).toFixed(1).replace(".", ",")}%`}</span>
              <span className="text-[13px] text-ink-3">menos error</span>
            </div>
            <div className="mt-1.5 text-[12px] text-ink-3">que usar el promedio de los últimos 3 meses</div>
          </Kpi>
        </div>

        {/* serie + mapa de calor */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <motion.div {...aparecer(4)}>
            <Card className="h-full">
              <CardHeader
                titulo="Venta mensual de repuestos"
                sub={`Unidades vendidas en todo el catálogo y pronóstico de los próximos 3 meses (rango ±${pct(t.error_total_rel ?? 0, 0)} medido en backtest)`}
              />
              <div className="px-5 pb-5 pt-4">
                <SerieTemporal
                  historia={(t.serie ?? []).map((s) => ({ mes: s.mes, v: s.real }))}
                  pronostico={(t.pronostico ?? []).map((p) => ({ mes: p.mes, esperado: p.esperado, bandas: [{ lo: p.bajo, hi: p.alto }] }))}
                  etiquetaReal="Vendido"
                  etiquetaEsperado="Pronóstico"
                  etiquetasBandas={["Rango esperado"]}
                  alto={268}
                  titulo="Venta mensual de repuestos"
                />
              </div>
            </Card>
          </motion.div>
          <motion.div {...aparecer(5)}>
            <Card className="h-full">
              <CardHeader titulo="Urgencia por clase" sub="Inversión sugerida en cada cruce · clic para filtrar la orden" />
              <div className="px-5 pb-5 pt-4">
                <MapaCalor celdas={t.matriz ?? []} alto={276} />
              </div>
            </Card>
          </motion.div>
        </div>

        {/* cobertura + treemap */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <motion.div {...aparecer(6)}>
            <Card className="h-full">
              <CardHeader
                titulo="Cobertura del catálogo"
                sub={`${num(enRiesgo)} repuestos con venta no llegan a cubrir los 4 meses del proveedor · ${num(masDeUnAnio)} tienen stock para más de un año (no se muestran)`}
              />
              <div className="px-5 pb-4 pt-4">
                <Histograma bins={binsCerca} umbral={4} etiquetaUmbral="Plazo del proveedor: 4 meses" alto={236} ultimoAbierto={false} />
              </div>
            </Card>
          </motion.div>
          <motion.div {...aparecer(7)}>
            <Card className="h-full">
              <CardHeader
                titulo="Dónde va la inversión"
                sub={`Las ${fams.length} máquinas con más inversión sugerida (${pct(usdTop / (k.inversion || 1), 0)} del total) · clic para ver sus repuestos`}
              />
              <div className="px-5 pb-5 pt-4">
                <Treemap items={fams} alto={260} titulo="Inversión por máquina" onClick={(id) => router.push(rutaFamilia(id))} />
              </div>
            </Card>
          </motion.div>
        </div>

        {/* urgentes */}
        <motion.div {...aparecer(8)}>
          <Card>
            <CardHeader
              titulo="Lo más urgente sin decidir"
              sub="Ordenado por urgencia y venta reciente"
              acciones={
                <Link href="/orden?urgencia=alto">
                  <Boton tamano="sm" variante="fantasma">
                    Ver todos <ChevronRight className="size-3.5" />
                  </Boton>
                </Link>
              }
            />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-y border-border bg-surface-2 text-left text-[11.5px] font-medium text-ink-3">
                    <th className="px-5 py-2 font-medium">Repuesto</th>
                    <th className="px-3 py-2 font-medium">Urgencia</th>
                    <th className="px-3 py-2 text-right font-medium">Stock</th>
                    <th className="px-3 py-2 text-right font-medium">Vendido 3 m</th>
                    <th className="px-3 py-2 text-right font-medium">Alcanza</th>
                    <th className="px-3 py-2 text-right font-medium">Comprar</th>
                    <th className="px-5 py-2 text-right font-medium">Inversión</th>
                  </tr>
                </thead>
                <tbody>
                  {(t.urgentes ?? []).map((u) => (
                    <tr key={u.cod} onClick={() => abrir(u.cod)} className="group cursor-pointer border-b border-border last:border-0 hover:bg-surface-2">
                      <td className="max-w-[420px] px-5 py-2.5">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-[12.5px] font-medium">{u.cod}</span>
                          <span className="truncate text-ink-2">{u.nom}</span>
                        </div>
                        <div className="truncate text-[11.5px] text-ink-3">{u.maquina}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <BadgeUrgencia u={u.urgencia} />
                      </td>
                      <td className="tnum px-3 py-2.5 text-right">{num(u.stock)}</td>
                      <td className="tnum px-3 py-2.5 text-right">{num(u.ventas_3m)}</td>
                      <td className="tnum px-3 py-2.5 text-right text-ink-2">{u.alcance == null ? "—" : `${num(Math.max(0, u.alcance), 1)} m`}</td>
                      <td className="tnum px-3 py-2.5 text-right font-semibold">{num(u.cantidad)}</td>
                      <td className="tnum px-5 py-2.5 text-right">{usd(u.inversion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </motion.div>

        <p className="flex items-center gap-1.5 pt-2 text-[12px] text-ink-3">
          <Target className="size-3.5" /> Las urgencias usan un plazo de proveedor de 4 meses y un horizonte de 5. {URGENCIA.bajo.label}: {URGENCIA.bajo.desc.toLowerCase()}.
        </p>
      </div>
    </Pagina>
  );
}
