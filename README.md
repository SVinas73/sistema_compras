# Sistema de compras de repuestos

App web para decidir **qué repuestos pedir, cuántos y por qué**. Cada persona entra
con su usuario, sube las planillas, procesa y revisa la orden sugerida. Al final
exporta la orden a Excel.

- **Tablero**: inversión sugerida, urgencias, cobertura del catálogo y adónde va la plata.
- **Orden de compra**: la tabla para decidir. Podés ajustar cantidades y aprobar o
  descartar, y elegir **cuántos artículos lleva la orden** (por ejemplo 100 de 821).
  Funciona con teclado (`j`/`k` para moverte, `a` aprueba, `d` descarta, `?` muestra
  los atajos).
- **Detalle de cada repuesto**: muestra por qué se sugiere esa cantidad, las ventas
  con el pronóstico y el stock proyectado con y sin la compra.
- **Precisión**: cuánto acertó el modelo en el pasado (backtest honesto).
- **Órdenes anteriores**: cada orden generada, con lo que se aprobó, y su Excel.
- **Reportes**: pedidos realizados, órdenes, decisiones y ventas entre las fechas que
  elijas, en PDF (con el símbolo), Excel o CSV.
- **Herramientas**: los contenedores de herramientas cargados (loading lists) y, por
  máquina, cuántas herramientas llegan y cuántos repuestos se venden.
- **Datos**: subir planillas, ver qué archivo está usando cada tipo, abrir el panel con
  todos los archivos (bajar, activar, desactivar o eliminar), procesar y ver el historial
  de corridas.
- **Avisos** (la campana al lado del buscador): todo lo que conviene saber, ordenado por
  importancia. Por ejemplo: ventas viejas, stock desactualizado, cambios sin procesar,
  corridas con error, archivos con problemas, repuestos críticos, líneas sin precio,
  herramientas de un contenedor sin repuestos o la orden limitada. Cada aviso lleva a
  la pantalla para resolverlo; los críticos además aparecen como notificación.
- **Asistente** (opcional): preguntas en lenguaje natural. Responde solo con tus datos.
- **Usuarios**: roles de administrador, comprador y solo lectura.
- `Ctrl/⌘ K` busca cualquier repuesto o máquina desde cualquier pantalla.

Al entrar se ve primero el video de portada (una vez por pestaña; se puede saltar; en
tema claro va en una tarjeta sobre fondo claro). El login explica la plataforma con una
presentación animada que sigue al tema, con un fondo WebGL liviano. Mientras se procesa
una corrida, en **Datos** aparece un minijuego que se puede cerrar: como el del
dinosaurio, va cada vez más rápido y cada nivel suma obstáculos nuevos.

El cambio de tema claro/oscuro usa View Transitions: el tema nuevo entra en un círculo
desde el botón, sin trabar la pantalla aunque la orden tenga cientos de líneas.

## Cómo está armado

```
backend/   API en FastAPI: usuarios, archivos, corridas, orden, búsqueda y asistente
src/       el modelo: limpieza, features, LightGBM, backtest y orden de compra
web/       la interfaz en Next.js (se exporta como sitio estático)
main.py    la forma anterior de correr todo por consola (sigue funcionando)
marca/     símbolo y video de portada originales (ver marca/LEEME.md)
```

- Un solo servidor: FastAPI responde `/api/*` y sirve la interfaz ya compilada
  (`web/out`). La sesión es una cookie del mismo sitio, sin CORS.
- Cada corrida se procesa aparte (en tu máquina, un proceso; en la nube, GitHub
  Actions) y guarda sus resultados. La orden y las decisiones quedan atadas a esa corrida.
- La base es SQLite por defecto y Postgres si se configura `SC_DATABASE_URL`. Los
  archivos van a `SC_DATA_DIR`; con Supabase configurado van al bucket y el disco es
  solo una caché.

## Publicarlo gratis: Render + Supabase + GitHub Actions

```
Navegador ──► Render (web + API, gratis) ──► Supabase (Postgres + archivos)
                    │ botón «Procesar»                ▲
                    └──► GitHub Actions (corre el modelo) ┘
```

Render publica la app y se actualiza solo con cada merge a `main`. El modelo no entra
en la memoria del plan gratis de Render, así que lo ejecuta GitHub Actions: el botón
**Procesar** le pide a GitHub que corra el workflow `procesar.yml`, que lee y escribe
en Supabase. La pantalla va mostrando el avance.

**1. Supabase.** Creá un proyecto y, en Storage, un bucket **privado** llamado `datos`.
Anotá: la dirección de Postgres (Connect → Session pooler), la Project URL
(`https://<id>.supabase.co`) y la clave secreta (API Keys → Secret key `sb_secret_…`,
o la `service_role` de las claves viejas).

**2. Secretos del repo en GitHub** (Settings → Secrets and variables → Actions →
New repository secret): `SC_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.

**3. Token para el botón.** En GitHub → Settings → Developer settings → Fine-grained
tokens, creá uno solo para este repositorio con el permiso **Actions: Read and write**.
Ese valor es `SC_GITHUB_TOKEN` en Render. Elegí una fecha de vencimiento larga y
renovalo cuando venza: si vence, la app avisa al tocar Procesar.

**4. Render.** New → Blueprint → elegí este repositorio. Toma `render.yaml` y te pide
los secretos: los tres de Supabase, `SC_GITHUB_TOKEN`, el email y la clave del primer
administrador (`SC_ADMIN_EMAIL`, `SC_ADMIN_PASSWORD`, mínimo 8 caracteres) y,
si querés el asistente, `GROQ_API_KEY` (gratis en console.groq.com → API Keys).

**5. Primeros datos.** En GitHub → Actions, ejecutá **«Cargar planillas del repo a la
app»** (sube las planillas de `data/raw`). Después entrá a la app y tocá **Procesar**
en la pantalla Datos (tarda unos 5 minutos).

Los secretos van solo en esos paneles, nunca en el código ni en el repo.

**Límites de lo gratis**

- Render duerme el servicio tras 15 minutos sin uso: la primera visita tarda
  ~1 minuto en despertar.
- Supabase pausa el proyecto tras 7 días sin actividad; se reactiva desde su panel.
- GitHub Actions da 2000 minutos por mes en repos privados (cada corrida usa ~5).
- Supabase gratis acepta archivos de hasta 50 MB.
- Se guardan las últimas 4 corridas correctas (`SC_CORRIDAS_A_GUARDAR`); las más
  viejas se borran del bucket.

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

Abrí http://localhost:3000 y entrá con el usuario que creaste. En desarrollo Next
reenvía `/api/*` al backend (`SC_API_URL`, por defecto `http://127.0.0.1:8000`).

**Primeros datos.** Subí las planillas desde la pantalla **Datos** y tocá
**Procesar**. Si querés usar las planillas que ya están en `data/raw` del repo, este
comando las importa y procesa en un paso (tarda 1 a 2 minutos):

```bash
python -m backend.cli importar-repo
```

## Con Docker

Es la misma imagen que usa Render.

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

```bash
docker compose exec app python -m backend.cli crear-admin --email vos@empresa.com
```

La app queda en http://localhost:8000. Los datos viven en el volumen `datos`.

## Variables de entorno

| Variable | Para qué | Por defecto |
|---|---|---|
| `SC_DATA_DIR` | Carpeta de la base, archivos y resultados (caché si hay Supabase) | `storage/` |
| `SC_DATABASE_URL` | Postgres, p. ej. `postgresql://usuario:clave@host:5432/postgres` | SQLite en `SC_DATA_DIR` |
| `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` | Guardar archivos y resultados en Supabase Storage | vacío (disco local) |
| `SC_BUCKET` | Bucket de Supabase | `datos` |
| `SC_CORRIDAS_A_GUARDAR` | Corridas correctas que se conservan | `4` |
| `SC_GITHUB_TOKEN` / `SC_GITHUB_REPO` | «Procesar» corre en GitHub Actions | vacío (corre en el servidor) |
| `SC_ADMIN_EMAIL` / `SC_ADMIN_PASSWORD` | Crea el primer administrador si no hay usuarios | vacío |
| `SC_SECRET_KEY` | Firma de las sesiones | se genera sola y se guarda en `SC_DATA_DIR` |
| `SC_COOKIE_SECURE` | Poner `true` cuando la app se sirve por HTTPS | `false` |
| `SC_SESION_HORAS` | Duración de la sesión | `168` (7 días) |
| `SC_MAX_UPLOAD_MB` | Tamaño máximo por archivo | `80` |
| `GROQ_API_KEY` | Activa el asistente (Groq) | vacío (asistente apagado) |
| `SC_MODELO_ASISTENTE` | Modelo de Groq del asistente | `openai/gpt-oss-120b` |
| `SC_MODELO_RESPALDO` | Modelo que se usa si Groq retira el anterior | `llama-3.3-70b-versatile` |

La clave del asistente va solo en el servidor, como variable de entorno. Nunca va en el
código ni en el repo.

## Cómo se usa mes a mes

**Datos nuevos.** Subí las planillas actualizadas en **Datos** y tocá **Procesar**.
- *Ventas y stock*: pueden estar varios archivos activos. Las ventas se suman por mes
  (si un mes está en dos archivos, gana el más nuevo) y el stock, en camino y pendientes
  salen siempre del archivo más nuevo. Si subís una planilla que ya trae toda la
  historia, podés desactivar la vieja o dejarla: da igual.
- *Maestro de artículos*, *histórico EDINTOR* y *solicitudes de taller*: uno a la vez.
  El nuevo reemplaza al anterior, que queda guardado e inactivo.
- Cualquier planilla cargada se puede descargar desde la tabla de archivos.

**Contenedores de herramientas.** Subí la *loading list* de cada contenedor tal como
llega, con su nombre original, por ejemplo
`Loading list of IN141N container on NOV. 29 2026 for Uruguay INGCO.xlsx` (también
sirve con guiones bajos, como queda al bajarla del navegador o de WhatsApp). Del nombre
salen el contenedor, la fecha y la marca; si el nombre no los dice, se toman del título
de la planilla. Se usan la columna A (*Item No.*, el código de la herramienta) y la F
(*Qty*); las filas de *ORDER NUMBER*, *Spare parts* y *TOTAL* se saltean.

- Quedan todas guardadas como historial: subir otra no reemplaza a las anteriores. Solo
  si volvés a subir **el mismo contenedor**, la nueva reemplaza a la vieja.
- Para el pedido de repuestos son un dato extra: lo principal sigue siendo cuánto se
  vendió de cada repuesto. El código de la máquina es lo que va antes de `-SP-`
  (`GHPW2003-SP-34` es un repuesto de la `GHPW2003`). Si llegan herramientas de esa
  máquina en un contenedor de los últimos 6 meses (o uno que todavía no llegó), el
  objetivo de **sus repuestos que se vienen vendiendo** sube un poco: más cuanto más
  herramientas llegan y cuanto más seguido se vende el repuesto, con un tope de 30 %.
  Un repuesto sin ventas no se pide por esto.
- En la orden y en la ficha de cada repuesto se ve qué contenedor lo hizo subir y en
  cuántas unidades. En **Herramientas** están los contenedores cargados y las
  herramientas que no tienen repuestos en el sistema.

**Pedidos de cada semana.** Subí el Excel de lo que pediste con este nombre (la fecha
va como DDMMAAAA):

| Pedido | Nombre |
|---|---|
| Reposición INGCO | `REPINGCO10122026.xlsx` |
| Repuestos nuevos INGCO | `NUEINGCO10122026.xlsx` |
| Reposición WADFOW | `REPWAD10122026.xlsx` |
| Repuestos nuevos WADFOW | `NUEWAD10122026.xlsx` |

Las columnas son las de siempre: código, descripción (*Spare parts name*), cantidad
(*Qty*) y, si querés, observaciones. Pueden estar todas activas a la vez; si subís de
nuevo una planilla con el mismo nombre, reemplaza a la anterior.

Antes de sugerir comprar un código, el sistema mira estas planillas:
- Si el ERP **no** muestra nada en camino para ese código, cuenta lo pedido en los
  últimos 4 meses (el plazo del proveedor; lo más viejo ya debería estar en el stock).
- Lo pedido **después** de la fecha de la planilla de ventas se cuenta siempre: el ERP
  todavía no podía tenerlo. Esa fecha es el día en que se subió la planilla de ventas.

Lo que se cuenta se resta de la compra. En la orden se ven los códigos que ya no se
piden por esto, y la ficha de cada repuesto dice en qué planilla y fecha aparece.

**Reportes.** En **Reportes** elegís el tipo, las fechas (o un atajo: esta semana, este
mes, últimos 3 meses...) y lo bajás en PDF, Excel o CSV. El CSV usa `;` y coma decimal,
para que Excel en español lo abra bien.

**Tamaño de la orden.** En **Orden de compra**, el botón con la cantidad de artículos
(por ejemplo *812 artículos*) deja elegir entre todo lo sugerido o un número fijo, y con
qué criterio se eligen: prioridad (urgencia y cobertura), lo que más se vende o lo que
más factura. Lo que aprobaste o editaste a mano siempre queda y cuenta dentro del
límite. Lo que queda afuera se ve en una lista y se puede sumar con un clic. El límite
se aplica en todo: tablero, gráficas, Excel, reportes, asistente, avisos e historial, y
la corrida siguiente lo conserva.

**Órdenes.** Cada vez que se procesa se genera una orden nueva y pasa a ser la vigente;
la anterior no se borra ni se modifica. En **Órdenes anteriores** se ve cada orden con lo
aprobado, lo descartado y lo que quedó sin decidir, y se baja su Excel. En la ficha de
cada repuesto aparece lo pedido en órdenes anteriores. Un administrador puede eliminar
una orden (por ejemplo, una de prueba); si era la vigente, vuelve a serlo la anterior.

## El asistente y la "base vectorial"

El asistente usa Groq (plan gratis; los límites de consultas los fija Groq y se ven en su consola). No inventa porque no contesta de memoria. Para cada pregunta consulta tus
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
cd web && npm run typecheck && npm run exportar
```

Las dos corren solas en GitHub Actions con cada push (`.github/workflows/ci.yml`).
