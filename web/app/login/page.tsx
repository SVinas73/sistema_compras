"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useAnimationControls } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, Lock, Mail, Moon, Sun } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useMovimientoReducido } from "@/lib/hooks";
import { cerrarGruposMenu } from "@/lib/menu";
import { cambiarTema, useTema } from "@/lib/tema";
import { Boton } from "@/components/ui/button";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { SimboloCompleto } from "@/components/shell/logo";
import { Presentacion } from "./presentacion";

function Formulario() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ver, setVer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const temblor = useAnimationControls();

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCargando(true);
    try {
      await api("/auth/login", { method: "POST", json: { email, password } });
      cerrarGruposMenu();
      await qc.invalidateQueries({ queryKey: ["yo"] });
      const volver = params.get("volver");
      router.replace(volver && volver.startsWith("/") && !volver.startsWith("//") ? volver : "/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo conectar con el servidor");
      temblor.start({ x: [0, -7, 6, -4, 3, 0], transition: { duration: 0.38 } });
      setCargando(false);
    }
  }

  return (
    <motion.form animate={temblor} onSubmit={entrar} className="space-y-4" noValidate>
      <div>
        <Etiqueta htmlFor="email">Correo</Etiqueta>
        <Campo
          id="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="nombre@empresa.com"
          icono={<Mail />}
          className="h-10"
          autoFocus
        />
      </div>
      <div>
        <Etiqueta htmlFor="password">Contraseña</Etiqueta>
        <Campo
          id="password"
          type={ver ? "text" : "password"}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          icono={<Lock />}
          className="h-10"
          fin={
            <button type="button" onClick={() => setVer((v) => !v)} className="rounded p-1 text-ink-3 hover:text-ink" aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"}>
              {ver ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          }
        />
      </div>
      {error && (
        <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg border border-critical/25 bg-critical-wash px-3 py-2 text-[12.5px] text-ink" role="alert">
          {error}
        </motion.p>
      )}
      <Boton type="submit" variante="primario" tamano="lg" className="w-full" cargando={cargando} disabled={!email || !password}>
        Entrar
        {!cargando && <ArrowRight className="size-4" />}
      </Boton>
    </motion.form>
  );
}

export default function Login() {
  const tema = useTema();
  const quieto = useMovimientoReducido();
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.2fr_1fr]">
      <section className="relative hidden overflow-hidden border-r border-border lg:block" aria-label="Cómo funciona el sistema">
        <div className="absolute inset-0">
          <Presentacion quieto={quieto} />
        </div>
      </section>

      <section className="relative flex flex-col overflow-hidden px-6 py-8 sm:px-12">
        {/* luz suave del color de la marca detrás del formulario */}
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-[22%] size-[520px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,var(--accent-wash),transparent_62%)] blur-2xl" />
        <div className="relative flex items-center justify-end">
          <Boton variante="fantasma" tamano="icono" onClick={(e) => cambiarTema(undefined, e)} aria-label="Cambiar tema">
            {tema === "oscuro" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Boton>
        </div>
        <div className="relative mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center py-8">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
            <div className="mb-9 flex justify-center">
              <SimboloCompleto className="h-44 sm:h-52" />
            </div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Ingresá a tu cuenta</h1>
            <p className="mb-7 mt-1.5 text-[13.5px] text-ink-2">Usá el correo y la contraseña que te dio el administrador.</p>
            <Suspense>
              <Formulario />
            </Suspense>
          </motion.div>
        </div>
        <p className="relative text-center text-[12px] text-ink-3">INGCO · Sistema de compras · Cada acción queda registrada.</p>
      </section>
    </main>
  );
}
