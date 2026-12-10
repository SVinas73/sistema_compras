# Imagen única: la web (Next.js exportada a archivos estáticos) + la API (FastAPI).
# La usan Render (render.yaml) y docker compose.

# ---------- 1) Web ----------
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run exportar

# ---------- 2) API ----------
FROM python:3.13-slim

# LightGBM necesita OpenMP si el modelo corre en este mismo servidor.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY main.py ./
COPY src/ src/
COPY backend/ backend/
COPY --from=web /web/out web/out

# SC_DATA_DIR: base, planillas y resultados (con Supabase es solo una caché).
# MALLOC_ARENA_MAX baja el uso de memoria de Python en máquinas chicas.
ENV SC_DATA_DIR=/datos \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2 \
    PORT=8000

RUN useradd --system --uid 10001 app && mkdir -p /datos && chown app /datos
USER app

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
