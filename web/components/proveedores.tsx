"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { useState } from "react";
import { useTema } from "@/lib/tema";
import { ApiError } from "@/lib/api";

function Tostadas() {
  const tema = useTema();
  return (
    <Toaster
      theme={tema === "oscuro" ? "dark" : "light"}
      position="bottom-right"
      gap={8}
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border !border-border !bg-surface !text-ink !shadow-pop !font-sans !text-[13px]",
          description: "!text-ink-2",
          actionButton: "!bg-accent !text-accent-ink !rounded-md",
        },
      }}
    />
  );
}

export function Proveedores({ children }: { children: React.ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (n, e) => !(e instanceof ApiError && [401, 403, 404].includes(e.status)) && n < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      {children}
      <Tostadas />
    </QueryClientProvider>
  );
}
