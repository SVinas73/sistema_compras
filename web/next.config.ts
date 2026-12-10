import type { NextConfig } from "next";

// Producción (SC_EXPORTAR=1): la web se compila a archivos estáticos (carpeta out/)
// que sirve el mismo servidor FastAPI. Así hay un solo servicio y la sesión
// queda en el mismo dominio que la API.
// Desarrollo (`npm run dev`): Next reenvía /api/* al backend en SC_API_URL.
const EXPORTAR = process.env.SC_EXPORTAR === "1";
const API = process.env.SC_API_URL ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  devIndicators: false,
  poweredByHeader: false,
  ...(EXPORTAR
    ? { output: "export" as const, trailingSlash: true, images: { unoptimized: true } }
    : {
        async rewrites() {
          return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
        },
      }),
  experimental: {
    optimizePackageImports: ["lucide-react"],
    agentUpgrade: false,
  },
};

export default config;
