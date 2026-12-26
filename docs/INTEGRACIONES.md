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
| `backups` | Respaldo programado (local + Drive/S3) según la frecuencia configurada (ZIP comprimido, retención remota por destino); también purga logs vencidos. Desde Configuración → Backups y Drive se puede respaldar a mano, descargar cualquier registro del historial y restaurar (registro o archivo `.zip`/`.zip.enc`) en una base nueva verificada, sin pisar la actual. |
| `mensajes_recordatorios` | Recordatorios vencidos de Conversaciones: el bot los manda por directo (cola del módulo de mensajes). |
| `mensajes_programados` | Envío de mensajes programados de Conversaciones a la hora elegida (directo, canal o registro). |

**Dónde ver el estado:** `GET /api/sistema/worker-status` (permiso `sistema.config`) devuelve el snapshot en memoria (última corrida, duración, procesados/fallidos acumulados, último error y **atraso en segundos por cola**) más `consultas_db` (conteos por tipo, lentas de la última hora y duración máxima de la capa repositorio). En pantalla: **Configuración → Slack y notificaciones → solapa «Cola y salud»**. Si una métrica supera su umbral (atraso de cola, consultas lentas, respaldo viejo, WAL, POS sin CAE…), el estado operativo emite el evento **`sistema.alerta`** una sola vez por alerta activa (deduplicado), suscribible por Slack y webhooks; los umbrales de atraso/lentas se configuran en `empresa_config` (`alerta_cola_atraso_seg`, `alerta_consultas_lentas_hora`).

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

### WhatsApp (Meta) — guía paso a paso

Lo que hoy funciona: **recibir** (webhook firmado hacia la Bandeja) y **enviar texto libre** por Cloud API. Las plantillas aprobadas, los recibos de entrega/lectura y la media como adjunto están en el roadmap (§12): la preparación de esta guía deja todo listo para cuando se enciendan.

1. **Crear la app en Meta Developers** (developers.facebook.com): crear una app de tipo «Empresa» y agregarle el producto **WhatsApp**.
2. **Número emisor**: en el producto WhatsApp se genera un número de prueba para empezar, o se registra el número real de la empresa (carga de la línea o portabilidad). Guardar el **Phone Number ID** (no el número completo) y el **WhatsApp Business Account ID**.
3. **Token permanente (recomendado)**: crear un **usuario del sistema** en Configuración del negocio → Usuarios del sistema, asignarle acceso total a la app y al número de WhatsApp, y generar su token con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. Los tokens de usuario común vencen (~60 días); el del usuario del sistema no. Ese token va en el canal WhatsApp del CRM como «Clave de acceso cifrada» y el Phone Number ID como «Identificador del remitente».
4. **Webhook entrante**: en la app, sección WhatsApp → Configuración, cargar la URL pública `https://<tu-dominio>/api/webhooks/meta/whatsapp` (con `?db=<base>` si operás varias bases), un token de verificación a elección y el App Secret. Suscribir el campo `messages`. En el ERP, el canal WhatsApp necesita además `config_json` con `{"webhook_habilitado": true, "webhook_verify_token": "<el mismo token>"}` y el App Secret en `api_secret_enc` (hoy se carga por API: `PUT /api/crm/canales`).
5. **Nombre visible y plantillas**: verificar el nombre de pantalla de la línea (lo aprueba Meta) y crear las plantillas antes de necesitarlas: **utilidad** (aviso de envío, pago, turno) y **marketing** (promos). Cada plantilla lleva variables `{{1}}`, `{{2}}`… y su aprobación puede llevar horas. La aprobación se hace en Meta Business → Administrador de WhatsApp → Plantillas.
6. **Ventana de 24 h**: Meta solo acepta texto libre dentro de las 24 h posteriores al último mensaje del cliente. Fuera de esa ventana hay que usar una plantilla aprobada: es la pieza que suma la §12 del roadmap.
7. **Click-to-WhatsApp (ads)**: los anuncios que envían a WhatsApp traen `referral` con `ctwa_clid`; el sistema lo guarda en la conversación y completa la atribución de la oportunidad. Nombrar las campañas con la misma convención que se usa en `utm_campaign` para poder cruzarlas después con la inversión (§12).

## Meta Ads — guía de preparación (analítica de campañas)

> Hoy el CRM ya mide la conversión interna por campaña (`utm_*`/`ctwa_clid` → leads, ganados y monto). La capa de inversión (gasto, impresiones, clics) es la §12 del roadmap: requiere APIs de publicidad de Meta y TikTok, de solo lectura, sincronizadas cada hora. Esta guía deja todo el trámite externo hecho para cuando se encienda.

1. **Negocio verificado**: en Meta Business Settings, verificar la empresa (documentación impositiva/legal); sin verificar, la API de ads queda bloqueada.
2. **App con permiso `ads_read`**: en la app de Meta Developers, pedir el permiso estándar `ads_read` y pasar la **revisión de la app** (Meta pide captura de pantalla del uso y política de privacidad pública). Los tiempos los pone Meta.
3. **Usuario del sistema**: crear en el negocio un usuario del sistema con acceso a la cuenta publicitaria (`act_…`) y generar su token permanente con `ads_read`. Nunca usar el token personal de un empleado (vence y ata el acceso a una persona).
4. **Carga futura en el ERP**: el token se guarda cifrado en Integraciones → Campañas (cuando se encienda la §12); la sincronización trae gasto, impresiones y clics por campaña y día, y el reporte cruza esa inversión contra los leads y ventas del CRM (CPL y ROAS con verdad interna).
5. **Rotación**: si el token se filtra o se revoca, se genera uno nuevo en Meta y se reemplaza en el ERP; el anterior deja de servir al instante.

## TikTok Ads — guía de preparación (analítica de campañas)

1. **Business Center verificado** y cuenta publicitaria (`advertiser_id`) dada de alta, con método de pago activo.
2. **App de desarrollador**: en TikTok for Business, crear una app, pasar la revisión y pedir los scopes de reportes de marketing. TikTok trabaja en modo sandbox hasta la aprobación.
3. **Token de acceso**: la API entrega un access token corto con su refresh token; la sincronización futura lo rota automáticamente y lo guarda cifrado (nunca en la base en texto plano).
4. **Carga futura en el ERP**: igual que Meta — cuenta publicitaria, sync horaria de gasto/impresiones/clics/conversiones por campaña y cruce contra el CRM. Nombrar las campañas con la misma convención `utm_campaign` para que el cruce sea directo.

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
- **Eventos suscriptos**: venta confirmada, oportunidad ganada, orden y etapas completadas/terminadas, nómina liquidada, cierre de caja (con diferencia destacada), decisión de presupuesto, error de emisión AFIP, **caso cerrado**, **pago de Mercado Pago en revisión** y **error de respaldo** (`backup.error`) y **respaldo generado** (`backup.ok`). (Reemplazaron al inexistente `pos.cierre_diferencia`: el evento real de caja es `caja.cerrada`.) El listener solo encola (nunca llama a Slack dentro de la transacción); el worker envía con timeout de 10 s y backoff (5 min → 30 min → 2 h → 6 h → 12 h).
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

## Proveedores transaccionales (correo por API y SMS)

- **Pantalla**: Integraciones → Proveedores transaccionales. Las credenciales se guardan cifradas y nunca vuelven en claro (al editar, dejar el campo vacío o con la máscara conserva la actual).
- **Correo por API**: además del SMTP propio, hay adaptadores para **Brevo** y **SendGrid** (API key + remitente). Sin configurar, quedan en modo degradado con mensaje legible y el correo sigue saliendo por el SMTP de la empresa.
- **SMS (Twilio)**: Account SID + Auth Token + número remitente. El adaptador de envío está implementado y verificado sin credenciales (degrada con estado `no_configurado`, nunca rompe el flujo que lo invoca); el cableado por eventos (avisos de envío, vencimientos, pagos en revisión) con cola y registro por envío está en el roadmap (§11). MMS no se implementa: para Argentina el soporte de carriers es limitado y la media exige URL pública; el adjunto rico va por WhatsApp o por link al portal dentro del SMS.
- **Estado**: la misma pantalla muestra si cada proveedor está configurado, sin exponer secretos.

## IA del bot (Gemini, OpenAI y Claude)

- **Pantalla**: Integraciones → IA del bot (`/configuracion/ia`, permiso `sistema.config`). Ahí se elige el proveedor (Google Gemini, OpenAI o Claude de Anthropic), el modelo y la clave de API, que queda cifrada en la base de la empresa y nunca vuelve en claro. Hacen falta dos activaciones: la característica `ia` de Conversaciones (en Aplicaciones y Módulos, apagada por defecto) y el casillero de activación de la propia pantalla.
- **Uso**: en Conversaciones, por DM al bot o con `@vagnora.bot ia <pregunta>` en un canal. V1 responde preguntas generales con el formato compacto del bot; ante datos operativos (stock, ventas, caja, costos) deriva a los comandos del bot en vez de inventar respuestas. Cada usuario tiene un límite de 6 consultas por minuto y la llamada al proveedor tiene timeout de 30 s.
- **Datos que salen**: solo viaja la pregunta del usuario y un encabezado con nombre de empresa, fecha y hora, al proveedor configurado. Sin herramientas en esta versión: la IA no consulta ni modifica datos del ERP.

## WooCommerce · Mercado Pago · AFIP · Correo

- **WooCommerce / Mercado Pago**: credenciales cifradas con `cryptoVault` al guardar (retrocompatible con legados en claro, que se re-cifran al próximo guardado) y enmascaradas al leer; timeouts de 30 s en ambos (MP: `MP_FETCH_TIMEOUT_MS` en su `fetchImpl` por defecto, respetando un `signal` del caller). Woo sincroniza con la cola `woo_polling` del worker compartido y, al importar pedidos, extrae de `meta_data` la atribución (`_wc_order_attribution_utm_*`, click IDs `fbclid`/`gclid`/`ttclid`/`msclkid`/`ctwa_clid`) y los datos fiscales (documento vía `meta_key_dni`, CUIT vía `meta_key_cuit`, tipo de documento vía `meta_key_tipo_documento` y condición IVA vía `meta_key_condicion_iva`, todos configurables por tienda con fallback a claves comunes) hacia el contacto —teléfono normalizado a dígitos— y hacia la oportunidad abierta del CRM, sin pisar valores ya cargados. La identidad del cliente se resuelve contra el padrón único de contactos (id externo del canal → CUIT normalizado → email, compartido con Mercado Libre) y la venta importada se deduplica por clave externa declarada (`external_source` + `external_id`). Los **dígitos del documento son la fuente de verdad**: 11 dígitos es CUIT/CUIL y 7-8 dígitos es DNI (siempre Consumidor Final), aunque el tipo declarado por la tienda difiera. Con el interruptor por tienda **“Validar CUIT en padrón ARCA”** el CUIT además se contrasta contra el Padrón A5 (requiere la relación *Consulta de Constancia de Inscripción* del certificado; si el WS no responde, la importación sigue con lo declarado). Solo los estados facturables (`processing`, `completed`, `on-hold`, `pending`, configurables) crean venta/cobro; `cancelled`, `refunded`, `failed`, `trash`, `draft` y `auto-draft` se guardan como pendientes sin facturar. MP se sincroniza manualmente desde su pantalla (extracto/pagos espejo) y admite `url_notificacion` para callbacks: el receptor público (`POST /api/mercadopago/notificaciones`, firma HMAC validada con el secreto de firma de la cuenta) importa y concilia el pago avisado al instante. WooCommerce suma su receptor (`POST /api/woocommerce/notificaciones`, firma `X-WP-Webhook-Signature` validada contra el secreto del webhook cargado por tienda) para procesar pedidos avisados al momento; en los tres canales el polling sigue como respaldo.
- **AFIP/ARCA**: emisor/receptor validados antes de pedir el CAE; clave privada cifrada en reposo; los errores de emisión se registran en el log XML y además emiten `afip.error_emision` para poder avisar por Slack. El detalle del certificado digital está en la subsección siguiente.

### AFIP/ARCA: certificado digital paso a paso

La facturación electrónica por web service (WSFEv1) necesita un certificado X.509 emitido por ARCA para cada CUIT y cada entorno: **homologación y producción son trámites separados**, y el certificado de un ambiente no sirve en el otro. Lo recomendable es validar primero en homologación y repetir el mismo trámite en producción.

**Los tres archivos (no confundirlos)**

- **`.key` (clave privada)**: la genera Vagnora al crear el CSR y queda guardada cifrada en la base de la empresa (con espejo en el directorio de datos, carpeta `afip_crts/`, permisos 0600). **Nunca se muestra ni se descarga**: es el secreto que firma los pedidos a ARCA. Si se regenera el CSR, la clave anterior deja de servir y hay que repetir el trámite completo.
- **`.csr` (solicitud)**: es el pedido que se le lleva a ARCA («firmame esto»). Sale de Vagnora con el botón **Descargar CSR** y se sube al portal de ARCA. Formato PEM `BEGIN CERTIFICATE REQUEST`.
- **`.crt` (certificado)**: es lo que ARCA devuelve firmado. Se descarga del portal y se sube a Vagnora con **Guardar Certificado**. Es público: la pantalla muestra su titular, emisor, número de serie y vencimiento, y se puede volver a descargar con **Descargar Certificado**. Los `.pem` son el mismo texto con otra extensión.

**Requisitos previos**

- Empresa activa con **CUIT de 11 dígitos** y razón social cargados (el trámite se repite por cada empresa/CUIT).
- **Clave Fiscal nivel 3 o superior** del titular.
- Saber la **condición ante el IVA** (Responsable Inscripto, Monotributista o Exento): define el sistema con el que se crea el punto de venta (ver abajo).

**En Vagnora (generar la solicitud)**

1. Entrá a *Facturación Electrónica → Certificados X.509 / WSFEv1* con la empresa correcta activa en el selector superior.
2. Elegí el **Entorno ARCA**: Homologación para probar, Producción para facturar de verdad.
3. Dejá el **Common Name (CSR)** en `vagnora` y tocá **Generar Clave y CSR** (pide confirmar la contraseña actual; si ya había una clave, pregunta antes de reemplazarla).
4. Tocá **Descargar CSR** y guardá el archivo `.csr`.

**En el portal de ARCA — producción**

1. Con Clave Fiscal, abrí el **Administrador de Relaciones de Clave Fiscal**.
2. **Adherir Servicio** → `ARCA › Servicios Interactivos › Administración de Certificados Digitales` → Confirmar. (Solo la primera vez.)
3. Entrá a **Administración de Certificados Digitales** → creá un alias (ej. `vagnora`) → *Agregar certificado / Crear certificado con archivo de solicitud* → subí el `.csr` (formato PKCS#10 si lo pregunta) → Crear.
4. Descargá el `.crt` firmado desde el ícono de descarga de la fila del certificado.
5. Volvé al **Administrador de Relaciones** → **Nueva Relación**: en *Servicio* tocá Buscar y elegí `ARCA → WebServices → Facturación Electrónica`; en *Representante* tocá Buscar y elegí tu alias como **Computador Fiscal**; Confirmar. Verificalo con **Consultar**: la relación tiene que aparecer vigente. Este paso autoriza al certificado a usar el servicio; sin él, las facturas fallan aunque el certificado esté cargado.
6. Servicios opcionales, siempre con el mismo procedimiento (una Nueva Relación por servicio, mismo alias): **Consulta de Constancia de Inscripción** (completa datos del cliente desde el CUIT en el padrón) y **Constatación de Comprobantes** (el botón «Verificar en ARCA» de los comprobantes recibidos). WSAA no lleva relación: es la autenticación que usa el mismo certificado, y las Facturas de Crédito se emiten por el servicio de Facturación Electrónica.

**En el portal de ARCA — homologación**

El ambiente de pruebas usa otro portal: adherí el servicio **WSASS - Autogestión de Certificados Homologación** desde el Administrador de Relaciones (en el entorno de homologación), creá ahí un certificado nuevo con nombre simbólico pegando el CSR generado en Vagnora, y autorizá el servicio `wsfe` (en *Crear autorización a servicio*: alias, CUIT representado y servicio). Los comprobantes de homologación no tienen validez fiscal.

**Punto de venta de web service (en ARCA)**

1. En el inicio de ARCA buscá *Administración de puntos de venta y domicilios* (si no aparece, adherilo como servicio igual que el de certificados).
2. Elegí tu empresa → *A/B/M de puntos de venta / emisión* → Agregar.
3. Sistema según la condición: Responsable Inscripto → **RECE para aplicativo y web services**; Monotributista → **Factura Electrónica - Monotributo - Web Services**; Exento → sistema propio de exentos. Nombre de fantasía, domicilio y actividad, Aceptar.
4. Anotá el número de punto de venta asignado. **No reutilices** uno que ya uses en Comprobantes en Línea: la numeración se pisa y ARCA rechaza los comprobantes.

**De vuelta en Vagnora (cerrar la configuración)**

1. Subí el `.crt` descargado de ARCA y tocá **Guardar Certificado** (pide la contraseña actual). La pantalla muestra el titular, emisor, serie y vencimiento del certificado cargado; si está «Sin Certificado», el `.crt` no quedó guardado.
2. Verificá que el **Entorno ARCA** coincida con el del certificado (producción con certificado de producción, homologación con el de WSASS): cada entorno conserva su propio juego de clave/CSR/certificado en la base de la empresa, así que generar el de homologación no pisa el de producción; cambiar de entorno solo invalida los tokens de sesión guardados.
3. Cargá el número de punto de venta en la solapa **Puntos de Venta** (marcá el predeterminado) y tocá **Probar WSFEv1**.
4. Emití una primera factura y verificá que vuelva con CAE y numeración en ese punto de venta.

**Errores típicos**

- **«Computador no autorizado»**: falta la Nueva Relación de Facturación Electrónica, o el alias autorizado no es el del certificado cargado; repasá el paso 5 y esperá unos minutos (ARCA tarda en propagar).
- **Certificado cargado pero la pantalla dice «Sin Certificado»**: el estado local no depende de ARCA; si el `.crt` subido no quedó, la solapa muestra «Pendiente» y falta «clave privada» o «certificado (.crt)» en *Falta configurar*. Para ver el estado crudo sin llamada externa, `GET /api/afip/config` devuelve `tiene_key`, `tiene_csr`, `tiene_crt` y `cert_info`.
- **Subiste el archivo equivocado**: el que va a ARCA es el `.csr`; el que vuelve a Vagnora es el `.crt`. Si subís el `.csr`, la pantalla lo rechaza por formato.
- **Mezclar ambientes**: certificado de homologación contra producción (o al revés) falla la autenticación; cada entorno lleva el suyo.
- **Punto de venta inexistente o con otro sistema**: el comprobante se rechaza; tiene que ser de web service y del sistema de tu condición.
- **Certificado vencido**: vence a los 2 años; la pantalla avisa cuando faltan menos de 30 días y el vencimiento se ve en la solapa. Renovar es repetir el trámite (nuevo CSR si se regenera la clave).
- **Generar dos veces el CSR**: no rompe nada, pero el `.crt` válido es el que corresponde al **último** CSR generado; el anterior queda sin efecto.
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
