# Migración desde Vanguard — Etapa 1: inventario

Alcance acordado: de Vanguard se traen **solo** dos módulos:

1. **Stock** (submódulo Stock de Logística).
2. **Comercial → Solicitudes de insumos**, con sus pestañas *Solicitud de insumos*, *Orden Interna* y *Pendientes de aprobación*. **No** se trae *Análisis de insumos* (ni su Panel ni los Reportes en USD). Después de la migración se hizo una pestaña **Análisis de insumos** nueva, propia de este sistema (no es la de Vanguard): todo el stock en el rango de fechas que se elija, con costo FIFO (ver `backend/app/inv/analisis.py`). Tiene un resumen del período que arma el servidor según los datos y un reporte para descargar en PDF y Excel (`backend/app/inv/reporte_analisis.py`). Los insumos no se venden: todo se mide a costo de compra, y la importación CSV de Stock ya no lee un precio de venta.

Además se traen los usuarios del login, con sus contraseñas actuales. Lo que ya existe en este sistema (pedidos de repuestos) **no se toca**: queda igual, solo agrupado bajo el menú **Compra de Repuestos**.

Este documento se armó leyendo el código de Vanguard (commit `7cb33ea`). **Todavía no se leyó la base real de producción.** Todo lo que diga "a confirmar" se verifica contra ella antes de diseñar las migraciones.

---

## 1. Tablas de Vanguard que usan los dos módulos

| Tabla | Para qué la usa | Qué se copia |
|---|---|---|
| `productos` | Catálogo con stock, costo promedio, moneda, categoría, mínimo, almacén, `deleted_at`, `stock_reservado`, `costo_ultima_compra` | Todas las filas, incluidas las borradas (`deleted_at`) |
| `almacenes` | Almacenes con `es_principal`, `activo` y `es_insumos` | Todas |
| `movimientos` | Entradas, salidas y ajustes con `costo_compra` y `moneda_costo` (también las órdenes internas: salidas con nota que empieza en "Orden interna") | Todas |
| `lotes` | Un lote por cada entrada; las salidas descuentan FIFO; sirve para valuar el inventario | Todas |
| `historial_costos` | Cambios de costo promedio (recepción de insumos); se une con `proveedores(nombre)` | Todas, más el nombre del proveedor |
| `historial_precios` | Cambios de precio al editar un producto | Todas |
| `imagenes_productos` | URL de la imagen principal por producto | Todas, con la URL reescrita |
| `solicitudes_insumos` | Cabecera de la solicitud: número `SI-AAAA-NNNN`, estado, proveedor, fechas, gestor | Todas |
| `solicitudes_insumos_items` | Ítems de la solicitud: cantidad, cantidad recibida, costo estimado, moneda, datos de artículo nuevo | Todas |
| `org_categorias_insumos_routing` | Gestores y referentes por categoría (los usa el aviso diario de vencimientos y el PDF) | Todas |
| `email_outbox` | Registro de emails enviados o pendientes | Solo los de solicitudes de insumos |
| `notificaciones` | Campana de avisos de Vanguard | Solo las de solicitudes de insumos (a confirmar) |
| `auditoria` | Auditoría con cadena de hash (HMAC) | Solo las filas de tablas de estos dos módulos |
| `users` | Login: email, hash bcrypt, nombre, rol, `activo`, columnas de 2FA | Solo los 4 usuarios pedidos |
| `organizaciones`, `usuario_organizacion` | Multiempresa; las solicitudes y el routing tienen `organizacion_id` | A confirmar cuántas hay; si es una sola, se guarda el id tal cual |
| `wms_ubicaciones`, `wms_stock_ubicacion` | La columna "Ubicación" de la tabla de stock y la ubicación al crear un producto | Depende de la pregunta 7 |
| `tipos_cambio` | Tasa UYU/USD (si no hay, usa 40) | Se copia como historia; el sistema nuevo usa 40 fijo |
| `reservas_stock` | Reservas que crean Taller y Ventas; la pantalla de Stock no las usa | Depende de la pregunta 9 |

Tablas que **no** se traen, porque son de otros módulos: transferencias, taller, RMA, seriales, BOM, clientes, WMS completo, chat, etc.

### Choques de nombre con este sistema

Este sistema usa `usuarios`, `archivos`, `corridas`, `ajustes`, `orden_config`, `compras_herramientas`, `pedidos_lineas`, `vectores`, `eventos` y `conversaciones`. **Ningún nombre coincide** con las tablas de arriba. El único solapamiento es conceptual: `users` (Vanguard) y `usuarios` (este sistema). Los usuarios se unifican en `usuarios`; no se crea una tabla `users`.

## 2. Reglas de negocio que hay que portar idénticas

- **Costo promedio** (`lib/costeo.ts`):
  - Se calcula ponderado y se convierte a la moneda del producto.
  - Una entrada sin costo usa el promedio actual, así no lo diluye.
  - El resultado se redondea a 4 decimales; en la recepción de insumos, a 2.
- **Entrada:**
  1. Crea un lote con el costo de la entrada (o con el promedio si la entrada no trae costo).
  2. Suma el stock.
  3. Recalcula el promedio.
  4. Registra el movimiento y la auditoría `ENTRADA`.
- **Salida:**
  1. Descuenta los lotes por FIFO (del más viejo al más nuevo).
  2. El stock nunca queda por debajo de 0.
  3. Registra el movimiento y la auditoría `SALIDA`.
- **Valuación** (`lib/inventory-valuation.ts`):
  - FIFO sobre las unidades más nuevas.
  - Si los lotes tienen menos unidades que el stock, las que faltan se valúan al costo promedio.
  - Si no hay lotes, se usa stock × promedio.
  - También detecta productos "desincronizados".
- **Alta de producto:**
  - Precio de venta 0. El costo inicial queda como costo promedio (con opción de compra por pack: precio ÷ unidades).
  - Si hay stock inicial: crea un movimiento de entrada y un lote.
  - Si no hay stock inicial pero hay observación: crea un movimiento `ajuste` con cantidad 0.
  - Registra la auditoría `CREAR`.
- **Edición:**
  - Si cambia el precio, se guarda en `historial_precios`.
  - En productos de insumos se edita el costo; en los de venta, el precio.
  - El stock solo lo edita un administrador.
  - Registra la auditoría `ACTUALIZAR`.
- **Importar CSV:**
  - Acepta `;` o `,` como separador, y encabezados flexibles (código, sku, descripción, costo…).
  - Solo actualiza las columnas que vienen en el archivo.
  - Si cambia el stock, crea un movimiento `ajuste` y, si sube, un lote.
  - Un producto nuevo con stock inicial genera una entrada y un lote.
- **Exportar CSV:**
  - Separador `;` con BOM.
  - Columnas: código, descripción, categoría, almacén, moneda, costo promedio, última compra, moneda de la última compra, stock y mínimo.
- **Acciones masivas:** cambiar la categoría o el stock mínimo de varios productos a la vez, con auditoría `CAMBIO_MASIVO_*`.
- **Historial del producto:** una sola línea de tiempo con los cambios de costo y los movimientos (con sus notas), más la variación entre las dos últimas compras.
- **Almacenes:**
  - Crear y editar.
  - "Desactivar" pone `activo=false`; no borra.
  - Marcar como almacén de insumos.
  - Un almacén es de insumos si tiene `es_insumos=true` o si su nombre contiene "insumo".
- **Solicitudes de insumos:**
  - **Estados:** pendiente → en_gestion (se muestra como "Aprobado") → comprada → recibida → cerrada. Se puede cancelar desde pendiente, en_gestion o comprada.
  - **Vencimiento:** "Vencida" o "Por vencer" se calcula con la fecha límite; el estado guardado no cambia.
  - **Numeración:** `SI-AAAA-NNNN`; si hay choque, se reintenta.
  - **Aprobación:**
    - Mercado Libre, Ynter Industrial, Edintor y "Otro" solo los aprueban los aprobadores designados.
    - TyT De Martini y Estación Hogar los aprueba cualquiera.
    - Al aprobar, quien aprueba queda como gestor.
  - **Edición:** solo un administrador, y solo mientras la solicitud está pendiente.
  - **Recepción:** pasa una sola vez, aunque se repita la llamada. Por cada ítem:
    - guarda la cantidad recibida;
    - si el ítem es nuevo, crea el producto (código propio o `INS-<número>-<item>`);
    - registra un movimiento de entrada con costo y moneda;
    - suma el stock y recalcula el promedio;
    - guarda `costo_ultima_compra` y `historial_costos`;
    - crea un lote y registra la auditoría.
  - **Orden Interna:**
    - Lista solo productos de almacenes de insumos.
    - Hace una salida con la nota "Orden interna · comentario" y muestra las últimas 20.
  - **Pendientes de aprobación:** la misma lista, filtrada.
  - **PDF de la solicitud:** lleva el logo.
  - **Emails:** al crear una solicitud se envía un email a los destinatarios que escribe quien la crea.
  - **Aviso diario** (09:00 UTC, protegido con `CRON_SECRET`):
    - Avisa de las solicitudes vencidas o que están por vencer.
    - Los destinatarios son los gestores y referentes de la categoría.
- **Tests de Vanguard que se portan:** `costeo.test.ts`, `inventory-valuation.test.ts`, `insumos-proveedores.test.ts` y `email-templates-insumos.test.ts`.

## 3. Login de Vanguard (lo que se encontró)

- NextAuth con email y contraseña contra `users`. Compara con **bcrypt**. La sesión es un JWT de 8 horas.
- **El login no pide 2FA.** El código TOTP solo se pide para exportar o borrar datos personales (GDPR), que no se migra.
- Este sistema guarda las contraseñas con **scrypt**. Para no resetear a nadie, el login nuevo va a aceptar también el hash bcrypt de Vanguard tal cual está guardado.

## 4. Variables de entorno

| Variable de Vanguard | ¿Hace falta en el sistema nuevo? |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **No.** Este sistema habla con la base desde el servidor (`SC_DATABASE_URL`); el navegador nunca toca Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Ya existe como `SUPABASE_SERVICE_KEY` (para Storage) |
| `NEXTAUTH_SECRET` | **No.** Se usa la clave de sesión propia (`SC_SECRET_KEY`) |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | **Sí**, en Render (para los emails de solicitudes) |
| `NEXT_PUBLIC_APP_URL` | Sí, como `SC_APP_URL` (links en los emails) |
| `CRON_SECRET` | **Sí**, como `SC_CRON_SECRET`, en Render y en GitHub (el aviso diario corre en GitHub Actions) |
| `AUDIT_HMAC_KEY` | **No.** Los registros copiados conservan su hash tal cual y el sistema nuevo no lo usa (ver `02-copia-y-corte.md`) |
| `PII_ENCRYPTION_KEY` | No (solo cifra datos de clientes, que no se migran) |
| *nuevo* `VANGUARD_DB_URL` | Solo durante la migración, como secreto de GitHub. Se usa en modo solo lectura |

## 5. Cómo se va a leer la base real sin exponer claves

La conexión a la base de Vanguard **no pasa por el chat**:

1. Vos guardás `VANGUARD_DB_URL` como secreto de GitHub Actions.
2. Un workflow abre la conexión en **modo solo lectura** (`default_transaction_read_only=on`). La base de origen no se puede modificar ni por error.
3. Primero corre una inspección del esquema real: columnas, constraints, índices, triggers, funciones, políticas RLS, cantidad de filas y archivos del bucket. Guarda un reporte sin datos personales.
4. Después la copia se prueba contra una **base Postgres de prueba descartable**, dentro del mismo workflow. Recién cuando la verificación da todo OK se corre contra producción.

## 6. Seguridad del diseño

- Todo el acceso a datos va por la API de FastAPI con consultas parametrizadas (SQLAlchemy). No se arma SQL con texto del usuario, así que no hay inyección SQL.
- Las entradas se validan con Pydantic: tipos, largos, rangos y listas cerradas de estados y proveedores.
- Cada endpoint pide sesión y que el usuario tenga habilitado ese módulo. Las acciones se chequean con los permisos de `ROLE_PERMISSIONS`.
- Las tablas nuevas quedan con **RLS activado y sin políticas para `anon` y `authenticated`**. La API pública de Supabase no puede leerlas ni escribirlas; solo el servidor, con su conexión propia.
- Las imágenes van a un bucket **privado** y se sirven a través de la API, con sesión.
- Hay límite de intentos de login (ya existe), límite al crear solicitudes (30 por hora por usuario, como en Vanguard), y auditoría de cada operación y de cada cambio de permisos.

## 7. Decisiones confirmadas

- **Destino:** la base Supabase de este sistema. Se copia solo lo necesario para Stock y Solicitudes de insumos.
- **Vanguard se va a borrar entero.** Antes de borrarlo hay que:
  - terminar la copia y verificarla;
  - copiar las imágenes del bucket `productos`.
- **Usuarios:** quedan solo 5 (los 4 pedidos más la cuenta personal del dueño). El resto de los usuarios de este sistema se **borra**. Esto se hace en la etapa 3, mostrando antes el plan. Los emails no se guardan en el repositorio: se cargan desde la pantalla de administración o con una variable de entorno.

## 8. Lo que mostró la base real (inspección en solo lectura, 15/12/2026)

**Vanguard (origen).** Postgres 17, una sola organización.

| Tabla | Filas | Nota |
|---|---|---|
| productos | 209 | 202 en UYU y 7 en USD; 15 borrados con `deleted_at` |
| almacenes | 3 | 1 activo (principal y de insumos); 2 inactivos |
| movimientos | 669 | El CHECK solo permite `entrada` y `salida`: los `ajuste` que intenta el código fallan sin avisar |
| lotes | 246 | 243 sin moneda (se usa la del producto) y 3 en UYU |
| historial_costos / historial_precios | 2 / 3 | |
| solicitudes_insumos / items | 10 / 11 | 5 pendientes, 3 cerradas, 2 canceladas |
| org_categorias_insumos_routing | 1 | |
| email_outbox | 12 | Todos de solicitudes |
| notificaciones | 225 | 74 son de solicitudes |
| auditoria | 883 | 868 son de tablas del alcance |
| users | 8 | Todos con rol admin, hash bcrypt y sin 2FA |
| imagenes_productos | 0 | Los buckets de Storage están vacíos: no hay imágenes que copiar |
| reservas_stock / proveedores | 0 / 0 | |
| wms_ubicaciones / wms_stock_ubicacion | 120 / 1 | |
| tipos_cambio | 2 | USD→UYU 40 |

Otros hallazgos de Vanguard:
- Las políticas RLS están abiertas a cualquiera (`Allow all access`). Este problema no se traslada.
- Los triggers de esas tablas solo actualizan `updated_at`; no hay lógica de stock oculta en la base.

**sistema_compras (destino).**
- Solo tiene las 10 tablas propias; ningún nombre choca con las tablas de Vanguard.
- No hay RLS en ninguna tabla. Conviene activarlo sin políticas, porque el servidor entra con el usuario dueño y no lo necesita.
- Tiene 2 usuarios, y los dos están entre los 5 pedidos, así que no hay usuarios que borrar.
- De los 5 usuarios pedidos, 4 existen en Vanguard. El quinto no existe en ninguna de las dos bases.
