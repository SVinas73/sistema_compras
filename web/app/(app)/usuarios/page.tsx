"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, UserPlus, Users, Eye, ShoppingCart } from "lucide-react";
import { api, ApiError, type Rol, type Usuario } from "@/lib/api";
import { useYo } from "@/lib/hooks";
import { haceCuanto } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Encabezado, Pagina } from "@/components/shell/encabezado";
import { Boton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Dialogo } from "@/components/ui/dialogo";
import { Segmentado } from "@/components/ui/segmentado";
import { Pill } from "@/components/ui/badges";
import { Vacio } from "@/components/ui/vacio";

const ROLES: { valor: Rol; label: string; desc: string; icon: typeof Eye }[] = [
  { valor: "admin", label: "Administrador", desc: "Todo, incluido gestionar usuarios", icon: ShieldCheck },
  { valor: "comprador", label: "Comprador", desc: "Carga datos, procesa y decide la orden", icon: ShoppingCart },
  { valor: "lector", label: "Sólo lectura", desc: "Ve todo, no cambia nada", icon: Eye },
];

export default function UsuariosPagina() {
  const qc = useQueryClient();
  const { data: yo } = useYo();
  const { data: usuarios, error } = useQuery({ queryKey: ["usuarios"], queryFn: () => api<Usuario[]>("/usuarios"), enabled: yo?.rol === "admin" });
  const [nuevo, setNuevo] = useState(false);
  const [form, setForm] = useState({ nombre: "", email: "", password: "", rol: "comprador" as Rol });
  const [reset, setReset] = useState<Usuario | null>(null);
  const [pass, setPass] = useState("");

  const editar = useMutation({
    mutationFn: ({ id, cambio }: { id: number; cambio: Partial<Usuario> & { password?: string } }) => api(`/usuarios/${id}`, { method: "PATCH", json: cambio }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["usuarios"] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo guardar"),
  });
  const crear = useMutation({
    mutationFn: () => api("/usuarios", { method: "POST", json: form }),
    onSuccess: () => {
      toast.success("Usuario creado", { description: form.email });
      setNuevo(false);
      setForm({ nombre: "", email: "", password: "", rol: "comprador" });
      qc.invalidateQueries({ queryKey: ["usuarios"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo crear"),
  });

  if (yo && yo.rol !== "admin")
    return (
      <Pagina>
        <Encabezado titulo="Usuarios" />
        <Card className="mx-8">
          <Vacio icono={<ShieldCheck />} titulo="Sólo para administradores" />
        </Card>
      </Pagina>
    );

  return (
    <Pagina>
      <Encabezado
        titulo="Usuarios"
        sub="Quién puede entrar y qué puede hacer. Cada cambio queda registrado."
        acciones={
          <Boton variante="primario" icono={<UserPlus className="size-4" />} onClick={() => setNuevo(true)}>
            Nuevo usuario
          </Boton>
        }
      />
      <div className="space-y-4 px-8">
        <div className="grid gap-3 md:grid-cols-3">
          {ROLES.map((r) => (
            <div key={r.valor} className="card flex items-start gap-3 p-4">
              <span className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-ink-2">
                <r.icon className="size-4" />
              </span>
              <div>
                <div className="text-[13px] font-semibold">
                  {r.label} <span className="tnum ml-1 font-normal text-ink-3">{usuarios?.filter((u) => u.rol === r.valor && u.activo).length ?? 0}</span>
                </div>
                <div className="text-[12px] text-ink-3">{r.desc}</div>
              </div>
            </div>
          ))}
        </div>
        <Card className="overflow-hidden">
          {error ? (
            <Vacio icono={<Users />} titulo="No se pudieron cargar los usuarios" />
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-left text-[11.5px] text-ink-3">
                  <th className="px-5 py-2.5 font-medium">Persona</th>
                  <th className="px-3 py-2.5 font-medium">Rol</th>
                  <th className="px-3 py-2.5 font-medium">Último acceso</th>
                  <th className="px-3 py-2.5 font-medium">Estado</th>
                  <th className="px-5 py-2.5 text-right font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {(usuarios ?? []).map((u) => {
                  const soyYo = u.id === yo?.id;
                  return (
                    <tr key={u.id} className={cn("border-b border-border last:border-0", !u.activo && "text-ink-3")}>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <span className={cn("flex size-8 items-center justify-center rounded-full text-[11.5px] font-semibold", u.activo ? "bg-surface-3 text-ink" : "bg-surface-2 text-ink-3")}>
                            {u.nombre.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
                          </span>
                          <div>
                            <div className="font-medium">
                              {u.nombre} {soyYo && <Pill className="ml-1">Vos</Pill>}
                            </div>
                            <div className="text-[12px] text-ink-3">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <Segmentado
                          tamano="sm"
                          valor={u.rol}
                          onChange={(rol) => !soyYo && editar.mutate({ id: u.id, cambio: { rol } }, { onSuccess: () => toast.success(`${u.nombre}: ${ROLES.find((r) => r.valor === rol)?.label}`) })}
                          opciones={ROLES.map((r) => ({ valor: r.valor, label: r.label }))}
                          className={soyYo ? "pointer-events-none opacity-60" : undefined}
                        />
                      </td>
                      <td className="px-3 py-3 text-ink-2">{u.ultimo_acceso ? haceCuanto(u.ultimo_acceso) : "Nunca"}</td>
                      <td className="px-3 py-3">{u.activo ? <Pill tono="ok">Activo</Pill> : <Pill>Desactivado</Pill>}</td>
                      <td className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Boton tamano="sm" variante="fantasma" onClick={() => setReset(u)}>
                            Cambiar contraseña
                          </Boton>
                          {!soyYo && (
                            <Boton tamano="sm" variante="secundario" onClick={() => editar.mutate({ id: u.id, cambio: { activo: !u.activo } })}>
                              {u.activo ? "Desactivar" : "Activar"}
                            </Boton>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Dialogo
        abierto={nuevo}
        onCerrar={() => setNuevo(false)}
        titulo="Nuevo usuario"
        descripcion="Pasale el correo y la contraseña; la puede cambiar después."
        ancho={480}
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setNuevo(false)}>
              Cancelar
            </Boton>
            <Boton variante="primario" cargando={crear.isPending} disabled={!form.nombre || !form.email.includes("@") || form.password.length < 8} onClick={() => crear.mutate()}>
              Crear usuario
            </Boton>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <Etiqueta>Nombre</Etiqueta>
            <Campo value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Nombre y apellido" />
          </div>
          <div>
            <Etiqueta>Correo</Etiqueta>
            <Campo type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="nombre@empresa.com" />
          </div>
          <div>
            <Etiqueta>Contraseña inicial</Etiqueta>
            <Campo type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Mínimo 8 caracteres" />
          </div>
          <div>
            <Etiqueta>Rol</Etiqueta>
            <div className="grid gap-2">
              {ROLES.map((r) => (
                <button
                  key={r.valor}
                  type="button"
                  onClick={() => setForm({ ...form, rol: r.valor })}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors",
                    form.rol === r.valor ? "border-accent bg-accent-wash" : "border-border hover:border-border-strong",
                  )}
                >
                  <r.icon className="size-4 text-ink-2" />
                  <span className="flex-1">
                    <span className="block text-[13px] font-medium">{r.label}</span>
                    <span className="block text-[12px] text-ink-3">{r.desc}</span>
                  </span>
                  <span className={cn("size-4 rounded-full border-2", form.rol === r.valor ? "border-accent bg-accent shadow-[inset_0_0_0_2px_var(--surface)]" : "border-border-strong")} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </Dialogo>

      <Dialogo
        abierto={!!reset}
        onCerrar={() => setReset(null)}
        titulo="Cambiar contraseña"
        descripcion={reset ? `Nueva contraseña para ${reset.nombre}.` : ""}
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setReset(null)}>
              Cancelar
            </Boton>
            <Boton
              variante="primario"
              disabled={pass.length < 8}
              cargando={editar.isPending}
              onClick={() =>
                reset &&
                editar.mutate(
                  { id: reset.id, cambio: { password: pass } },
                  {
                    onSuccess: () => {
                      toast.success("Contraseña actualizada");
                      setReset(null);
                      setPass("");
                    },
                  },
                )
              }
            >
              Guardar
            </Boton>
          </>
        }
      >
        <Campo type="text" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Mínimo 8 caracteres" />
      </Dialogo>
    </Pagina>
  );
}
