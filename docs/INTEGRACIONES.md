# Integraciones — guía rápida de configuración

> Cómo configurar cada canal/integración que hoy funciona, dónde se procesa en segundo plano y dónde mirar si algo falla. Principios comunes: las credenciales se guardan **cifradas** (`cryptoVault`, prefijo `enc:v1:`) y se muestran enmascaradas; los valores legados en claro se descifran igual y se re-cifran al próximo guardado; ningún secreto sale en logs ni en respuestas de API.
>
> Canales, correo, Slack y el worker compartido explicados en un solo lugar.

## Worker compartido y salud (`dispatchWorkerService`)

Un solo loop en segundo plano procesa todas las colas salientes/entrantes periódicas, una corrida por base de datos, con guard anti-solape. Intervalo configurable con `DISPATCH_INTERVAL_MS` (default 60000 ms).

| Cola | Qué procesa |
|---|---|
| `mail` | Reintentos de correo SMTP vencidos (tope 5 intentos → fallido definitivo). |
| `crm_outbox` | Despacho de mensajes salientes del CRM (WhatsApp, Telegram, email, nota interna). |
| `telegram_polling` | Respuestas entrantes de Telegram (`getUpdates`, short-polling). |
| `meli_preguntas` | Preguntas sin responder de Mercado Libre → Bandeja del CRM. |
| `notificaciones_salientes` | Avisos a Slack con reintentos y backoff. |
| `webhooks_reintentos` | Reintentos de entregas de webhooks genéricos salientes (`webhook_deliveries`). |
| `woo_polling` | Sincronización automática de pedidos de WooCommerce (cadencia mínima 60 s + intervalo por tienda). |
| `meli_polling` | Sincronización automática de pedidos de Mercado Libre (cadencia mínima 60 s + intervalo por cuenta). |
| `suscripciones_billing` | Generación de ciclos de suscripciones vencidos (venta Borrador/Confirmada + link MP). |
| `backups` | Respaldo programado (local + Drive/S3) según la frecuencia configurada; también purga logs vencidos. |
| `mensajes_recordatorios` | Recordatorios vencidos de Conversaciones: el bot los manda por directo (cola del módulo de mensajes). |
| `mensajes_programados` | Envío de mensajes programados de Conversaciones a la hora elegida (directo, canal o registro). |

**Dónde ver el estado:** `GET /api/sistema/worker-status` (permiso `sistema.config`) devuelve el snapshot en memoria (última corrida, duración, procesados/fallidos acumulados y último error por cola). En pantalla: **Configuración → Slack y notificaciones → solapa «Cola y salud»**.

`server.js` corre un **único timer de despacho** para todas las colas (los starters viejos de Woo/MeLi/webhooks quedaron como no-op deprecados). Woo/MeLi además respetan su cadencia interna por tienda (`polling_intervalo_min`): el guard de 60 s del worker evita sobre-consultar si el tick de despacho se configura más frecuente. El worker de exportaciones (`exportJobService`) todavía corre aparte, fuera de esta unificación.

## Telegram (CRM)

- **Salida**: en el Pipeline → solapa «Canales», canal **Telegram**: token del bot (`Clave de acceso`) + `Chat ID` (`Identificador del remitente`). El envío usa `sendMessage` vía `crm_outbox`.
- **Entrada (respuestas)**: el worker hace *short-polling* `getUpdates` (cola `telegram_polling`); el avance se persiste en `config_json.telegram_last_update_id` del canal. Para que una respuesta se vincule a una persona: conversación previa con ese chat, o contacto con el metakey **`telegram_chat_id`** cargado (crear la definición de campo personalizado en el contacto si no existe). Sin match no se crea ningún contacto: solo queda el aviso en el log del worker.

## WhatsApp / Meta (webhook público opt-in)

- **Salida** (nada nuevo): Cloud API de Meta con token (`Clave de acceso`), `sender_id` = Phone Number ID de la app. Si no está configurado, el mensaje queda `Uncertain` con el enlace `wa.me` para envío manual — nunca como «aceptado».
- **Entrada**: webhook público opt-in en `GET/POST /api/webhooks/meta/whatsapp`.
  1. En la app de Meta: callback URL pública HTTPS hacia ese endpoint (con `?db=<base>` si hay varias bases) y token de verificación a elección.
  2. En Vagnora (canal WhatsApp, `PUT /api/crm/canales`): `api_secret_enc` = **App Secret** de Meta y `config_json` con `{"webhook_habilitado": true, "webhook_verify_token": "<el mismo token>"}`. La pantalla de canales todavía no edita `config_json`: se carga por API.
  3. Meta verifica con `hub.mode=subscribe` + `hub.verify_token` + `hub.challenge`; cada POST se valida con `X-Hub-Signature-256` (HMAC-SHA256 sobre el raw body, comparación en tiempo constante). Sin firma válida → 401/403 y cero mensajes escritos; webhook deshabilitado → 403.
- Los entrantes se deduplican por `wamid` y se espejan en la timeline del contacto; si traen `referral` (Click-to-WhatsApp), la atribución (`ctwa_clid`, `utm_source=meta_ctwa`, `campana`) completa la oportunidad abierta sin pisar valores ya cargados. Sin contacto coincidente (conversación previa o teléfono) no se inventa ninguno: responde 200 para que Meta no reintente.

## Mercado Libre — preguntas y respuestas

- **Conexión**: Configuración → Mercado Libre (OAuth de la cuenta: App ID/Client Secret/redirect; el `seller_id` se completa solo). Credenciales cifradas en reposo.
- **Entrantes**: la cola `meli_preguntas` trae las preguntas `UNANSWERED` cada corrida y las registra en la Bandeja (`/crm/bandeja`, canal Mercado Libre) cuando el comprador existe: por conversación previa, por `contactos.meli_buyer_id` (se asigna al importar pedidos) o por un pedido importado ya vinculado a un contacto. Desconocidos se omiten con aviso en log. Con URL pública, el webhook entrante (`POST /api/mercadolibre/notificaciones`, firma `x-signature` validada con la clave secreta) anticipa pedidos y preguntas puntuales; el polling queda como respaldo.
- **Respuesta**: desde la misma Bandeja — responder llama a `POST /answers` de MeLi y registra el saliente estampando la primera respuesta (sale de «Sin responder»).
- Polling de pedidos/publicaciones: cola `meli_polling` del worker compartido (cadencia mínima 60 s + intervalo por cuenta); timeouts de 30 s en todas las llamadas, incluido OAuth.

## Slack

- **Configuración → Slack y notificaciones** (`/configuracion/slack`, permiso `sistema.config`):
  - *Canales*: nombre, dirección del webhook de Slack (se guarda cifrada y nunca se muestra; al editar, dejar vacío o `********` conserva la actual), canal por defecto, activa/default. Botón **Probar** para un envío inmediato.
  - *Reglas*: evento → canal destino, umbral de monto opcional (anti-spam) y `plantilla` editable con variables `{{numero}}`, `{{cliente}}`, `{{total}}`, `{{titulo}}`, `{{valor}}`, `{{etapa}}`, `{{codigo}}`, `{{periodo}}`/`{{total_neto}}` (nómina: solo totales), `{{diferencia}}`/`{{esperado}}`/`{{contado}}` (caja), `{{decision}}` (presupuesto), `{{tipo_comprobante}}`/`{{mensaje}}` (AFIP). Vacía = texto por defecto del sistema; las variables desconocidas quedan vacías. Los mensajes ya encolados no se modifican al editar una regla.
  - *Cola y salud*: estado del worker compartido y tabla de `notificaciones_salientes` (estado, intentos, último error) filtrable por estado.
- **Eventos suscriptos**: venta confirmada, oportunidad ganada, orden y etapas completadas/terminadas, nómina liquidada, cierre de caja (con diferencia destacada), decisión de presupuesto, error de emisión AFIP, **caso cerrado**, **pago de Mercado Pago en revisión** y **error de respaldo** (`backup.error`). (Reemplazaron al inexistente `pos.cierre_diferencia`: el evento real de caja es `caja.cerrada`.) El listener solo encola (nunca llama a Slack dentro de la transacción); el worker envía con timeout de 10 s y backoff (5 min → 30 min → 2 h → 6 h → 12 h).
- **Comandos entrantes (Fase 2)**: el comando slash `/vagnora` se recibe en `POST /api/slack/comandos` con **verificación HMAC** (`x-slack-signature` + `x-slack-request-timestamp`, HMAC-SHA256 sobre `v0:timestamp:body` con anti-replay de 5 minutos) contra el `signing_secret` del canal —cifrado con `cryptoVault` y nunca devuelto en claro; se carga en el alta/edición del canal—. Comandos de solo lectura con respuesta Block Kit efímera: `stock <término>`, `caja` (resumen POS del día y pendientes de CAE) y `pendientes` (casos abiertos, pedidos sin entregar y salud de backups).

## Conversaciones — tópicos del sistema

- **Qué es**: cada usuario puede suscribirse a eventos del sistema (el mismo catálogo de los webhooks salientes: venta confirmada, cierre de caja, error de respaldo o de emisión fiscal, pago en revisión, caso cerrado, etc.) y recibir el aviso **del bot** por mensaje directo o en un canal que elija.
- **Dónde se configura**: Conversaciones → **Preferencias → Tópicos del sistema**. Las suscripciones viven en `mensajes_topicos` (usuario, tópico, canal opcional = directo) y solo se puede apuntar a canales donde se es miembro; si dos usuarios apuntan al mismo canal, el aviso se publica una sola vez.
- **Entrega**: un listener por evento en el bus de dominio (`topicos:<evento>`, prioridad 60) formatea un resumen —módulo, evento y hasta 6 campos del payload— y lo manda con `enviarSistema` (nunca rompe la operación que emitió el evento). Sin suscriptores, el tópico no genera nada.
- **Relación con Slack y webhooks**: Slack y los webhooks genéricos **no se movieron** a Conversaciones. Sus credenciales son de workspace/empresa y su configuración exige `sistema.config` (Integraciones → Avisos automáticos y Configuración → Slack); Conversaciones es la superficie de chat de cada usuario. Los tópicos son la vía «hacia adentro» (directo/canal del equipo) y Slack/webhooks la «hacia afuera» (canales externos y sistemas). Desde Preferencias, quienes administran tienen el enlace directo a ambas configuraciones y a Correo y plantillas.
- **Plantillas**: las de **correo** viven en Correo (variables `{{...}}`, bindings evento→plantilla). Las del **chat** son las respuestas rápidas de Conversaciones, por usuario y guardadas en el navegador; también aparecen como comandos al tipear `/`.
- **Adjuntos**: los de Conversaciones se guardan **cifrados en reposo** (`VENC1:` + AES-256-GCM con la misma clave de `cryptoVault`; los archivos legados en claro se leen igual). El tamaño máximo de adjunto de todo el sistema se configura en Parámetros técnicos (`adjunto_max_mb`, 1-100 MB, default 10) y lo aplican Conversaciones, registros, Mis archivos, correo y las imágenes de los editores.
- **Variables de entorno**: `.env.example` se regenera desde `src/config/env.js` con `node scripts/genEnvExample.mjs` —esa plantilla es además la que el arranque anexa comentada al `.env` real—. Ninguna variable es obligatoria para arrancar (hay defaults y `SECRET_TOKEN` se autogenera persistente); `DB_MASTER_KEY` solo habilita la gestión de bases y `COOKIE_SECURE=true` corresponde cuando el acceso es público por HTTPS.

## Conversaciones — llamadas y TURN

- Las llamadas 1 a 1 y las reuniones de canal son WebRTC **nativas**: malla punto a punto señalizada por el SSE propio, sin servicios externos de videollamada. Cada participante abierto en la sala negocia un par con cada otro; funciona bien en grupos chicos (4-6) y se degrada en grupos grandes, donde haría falta un SFU (LiveKit/mediasoup) como servicio aparte.
- **STUN/TURN**: el cliente pide `GET /api/mensajes/llamadas/ice` (autenticado) y usa el STUN público por defecto. Para redes con NAT simétrico, levantá un servidor TURN (coturn) y cargá en el entorno `TURN_URLS` (lista separada por comas, ej. `turn:turn.tuempresa.com:3478?transport=udp,turn:turn.tuempresa.com:3478?transport=tcp`), `TURN_USERNAME` y `TURN_CREDENTIAL`. Sin esas variables, el sistema sigue con el STUN público y las llamadas en redes simples funcionan igual.

## WooCommerce · Mercado Pago · AFIP · Correo

- **WooCommerce / Mercado Pago**: credenciales cifradas con `cryptoVault` al guardar (retrocompatible con legados en claro, que se re-cifran al próximo guardado) y enmascaradas al leer; timeouts de 30 s en ambos (MP: `MP_FETCH_TIMEOUT_MS` en su `fetchImpl` por defecto, respetando un `signal` del caller). Woo sincroniza con la cola `woo_polling` del worker compartido y, al importar pedidos, extrae de `meta_data` la atribución (`_wc_order_attribution_utm_*`, click IDs `fbclid`/`gclid`/`ttclid`/`msclkid`/`ctwa_clid`) y los datos fiscales (CUIT y condición IVA vía `meta_key_cuit`/`meta_key_condicion_iva` configurables, con fallback a claves comunes) hacia el contacto —teléfono normalizado a dígitos— y hacia la oportunidad abierta del CRM, sin pisar valores ya cargados. MP se sincroniza manualmente desde su pantalla (extracto/pagos espejo) y admite `url_notificacion` para callbacks: el receptor público (`POST /api/mercadopago/notificaciones`, firma HMAC validada con el secreto de firma de la cuenta) importa y concilia el pago avisado al instante. WooCommerce suma su receptor (`POST /api/woocommerce/notificaciones`, firma `X-WP-Webhook-Signature` validada contra el secreto del webhook cargado por tienda) para procesar pedidos avisados al momento; en los tres canales el polling sigue como respaldo.
- **AFIP/ARCA**: emisor/receptor validados antes de pedir el CAE; clave privada cifrada en reposo; los errores de emisión se registran en el log XML y además emiten `afip.error_emision` para poder avisar por Slack.
- **Correo (base-correo)**: SMTP con credencial cifrada, plantillas con variables, firmas, registro `Enviado`/`Fallido` con reintentos automáticos por el worker (`mail`) y pantalla en Configuración → Correo.

## Importación y exportación masiva

- **Pantalla**: Integraciones → Importación y Exportación (`/sistema/importacion`), solapas CSV·XLSX y JSON. Las plantillas de ejemplo se descargan desde ahí o por API.
- **Previsualización (dry-run real)**: `POST /api/intercambio/:entidad/previsualizar` resuelve las filas (CSV del navegador o XLSX parseado en el servidor), aplica los valores por defecto, analiza columnas contra la plantilla y corre la importación en seco con rollback. Responde totales simulados, errores por fila, columnas faltantes/desconocidas/obligatorias y una muestra de 50 filas. La pantalla lo muestra todo en la misma solapa, sin modal.
- **Valores por defecto**: `defaults {columna: valor}` rellena celdas vacías o faltantes antes de validar; vale tanto para la previsualización como para la importación definitiva (`POST /api/intercambio/:entidad/importar`, con `dryRun` y `mode` opcionales). En la pantalla se cargan y quitan desde el panel de previsualización.
- **Atomicidad**: en modo real, un error en cualquier fila revierte el lote completo. Las rutas legadas `/api/importar/*` siguen operando los tres catálogos CSV/XLSX.

## Si algo no llega: orden de chequeo

1. **Configuración → Slack → «Cola y salud»** o `GET /api/sistema/worker-status`: ¿corrió el worker y qué cola falló?
2. Cola correspondiente en su pantalla: correo (Configuración → Correo), CRM (Pipeline → Mensajes enviados), Slack (solapa «Cola y salud»), webhooks genéricos (Integraciones → Avisos automáticos → entregas).
3. Historiales de sincronización de cada tienda (`*_sync_logs` visibles en Woo/MeLi/MP).
4. Logs del servidor (`logs/`, `LOG_LEVEL`): los workers registran avisos acotados (nunca secretos ni URLs de webhook).
