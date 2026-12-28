# Integraciones — guía rápida de configuración

> Cómo configurar cada canal/integración que hoy funciona, dónde se procesa en segundo plano y dónde mirar si algo falla. Principios comunes: las credenciales se guardan **cifradas** (`cryptoVault`, prefijo `enc:v1:`) y se muestran enmascaradas; los valores legados en claro se descifran igual y se re-cifran al próximo guardado; ningún secreto sale en logs ni en respuestas de API.
>
> Canales, correo, Slack y el worker compartido explicados en un solo lugar.

## Configuración de cada integración: qué hace cada opción

Las tablas siguen el orden de las solapas **Configuración** de cada pantalla, con las etiquetas tal cual se ven ahí. Las credenciales se guardan cifradas, nunca en archivos `.env` ni en claro al volver a entrar (dejar el campo vacío conserva la actual). El paso a paso de puesta en marcha de WooCommerce, Mercado Libre y ARCA está en [Primera implementación](PRIMERA_IMPLEMENTACION.md); el detalle de cada canal, en las secciones de esta guía.

### WooCommerce → solapa Configuración

**Conexión**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Nombre de la tienda | Etiqueta interna del perfil en Vagnora | `Tienda principal` | Con varias tiendas, conviene un nombre que las distinga |
| Tienda principal | Marca el perfil que se usa por defecto cuando no se elige otro | Activada en la tienda habitual | Solo una debería ser la principal |
| URL Tienda | Dirección pública de la tienda WooCommerce | `https://mitienda.com` | Sin `http://` duplicado ni barra final de más: es la base de todas las llamadas |
| Clave de acceso / Clave secreta | Credenciales de la API REST de WooCommerce (lectura/escritura), generadas en WooCommerce → Ajustes → Avanzado → API REST | `ck_…` / `cs_…` | Se guardan cifradas; si girás las claves en WooCommerce, hay que recargarlas acá |
| Secreto del webhook | Valida los avisos de pedidos en tiempo real que WooCommerce manda a `/api/woocommerce/notificaciones` | El secreto cargado al crear el webhook en WooCommerce | Sin este secreto, el aviso se rechaza y queda solo la consulta periódica como respaldo |

**Importación automática**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Frecuencia de consulta en minutos | Cada cuántos minutos el worker busca pedidos nuevos en la tienda | `3` | Es el respaldo del webhook: con aviso en tiempo real configurado, una frecuencia mayor alcanza |
| Traer pedidos desde | Fecha de corte histórico: lo anterior a esa fecha se guarda como histórico, sin venta, cobro ni movimiento de stock | `2026-01-01` para empezar hoy | Cargarla antes de la primera sincronización; ver el Caso 1 |
| Importar y facturar pedidos en estado | Casillas de estados de WooCommerce que sí crean venta y cobro; el resto entra como pendiente sin facturar | Procesando, Completado | Un pedido en espera o pendiente de pago no factura hasta pasar a un estado tildado |
| Métodos de pago que factura esta tienda | IDs de gateway separados por coma que este perfil sí factura; vacío es todos | `bacs, mercadopago` | Clave con dos empresas en la misma tienda: cada perfil deja solo los métodos que factura él (ver Caso 2) |
| Tienda global (misma tienda física, varias empresas) | Comparte una sola conexión y un solo webhook entre perfiles de empresas distintas; cada pedido se despacha a la empresa dueña de su método de pago | Elegir la global creada con «Agrupar tiendas actuales en una global» | Las credenciales del perfil global se ignoran; el botón de agrupar migra una sola vez y solo lo puede usar el perfil sistema |

**Precios y stock**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Depósito para calcular stock | Desde qué depósito sale el disponible que se publica y se reserva en la tienda; vacío suma todas las ubicaciones internas/dedicadas | `Depósito central` | Si vendés el mismo producto desde dos depósitos, elegir el que manda |
| Lista Precio Normal | Lista de precios de Vagnora cuyos precios se publican como precio normal en la tienda; vacío usa el precio base del producto | `Lista tienda online` | La publicación va en el sentido Vagnora → tienda |
| Lista Precio Oferta | Lista cuyos precios se publican como precio de oferta (tachado) en la tienda; vacío no publica oferta | `Lista outlet` | Sin lista de oferta elegida, la tienda no muestra precio rebajado |
| Diario Venta por Defecto | Diario contable al que van las ventas importadas; vacío es automático | El diario de ventas habitual | Afecta el asiento de la venta, no el precio ni el stock |
| Término de Pago | Plazo de pago por defecto de las ventas de esta tienda; vacío usa el del cliente o el de la empresa | `Al contado` | Se aplica a la venta creada desde el pedido |

**Automatizaciones**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Integración activa | Enciende el perfil: sin tildar, no hay sincronización de esta tienda | Activada después de cargar el stock inicial | Es el interruptor general: apagarlo frena pedidos, stock y precios de este perfil |
| Buscar pedidos automáticamente | El worker consulta la tienda con la frecuencia indicada y trae pedidos nuevos | Activado con frecuencia de 3 minutos | Apagado, solo entran los pedidos avisados por webhook (si está cargado) o al sincronizar a mano |
| Actualizar stock al confirmar ventas | Al confirmar una venta local, publica el nuevo disponible en la tienda | Activado | Apagado, la tienda puede vender contra un stock que ya no tenés |
| Confirmar ventas automáticamente | Los pedidos pagos en estado facturable se convierten solos en venta confirmada, sin pasar por la revisión del detalle | Activado cuando el circuito ya está probado | Sin tildar, cada pedido espera el botón «Crear venta…» con su revisión de entrega, cobro y depósito |
| Registrar cobros automáticamente | Al crear la venta del pedido, registra también el cobro en la cuenta mapeada del método de pago | Activado si el método de pago tiene cuenta destino | Sin cuenta mapeada en Envíos y Pagos, la venta nace con saldo pendiente |
| Validar CUIT en padrón ARCA | Contrasta la condición frente al IVA del cliente contra el padrón oficial al importar | Activado si la empresa tiene la relación de Constancia de Inscripción en ARCA | Si el servicio no responde, el pedido igual entra con lo declarado por la tienda; los dígitos mandan (11 es CUIT/CUIL, 7-8 es DNI) |
| Este perfil publica el stock en la tienda | Habilita publicar el disponible de este perfil en la tienda física (viene activado por defecto) | Activado en un solo perfil | Con tienda global de dos empresas, solo un perfil debe publicarlo: si los dos publican, se pisan |
| Este perfil publica los precios en la tienda | Habilita publicar los precios (normal y oferta) de este perfil en la tienda física (viene activado por defecto) | Activado en un solo perfil | Igual que el stock: en tienda global, un solo perfil publica |
| Reservar stock al ingresar pedidos aún no facturables | Un pedido que todavía no puede facturar (pago pendiente) reserva el stock apenas entra, sin crear la venta | Activado | Se ve con la insignia «Reservado» y se libera al facturar, al cancelar o a mano desde el detalle |
| Modo de prueba | Marca las importaciones de prueba: no mueven stock ni facturan como reales | Activado durante la puesta en marcha | Apagarlo recién con el stock inicial cargado y revisado (ver Caso 1) |

**Avanzado**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Campo de DNI/CUIT en la tienda | Nombre interno del campo de WooCommerce de donde sale el documento del cliente | `billing_dni` (por defecto) | Solo tocar si tu tienda usa otro nombre de campo |
| Campo de tipo de documento en la tienda | Campo que indica si el documento es CUIT, DNI u otro | `billing_tipo_documento` | Vacío se deduce por cantidad de dígitos: DNI siempre queda como Consumidor Final |

### Mercado Libre → solapa Configuración

**Conexión**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Nombre de la cuenta | Etiqueta interna de la cuenta vendedora | `Cuenta principal` | Con varias cuentas, un nombre por cuenta |
| ID de aplicación / Clave secreta | Credenciales de la aplicación creada en Mercado Libre, con las que se conecta la cuenta por OAuth | `123456789012345` / la clave de la app | Se guardan cifradas; girarlas en Mercado Libre obliga a recargarlas |
| URL de retorno | Dirección a la que Mercado Libre vuelve tras autorizar la conexión | `https://tu-dominio.com/api/meli/oauth/callback` | Debe coincidir con la registrada en la aplicación de Mercado Libre |
| ID de vendedor | Tu identificador de vendedor; se completa solo al conectar la cuenta | Se completa al conectar | Si quedó vacío tras conectar, falta terminar la vinculación |
| Cuenta principal | Marca la cuenta que se usa por defecto | Activada en la cuenta habitual | Igual que en WooCommerce: una sola principal |
| Vincular con código manual | Vincula pegando el parámetro `code=…` de la vuelta de Mercado Libre, para cuando el retorno automático no llega | `code=TG-…` | Es el plan B de la conexión OAuth, no un alta de cuenta nueva |

**Importación automática**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Frecuencia de consulta en minutos | Cada cuántos minutos el worker busca órdenes y preguntas nuevas | `5` | Con webhook público cargado, el aviso llega en el acto y la consulta queda de respaldo |
| Traer pedidos desde | Fecha de corte histórico: lo anterior se guarda como histórico, sin venta, cobro ni stock | La fecha de puesta en marcha | Cargarla antes de la primera sincronización |

**Precios y stock**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Depósito Stock | Depósito del que sale el disponible publicado y reservado; vacío suma todos los internos/dedicados | `Depósito central` | El disponible publicado es siempre físico menos reservado del depósito elegido |
| Lista de Precios | Lista de Vagnora cuyos precios se publican en Mercado Libre; vacío usa el precio base | `Lista Mercado Libre` | Sin lista elegida, manda el precio base del producto |
| Diario de Venta | Diario contable de las ventas de esta cuenta; vacío es el interno por defecto | El diario habitual | Solo afecta el asiento, no el precio |
| Cuenta de Cobro (MercadoPago / Banco) | Cuenta de tesorería donde entra el cobro automático de las órdenes pagas; vacío es automático | `Mercado Pago` | Es la cuenta que recibe la plata cuando registrar cobro automático está activo |
| Método de Pago | Método con el que se registra el cobro; vacío usa el por defecto | `Mercado Pago` | Sin método ni cuenta, la venta puede nacer con saldo pendiente |

**Automatizaciones**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Integración Activa | Enciende la cuenta: sin tildar no hay sincronización | Activada tras la puesta en marcha | Interruptor general de la cuenta |
| Sincronización Automática | El worker busca órdenes y preguntas con la frecuencia indicada | Activada | Apagada, solo entra lo avisado por webhook o lo sincronizado a mano |
| Confirmar Ventas Pagas | Las órdenes pagas se convierten solas en venta confirmada | Activado cuando el circuito está probado | Sin tildar, cada orden espera la conversión revisada |
| Registrar Cobro Automático | Registra el cobro de la orden paga en la Cuenta de Cobro elegida | Activado solo si Mercado Pago no lo está haciendo | Si Mercado Pago también crea cobros automáticos, pueden duplicarse: la pantalla lo advierte (ver Caso 4) |
| Subir factura fiscal a Mercado Libre al emitir el CAE | Al emitir el comprobante fiscal de la venta, sube el PDF de la factura a la compra en Mercado Libre | Activado | El comprador ve la factura en su compra; requiere la factura ya emitida con CAE |
| Reservar stock al ingresar órdenes aún no pagadas | La orden reserva stock al entrar; la venta nace recién cuando se acredita el pago | Activado | Sin pago acreditado no hay venta ni baja de stock, pero el producto ya no se ofrece a otros |
| Actualizar stock al vender | Publica el nuevo disponible en la publicación al vender (también al vender por fuera de Mercado Libre) | Activado | Apagado, Mercado Libre puede seguir vendiendo lo que ya no tenés |
| Modo de prueba | Las órdenes de prueba no crean venta, cobro ni movimientos reales | Activado durante la puesta en marcha | Apagarlo con el stock inicial ya cargado y revisado |

### Mercado Pago → solapa Configuración

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Nombre de la cuenta | Etiqueta interna de la cuenta de Mercado Pago | `Cuenta Principal` | Con varias cuentas, un nombre por cuenta |
| Token de acceso | Credencial de la aplicación de Mercado Pago con la que se descarga el extracto y se crean links de cobro | `APP_USR-…` | Se guarda cifrado y nunca vuelve en claro; vacío conserva el actual |
| Cuenta de tesorería vinculada | Billetera de Vagnora donde se imputan los cobros de Mercado Pago; admite crear una nueva desde la misma pantalla | La billetera «Mercado Pago» de Tesorería | Sin vincular, el extracto se descarga pero los cobros no tienen destino |
| Método de pago para cobros | Método con el que se crean los cobros desde pagos importados; vacío es automático (usa el método MercadoPago) | Automático | Solo importa si crear cobro automático está activado |
| Fecha de corte histórico | Los movimientos anteriores a esta fecha se marcan como históricos | La fecha de puesta en marcha | Evita importar de golpe todo el historial como si fuera del período |
| URL de notificación de pagos online | Dirección pública que recibe el aviso cuando un cliente paga un link de cobro, para conciliar en el acto | `https://tu-dominio.com/api/mercadopago/notificaciones` | Dejarla vacía si no usás cobro online; sin URL pública el aviso no llega y manda la descarga manual del extracto |
| Secreto de firma del webhook | Valida que los avisos vengan realmente de Mercado Pago | El secreto de firma de la aplicación | Cargarlo siempre que se use la URL de notificación; sin firma válida el aviso se rechaza |
| Integración activa | Enciende la cuenta: sin tildar no se descarga extracto ni se procesan pagos | Activada tras vincular la billetera | Es el interruptor general de la cuenta |
| Crear cobro automático al importar pagos con coincidencia exacta | Al importar un pago que coincide exacto con una venta u orden abierta, crea el cobro solo | Activado si Mercado Libre no está registrando el cobro | Si Mercado Libre también tiene cobro automático, pueden duplicarse (ver Caso 4) |

### Slack y notificaciones → Configuración → Slack

**Canales**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Nombre | Etiqueta interna del canal de Slack receptor | `Ventas` | Un canal por destino: ventas, caja, administración… |
| Dirección del canal de Slack | URL del webhook entrante de Slack hacia donde van los avisos | `https://hooks.slack.com/services/…` | Se guarda cifrada y nunca se muestra; al editar, dejar vacío o la máscara conserva la actual |
| Signing secret de Slack (comandos `/vagnora`) | Secreto que valida los comandos entrantes `/vagnora stock`, `caja` y `pendientes` | El de la app de Slack | Sin secreto, los comandos se rechazan; los avisos salientes no lo necesitan |
| Canal por defecto | Canal de Slack de destino cuando una regla no indica otro | `#ventas` | El botón **Probar** de la pantalla manda un envío inmediato para verificar la dirección |
| Activa / Predeterminada | Enciende el canal y lo marca como el que usan las reglas sin canal elegido | Activa y predeterminada en el canal general | Una canal apagado deja sus avisos en cola sin enviar y sin romper la operación que los generó |

**Reglas**

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Evento | Hecho del negocio que dispara el aviso (venta confirmada, cierre de caja, error de emisión AFIP, respaldo generado, alerta operativa…) | `Venta confirmada` | El catálogo completo está en la sección [Slack](#slack) de esta guía |
| Canal destino | Canal de Slack que recibe el aviso de esta regla | `Ventas` | Obligatorio: es el webhook que va a recibir el mensaje |
| Canal destino (opcional) | Nombre de canal concreto dentro de ese workspace, distinto del por defecto del webhook | `#caja` en la regla de cierre de caja | Vacío usa el canal por defecto del canal elegido |
| Umbral de monto mínimo (opcional) | Solo avisa si el monto del evento supera este valor (anti-spam) | Avisar solo ventas desde `50000` | Sin umbral, avisa cada venta, por chica que sea |
| Plantilla de mensaje (opcional) | Texto del aviso, con variables según el evento: `{{numero}}`, `{{cliente}}`, `{{total}}`, `{{diferencia}}`, `{{mensaje}}`… | `Nueva venta {{numero}} para {{cliente}} por {{total}}` | Vacía usa el texto por defecto del sistema; las variables desconocidas quedan vacías y los mensajes ya encolados no se modifican al editar |
| Activa | Enciende la regla sin borrar su configuración | Activada después de probar el canal | Apagada, el evento no genera aviso por esta regla |

La salud de la cola y el estado del worker se miran en la solapa **Cola y salud** de la misma pantalla (ver [Worker compartido](#worker-compartido-y-salud-dispatchworkerservice)).

### Proveedores transaccionales → Integraciones → Proveedores transaccionales

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Proveedor de email activo | Por dónde sale el correo saliente: SMTP propio de la empresa, Brevo o SendGrid | `SMTP propio (actual)` para empezar | Brevo/SendGrid sin configurar degradan con mensaje legible y el correo sigue saliendo por el SMTP propio |
| API key (Brevo/SendGrid) | Clave del proveedor de correo elegido, cuando no es el SMTP propio | La clave del panel de Brevo o SendGrid | Se guarda cifrada; dejar vacío conserva la actual |
| Remitente (From) | Dirección remitente visible de los correos enviados por API | `ventas@miempresa.com.ar` | Debe estar autorizada en el proveedor elegido |
| Proveedor SMS/WhatsApp | Activa el envío de SMS por Twilio, o ninguno | `Twilio` solo si se contrató | Sin proveedor, los SMS quedan sin configurar y ningún flujo se rompe |
| Twilio Account SID / Auth Token | Credenciales de la cuenta de Twilio para enviar SMS | Las del panel de Twilio | Se guardan cifradas; vacío conserva lo actual |
| Número remitente (From) | Número de Twilio desde el que salen los SMS | El número comprado en Twilio | Sin número remitente válido, el proveedor rechaza el envío |
| Avisar por SMS al confirmar una venta / al entregar o despachar / pago MP en revisión / cheques y facturas próximos a vencer | Qué avisos salen también por SMS (además del correo y los avisos internos) | Solo «próximos a vencer» tildado, para no spamear | Cada aviso sale por la cola de SMS con registro por envío (ver la sección [Proveedores transaccionales](#proveedores-transaccionales-correo-por-api-y-sms)) |
| Cobranza: SMS a clientes con deuda vencida (escalonado) · Cobranza: email a clientes con deuda vencida | Interruptores de la cobranza automática por mora: recordatorios escalonados por SMS y/o correo | Ambos tildados para cobrar por los dos canales | Una promesa de pago vigente pausa los recordatorios; cada gestión queda registrada |

El botón **Verificar estado** de la misma pantalla muestra si cada proveedor quedó realmente configurado, sin exponer secretos.

### IA del bot → Integraciones → IA del bot

| Opción | Qué hace | Ejemplo | Tener en cuenta |
|---|---|---|---|
| Proveedor | Qué servicio de IA responde las consultas en Conversaciones | `Google Gemini`, `OpenAI` o `Claude (Anthropic)` | La clave cargada se usa con el proveedor elegido en esta pantalla |
| Modelo | Nombre del modelo a usar | `gemini-2.5-flash`, `gpt-4o-mini`, `claude-haiku-4-5-20251001` | Vacío vuelve al modelo por defecto del proveedor |
| Clave de API | La clave del proveedor elegido (Google AI Studio, OpenAI o Anthropic) | La generada en el panel del proveedor | Queda cifrada en la base de la empresa; dejar vacío conserva la actual |
| IA activada en esta empresa | Enciende la IA del bot para esta empresa | Tildado, con clave cargada | No alcanza sola: hace falta además la característica `ia` activada en **Aplicaciones y Módulos**; el campo Estado de la misma pantalla muestra cuál de las dos falta |

### Casos de configuración

**Caso 1 — Puesta en marcha de WooCommerce sin pisar la tienda.** *Configurar:* «Modo de prueba» tildado y «Integración activa» destildada mientras se importan productos y se carga el stock inicial; «Traer pedidos desde» con la fecha de hoy. *Resultado:* el histórico anterior al corte queda como espejo de consulta, sin venta, cobro ni stock, y cada carga de stock inicial no se publica en la tienda. *Recién después:* se apaga el modo de prueba, se activa la integración y se enciende «Este perfil publica el stock/precios». El orden completo está en [Primera implementación](PRIMERA_IMPLEMENTACION.md).

**Caso 2 — Una tienda WooCommerce, dos empresas.** *Configurar:* botón «Agrupar tiendas actuales en una global»; en cada perfil, «Métodos de pago que factura esta tienda» con solo los métodos propios (`bacs` en una empresa, `mercadopago` en la otra) y «Este perfil publica el stock/precios» tildado en un solo perfil. *Resultado:* una sola conexión y un solo webhook; cada pedido se despacha a la empresa dueña de su método de pago y factura con su CUIT, y stock y precios los publica un solo perfil.

**Caso 3 — Pedido online con pago pendiente que no debe perder ni vender stock.** *Configurar:* en «Importar y facturar pedidos en estado» solo los estados pagos (Procesando, Completado) y «Reservar stock al ingresar pedidos aún no facturables» tildado. *Resultado:* el pedido pendiente de pago entra con la insignia «Reservado» y el stock apartado, sin crear venta; al acreditarse el pago recién nace la venta, y si se cancela, la reserva se libera sola.

**Caso 4 — Cobro automático en un solo canal (Mercado Libre + Mercado Pago).** *Configurar:* dejar «Registrar Cobro Automático» en Mercado Libre **o** «Crear cobro automático al importar pagos con coincidencia exacta» en Mercado Pago, no los dos; las dos pantallas muestran la advertencia de doble cobro cuando ambas están activas. *Resultado:* la orden paga una sola vez, en la Cuenta de Cobro (MercadoPago/Banco) elegida en Mercado Libre o en la billetera vinculada en Mercado Pago, según el canal que quedó a cargo.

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

Lo que hoy funciona: **recibir** (webhook firmado hacia la Bandeja) y **enviar texto libre** por Cloud API. Las plantillas aprobadas, los recibos de entrega/lectura y la media como adjunto están en el roadmap: la preparación de esta guía deja todo listo para cuando se enciendan.

1. **Crear la app en Meta Developers** (developers.facebook.com): crear una app de tipo «Empresa» y agregarle el producto **WhatsApp**.
2. **Número emisor**: en el producto WhatsApp se genera un número de prueba para empezar, o se registra el número real de la empresa (carga de la línea o portabilidad). Guardar el **Phone Number ID** (no el número completo) y el **WhatsApp Business Account ID**.
3. **Token permanente (recomendado)**: crear un **usuario del sistema** en Configuración del negocio → Usuarios del sistema, asignarle acceso total a la app y al número de WhatsApp, y generar su token con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. Los tokens de usuario común vencen (~60 días); el del usuario del sistema no. Ese token va en el canal WhatsApp del CRM como «Clave de acceso cifrada» y el Phone Number ID como «Identificador del remitente».
4. **Webhook entrante**: en la app, sección WhatsApp → Configuración, cargar la URL pública `https://<tu-dominio>/api/webhooks/meta/whatsapp` (con `?db=<base>` si operás varias bases), un token de verificación a elección y el App Secret. Suscribir el campo `messages`. En el ERP, el canal WhatsApp necesita además `config_json` con `{"webhook_habilitado": true, "webhook_verify_token": "<el mismo token>"}` y el App Secret en `api_secret_enc` (hoy se carga por API: `PUT /api/crm/canales`).
5. **Nombre visible y plantillas**: verificar el nombre de pantalla de la línea (lo aprueba Meta) y crear las plantillas antes de necesitarlas: **utilidad** (aviso de envío, pago, turno) y **marketing** (promos). Cada plantilla lleva variables `{{1}}`, `{{2}}`… y su aprobación puede llevar horas. La aprobación se hace en Meta Business → Administrador de WhatsApp → Plantillas.
6. **Ventana de 24 h**: Meta solo acepta texto libre dentro de las 24 h posteriores al último mensaje del cliente. Fuera de esa ventana hay que usar una plantilla aprobada: es la pieza que suma la del roadmap.
7. **Click-to-WhatsApp (ads)**: los anuncios que envían a WhatsApp traen `referral` con `ctwa_clid`; el sistema lo guarda en la conversación y completa la atribución de la oportunidad. Nombrar las campañas con la misma convención que se usa en `utm_campaign` para poder cruzarlas después con la inversión.

## Meta Ads — guía de preparación (analítica de campañas)

> Hoy el CRM ya mide la conversión interna por campaña (`utm_*`/`ctwa_clid` → leads, ganados y monto). La capa de inversión (gasto, impresiones, clics) es la del roadmap: requiere APIs de publicidad de Meta y TikTok, de solo lectura, sincronizadas cada hora. Esta guía deja todo el trámite externo hecho para cuando se encienda.

1. **Negocio verificado**: en Meta Business Settings, verificar la empresa (documentación impositiva/legal); sin verificar, la API de ads queda bloqueada.
2. **App con permiso `ads_read`**: en la app de Meta Developers, pedir el permiso estándar `ads_read` y pasar la **revisión de la app** (Meta pide captura de pantalla del uso y política de privacidad pública). Los tiempos los pone Meta.
3. **Usuario del sistema**: crear en el negocio un usuario del sistema con acceso a la cuenta publicitaria (`act_…`) y generar su token permanente con `ads_read`. Nunca usar el token personal de un empleado (vence y ata el acceso a una persona).
4. **Carga futura en el ERP**: el token se guarda cifrado en Integraciones → Campañas (cuando se encienda la); la sincronización trae gasto, impresiones y clics por campaña y día, y el reporte cruza esa inversión contra los leads y ventas del CRM (CPL y ROAS con verdad interna).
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
- **SMS (Twilio)**: Account SID + Auth Token + número remitente. El adaptador de envío degrada con estado `no_configurado` sin credenciales y nunca rompe el flujo que lo invoca; el cableado por eventos (avisos de envío, vencimientos, pagos en revisión) corre con cola y registro por envío. MMS no se implementa: para Argentina el soporte de carriers es limitado y la media exige URL pública; el adjunto rico va por WhatsApp o por link al portal dentro del SMS.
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
