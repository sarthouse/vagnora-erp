# API pública REST & webhooks — Guía para integradores

> Comportamiento real del código (`src/routes/api.js`, `apiKeyService.js`,
> `webhookService.js`, `apiDocsService.js`). La referencia viva está en
> `GET /api/docs/openapi.json` y en la UI: **Configuración → Integraciones →
> «Abrir documentación API»** (`/sistema/integraciones/docs`).

## Autenticación con API Keys

- Formato del token: `vg_live_` + 48 caracteres hex. Se crea desde
  **Integraciones → Claves de acceso** (solo administradores, con confirmación
  de contraseña) y se muestra **una sola vez**: en el servidor solo queda su
  hash SHA-256. Si se pierde, hay que rotarlo (el token anterior deja de
  funcionar al instante).
- Header en cada request: `Authorization: Bearer vg_live_TU_TOKEN`
  (también se acepta el prefijo legado `vng_live_`).
- **Scopes = permisos**: la clave opera solo con los permisos tildados al
  crearla (módulos como `ventas.ver`, `ventas.editar`, `tesoreria.cobrar`,
  etc.). Sin el permiso del endpoint, la API responde `403` aunque el token
  sea válido. Un usuario no administrador no puede emitir claves con más
  permisos que los propios; el permiso total `*` requiere administrador.
- **Aislamiento por empresa**: la clave queda ligada a la empresa activa al
  crearla y opera únicamente sobre esa empresa.
- **Expiración**: opcional. Sin fecha cargada, la clave no vence hasta
  desactivarla, eliminarla o rotarla (`401` al vencer).
- **Whitelist de IP**: opcional, lista separada por comas. Detrás de un
  proxy de confianza hay que habilitar `TRUST_PROXY=true` en el servidor
  para que `X-Forwarded-For` cuente; sin ese flag la IP real es la de la
  conexión.
- **Rutas bloqueadas para API Keys** (403 siempre, aunque el token tenga el
  permiso): `/api/usuarios*`, `/api/grupos*`, `/api/permisos*`,
  `/api/databases*`, `/api/api-keys*`, `/api/webhooks*`, `/api/modules*`,
  `/api/afip/generar-keys`, `/api/afip/subir-crt`, `/api/afip/entorno`.
- `/api/v1/*` es la superficie versionada recomendada; es un alias de
  `/api/*` que además devuelve los booleanos como `true/false` nativos.

## Ejemplo mínimo

```bash
curl -H "Authorization: Bearer vg_live_TU_TOKEN" \
  "http://localhost:3000/api/v1/contactos?page=1&pageSize=2"
```

Salida esperada (forma de todo listado paginado; los ítems traen los campos del recurso):

```json
{
  "items": [
    { "id": 1, "nombre": "Cliente Ejemplo", "es_cliente": 1 }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 2
}
```

Un error, en cambio, siempre tiene esta forma: `{ "error": "Clave inválida o ausente" }` con el código HTTP de la tabla siguiente.

## Paginación

Los listados paginados responden siempre:

```json
{ "items": [ /* ... */ ], "total": 123, "page": 1, "pageSize": 25 }
```

Query params: `page` (desde 1), `pageSize` (máx. 500), `search`, `sortBy`
(`fecha`, `numero`, `total`, `estado`, `id`, nombre del contacto según el
recurso), `sortDir` (`ASC`/`DESC`) y los filtros propios de cada recurso
(`estado`, `desde`, `hasta`, `contacto_id`, `clase`, `es_cliente`, …).
El detalle de cada endpoint está en el OpenAPI vivo.

## Errores

Todos los errores responden `{ "error": "<mensaje>" }`:

| Código | Significado | Causas típicas |
|---|---|---|
| `401` | Clave inválida o ausente | Token incorrecto/inexistente, clave expirada |
| `403` | Sin permiso o clave bloqueada | Falta el permiso del endpoint, clave desactivada, IP fuera de la whitelist, usuario asociado deshabilitado, ruta administrativa |
| `429` | Rate limit por clave excedido | Incluye headers `Retry-After` (segundos) y `X-RateLimit-Limit` / `X-RateLimit-Remaining: 0` |
| `400` | Request inválida | Validaciones del dominio (mensaje en `error`) |
| `404` | Recurso o endpoint no encontrado | — |

Cada clave tiene su propio límite `rate_limit_rpm` (default 120, máx. 5000),
configurable al crearla o editarla.

**Límites vigentes de la API pública:** `pageSize` máximo 500; rate limit por
clave entre 1 y 5000 rpm (header `Retry-After` al exceder); sin límite de
tamaño de respuesta más allá de la paginación. Los límites de otros
subsistemas (adjuntos 1–100 MB configurables, timeouts de 30 s a proveedores
externos, cuotas de IA por usuario) son propios de cada integración y se
documentan en [Integraciones](INTEGRACIONES.md).

## Webhooks salientes

Se configuran en **Integraciones → Avisos automáticos**. Cada webhook
genérico recibe un `POST` JSON por evento suscripto, con el sobre:

```json
{
  "id": "<uuid del evento>",
  "event": "venta.confirmada",
  "timestamp": "2026-12-20T13:00:00.000Z",
  "empresa_id": 1,
  "data": { /* payload del hecho de negocio */ }
}
```

**Headers de cada entrega:**

| Header | Contenido |
|---|---|
| `X-Vagnora-Event` | Nombre del evento |
| `X-Vagnora-Delivery` | UUID de la entrega |
| `X-Vagnora-Signature` | `t=<unix_ts>,v1=<hmac_sha256_hex>` |
| `Content-Type` | `application/json` |

**Verificación de la firma (Node/JS):**

```js
import crypto from 'node:crypto';

const parts = Object.fromEntries(sigHeader.split(',').map(p => p.split('=')));
const firmado = `${parts.t}.${rawBody}`; // rawBody = body exacto recibido, sin parsear
const expected = crypto.createHmac('sha256', SECRET).update(firmado, 'utf8').digest('hex');
const valid = crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
```

El secreto se muestra una sola vez al crear/rotar el webhook.

**Reintentos y timeout:** ante respuesta no-2xx o error de red, reintenta
con backoff exponencial `60s · 2^(intento-1)` hasta `max_reintentos`
(default 5, máx. 10) y luego marca la entrega como `fallida` (queda visible
en el historial del webhook, con reintento manual). El timeout por entrega
es configurable entre 1 s y 30 s (default 8 s). No se siguen redirects.

**Eventos disponibles** (mismo catálogo que `GET /api/integraciones/docs`):
`venta.confirmada`, `venta.entregada`, `venta.anulada`,
`venta.abastecimiento_produccion`, `venta.facturada`, `cobro.creado`,
`cobro.anulado`, `pago.creado`, `pago.confirmado`, `compra.confirmada`,
`compra.anulada`, `orden_compra.enviada`, `operacion_stock.confirmada`,
`entrega_venta.confirmada`, `entrega_venta.anulada`, `caja.cerrada`,
`crm.oportunidad_ganada`, `nomina.confirmada`, `nomina.anulada`,
`licencia.solicitada`, `contrato.facturar`, `proyecto.facturar_horas`,
`orden.etapa_terminada`, `orden.etapa_completada`, `orden.completada`,
`presupuesto.decision`, `suscripcion.ciclo_generado`, `afip.error_emision`,
`mp.pago_en_revision`, `caso.cerrado`, `orden.sello_creado`, `taller.sobre_cupo`, `eop.hito_liberado`, `eop.timelock_vencido`, `eop.comunicacion_vencida`, `eop.comunicacion_acusada`, `backup.error`, `backup.ok`, `sistema.alerta`, `integracion.configurada` (se guardó la configuración de una integración externa) y `webhook.test` (ping de prueba). También existe el
tipo Slack, con payload `{ text }` y canal opcional.

## Conversaciones

Mensajería interna (`/api/mensajes/*`, también disponible por el alias `/api/v1/*`).
Todo opera **como el usuario autenticado**: los directos solo se ven entre participantes
y los canales exigen membresía; no hay lectura global de conversaciones ajenas.

- **Listados**: `GET /api/mensajes/conversaciones` (canales y directos con `total_mensajes`,
  `no_leidos`, presencia, `yo` y `bot`), `GET /api/mensajes/bandeja` (notificaciones del
  usuario; `no_leidas` cuenta el total sin leer y `?solo_no_leidas=1` filtra),
  `GET /api/mensajes/no-leidos/count`.
- **Bandeja**: `POST /api/mensajes/bandeja/:id/leida` marca una leída,
  `POST /api/mensajes/bandeja/leidas` marca todas, `POST /api/mensajes/bandeja/vaciar-leidas`
  borra solo las leídas y `DELETE /api/mensajes/bandeja/:id` descarta una notificación.
  Cada ítem trae `mensaje` (con remitente), `canal_nombre`, `tipo` (`dm`, `mencion`,
  `todos`, `llamada`, `recordatorio`, entre otros) y `leida_en`.
- **Hilos**: `GET /api/mensajes/hilos/:usuarioId` y `GET /api/mensajes/canales/:id/mensajes`
  (abrir el hilo marca vistos salvo que la preferencia `auto_leido` esté apagada),
  `GET /api/mensajes/hilos/:usuarioId?antes_id=` para paginar hacia atrás,
  `POST /api/mensajes/marcar-leido` `{ "tipo": "dm"|"canal", "id": <id> }` para el marcado manual.
- **Enviar**: `POST /api/mensajes` `{ destinatario_usuario_id, cuerpo, adjunto_url, adjunto_nombre, asunto, responde_a_id }`
  (destinatario propio = «Notas para mí») y `POST /api/mensajes/canales/:id/mensajes`.
  Editar solo dentro de la hora: `PUT /api/mensajes/:id`; borrar (a la Papelera): `DELETE /api/mensajes/:id`;
  restaurar: `POST /api/mensajes/:id/restaurar`. Reenviar es enviar un mensaje nuevo con el mismo
  `cuerpo`/`adjunto_*` y `asunto: "Reenviado"`. Fijar: `POST /:id/fijar|desfijar`; reacciones: `POST /:id/reacciones` `{ emoji }`.
- **Canales**: `POST /api/mensajes/canales`, `POST|DELETE /api/mensajes/canales/:id/miembros[/:usuarioId]`,
  `PUT /api/mensajes/canales/:id` (solo el creador), `POST /canales/:id/salir`, `POST /canales/:id/transferir`.
- **Adjuntos**: `POST /api/mensajes/adjuntos` con `{ dataUrl, nombre }` (imágenes van por
  `POST /api/uploads/imagen`); se sirven por `GET /api/mensajes/adjuntos/:nombre` solo a quien
  puede ver el mensaje. `GET /api/mensajes/adjuntos-hilo?tipo=dm|canal&id=` lista los adjuntos de una conversación.
- **Programados**: `POST /api/mensajes/programados` `{ destinatario_usuario_id | canal_id, cuerpo, adjunto_url, adjunto_nombre, programado_en }`,
  `GET /api/mensajes/programados` (los propios pendientes) y `DELETE /api/mensajes/programados/:id` para cancelar.
  La entrega la procesa la cola `mensajes_programados` del worker compartido.
- **Encuestas en canales**: `POST /api/mensajes/canales/:id/encuesta` `{ pregunta, opciones[2..6] }` y
  `POST /api/mensajes/encuestas/:id/votar` `{ opcion_idx }` (repetir el voto lo retira). El mensaje de la
  encuesta trae el objeto `encuesta` con votos y porcentajes por opción.
- **Tópicos del sistema**: `GET /api/mensajes/topicos` devuelve el catálogo de eventos suscribibles
  (el mismo de los webhooks salientes) y tus suscripciones; `POST /api/mensajes/topicos` `{ topico, canal_id }`
  (`canal_id` ausente = aviso por directo del bot) y `DELETE /api/mensajes/topicos/:id`.
- **Stickers** (privados por usuario): `GET|POST /api/mensajes/stickers`, `DELETE /api/mensajes/stickers/:id`.
  Un sticker se envía como mensaje común con la imagen adjunta y `asunto: "Sticker"`.
- **Buscador**: `GET /api/mensajes/buscar?q=&canal_id=&usuario_id=&de=&tipo_mensaje=&desde=&hasta=`
  (global, acotado a lo visible) y `GET /api/mensajes/buscar-hilo?tipo=dm|canal&id=&q=&desde=&hasta=&de=&tipo_mensaje=`
  dentro de una conversación. `tipo_mensaje`: `texto|imagen|audio|documento|enlace`.
- **Preferencias y presencia**: `GET|PUT /api/mensajes/preferencias`
  (`notificar_email`, `notificar_menciones`, `preview_enlaces`, `enter_envia`, `auto_leido`,
  `notif_escritorio`, `mostrar_hora`) y `POST /api/mensajes/presencia` `{ estado, texto }`.
- **Tiempo real**: `GET /api/mensajes/eventos` (SSE, autenticado; tope de 5 conexiones por usuario)
  y `POST /api/mensajes/escribiendo` como señal efímera de tipeo.

## Importación y exportación masiva

Contrato unificado por entidad (`contactos`, `productos`, `recetas`, `categorias`,
`variantes`, `cuentas_contables`; con `fuente: "json"` también el resto del registro
JSON). Acepta `rows` ya parseadas o `archivo_base64` de un XLSX, y el campo opcional
`defaults` —objeto columna→valor que rellena celdas vacías o faltantes antes de
validar e importar—:

- `GET /api/intercambio/entidades` — entidades soportadas.
- `GET /api/intercambio/:entidad/plantilla` — plantilla de ejemplo.
- `GET /api/intercambio/:entidad/exportar` — respaldo completo de la entidad.
- `POST /api/intercambio/:entidad/previsualizar` `{ rows | archivo_base64, defaults?, mode?, fuente? }`:
  corre la importación en **seco** (transacción con rollback) y responde sin guardar nada:
  `total`, `creados`/`actualizados`/`omitidos` de la simulación, `errores[]` por fila
  (`{ fila, campo, motivo }`), `columnas` (`esperadas`, `detectadas`, `faltantes`,
  `desconocidas`, `obligatoriasFaltantes`), `defaultsAplicados` (conteo por columna) y
  `muestra` (primeras 50 filas ya con defaults, con sus errores por fila).
- `POST /api/intercambio/:entidad/importar` `{ rows | archivo_base64, defaults?, mode?, fuente?, dryRun? }`:
  importa en forma atómica (si una fila falla en modo real, no entra nada) y responde
  `{ entidad, dryRun, total, importados, creados, actualizados, omitidos, errores }`.
  Con `dryRun: true` devuelve el mismo conteo sin persistir. `mode`: `upsert` (default)
  o `skip_existing`. Límite de filas por lote según el proveedor (5000 en CSV/XLSX).

## Referencia viva

- OpenAPI 3: `GET /api/docs/openapi.json` (con sesión o API Key con permiso
  `sistema.config`).
- Resumen para integraciones: `GET /api/integraciones/docs` (endpoints,
  eventos, permisos y esquema de firma).
- UI: `/sistema/integraciones/docs` — buscador de endpoints, snippets
  copiables (curl/Python/Node/PHP) y guía de autenticación.

## Correo entrante por webhook (bandeja mínima)

Si el servidor tiene configurado `MAIL_WEBHOOK_SECRET`, un proveedor externo
(Resend, Mailgun, Postmark o cualquier relay propio) puede publicar las
respuestas recibidas en:

`POST /api/mail/entrantes/webhook` con header `X-Mail-Webhook-Secret: <secreto>`
(sin él, la ruta no existe: 404). JSON esperado (tolerante a variantes de
proveedor): `from`/`remitente` (email o «Nombre <email>»), `subject`/`asunto`,
`text`/`body` y `html`. La ingesta vincula el contacto por email del remitente
y, si el asunto contiene un número de caso (`CAS-000123`), también el caso.
Queda registrado en `mail_entrantes` para su revisión interna.

## Webhooks entrantes de canales de venta

Los tres canales aceptan avisos en tiempo real en endpoints públicos (sin sesión), siempre con firma validada y rate-limit por IP. El polling periódico sigue activo como respaldo: el webhook acelera la sincronización de un recurso puntual, no lo reemplaza.

### Mercado Pago — pagos online

`POST /api/mercadopago/notificaciones`. Mercado Pago envía el aviso de cada pago del link de cobro; el sistema valida la firma `x-signature` (HMAC-SHA256, manifiesto `id:<pago>;request-id:<…>;ts:<…>;`) contra el **secreto de firma** cargado en la configuración de la cuenta, busca el pago en la API y lo importa/concilia al instante (con cobro automático si está activado). Sin secreto cargado en ninguna cuenta, la ruta responde 401. Cargá esta URL en tu aplicación de Mercado Pago Developers y como «URL de notificación de pagos online» en Vagnora.

### Mercado Libre — pedidos y preguntas

`POST /api/mercadolibre/notificaciones`. Mercado Libre envía `{ topic, resource, user_id, application_id }`; el sistema valida la firma `x-signature` (mismo manifiesto HMAC) contra la **clave secreta** de la tienda y procesa el recurso avisado: una orden puntual (`orders`) se sincroniza completa al momento; una pregunta (`questions`) dispara el relevamiento de preguntas sin responder hacia la Bandeja del CRM. Cargá la URL en la sección Webhooks de tu aplicación en Mercado Libre Developers, tópicos `orders` y `questions`.

### WooCommerce — pedidos

`POST /api/woocommerce/notificaciones`. WooCommerce firma cada envío con HMAC-SHA256 en base64 del cuerpo crudo (header `X-WP-Webhook-Signature`) usando el secreto que definís al crear el webhook en *WooCommerce → Ajustes → Avanzado → Webhooks*. Cargá el mismo secreto en el campo «Secreto del webhook» de la tienda en Vagnora. Con los tópicos `order.created` y `order.updated`, el pedido avisado se procesa al instante con la misma lógica de conversión a venta y cobro del polling.
