"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { ArrowUp, Check, Database, KeyRound, Loader2, MessageSquare, Plus, Search, Square, Trash2, Wrench, TriangleAlert } from "lucide-react";
import { api } from "@/lib/api";
import { useSku } from "@/lib/navegacion";
import { haceCuanto } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Boton } from "@/components/ui/button";
import { Vacio } from "@/components/ui/vacio";

interface Herramienta {
  nombre: string;
  estado: "pensando" | "inicio" | "fin";
  entrada?: Record<string, unknown>;
  resumen?: string;
}
interface Mensaje {
  rol: "usuario" | "asistente";
  texto: string;
  herramientas: Herramienta[];
  aviso?: string;
  error?: string;
  enCurso?: boolean;
}

const NOMBRES: Record<string, { label: string; icon: typeof Search }> = {
  buscar_articulos: { label: "Buscó repuestos", icon: Search },
  detalle_articulo: { label: "Leyó el detalle", icon: Database },
  resumen_orden: { label: "Resumió la orden", icon: Database },
  ranking_repuestos: { label: "Armó un ranking", icon: Database },
  resumen_familia: { label: "Revisó la máquina", icon: Wrench },
  estado_sistema: { label: "Revisó el estado", icon: Database },
};

const SUGERENCIAS = [
  "¿Cuáles son los 10 repuestos más urgentes y por qué?",
  "¿Qué tengo que pedir de la hidrolavadora GHPW2003?",
  "¿Cuánto se invierte en clase A y cuántos están sin stock?",
  "¿Qué tan confiable es el pronóstico?",
];

const RE_SKU = /\b([A-Z0-9][A-Z0-9.]*-SP-[A-Z0-9./\-]+[A-Z0-9])\b/g;

/** Convierte los códigos de repuesto del texto en botones que abren el detalle. */
function Enlazado({ texto, abrir }: { texto: string; abrir: (c: string) => void }) {
  const partes: React.ReactNode[] = [];
  let ult = 0;
  for (const m of texto.matchAll(RE_SKU)) {
    if (m.index! > ult) partes.push(texto.slice(ult, m.index));
    const cod = m[1];
    partes.push(
      <button key={m.index} onClick={() => abrir(cod)} className="rounded bg-accent-wash px-1 font-mono text-[0.9em] text-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent">
        {cod}
      </button>,
    );
    ult = m.index! + cod.length;
  }
  partes.push(texto.slice(ult));
  return <>{partes}</>;
}

function Prosa({ texto }: { texto: string }) {
  const { abrir } = useSku();
  const enlazar = (hijos: React.ReactNode): React.ReactNode =>
    Array.isArray(hijos)
      ? hijos.map((h, i) => <Fragment key={i}>{enlazar(h)}</Fragment>)
      : typeof hijos === "string"
        ? <Enlazado texto={hijos} abrir={abrir} />
        : hijos;
  return (
    <div className="prosa text-[14px] text-ink">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{enlazar(children)}</p>,
          li: ({ children }) => <li>{enlazar(children)}</li>,
          td: ({ children }) => <td>{enlazar(children)}</td>,
          strong: ({ children }) => <strong>{enlazar(children)}</strong>,
          a: ({ children }) => <span className="text-accent-strong">{children}</span>,
        }}
      >
        {texto}
      </ReactMarkdown>
    </div>
  );
}

function ChipHerramienta({ h }: { h: Herramienta }) {
  const n = NOMBRES[h.nombre] ?? { label: h.nombre, icon: Database };
  const I = n.icon;
  const enCurso = h.estado !== "fin";
  const consulta = h.entrada && (h.entrada.consulta ?? h.entrada.codigo ?? h.entrada.familia ?? h.entrada.criterio);
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface-2 py-1 pl-2 pr-2.5 text-[12px] text-ink-2"
    >
      {enCurso ? <Loader2 className="size-3 animate-spin text-accent-strong" /> : <I className="size-3 text-ink-3" />}
      <span className="font-medium text-ink">{h.estado === "pensando" ? "Preparando consulta" : n.label}</span>
      {consulta != null && <span className="truncate font-mono text-[11px] text-ink-3">«{String(consulta)}»</span>}
      {h.resumen && (
        <span className="truncate text-ink-3">
          · {h.resumen}
          <Check className="ml-1 inline size-3 text-good" />
        </span>
      )}
    </motion.span>
  );
}

export default function AsistentePagina() {
  const qc = useQueryClient();
  const { data: estado } = useQuery({ queryKey: ["asistente-estado"], queryFn: () => api<{ disponible: boolean; modelo: string }>("/asistente/estado") });
  const { data: convs } = useQuery({ queryKey: ["conversaciones"], queryFn: () => api<{ id: string; titulo: string; actualizada: string }[]>("/asistente/conversaciones") });
  const [actual, setActual] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const abortar = useRef<AbortController | null>(null);
  const fin = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensajes]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [texto]);

  const abrirConv = async (id: string) => {
    if (enviando) return;
    setActual(id);
    const c = await api<{ mensajes: Mensaje[] }>(`/asistente/conversaciones/${id}`);
    setMensajes(c.mensajes.map((m) => ({ ...m, herramientas: (m.herramientas as unknown as string[]).map((n) => ({ nombre: n, estado: "fin" as const })) })));
  };

  const nueva = () => {
    abortar.current?.abort();
    setActual(null);
    setMensajes([]);
    setTimeout(() => area.current?.focus(), 30);
  };

  const actualizarUltimo = (f: (m: Mensaje) => Mensaje) => setMensajes((ms) => ms.map((m, i) => (i === ms.length - 1 ? f(m) : m)));

  const enviar = useCallback(
    async (t?: string) => {
      const consulta = (t ?? texto).trim();
      if (!consulta || enviando) return;
      setTexto("");
      setEnviando(true);
      setMensajes((ms) => [...ms, { rol: "usuario", texto: consulta, herramientas: [] }, { rol: "asistente", texto: "", herramientas: [], enCurso: true }]);
      const ctrl = new AbortController();
      abortar.current = ctrl;
      try {
        const r = await fetch("/api/asistente/mensaje", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ texto: consulta, conversacion_id: actual }),
          signal: ctrl.signal,
        });
        if (!r.ok || !r.body) {
          let msg = `Error ${r.status}`;
          try {
            msg = (await r.json()).detail ?? msg;
          } catch {}
          throw new Error(msg);
        }
        const lector = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await lector.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let corte;
          while ((corte = buf.indexOf("\n\n")) >= 0) {
            const bloque = buf.slice(0, corte);
            buf = buf.slice(corte + 2);
            const linea = bloque.split("\n").find((l) => l.startsWith("data: "));
            if (!linea) continue;
            const ev = JSON.parse(linea.slice(6));
            switch (ev.tipo) {
              case "conversacion":
                setActual(ev.id);
                break;
              case "texto":
                actualizarUltimo((m) => ({ ...m, texto: m.texto + ev.delta }));
                break;
              case "herramienta":
                actualizarUltimo((m) => {
                  const hs = [...m.herramientas];
                  if (ev.estado === "pensando") {
                    if (!hs.some((h) => h.estado === "pensando")) hs.push({ nombre: ev.nombre ?? "", estado: "pensando" });
                  } else if (ev.estado === "inicio") {
                    const i = hs.findIndex((h) => h.estado === "pensando");
                    const h = { nombre: ev.nombre, estado: "inicio" as const, entrada: ev.entrada };
                    if (i >= 0) hs[i] = h;
                    else hs.push(h);
                  } else {
                    const i = hs.findIndex((h) => h.nombre === ev.nombre && h.estado === "inicio");
                    if (i >= 0) hs[i] = { ...hs[i], estado: "fin", resumen: ev.resumen };
                  }
                  return { ...m, herramientas: hs };
                });
                break;
              case "fallback":
                actualizarUltimo((m) => ({ ...m, texto: "", herramientas: m.herramientas.filter((h) => h.estado === "fin") }));
                break;
              case "aviso":
                actualizarUltimo((m) => ({ ...m, aviso: ev.mensaje }));
                break;
              case "error":
                actualizarUltimo((m) => ({ ...m, error: ev.mensaje }));
                break;
            }
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") actualizarUltimo((m) => ({ ...m, error: (e as Error).message }));
      } finally {
        actualizarUltimo((m) => ({ ...m, enCurso: false, herramientas: m.herramientas.filter((h) => h.estado !== "pensando") }));
        setEnviando(false);
        qc.invalidateQueries({ queryKey: ["conversaciones"] });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [texto, enviando, actual],
  );

  const borrar = async (id: string) => {
    await api(`/asistente/conversaciones/${id}`, { method: "DELETE" });
    if (id === actual) nueva();
    qc.invalidateQueries({ queryKey: ["conversaciones"] });
    toast.success("Conversación borrada");
  };

  const vacio = mensajes.length === 0;

  return (
    <div className="flex h-dvh">
      {/* historial */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-border lg:flex">
        <div className="flex h-14 items-center justify-between px-4">
          <span className="text-[13px] font-semibold">Conversaciones</span>
          <Boton tamano="icono-sm" variante="fantasma" onClick={nueva} aria-label="Nueva conversación">
            <Plus className="size-4" />
          </Boton>
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {(convs ?? []).map((c) => (
            <div key={c.id} className={cn("group flex items-center rounded-lg", c.id === actual ? "bg-surface-3" : "hover:bg-surface-3/60")}>
              <button onClick={() => abrirConv(c.id)} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                <span className="block truncate text-[12.5px] font-medium">{c.titulo}</span>
                <span className="block text-[11px] text-ink-3">{haceCuanto(c.actualizada)}</span>
              </button>
              <button onClick={() => borrar(c.id)} className="mr-1 rounded p-1 text-ink-3 opacity-0 hover:text-critical group-hover:opacity-100" aria-label="Borrar conversación">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          {!convs?.length && <p className="px-2.5 py-2 text-[12px] text-ink-3">Todavía no hay conversaciones.</p>}
        </div>
      </aside>

      {/* chat */}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-6">
          <div>
            <h1 className="text-[14px] font-semibold">Asistente</h1>
          </div>
          <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
            <Database className="size-3.5" /> Responde sólo con tus datos: busca, lee y cita los códigos
          </span>
        </header>

        <div className="flex-1 overflow-y-auto">
          {estado && !estado.disponible ? (
            <Vacio
              className="h-full"
              icono={<KeyRound />}
              titulo="El asistente no está configurado"
              texto={
                <>
                  Falta la clave de Groq en el servidor. El administrador tiene que crearla gratis en console.groq.com y cargarla como <code className="rounded bg-surface-3 px-1 font-mono text-[12px]">GROQ_API_KEY</code> en las variables de Render. El resto del sistema funciona sin ella.
                </>
              }
            />
          ) : vacio ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col justify-center px-6 pb-24">
              <div className="mb-5 flex size-11 items-center justify-center rounded-xl border border-border bg-surface text-ink-2 shadow-card">
                <MessageSquare className="size-5" />
              </div>
              <h2 className="text-[20px] font-semibold tracking-[-0.02em]">¿Qué querés saber de la orden?</h2>
              <p className="mt-1.5 text-[13.5px] text-ink-2">
                Consulta la orden vigente, el detalle de cada código, las máquinas y la precisión. Si un dato no está en el sistema, te lo dice en vez de inventarlo.
              </p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {SUGERENCIAS.map((s, i) => (
                  <motion.button
                    key={s}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.05 * i }}
                    onClick={() => enviar(s)}
                    className="rounded-xl border border-border bg-surface px-4 py-3 text-left text-[13px] text-ink-2 shadow-card transition-all hover:-translate-y-0.5 hover:border-border-strong hover:text-ink active:translate-y-0"
                  >
                    {s}
                  </motion.button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
              <AnimatePresence initial={false}>
                {mensajes.map((m, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                    {m.rol === "usuario" ? (
                      <div className="flex justify-end">
                        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[14px] text-accent-ink">{m.texto}</div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {m.herramientas.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {m.herramientas.map((h, j) => (
                              <ChipHerramienta key={j} h={h} />
                            ))}
                          </div>
                        )}
                        {m.texto && <Prosa texto={m.texto} />}
                        {m.enCurso && !m.texto && m.herramientas.every((h) => h.estado === "fin") && (
                          <div className="flex gap-1 py-2">
                            {[0, 1, 2].map((k) => (
                              <motion.span key={k} className="size-1.5 rounded-full bg-ink-3" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.1, repeat: Infinity, delay: k * 0.18 }} />
                            ))}
                          </div>
                        )}
                        {m.aviso && <p className="flex items-center gap-1.5 text-[12.5px] text-ink-3"><TriangleAlert className="size-3.5 text-warning" /> {m.aviso}</p>}
                        {m.error && <p className="rounded-lg border border-critical/25 bg-critical-wash px-3 py-2 text-[12.5px]">{m.error}</p>}
                      </div>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
              <div ref={fin} />
            </div>
          )}
        </div>

        {estado?.disponible !== false && (
          <div className="shrink-0 px-6 pb-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                enviar();
              }}
              className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-border bg-surface p-2 pl-4 shadow-card transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-wash)]"
            >
              <textarea
                ref={area}
                rows={1}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    enviar();
                  }
                }}
                placeholder="Preguntá por un repuesto, una máquina o la orden…"
                className="max-h-[200px] flex-1 resize-none bg-transparent py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
              />
              {enviando ? (
                <Boton type="button" tamano="icono" variante="sutil" onClick={() => abortar.current?.abort()} aria-label="Detener">
                  <Square className="size-3.5 fill-current" />
                </Boton>
              ) : (
                <Boton type="submit" tamano="icono" variante="primario" disabled={!texto.trim()} aria-label="Enviar">
                  <ArrowUp className="size-4" />
                </Boton>
              )}
            </form>
            <p className="mx-auto mt-2 max-w-3xl text-center text-[11.5px] text-ink-3">Enter para enviar · Shift+Enter para una línea nueva · los códigos de la respuesta se pueden abrir</p>
          </div>
        )}
      </section>
    </div>
  );
}
