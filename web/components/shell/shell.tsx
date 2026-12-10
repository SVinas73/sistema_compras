"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Sidebar, NAV } from "./sidebar";
import { Comandos } from "./comandos";
import { PanelSku } from "@/components/sku/detalle-sku";

function escribiendo(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.tagName === "SELECT");
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [cmd, setCmd] = useState(false);
  const router = useRouter();
  const path = usePathname();
  const g = useRef<number>(0);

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
        const destino = [...NAV, { href: "/usuarios", atajo: "U" }].find((n) => n.atajo.toLowerCase() === k);
        if (destino) {
          e.preventDefault();
          router.push(destino.href);
        }
        g.current = 0;
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [router]);

  return (
    <div className="flex min-h-dvh">
      <Sidebar onBuscar={() => setCmd(true)} />
      <main className="min-w-0 flex-1">
        {/* animación CSS sin "fill": al terminar no queda transform (no rompe position:fixed) */}
        <div key={path} className="animate-[entrada_0.34s_cubic-bezier(0.16,1,0.3,1)]">
          {children}
        </div>
      </main>
      <Comandos abierto={cmd} setAbierto={setCmd} />
      <PanelSku />
    </div>
  );
}
