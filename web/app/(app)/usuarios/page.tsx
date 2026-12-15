"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, UserPlus, Users, Eye, ShoppingCart, SlidersHorizontal, Check } from "lucide-react";
import { api, ApiError, type Modulo, type Rol, type Usuario } from "@/lib/api";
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
import { Interruptor } from "@/components/ui/selector";

interface Catalogo {
  modulos: { clave: Modulo; nombre: string }[];
  permisos: { clave: string; modulo: Modulo; nombre: string }[];
}
const MOD_CORTO: Record<Modulo, string> = { compras: "Repuestos", stock: "Stock", insumos: "Insumos" };

/** Módulos y permisos de una persona (los administradores tienen todo). */
function DialogoAccesos({ u, catalogo, onCerrar }: { u: Usuario | null; catalogo?: Catalogo; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [mods, setMods] = useState<Modulo[]>([]);
  const [perms, setPerms] = useState<string[]>([]);
  useEffect(() => {
    if (u) {
      setMods(u.modulos ?? ["compras"]);
      setPerms(u.permisos ?? []);
    }
  }, [u]);
  const guardar = useMutation({
    mutationFn: () => api(`/usuarios/${u!.id}/accesos`, { method: "PUT", json: { modulos: mods, permisos: perms } }),
    onSuccess: () => {
      toast.success("Accesos guardados", { description: u?.email });
      qc.invalidateQueries({ queryKey: ["usuarios"] });
      qc.invalidateQueries({ queryKey: ["yo"] });
      onCerrar();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo guardar"),
  });
  const alternarMod = (m: Modulo, v: boolean) => {
    setMods((xs) => (v ? [...new Set([...xs, m])] : xs.filter((x) => x !== m)));
    if (v) {
      // Al habilitar un módulo se dan todas sus acciones; después se pueden quitar.
      const delMod = (catalogo?.permisos ?? []).filter((p) => p.modulo === m).map((p) => p.clave);
      setPerms((xs) => [...new Set([...xs, ...delMod])]);
    }
  };
  const esAdmin = u?.rol === "admin";
  return (
    <Dialogo
      abierto={!!u}
      onCerrar={onCerrar}
      ancho={560}
      titulo={`Accesos de ${u?.nombre ?? ""}`}
      descripcion={esAdmin ? "Es administrador: ve todos los módulos y puede hacer todo." : "Qué módulos ve en el menú y qué puede hacer en cada uno. El cambio queda en la auditoría."}
      pie={
        esAdmin ? (
          <Boton variante="primario" onClick={onCerrar}>
            Listo
          </Boton>
        ) : (
          <>
            <Boton variante="fantasma" onClick={onCerrar}>
              Cancelar
            </Boton>
            <Boton variante="primario" icono={<Check className="size-4" />} cargando={guardar.isPending} onClick={() => guardar.mutate()}>
              Guardar accesos
            </Boton>
          </>
        )
      }
    >
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        {(catalogo?.modulos ?? []).map((m) => {
          const activo = esAdmin || mods.includes(m.clave);
          const permisos = (catalogo?.permisos ?? []).filter((p) => p.modulo === m.clave);
          return (
            <div key={m.clave} className={cn("rounded-xl border p-3.5 transition-colors", activo ? "border-border bg-surface" : "border-border bg-surface-2")}>
              <label className="flex items-center justify-between gap-3">
                <span>
                  <span className="block text-[13px] font-semibold">{m.nombre}</span>
                  <span className="block text-[12px] text-ink-3">{activo ? "Lo ve en el menú" : "No lo ve"}</span>
                </span>
                <Interruptor activo={activo} disabled={esAdmin} onChange={(v) => alternarMod(m.clave, v)} etiqueta={`Ver ${m.nombre}`} />
              </label>
              {m.clave === "compras" && activo && !esAdmin && (
                <p className="mt-2 text-[12px] text-ink-3">En Compra de Repuestos lo que puede hacer depende del rol (comprador o sólo lectura).</p>
              )}
              {permisos.length > 0 && activo && (
                <div className="mt-3 grid gap-1.5 border-t border-border pt-3">
                  {permisos.map((p) => {
                    const tiene = esAdmin || perms.includes(p.clave);
                    return (
                      <label key={p.clave} className={cn("flex items-center gap-2.5 rounded-md px-1 py-0.5 text-[12.5px]", esAdmin ? "text-ink-3" : "cursor-pointer text-ink-2 hover:text-ink")}>
                        <input
                          type="checkbox"
                          checked={tiene}
                          disabled={esAdmin}
                          onChange={(e) => setPerms((xs) => (e.target.checked ? [...xs, p.clave] : xs.filter((x) => x !== p.clave)))}
                          className="size-3.5 accent-[var(--accent)]"
                        />
                        {p.nombre}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Dialogo>
  );
}

const ROLES: { valor: Rol; label: string; desc: string; icon: typeof Eye }[] = [
  { valor: "admin", label: "Administrador", desc: "Todo, incluido gestionar usuarios", icon: ShieldCheck },
  { valor: "comprador", label: "Comprador", desc: "En Repuestos: carga datos, procesa y decide la orden", icon: ShoppingCart },
  { valor: "lector", label: "Sólo lectura", desc: "En Repuestos: ve todo, no cambia nada", icon: Eye },
];

export default function UsuariosPagina() {
  const qc = useQueryClient();
  const { data: yo } = useYo();
  const { data: usuarios, error } = useQuery({ queryKey: ["usuarios"], queryFn: () => api<Usuario[]>("/usuarios"), enabled: yo?.rol === "admin" });
  const [nuevo, setNuevo] = useState(false);
  const [form, setForm] = useState({ nombre: "", email: "", password: "", rol: "comprador" as Rol });
  const [reset, setReset] = useState<Usuario | null>(null);
  const [accesos, setAccesos] = useState<Usuario | null>(null);
  const [modsNuevo, setModsNuevo] = useState<Modulo[]>(["compras"]);
  const { data: catalogo } = useQuery({ queryKey: ["usuarios", "catalogo"], queryFn: () => api<Catalogo>("/usuarios/accesos/catalogo"), enabled: yo?.rol === "admin", staleTime: 300_000 });
  const [pass, setPass] = useState("");

  const editar = useMutation({
    mutationFn: ({ id, cambio }: { id: number; cambio: Partial<Usuario> & { password?: string } }) => api(`/usuarios/${id}`, { method: "PATCH", json: cambio }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["usuarios"] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "No se pudo guardar"),
  });
  const crear = useMutation({
    mutationFn: async () => {
      const u = await api<Usuario>("/usuarios", { method: "POST", json: form });
      if (form.rol !== "admin") {
        const permisos = (catalogo?.permisos ?? []).filter((p) => modsNuevo.includes(p.modulo)).map((p) => p.clave);
        await api(`/usuarios/${u.id}/accesos`, { method: "PUT", json: { modulos: modsNuevo, permisos } });
      }
      return u;
    },
    onSuccess: () => {
      toast.success("Usuario creado", { description: form.email });
      setNuevo(false);
      setForm({ nombre: "", email: "", password: "", rol: "comprador" });
      setModsNuevo(["compras"]);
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
                  <th className="px-3 py-2.5 font-medium">Módulos</th>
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
                      <td className="px-3 py-3">
                        <button
                          onClick={() => setAccesos(u)}
                          className="group flex flex-wrap items-center gap-1 rounded-md p-0.5 text-left"
                          aria-label={`Módulos y permisos de ${u.nombre}`}
                          title="Módulos y permisos"
                        >
                          {u.rol === "admin" ? (
                            <Pill tono="acento">Todo</Pill>
                          ) : (u.modulos ?? []).length ? (
                            (u.modulos ?? []).map((m) => <Pill key={m}>{MOD_CORTO[m]}</Pill>)
                          ) : (
                            <Pill tono="peligro">Ninguno</Pill>
                          )}
                          <SlidersHorizontal className="ml-0.5 size-3.5 text-ink-3 group-hover:text-ink" />
                        </button>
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
          {form.rol !== "admin" && (
            <div>
              <Etiqueta>Módulos que ve</Etiqueta>
              <div className="flex flex-wrap gap-2">
                {(catalogo?.modulos ?? []).map((m) => {
                  const activo = modsNuevo.includes(m.clave);
                  return (
                    <button
                      key={m.clave}
                      type="button"
                      aria-pressed={activo}
                      onClick={() => setModsNuevo((xs) => (activo ? xs.filter((x) => x !== m.clave) : [...xs, m.clave]))}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium transition-colors",
                        activo ? "border-accent bg-accent-wash text-ink" : "border-border text-ink-2 hover:border-border-strong",
                      )}
                    >
                      {activo && <Check className="size-3.5" />}
                      {m.nombre}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11.5px] text-ink-3">Con todas sus acciones. Después las podés ajustar desde «Módulos».</p>
            </div>
          )}
        </div>
      </Dialogo>
      <DialogoAccesos u={accesos} catalogo={catalogo} onCerrar={() => setAccesos(null)} />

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
