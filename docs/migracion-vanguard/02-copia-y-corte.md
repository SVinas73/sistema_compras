# Migración desde Vanguard: copia de datos y plan de corte

## 1. Qué se copia

| De Vanguard | A sistema_compras | Cómo |
|---|---|---|
| `almacenes` | `almacenes` | Igual |
| `productos` | `productos` | Precio y costo promedio en dólares. Los borrados quedan borrados (borrado lógico) |
| `movimientos` | `movimientos` | Costo de compra en dólares. Si el movimiento no dice su moneda, se usa la del producto (igual que Vanguard) |
| `lotes` | `lotes` | Costo en dólares. Si el lote no dice su moneda, se usa la del producto |
| `historial_costos`, `historial_precios` | Igual | En dólares, según la moneda del producto |
| `wms_ubicaciones`, `wms_stock_ubicacion` | `ubicaciones`, `ubicaciones_stock` | Solo lo que usa la columna «Ubicación» |
| `solicitudes_insumos` y sus ítems | Igual | Costo estimado de cada ítem en dólares, según su moneda |
| `org_categorias_insumos_routing` | `insumos_routing` | «Avisos por categoría» |
| `email_outbox` | Igual | Solo los emails de solicitudes |
| `notificaciones` | Igual | Solo las de solicitudes (74). Las de stock bajo las calcula el sistema en vivo |
| `auditoria` | Igual | Solo las tablas de Stock e Insumos. Es el historial tal como pasó: cada registro queda con su moneda original |
| `users` | `usuarios` | Solo los 4 elegidos (ver abajo) |

**Lo que no se copia:** reservas (el número de stock reservado sí), predicciones de IA, imágenes (la base no tiene), tipos de cambio y todo lo de otros módulos de Vanguard.

**Monedas.** Todo lo que estaba en pesos (UYU) se divide por 40, exacto, sin redondear: el destino guarda 8 decimales y la división de un importe con 2 decimales por 40 da como mucho 5. Lo que ya estaba en dólares queda igual.

**Usuarios.**

| Usuario | Rol en Repuestos | Ve | Contraseña |
|---|---|---|---|
| santivinas1 | administrador | todo | la que ya tiene en este sistema |
| mbentancourt | comprador | todo; aprueba Mercado Libre, Ynter, Edintor y Otro | la que ya tiene en este sistema |
| jdossantos | comprador | todo | la de Vanguard |
| mdestteffano | — | Stock e Insumos | la de Vanguard |
| svinas | administrador | todo | lo crea el administrador desde **Usuarios** (no existe en ninguna base) |

Los usuarios se eligen por un código (hash) del email: el repositorio no guarda emails. Ningún usuario se borra.

## 2. Por qué es segura

- **Vanguard solo se lee.** La conexión se abre en modo solo lectura y el script se corta si el servidor no lo confirma. Todas las tablas se leen en una sola foto del mismo instante.
- **Todo o nada.** La copia va en una sola transacción. Antes de confirmarla se verifica:
  - cantidad de registros por tabla;
  - stock por almacén;
  - movimientos por tipo (cantidad y unidades);
  - valor del inventario: el de Vanguard en pesos ÷ 40 más lo que ya estaba en dólares;
  - valor por lotes;
  - solicitudes por estado e ítems por solicitud;
  - 20 registros campo por campo.

  Si algo no cierra, se deshace todo y no queda nada a medias.
- **No se copia dos veces sin querer.** Si el destino ya tiene datos de Stock o Insumos, el script se corta. Para reemplazarlos hay que pedirlo explícitamente.
- **Por defecto es un simulacro.** Sin la orden de copiar, no escribe nada.
- **Prueba antes de producción.** Cada cambio del script corre la copia completa con los datos reales hacia una base descartable, y después una prueba de punta a punta:
  - entrar al sistema;
  - ver el stock y su valor;
  - abrir una solicitud y su PDF;
  - crear una solicitud nueva;
  - registrar una entrada en pesos y ver que se guarde en dólares;
  - revisar la auditoría, la campana y los permisos de cada usuario.

## 3. Qué hay que configurar

Ningún valor secreto va en el código ni en el chat. Cada uno se carga en el panel que corresponde.

### Render (Dashboard → el servicio → Environment)

| Variable | Qué poner |
|---|---|
| `RESEND_API_KEY` | La clave de Resend (la misma que usaba Vanguard) |
| `EMAIL_FROM` | El remitente de los emails, por ejemplo `Insumos INGCO <insumos@tu-dominio>`. El dominio tiene que estar verificado en Resend |
| `EMAIL_REPLY_TO` | A dónde llegan las respuestas (opcional) |
| `SC_APP_URL` | La dirección pública del sistema, por ejemplo `https://sistema-compras.onrender.com`. Se usa en los links de los emails |
| `SC_CRON_SECRET` | Una clave larga al azar, inventada por vos (por ejemplo, 40 letras y números). Tiene que ser **la misma** que en GitHub |

Sin `RESEND_API_KEY`, el sistema funciona igual, pero los emails quedan pendientes en la bandeja y no salen.

### GitHub (Settings → Secrets and variables → Actions)

| Secreto | Qué poner | Hasta cuándo |
|---|---|---|
| `SC_CRON_SECRET` | El mismo valor que en Render | Siempre |
| `SC_APP_URL` | La misma dirección que en Render | Siempre |
| `SC_DATABASE_URL` | Ya está cargado | Siempre |
| `VANGUARD_DB_URL` | Ya está cargado | Hasta terminar la copia. Después se borra |

### Supabase

**No hay que correr nada a mano.** Al arrancar, el sistema:

- crea las tablas nuevas;
- les activa RLS sin políticas, en todas las tablas de `public`.

Así, la API pública de Supabase no puede leer ni escribir nada. El servidor entra con su propia conexión y no se ve afectado.

Para revisar que quedó bien:

1. En **Table Editor**, cada tabla tiene que mostrar «RLS enabled». No agregues políticas.
2. En **Database → Backups**, comprobá que haya backups diarios activos.
3. Si querés una capa extra: en **Settings → Database → Network restrictions** se puede limitar quién se conecta a la base. Ojo: Render y GitHub Actions no tienen IP fija, así que esto solo sirve con un plan que la tenga.

### Resend

El dominio del remitente (`EMAIL_FROM`) tiene que estar verificado en Resend. Si Vanguard ya mandaba emails con ese dominio, ya lo está.

## 4. Plan de corte

Vanguard se sigue usando todos los días (el último movimiento es de hoy), así que la copia final se hace en el momento del cambio.

1. **Antes del día del cambio**
   1. Aprobar y unir los cambios a `main`. Render publica la versión nueva sola y esta crea las tablas nuevas, vacías. Compra de Repuestos sigue igual.
   2. Cargar las variables de Render y los secretos de GitHub (sección 3).
   3. En GitHub, **Actions → «Vanguard - copiar datos a sistema_compras» → Run workflow**, con modo **simulacro-produccion**. Lee todo y revisa producción sin escribir nada. Revisar el resultado.
2. **El día del cambio**
   1. Avisar a todos que dejen de usar Vanguard.
   2. Correr el mismo flujo con modo **copiar-a-produccion**, escribiendo `COPIAR A PRODUCCION` en «confirmar». Termina en «OK: copia confirmada y verificada» o no deja nada.
   3. Entrar con cada usuario y mirar Stock e Insumos. El administrador crea a svinas desde **Usuarios**.
   4. Desde ese momento se trabaja solo en el sistema nuevo.
3. **Después**
   1. Antes de borrar Vanguard, descargar un backup completo desde Supabase (**Database → Backups**) y guardarlo.
   2. Esperar un par de semanas usando el sistema nuevo.
   3. Borrar el proyecto de Vanguard en Supabase y el secreto `VANGUARD_DB_URL` de GitHub.

**Si algo sale mal:** Vanguard nunca se modifica, así que se puede seguir usando mientras se corrige. Para repetir la copia cuando el sistema nuevo ya tiene datos, se marca «reemplazar». Eso reemplaza solo los datos de Stock e Insumos; la auditoría propia del sistema nuevo nunca se borra.

## 5. Resultado de la copia de prueba con los datos reales (15/12/2026)

Copia completa a una base descartable, verificada y sin diferencias:

| Qué | Vanguard | Copia |
|---|---|---|
| Almacenes / productos | 3 / 209 | 3 / 209 |
| Movimientos | 252 entradas (2.636 u.) y 417 salidas (3.222 u.) | Iguales |
| Lotes / ubicaciones | 246 / 120 | 246 / 120 |
| Solicitudes | 5 pendientes, 3 cerradas, 2 canceladas (11 ítems) | Iguales |
| Notificaciones / emails / auditoría | 74 / 12 / 871 | 74 / 12 / 871 |
| Stock (productos activos) | 837 unidades | 837 unidades |
| Valor a costo promedio | $ 38.841,55 + US$ 79,29 | **US$ 1.050,33** (= 38.841,55 ÷ 40 + 79,29) |
| Valor por lotes | — | US$ 894,47 |

- 765 importes en pesos pasados a dólares, todos exactos.
- 35 importes ya en dólares, sin cambios.
- 20 registros revisados campo por campo, sin diferencias.

La prueba de punta a punta sobre esa copia dio todo OK.

La pantalla de Stock muestra **US$ 969,98**. Es la valuación de Vanguard: primero por lotes y, si un producto no tiene lotes, por costo promedio.

## 6. Diferencias con Vanguard que conviene saber

- **Stock mínimo vacío:** si un producto no tiene stock mínimo cargado, queda en 5 (como mostraba Vanguard). En los datos reales no hay ninguno en 0.
- **Ajustes:** Vanguard no podía guardar ajustes de stock (la base lo impedía y fallaba sin avisar). Acá sí se pueden guardar.
- **Lotes:** cada entrada crea su lote correctamente.
- **«Últ. compra»:** sale de los movimientos.
- **Auditoría copiada:** el historial de Vanguard muestra los importes como se registraron en su momento, con su moneda. Todo lo nuevo se registra en dólares.
- **Cadena de hash de la auditoría:** se conserva tal cual en los registros copiados. El sistema nuevo no la usa, así que no hace falta `AUDIT_HMAC_KEY`.
