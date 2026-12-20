# Integraciones — guía rápida de configuración

> Cómo configurar cada canal/integración que hoy funciona, dónde se procesa en segundo plano y dónde mirar si algo falla. Principios comunes: las credenciales se guardan **cifradas** (`cryptoVault`, prefijo `enc:v1:`) y se muestran enmascaradas; los valores legados en claro se descifran igual y se re-cifran al próximo guardado; ningún secreto sale en logs ni en respuestas de API.
>
> Lo pendiente (Instagram vía Meta, estado de conexión en UI, etc.) vive en [`ROADMAP_Y_SPECS_PENDIENTES.md`](ROADMAP_Y_SPECS_PENDIENTES.md) §8/§9/§16; lo ya entregado, en [`COMPLETADOS.md`](COMPLETADOS.md).

## Worker compartido y salud (`dispatchWorkerService`)

Un solo loop en segundo plano (§4.1) procesa todas las colas salientes/entrantes periódicas, una corrida por base de datos, con guard anti-solape. Intervalo configurable con `DISPATCH_INTERVAL_MS` (default 60000 ms).

| Cola | Qué procesa |
|---|---|
| `mail` | Reintentos de correo SMTP vencidos (tope 5 intentos → fallido definitivo). |
| `crm_outbox` | Despacho de mensajes salientes del CRM (WhatsApp, Telegram, email, nota interna). |
| `telegram_polling` | Respuestas entrantes de Telegram (`getUpdates`, short-polling). |
| `meli_preguntas` | Preguntas sin responder de Mercado Libre → Bandeja del CRM. |
| `notificaciones_salientes` | Avisos a Slack (§16) con reintentos y backoff. |

**Dónde ver el estado:** `GET /api/sistema/worker-status` (permiso `sistema.config`) devuelve el snapshot en memoria (última corrida, duración, procesados/fallidos acumulados y último error por cola). En pantalla: **Configuración → Slack y notificaciones → solapa «Cola y salud»**.

Los pollings propios de WooCommerce/Mercado Libre y el reintento de webhooks genéricos todavía corren con timers separados (ver su historial en la pantalla de cada integración; convergencia planificada en el roadmap §15).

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
- **Entrantes**: la cola `meli_preguntas` trae las preguntas `UNANSWERED` cada corrida y las registra en la Bandeja (`/crm/bandeja`, canal Mercado Libre) cuando el comprador existe: por conversación previa, por `contactos.meli_buyer_id` (se asigna al importar pedidos) o por un pedido importado ya vinculado a un contacto. Desconocidos se omiten con aviso en log.
- **Respuesta**: desde la misma Bandeja — responder llama a `POST /answers` de MeLi y registra el saliente estampando la primera respuesta (sale de «Sin responder»).
- Polling de pedidos/publicaciones: timer propio de la integración (ver su pantalla); timeouts de 30 s en todas las llamadas.

## Slack (§16)

- **Configuración → Slack y notificaciones** (`/configuracion/slack`, permiso `sistema.config`):
  - *Canales*: nombre, dirección del webhook de Slack (se guarda cifrada y nunca se muestra; al editar, dejar vacío o `********` conserva la actual), canal por defecto, activa/default. Botón **Probar** para un envío inmediato.
  - *Reglas*: evento → canal destino, umbral de monto opcional (anti-spam) y `plantilla` editable con variables `{{numero}}`, `{{cliente}}`, `{{total}}`, `{{titulo}}`, `{{valor}}`, `{{etapa}}`, `{{codigo}}`, `{{periodo}}`/`{{total_neto}}` (nómina: solo totales), `{{diferencia}}`/`{{esperado}}`/`{{contado}}` (caja), `{{decision}}` (presupuesto), `{{tipo_comprobante}}`/`{{mensaje}}` (AFIP). Vacía = texto por defecto del sistema; las variables desconocidas quedan vacías. Los mensajes ya encolados no se modifican al editar una regla.
  - *Cola y salud*: estado del worker compartido y tabla de `notificaciones_salientes` (estado, intentos, último error) filtrable por estado.
- **Eventos suscriptos**: venta confirmada, oportunidad ganada, orden y etapas completadas/terminadas, nómina liquidada, cierre de caja (con diferencia destacada), decisión de presupuesto y error de emisión AFIP. El listener solo encola (nunca llama a Slack dentro de la transacción); el worker envía con timeout de 10 s y backoff (5 min → 30 min → 2 h → 6 h → 12 h).

## WooCommerce · Mercado Pago · AFIP · Correo

- **WooCommerce / Mercado Pago**: credenciales cifradas al guardar y enmascaradas al leer (mismo patrón que arriba); timeouts de 30 s. Woo sincroniza con polling saliente propio; MP se sincroniza manualmente desde su pantalla (extracto/pagos espejo) y admite `url_notificacion` para callbacks.
- **AFIP/ARCA**: emisor/receptor validados antes de pedir el CAE; clave privada cifrada en reposo; los errores de emisión se registran en el log XML y además emiten `afip.error_emision` para poder avisar por Slack.
- **Correo (base-correo)**: SMTP con credencial cifrada, plantillas con variables, firmas, registro `Enviado`/`Fallido` con reintentos automáticos por el worker (`mail`) y pantalla en Configuración → Correo.

## Si algo no llega: orden de chequeo

1. **Configuración → Slack → «Cola y salud»** o `GET /api/sistema/worker-status`: ¿corrió el worker y qué cola falló?
2. Cola correspondiente en su pantalla: correo (Configuración → Correo), CRM (Pipeline → Mensajes enviados), Slack (solapa «Cola y salud»), webhooks genéricos (Integraciones → Avisos automáticos → entregas).
3. Historiales de sincronización de cada tienda (`*_sync_logs` visibles en Woo/MeLi/MP).
4. Logs del servidor (`logs/`, `LOG_LEVEL`): los workers registran avisos acotados (nunca secretos ni URLs de webhook).
