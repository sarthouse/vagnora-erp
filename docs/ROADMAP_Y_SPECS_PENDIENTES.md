# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente, en orden de prioridad.



## 1. Decisiones vigentes de canales

- Diario **interno por defecto** en canales (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

---

## 2. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 3. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 4. Correo — expansión del dominio (`base-correo`)

El correo ya existe como dominio propio de la capa base (**no** como app desactivable: de él dependen el recupero de contraseña, los adjuntos persistidos y los avisos internos; la conexión SMTP sigue en `base-config`). Estado actual: plantillas con variables, firmas (predeterminada por empresa), envío a contactos o email suelto, adjuntos desde Archivos o nuevos, registro `Enviado`/`Fallido` con reintento manual programado (1 h → 6 h → 24 h) y pantalla en *Configuración → Correo* (permiso `sistema.mail`).

Expansiones posibles, por prioridad:

1. **Reintento automático:** worker interno que procese los `mail_envios` pendientes vencidos al arrancar y periódicamente (con `runWithDatabase` por base, como los workers salientes de canales), con tope de intentos antes de marcar el envío como fallido definitivo y avisar. Hoy el reintento es manual desde la pantalla.
2. **Envíos automáticos por evento:** binding plantilla↔evento de dominio (venta confirmada al cliente, etapa terminada al taller, vencimientos AFIP/de stock) con opt-in por plantilla y variables del evento; el registro de envío es el mismo y auditable.
3. **Campañas a segmentos:** envío a una lista de contactos (clientes/proveedores/talleres por categoría/tipo) con variables por destinatario, un registro por persona, respeto a `acepta_marketing` y progreso visible; sin tracking de aperturas.
4. **Adjuntos generados al vuelo:** PDF de venta/compra/orden adjunto sin persistirlo antes como adjunto (buffer directo al MIME), además de los archivos ya guardados en el servidor.
5. **Firma y remitente por usuario:** firma personal del usuario logueado con prioridad sobre la predeterminada de la empresa, y remitente (`from`) elegible por envío cuando el SMTP lo permite.
6. **Bandeja de entrada (IMAP) — solo si se pide:** lectura de respuestas y rebotes con un cliente IMAP propio sin dependencias; esfuerzo mayor y superficie nueva, queda como decisión separada.


---

## 5. Pedidos del cliente desde Mi portal — [PLANIFICADO, SIN IMPLEMENTAR]

El cliente autenticado (usuario vinculado a un contacto con `portal.acceder`) ya ve sus documentos en Mi portal. El paso siguiente es que pueda **originar** trabajo desde ahí: un pedido directo de producción o una solicitud de presupuesto, sin que producción tenga que cargar la curva a mano desde una llamada o un mensaje.

### Por qué encaja sin circuito paralelo

Los dos documentos ya existen y ya tienen su circuito completo del lado interno:

- **Pedido de producción** (`pedidos` + `pedido_lineas` + snapshot de insumos): nace desde la curva y de ahí sigue a órdenes de producción. Un pedido del portal es el mismo documento con `contacto_id` del cliente y cantidades por variante.
- **Presupuesto** (`presupuestos` + ítems): el cliente ya puede aprobarlo o rechazarlo online por el enlace portal con identidad y huella del contenido, y aprobado se convierte a pedidos con el flujo existente. Falta solo el alta originada por el cliente.

### Alcance por fases

**Fase 1 — Pedido directo de producción**

- Pantalla propia en Mi portal (`/mi-portal/pedidos/nuevo`): elegir modelo entre las plantillas fabricables activas, cargar cantidad por variante —la curva de talles, igual que adentro— y opcionalmente fecha deseada y observaciones.
- Endpoint autenticado acotado al contacto de sesión (`POST /api/portal-auth/mis-pedidos`): valida que la plantilla sea fabricable, que cada variante pertenezca a esa plantilla y que las cantidades sean positivas. Crea el pedido con el servicio existente (`createPedido`, que ya genera el snapshot de insumos) en estado **Solicitado** (decisión cerrada): el SSOT ya lo contempla como `ESTADOS_PEDIDO.SOLICITADO` con transiciones a Confirmado (aceptación del equipo interno) y a Cancelado (rechazo), para distinguirlo de los pedidos cargados adentro, que nacen en Borrador.
- Solapa **Mis pedidos** en Mi portal: lista con número, modelo, cantidades, fecha estimada, estado y órdenes vinculadas. El equipo interno lo confirma o ajusta desde la pantalla de Pedidos de siempre (la acción masiva de confirmación debe incluir también los Solicitado, hoy filtra solo Borrador); ningún circuito nuevo del lado interno.
- Vista **Mis remitos** en Mi portal: las operaciones de stock del contacto como documentos, renombradas por tipo —entregas para el cliente, recepciones y devoluciones para el proveedor, remitos a taller y devolución de remanente para el taller— todas con su PDF. Hoy esa información ya está disponible mezclada en «Mis operaciones de stock»; la vista dedicada es el filtro con nombre propio (el ajuste no aparece nunca porque no lleva contacto).

**Fase 2 — Pedido de presupuesto**

- La misma pantalla ofrece «Pedir presupuesto» en vez de pedido directo: crea un **Presupuesto en Borrador** a nombre del contacto con los ítems explotados de la receta y los precios de la lista del cliente (`resolverPrecioLista` con su `lista_precio_id`), nunca costos internos.
- Requiere un método nuevo en el servicio de presupuestos: el alta actual (`savePresupuestoSnapshot`) trabaja sobre la curva global activa y no sirve tal cual para un alta por contacto con líneas propias. El nuevo método reutiliza la explosión de receta existente y guarda el snapshot de ítems igual que el flujo interno.
- El equipo ajusta precios y confirma el presupuesto desde su pantalla actual, lo envía por el enlace portal que ya existe, el cliente aprueba online con su decisión registrada, y la conversión a pedidos es la existente desde el presupuesto aprobado.

**Fase 3 — Seguimiento y comodidades**

- El cliente sigue su pedido hasta la orden de producción: estado del pedido y de sus órdenes, sin acceso a costos ni a datos internos.
- Repetir un pedido anterior en un clic, y catálogo visible con foto y ficha por modelo si se pide.

### Reglas de seguridad y criterio de aceptación

- Todo nace y se lee acotado al contacto de la sesión (`portal.acceder` + vínculo): ningún parámetro del cliente puede apuntar a otro contacto, otra plantilla no fabricable o precios fuera de su lista.
- El cliente nunca ve costos, insumos valorizados ni datos de otros clientes.
- Aceptación fase 1: un cliente logueado crea un pedido con dos variantes y lo ve en Mis pedidos como Solicitado; el equipo lo confirma adentro y eso dispara el circuito normal de órdenes e insumos sin cargar nada dos veces.
- Aceptación fase 2: un pedido de presupuesto llega como Borrador con precios de la lista del cliente, se confirma adentro, el cliente lo aprueba por el enlace portal y se convierte a pedidos sin retrabajar la curva.

---

## 6. Licencias de salud, paternidad y ART — [PENDIENTE]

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

## 7. Registros de entrada y salida: usuarios y empleados (tablas distintas) — [PENDIENTE]

Son dos registros diferentes, con propósitos y pantallas propias; no se mezclan en una sola tabla.

### 7a. Accesos de usuarios del sistema

Hoy la sesión es efímera: la fila vive en `sesiones` mientras dura el login y se borra al salir, al desactivar la cuenta o al cambiar la contraseña; no queda historial de quién entró, cuándo ni desde dónde.

- **Tabla nueva `accesos_usuarios`** (append-only, sin borrado por operación normal): `usuario_id`, `empresa_id`, base activa, evento (`login`, `logout`, `login_fallido`, `cambio_empresa`), fecha y hora, IP y user-agent resumido, resultado. Nunca token ni contraseña.
- Los intentos fallidos de login se registran igual que los correctos (el rate-limit actual no deja rastro consultable).
- Pantalla en Usuarios: último acceso y actividad reciente por usuario; exportación para auditoría de seguridad.
- Política de retención: purga por antigüedad configurable, nunca durante la sesión vigente.

### 7b. Fichajes de empleados (jornada)

Hoy las novedades de horas se cargan a mano como `nomina_entradas_trabajo` por período (horas extra, feriado trabajado, ausencia injustificada); no hay registro de entrada/salida real del día.

- **Tabla nueva `empleado_fichajes`**: `empleado_id`, tipo de evento (`entrada`/`salida`), fecha y hora, origen (`manual` RRHH, portal, reloj/biométrico futuro), observaciones y usuario que cargó el ajuste manual. La jornada se arma por pares entrada/salida del mismo día.
- RRHH puede corregir o completar fichas faltantes con motivo obligatorio; el fichaje nunca se pisa, se ajusta con un evento nuevo que lo contrarresta.
- De las jornadas confirmadas se sugieren las novedades de liquidación (`nomina_entradas_trabajo` en Borrador: horas normales, extras 50/100, feriado trabajado), que RRHH confirma antes de liquidar; el fichaje solo no liquida nada automático.
- Sin geolocalización ni biometría en esta etapa: el origen queda como campo para sumar un reloj externo después.

### Criterio de aceptación

- Deshabilitar y rehabilitar un usuario deja constancia en `accesos_usuarios` junto con sus logins y logouts, visible desde su ficha.
- Un empleado ficha entrada y salida desde el portal, RRHH ve la jornada armada y confirma las novedades sugeridas para la liquidación del período.
