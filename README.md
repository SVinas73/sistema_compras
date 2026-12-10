# Sistema de compras de repuestos

App web para decidir **qué repuestos pedir, cuántos y por qué**. Cada persona entra
con su usuario, sube las planillas, procesa y revisa la orden sugerida. Al final
exporta la orden a Excel.

- **Tablero**: inversión sugerida, urgencias, cobertura del catálogo y adónde va la plata.
- **Orden de compra**: la tabla para decidir. Podés ajustar cantidades y aprobar o
  descartar. Funciona con teclado (`j`/`k` para moverte, `a` aprueba, `d` descarta,
  `?` muestra los atajos).
- **Detalle de cada repuesto**: muestra por qué se sugiere esa cantidad, las ventas
  con el pronóstico y el stock proyectado con y sin la compra.
- **Precisión**: cuánto acertó el modelo en el pasado (backtest honesto).
- **Herramientas**: las compras de herramientas por máquina, que se usan solo como contexto.
- **Datos**: subir planillas, activar o desactivar archivos, procesar y ver el historial de corridas.
- **Asistente** (opcional): preguntas en lenguaje natural. Responde solo con tus datos.
- **Usuarios**: roles de administrador, comprador y solo lectura.
- `Ctrl/⌘ K` busca cualquier repuesto o máquina desde cualquier pantalla.

## Cómo está armado

```
backend/   API en FastAPI: usuarios, archivos, corridas, orden, búsqueda y asistente
src/       el modelo: limpieza, features, LightGBM, backtest y orden de compra
web/       la interfaz en Next.js
main.py    la forma anterior de correr todo por consola (sigue funcionando)
```

- El navegador habla solo con Next. Next reenvía `/api/*` al backend, así que la
  sesión queda en una cookie del mismo sitio y no hace falta CORS.
- Cada corrida se procesa en un proceso aparte y guarda sus resultados. La orden y las
  decisiones quedan atadas a esa corrida.
- La base de datos es SQLite por defecto y sirve Postgres si se configura
  `SC_DATABASE_URL`. Los archivos y resultados se guardan en `SC_DATA_DIR`.

## Correr en tu máquina

Requisitos: Python 3.12 o más nuevo y Node 22.

```bash
pip install -r backend/requirements.txt
```

```bash
python -m backend.cli crear-admin --email vos@empresa.com --nombre "Tu nombre"
```

```bash
python -m uvicorn backend.app.main:app --port 8000
```

En otra terminal:

```bash
cd web && npm install && npm run dev
```

Abrí http://localhost:3000 y entrá con el usuario que creaste.

**Primeros datos.** Subí las planillas desde la pantalla **Datos** y tocá
**Procesar**. Si querés usar las planillas que ya están en `data/raw` del repo, este
comando las importa y procesa en un paso (tarda 1 a 2 minutos):

```bash
python -m backend.cli importar-repo
```

## Con Docker

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

```bash
docker compose exec backend python -m backend.cli crear-admin --email vos@empresa.com
```

La app queda en http://localhost:3000. Solo se publica el frontend: el backend no
queda expuesto. Los datos viven en el volumen `datos`.

Para importar las planillas del repo dentro de Docker:

```bash
docker compose run --rm -v ./data:/app/data:ro backend python -m backend.cli importar-repo
```

## Variables de entorno

| Variable | Para qué | Por defecto |
|---|---|---|
| `SC_DATA_DIR` | Carpeta de la base, archivos subidos y resultados | `storage/` |
| `SC_DATABASE_URL` | Postgres, p. ej. `postgresql+psycopg://usuario:clave@host/compras` | SQLite en `SC_DATA_DIR` |
| `SC_SECRET_KEY` | Firma de las sesiones | se genera sola y se guarda en `SC_DATA_DIR` |
| `SC_COOKIE_SECURE` | Poner `true` cuando la app se sirve por HTTPS | `false` |
| `SC_SESION_HORAS` | Duración de la sesión | `168` (7 días) |
| `SC_MAX_UPLOAD_MB` | Tamaño máximo por archivo | `80` |
| `ANTHROPIC_API_KEY` | Activa el asistente | vacío (asistente apagado) |
| `SC_MODELO_ASISTENTE` | Modelo del asistente | `claude-opus-5-5` |
| `SC_API_URL` | Dirección del backend vista por Next. **Se fija al compilar** (`npm run build`) | `http://127.0.0.1:8000` |

La clave del asistente va solo en el servidor, como variable de entorno. Nunca va en el
código ni en el repo.

## El asistente y la "base vectorial"

El asistente no inventa porque no contesta de memoria. Para cada pregunta consulta tus
datos con herramientas de solo lectura: buscar repuestos, ver el detalle de un código,
resumir la orden o rankear repuestos. Después responde citando los códigos.

La búsqueda es híbrida y corre dentro del backend. Combina:
- palabras y fragmentos de palabras (sirve para códigos y nombres mal escritos);
- un espacio semántico reducido (LSA);
- un pequeño glosario español→inglés, porque las piezas están en inglés en el ERP.

Así "carbones amoladora" encuentra "Carbon Brush" de las amoladoras. El índice se
reconstruye en cada corrida. Si en el futuro hace falta más, se puede pasar a Postgres
con pgvector sin cambiar la interfaz.

## El modelo

- Pronostica la demanda de cada repuesto en dos partes: si se va a vender y cuánto.
  Usa LightGBM con rangos P80/P90/P95 para cubrir la incertidumbre.
- La cantidad sugerida cubre el plazo del proveedor (4 meses) más el período de
  revisión. El nivel de servicio depende de la clase ABC.
- **Precisión medida con backtest de 6 cortes.** En cada corte el modelo solo ve los
  datos hasta ese mes.
  - Error (WAPE): **76,5 %**, contra **80,0 %** del promedio de los últimos 3 meses.
  - Le gana al promedio en los **6 de 6** cortes.
  - El rango P90 acertó el **90 %** de las veces.

## Pruebas

```bash
python -m pytest backend/tests tests -q
```

```bash
cd web && npm run typecheck && npm run build
```

Las dos corren solas en GitHub Actions con cada push (`.github/workflows/ci.yml`).
