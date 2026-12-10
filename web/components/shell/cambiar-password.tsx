"use client";
import { useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Dialogo } from "@/components/ui/dialogo";
import { Boton } from "@/components/ui/button";
import { Campo, Etiqueta } from "@/components/ui/campo";

export function CambiarPassword({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [cargando, setCargando] = useState(false);
  async function guardar() {
    setCargando(true);
    try {
      await api("/usuarios/me/password", { method: "POST", json: { actual, nueva } });
      toast.success("Contraseña actualizada");
      setActual("");
      setNueva("");
      onCerrar();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo cambiar");
    } finally {
      setCargando(false);
    }
  }
  return (
    <Dialogo
      abierto={abierto}
      onCerrar={onCerrar}
      titulo="Cambiar contraseña"
      descripcion="Mínimo 8 caracteres."
      pie={
        <>
          <Boton variante="fantasma" onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" onClick={guardar} cargando={cargando} disabled={!actual || nueva.length < 8}>Guardar</Boton>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <Etiqueta>Contraseña actual</Etiqueta>
          <Campo type="password" value={actual} onChange={(e) => setActual(e.target.value)} autoComplete="current-password" />
        </div>
        <div>
          <Etiqueta>Nueva contraseña</Etiqueta>
          <Campo type="password" value={nueva} onChange={(e) => setNueva(e.target.value)} autoComplete="new-password" />
        </div>
      </div>
    </Dialogo>
  );
}
