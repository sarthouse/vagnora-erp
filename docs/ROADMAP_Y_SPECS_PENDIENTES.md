# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente.
> La numeración de secciones se mantiene estable porque otros documentos y el código la referencian: el orden de ejecución recomendado es la tabla siguiente, no la numeración.
> La sección 1 no es trabajo pendiente: son decisiones vigentes que conviene leer primero al implementar canales.

### Orden de trabajo recomendado

| Orden | Ítem | Tamaño | Depende de |
|---|---|---:|---|

| — | §4 Bandeja de entrada (recepción de correo) | L | Solo si se pide |
| — | §2 (homologación real) | — | Depende del certificado del operador |
| — | §17 (separación frontend/backend) | — | Decisión posterior de diseño; no bloquea nada del roadmap |
| — | §19 Fase 1 real (credenciales y contrato activo de Correo Argentino/Andreani) | M | Fase 0 y base de adaptadores ya implementadas; depende de contrato comercial |
| — | §20 (Google Maps/Leaflet opcionales sobre el MVP de mapas y flotas) | S/M | Solo si un cliente lo requiere; la base sin costo ya está implementada |
| — | §21 (integración con un sistema externo de manufactura) y §22 (evaluación PostgreSQL) | — | Decisiones de arquitectura condicionales: no forkar Vagnora; Postgres solo ante escalado multi-instancia |
| — | §23 (confianza verificable: diligencia del taller, comunicaciones fehacientes y cupo progresivo) | M | En curso en la branch local; el módulo fiduciario sigue apagado por defecto |
| — | §24 (FCE: seguimiento posterior a la emisión) | S/M | Solo si un cliente descuenta FCEs habitualmente; la emisión ya está implementada |
| — | §25 (características habilitables por módulo: candidatos) | S/M | Framework ya implementado; cada candidata se construye al tocar su pantalla |
| — | §26 (Conversaciones: cifrado, TURN y Web Push) | — | Condicional: cifrado solo si un cliente lo exige; TURN solo ante NAT simétrico real; Web Push es decisión de despliegue |

> Completados y retirados de esta tabla: §8 completo (Fases 1 a 4), el worker compartido (§4.1), §13 completo (Fases 1 y 2), §4 completo, §14 completo, §15 completo, §16 completo (Fases 1 y 2), §3 completo, §5 completo, §6 completo, §7 completo (7a y 7b), §10 completo, §11 completo, §9 completo (capa de adaptadores) y §12 completo — detalle en [COMPLETADOS.md](COMPLETADOS.md). La tabla queda sin filas de código pendientes: lo que resta vive en las filas condicionales de abajo (credenciales/contratos externos y decisiones de arquitectura).

> Los tamaños S/M/L/XL son estimaciones gruesas de planificación, no compromisos.



## 1. Decisiones vigentes de canales — referencia para quien implementa (no es trabajo pendiente)

- Diario **interno por defecto** en canales (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

---

## 2. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 3. Módulo Opcional de Reclutamiento (RRHH) — [COMPLETADA] (`d731fc5`)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 4. Correo — expansión del dominio (`base-correo`) — [COMPLETADA] (`310d0f8`)

**Cierre (`310d0f8`):** verificado contra el código que bindings ampliados, firma por usuario, adjuntos al vuelo, campañas y webhook entrante están conectados; corrección menor de errores visibles en `mailView.js`. La bandeja IMAP completa (Fase B/C de la expansión 5) queda como decisión condicionada «solo si se pide», fuera de este cierre.

El correo ya existe como dominio propio de la capa base (**no** como app desactivable: de él dependen el recupero de contraseña, los adjuntos persistidos y los avisos internos; la conexión SMTP sigue en `base-config`). Estado actual: plantillas con variables, firmas (predeterminada por empresa), envío a contactos o email suelto, adjuntos desde Archivos o nuevos, registro `Enviado`/`Fallido` con reintento manual programado (1 h → 6 h → 24 h) y pantalla en *Configuración → Correo* (permiso `sistema.mail`).

Expansiones posibles, por prioridad:

> El worker de despacho compartido (§4.1) ya está implementado como infraestructura única (`dispatchWorkerService`): ver [COMPLETADOS.md](COMPLETADOS.md). Las colas procesadas por ese worker se agregan ahí sin construir un worker por dominio.

1. **Envíos automáticos por evento — Fase A implementada (`e156108`):** bindings `mail_event_bindings` (ninguno nace activo) para `venta.confirmada` (cliente), `crm.oportunidad_ganada` (contacto o email fijo) y `orden.etapa_terminada` (taller), con encolado auditable en `mail_envios` y despacho por el worker `mail`. Queda para fases siguientes sumar más eventos (vencimientos AFIP/de stock, avisos de RRHH) y destinatarios `responsable` según el caso.
2. **Campañas a segmentos:** envío a una lista de contactos (clientes/proveedores/talleres por categoría/tipo) con variables por destinatario, un registro por persona, respeto a `acepta_marketing` y progreso visible; sin tracking de aperturas.
3. **Adjuntos generados al vuelo:** PDF de venta/compra/orden adjunto sin persistirlo antes como adjunto (buffer directo al MIME), además de los archivos ya guardados en el servidor.
4. **Firma y remitente por usuario:** firma personal del usuario logueado con prioridad sobre la predeterminada de la empresa, y remitente (`from`) elegible por envío cuando el SMTP lo permite.
5. **Bandeja de entrada (recepción de correo) — solo si se pide, por fases:** hoy el dominio solo envía (SMTP propio sobre sockets TLS, credenciales cifradas con `cryptoVault`, HTML saliente sin sanitizar porque lo firma el usuario). Recibir suma protocolo, parseo MIME, carpetas y superficie de ataque nueva; se ataca en tres fases:
   - **Principio rector — bandeja integrada acotada, no un cliente de correo completo:** el ERP no reemplaza Outlook/Gmail como cliente diario de cada usuario (eso exige búsqueda global, reglas, múltiples cuentas por persona, notificaciones push y mantenimiento permanente, sin aportar al negocio). Lo que se construye es una bandeja mínima y contextual sobre el buzón que el cliente ya tiene, vía IMAP: listar/buscar/leer/responder lo sincronizado y, sobre todo, ver el correo en su contexto (timeline del contacto, oportunidad y legajo). El buzón del proveedor sigue siendo el dueño de carpetas, spam y cuota; el ERP es espejo de lectura con acciones acotadas.
   - **Fase A — Importación manual y webhook de proveedor:** parser `.eml` para adjuntar un correo puntual a un contacto/oportunidad, y webhook de inbound-parse (Brevo/SendGrid) con firma HMAC verificada y endpoint público opt-in. Cero credenciales de buzón guardadas en esta fase.
   - **Fase B — Sincronización IMAP de solo lectura:** cliente IMAP propio sin dependencias —mismo criterio que el SMTP actual— contra el buzón que el cliente ya tiene (Google/Microsoft/hosting), para que el filtrado antispam lo siga haciendo el proveedor. Seguridad: TLS obligatorio sin downgrade (`rejectUnauthorized`), credencial cifrada con `cryptoVault`, HTML entrante siempre por `sanitizeRichHtml`, adjuntos con tope de tamaño y tipos permitidos guardados como archivos del sistema (nunca ejecutados), deduplicación por `Message-ID` + UID por carpeta, y ventana de sincronización acotada (últimos N días) para no traer el buzón entero.
   - **Carpetas:** espejo de lectura primero (INBOX + carpetas elegidas mapeadas a una carpeta local del correo); `UIDVALIDITY` distinto fuerza resincronización limpia. Recién en una fase posterior, sincronización bidireccional acotada: flag «leído» y copia a Enviados al enviar; mover/borrar remoto nunca por defecto.
   - **Recepción limpia por diseño (nunca espejo total del buzón):** lo sincronizado cae primero en una **zona de recepción separada** (`mail_entrantes`), no directo a timelines ni a interacciones. Un correo recién llega a la timeline del contacto/oportunidad cuando se lo vincula —automáticamente si el remitente matchea un contacto del padrón, o a mano desde la bandeja «sin vincular»—. Por defecto se sincronizan solo las carpetas elegidas (INBOX por defecto; categorías tipo Promociones/Social fuera), con ventana de días y tope de mensajes por corrida configurables. Lo masivo/automático (newsletters, notificaciones, `List-Unsubscribe`/`Precedence: bulk`) se descarta por regla contando el descarte, sin guardar el cuerpo. Lo sin vincular tiene retención acotada con purga automática: lo que nadie vincula, desaparece a los N días que se configuren. Nunca se crea un contacto ni una oportunidad desde un entrante sin confirmación.
   - **Contactos:** el entrante se vincula por email normalizado contra el padrón (con sugerencia visible, no creación silenciosa); si no hay contacto, queda en una bandeja de «sin vincular» para asignarlo a mano o crear la ficha con la misma lógica de dedupe del alta de usuarios.
   - **Fase C — Reglas locales:** filtros simples sobre lo ya sincronizado (dominio remitente → contacto/oportunidad/etiqueta), sin tocar el filtrado antispam del proveedor. Servidor SMTP propio recibiendo en el puerto 25: descartado (reputación, SPF/DKIM/DMARC y rDNS exceden el alcance local-first).
   - **Criterio de aceptación:** un correo real de un buzón de prueba aparece en la timeline del contacto con sus adjuntos abiertos desde Archivos, marcado leído en ambos lados si la fase bidireccional está activa, y ningún adjunto ejecutable llega al disco.
6. **Superficie operativa de correo (sin rediseño de la pantalla de administración):** la pantalla actual en Configuración → Correo (Plantillas, Firmas, Envíos automáticos, Campañas, Envíos y Borradores) queda como administración. Lo que falta es la vista de trabajo diario, hoy enterrada en Configuración bajo permiso de administrador: una bandeja accesible desde el menú principal con los entrantes sin vincular del webhook (hoy `mail_entrantes` no tiene pantalla ni listado), los envíos recientes del usuario y el acceso a redactar. Sin rehacer las tablas existentes: la bandeja nueva consume los mismos servicios y cada solapa de administración sigue donde está.


---

## 5. Pedidos del cliente desde Mi portal — [COMPLETADA] (`c903f85`)

El cliente autenticado (usuario vinculado a un contacto con `portal.acceder`) ya ve sus documentos en Mi portal. El paso siguiente es que pueda **originar** trabajo desde ahí: un pedido directo de producción o una solicitud de presupuesto, sin que producción tenga que cargar la curva a mano desde una llamada o un mensaje.

### Por qué encaja sin circuito paralelo

Los dos documentos ya existen y ya tienen su circuito completo del lado interno:

- **Pedido de producción** (`pedidos` + `pedido_lineas` + snapshot de insumos): nace desde la curva y de ahí sigue a órdenes de producción. Un pedido del portal es el mismo documento con `contacto_id` del cliente y cantidades por variante.
- **Presupuesto** (`presupuestos` + ítems): el cliente ya puede aprobarlo o rechazarlo online por el enlace portal con identidad y huella del contenido, y aprobado se convierte a pedidos con el flujo existente. Falta solo el alta originada por el cliente.

### Alcance por fases

**Fase 1 — Pedido directo de producción — implementada (`c2daef2`):** `crearMiPedido`/`listMisPedidos`/`listMisRemitos` en el servicio de portal (rutas `/api/portal-auth/mis-pedidos|mis-remitos`, con alias `/api/portal/*`), solapa «Mis pedidos» en Mi portal con alta por modelo/variantes y tablas propias; el contacto sale siempre de la sesión y el pedido nace `Solicitado` vía `createPedido`.

- Pantalla propia en Mi portal (`/mi-portal/pedidos/nuevo`): elegir modelo entre las plantillas fabricables activas, cargar cantidad por variante —la curva de talles, igual que adentro— y opcionalmente fecha deseada y observaciones.
- Endpoint autenticado acotado al contacto de sesión (`POST /api/portal-auth/mis-pedidos`): valida que la plantilla sea fabricable, que cada variante pertenezca a esa plantilla y que las cantidades sean positivas. Crea el pedido con el servicio existente (`createPedido`, que ya genera el snapshot de insumos) en estado **Solicitado** (decisión cerrada): el SSOT ya lo contempla como `ESTADOS_PEDIDO.SOLICITADO` con transiciones a Confirmado (aceptación del equipo interno) y a Cancelado (rechazo), para distinguirlo de los pedidos cargados adentro, que nacen en Borrador.
- Solapa **Mis pedidos** en Mi portal: lista con número, modelo, cantidades, fecha estimada, estado y órdenes vinculadas. El equipo interno lo confirma o ajusta desde la pantalla de Pedidos de siempre (la acción masiva de confirmación debe incluir también los Solicitado, hoy filtra solo Borrador); ningún circuito nuevo del lado interno.
- Vista **Mis remitos** en Mi portal: las operaciones de stock del contacto como documentos, renombradas por tipo —entregas para el cliente, recepciones y devoluciones para el proveedor, remitos a taller y devolución de remanente para el taller— todas con su PDF. Hoy esa información ya está disponible mezclada en «Mis operaciones de stock»; la vista dedicada es el filtro con nombre propio (el ajuste no aparece nunca porque no lleva contacto).

**Fase 2 — Pedido de presupuesto**

- La misma pantalla ofrece «Pedir presupuesto» en vez de pedido directo: crea un **Presupuesto en Borrador** a nombre del contacto con los ítems explotados de la receta y los precios de la lista del cliente (`resolverPrecioLista` con su `lista_precio_id`), nunca costos internos.
- Requiere un método nuevo en el servicio de presupuestos: el alta actual (`savePresupuestoSnapshot`) trabaja sobre la curva global activa y no sirve tal cual para un alta por contacto con líneas propias. El nuevo método reutiliza la explosión de receta existente y guarda el snapshot de ítems igual que el flujo interno. Es el mismo método nuevo que pide §8 Fase 2: se implementa una sola vez en el servicio de presupuestos y ambas fases quedan secuenciadas detrás de quien lo haga primero.
- El equipo ajusta precios y confirma el presupuesto desde su pantalla actual, lo envía por el enlace portal que ya existe, el cliente aprueba online con su decisión registrada, y la conversión a pedidos es la existente desde el presupuesto aprobado.

**Fase 3 — Seguimiento y comodidades — implementada en su núcleo (`d731fc5`):** tracking de envío en remitos del portal (`linkSeguimientoEnvio`), alta/seguimiento de casos/RMA con comentarios visibles al cliente, recibos con estado de firma y consulta de anticipos para empleados (con aislamiento por contacto/legajo). Queda solo la Fase 2 de presupuesto (alta del método nuevo compartido con §8 Fase 2).

- El cliente sigue su pedido hasta la orden de producción: estado del pedido y de sus órdenes, sin acceso a costos ni a datos internos.
- Repetir un pedido anterior en un clic, y catálogo visible con foto y ficha por modelo si se pide.

### Reglas de seguridad y criterio de aceptación

- Todo nace y se lee acotado al contacto de la sesión (`portal.acceder` + vínculo): ningún parámetro del cliente puede apuntar a otro contacto, otra plantilla no fabricable o precios fuera de su lista.
- El cliente nunca ve costos, insumos valorizados ni datos de otros clientes.
- Aceptación fase 1: un cliente logueado crea un pedido con dos variantes y lo ve en Mis pedidos como Solicitado; el equipo lo confirma adentro y eso dispara el circuito normal de órdenes e insumos sin cargar nada dos veces.
- Aceptación fase 2: un pedido de presupuesto llega como Borrador con precios de la lista del cliente, se confirma adentro, el cliente lo aprueba por el enlace portal y se convierte a pedidos sin retrabajar la curva.

---

## 6. Licencias de salud, paternidad y ART — [COMPLETADA] (`c903f85`)

Estado real contrastado contra el código: la licencia médica es un tipo genérico único (con goce por defecto, sin certificado adjunto ni diagnóstico), la maternidad ya existe como tipo y situación de revista 05, y de ART solo hay parámetros globales de liquidación (cuota fija + alícuota variable sobre la base imponible y concepto `CONTRIB_ART` manual). No hay aseguradora registrada, ni registro de siniestros, ni distinción entre enfermedad inculpable y accidente/enfermedad profesional. La exención de situaciones de revista 18/19 (ILT) y los tramos de pago empleador/ART tampoco están modelados.

### Fase 1 — Tipos de salud y paternidad

- **Licencia por Paternidad** como tipo propio (2 días corridos, Art. 158 LCT) o renombre del actual «Licencia por Nacimiento» con subtipo: decisión de catálogo al implementar; hoy ambas situaciones caerían en el genérico recién agregado.
- **Enfermedad inculpable** diferenciada de «Licencia Médica» genérica: plazos de goce según antigüedad y carga de familia (Art. 208 LCT: 3 o 6 meses), con tope de saldo configurable por empleado como las asignaciones de vacaciones.
- **Certificado adjunto** en la solicitud (portal y carga interna): archivo persistido como adjunto de la licencia en Archivos, visible en la ficha del empleado y en la pantalla global de aprobación.
- **Registro y seguimiento de certificados médicos** como entidad propia vinculada a la licencia: tipo de certificado, emisor/prestador, fechas de emisión y vencimiento, estado de validación (pendiente/validado/rechazado por RRHH) y alertas de vencimiento en la pantalla global; el certificado no se da por válido hasta que RRHH lo valida, y la licencia médica aprobada sin certificado válido queda visible como observación de auditoría.
- Datos mínimos del evento de salud: prestador (obra social / ART / particular), diagnóstico o motivo en texto libre acotado y fecha de alta médica prevista —sin historia clínica, solo lo necesario para liquidar y seguir el caso—.

### Fase 2 — ART y siniestros

- **Aseguradora de la empresa:** razón social, número de contrato/póliza y vigencia, como configuración de nómina junto a la cuota fija y la alícuota variable que ya existen.
- **Registro de siniestros** por empleado: fecha del evento, tipo (accidente de trabajo / enfermedad profesional / in itinere), número de denuncia, prestador interviniente, estado (denunciado, en tratamiento, con alta) y fecha de alta médica. La licencia vinculada nace de este registro, no de un alta suelta.
- **Impacto en liquidación:** los días cubiertos por la ART no deben seguir pagándose como día trabajado pleno —el empleador sostiene los primeros 10 días y luego operan las prestaciones dinerarias de la ART—, con el tramo empleador/ART visible en el recibo; hoy todo día con goce se liquida igual.
- **Situación de revista 20** (trabajador siniestrado en nómina de ART) sugerida automáticamente mientras el siniestro está abierto, para que el LSD/F.931 no dependa de cargarla a mano en el legajo.

### Fase 3 — Avisos

- Aviso al empleado cuando RRHH aprueba o rechaza su solicitud (aprovecha el binding plantilla↔evento de §4 si se implementa; si no, plantilla fija de nómina).
- Vencimientos de certificados médicos y de contratos de ART como alertas en la pantalla global de licencias.


### Criterio de aceptación

- Un empleado pide Licencia Médica desde Mi portal adjuntando el certificado y la solicitud se ve con el archivo en RRHH.
- Un siniestro cargado abre la licencia vinculada, marca la situación 20 en el LSD del período y la liquidación separa los días del empleador de los de la ART.

---

## 7. Registros de entrada y salida: usuarios y empleados (tablas distintas) — [COMPLETADA] (`c903f85`)

Son dos registros diferentes, con propósitos y pantallas propias; no se mezclan en una sola tabla.

### 7a. Accesos de usuarios del sistema — implementado (`85123bb`)

Tabla append-only `usuarios_accesos` con hooks en login/logout/cambio de empresa (fallidos incluidos, sin guardar contraseñas ni tokens), endpoints `GET /api/usuarios/:id/accesos` y `GET /api/accesos` (gate `sistema.config`), `ultimo_acceso_en` en el listado y sección «Últimos accesos» en la ficha de usuario. La exportación para auditoría y la purga por antigüedad quedan como mejoras futuras opcionales sobre esta base.

### 7b. Fichajes de empleados (jornada) — implementado (`c903f85`): tabla `empleado_fichajes` con entrada/salida/pausas desde Mi portal (solo empleado activo y sin baja) o por RRHH, cálculo de horas por día (pares entrada→salida menos pausas) y solapa en la ficha del empleado. La sugerencia automática de novedades de liquidación queda como mejora futura sobre esta base (hoy RRHH carga las novedades a mano como siempre).

Hoy las novedades de horas se cargan a mano como `nomina_entradas_trabajo` por período (horas extra, feriado trabajado, ausencia injustificada); no hay registro de entrada/salida real del día.

- **Tabla nueva `empleado_fichajes`**: `empleado_id`, tipo de evento (`entrada`/`salida`), fecha y hora, origen (`manual` RRHH, portal, reloj/biométrico futuro), observaciones y usuario que cargó el ajuste manual. La jornada se arma por pares entrada/salida del mismo día.
- RRHH puede corregir o completar fichas faltantes con motivo obligatorio; el fichaje nunca se pisa, se ajusta con un evento nuevo que lo contrarresta.
- De las jornadas confirmadas se sugieren las novedades de liquidación (`nomina_entradas_trabajo` en Borrador: horas normales, extras 50/100, feriado trabajado), que RRHH confirma antes de liquidar; el fichaje solo no liquida nada automático.
- Sin geolocalización ni biometría en esta etapa: el origen queda como campo para sumar un reloj externo después.

### Criterio de aceptación

- Deshabilitar y rehabilitar un usuario deja constancia en `accesos_usuarios` junto con sus logins y logouts, visible desde su ficha.
- Un empleado ficha entrada y salida desde el portal, RRHH ve la jornada armada y confirma las novedades sugeridas para la liquidación del período.

---

## 8. CRM — saneamiento y expansión del pipeline actual — [COMPLETADA] (`f9ff5b1`)

Estado real contrastado contra el código: el CRM existe y funciona como pipeline de oportunidades (etapas Lead→Ganado/Perdido con máquina de estados, probabilidad por etapa, motivos de pérdida, conversión a presupuesto, bitácora de interacciones y timeline en la ficha del contacto), lista de espera por reposición de stock con aviso automático al confirmar recepción/producción, outbox multicanal (nota interna, WhatsApp, Telegram, FluentCRM; Mailchimp retirado), analítica RFM con campaña de reactivación y comisiones de venta cableadas. Lo que sigue es deuda y expansión, en orden:

### Fase 2 — Pipeline serio

- **Etapas configurables por empresa — implementado** (`ab4f9d6`): tabla `crm_etapas` empresa-scoped con seed idempotente de las etapas históricas (mismas `clave`), endpoints CRUD + reordenamiento transaccional, y resolución de destino/probabilidad/tipo desde la configuración al crear y mover oportunidades.
- **Próxima acción por oportunidad — implementado (`c903f85`):** `proxima_accion` + `fecha_proxima_accion` en alta/edición y en la tarjeta del pipeline, con proyección al calendario unificado (origen `crm`) mientras la oportunidad no esté ganada/perdida. El responsable obligatorio al salir de Lead y el recordatorio como tarea quedan como mejora futura.
- **Kanban con arrastre — implementado** (`ab4f9d6`): toggle Lista/Kanban persistido en `localStorage`, columnas por etapa activa con cantidad y suma de monto, drag & drop nativo HTML5 con reversión ante error del backend y pedido de motivo al soltar en una etapa de tipo `perdida`.
- **Conversión a presupuesto completa:** reutiliza el servicio de presupuestos con líneas desde los productos de interés, cantidades y precios de la lista del cliente (el mismo método nuevo que pide la Fase 2 de §5: se implementa una sola vez y lo consumen las dos pantallas), en vez del encabezado solo que crea hoy.
- **Anticipación de duplicados al crear el lead:** buscador de contacto existente por nombre/email/CUIT antes de crear la oportunidad, con la misma precarga que ya usa el alta de empleado.

### Fase 3 — Captura y conversación

- **Webhook público de leads** con token revocable (mismo patrón que el portal público): un formulario externo crea contacto + oportunidad Lead con origen estructurado (`origen_canal` enum: directo, web, Meta, referido…), deduplicando por email/CUIT.
- **WhatsApp/Telegram entrantes — implementados:** webhook público opt-in de Meta (`GET/POST /api/webhooks/meta/whatsapp`, firma HMAC sobre el raw body, sin crear contactos silenciosamente) y polling `getUpdates` de Telegram en el worker compartido; ambos registran en `crm_conversaciones`/`crm_mensajes` con espejo en la timeline y dedupe por id del proveedor (ver [COMPLETADOS.md](COMPLETADOS.md)).
- **Mercado Libre — implementado** (`6c6b733`): las preguntas sin responder entran a la Bandeja del CRM (cola `meli_preguntas`, canal `mercadolibre`) y se responde desde ahí vía `POST /answers`. **Instagram entrante y notas/pedidos de WooCommerce como interacciones: solo si se pide / depende de integración externa** — no hay trabajo de código comprometido hasta que un cliente lo requiera con credenciales del canal.
- Email entrante: depende de la decisión de bandeja IMAP de §4 (solo si se pide); §9 queda en la misma condición para sus entrantes de correo. Hasta entonces la carga manual de interacciones sigue siendo la vía para el correo.

### Fase 4 — Campañas y segmentación

- **Segmentos guardados** sobre Contactos (rol, categoría, RFM, saldo, última compra) reutilizables por campañas, en vez de la única campaña de reactivación actual.
- **Plantillas CRM** sobre las de `base-correo` (variables del contacto y de la oportunidad), con envío programado y opt-out unificado (`acepta_marketing` ya existe en contactos).
- **Atribución:** los campos estructurados ya se guardan al recibir (columnas `utm_*`, `ctwa_clid` y `campana` en la oportunidad, con el referral de Meta en el payload); queda medir la conversión por campaña en Analíticas en vez del texto libre de origen.

### Criterio de aceptación

- Cambiar las etapas desde la configuración se refleja en el Kanban y en la probabilidad ponderada del pipeline sin redeploy.
- Un lead que entra por el webhook aparece en el pipeline con su contacto deduplicado antes de que nadie lo cargue a mano.

---

## 9. Correos transaccionales e integraciones de mensajería externa — [COMPLETADA] (`f9ff5b1`)

Complementa a §8 (CRM) y a §4 (Correo), y queda separado de la mensajería interna entre usuarios (§10). La mensajería saliente del CRM ya la procesa el worker compartido (§4.1), WhatsApp sin configurar resuelve a un link `wa.me` en estado incierto, y los entrantes de WhatsApp por webhook opt-in ya están implementados; quedan Instagram (vía Meta) y los entrantes de correo, que dependen de la bandeja de §4.

### 9a. Proveedores transaccionales: Brevo, SendGrid, Twilio

- **Email (Brevo/SendGrid):** por SMTP relay ya funcionan hoy sin código, con la configuración actual de `base-correo`. Un adapter por API solo se justifica si se quieren campañas, estadísticas de apertura/clic o webhooks de eventos; en ese caso se implementa con `fetch` (sin SDKs, como el resto de las integraciones) y credenciales cifradas según Fase 1 de §8.
- **SMS/voz/WhatsApp (Twilio):** gateway alojado; la salida es simple, pero la entrante exige webhook HTTPS público accesible —el mismo requisito que la API oficial de WhatsApp—, así que no resuelve el problema local-first, lo terceriza.
- **Templates y opt-out unificados:** cualquier proveedor nuevo reutiliza las plantillas de `base-correo` y el `acepta_marketing` del contacto; no se crea un segundo registro de envíos por proveedor.

### 9b. WhatsApp conectado respetando local-first

El servidor corre en la red del cliente (local, LAN o VPN): no tiene por qué quedar expuesto. Las opciones reales, en orden:

1. **Sin exposición (saliente puro):** links `wa.me` y envío por la API oficial con token del cliente, sin webhook entrante. La respuesta del cliente se carga a mano como interacción. Es lo que hay hoy, formalizado: el outbox no da por confirmado lo que solo fue abrir un link (saneamiento ya implementado en §8 Fase 1).
2. **API oficial de Meta con webhook opt-in — WhatsApp implementado, Instagram pendiente:** la única vía soportada con entrantes. Requiere que el cliente exponga **solo** el endpoint de webhook por HTTPS (dominio propio o túnel con URL pública, explícitamente activado en configuración), verificación `X-Hub-Signature`, plantillas aprobadas por Meta y la ventana de 24 h para texto libre. El resto del sistema sigue local. Para WhatsApp ya está hecho: `GET/POST /api/webhooks/meta/whatsapp` verifica la firma sobre el raw body con el App Secret descifrado, registra los entrantes sin crear contactos silenciosamente y guarda la atribución Click-to-WhatsApp (`referral`/`ctwa_clid`) sin pisar valores previos; queda **Instagram (vía Meta)** por la misma vía oficial (webhook de mensajes con la misma conversación por contacto, sin integración separada) y el estado de conexión/alertas en UI.
3. **Descartadas por decisión:** cualquier automatización que viole los términos de servicio del proveedor (puentes no oficiales sobre WhatsApp Web, scraping, alta automática de cuentas, etc.) queda fuera de consideración, aunque sea técnicamente viable o local-first. Solo se implementan vías soportadas por cada plataforma.

Piezas del modo conectado: el worker de despacho compartido de §4.1 (nada de un worker propio por canal), identidad por teléfono normalizado E.164 contra Contactos y las tablas `crm_conversaciones`/`crm_mensajes` ya existen e incluyen media referenciada; queda el estado de conexión visible y alertas de sesión caída en la UI, y reintentos con la misma disciplina del outbox actual.

### Criterio de aceptación

- Con el modo saliente puro, ningún mensaje figura aceptado sin envío real; con webhook opt-in, una respuesta de WhatsApp aparece sola en la timeline del contacto.
- Brevo o SendGrid por SMTP funcionan sin tocar código; un adapter por API solo entra con campaña/estadística medida.

---

## 10. Mensajería interna entre usuarios — [COMPLETADA] (`c903f85`)

Separada de los correos transaccionales y de las integraciones externas (§9): acá el canal es entre usuarios del sistema, sin proveedores de mensajería de por medio.

- **No como chat libre separado:** un módulo de mensajería usuario-a-usuario duplicaría correo, tareas y notas, y crearía un silo sin contexto.
- **Sí como conversaciones ancladas a entidades:** extender el patrón de `notas_internas` (ya polimórfico por entidad) a hilos con participantes, menciones y notificaciones integradas a Tareas: la conversación vive en la oportunidad, el proyecto, la tarea o el contacto, y el historial queda donde se trabaja.
- Un chat directo sin entidad puede agregarse después sobre la misma tabla con `entidad` nula, si el uso real lo pide; no se diseña antes de que exista esa necesidad.

### Criterio de aceptación

- Una conversación sobre una oportunidad muestra sus participantes y llega como tarea/notificación, sin abrir un chat aparte.

---

## 11. Reportes de nómina — [COMPLETADA] (`f9ff5b1`)

Hoy la etapa de sueldos produce por liquidación: recibo PDF legal, resumen de liquidación en PDF, TXT del Libro de Sueldos Digital por liquidación, TXT de conceptos, papel de trabajo F.931 en pantalla y calendario de ausencias. Falta todo lo que se lee por período completo, por empleado o por sector.

### Fase 1 — Cierre mensual — implementada (`c794886`)

- **LSD consolidado del período:** `exportarPeriodoLsdConsolidadoTxt` + `GET /api/nomina/lsd/consolidado` — un solo TXT con cabecera `01` única y los registros `02/03/04` de todas las liquidaciones confirmadas del período.
- **Archivo bancario de pago de sueldos:** `exportarArchivoBancario` + `GET /api/nomina/archivo-bancario` — CSV genérico (`cbu;cuil;empleado;importe_neto;referencia`) solo con CBU válido de 22 dígitos, excluidos reportados en el resumen previo (`formato=json`) y cuadre interno contra el neto total.
- **Papel de trabajo F.931 exportable:** `consolidarPapelTrabajoF931` + `GET /api/nomina/f931/export` — CSV y PDF declarativo desde el mismo cálculo en pantalla. Acciones disponibles en el detalle de liquidación.

### Fase 2 — Costo laboral y provisiones

- **Costo laboral total por empleado y por sector:** remunerativo, no remunerativo, aportes, contribuciones, ART, seguro de vida y neto, con las provisiones de SAC y vacaciones separadas.
- **Saldos y provisión de vacaciones y SAC:** días restantes por empleado y año, y el monto provisionado para el cierre contable.

### Fase 3 — Legales frecuentes

- **Certificado de trabajo del artículo 80:** ingreso, egreso, puesto y remuneración promedio, generado desde el legajo al egresar.
- **Constancia de aportes por empleado y año:** bases y aportes declarados por período, para trámites previsionales.
- **Remesa sindical por sindicato y período:** cuotas y aportes de cada empleado agrupados por el sindicato del convenio, listos para rendir.

### Fase 4 — Ausentismo y vencimientos

- **Reporte de ausentismo:** días e índice por empleado, sector y tipo de licencia, exportable.
- **Vencimientos:** certificados médicos por vencer, licencias por terminar y siniestros ART abiertos con antigüedad. Los datos ya se cargan en la licencia y en ART; falta la vista de alertas.

### Criterio de aceptación

- Con una liquidación mensual, una quincena y un SAC en el mismo período, el LSD consolidado del mes contiene los recibos de las tres y el archivo bancario suma exactamente el neto a pagar de la liquidación mensual.
- El costo laboral por sector cuadra contra el asiento de devengamiento de sueldos del período.

## 12. Rutas de flujo, reglas de stock push/pull y parametrización profunda — [COMPLETADA] (`f9ff5b1`)

**MVP implementado (`f03df669`):** rutas de stock configurables por empresa (`stock_rutas` + reglas `push`/`pull` entre ubicaciones, con tipo de operación y auto-confirmación), disparo push al confirmar una operación encadenando la siguiente en borrador o confirmada (con guarda anti-bucle por profundidad vía `origen_operacion_id`, máx. 5) y evaluación pull que genera la cadena hacia atrás para abastecer una ubicación destino. UI en *Inventario → Rutas de stock*. Queda pendiente la parametrización avanzada: pasos de operación con control de calidad de entrada y stock diferido hasta conformar, pull disparado por stock mínimo (no solo manual), push programado por horario/volumen y el tablero de flujo en Inventario.

La operación nativa de stock sigue teniendo un solo recorrido, `Borrador → Confirmado`, y el stock se mueve al confirmar; el MVP de rutas agrega el encadenamiento push/pull por encima sin reemplazar ese circuito. El control de calidad por pasos y la reposición automática por stock mínimo siguen pendientes (ver el detalle de fases abajo).

La propuesta generaliza ese patrón con dos capas configurables, sin reemplazar las operaciones actuales: las rutas son la plantilla de pasos de la operación nativa misma, y las reglas deciden qué dispara la entrada de mercadería. Es el ítem más grande del roadmap: la parametrización barata asociada puede adelantarse sin esperar las rutas, y las tres decisiones pendientes de abajo se resuelven antes de la Fase 1.

### Principio rector

- Todo es configurable por empresa y, cuando aplica, por producto, ubicación, canal o documento. Nada queda fijo en el código.
- Sin configuración cargada, el sistema opera exactamente como hoy. Parametrizar agrega detalle, nunca traba el uso diario.
- El POS queda con salida directa de un paso, exento de pasos por defecto.
- El tablero de flujo vive en Inventario, junto a Existencias y Movimientos de Stock.

### Fase 1 — Operaciones nativas con pasos configurables y control de calidad de entrada

- Cada tipo de operación nativa —recepción de compra, entrega, traslado, remito a taller, devolución por nota de crédito y ajuste— tiene su secuencia de pasos editable por empresa, con nombre propio por paso.
- Cada paso declara tipo —movimiento, aprobación, calidad o espera—, ubicaciones, rol responsable, obligatoriedad, datos exigidos al avanzar y destino si el resultado es negativo.
- Qué paso aplica el efecto de stock es configurable: en una recepción con calidad, la mercadería no está disponible hasta conformar; en un traslado con tránsito, sale del origen al despachar y entra al destino al recibirla.
- La operación guarda su ruta y su paso actual; el historial de pasos es su historial, con responsable y marca de tiempo por paso.

### Fase 2 — Reglas pull por producto y ubicación

- Estrategia por producto y ubicación: pull puro con stock mínimo, de seguridad y reposición por tarjetas kanban simples, o híbrido con la red reactiva actual ante faltantes de venta.
- Disparadores por consumo, bajo mínimo y faltante de venta, generando siempre borradores de compra, producción o pedido, nunca documentos confirmados solos.
- Cantidades según regla, respetando presentación de proveedor, múltiplos y mínimo de compra vigentes.

### Fase 3 — Push programado

- Punto de pedido calculado con demanda diaria promedio de movimientos, lead time y stock de seguridad, con lote de reposición editable.
- Sugerencias programadas de compra y producción visibles en el cronograma MRP existente.

### Fase 4 — Rutas de salida y traslado con pasos y aprobaciones

- Salida por venta con reserva, preparación y despacho como pasos cuando la ruta lo define.
- Traslado entre depósitos con control de calidad opcional en destino.
- Aprobación por rol y por monto en pasos sensibles, con permisos finos existentes.

### Fase 5 — Tablero de flujo en Inventario

- Mercadería en curso por ruta y paso, antigüedad contra el tiempo esperado por paso, cuellos de botella por paso y responsable.
- Filtros por flujo, ubicación y responsable, con umbral de antigüedad para marcar atraso, todo parametrizable.

### Parametrización profunda asociada

Con el mismo criterio se parametrizan reglas que hoy están fijas en el código, priorizando las de mayor fricción diaria:

- **Conciliación bancaria:** pesos del puntaje por monto, fecha y texto, ventana de días para sugerir y umbral de auto-conciliación.
- **Autorizaciones por monto:** umbrales por rol para confirmar y anular ventas, compras y pagos.
- **Calidad con muestreo:** revisión total o por muestra según proveedor o producto, y tolerancia de cantidad y precio al recibir contra lo comprado.
- **Stock:** reserva de stock editable al presupuestar o al confirmar. (Bloquear o permitir venta sin stock por producto o canal pasó a §14, junto al POS.)
- **Precios:** descuento máximo por rol en venta general. (El descuento máximo en mostrador y el redondeo del vuelto en POS pasaron a §14.)
- **Tesorería:** días a fecha de cheques propios por cuenta y parámetros de recordatorios de promesas.
- **Notificaciones:** qué eventos generan tarea o correo, con plantillas ya editables.
- **Portal:** documentos visibles por rol de contacto y vencimiento de enlaces compartidos.
- **Acceso:** caducidad de sesión y mínimos de contraseña por empresa.

No se parametriza lo que manda la norma externa —tipos fiscales, unicidad de numeración, partida doble— ni las invariantes de datos: unicidad por empresa, snapshots inmutables y reversas por anulación.

### Decisiones ya tomadas

- Todo configurable, con valores por defecto que reproducen el comportamiento actual.
- El tablero de flujo vive en Inventario.
- Las operaciones nativas no se envuelven desde afuera: sus pasos son la ruta.

### Decisiones pendientes antes de la fase 1

- Si el paso de calidad de entrada nace obligatorio para productos con lote o series, o solo cuando la ruta lo declara.
- Si la cuarentena es una dedicada por depósito sembrada por el sistema, o una ubicación elegida en la ruta.
- Si las rutas se asignan solo por tipo de flujo, o también por canal, cliente o categoría de producto.

### Criterio de aceptación

- Una recepción de compra con ruta de tres pasos deja la mercadería no disponible hasta conformar el control, y disponible en el destino final al completar el último paso.
- Un traslado con paso de tránsito muestra la mercadería fuera de ambos depósitos mientras viaja.
- Sin rutas ni reglas configuradas, ventas, compras, POS y operaciones se comportan exactamente como hoy.

## 13. Buscador global de objetos — [COMPLETADA]

Hoy el buscador global tiene dos piezas separadas: la paleta Ctrl+K busca pantallas y productos, y el botón de escaneo de la barra resuelve códigos impresos y navega al documento. Falta la búsqueda de objetos por texto, que es lo que el usuario espera de un buscador global: tipear un cliente, un número de comprobante o el nombre de una receta y caer en la ficha.

### Fase 1 — Búsqueda de objetos desde la paleta, sin endpoint nuevo — implementada (`8c525a2`)

- La paleta suma fuentes sobre los listados que ya aceptan búsqueda: contactos por nombre, razón social y CUIT; ventas y compras por número y cliente; productos, que ya está; proyectos y empleados con sus campos de búsqueda actuales.
- Cada fuente aporta hasta 3 o 4 resultados agrupados por tipo, con debounce como el que ya usa productos y mínimo de caracteres.
- El match exacto por número de comprobante, código de barras o SKU va primero, con la misma prioridad que hoy tienen los productos exactos.
- Permisos y empresa los resuelve cada endpoint: quien no tiene permiso sobre una entidad simplemente no ve resultados de ese tipo, sin cambios de backend.

### Fase 2 — Endpoint único de búsqueda — implementada (`b1ee94d`)

- Si el fan-out por endpoints se nota lento o desordenado, unificar en un endpoint de búsqueda en el servidor con registro de proveedores por entidad, ranking propio y límite global.
- Incluir las entidades que hoy no buscan por texto en su listado, empezando por recetas.

### Criterio de aceptación

- Con Ctrl+K, buscar el nombre de un cliente lleva a su ficha, buscar un número de factura lleva a la venta, y buscar una pantalla sigue funcionando como hoy.
- Un usuario sin permiso de ventas no ve ventas en los resultados.

---

## 14. POS — reglas de mostrador pendientes — [COMPLETADA] (`310d0f8`)

La mejora visual del POS ya quedó implementada (tokens de diseño, bloque Último escaneado, foco y atajos visibles, feedback de escaneo): el detalle está en [COMPLETADOS.md](COMPLETADOS.md). Estos tres puntos salieron de la parametrización profunda de §12 porque tocan la misma pantalla y conviene hacerlos junto con el uso diario del mostrador:

- **Descuento máximo por rol en mostrador — implementado (`4be6b17`):** tope por grupo (`grupos.descuento_max_pos_pct`) con default de empresa (`pos_descuento_max_pct`), validación 403 en `procesarVentaPos` por ítem y global ponderado, admin/`*` sin tope, y tope visible en el mostrador.
- **Venta sin stock por producto o canal — implementado (`310d0f8`):** precedencia producto (`permitir_venta_sin_stock` en la plantilla) > canal (`venta_sin_stock_canales_json`: pos/ventas/woo/meli) > empresa (`pos_bloquear_sin_stock`), aplicada en POS y al confirmar ventas.
- **Redondeo del vuelto por denominación en POS — implementado (`8fdef92`):** paso configurable por empresa (`pos_redondeo_vuelto`), vuelto redondeado a la baja con la diferencia registrada en la venta (`redondeo_diferencia`).

- **Modo offline mínimo — implementado (`8fdef92`):** cola local en `localStorage` scoped por base, ticket provisional «Pendiente de sincronizar», badge con cantidad, reintento FIFO al evento `online` o con «Sincronizar ahora», e idempotencia por `client_tx_id`.
- **Recargos por medio de pago — implementado (`8fdef92`):** porcentaje (positivo o bonificación negativa) por medio de pago en `empresa_config.pos_recargos_json`, helper puro `calcularTotalesPos` compartido y línea tipo recargo/descuento en la misma transacción de venta+cobro.

### Criterio de aceptación

- Un cajero sin el permiso de descuento máximo no puede pasar el tope en una línea del POS; quien sí lo tiene, deja el descuento registrado en la venta.
- Con la red caída, una venta cobrada offline aparece una sola vez al reconectar (sin duplicar stock ni cobro) y queda visible en la cola de emisión pendiente hasta facturarse.
- Un recargo por tarjeta del X % eleva el total cobrado en ese porcentaje, con el detalle visible en la venta y en el arqueo de la sesión.
- Un producto bloqueado para mostrador no se vende en POS ni con el permiso por operación, pero sí por el canal que su regla permite.
- Con el redondeo activo, el vuelto ofrecido es múltiplo de la denominación configurada y el monto redondeado suma en el arqueo de la sesión.

---

## 15. Operación: backups, restauración y monitoreo — [COMPLETADA] (`310d0f8`)

Las tres piezas quedaron implementadas (detalle en [COMPLETADOS.md](COMPLETADOS.md)):

- **Backups programados:** copia de la base de cada empresa y del directorio de uploads con retención configurable, guardada fuera del directorio de la aplicación y verificable sin abrir la base a mano.
- **Restauración probada — implementada (`310d0f8`):** ensayo `POST /api/config/backups/:id/verificar` que extrae el `.sqlite` a un temporal aislado (local o S3 cifrado), corre `integrity_check` y conteos clave, y borra el temporal siempre.
- **Monitoreo por umbrales — implementado (`310d0f8`):** `GET /api/config/estado-operativo` con alertas configurables (antigüedad de backup, errores de correo 24 h, POS pendientes de CAE, tamaño del WAL) y tarjeta «Salud y umbrales» en Configuración → Backups.
- **Salud de integraciones:** último éxito y último error por canal y cuenta, para distinguir «no hay nada nuevo» de «hace días que no sincroniza».

### Criterio de aceptación

- Una restauración de prueba desde el último backup deja el sistema operativo con los datos del respaldo.
- Una cola de correo vencida sin procesar se ve en la pantalla de salud sin entrar a la base a mano.

---

## 16. Notificaciones a canales de Slack — [COMPLETADA] (`d731fc5`)

Slack como canal saliente de avisos operativos: el ERP avisa a un canal de Slack cuando ocurre un hecho relevante, sin que nadie tenga que entrar a mirar pantallas. Encaja con la arquitectura existente: los hechos ya se emiten por el bus de eventos de dominio (`venta.confirmada`, `orden.completada`, `nomina.confirmada`, `crm.oportunidad_ganada`, etc. y los listeners de `domainEvents.js` ya reaccionan creando tareas), y el despacho lo hace el worker compartido de §4.1 siguiendo el patrón del worker de `export_jobs` (una sola cola, reintentos y monitoreo). Nunca se llama a Slack dentro de la transacción del evento: el listener solo encola, el worker envía.

### Alcance por fases

**Fase 1 — Webhooks entrantes de Slack (saliente puro) — implementada, ver [COMPLETADOS.md](COMPLETADOS.md)**

- Backend y worker completos: `slack_webhooks` con URL cifrada con `cryptoVault`, `slack_reglas` por evento con canal destino, `umbral_monto` anti-spam y `plantilla` editable con variables `{{...}}`, cola `notificaciones_salientes` procesada por el worker compartido con reintentos acotados, listeners en `domainEvents.js` que solo encolan, textos con el número visible del documento (y enlace a la ficha solo con URL pública) y API CRUD `/api/slack/*` más `/api/notificaciones-salientes`.
- Pantalla de configuración incluida desde `657b074` (Configuración → Slack y notificaciones: canales cifrados, reglas con plantillas y monitor de colas/`worker-status`).

**Fase 2 — Bot de Slack (comandos e identidad verificada) — implementada (`d731fc5`):** verificación HMAC `v0:` con anti-replay de 5 minutos sobre el endpoint público de comandos, comandos de solo lectura `/vagnora stock|caja|pendientes` con respuesta Block Kit, `signing_secret` cifrado por canal (nunca devuelto en claro) y eventos extendidos `caso.cerrado`, `mp.pago_en_revision` y `backup.error`. El token de bot (`chat.postMessage`, hilos y MD) no se implementó: alcanza el webhook saliente + comandos entrantes firmados.

### Eventos prioritarios

1. **Operación y tesorería:** cierre de caja POS con diferencia de arqueo; error de emisión AFIP (CAE rechazado); vencimiento de cheques en 48 h (job diario del worker, no evento); fallos definitivos de correo, exportaciones o sincronización de canales (§15: la salud se avisa, no se descubre entrando a mirar).
2. **Comercial y producción:** venta confirmada sobre el umbral configurado (`venta.confirmada`); pedido Solicitado nuevo desde Mi portal (§5); orden de producción completada (`orden.completada`) y aviso de taller de etapa terminada (`orden.etapa_terminada`, hoy ya crea tarea); presupuesto aprobado o rechazado por el cliente desde el enlace portal; oportunidad ganada sobre umbral (`crm.oportunidad_ganada`).
3. **RRHH y administración:** solicitud de licencia nueva pendiente desde el portal; nómina liquidada (solo totales, a un canal privado: nunca detalle por empleado).

Anti-spam por diseño: umbrales por evento, resúmenes agrupados para lo repetitivo (stock bajo se avisa una vez por corrida, no por producto) y canal por tipo de hecho, para que cada canal sea una señal confiable y no un río de mensajes.

### Criterio de aceptación

- Confirmar una venta sobre el umbral deja un mensaje en el canal configurado con número y total, sin delay perceptible ni bloqueo de la venta si Slack está caído (queda en la cola y reintenta).
- Un webhook inválido o un Slack caído no rompe ningún circuito: el hecho queda registrado en `notificaciones_salientes` con su error, visible en la pantalla de salud (§15).
- Cambiar el canal destino de un evento en la configuración surte efecto sin reiniciar ni redesplegar.

---

## 17. Separación frontend/backend en servicios independientes — [DECISIÓN POSTERIOR DE DISEÑO]

Hoy frontend y backend se despliegan juntos: la SPA se sirve desde el mismo origen que la API. Si algún día se separan en dos servicios, la autenticación máquina-a-máquina ya está resuelta (las API Keys Bearer son independientes del origen y no cambian); lo que hay que redeseñar es solo la **sesión de navegador**:

- Estado actual: cookie de sesión opaca y revocable (`calc_sid`, HttpOnly, `SameSite=Lax`, 30 días, tabla `sesiones`), cookie `calc_db` firmada para la selección de empresa/base, **sin tokens CSRF** (la protección es el mismo origen) y frontend sin build servido desde el backend.
- **Opción recomendada — servicios separados, mismo dominio:** frontend y backend como servicios distintos detrás de un proxy inverso (`/` al frontend, `/api/*` al backend). La cookie sigue siendo first-party, `SameSite=Lax` alcanza y la autenticación no cambia en absoluto. Es la separación de despliegue sin costo de autenticación.
- **Subdominios del mismo dominio registrable (`app.` + `api.`):** la cookie sigue siendo same-site, pero se suma CORS con credenciales y origen explícito (nunca `*`) más un token CSRF (doble-submit o header custom en mutaciones). La sesión opaca revocable se mantiene tal cual.
- **Dominios completamente distintos:** cookie `SameSite=None; Secure`, CORS estricto, CSRF obligatorio, y los enlaces de recupero/portal deben apuntar al origen del frontend (el campo `url_publica` de la empresa, pensado para ejemplos de API, sirve de base).
- **JWT (access + refresh) solo si aparece un cliente no-navegador** (app móvil o terceros embebiendo): a cambio se pierde la revocación inmediata que hoy dan las sesiones en servidor (desactivar usuario o cambiar contraseña corta al instante), salvo blocklist, y aparece el riesgo XSS según dónde se guarde el token.
- **OAuth2/OIDC con proveedor externo solo si se necesita SSO, MFA o login social.** Para integraciones máquina-a-máquina alcanza con las API Keys actuales (expiración, rotación, whitelist de IP y permisos) sin operar un IdP.

Implicancias colaterales al separar: la selección de empresa debería resolverse solo del lado servidor desde la sesión (dejando `?db=` para desarrollo), los PDF/descargas autenticadas por fetch necesitan credenciales CORS cross-origin, y las imágenes públicas subidas siguen funcionando como `<img>` cross-origin sin cambios.

### Criterio para revisitar

- Se implementa cuando el despliegue lo exija (escalar frontend y backend por separado, CDN propio, o un cliente no-navegador), empezando por la opción de proxy mismo dominio.
- Cualquier opción que se elija mantiene la revocación inmediata de sesiones y el modelo de permisos actual; cambiar el tipo de autenticación sin ese requisito no se justifica.


---

## 18. Menú y RBAC — ajustes de auditoría (menú sin huérfanos y grupos completos) — [COMPLETADA] (`52d8910`)

Ajustes de navegación y permisos que surgieron de la auditoría de menús/RBAC, implementados y commiteados en `dev` (`52d8910`); el detalle vive en [COMPLETADOS.md](COMPLETADOS.md):

- **Flotas al grupo Inventario:** el ítem «Flotas» pasó del grupo Proyectos al grupo Inventario en `public/lib/appShell.js` (corresponde a su menú «Stock»).
- **Margen consolidado visible:** ítem nuevo «Margen consolidado» (`/reportes/margen-consolidado`, `tesoreria.ver`) en el grupo Tesorería; la ruta existía pero no tenía acceso por menú.
- **Permiso explícito en Configuración:** «Ajustes de Empresa» (`/configuracion`) y «Bases de Datos» (`/bases-datos`) con `perm: 'sistema.config'` (antes visibles para cualquier usuario logueado).
- **Importación alineada con la API:** «Importación y Exportación» visible con `sistema.importar` **o** `sistema.config` (atributo `data-perm-any` en el shell), como ya permitía la ACL de `/api/importar` y `/api/json/`.
- **Casos y Flotas en grupos no-admin (`src/db/seed.js`):** Operaciones suma `casos.ver/editar` y `flotas.ver/editar`; Depósito suma `flotas.ver`; Vendedor suma `casos.ver`. Por el criterio idempotente de `seedMissingByKey`, aplica a bases nuevas sin tocar grupos de instalaciones existentes.
- **`GET /api/config` sin gate estricto (decisión verificada):** la consumen vistas no-admin (catálogo, plantillas, etapas, impuestos), así que no lleva `sistema.config`; a cambio se confirmó que `getEmpresaConfig` devuelve la fila sanitizada (`sanitizeEmpresaRow`: sin clave privada AFIP, sin tokens TA y sin clave SMTP, solo booleanos de presencia) y el resto son catálogos operativos sin credenciales.
- **Catálogo alineado:** `sistema.usuarios` sumado a `permissions` de `base-auth` en `src/modules/manifests.js`.

### Criterio de aceptación

- Un usuario del grupo Operaciones ve Flotas en Inventario y puede abrir Casos; uno de Consulta no ve «Ajustes de Empresa» ni «Bases de Datos» en el menú.
- Un usuario solo con `sistema.importar` ve «Importación y Exportación» y la API le responde; sin ninguno de los dos permisos, no la ve.
- `GET /api/config` con usuario no-admin responde los catálogos sin ninguna clave secreta en la respuesta.

---

## 19. Logística externa y tracking de envíos (`operaciones_stock`) — [FASE 0 Y BASE DE FASE 1 IMPLEMENTADAS; resta contrato real]

Fase 0 y la base de la Fase 1 (configuración cifrada y adaptadores sin credenciales reales) están implementadas (`8fdef92`); resta el contrato comercial y las credenciales reales de cada proveedor. Dos fases:

**Fase 0 — Link directo al tracking (sin contrato, sin costo):**

- Helper `linkSeguimientoEnvio(operacion)` en `public/lib/format.js` (junto a `linkMapa`): arma la URL pública de seguimiento del transportista a partir de `metodo_envio_id`/`codigo_seguimiento` (Correo Argentino, Andreani, OCA, OCASA y transporte propio), con fallback a búsqueda por código cuando el transportista no tiene URL conocida.
- Visible en la ficha de la operación de stock y en la hoja de ruta, sin registrar nada nuevo.

**Fase 1 — API de logística (a demanda, con contrato comercial activo):**

- Tabla `logistica_config` empresa-scoped espejo de Drive/S3: credenciales cifradas con `cryptoVault` (`enc:v1:`), nunca en texto plano ni en logs.
- Adaptadores REST con `fetch` nativo y timeouts para **Correo Argentino (MiCorreo/Paq.ar)** y **Andreani API v2** (etiqueta, seguimiento y eventos de estado sobre la operación).
- **OCA e-Pak** y **OCASA** solo si hay un cliente con contrato activo que lo requiera: son integraciones contractuales, no genéricas.

### Criterio de aceptación

- Con la Fase 0, cualquier remito con código de seguimiento muestra el link al tracking de su transportista en un clic.
- Con la Fase 1, generar la etiqueta y consultar el estado de un envío a Andreani o Correo Argentino se hace desde la operación, con credenciales cifradas y errores legibles que no rompen el remito.

---

## 20. Mapas y Flotas — evolución futura sobre el MVP — [PENDIENTE CONDICIONAL]

El MVP ya está implementado (geocodificación manual Nominatim, links directos a Google Maps/Waze vía `linkMapa`, módulo Flotas con vencimientos al calendario y hojas de ruta con paradas). Esto es evolución opcional, solo si un cliente lo requiere:

- **API Key opcional de Google Maps:** autocomplete de direcciones exacto y datos de tráfico en la hoja de ruta, detrás de una clave configurable por empresa; la base sin costo (Nominatim/OSM + links directos) se mantiene como defecto.
- **Mapa embebido opcional (Leaflet/OSM):** mini-mapa en la ficha de Contacto (con sus `lat`/`lng`) y en el detalle de la Hoja de ruta (paradas numeradas), sin dependencia runtime nueva más allá de Leaflet servido con el frontend si se decide incluirlo.

### Criterio de aceptación

- Sin clave de Google configurada, el sistema sigue geocodificando con Nominatim y navegando con links directos, igual que hoy.
- Con el mapa embebido activo, la ficha de un contacto geocodificado y una hoja de ruta confirmada muestran el punto y las paradas sobre el mapa.

---

## 21. Integración con un sistema externo de manufactura — [DECISIÓN DE ARQUITECTURA]

Decisión vigente: **no forkear Vagnora ERP** para integrar un sistema externo de manufactura. La integración es desacoplada, reutilizando la superficie pública ya endurecida:

- **API Keys + webhooks HMAC:** el sistema externo consume la API REST v1 con su API key (whitelist de IP, rate-limit 429 con `Retry-After`) y Vagnora le despacha eventos fabriles firmados (órdenes, etapas, remitos de taller) por los webhooks salientes existentes; los reintentos y la cola de entregas ya existen.
- **Módulo `APP` opcional:** si algún día se requiere UI propia dentro del ERP, entra como módulo opcional más en `moduleRegistry` (con su manifiesto, permisos y `routePrefixes`), nunca como bifurcación del código.


### Criterio de aceptación

- Un evento de orden/etapa de Vagnora llega firmado al sistema externo y es verificable por HMAC; sin clave válida, la API responde 401/429 según corresponda.
- Apagar el módulo (o no instalar la integración) no afecta en nada la operación del ERP.

---

## 22. Escalabilidad / Base de datos (condicional) — [DECISIÓN POSTERIOR]

Decisión vigente: **SQLite WAL sigue siendo el estándar local-first** (single-tenant, monolito modular, cero dependencias runtime). La migración a PostgreSQL se evalúa **solo** si aparece un requisito concreto de escalado horizontal multi-instancia o de alta concurrencia de escritura por tenant; en ese caso pesan a favor el RLS nativo por empresa, `JSONB` y `NUMERIC` precisos.

Mientras tanto, se va aislando la sintaxis específica de SQLite en `src/db/` de forma incremental (los servicios hablan con repositorios, no con SQL dialecto), para que esa evaluación —si llega— sea un cambio de capa de persistencia y no una reescritura.

### Criterio para revisitar

- Hay un cliente real que necesita varias instancias concurrentes sobre la misma base o escritura concurrente sostenida por tenant.
- Sin ese requisito, no se justifica migrar: SQLite WAL cubre la operación local-first actual.

---

## 23. Confianza verificable: diligencia del taller, comunicaciones fehacientes y cupo progresivo — [EN CURSO]

Sobre el módulo fiduciario ya implementado (sellos Ed25519, escrow registral por hitos, timelocks, scoring y declaraciones del taller, apagado por defecto), se suman las piezas que le dan valor **sin necesidad de ninguna ley**: la confianza en el taller se construye con historial verificable, no con promesas.

### Fase 1 — Diligencia debida del taller (CDD) y comunicaciones fehacientes (en curso)

- **Diligencia del taller**: checklist por taller con F.931, ART, bancarización (CBU) y constancias, cada ítem con estado y vencimiento. El certificado se calcula: `Vigente` solo si todos los ítems están listos y ninguno vencido; `Vencido` si alguno venció; `Incompleto` si falta documentación. Los vencimientos aparecen en el calendario unificado.
- **Comunicaciones oficiales**: nota a un taller/proveedor con asunto y cuerpo, sellada criptográficamente (mismo motor de sellos), con destinatario, plazo de acuse y acuse registrado desde el portal. Vencido el plazo sin acuse, la comunicación queda `Vencida` por el timelock diario. Reemplaza al «avisado por mensaje» en reclamos formales.

### Fase 2b — Índices económicos y monto de hito indexado (en curso)

- **Tabla genérica de índices** (`indices_economia`): series IPIM, IPC, UVA y BADLAR por fecha, cargadas a mano o por CSV. Es la generalización de `cotizaciones_moneda` (que ya cubre el dólar) para cualquier serie oficial.
- **Hito indexado**: al generar los hitos, el monto se guarda también en unidades indexadas (`monto_uci` + snapshot de serie/fecha/valor). Al liberar, el pago se genera por el equivalente vigente. Sin cotización para la fecha no se libera: nada de fallback silencioso a valor nominal.
- **RECPAM / revalúo de saldos en moneda extranjera**: ítem contable separado (asiento de reexpresión al cierre mensual, RT 6 / IAS 29). No se mezcla con el escrow: se implementa cuando un contador lo pida para una empresa alcanzada por la norma.

### Fase 2 — Cupo progresivo y señales de imposibilidad

- **Cupo operativo por taller**: según el scoring ya calculado, cada taller tiene un máximo de trabajo simultáneo (unidades en etapas no recepcionadas). Asignar por encima avisa (no bloquea) en la orden.
- **Declaración con ubicación**: capturar lat/lng en la declaración del taller y alertar distancias imposibles entre recepciones simultáneas (mismo contacto, dos lugares lejos en minutos).

### Fase 3 — Solo con contraparte real (módulo activo + ente liquidador)

- Pauta de escrow paramétrica por tipo de hito, clearing por lote de pagos a talleres, revocación de certificados de firma si el taller contrafirma, y transmisión al nodo fiduciario por los webhooks existentes.
- Sin contraparte, esta fase no se construye: el escrow sigue siendo registral y el pago lo ejecuta Tesorería.

### Criterio de aceptación

- Con el módulo apagado no se crea ni se muestra nada de esto; con el módulo activo, un taller sin ART vigente se ve `Vencido` en su ficha y en el calendario antes de asignarle la próxima etapa.
- Una comunicación fehaciente queda sellada al enviarse, el taller acusa desde su portal y, sin acuse, el timelock la marca `Vencida` sin intervención manual.

---

## 24. Facturas de Crédito MiPyME: seguimiento posterior a la emisión — [CONDICIONAL]

La **emisión** de FCE ya está implementada y probada en mocks: tipos 201/206/211 (y NDE/NCE) viajan por el mismo WSFEv1 que el resto de la facturación, con CBU obligatorio (`afip_cbu_fce`), opción de transferencia SCA/ADC y fecha de vencimiento de pago obligatoria. No se necesita ningún webservice nuevo para emitir.

Lo que falta es el **ciclo de vida posterior** dentro de Vagnora, hoy gestionado en el portal de AFIP y en el banco/factor:

- **Estado de aceptación**: expresa, tácita (al vencer el plazo sin rechazo) o rechazada, visible en la cuenta corriente y en el detalle de la venta fiscal.
- **Vencimiento de aceptación tácita en el calendario unificado**, con aviso previo al vencimiento.
- **Transferencia/cesión**: registro de endoso o cesión a banco/factor (entidad, fecha, descuento aplicado) vinculado a la factura.
- **Consulta de estado**: cuando aparezca el caso de uso real, evaluar el servicio de consulta de AFIP; hasta entonces, carga manual del estado con fecha.

### Criterio de aceptación

- Una FCE emitida muestra su estado de aceptación en Tesorería y su vencimiento de aceptación tácita aparece en el calendario.
- Al registrar la cesión a un factor, la factura deja de figurar como cobrable por la empresa y el descuento queda como cargo en la cuenta corriente.

### Cuándo se construye

Solo si un cliente descuenta FCEs de forma habitual. Hasta entonces, la emisión actual alcanza y el seguimiento sigue en AFIP/banco.

---

## 25. Características habilitables por módulo: próximos candidatos — [COMPLETADA salvo la cola offline de POS]

El framework ya existe y está cerrado: cada manifiesto declara `features[]`, el estado efectivo vive en `features_json` por empresa con fallback a las columnas legadas, `FeatureFlagsService` es el único lector, y los casilleros se administran en Aplicaciones y Módulos con gate `sistema.config` (`PUT /api/modules/:id/features/:key`). Ya son características `rrhh.fichajes` (encendida por defecto, con columna legada) y `ventas.catalogo_publico` (apagada por defecto, con columna legada).

### Criterio para que algo sea característica

Es un subsistema completo dentro de un módulo que ya está activo, que se puede apagar limpio sin romper datos ni referencias, y cuyo default reproduce el comportamiento actual de las bases existentes. Lo que es preferencia con valor (decimales, formatos, topes, políticas por canal) va como parámetro en Configuración → Parámetros técnicos. Lo que necesita credenciales se habilita al configurarse (WooCommerce, Mercado Libre, Mercado Pago, SMTP, Drive, S3, Slack). La infraestructura del servidor (conexión segura, proxy de confianza, HSTS, clave de bases, modo demo) queda en el entorno y se audita en Diagnóstico del entorno. Los permisos finos no son características: ya tienen su propio sistema.

### Candidatos en orden

- **`base-config.google_sheets` y `base-config.google_docs`** (apagadas): hoy son columnas booleanas propias de la configuración de Drive que gobiernan los scopes incrementales. Migrarlas al framework con el mismo fallback que fichajes y catálogo.
- **`pos.offline`** (apagada): el casillero está declarado y apagado por defecto; la cola de ventas sin conexión y su sincronización quedan como construcción futura (deliberadamente apagada, nunca el alta normal de ventas).
- Declaradas en esta pasada, todas con su default de comportamiento actual: `base-config.google_sheets`/`google_docs` (apagadas; el alcance se suma si la feature o la columna legada está activa), `inventario.rutas_stock` (encendida; apagada, el servicio no evalúa reglas push/pull ni por stock mínimo y la pantalla se oculta), `rrhh.reclutamiento` (encendida; apagada, las rutas de vacantes y postulantes responden desactivado y la pantalla se oculta), `crm.webhook_leads` (encendida; apagada, el webhook público responde como inexistente) y `ventas.presentaciones` (apagada; migrada desde la preferencia `usa_presentaciones_ventas`, que sigue siendo la columna legada de respaldo).
- **`inventario.rutas_stock`** (encendida): el push/pull automático entre ubicaciones y su tablero. Apagada, los listeners dejan de evaluar reglas y la pantalla se oculta. Encendida por defecto para no cambiar el comportamiento de quien ya las usa.
- **`rrhh.reclutamiento`** (encendida): vacantes, postulantes y conversión a empleado. Apagada, la solapa y sus rutas dejan de operar sin tocar legajos.
- **`crm.webhook_leads`** (apagada): el endpoint público de leads. Superficie sin sesión: merece su casillero además del slug configurado.
- **`ventas.presentaciones`** (apagada): hoy es la preferencia `usa_presentaciones_ventas` en Parámetros técnicos. Es una capacidad de operación de ventas y stock, no un valor.
- **`afip.fce_seguimiento`** (apagada, futura): se declara recién cuando se implemente el seguimiento posterior de FCE de §24, para que nazca apagada.

### Criterio de aceptación

- Cada candidata nueva aparece como casillero en Aplicaciones y Módulos con su default de manifiesto, y apagarla oculta su pantalla y detiene su proceso sin errores ni datos huérfanos visibles.
- Con la característica apagada, sus rutas responden como inactivas y ningún worker ni listener la ejecuta en segundo plano.
- Las bases existentes conservan el comportamiento actual sin migración manual: el default del manifiesto manda hasta que alguien toque el casillero.

---

## 26. Conversaciones: cifrado, TURN y Web Push — [COMPLETADA por implementación y decisiones cerradas]

La app Conversaciones ya tiene adjuntos autenticados (solo se sirven a quien puede ver el mensaje), límite de conexiones SSE por usuario, presencia, tiempo real por SSE y llamadas 1 a 1 por WebRTC con señalización propia. Lo que sigue es de otra capa:

- **Cifrado en reposo**: hoy los cuerpos de mensaje viven en texto plano en SQLite y los adjuntos en disco, servidos solo con sesión. Cifrar el cuerpo con `cryptoVault` rompe la búsqueda del servidor sobre el texto (habría que buscar por índice o descifrar en cada lectura), y SQLCipher no está disponible en `node:sqlite`. Decisión pendiente si un cliente lo exige por compliance.
- **Cifrado extremo a extremo**: incompatible con las funciones que corren en el servidor (buscador, bots de suscripciones y recordatorios, vista previa de enlaces). Solo tendría sentido con una decisión de producto explícita.
- **Servidor TURN**: implementado como proceso hijo (coturn) levantado por el propio servidor, con ICE que suma TURN cuando está configurado por entorno o el binario está disponible; sin binario, el sistema sigue solo con STUN y lo avisa por log. Pendiente operativo en cada despliegue: instalar coturn y abrir sus puertos.
- **Web Push**: implementado sin librerías (claves VAPID generadas por servidor y guardadas cifradas, cifrado de payload RFC 8291, suscripciones por usuario y dispositivo, service worker propio y activación desde Preferencias). Las notificaciones nuevas se empujan a los dispositivos suscriptos además del correo y la campana en pantalla.
- **Web Push del navegador**: las notificaciones hoy llegan por SSE con la app abierta, por la Bandeja de entradas y por correo. Push con la pestaña cerrada requiere claves VAPID del servidor, service worker y suscripciones por dispositivo: decisión de despliegue, no de código.
- **Previsualización de enlaces por batches**: hoy cada preview de YouTube baja la página y después consulta oEmbed en serie (650–900 ms por URL, medido en log) y el frontend pide una por vez con cola de 3 e IntersectionObserver. Orden propuesto: 1) paralelizar página y oEmbed dentro de `obtenerPreviewLink` (son independientes: el oEmbed solo necesita el ID de la URL), 2) caché en servidor con TTL para las URLs ya vistas, porque hoy el caché vive solo en el navegador por sesión y cada carga del hilo repite las consultas, 3) endpoint batch que reciba las URLs del hilo visible y devuelva todas las previews en una respuesta, con concurrencia acotada en el servidor y el mismo anti-SSRF por URL. El batch solo si después de 1 y 2 la carga del hilo sigue pesando.

### Criterio de aceptación

- Cifrado en reposo: los adjuntos ya viajan cifrados y solo se sirven a quien puede ver el mensaje. El cuerpo de los mensajes sigue en texto plano a propósito —cifrarlo rompería el buscador, el bot y las vistas previas del servidor— y solo se revisa si un cliente lo exige por compliance. El cifrado extremo a extremo queda descartado por incompatible con esas mismas funciones.
- Con TURN instalado en el despliegue, dos usuarios detrás de NAT simétricos completan una videollamada sin red local; sin el binario, el sistema avisa por log y sigue con STUN.
- Con Web Push activado en un dispositivo, una mención llega con la pestaña cerrada y el clic abre la conversación en el mensaje.
- Con el batch de previews, abrir un hilo con varias previews de YouTube las resuelve en una sola ronda de pedidos y las repetidas salen de la caché del servidor sin nueva consulta externa.

## 27. Proyecciones y eficiencia: pronóstico de ventas, lead time aprendido y visor de errores — [COMPLETADA]

Sobre lo que ya existe (flujo de stock y de caja proyectados desde documentos cargados, cronograma de abastecimiento con lead time por insumo, rendimiento de centros de trabajo, logs en archivo con purga a 30 días y roles de error en esta pantalla), faltan tres piezas:

- **Pronóstico de ventas**: hoy ninguna pantalla estima la demanda futura desde el histórico. Se agrega un promedio semanal por producto/plantilla sobre las últimas 12 semanas de ventas confirmadas, con proyección a 4 semanas, visible en el Flujo de Stock. (Hecho: servicio, endpoint y solapa nueva en el Flujo de Stock.)
- **Lead time real por taller**: el lead time se carga a mano por insumo o global y las etapas usan `dias_estimados` manuales. Se calcula el promedio real de duración de etapas (inicio real a fin real, últimos 180 días, mínimo 3 muestras) por taller para contrastarlo con el estimado en el cronograma. (Hecho: endpoint y tabla en la misma solapa.)
- **Visor de errores**: los errores quedan en `error-AAAA-MM-DD.log`, pero hay que abrir el archivo para verlos. Se expone una lectura de los últimos errores en el Diagnóstico del entorno, con gate `sistema.config`. (Hecho: endpoint y lista en el Diagnóstico.)

### Criterio de aceptación

- El Flujo de Stock muestra el pronóstico semanal por producto y su proyección a 4 semanas, calculado solo desde ventas confirmadas/entregadas.
- El cronograma exhibe el lead time real promedio por taller cuando hay al menos 3 etapas cerradas en 180 días; sin muestras, no sugiere nada.
- El Diagnóstico del entorno lista los últimos errores del servidor sin abrir archivos, y el resto de la pantalla queda igual.
