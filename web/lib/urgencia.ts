import { OctagonAlert, TriangleAlert, CircleDashed, CircleCheck, type LucideIcon } from "lucide-react";
import type { Urgencia } from "./api";

// Estado = color reservado + ícono + texto. Nunca color solo.
export const URGENCIA: Record<
  Urgencia,
  { label: string; corto: string; desc: string; icon: LucideIcon; color: string; wash: string; orden: number }
> = {
  critico: {
    label: "Crítico",
    corto: "Crítico",
    desc: "Sin stock y con pedidos de clientes esperando",
    icon: OctagonAlert,
    color: "var(--critical)",
    wash: "var(--critical-wash)",
    orden: 0,
  },
  alto: {
    label: "Alto",
    corto: "Alto",
    desc: "Se agota antes de que llegue el pedido (4 meses)",
    icon: TriangleAlert,
    color: "var(--serious)",
    wash: "var(--serious-wash)",
    orden: 1,
  },
  medio: {
    label: "Medio",
    corto: "Medio",
    desc: "Alcanza para el viaje, pero llega sin margen",
    icon: CircleDashed,
    color: "var(--warning)",
    wash: "var(--warning-wash)",
    orden: 2,
  },
  bajo: {
    label: "Reposición",
    corto: "Reposición",
    desc: "Tiene cobertura; se compra para reponer el margen de seguridad",
    icon: CircleCheck,
    color: "var(--good)",
    wash: "var(--good-wash)",
    orden: 3,
  },
};

export const URGENCIAS: Urgencia[] = ["critico", "alto", "medio", "bajo"];

export const CLASE_DESC: Record<string, string> = {
  A: "Clase A · el 80% de la venta · nivel de servicio 95%",
  B: "Clase B · el 15% siguiente · nivel de servicio 90%",
  C: "Clase C · cola larga · nivel de servicio 80%",
};
