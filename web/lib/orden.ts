"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError, type Estado, type LimiteOrden, type Orden } from "./api";

export interface CambioOrden {
  cantidad?: number;
  estado?: Estado;
  nota?: string;
  restaurar?: boolean;
}

/** Edita una fila de la orden con actualización optimista sobre la lista. */
export function useAjustar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cod, cambio }: { cod: string; cambio: CambioOrden }) =>
      api(`/orden/${encodeURIComponent(cod)}`, { method: "PATCH", json: cambio }),
    onMutate: async ({ cod, cambio }) => {
      await qc.cancelQueries({ queryKey: ["orden"] });
      const previo = qc.getQueryData<Orden>(["orden"]);
      if (previo) {
        qc.setQueryData<Orden>(["orden"], {
          ...previo,
          filas: previo.filas.map((f) => {
            if (f.cod !== cod) return f;
            if (cambio.restaurar) return { ...f, cantidad: f.sugerido, estado: "pendiente", nota: "", editado: false, inversion: f.sugerido * f.fob };
            const cantidad = cambio.cantidad ?? f.cantidad;
            return {
              ...f,
              cantidad,
              inversion: cantidad * f.fob,
              estado: cambio.estado ?? f.estado,
              nota: cambio.nota ?? f.nota,
              editado: f.editado || cambio.cantidad != null,
            };
          }),
        });
      }
      return { previo };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.previo) qc.setQueryData(["orden"], ctx.previo);
      toast.error(e instanceof ApiError ? e.message : "No se pudo guardar el cambio");
    },
    onSettled: (_d, _e, { cod }) => {
      qc.invalidateQueries({ queryKey: ["articulo", cod] });
      qc.invalidateQueries({ queryKey: ["tablero"] });
      // con límite de artículos, aprobar o editar puede cambiar qué líneas entran
      if (qc.getQueryData<Orden>(["orden"])?.limite?.limite) qc.invalidateQueries({ queryKey: ["orden"] });
    },
  });
}

export function useLote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cods, estado }: { cods: string[]; estado: Estado }) =>
      api<{ actualizados: number }>("/orden/lote", { method: "POST", json: { cods, estado } }),
    onMutate: async ({ cods, estado }) => {
      await qc.cancelQueries({ queryKey: ["orden"] });
      const previo = qc.getQueryData<Orden>(["orden"]);
      const s = new Set(cods);
      if (previo) qc.setQueryData<Orden>(["orden"], { ...previo, filas: previo.filas.map((f) => (s.has(f.cod) ? { ...f, estado } : f)) });
      return { previo };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.previo) qc.setQueryData(["orden"], ctx.previo);
      toast.error(e instanceof ApiError ? e.message : "No se pudo aplicar el cambio");
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["tablero"] });
      qc.invalidateQueries({ queryKey: ["articulo"] });
      if (qc.getQueryData<Orden>(["orden"])?.limite?.limite) qc.invalidateQueries({ queryKey: ["orden"] });
    },
  });
}

/** Cambia cuántos artículos lleva la orden (null = todos). Refresca todo lo que depende de la orden. */
export function useLimite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: { limite: number | null; criterio: string }) => api<LimiteOrden>("/orden/limite", { method: "PUT", json: d }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast.success(r.limite ? `La orden queda con ${r.limite.toLocaleString("es-UY")} artículos` : "La orden vuelve a tener todo lo sugerido", {
        description: r.fuera ? `${r.fuera.toLocaleString("es-UY")} sugeridos quedan afuera` : undefined,
      });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo cambiar el límite"),
  });
}
