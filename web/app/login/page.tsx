"use client";
import dynamic from "next/dynamic";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useAnimationControls } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, Lock, Mail, Moon, Sun } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useMovimientoReducido } from "@/lib/hooks";
import { cambiarTema, useTema } from "@/lib/tema";
import { Boton } from "@/components/ui/button";
import { Campo, Etiqueta } from "@/components/ui/campo";
import { Logo } from "@/components/shell/logo";

const Escena = dynamic(() => import("./escena"), { ssr: false });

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
    <main className="grid min-h-dvh lg:grid-cols-[1.15fr_1fr]">
      <section className="relative hidden overflow-hidden border-r border-border bg-surface-2 lg:block">
        <div className="absolute inset-0">
          <Escena oscuro={tema === "oscuro"} quieto={quieto} />
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,var(--surface-2)_88%)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-surface-2 via-surface-2/85 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-10">
          <p className="max-w-md text-[26px] font-semibold leading-[1.15] tracking-[-0.025em] text-ink">
            Qué repuestos pedir, cuántos y por qué.
          </p>
          <p className="mt-3 max-w-md text-[14px] leading-relaxed text-ink-2">
            Pronóstico de demanda por código con rangos de confianza, medido contra lo que pasó en realidad antes de cada orden.
          </p>
          <dl className="mt-7 grid max-w-lg grid-cols-3 gap-6 border-t border-border pt-5">
            {[
              ["Horizonte", "5 meses"],
              ["Plazo proveedor", "4 meses"],
              ["Rangos", "P80 · P90 · P95"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[11.5px] text-ink-3">{k}</dt>
                <dd className="mt-0.5 text-[13.5px] font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="relative flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <Boton variante="fantasma" tamano="icono" onClick={() => cambiarTema()} aria-label="Cambiar tema">
            {tema === "oscuro" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Boton>
        </div>
        <div className="mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center py-12">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Ingresá a tu cuenta</h1>
            <p className="mb-8 mt-1.5 text-[13.5px] text-ink-2">Usá el correo y la contraseña que te dio el administrador.</p>
            <Suspense>
              <Formulario />
            </Suspense>
          </motion.div>
        </div>
        <p className="text-center text-[12px] text-ink-3">Los datos quedan en tu servidor. Cada acción queda registrada.</p>
      </section>
    </main>
  );
}
