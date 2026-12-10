import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Proveedores } from "@/components/proveedores";
import { SCRIPT_TEMA } from "@/lib/tema";
import { INTRO_HTML } from "@/lib/intro";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "INGCO · Sistema de compras", template: "%s · INGCO Compras" },
  description: "Sistema de compras de repuestos INGCO: pronóstico de demanda, órdenes y reportes",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0c" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`${GeistSans.variable} ${GeistMono.variable} dark`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_TEMA }} />
      </head>
      <body>
        {/* Video de portada: HTML plano para que se vea antes de que cargue la app */}
        <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: INTRO_HTML }} />
        <Proveedores>{children}</Proveedores>
      </body>
    </html>
  );
}
