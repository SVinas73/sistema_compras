"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, type Modulo, type Usuario } from "./api";

export function useYo() {
  return useQuery({ queryKey: ["yo"], queryFn: () => api<Usuario>("/auth/me"), staleTime: 60_000 });
}

export function usePuedeEditar() {
  const { data } = useYo();
  return data?.rol === "admin" || data?.rol === "comprador";
}

export function useMovimientoReducido() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(m.matches);
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

export function useDebounce<T>(v: T, ms = 200) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export interface Accesos {
  cargado: boolean;
  admin: boolean;
  modulos: Modulo[];
  permisos: string[];
  ve: (m: Modulo) => boolean;
  puede: (p: string) => boolean;
}

/** Qué módulos ve y qué puede hacer el usuario (el admin ve y puede todo). */
export function useAccesos(): Accesos {
  const { data } = useYo();
  return useMemo(() => {
    const admin = data?.rol === "admin";
    const modulos = data?.modulos ?? (data ? (["compras"] as Modulo[]) : []);
    const permisos = data?.permisos ?? [];
    return {
      cargado: !!data,
      admin,
      modulos,
      permisos,
      ve: (m: Modulo) => admin || modulos.includes(m),
      puede: (p: string) => admin || permisos.includes(p),
    };
  }, [data]);
}

/** La primera pantalla a la que puede entrar el usuario. */
export function inicioDe(a: Pick<Accesos, "ve">): string {
  if (a.ve("compras")) return "/";
  if (a.ve("stock")) return "/stock";
  if (a.ve("insumos")) return "/insumos";
  return "/sin-acceso";
}
