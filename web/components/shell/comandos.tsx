"use client";
import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Boxes, CornerDownLeft, Download, LogOut, Moon, Package, Search, Upload } from "lucide-react";
import { api, type ResultadoBusqueda } from "@/lib/api";
import { useAccesos, useDebounce } from "@/lib/hooks";
import { useSku, rutaFamilia } from "@/lib/navegacion";
import { cambiarTema } from "@/lib/tema";
import { num } from "@/lib/format";
import { BadgeUrgencia } from "@/components/ui/badges";
import { Kbd } from "@/components/ui/kbd";
import { useMontado } from "@/components/ui/dialogo";
import { navDe } from "./sidebar";

function Item({ children, onSelect, valor }: { children: React.ReactNode; onSelect: () => void; valor: string }) {
  return (
    <Command.Item
      value={valor}
      onSelect={onSelect}
      className="group flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-[13px] text-ink-2 data-[selected=true]:bg-surface-3 data-[selected=true]:text-ink"
    >
      {children}
      <CornerDownLeft className="ml-auto size-3.5 text-ink-3 opacity-0 group-data-[selected=true]:opacity-100" />
    </Command.Item>
  );
}

export function Comandos({ abierto, setAbierto }: { abierto: boolean; setAbierto: (v: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { abrir } = useSku();
  const acc = useAccesos();
  const compras = acc.ve("compras");
  const nav = navDe(acc);
  const montado = useMontado();
  const [q, setQ] = useState("");
  const qBusqueda = useDebounce(q.trim(), 160);
  // Sin Compra de Repuestos no hay búsqueda de repuestos: la paleta sólo filtra pantallas y acciones.
  const qd = compras ? qBusqueda : "";

  const { data, isFetching } = useQuery({
    queryKey: ["buscar", qd],
    queryFn: () => api<{ resultados: ResultadoBusqueda[] }>(`/buscar?q=${encodeURIComponent(qd)}&k=12`),
    enabled: abierto && qd.length >= 2,
    staleTime: 60_000,
    placeholderData: (p) => p,
  });

  useEffect(() => {
    if (!abierto) setQ("");
  }, [abierto]);

  const ir = (f: () => void) => {
    setAbierto(false);
    setTimeout(f, 10);
  };

  const repuestos = (data?.resultados ?? []).filter((r) => r.tipo === "repuesto");
  const familias = (data?.resultados ?? []).filter((r) => r.tipo === "familia");

  if (!montado) return null;
  return createPortal(
    <AnimatePresence>
      {abierto && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[14vh]">
          <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} onClick={() => setAbierto(false)} />
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 520, damping: 36 }}
            className="relative w-full max-w-[620px] overflow-hidden rounded-2xl border border-border bg-surface shadow-pop"
          >
            <Command label="Buscar y ejecutar" shouldFilter={!compras || qd.length < 2} loop>
              <div className="flex items-center gap-2.5 border-b border-border px-4">
                <Search className="size-4 text-ink-3" />
                <Command.Input
                  autoFocus
                  value={q}
                  onValueChange={setQ}
                  placeholder={compras ? "Buscá un repuesto, una máquina o una acción…" : "Buscá una pantalla o una acción…"}
                  className="h-12 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  onKeyDown={(e) => e.key === "Escape" && setAbierto(false)}
                />
                {isFetching && <span className="size-3.5 animate-spin rounded-full border-2 border-border-strong border-t-accent" />}
                <Kbd>Esc</Kbd>
              </div>
              <Command.List className="max-h-[420px] overflow-y-auto p-2">
                <Command.Empty className="px-3 py-8 text-center text-[13px] text-ink-3">
                  {!compras ? "Sin resultados." : qd.length >= 2 && !isFetching ? "Sin resultados en los datos cargados." : "Escribí al menos 2 letras. Podés buscar en español: «carbones amoladora»."}
                </Command.Empty>

                {qd.length >= 2 && repuestos.length > 0 && (
                  <Command.Group heading="Repuestos" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
                    {repuestos.map((r) =>
                      r.tipo === "repuesto" ? (
                        <Item key={r.ref} valor={`rep-${r.ref}`} onSelect={() => ir(() => abrir(r.ref))}>
                          <Package className="size-4 shrink-0 text-ink-3" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="font-mono text-[12.5px] text-ink">{r.ref}</span>
                              <span className="truncate text-ink-2">{r.nom}</span>
                            </span>
                            {r.maquina && <span className="block truncate text-[11.5px] text-ink-3">{r.maquina}</span>}
                          </span>
                          {r.comprar > 0 ? (
                            <span className="flex shrink-0 items-center gap-2">
                              <span className="tnum text-[12px] text-ink-2">comprar {num(r.comprar)}</span>
                              <BadgeUrgencia u={r.urgencia} compacto />
                            </span>
                          ) : (
                            <span className="shrink-0 text-[12px] text-ink-3">stock {num(r.stock)}</span>
                          )}
                        </Item>
                      ) : null,
                    )}
                  </Command.Group>
                )}
                {qd.length >= 2 && familias.length > 0 && (
                  <Command.Group heading="Máquinas" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
                    {familias.map((r) => (
                      <Item key={r.ref} valor={`fam-${r.ref}`} onSelect={() => ir(() => router.push(rutaFamilia(r.ref)))}>
                        <Boxes className="size-4 shrink-0 text-ink-3" />
                        <span className="font-mono text-[12.5px] text-ink">{r.ref}</span>
                        <span className="truncate text-ink-3">{r.nom}</span>
                        <span className="tnum ml-auto shrink-0 text-[12px] text-ink-3">{r.tipo === "familia" ? `${r.skus} códigos` : ""}</span>
                      </Item>
                    ))}
                  </Command.Group>
                )}

                {qd.length < 2 && (
                  <>
                    <Command.Group heading="Ir a" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
                      {nav.map((n) => (
                        <Item key={n.href} valor={`ir ${n.label}`} onSelect={() => ir(() => router.push(n.href))}>
                          <n.icon className="size-4 text-ink-3" />
                          {n.label}
                          <span className="ml-auto flex gap-1">
                            <Kbd>G</Kbd>
                            <Kbd>{n.atajo}</Kbd>
                          </span>
                        </Item>
                      ))}
                    </Command.Group>
                    <Command.Group heading="Acciones" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
                      {compras && (
                        <>
                          <Item valor="exportar orden excel" onSelect={() => ir(() => (window.location.href = "/api/orden/export.xlsx"))}>
                            <Download className="size-4 text-ink-3" />
                            Exportar la orden a Excel
                          </Item>
                          <Item valor="cargar archivos datos procesar" onSelect={() => ir(() => router.push("/datos"))}>
                            <Upload className="size-4 text-ink-3" />
                            Cargar archivos y procesar
                          </Item>
                        </>
                      )}
                      {acc.ve("stock") && (
                        <Item valor="exportar stock csv" onSelect={() => ir(() => (window.location.href = "/api/stock/exportar.csv"))}>
                          <Download className="size-4 text-ink-3" />
                          Exportar el stock (CSV)
                        </Item>
                      )}
                      {acc.puede("insumos.crear") && acc.ve("insumos") && (
                        <Item valor="nueva solicitud de insumos" onSelect={() => ir(() => router.push("/insumos?nueva=1"))}>
                          <Package className="size-4 text-ink-3" />
                          Nueva solicitud de insumos
                        </Item>
                      )}
                      <Item valor="cambiar tema oscuro claro" onSelect={() => ir(() => cambiarTema())}>
                        <Moon className="size-4 text-ink-3" />
                        Cambiar tema
                      </Item>
                      <Item
                        valor="cerrar sesion salir"
                        onSelect={() =>
                          ir(async () => {
                            await api("/auth/logout", { method: "POST" }).catch(() => null);
                            qc.clear();
                            router.replace("/login");
                          })
                        }
                      >
                        <LogOut className="size-4 text-ink-3" />
                        Cerrar sesión
                      </Item>
                    </Command.Group>
                  </>
                )}
              </Command.List>
              <div className="flex items-center gap-4 border-t border-border bg-surface-2 px-4 py-2 text-[11.5px] text-ink-3">
                <span className="flex items-center gap-1.5">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd> moverse
                </span>
                <span className="flex items-center gap-1.5">
                  <Kbd>↵</Kbd> abrir
                </span>
                <span className="ml-auto">{compras ? "Búsqueda sobre tus datos: códigos, nombres y máquinas" : "Pantallas y acciones"}</span>
              </div>
            </Command>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
