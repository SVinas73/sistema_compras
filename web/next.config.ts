import type { NextConfig } from "next";

// Ojo: las reescrituras se fijan al compilar (`next build`), así que SC_API_URL
// tiene que estar definida en ese momento (en Docker va como argumento de build).
const API = process.env.SC_API_URL ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  devIndicators: false,
  poweredByHeader: false,
  output: "standalone",
  // El navegador habla sólo con Next; Next reenvía /api/* al backend FastAPI.
  // Así la cookie de sesión es del mismo origen y no hace falta CORS.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
    agentUpgrade: false,
  },
};

export default config;
