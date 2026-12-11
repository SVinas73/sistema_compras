"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  Info,
  RotateCcw,
  TriangleAlert,
  X,
  CircleMinus,
  ChevronRight,
  StickyNote,
  Container,
} from "lucide-react";
import { api, type Articulo } from "@/lib/api";
import { usePuedeEditar } from "@/lib/hooks";
import { useSku, rutaFamilia } from "@/lib/navegacion";
import { useAjustar } from "@/lib/orden";
import { fechaCorta, mesCorto, mesLargo, num, pct, usd } from "@/lib/format";
import { CLASE_DESC } from "@/lib/urgencia";
import { cn } from "@/lib/cn";
import { Hoja } from "@/components/ui/dialogo";
import { Boton } from "@/components/ui/button";
import { BadgeClase, BadgeUrgencia, Pill } from "@/components/ui/badges";
import { Stepper } from "@/components/ui/stepper";
import { Cargando, Vacio } from "@/components/ui/vacio";
import { SerieTemporal } from "@/components/charts/serie-temporal";
import { Lineas } from "@/components/charts/lineas";
import { Cascada } from "@/components/charts/columnas";

const TONO = {
  sube: { icon: ArrowUpRight, color: "var(--good)" },
  baja: { icon: ArrowDownRight, color: "var(--serious)" },
  alerta: { icon: TriangleAlert, color: "var(--critical)" },
  info: { icon: Info, color: "var(--accent-strong)" },
  neutro: { icon: CircleMinus, color: "var(--ink-3)" },
} as const;

function Seccion({ titulo, sub, children, className }: { titulo: string; sub?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("card p-5", className)}>
      <h3 className="text-[13.5px] font-semibold tracking-[-0.005em]">{titulo}</h3>
      {sub && <p className="mt-0.5 text-[12.5px] text-ink-3">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Dato({ label, valor, nota, alerta }: { label: string; valor: React.ReactNode; nota?: React.ReactNode; alerta?: boolean }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="text-[11.5px] text-ink-3">{label}</div>
      <div className={cn("mt-0.5 text-[17px] font-semibold tracking-[-0.01em]", alerta && "text-critical")}>{valor}</div>
      {nota && <div className="mt-0.5 truncate text-[11.5px] text-ink-3">{nota}</div>}
    </div>
  );
}

function BarraDecision({ a }: { a: Articulo }) {
  const puede = usePuedeEditar();
  const ajustar = useAjustar();
  const [nota, setNota] = useState<string | null>(null);
  const n = a.numeros;
  const caja = Math.max(1, Number(n.cant_master ?? 1));
  const cant = a.ajuste.cantidad;
  const fob = Number(n.Fob ?? 0);
  const est = a.ajuste.estado;
  const cambiar = (c: Parameters<typeof ajustar.mutate>[0]["cambio"], msg?: string) =>
    ajustar.mutate({ cod: a.cod, cambio: c }, { onSuccess: () => msg && toast.success(msg, { description: a.cod }) });

  return (
    <div className="border-b border-border bg-surface px-6 py-3.5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-center gap-3">
          <div>
            <div className="text-[11.5px] text-ink-3">Comprar</div>
            <div className="mt-1 flex items-center gap-2">
              <Stepper grande valor={cant} paso={caja} deshabilitado={!puede} onCambiar={(v) => cambiar({ cantidad: v })} />
              <span className="text-[12px] text-ink-3">u. · caja de {caja}</span>
            </div>
          </div>
          <div className="h-10 w-px bg-border" />
          <div>
            <div className="text-[11.5px] text-ink-3">Inversión</div>
            <div className="tnum mt-1 text-[17px] font-semibold">{usd(cant * fob)}</div>
          </div>
          {a.ajuste.editado && (
            <Pill tono="acento" className="self-end">
              Sugerido: {num(n.comprar)}
            </Pill>
          )}
        </div>
        {puede && (
          <div className="ml-auto flex items-center gap-1.5">
            {(a.ajuste.editado || est !== "pendiente") && (
              <Boton tamano="sm" variante="fantasma" icono={<RotateCcw className="size-3.5" />} onClick={() => cambiar({ restaurar: true }, "Volvió a la sugerencia")}>
                Restaurar
              </Boton>
            )}
            <Boton tamano="sm" variante="fantasma" icono={<StickyNote className="size-3.5" />} onClick={() => setNota(nota == null ? a.ajuste.nota ?? "" : null)}>
              Nota
            </Boton>
            <Boton
              tamano="sm"
              variante={est === "descartado" ? "sutil" : "secundario"}
              icono={<X className="size-3.5" />}
              onClick={() => cambiar({ estado: est === "descartado" ? "pendiente" : "descartado" }, est === "descartado" ? "Vuelve a pendiente" : "Descartado")}
            >
              {est === "descartado" ? "Descartado" : "Descartar"}
            </Boton>
            <Boton
              tamano="sm"
              variante={est === "aprobado" ? "sutil" : "primario"}
              icono={<Check className="size-3.5" />}
              onClick={() => cambiar({ estado: est === "aprobado" ? "pendiente" : "aprobado" }, est === "aprobado" ? "Vuelve a pendiente" : "Aprobado")}
            >
              {est === "aprobado" ? "Aprobado" : "Aprobar"}
            </Boton>
          </div>
        )}
      </div>
      {(nota != null || a.ajuste.nota) && (
        <div className="mt-3">
          {nota != null ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                cambiar({ nota }, "Nota guardada");
                setNota(null);
              }}
              className="flex gap-2"
            >
              <input
                autoFocus
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                maxLength={500}
                placeholder="Ej.: el proveedor no lo tiene hasta marzo"
                className="h-8 flex-1 rounded-lg border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
              />
              <Boton tamano="md" variante="primario" type="submit">
                Guardar
              </Boton>
            </form>
          ) : (
            <p className="flex items-start gap-2 rounded-lg bg-surface-3 px-3 py-2 text-[12.5px] text-ink-2">
              <StickyNote className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
              {a.ajuste.nota}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function ContenidoSku({ a }: { a: Articulo }) {
  const { abrir } = useSku();
  const n = a.numeros;
  const H = a.horizonte;
  const hist = a.historia.slice(-36).map((h) => ({ mes: h.mes, v: h.ventas }));
  const pron = a.pronostico.map((p) => ({ mes: p.mes, esperado: p.esperado, bandas: [{ lo: p.esperado, hi: p.p80 }, { lo: p.esperado, hi: p.p95 }] }));
  const cob = a.cobertura;
  const sinCompra = cob.map((c) => +(c.stock - c.demanda).toFixed(2));
  const conCompra = cob.map((c) => +(c.con_compra - c.demanda).toFixed(2));
  const conCompraPrud = cob.map((c) => +(c.con_compra - c.prudente).toFixed(2));
  const quiebre = sinCompra.findIndex((v) => v < 0);
  const mesLlegada = cob.find((c) => c.k === a.lead_time)?.mes;
  const alcance = n.alcance_meses ?? null;

  return (
    <div className="space-y-4 p-6">
      {/* números clave */}
      <div className="card grid grid-cols-3 divide-x divide-border sm:grid-cols-6 [&>*:nth-child(n+4)]:border-t [&>*:nth-child(n+4)]:border-border sm:[&>*:nth-child(n+4)]:border-t-0">
        <Dato label="Stock físico" valor={num(n.stock_fisico)} alerta={(n.stock_fisico ?? 0) <= 0} />
        <Dato
          label="En camino"
          valor={num((n.en_camino ?? 0) + (n.pedido_semanal ?? 0))}
          nota={(n.pedido_semanal ?? 0) > 0 ? `${num(n.pedido_semanal)} de planillas semanales` : undefined}
        />
        <Dato label="Pendiente entregar" valor={num(n.pendiente_entregar)} />
        <Dato label="Vendido 3 meses" valor={num(n.ventas_ult_3m)} />
        <Dato label="Alcanza para" valor={alcance == null ? "—" : alcance < 0 ? "0 m" : `${num(alcance, 1)} m`} alerta={alcance != null && alcance < a.lead_time} nota={`proveedor: ${a.lead_time} m`} />
        <Dato label="Prob. de venta" valor={n.prob_demanda == null ? "—" : `${num(n.prob_demanda)}%`} nota="próx. 3 meses" />
      </div>

      {a.alerta && (
        <div className="flex items-start gap-2.5 rounded-xl border border-critical/25 bg-critical-wash px-4 py-3 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-critical" />
          <span>{a.alerta}</span>
        </div>
      )}

      <Seccion titulo="Por qué esta cantidad" sub={`${a.motivo || "Cubrir la demanda"} · ${CLASE_DESC[a.clase] ?? ""}`}>
        <ul className="mb-5 grid gap-2 sm:grid-cols-2">
          {a.explicacion.map((e, i) => {
            const t = TONO[e.tono as keyof typeof TONO] ?? TONO.neutro;
            const I = t.icon;
            return (
              <motion.li
                key={i}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.04 * i }}
                className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-ink-2"
              >
                <I className="mt-[1px] size-3.5 shrink-0" style={{ color: t.color }} strokeWidth={2.25} />
                <span>{e.texto}</span>
              </motion.li>
            );
          })}
        </ul>
        <Cascada pasos={a.cascada} />
      </Seccion>

      <Seccion titulo="Ventas mensuales y pronóstico" sub={`Unidades por mes · últimos ${hist.length} meses y los próximos ${H}`}>
        <SerieTemporal
          historia={hist}
          pronostico={pron}
          etiquetaReal="Vendido"
          etiquetaEsperado="Esperado"
          etiquetasBandas={["Escenario P80", "Escenario P95"]}
          formato={(v) => num(v, v < 10 ? 1 : 0)}
          alto={230}
          titulo={`Ventas y pronóstico de ${a.cod}`}
        />
      </Seccion>

      <Seccion
        titulo="Stock proyectado mes a mes"
        sub={
          quiebre >= 0
            ? `Sin comprar, se queda sin stock en ${mesLargo(cob[quiebre].mes)}. La compra llega en ${mesLlegada ? mesLargo(mesLlegada) : `${a.lead_time} meses`}.`
            : `Con el stock actual llega al final del horizonte. La compra llegaría en ${mesLlegada ? mesLargo(mesLlegada) : `${a.lead_time} meses`}.`
        }
      >
        <Lineas
          titulo="Stock proyectado"
          x={cob.map((c) => c.mes)}
          formatoX={(m) => mesCorto(m)}
          tituloTooltip={(m) => <span className="capitalize">{mesLargo(m)}</span>}
          series={[
            { id: "sin", label: "Sin comprar", color: "var(--ink-3)", valores: sinCompra, guion: true },
            { id: "con", label: `Comprando ${num(a.ajuste.cantidad)} u.`, color: "var(--s1)", valores: conCompra, marcadores: true },
          ]}
          banda={{ lo: conCompraPrud, hi: conCompra, color: "var(--s1)", label: "Si se vende más (escenario prudente)" }}
          referenciasX={mesLlegada ? [{ x: mesLlegada, label: "Llega la compra" }] : []}
          cero
          desdeCero={false}
          zonaNegativa="var(--critical-wash)"
          formato={(v) => `${num(v, 1)} u.`}
          curva="recta"
          alto={220}
        />
      </Seccion>

      {a.backtest.length > 0 && (
        <Seccion titulo="Qué tan bien se pronosticó este código" sub="Cada punto: lo pronosticado para los 3 meses siguientes a ese corte vs. lo que se vendió">
          <Lineas
            titulo="Backtest del código"
            x={a.backtest.map((b) => b.corte)}
            formatoX={(m) => mesCorto(m)}
            series={[
              { id: "real", label: "Vendido", color: "var(--s2)", valores: a.backtest.map((b) => b.real), marcadores: true },
              { id: "pred", label: "Pronosticado", color: "var(--s1)", valores: a.backtest.map((b) => b.pred), marcadores: true },
            ]}
            banda={{ lo: a.backtest.map((b) => b.pred), hi: a.backtest.map((b) => b.p90), color: "var(--s1)", label: "Hasta P90" }}
            formato={(v) => `${num(v, 1)} u.`}
            alto={190}
          />
        </Seccion>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Seccion titulo="Otros repuestos de la misma máquina" sub={a.maquina ?? a.familia}>
          <ul className="-mx-2">
            {a.hermanos.map((h) => (
              <li key={h.cod}>
                <button onClick={() => abrir(h.cod)} className="group flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[12px]">{h.cod}</span>
                    <span className="block truncate text-[11.5px] text-ink-3">{h.nom}</span>
                  </span>
                  <span className="tnum text-[12px] text-ink-3">{num(h.ventas_3m)} vend.</span>
                  {h.comprar > 0 ? <BadgeUrgencia u={h.urgencia} compacto /> : <span className="w-[26px]" />}
                  <ChevronRight className="size-3.5 text-ink-3 opacity-0 group-hover:opacity-100" />
                </button>
              </li>
            ))}
          </ul>
          <Link href={rutaFamilia(a.familia)} className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-medium text-accent-strong hover:underline">
            Ver toda la máquina <ChevronRight className="size-3.5" />
          </Link>
        </Seccion>
        <Seccion titulo="Contenedores de la herramienta" sub={`Dato extra: la venta de este repuesto es lo principal`}>
          {a.contenedores?.length ? (
            <>
              <ul className="space-y-1.5">
                {a.contenedores.slice(0, 6).map((c, i) => (
                  <li key={`${c.contenedor}-${i}`} className="flex items-center justify-between gap-3 border-b border-border pb-1.5 text-[12.5px] last:border-0">
                    <span className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink">
                        <Container className="size-3.5 text-ink-3" />
                        {c.contenedor || "Compra"}
                      </span>
                      <span className="ml-2 text-ink-3">
                        {[c.marca, fechaCorta(c.fecha)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="tnum shrink-0 font-medium">
                      {num(c.cantidad)} <span className="font-normal text-ink-3">{c.herramienta}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {(a.contenedor?.extra ?? 0) > 0 ? (
                <p className="mt-3 rounded-lg border border-accent/30 bg-accent-wash px-3 py-2 text-[12px] text-ink-2">
                  El objetivo sube <span className="font-medium text-ink">{num(a.contenedor?.extra ?? 0, 1)} u.</span> porque llegan herramientas y este repuesto se vende seguido.
                </p>
              ) : (a.contenedor?.unidades ?? 0) > 0 ? (
                <p className="mt-3 text-[12px] text-ink-3">Este repuesto casi no se vende: los contenedores no suman a su compra.</p>
              ) : null}
            </>
          ) : a.compras_herramienta.length ? (
            <ul className="space-y-1.5">
              {a.compras_herramienta.slice(-8).map((c) => (
                <li key={c.mes} className="flex items-center justify-between border-b border-border pb-1.5 text-[12.5px] last:border-0">
                  <span className="capitalize text-ink-2">{mesLargo(c.mes)}</span>
                  <span className="tnum font-medium">{num(c.cantidad)} herramientas</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12.5px] text-ink-3">Su herramienta no aparece en ningún contenedor cargado. Subí las loading lists en Datos.</p>
          )}
        </Seccion>
      </div>

      {!!a.pedidos_semanales?.length && (
        <Seccion titulo="En las planillas semanales" sub="Dónde aparece este código en los pedidos que subiste (REPINGCO, NUEWAD…)">
          <ul className="space-y-1.5">
            {a.pedidos_semanales.map((p, i) => (
              <li key={`${p.planilla}-${i}`} className="flex items-start justify-between gap-3 border-b border-border pb-1.5 text-[12.5px] last:border-0">
                <span className="min-w-0">
                  <span className="font-mono text-[12px] text-ink">{p.planilla}</span>
                  <span className="ml-2 text-ink-3">
                    {p.clase === "REP" ? "Reposición" : "Nuevos"} · {p.marca} · {p.fecha.slice(8, 10)}/{p.fecha.slice(5, 7)}/{p.fecha.slice(0, 4)}
                  </span>
                  {p.observaciones && <span className="block truncate text-[11.5px] text-ink-3">{p.observaciones}</span>}
                </span>
                <span className="tnum shrink-0 font-medium">{num(p.cantidad)} u.</span>
              </li>
            ))}
          </ul>
          {!!a.ya_pedido?.unidades && (
            <p className="mt-3 rounded-lg border border-accent/30 bg-accent-wash px-3 py-2 text-[12px] text-ink-2">
              Se descuentan <span className="font-medium text-ink">{num(a.ya_pedido.unidades)} u.</span> de la compra: el ERP todavía no las muestra en camino.
            </p>
          )}
        </Seccion>
      )}

      {!!a.pedidos_anteriores?.length && (
        <Seccion titulo="Pedidos anteriores de este código" sub="Lo aprobado en órdenes anteriores">
          <ul className="space-y-1.5">
            {a.pedidos_anteriores.map((p) => (
              <li key={p.corrida_id} className="flex items-center justify-between gap-3 border-b border-border pb-1.5 text-[12.5px] last:border-0">
                <Link href={`/historial?c=${p.corrida_id}`} className="text-ink-2 hover:text-accent-strong hover:underline">
                  Orden #{p.corrida_id} · <span className="capitalize">{mesLargo(p.datos_hasta)}</span>
                </Link>
                <span className="tnum font-medium">
                  {num(p.cantidad)} u.
                  {p.sugerido != null && p.cantidad !== p.sugerido && <span className="ml-1.5 font-normal text-ink-3">(sugerido {num(p.sugerido)})</span>}
                </span>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <details className="card group p-5 text-[12.5px]">
        <summary className="cursor-pointer list-none font-medium text-ink-2 hover:text-ink">
          <span className="inline-flex items-center gap-1.5">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" /> Todos los números del modelo
          </span>
        </summary>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
          {[
            ["Pronóstico 3 meses (combinado)", n.pred_3m],
            ["Sólo modelo (3 m)", n.pred_modelo_3m],
            ["Promedio reciente (3 m)", n.baseline_3m],
            [`Demanda ${H} meses`, n.pred_esperada],
            ["P80 · horizonte", n.p80],
            ["P90 · horizonte", n.p90],
            ["P95 · horizonte", n.p95],
            ["Stock objetivo", n.objetivo],
            ["Tope de sensatez", n.tope],
            ["Posición (stock + camino − pendiente)", n.posicion],
            ["Necesidad neta", n.necesidad],
            ["Tendencia 3m/6m", n.tendencia],
            ["Tendencia 6m/12m", n.tendencia_larga],
            ["Meses desde la última venta", n.meses_desde_ultima_venta],
            ["Antigüedad (meses)", n.edad_meses],
            ["Pedidos de taller (3 m)", n.pedidos_taller_3m],
            ["FOB unitario (USD)", n.Fob],
          ].map(([k, v]) => (
            <div key={k as string} className="flex justify-between gap-3 border-b border-border py-1">
              <dt className="text-ink-3">{k}</dt>
              <dd className="tnum font-medium">{v == null ? "—" : num(v as number, 2)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

export function PanelSku() {
  const { sku, cerrar } = useSku();
  const { data: a, isLoading, error } = useQuery({
    queryKey: ["articulo", sku],
    queryFn: () => api<Articulo>(`/articulos/${encodeURIComponent(sku!)}`),
    enabled: !!sku,
    placeholderData: (p) => p,
  });

  return (
    <Hoja abierto={!!sku} onCerrar={cerrar} etiqueta={`Detalle de ${sku ?? ""}`} ancho={860}>
      <header className="flex items-start gap-4 border-b border-border bg-surface px-6 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate font-mono text-[15px] font-semibold tracking-[-0.01em]">{sku}</h2>
            <button
              onClick={() => {
                navigator.clipboard.writeText(sku ?? "");
                toast.success("Código copiado");
              }}
              className="rounded p-1 text-ink-3 hover:bg-surface-3 hover:text-ink"
              aria-label="Copiar código"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
          <p className="mt-0.5 truncate text-[14px] text-ink">{a?.cod === sku ? a?.nom : "…"}</p>
          {a?.cod === sku && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <BadgeUrgencia u={a.urgencia} />
              <BadgeClase clase={a.clase} />
              {a.tamano && <Pill>{a.tamano}</Pill>}
              {a.maquina && (
                <Link href={rutaFamilia(a.familia)} className="truncate text-[12px] text-ink-3 hover:text-ink hover:underline">
                  {a.maquina}
                </Link>
              )}
            </div>
          )}
        </div>
        <Boton variante="fantasma" tamano="icono" onClick={cerrar} aria-label="Cerrar">
          <X className="size-4" />
        </Boton>
      </header>
      {a && a.cod === sku && <BarraDecision a={a} />}
      <div className="flex-1 overflow-y-auto">
        {error ? (
          <Vacio titulo="No se encontró el código" texto="Puede que no esté en la corrida vigente." />
        ) : isLoading || !a || a.cod !== sku ? (
          <div className="space-y-4 p-6">
            <Cargando alto={72} />
            <Cargando alto={300} />
            <Cargando alto={260} />
          </div>
        ) : (
          <ContenidoSku a={a} />
        )}
      </div>
      {a && a.cod === sku && (
        <footer className="border-t border-border bg-surface px-6 py-2 text-[11.5px] text-ink-3">
          Datos hasta {mesLargo(a.datos_hasta)} · nivel de servicio {a.nivel_servicio}% · probabilidad de venta {pct((a.numeros.prob_demanda ?? 0) / 100)}
        </footer>
      )}
    </Hoja>
  );
}
