"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Sidebar, esRutaCompras, navDe } from "./sidebar";
import { Comandos } from "./comandos";
import { PanelSku } from "@/components/sku/detalle-sku";
import { inicioDe, useAccesos } from "@/lib/hooks";

function escribiendo(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.tagName === "SELECT");
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [cmd, setCmd] = useState(false);
  const router = useRouter();
  const path = usePathname();
  const g = useRef<number>(0);
  const acc = useAccesos();
  const nav = navDe(acc);

  // Si el usuario no ve el módulo de la pantalla, lo llevamos a la primera que sí ve.
  const permitido =
    acc.cargado &&
    (path.startsWith("/stock")
      ? acc.ve("stock")
      : path.startsWith("/insumos")
        ? acc.ve("insumos")
        : path.startsWith("/auditoria") || path.startsWith("/usuarios")
          ? acc.admin
          : esRutaCompras(path)
            ? acc.ve("compras")
            : true);
  useEffect(() => {
    if (acc.cargado && !permitido) router.replace(inicioDe(acc));
  }, [permitido, acc, router]);

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmd((v) => !v);
        return;
      }
      if (escribiendo(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        setCmd(true);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "g") {
        g.current = Date.now();
        return;
      }
      if (Date.now() - g.current < 900) {
        const destino = nav.find((n) => n.atajo.toLowerCase() === k);
        if (destino) {
          e.preventDefault();
          router.push(destino.href);
        }
        g.current = 0;
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [router, nav]);

  return (
    <div className="flex min-h-dvh">
      <Sidebar onBuscar={() => setCmd(true)} />
      <main className="min-w-0 flex-1">
        {/* animación CSS sin "fill": al terminar no queda transform (no rompe position:fixed) */}
        <div key={path} className="animate-[entrada_0.34s_cubic-bezier(0.16,1,0.3,1)]">
          {permitido ? children : null}
        </div>
      </main>
      <Comandos abierto={cmd} setAbierto={setCmd} />
      {acc.ve("compras") && <PanelSku />}
    </div>
  );
}
