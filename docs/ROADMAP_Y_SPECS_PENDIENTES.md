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
