"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

/** Abre/cierra el panel de detalle de un repuesto usando ?sku= en la URL actual. */
export function useSku() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const abrir = useCallback(
    (cod: string) => {
      const p = new URLSearchParams(params.toString());
      p.set("sku", cod);
      router.push(`${path}?${p.toString()}`, { scroll: false });
    },
    [router, path, params],
  );
  const cerrar = useCallback(() => {
    const p = new URLSearchParams(params.toString());
    p.delete("sku");
    const q = p.toString();
    router.push(q ? `${path}?${q}` : path, { scroll: false });
  }, [router, path, params]);
  return { sku: params.get("sku"), abrir, cerrar };
}

/** Página de una máquina (familia). Va por parámetro para que la web pueda ser estática. */
export const rutaFamilia = (familia: string) => `/familias?f=${encodeURIComponent(familia)}`;
