"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  FileBarChart,
  ClipboardList,
  Database,
  KeyRound,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sun,
  Target,
  Users,
  Wrench,
  ChevronsUpDown,
  TriangleAlert,
  Clock,
  History,
} from "lucide-react";
import { api, type Archivos, type CorridaResumen, type Tablero } from "@/lib/api";
import { useYo } from "@/lib/hooks";
import { cambiarTema, useTema } from "@/lib/tema";
import { mesLargo } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Kbd } from "@/components/ui/kbd";
import { Logo, MarcaLogo } from "./logo";
import { CambiarPassword } from "./cambiar-password";
import { CampanaAvisos } from "./avisos";

export const NAV = [
  { href: "/", label: "Tablero", icon: LayoutGrid, atajo: "T" },
  { href: "/orden", label: "Orden de compra", icon: ClipboardList, atajo: "O" },
  { href: "/historial", label: "Órdenes anteriores", icon: History, atajo: "R" },
  { href: "/reportes", label: "Reportes", icon: FileBarChart, atajo: "E" },
  { href: "/herramientas", label: "Herramientas", icon: Wrench, atajo: "H" },
  { href: "/modelo", label: "Precisión", icon: Target, atajo: "P" },
  { href: "/datos", label: "Datos", icon: Database, atajo: "D" },
  { href: "/asistente", label: "Asistente", icon: MessageSquare, atajo: "A" },
] as const;

function MenuUsuario({ colapsado }: { colapsado: boolean }) {
  const { data: yo } = useYo();
  const tema = useTema();
  const router = useRouter();
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [pass, setPass] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const f = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setAbierto(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("mousedown", f);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", f);
      document.removeEventListener("keydown", k);
    };
  }, [abierto]);

  async function salir() {
    await api("/auth/logout", { method: "POST" }).catch(() => null);
    qc.clear();
    router.replace("/login");
  }

  const iniciales = (yo?.nombre ?? "··")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const ROL = { admin: "Administrador", comprador: "Comprador", lector: "Sólo lectura" } as const;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setAbierto((v) => !v)}
        className={cn("flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-surface-3", abierto && "bg-surface-3")}
        aria-haspopup="menu"
        aria-expanded={abierto}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3d434a] to-[#202427] text-[11px] font-semibold text-[#f7a42a]">
          {iniciales}
        </span>
        {!colapsado && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-medium">{yo?.nombre ?? "…"}</span>
              <span className="block truncate text-[11px] text-ink-3">{yo ? ROL[yo.rol] : ""}</span>
            </span>
            <ChevronsUpDown className="size-3.5 text-ink-3" />
          </>
        )}
      </button>
      {abierto && (
        <motion.div
          role="menu"
          initial={{ opacity: 0, y: 6, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.14 }}
          className="absolute bottom-full left-0 z-50 mb-2 w-60 rounded-xl border border-border bg-surface p-1 shadow-pop"
        >
          <div className="border-b border-border px-2.5 py-2">
            <div className="truncate text-[12.5px] font-medium">{yo?.nombre}</div>
            <div className="truncate text-[11.5px] text-ink-3">{yo?.email}</div>
          </div>
          <div className="py-1">
            <ItemMenu icon={tema === "oscuro" ? Sun : Moon} onClick={(e) => cambiarTema(undefined, e)}>
              Tema {tema === "oscuro" ? "claro" : "oscuro"}
            </ItemMenu>
            <ItemMenu icon={KeyRound} onClick={() => { setPass(true); setAbierto(false); }}>
              Cambiar contraseña
            </ItemMenu>
            {yo?.rol === "admin" && (
              <ItemMenu icon={Users} onClick={() => { router.push("/usuarios"); setAbierto(false); }}>
                Usuarios
              </ItemMenu>
            )}
          </div>
          <div className="border-t border-border pt-1">
            <ItemMenu icon={LogOut} onClick={salir}>
              Cerrar sesión
            </ItemMenu>
          </div>
        </motion.div>
      )}
      <CambiarPassword abierto={pass} onCerrar={() => setPass(false)} />
    </div>
  );
}

function ItemMenu({ icon: I, children, onClick }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button role="menuitem" onClick={onClick} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-ink-2 hover:bg-surface-3 hover:text-ink">
      <I className="size-4" />
      {children}
    </button>
  );
}

function EstadoDatos({ colapsado }: { colapsado: boolean }) {
  const { data: t } = useQuery({ queryKey: ["tablero"], queryFn: () => api<Tablero>("/tablero") });
  const { data: corridas } = useQuery({
    queryKey: ["corridas"],
    queryFn: () => api<CorridaResumen[]>("/corridas"),
    refetchInterval: (q) => (q.state.data?.some((c) => c.estado === "corriendo" || c.estado === "pendiente") ? 2000 : 30000),
  });
  const enCurso = corridas?.find((c) => c.estado === "corriendo" || c.estado === "pendiente");
  if (colapsado) return null;
  if (enCurso)
    return (
      <Link href="/datos" className="block rounded-lg border border-border bg-surface px-3 py-2.5 hover:border-border-strong">
        <div className="flex items-center justify-between text-[12px]">
          <span className="font-medium">Procesando</span>
          <span className="tnum text-ink-3">{Math.round(enCurso.progreso * 100)}%</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-3">
          <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${Math.max(4, enCurso.progreso * 100)}%` }} transition={{ ease: "easeOut" }} />
        </div>
        <div className="mt-1.5 truncate text-[11px] text-ink-3">{enCurso.mensaje}</div>
      </Link>
    );
  const f = t?.frescura;
  if (!f || !f.datos_hasta) return null;
  const vieja = f.nivel === "vieja" || f.nivel === "atencion";
  return (
    <Link href="/datos" className="group block rounded-lg border border-border bg-surface px-3 py-2.5 transition-colors hover:border-border-strong">
      <div className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
        {vieja ? <TriangleAlert className="size-3.5 text-warning" /> : <Clock className="size-3.5" />}
        Datos hasta
      </div>
      <div className="mt-0.5 text-[12.5px] font-medium capitalize">{mesLargo(f.datos_hasta)}</div>
      {vieja && <div className="mt-0.5 text-[11.5px] text-ink-3">Hace {f.meses} meses · cargá ventas nuevas</div>}
    </Link>
  );
}

export function Sidebar({ onBuscar }: { onBuscar: () => void }) {
  const path = usePathname();
  const { data: yo } = useYo();
  const [colapsado, setColapsado] = useState(false);
  const { data: archivos } = useQuery({ queryKey: ["archivos"], queryFn: () => api<Archivos>("/archivos"), staleTime: 60_000 });
  const { data: t } = useQuery({ queryKey: ["tablero"], queryFn: () => api<Tablero>("/tablero") });

  useEffect(() => {
    setColapsado(localStorage.getItem("sc-nav") === "1");
  }, []);
  const alternar = () => {
    setColapsado((v) => {
      localStorage.setItem("sc-nav", v ? "0" : "1");
      return !v;
    });
  };

  const items = [...NAV, ...(yo?.rol === "admin" ? [{ href: "/usuarios", label: "Usuarios", icon: Users, atajo: "U" } as const] : [])];
  const pendientes = t?.decisiones?.pendiente;

  return (
    <aside
      className={cn(
        "sticky top-0 flex h-dvh shrink-0 flex-col border-r border-border bg-bg transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]",
        colapsado ? "w-[60px]" : "w-[232px]",
      )}
    >
      <div className={cn("flex h-16 items-center", colapsado ? "justify-center" : "justify-between pl-3.5 pr-3")}>
        {colapsado ? <MarcaLogo className="size-9" /> : <Logo />}
        {!colapsado && (
          <button onClick={alternar} className="rounded-md p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Colapsar menú">
            <PanelLeftClose className="size-4" />
          </button>
        )}
      </div>

      <div className={cn("flex gap-1.5 px-3", colapsado && "flex-col px-2")}>
        <button
          onClick={onBuscar}
          className={cn(
            "flex h-8 w-full items-center gap-2 rounded-lg border border-border bg-surface text-[13px] text-ink-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-colors hover:border-border-strong hover:text-ink-2",
            colapsado ? "justify-center" : "px-2.5",
          )}
          aria-label="Buscar"
        >
          <Search className="size-4" />
          {!colapsado && (
            <>
              <span className="flex-1 text-left">Buscar…</span>
              <Kbd>⌘K</Kbd>
            </>
          )}
        </button>
        <CampanaAvisos colapsado={colapsado} />
      </div>

      <nav className={cn("mt-4 flex-1 space-y-0.5 overflow-y-auto", colapsado ? "px-2" : "px-3")} aria-label="Principal">
        {items.map((it) => {
          const activo = it.href === "/" ? path === "/" : path.startsWith(it.href);
          const I = it.icon;
          const badge = it.href === "/orden" && pendientes ? pendientes : null;
          const punto = it.href === "/datos" && archivos?.cambios_sin_procesar;
          return (
            <Link
              key={it.href}
              href={it.href}
              title={colapsado ? it.label : undefined}
              className={cn(
                "group relative flex h-8 items-center gap-2.5 rounded-lg text-[13px] font-medium transition-colors",
                colapsado ? "justify-center" : "px-2.5",
                activo ? "text-ink" : "text-ink-2 hover:bg-surface-3/70 hover:text-ink",
              )}
            >
              {activo && (
                <motion.span
                  layoutId="nav-activo"
                  className="absolute inset-0 rounded-lg border border-border bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.05)]"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                />
              )}
              <I className={cn("relative size-4 shrink-0", activo ? "text-accent-strong" : "text-ink-3 group-hover:text-ink-2")} />
              {!colapsado && <span className="relative flex-1 truncate">{it.label}</span>}
              {!colapsado && badge != null && (
                <span className="tnum relative rounded-md bg-surface-3 px-1.5 text-[11px] font-medium text-ink-2">{badge}</span>
              )}
              {punto && <span className={cn("relative size-1.5 rounded-full bg-accent", colapsado && "absolute right-2 top-2")} title="Hay datos nuevos sin procesar" />}
            </Link>
          );
        })}
      </nav>

      <div className={cn("space-y-2 p-3", colapsado && "p-2")}>
        <EstadoDatos colapsado={colapsado} />
        {colapsado && (
          <button onClick={alternar} className="flex w-full justify-center rounded-md p-2 text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Expandir menú">
            <PanelLeftOpen className="size-4" />
          </button>
        )}
        <MenuUsuario colapsado={colapsado} />
      </div>
    </aside>
  );
}
