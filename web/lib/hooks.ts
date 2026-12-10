"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type Usuario } from "./api";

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
