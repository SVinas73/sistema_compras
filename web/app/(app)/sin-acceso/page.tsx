"use client";
import { Lock } from "lucide-react";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Card } from "@/components/ui/card";
import { Vacio } from "@/components/ui/vacio";

export default function SinAcceso() {
  return (
    <Pagina>
      <Encabezado titulo="Sin módulos asignados" />
      <Card className="mx-8">
        <Vacio icono={<Lock />} titulo="Todavía no tenés módulos habilitados" texto="Pedile a un administrador que te dé acceso a Compra de Repuestos, Stock o Insumos." />
      </Card>
    </Pagina>
  );
}
