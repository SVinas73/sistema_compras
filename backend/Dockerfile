# Backend: FastAPI + modelo (LightGBM). Se construye desde la raíz del repo:
#   docker build -f backend/Dockerfile .
FROM python:3.13-slim

# LightGBM necesita la librería de OpenMP en tiempo de ejecución.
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

# Base de datos, archivos subidos y resultados de cada corrida viven acá.
ENV SC_DATA_DIR=/datos \
    PYTHONUNBUFFERED=1
VOLUME /datos

RUN useradd --system --uid 10001 app && mkdir -p /datos && chown app /datos
USER app

EXPOSE 8000
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
