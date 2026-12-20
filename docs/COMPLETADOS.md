# Completados — Changelog de especificaciones cerradas

> Una línea por ítem: qué se entregó y dónde verificarlo (código/tests/commits). El detalle de diseño original queda en el historial git del roadmap.
> **Convención:** al cerrar un ítem del roadmap se agrega su línea acá y el ítem deja de existir en el roadmap (sin punteros). Las referencias §N de este changelog usan la numeración vigente al momento del cierre (renumerado el 2026-12-12).

## 2026-12-20 — Despacho compartido, CRM conversacional, Slack y WhatsApp entrante

### Base y despacho
- · **§4.1 Worker de despacho compartido (`dispatchWorkerService`):** cola única extensible (`mail` con tope de 5 intentos, `crm_outbox`, `telegram_polling`, `notificaciones_salientes`) con `runWithDatabase`, guard anti-solape y `getStatus()` en memoria (`3fb8ce7`).
- · **Integraciones — riesgos operativos (Bloque A):** NC automática idempotente en reembolso/cancelación de WooCommerce (sin anular el cobro, con advertencia visible en `sync_error` del pedido), fallback de cuenta de cobro avisado en WooCommerce y Mercado Libre (observación en el cobro + `sync_error` en el espejo), y evento `mp.pago_en_revision` por `domainBus` cuando un pago MP ya cobrado pasa a mediación/reembolso/contracargo (`c1e665b`).
- · **Buscador global en paleta `Ctrl+K` (§13 Fase 1):** `public/lib/cmdPaletteSearch.js` con los 6 tipos de objeto (contactos, ventas, compras, productos, proyectos, empleados), filtrado por permisos de lectura, debounce de 250 ms con descarte de respuestas viejas y `search` agregado a `listEmpleados` (`8c525a2`).
- · **Limpieza de tests:** fusión de `dispatchWorker.test.js` + `dispatchWorkers.test.js` en un solo archivo (sin repetir la aserción de aislamiento) y unificación de `helpers/isolatedDb.js` (`fn(dbName, conn)`) en `seed.test.js` (`76fde3e`).
- · **Accesos de usuarios (§7a):** tabla append-only `usuarios_accesos` con hooks en `login_ok`/`login_fallido` (usuario inexistente, password inválida, cuenta inactiva o credenciales faltantes, sin guardar nunca la contraseña), `logout` y `cambio_empresa` —todos envueltos para no bloquear jamás el login—; endpoints `GET /api/usuarios/:id/accesos` y `GET /api/accesos` (gate `sistema.config`), campo `ultimo_acceso_en` en el listado de usuarios y sección «Últimos accesos» en la ficha (`85123bb`).
- · **Reportes de nómina (§11 Fase 1):** LSD consolidado del período (cabecera única `01` reutilizando el generador por liquidación), archivo bancario CSV genérico (CBU/importe/referencia, excluidos por CBU inválido reportados y cuadre verificado contra el neto total, con resumen previo `formato=json`) y exportación del papel de trabajo F.931 a CSV y a PDF declarativo, con acciones en el detalle de liquidación (`c794886`).
- · **Correo — Bindings plantilla↔evento (§4 Fase A):** tabla `mail_event_bindings` empresa-scoped (ningún binding nace activo), listeners desacoplados en `domainEvents.js` para `venta.confirmada`, `crm.oportunidad_ganada` y `orden.etapa_terminada` que solo encolan en `mail_envios` (el worker `mail` despacha y queda registro auditable), endpoints CRUD `/api/mail/bindings` y solapa «Envíos automáticos» en Configuración → Correo (`e156108`).
- · **P1 — Unificación de workers en `dispatchWorkerService`:** colas `webhooks_reintentos`, `woo_polling` y `meli_polling` (8 colas totales bajo un único timer en `server.js`, guard de cadencia de 60 s para los pollings y visibilidad en `GET /api/sistema/worker-status` / Configuración → Slack; `exportJobService` sigue con worker propio) (`0ec0ff0`).
- · **Seguridad y comisiones — endurecimiento post-auditoría:** prorrateo por cobro en planes `venta_cobrada` con tope acumulado del 100% (sin duplicar en cobros parciales) y reversión neta negativa en Nómina sin liquidar ni clampear a $0 (queda aprobada con advertencia), `sesiones.token` con SHA-256 (hash puro: las sesiones previas se invalidan), `TRUST_PROXY` para honrar `X-Forwarded-For` solo detrás de un proxy de confianza, HSTS solo con `COOKIE_SECURE=true` y tarjeta «Diagnóstico del entorno» de solo lectura en Configuración (`c5ff0d8`).
- · **P0 — Cifrado en reposo y timeout MP:** credenciales de WooCommerce, Mercado Libre y Mercado Pago cifradas con `cryptoVault` (retrocompatible con legados en claro y re-cifrado en el refresh OAuth de MeLi) + `MP_FETCH_TIMEOUT_MS` (30 s) en el wrapper de Mercado Pago (`5097ac4`).

### CRM
- · **§8 Fase 1 — Saneamiento CRM:** credenciales cifradas con `cryptoVault` y máscara al leer, canal email unificado con `base-correo`, Mailchimp retirado como suscripción silenciosa, WhatsApp sin configurar en estado `Uncertain` con link `wa.me`, y lista de espera marcada solo al aceptar (`19d7169`).
- · **CRM — Conversaciones, Bandeja sin responder y FRT:** tablas aditivas `crm_conversaciones` y `crm_mensajes` con dedupe, atribución `utm_*`/`ctwa_clid` y `primera_respuesta_at` en oportunidades, timeouts `AbortSignal.timeout(10000)` en adapters y fix de canales `llamada`/`reunion` (`7b202eb`); polling `getUpdates` de Telegram en el worker (`1e958d0`); Bandeja `/crm/bandeja` y métricas/gráfico de primera respuesta (FRT) en Analíticas (`c8dcfdd`).
- · **Preguntas de Mercado Libre en CRM:** enum `mercadolibre` en conversaciones/mensajes/interacciones, cola `meli_preguntas` en `dispatchWorkerService` (sin crear contactos silenciosamente), respuesta desde `/crm/bandeja` vía `POST /answers` y `AbortSignal.timeout(30000)` en `meliFetch`/OAuth (`6c6b733`).
- · **WhatsApp/Meta webhook público opt-in (§8 Fase 3 / §9b.2):** `GET/POST /api/webhooks/meta/whatsapp` con `hub.challenge`, verificación `X-Hub-Signature-256` sobre raw body con `api_secret_enc`, sin creación silenciosa de contactos y atribución Click-to-WhatsApp (`referral`/`ctwa_clid`) sin pisar valores previos (`0c24bef`).

### Integraciones
- · **§16 Fase 1 — Notificaciones a Slack (backend y worker):** `slack_webhooks` cifrados con `cryptoVault`, `slack_reglas` con `umbral_monto` y `plantilla` editable con variables `{{...}}`, cola `notificaciones_salientes` en `dispatchWorkerService`, listeners en `domainEvents.js` y API CRUD `/api/slack/*` (`b722946`).
- · **Pantalla de Configuración de Slack + monitor de worker:** `configSlackView.js` (canales cifrados, reglas con plantilla editable y estado de los envíos automáticos) + `GET /api/sistema/worker-status` (`657b074`).
- · **Copy orientado al operador + P2 eventos Slack:** limpieza de jerga técnica visible en `appShell.js`, `integracionesView.js`, `crmPipelineView.js`, `crmAnalyticsView.js`, `configSlackView.js` y `mpView.js` (sin tocar la Documentación API); en `SLACK_EVENTS` se reemplazó `pos.cierre_diferencia` (nunca emitido) por los eventos reales `caja.cerrada`, `presupuesto.decision` y `afip.error_emision` (este último emitido desde los paths de error de `afipService`, sin datos sensibles) (`6701e93`).
- · **Etapas configurables y vista Kanban en CRM (§8 Fase 2):** tabla `crm_etapas` empresa-scoped con seed idempotente (claves históricas `Lead`…`Perdido`), endpoints CRUD + reordenamiento transaccional, protección de la última etapa abierta, toggle Lista/Kanban persistido en `localStorage`, drag & drop nativo HTML5 con reversión ante error y modal de configuración de etapas (`ab4f9d6`).
- · **Descuento máximo POS (§14):** tope en dos niveles (`grupos.descuento_max_pos_pct` → default `empresa_config.pos_descuento_max_pct`; admin/`*` sin tope), validación con 403 en `procesarVentaPos` por ítem y global ponderado antes de crear la venta, `descuento_max_pos_pct` en el contexto del POS y visualización del tope en el mostrador (`4be6b17`).
- · **Mercado Pago — cargos sobre cobro bruto previo (Bloque B):** asiento de ajuste independiente (`_asentarCargosPagoYaCobrado`: transitoria `1.1.09` para comisiones/cuotas/envío, `5.2.11` servicios digitales y retenciones sufridas contra la cuenta del cobro previo), sin crear un segundo cobro ni alterar la imputación a la venta, con triple idempotencia (`mp_pagos.cargos_asentados`/`cargos_error`, concepto de asiento por payment_id y skip si el cobro ya es «Cobro Mercado Pago») (`d7b2602`).
- · **P4 — Atribución y fiscal desde `meta_data` de WooCommerce:** `extractWooOrderMeta` (`_wc_order_attribution_utm_*`, click IDs `fbclid`/`gclid`/`ttclid`/`msclkid`/`ctwa_clid`, claves configurables `meta_key_cuit`/`meta_key_condicion_iva` con fallback), teléfono normalizado a dígitos y enriquecimiento de la oportunidad abierta en CRM sin pisar valores previos (`4a8c109`).

### Portal
- · **Geocodificación opcional y Flotas MVP:** `lat`/`lng` validados en contactos y ubicaciones, geocodificación manual vía Nominatim/OSM (timeout 10 s, `User-Agent` identificable, sin bulk) con endpoint por contacto, helper `linkMapa` (Google Maps/Waze por coordenadas o fallback por texto) en la ficha de contacto y módulo nuevo **Flotas** —vehículos con vencimientos VTV/seguro/ruta al calendario unificado, hojas de ruta con paradas desde remitos (snapshot de dirección/coordenadas y vínculo `vehiculo_id`/`hoja_ruta_id` con patente autocompletada en la operación) y UI de vehículos/hojas con navegación por parada— (`4434665`).
- · **POS estricto, presets por rubro, habilitador sin flash y tours:** sesión de caja propia estricta (nunca hereda la de otro usuario, con `listSesionesAbiertas` para supervisores), cola visible de tickets pendientes de emisión fiscal con reintento por comprobante, registro declarativo de presets por rubro (`generico`/`calzado`/`grafica`/`textil`/`carpinteria`/`servicio_tecnico`) de aplicación idempotente desde Configuración, menú sin flash al resolver módulos habilitados con gate de efectos por `moduleId` en el bus de eventos, y tours actualizados (MRP Requerimientos, Conciliación CSV, Chatter y feed `.ics`, más tours nuevos de Casos y Flotas) (`d9a8e2c`).
- · **Menú y RBAC (§18):** Flotas al grupo Inventario, ítem «Margen consolidado» en Tesorería, `perm: 'sistema.config'` en Ajustes de Empresa y Bases de Datos, «Importación y Exportación» visible con `sistema.importar` o `sistema.config` (`data-perm-any`), grupos por defecto con `casos.*`/`flotas.*` (Operaciones, Depósito, Vendedor), decisión verificada de dejar `GET /api/config` accesible con empresa sanitizada sin secretos, y `sistema.usuarios` en `permissions` de `base-auth` (`52d8910`).
- · **Logística externa y tracking (§19):** helper `linkSeguimientoEnvio` (Correo Argentino, Andreani, OCA, OCASA; tolerante a mayúsculas/acentos) con botones «Seguir envío»/copiar en remitos y paradas de hoja de ruta, tabla `logistica_config` empresa-scoped con credenciales cifradas `enc:v1:` y lectura enmascarada, adaptadores REST reales (`fetch` nativo) para Correo Argentino y Andreani con stub explícito para OCA/OCASA, rutas `GET/PUT /api/config/logistica` y `POST /api/operaciones/:id/tracking/consultar`, y solapa Logística en Configuración (`8fdef92`).
- · **POS completo (§14):** recargos/bonificaciones por medio de pago configurables (`pos_recargos_json`) con helper puro compartido `calcularTotalesPos`, redondeo de vuelto configurable con diferencia registrada, idempotencia por `client_tx_id` en `procesarVentaPos` (sin duplicar venta, cobro, stock ni asiento) y modo offline mínimo con cola en `localStorage`, ticket provisional, badge, reintento FIFO al evento `online` y limpieza solo ante confirmación (`8fdef92`).
- · **Armonización y limpieza de UI:** eliminados los últimos diálogos nativos (`window.prompt/confirm` en `sheetEngine`, Woo y MeLi pasan a `showPromptModal`/`showConfirmModal`), último fallback hex real en JS reemplazado por `var(--border)` y `fmtDateTime` local de `metaPanel` delegado al de `lib/format.js`; helpers compartidos nuevos —`estadoBadge` único adoptado en casos, suscripciones y conciliación, `cargarConFallback`/`bannerErrorCargaHTML` adoptados en detalle de proyecto y pipeline CRM, y `createEntityPicker` (wrapper de `mountCombobox` por tipo de entidad) adoptado en el selector de cuenta de Conciliación bancaria— (`5603720`).
- · **Correo §4 (bindings, firma por usuario, adjuntos al vuelo, campañas y entrante) + Nómina §11 (costo laboral, ausentismo, legales):** bindings nuevos `caso.cerrado`/`afip.error_emision`/`mp.pago_en_revision` con variables propias y flag `adjuntar_pdf` (PDF de la venta generado en memoria y persistido como adjunto del envío), firma personal de correo por usuario anexada al enviar (con opt-out), campañas MVP sobre `mail_envios` (segmentos por tipo de contacto y compras recientes, preview y encolado sin bloquear el request) y bandeja entrante mínima por webhook con secreto compartido que vincula contacto/caso; en Nómina, costo laboral por empleado y consolidado del período (bruto + contribuciones + provisión SAC + vacaciones por antigüedad), resumen de ausentismo por período y vencimientos legales de empleados visibles en el calendario unificado (`62e560c`).
- · **Backups en almacenamiento S3 compatible (SigV4 + AES-256-GCM):** tabla `s3_config` empresa-scoped espejo de Drive (claves cifradas `enc:v1:`, región/bucket/prefijo, estilo `path`/`virtual`, retención y toggle de cifrado), firma SigV4 pura con `node:crypto` en `core/s3SigV4.js` y cifrado de backup AES-256-GCM con header `VGNBKP1\0` en `core/backupCrypto.js`; `s3CompatibleService` (put/list/delete/probar con `fetch` nativo y timeouts) integrado en `generarBackup` tras Drive —si Drive ya subió crea su propia fila `destino='s3'` para no pisar la referencia— con retención remota por cantidad, rutas `/api/config/s3*` con gate `sistema.config` y sección «Almacenamiento S3 compatible» en la solapa de Backups de Configuración (`a16f8a3`).
- · **Motor CSV/intercambio unificado, Google Sheets/Docs e importador local:** parser CSV canónico en `core/csvParser.js` adoptado por conciliación bancaria, contabilidad, `pdfToolkit` y `xlsxEngine` (fuera los parsers duplicados); servicio `intercambioDatosService` con registro único por entidad y contrato `dryRun/total/importados/errores[]` sobre los proveedores existentes; scopes incrementales de Google (`spreadsheets`/`documents`, flags `sheets_enabled`/`docs_enabled`) sin romper el `drive.file` de backups, con `googleSheetsService` (exportar/importar `proyecto_hojas` por solapas) y `googleDocsService` (`documents.create`+`batchUpdate` por chunks e importación aplanando párrafos/tablas) vía `fetch` nativo; e importador local `extraerDocumento` para `.docx/.pptx/.csv/.txt/.md/.html` reutilizando el lector ZIP propio (`8ec33eb`).
- · **Buscador global Fase 2, conciliación bancaria CSV y enlaces `vagnora-erp`:** endpoint único `GET /api/buscar` (clase POO+DI, `LIMIT` por tipo, mínimo 2 caracteres, filtro ACL por entidad y aislamiento por empresa) consumido por la paleta Ctrl+K con debounce, estados de carga/error y navegación por teclado; conciliación bancaria montada **sobre la tabla existente `extracto_movimientos`** (sin crear la tabla paralela `extracto_bancario_lineas`): nuevo parser CSV propio (`;`/`,`, comillas, encabezado o mapeo por nombre/índice, debe/haber), servicio `conciliacionBancariaService` con sugerencias por monto exacto a ±5 días priorizando referencia, rutas `/api/tesoreria/cuentas/:id/conciliacion*` e UI en `/tesoreria/conciliacion` con importación, resumen y conciliar en un clic; y corrección de los enlaces del repositorio a `github.com/sarthouse/vagnora-erp` en `docs/presentaciones/grafica.html` (`b1ee94d`).
- · **Fixes visuales, garantías, Casos/RMA y costos consolidados:** botones con clases legacy corregidas (`btn-secondary`/`btn-danger`) en modales y paneles, Gantt responsive <768px, Kanban operable por teclado con reversión optimista en el motor, error de carga distinguido de estado vacío en detalle de proyecto y pipeline CRM; `garantia_hasta` en series (alta desde operaciones y visible en la venta); módulo nuevo **Casos** (soporte/garantía/RMA/reparación/mantenimiento) con máquina de estados, evento `caso.cerrado` suscribible, historial en `entidad_cambios`, origen en el calendario y UI de listado/detalle con chatter; `flete_costo`/`arancel_costo` en compras prorrateados (por monto) al costo del lote y al último costo; y reporte de **margen consolidado** (`GET /api/reportes/margen-consolidado` + vista) con ingresos, CMV y cargos de canal estimados por configuración (`e1abc8c`).
- · **Feed `.ics`, árbol contable, rollback Kanban y brechas de Nómina:** feed de calendario revocable por token hasheado (`calendar_feeds`, ruta pública con rate-limit y generación RFC 5545 al vuelo desde el calendario unificado), Plan de Cuentas con toggle Lista/Árbol vía `renderHierarchyTree`, reversión optimista en `renderKanbanBoard` ante `onMove` rechazado/`false`, firma de recibos desde Nómina reutilizando `documento_firmas` (solicitud por enlace externo sin cerrar el ciclo proyectos↔rrhh) con badge de estado, anticipos de sueldo con descuento automático en la liquidación y reversión al anular/borrar, y cálculo de Liquidación Final como helper puro (SAC proporcional, vacaciones no gozadas + SAC, art. 245 y preaviso solo en despido sin causa, baja del legajo al confirmar) (`065676f`).
- · **Chatter unificado y calendario ampliado:** tabla `entidad_cambios` con hook acotado en `BaseRepository` (whitelist de entidades principales, sin ruido en logs/tokens/sesiones) expuesta en el bundle meta junto a notas y adjuntos; `metaPanel.js` como timeline único con filtros Todo/Notas/Adjuntos/Cambios, acción rápida «+ Tarea» y solapa «Actividad» en el detalle de proyecto; `getCalendarioUnificado` suma suscripciones activas, requerimientos por entrega estimada, vencimientos de facturas no saldadas (batch de imputados) y vencimientos AFIP en try/catch, con chips por origen en la vista de calendario (`a058b24`).
- · **Requerimientos de producción, portal y rentabilidad de proyectos:** etiquetas visibles «Pedido(s)» → «Requerimiento(s) de producción» en MRP sin tocar rutas/modelos, `estado_cliente` traducido en el portal (`Solicitado→En revisión`, `En Producción→En taller`, etc.), `venta_id` opcional en `pedidos` con enlace en el detalle, `proyecto_id` opcional en ventas/compras y rentabilidad presupuesto vs. real extendida en el endpoint existente `/api/proyectos/:id/rentabilidad` (ingresos confirmados sin duplicar por doble vía, compras confirmadas, costo de horas CCT, margen y desvío) con tarjeta en el detalle (`e76cb83`).
- · **§15 Backups locales + Google Drive Fase 1 (`drive.file`):** purga de logs por `LOG_RETENTION_DAYS` (30) al arrancar y en la cola de mantenimiento, retención de `usuarios_accesos` (180 días), backup ZIP local (checkpoint WAL + base + `src/uploads/<base>/` vía `writeZipBuffer`, retención de 7) registrado en `backup_registros`, y cola `backups` en el worker de despacho; `google_drive_config` empresa-scoped con OAuth clonado del patrón MeLi (tokens cifrados con `cryptoVault`, refresh con lock, scope único `drive.file`, carpeta «Vagnora Backups» automática), subida multipart a Drive v3 que nunca pierde el backup local si falla, retención remota y solapa «Backups y Drive» en Configuración (`b91e9f3`).
- · **API pública, webhooks y documentación — correcciones de auditoría:** `apiKeyService` reutiliza el `getClientIp` con `TRUST_PROXY` de `security.js` (la whitelist de IP ya no se evade con `X-Forwarded-For` falsificado) y devuelve `Retry-After`/`X-RateLimit-*` en el 429; rate-limit por IP en el portal público (60/min lecturas/PDF, 20/10 min escrituras) y en el webhook de Meta/WhatsApp (120/min); eventos `suscripcion.ciclo_generado`, `afip.error_emision` y `mp.pago_en_revision` agregados a `WEBHOOK_EVENTS` (suscribibles y documentados); botón «Cerrar» del modal de secreto corregido y error de carga distinguido del estado vacío en la documentación UI; nueva guía para integradores `docs/API_PUBLICA.md` (`208da81`).
- · **Optimización de modelos/servicios (post-auditoría):** batch `getFacturasImputadasMap` en los listados de ventas/compras (sin N+1 de imputado, incluida la vía legada), índices compuestos liderados por `empresa_id` en `ventas`, `compras`, `usuarios_accesos` y `stock_quants`, preloads con `Map` (suscripciones, tributos AFIP, líneas del portal, etiquetas), utilidades `src/core/formatUtils.js` y `src/core/lazyLoader.js` (fuera las definiciones locales repetidas de `round2` en MP/ventas), ciclo de correo cortado con `registerMailBindings()` desde el arranque (sin el singleton perezoso `_svc()` ni listeners en `domainEvents`), y handlers con lógica movidos a servicios (`emitirCaeVenta`, guard fiscal pre-creación/edición, existencias para PDF, cuenta corriente de tesorería) (`179f532`).
- · **Suscripciones de ventas — Fase 2 (`link_mp` por ciclo + binding de correo):** campos `mp_preference_id`/`mp_init_point` en los ciclos; la preferencia de Mercado Pago se crea tras persistir venta y ciclo (si falla, quedan en `generada` con el error en `error_detalle`, sin duplicar) con endpoint y botón de regeneración del link, y evento `suscripcion.ciclo_generado` integrable a los bindings de correo de §4 Fase A (variables `cliente`, `descripcion`, `periodo`, `total`, `venta_id`, `link_pago`; ninguno nace activo) (`6bf321b`). Nota operativa: `crearPreferenciaPagoMp` exige la venta confirmada; con `auto_confirmar_venta=0` el link se genera tras confirmar la venta, usando el botón de regeneración.
- · **Suscripciones de ventas — Fase 1 (core + cobro manual + idempotencia):** modelos empresa-scoped `suscripciones`/`suscripciones_items`/`suscripciones_ciclos` con `UNIQUE(suscripcion_id, periodo)`, `generarCicloSuscripcion` idempotente que crea la venta vía `createVenta` (borrador o confirmada según `auto_confirmar_venta`, precio de catálogo o fijo pactado) y avanza el próximo cobro, cola `suscripciones_billing` en el worker de despacho, conciliación `cobro.creado` → ciclo `pagada`, endpoints REST en `/api/ventas/suscripciones*` y solapa «Suscripciones» en Ventas (`8b8b4fd`).
- · **Pedidos desde Mi portal (§5 Fase 1):** `crearMiPedido` en estado `Solicitado` vía `createPedido` (contacto siempre de la sesión, plantilla fabricable y productos de esa plantilla validados), `listMisPedidos` aislado por contacto, `listMisRemitos` con etiquetas por tipo y sin ajustes, rutas `/api/portal-auth/mis-pedidos|mis-remitos` con alias `/api/portal/*` y solapa «Mis pedidos» en Mi portal (nuevo pedido + tablas) (`c2daef2`).

### UI
- · **UI — Links cruzados y atribución P4 (Bloque C):** cobro enlazado y `sync_error` visible en el detalle de pedido Woo y de orden MeLi (con estado de conciliación MP), link al cobro en el detalle/listado de pago MP, bloque «Origen» en la ficha de Venta, referencia «Mercado Pago» en el listado de Cobros y tarjeta de atribución UTM/campaña/click ID en el pedido Woo y en la oportunidad CRM (`6a4dc9d`).
- · **UI — Modo dark, tokens semánticos y auditores:** migración completa de CSS a tokens (0 hex y 0 `rgb/rgba` fuera de `tokens.css`), `docs/ui-tokens.md`, `npm run ui:audit` y `npm run ui:screens` (`1a5e57f`).

## 2026-12-18 — POS: aspecto visual y uso con teclado

### POS
- · Rediseño del POS por etapas: tokens de diseño reutilizables (fondo de aplicación, marca, semánticos unificados, radio único de 8 px y sombra suave de panel) aplicados a la pantalla con el total protagonista y el distintivo sin precio como badge ámbar; layout con el carrito al 62% y el catálogo colapsable (botón y Alt+C), bloque Último escaneado con nombre, talle, SKU, precio y stock, líneas de carrito más altas con quitar en gris y deshacer, estado vacío con icono de código de barras y pago fijo al fondo del panel; anillo de foco azul visible en todo el POS, badges de atajo en buscador, cliente, comprobante, medio de pago, recibido y cobrar, billetes con tecla 1 a 6 más 0/E para el exacto destacado, barra de atajos del pie achicada y botón Cobrar deshabilitado con su motivo cuando falta algo para cobrar; y feedback de escaneo con flash verde suave en la línea agregada, beeps OK y error por Web Audio sin archivos, y mensaje inline bajo el buscador cuando el código no existe, que se limpia solo.

## 2026-12-18 — Canales: Mercado Pago y Mercado Libre

### Canales
- · Datos fiscales del comprador en Mercado Libre: si `/orders/search` no trae `buyer.billing_info.id` se busca la orden completa antes de consultar `/orders/billing-info`, y una pasada posterior sin datos ya no borra el `billing_info_json` guardado; el detalle de la orden muestra el documento con respaldo en el contacto, y un `403` por falta del permiso funcional Facturación queda avisado una vez por orden en el historial de sincronización.
- · Nota de crédito automática al cancelar una orden de Mercado Libre con venta confirmada o entregada: interna confirmada, o fiscal en Borrador hasta el CAE cuando hay factura fiscal vinculada, idempotente por origen y con reversión de stock solo si hubo entrega confirmada.
- · Mercado Pago: estados completos en pantalla con mediación, reembolso y contracargo traducidos; el espejo guarda `estado_detalle` y `monto_reembolsado`, esos pagos no crean cobro ni gasto, el reembolso parcial aprobado cobra solo el bruto retenido, un egreso autorizado en captura pendiente puede registrarse como gasto por el bruto, la entrada en revisión de un pago con cobro queda avisada en el historial y en las alertas de analítica, las percepciones y retenciones de IIBB quedan sembradas para las 24 jurisdicciones con los nombres de las jurisdicciones y mapeadas desde los cargos `tax_withholding-{jurisdicción}` y de servicios digitales de Mercado Pago, y el detalle de cada operación se abre en un modal para mantener limpio el listado.

### RRHH
- · Menú de Nómina ordenado en dos grupos: Liquidación y Sueldos —liquidaciones, conceptos y topes, licencias y ausencias renombrado, y ART y siniestros— y Personal —empleados y convenios CCT—.
- · ART y siniestros: póliza única activa por empresa, registro de siniestros vinculado a la licencia, tipos Enfermedad Inculpable, Accidente de Trabajo y Enfermedad Profesional, días pagos por ART fuera del básico del recibo con su importe registrado y situación de revista 20 automática en el LSD; esos tipos no se solicitan desde el portal.

### Contactos
- · La tira superior de Contactos muestra una tarjeta de cantidad por rol con el total, y cada tarjeta filtra el listado por ese rol al tocarla, con vuelta a todos los roles al tocar la activa.
- · Categorías de Contactos como catálogo editable con el mismo patrón que las de productos: alta, edición, baja bloqueada si está en uso, renombre que actualiza los contactos y semilla desde las categorías ya usadas; el filtro de origen suma «Sin canal online» y «De canales online».
- · Costos consolidados en Inventario con parámetros por defecto del canal y ajuste propio por producto: el cálculo hereda el default y cada variante puede pisarlo desde la solapa Rentabilidad por Canal de su ficha, a la que también lleva el listado; la ruta vieja de Producción se eliminó, los grupos con permiso de Producción reciben el de Inventario equivalente al arrancar y los parámetros se definen en una lista única compartida que alimenta los valores por defecto del canal, el ajuste por producto y ambos formularios.

### Inventario
- · La salida de stock sin lote asigna por defecto FIFO, lote más antiguo primero; FEFO queda como estrategia elegible por plantilla.
- · Método de valuación de inventario configurable por empresa: por lote, como hasta ahora, o promedio ponderado móvil por producto, que alimenta el valor de existencias, el CMV, el costo productivo de los costos consolidados y el kardex valorizado nuevo, con el total valorizado comparado contra la cuenta contable de Bienes de Cambio.
- · Trazabilidad de lotes en Inventario: búsqueda por lote u orden con entradas, salidas, stock actual, insumos consumidos por orden y líneas de la venta; al escanear un lote se suma a su línea, y las líneas duplicadas del mismo producto y lote se consolidan en la primera tanto en el formulario como al guardar.
- · La misma consolidación y suma al escanear rigen en Compras, Órdenes de Compra, Ventas y Presupuestos: escanear el mismo producto o lote suma sobre la línea existente, y dos líneas del mismo producto y lote quedan en una sola con la cantidad sumada.
- · Exportaciones en segundo plano con trabajos persistidos: reporte contable de comprobantes de ventas y compras en Excel de tres solapas —cabecera, líneas e impuestos— y ZIP con los PDF individuales más el Excel del mismo lote, con el CSV de la barra masiva usando valores crudos en vez del texto en pantalla.
- · Decimales configurables por empresa y por dominio: montos, cantidades y porcentajes se formatean según la configuración de la empresa, cargada al arrancar desde la sesión y editable en Configuración con aplicación inmediata al guardar, con overrides opcionales por dominio —ventas, compras, stock, costos, tesorería, RRHH y producción— que heredan del global lo que no pisan.
- · Copiar y pegar por rango en tablas de planilla: la selección por arrastre de mouse y por Shift más flechas, con Ctrl+C, Ctrl+X y Ctrl+V sobre el rango, además del pegado múltiple desde Excel que ya existía, en todas las tablas del motor de spreadsheet; el pegado múltiple ya no exige salir antes de la edición con Enter, porque confirma la celda en curso y pega desde el ancla o la selección.
- · Caché de catálogos en el cliente API: las consultas de catálogos frecuentes —tipos de comprobante, unidades, ubicaciones, impuestos, listas de precios, contactos, productos, plantillas y datos del POS, entre otros— se reutilizan por 60 segundos, los pedidos simultáneos idénticos se deduplican en vuelo, y el caché se limpia entero ante cualquier escritura, para no repetir la misma descarga en cada pantalla.
- · Auditoría real en recetas: la tabla de recetas activa su auditoría y cada edición de cabecera, etapa o insumo actualiza la fecha y el usuario de la receta, para que el panel de auditoría y la columna de última modificación reflejen el último cambio en vez de la importación.
- · Columna de última modificación en listados principales: ventas, compras, contactos, productos, recetas y oportunidades muestran la fecha de última modificación con el autor debajo, reutilizando los campos de auditoría que el sistema ya guardaba, en una sola columna ordenable.
- · Costo y precio promedio en el listado de productos: las columnas de costo y precio de plantillas muestran un único valor promedio de las variantes en vez del rango mínimo y máximo, y el margen se calcula sobre esos promedios.
- · Reordenamiento por arrastre en líneas de documentos e insumos: las planillas de líneas de venta, compra, orden de compra e insumos de receta se reordenan arrastrando el asa de cada fila, con campo de orden persistido en cada línea y endpoints de reordenamiento acotados a documentos en borrador o presupuesto.
- · Reordenamiento por arrastre en tablas: las columnas se arrastran desde el encabezado para cambiarlas de lugar con persistencia por tabla en ambos motores de tabla, y las filas de los listados se reordenan desde el asa de arrastre con callback al consumidor y persistencia del orden elegido.
- · Selección por checkbox en tablas de planilla: el motor de spreadsheet suma columna de selección con seleccionar todos y barra masiva con acciones y exportación CSV de las filas elegidas, activada en los insumos de la receta para copiar la selección como imagen. En tablas agrupadas, el cursor de filas avanza también sobre los grupos contraídos para que la selección por grupo y por fila apunte a los registros correctos.
- · Listado de XML de AFIP sin columnas inexistentes: el endpoint de logs XML seleccionaba observaciones_json y error_msg, columnas que la tabla no tiene, y devolvía 400 siempre; ahora selecciona solo las columnas reales.
- · Código de producto en el PDF de presupuestos: el detalle vivo de ventas y compras ahora incluye el SKU de cada línea, para que el PDF de documentos sin snapshot —presupuestos y borradores— muestre el código en vez de un guión.
- · Costos de receta separados en listados: el listado de Recetas muestra materiales, procesos y costo total por unidad en columnas propias, y la solapa Recetas de la plantilla enlaza el título a la receta, muestra su referencia y su costo total con el detalle de materiales y procesos.
- · Ficha técnica de receta con plazo y descripción de etapas: el PDF lee los días estimados del campo correcto en las variantes con y sin costos, la tabla de etapas suma la columna de descripción, y la ficha suma los botones para copiar las etapas, los insumos y el desglose de costos por variante como imagen al portapapeles.
- · Copia de costos consolidados como imagen: la barra de selección del reporte suma Copiar como imagen, que dibuja las filas elegidas con título, umbrales del canal y colores de margen en un canvas y lo deja en el portapapeles, con descarga PNG de respaldo si el portapapeles no está disponible; cuando la selección cubre grupos completos y son hasta seis, la imagen sale transpuesta como comparativo: conceptos en filas con su signo, un modelo por columna y el margen destacado por color. La misma acción está en la solapa de rentabilidad de la plantilla, compartiendo el dibujo de imagen en una librería común.
- · Filtros en los insumos de la receta: buscador por nombre, SKU, categoría o proveedor y filtro por etapa con contador de resultados sobre la planilla de insumos, sin afectar la edición por id de línea.
- · Costos consolidados en la barra de navegación junto a Stock: la pantalla salió del menú Catálogo y quedó como enlace directo en la barra superior del módulo Inventario, a la derecha de los desplegables.
- · Costos consolidados agrupados por plantilla: el listado del reporte agrupa las variantes bajo su plantilla con los controles de expandir y contraer del motor de tablas, en vez de una fila suelta por talle, la fila del grupo muestra el promedio de costos, precio, deducciones y margen de sus variantes, y el checkbox del grupo selecciona todas sus variantes aun con el grupo contraído, para exportarlas en CSV o copiarlas como imagen.
- · Descuento en el cálculo de rentabilidad: Costos consolidados y la solapa de rentabilidad suman un campo de descuento sobre el precio, aplicado antes de las deducciones para marginar sobre el precio efectivamente cobrado, con su columna en las tablas junto al precio normal de lista y reflejado en la imagen copiada; el campo no recibe el formato automático de moneda porque es un porcentaje. Como monotributista el cálculo no lleva gross-up de IVA ni en el costo ni en las deducciones, porque trabaja con valores finales.
- · Umbrales de margen configurables por canal: cada canal define desde qué porcentaje el margen se pinta verde y desde cuál amarillo, editables en Parámetros del canal y aplicados en Costos consolidados y en la solapa de rentabilidad de la plantilla, con validación de que el verde no sea menor que el amarillo.
- · Rediseño cockpit del POS: la pantalla trabaja a viewport fijo con scroll interno por panel, catálogo con buscador, chips por modelo y tarjetas con miniatura de la imagen de la plantilla o inicial de respaldo, precio destacado, stock solo cuando hay y distintivo sin precio, ticket fijo con los medios de pago en una tablita alineada —medio, cuenta destino y monto por fila, con formato de moneda en el monto y autocompletado del total en el pago único—, monto recibido con formato de moneda y botones rápidos de billetes, opciones secundarias colapsables, barra de atajos visible al pie y layout apilado en pantallas angostas. Cada línea del carrito permite editar su precio unitario y cargar un descuento porcentual, muestra su alícuota de IVA, y la zona de pago desglosa subtotal, descuento e IVA informativo sobre el total. Vender sin stock exige confirmación explícita al cobrar o el permiso por operación, con alerta visible en el carrito. El catálogo agrupa por modelo con selector de talle, ordena vendibles primero y puede ocultar lo que no se puede vender.
- · Refresco de la vista de productos en bases viejas: la detección de vista desactualizada ahora incluye costo_promedio y woo_backorders, que habían quedado fuera al agregarse la valuación promedio, y el sync de esquema suma las columnas de auditoría faltantes en tablas existentes.
- · Importación de productos sin variantes con costo y precio: la creación de plantilla respeta costo_base y precio_base como respaldo del costo y precio de la variante única, y la reimportación actualiza la variante única desde esos valores cuando vienen mayores a cero, en vez de dejarlos en cero.
- · Borrado de oportunidades CRM desde el pipeline y desde la ficha, con confirmación: elimina la oportunidad con su bitácora y su lista de espera, deja intacto el presupuesto vinculado y bloquea el borrado de las ya ganadas o convertidas en venta.
- · Oportunidades CRM con valor estimado en moneda y selector simplificado: el alta y la ficha muestran el valor estimado formateado como moneda en vivo mientras se tipea, con el cursor preservado por conteo de dígitos, y lo parsean al guardar, la probabilidad ya no se carga a mano porque se deriva de la etapa, y el selector de productos de interés es un buscador con tarjetas tanto en la ficha como en el modal de alta.
- · El presupuesto vinculado en CRM se muestra por su título en el pipeline y en la ficha en vez del id interno.
- · Tableros de proyectos con configuración real por bloque: cada bloque guarda y respeta su documento, su hoja, su filtro de estado o solo-mías, los indicadores respetan el proyecto del tablero, hay bloques nuevos de mis tareas, vencimientos y avance contra presupuesto, la solapa de productividad filtra por período, los tableros se pueden compartir con el equipo, marcar principal con exclusividad y duplicar, y los errores de carga se avisan en pantalla.
- · Campos de depósito solo con ubicaciones físicas: WooCommerce, Mercado Libre, Ventas y Compras ofrecen solo internas y dedicadas activas al elegir la ubicación de stock o del documento, con el camino padre visible, y el guardado de los canales rechaza una ubicación virtual.
- · Ubicaciones por empresa y stock por depósito: el código de ubicación es único por empresa en vez de global, con migración que reconstruye la tabla en las bases existentes, alta con control de duplicado visible para la empresa activa, y Existencias y `/api/stock-quants?incluir_hijas=1` suman las sub-ubicaciones al filtrar por un depósito.
- · POS con lote y series: el buscador trae los lotes disponibles y las marcas de la plantilla, el escaneo resuelve primero la serie (con su lote) y después el código de producto, el carrito elige lote y carga series por unidad, y la venta línea entrega lote y series en la operación de stock; sin lote o sin la cantidad exacta de series el servidor rechaza la venta.
- · POS completo: cobro con varios medios en pantalla y venta a cuenta corriente para clientes identificados respetando el límite de crédito, bloqueo de venta sin stock en la ubicación de la caja configurable por empresa, tickets de la sesión con reimpresión en PDF o térmica, anulación de venta y nota de crédito por devolución dentro del POS con reverso de cobro, caja y stock, impresión térmica ESC/POS con apertura de cajón por el spool, e impresión automática al cobrar cuando hay impresora de ticket configurada.
- · Arqueo por denominaciones al cerrar la caja POS: el conteo se carga por billete y moneda, el sistema suma el contado, muestra la diferencia contra el esperado en vivo y guarda el detalle en la sesión.

## 2026-12-17 — Ajuste de PV en secuencias

### Plataforma
- · Flujos de correo del sistema por plantillas editables: recupero de contraseña, aviso de cambio de contraseña y documento compartido por portal salen de `mail_plantillas` (sembradas por nombre) y quedan registrados en `mail_envios` con reintentos, con fallback al texto anterior si falta la plantilla.
- · Tipos de licencia LCT en el catálogo compartido (matrimonio, nacimiento, fallecimiento, examen, donación de sangre y mudanza, con goce por defecto) y Licencia por Maternidad ofrecida en Mi portal; la ausencia injustificada sigue siendo carga exclusiva de RRHH.
- · Validación real de CUIT/CUIL en servidor (dígito verificador AFIP en SSOT `esCuitCuilValido`, con casos especiales 20/23/24): contactos, CUIL de empleados, CUIT de empresa, contacto-persona de usuarios, importación de contactos y CUIT del librador de cheques; al emitir, AFIP corta antes con mensaje claro si el CUIT del cliente es inválido. El registro público cae en el grupo Cliente (Portal).
- · Botón «Generar» en la ficha de usuario: contraseña segura de 16 caracteres creada en el servidor (`generarPasswordSegura`, sin caracteres ambiguos) con copia al portapapeles; requisitos visibles en registro y recupero desde la SSOT `PASSWORD_MIN_LENGTH`.
- · Punto de venta solo donde manda AFIP: `usa_punto_venta` nace del carácter (fiscal sí, interno no) en semilla, alta de tipos y resolver; migración `ajustarSecuenciasInternasSinPv` consolida las series internas (compra interna, cobro, pago y cbte internos) en una fila única sin PV con el siguiente mayor, prefijos propios para compras internas (`CCI`/`CNC`/`CND`) y serie propia por PV para el remito fiscal R (`remito_fiscal`); `verificarConsolidacionSecuencias` actualizado al modelo.

## 2026-12-17 — Grillas de líneas sin botón Agregar y ajuste por conteo

### Inventario y plataforma
- · Norma de fila en blanco anexa en grillas de líneas (`defaultNewRow` + `onCreateRow`, §16 con control `Regla 8 - Grilla Líneas` en `auditRules`): migradas la creación de operaciones de stock, el asiento manual y los medios de cobro/pago; sin `onAddRow` ni `addRowLabel` en las vistas.
- · Ajuste de stock por conteo en la pantalla de nueva operación: columna «Stock actual» solo lectura solo en Ajuste desde el primer ítem, columnas Contado/Diferencia por línea y conversión a movimiento contra stock fresco al guardar (`public/modules/inventario/lib/ajusteConteo.js`); regresión en `tests/ajusteConteo.test.js`.

## 2026-12-17 — Factura fiscal en Mercado Libre

### Canales
- · Subida de factura y nota de crédito fiscales a MeLi (`POST /packs/{pack_id}/fiscal_documents`, un PDF por pack): solo comprobantes fiscales confirmados con CAE, botón en la ficha de venta y en la orden, registrada en `meli_ordenes.factura_meli_*`, la NC reemplaza a la factura subida y subida automática opcional al emitir el CAE (`auto_subir_factura_fiscal` en `meli_config`); regresión en `tests/meliFacturaFiscal.test.js`.
- · DNI del comprador de MeLi por el endpoint vigente `/orders/billing-info/{site}/{id}` (el legado `/orders/{id}/billing_info` devuelve 404): se guarda en el espejo y completa documento, condición IVA y domicilio del contacto al reprocesar órdenes ya importadas; estados de envío de la orden traducidos en pantalla.

## 2026-12-12 — Auditoría y cierre masivo del roadmap

### Plataforma y arquitectura
- §8 · ACL declarativa por módulo en manifiestos + `ModuleRegistry` (DAG 18 módulos, 0 ciclos).
- §8 · Modularización frontend con micro-router perezoso por módulo y permiso por ruta.
- §6 · Deuda POO cerrada: 63 servicios de clase, 0 pendientes procedurales (`auditRules`).
- §6 · Frontend SSOT: 0 `toLocaleString()` en vistas; tourEngine con cobertura en los 18 módulos.

### Inventario y stock
- §1 · Reservas reales (`cantidad_reservada`): Disponible/Próximo en `stockQuantHelper` + `v_productos`, sin fallback `productos.stock`.
- §1 · Lotes con vencimiento, índice único `idx_quants_prod_ubic_lote_uniq` y validación por lote/ubicación.
- §1 · Salidas FEFO/FIFO por producto (estrategia en plantilla) con backorder sin lote.
- §1 · Valuación por lote: costo capturado en recepción, CMV al costo del lote, `valor_disponible` en Existencias.
- §1 · Alertas de vencimiento de lotes (endpoint + tarjeta Dashboard + badges).
- §1 · Seriales por unidad: **no** implementado (se emulan con lotes unitarios; diseño en roadmap §11).

### Ventas, compras y documentos
- §3 · Paginación server-side (`page/pageSize/search/sort`) en ventas, compras, asientos, movimientos y operaciones.
- §3 · Filtros `cf_*` de campos personalizados en listados (`parseCustomFieldFilters`).
- · Fichas de venta/compra por pestañas: detalle, Cobros/Pagos, Tareas y Auditoría con bloque fiscal plegado.
- · Historial documental en la ficha de contacto (comprobantes clicables por rol + Cuenta Corriente).
- · Comisiones cableadas: disparo al confirmar y al cobrar (`cobro.creado`), reversa al anular venta/cobro.
- · Export CSV server-side completo cuando la selección cubre la página (`onExportAllRows`).

### Fiscal (AFIP/ARCA)
- §4 · Matriz completa en mocks: WSAA/WSFEv1/WSCDC, FA/NC/ND A/B/C con CbtesAsoc, CAE y FCE MiPyME (`tests/afip.test.js`).
- §4 · Alertas de vencimiento unificadas (certificado + CAI) en pantalla AFIP y Dashboard.
- §4 · Mis Comprobantes recibidos: importación CSV/XLSX con dedup, match y creación de compra fiscal.
- §4 · Botón «Verificar en ARCA» (WSCDC) por comprobante recibido con CAE.
- §4 · Pendiente solo la validación con certificado real (ver roadmap).

### Seguridad y permisos
- · Huecos ACL cerrados: `/api/ordenes-compra`, `/api/activos`, `/api/tareas`, subrutas MRP, 11 PDF de `/api/print/*`.
- · Scopes finos: `tesoreria.cobrar/pagar`, `ventas.anular`, `compras.anular`, `comisiones.liquidar`, `inventario.ajustar`, `contabilidad.cerrar`, `rrhh.liquidar`, `canales.config`, `fiscal.config`, `sistema.importar`.
- · Roles preset: Vendedor, Compras, Depósito, Producción, Tesorería, Contador, RRHH, Proyectos, Canales (+ migración que expande grupos previos).

### Integraciones
- §10 · Mercado Pago: extracto/pagos espejo multi-cuenta, clasificación por rubro y cierre mensual comparado (`tests/mp.test.js`).
- §10 · Conciliación MP: cobro nativo con retenciones/cargos, factura mensual contra transitoria y constancias SIRTAC.
- §10 · Cobro online MP: preferencia Checkout Pro desde la venta, link gestionable en Cobros (quitar/cambiar cuenta).
- §10 · Analítica por canal en Woo/MeLi/MP (KPIs, gráfico diario, delta vs. período anterior, detalle diario).
- §10 · Backorders por canal: Woo por setting del producto; MeLi confirma igual con flag «sin stock» y publica disponible real.
- §10 · Multi-tienda: selector de tienda/cuenta, dedup `(tienda_id, id_externo)`, corte histórico, modo prueba y cursor `date_last_updated`.
- §10 · P1 Regla 10: debounce de stock 400 ms, reproceso async, `requirePasswordConfirmation` en deletes, fuera `diario_cobro_id`/`webhook_secret`.
- §10 · P2 UX: sin jerga en pantalla, `loadFailed` visible, badges impaga/sin vínculo separados, paginación backend en Woo.
- §10 · P3: tours actualizados y tests de canales (aislamiento, pending→paid, cancelación, reproceso, backorders).
- §10 · Lote B: bypass MeLi eliminado (auditoría 0/0) y UNIQUE parcial de numeración con pre-chequeo en ventas/compras.

### POS, etiquetas y operación
- · POS con atajos F2–F12, arqueo, lector de barras y EAN-13; presets con/sin precio.
- · Etiquetas Fase 6 + spool: presets por entidad, `copias_segun_stock`, monitor e impresoras en Configuración.
- · Importadores endurecidos: `dryRun` con rollback, errores por fila/campo, anti Formula Injection, batch de stock.
- · Rutas legacy redirigidas (`/entregas`, `/remitos`, `/traslados`) y columnas redimensionables persistidas.

### CRM, RRHH y proyectos
- · §5 · Tareas contextuales con filtro por referencia y pestaña automática en toda ficha con `meta`.
- · CRM: pipeline, lista de espera por reposición, outbox multicanal, analíticas RFM y comisiones.
- · RRHH avanzado: contratos, feriados, licencias LCT sin solapamiento y liquidación de entradas.
- §9 · Proyectos completo: hitos, tareas con dependencias, Mi Día, Gantt/calendario, hojas con fórmulas seguras.
- §9 · Documentos: informes PDF, editor enriquecido, firma electrónica con token y contratos con cláusulas.

### Frontend y tests
- · Piloto vista por entidad (`mountEntityView`): datasource común y estado en URL, referencia en Contactos (alta/edición por ruta de detalle, no como modo).
- · Descripción de módulo en columna separada (Aplicaciones) y tabs de detalle en azul (fuera el rojo de peligro).
- · Respiro lateral para títulos/párrafos hijos de tarjeta (fin del texto pegado a los bordes).
- · Refactor de tests: helper único `tests/helpers/isolatedDb.js` y fusiones CRM/RRHH/fiscal/contabilidad (48→42 archivos).

## 2026-12-12 — segunda tanda

### Inventario y operación
- · Asistente de Ajustes de Stock y Carga Inicial: modal canalizado vía operaciones tipo ajuste, motivo obligatorio y lote exigido si el producto lo requiere (acceso desde Existencias; acceso desde Productos pendiente menor).
- · Escaneo en Operaciones: producto por código/SKU, ubicación por código (traslado/ajuste) y lote por código asignado a la línea.

### Códigos de barras y PDFs
- · Buscador rápido: productos por código/SKU/nombre en la paleta Ctrl+K (match exacto primero) y búsqueda por `codigo_barras` en Productos/Existencias.
- · Escaneo ambiente global en todo el ERP (excepto POS y formularios con escaneo propio): venta `779…`, compra `780…`, ubicación y producto resueltos sin enfocar campos.
- · EAN-13 y Code128 reales en etiquetas PDF (`core/print/ean13.js` + `code128.js`) y QR real; térmico ZPL/TSPL ya era real.
- · Barcode en ticket POS y en el footer del comprobante de venta (A4/A5), con el número impreso debajo.
- · PDF de comprobante de compra (`/api/print/compra-pdf` + GET por id) generado desde lo registrado, con barcode interno 780.
- · PDF de existencias en modo detalle por lote (producto × lote × ubicación × vencimiento).
- · Hoja interna de códigos A4 (`/api/print/codigos-interno`): barcode grande por producto; sin barcode se usa SKU/id interno.

### Shell y navegación
- · Navbar horizontal: selector de módulo (izquierda) con pantallas/dropdowns de hasta 3 por módulo, logo centrado, extremo derecho `[empresa] [escaneo] [buscar] [tutoriales] [usuario]` solo íconos.
- · Modo escaneo dedicado: botón de código de barras junto a la paleta que resuelve venta/compra/ubicación/producto.
- · Drawer lateral solo en móvil (≤960px); en desktop el contenido gana los 240px del sidebar.

## 2026-12-14 — Tesorería: tipos de cuenta canónicos y visor PDF

### Tesorería y contabilidad
- · Motor único de impresión sin blob ni visor: todo PDF se genera en el servidor contra su ruta `/pdf` y abre en pestaña nueva, siempre con `Content-Type: application/pdf`; los generadores con payload de pantalla envían un POST con formulario a esa ruta y los guardados por id navegan directo. El servidor reutiliza el cuerpo ya parseado por el router en vez de releer el stream, que era lo que dejaba colgados a los generadores POST como cobros y pagos.
- · Pantalla de detalle del asiento en `/contabilidad/asientos/:id` en lugar del modal del Libro Diario, enlazada desde el Libro Diario y desde el comprobante en Tesorería, con líneas, totales, origen y reversión navegables.
- · Cabeceras PDF unificadas: todo comprobante sin letra oficial sale con letra X, código 099 y la leyenda «DOCUMENTO NO VÁLIDO COMO FACTURA» contenida en su columna; la empresa se encabeza igual en todos los documentos (fantasía primero, razón social debajo), la sección de proveedor de compras tiene padding lateral y el código de barras de venta y compra codifica CUIT, punto de venta, número y fecha, con el mismo texto legible debajo y resolución por escaneo.
- · Código de barras también en cobros y pagos, pie de página centrado y subido en todos los PDF, y detalle de asiento montado con el motor de detalle estándar: solapas de Líneas y de Auditoría y Notas, con el modelo de asientos auditado.
- · Piloto del motor PDF declarativo en Tesorería: cobro y pago se generan desde su snapshot congelado al confirmar, por las rutas `/api/print/cobro/:id/pdf` y `/api/print/pago/:id/pdf`, con retenciones discriminadas, detalle de cheque, total bruto y marca ANULADO dinámica.
- · Compras en el motor declarativo: la orden de compra estrena `/api/print/orden-compra/:id/pdf` y la factura de compra se genera con el constructor nuevo desde su snapshot, con código de producto, número de remito del proveedor y condición de pago en el documento.
- · Ventas en el motor declarativo: comprobante y ticket se generan desde el snapshot congelado al confirmar por la ruta única de venta, con título NOTA DE PEDIDO para la interna, letra oficial solo con CAE/CAI y código de barras único buscable.
- · Producción en el motor declarativo: presupuesto técnico, pedido (con PDF nuevo), orden de producción con snapshot al entrar en proceso y ficha de receta imprimen por sus rutas `/api/print/{presupuesto,pedido,orden-produccion,receta}/:id/pdf`, todas X/099 con la leyenda unificada y las firmas que corresponden a cada documento.
- · Resto de documentos en el motor declarativo: remito por operación con snapshot y sección de transporte, liquidación y recibos de sueldo desde el snapshot al confirmar, contrato y documento de proyecto con constancia de firma electrónica, y certificado de retención, todos por sus rutas `/api/print/...`.
- · Reportes en el motor declarativo: balance, estado de resultados, libro mayor, cuenta corriente, existencias y hoja de códigos internos se generan en el servidor por sus rutas GET `/api/print/...` con período o filtros por query, sin payloads armados en pantalla.
- · Firmas electrónicas operativas en remitos y recibos de sueldo: hash sobre el snapshot congelado, captura interna o en pantalla, y constancia impresa en el documento firmado.
- · Retiro del camino legado de impresión: eliminados los endpoints POST de PDF, las rutas duplicadas fuera de `/api/print` y los generadores imperativos migrados; todo PDF sale por una única ruta GET con el constructor declarativo.
- · Auditoría de código permanente (`npm run audit:code`): grafo de importadores de todo el repo con imports dinámicos incluidos; se eliminaron los únicos tres archivos huérfanos reales (un barrel sin importadores y dos modales de proyectos reemplazados por el workspace).
- · Tipos de cuenta de tesorería canónicos: los siete valores del SSOT con enum en el modelo, validación en alta y edición, migración de históricos, pantalla completa y métodos por tipo alineados en backend y frontend.
- · Arreglos del tipo de cuenta: el POS busca `caja` o `efectivo`, Mercado Libre y WooCommerce buscan `cheque` y aceptan `billetera` como fallback, las transferencias tratan la billetera como cuenta bancaria, `resolveDiario('general')` dejó de recibir un string en CMV, activos fijos y nómina, y las empresas nuevas nacen con diario general.
- · Subcuenta del plan por cuenta de tesorería: al crear una cuenta sin plan elegido se crea su subcuenta imputable bajo `1.1.01` o `1.1.02` según el tipo, y ese código es el visible en el listado de cuentas y en el selector de Mercado Pago.
- · Plan propagado en los asientos de tesorería: las líneas de Cobros, Pagos y la cancelación de la factura mensual de Mercado Pago llevan el `plan_cuenta_id` de la cuenta, así que el Balance ya no fragmenta el saldo de una cuenta entre líneas con plan y líneas solo con nombre.

## 2026-12-15 — Tesorería: cheque operativo en cobro/pago y contraparte visible

### Tesorería y navegación
- · Cheque en el formulario rápido de compra/venta: al elegir método Cheque aparecen número, vencimiento, modalidad y e-cheq; en un cobro el valor entra a la cartera de cheques de terceros y en un pago sale como cheque propio emitido, con opción de endosar un cheque de la cartera. El backend rechaza el método Cheque sin datos del cheque en vez de imputarlo directo contra el banco.
- · Contraparte en cobros y pagos: los listados exponen `cliente_id`/`proveedor_id` junto a `contacto_id`, el pago desde una compra deriva el proveedor del comprobante y un backfill idempotente al arranque repara los movimientos ya cargados sin contacto.
- · Cheques de terceros: el alta suma sucursal, observaciones y contacto que entrega el valor con buscador, sin obligar a crear un contacto para cada librador.
- · Ficha de compra y venta sin pestaña Tareas duplicada: el motor de detalle reconoce la pestaña propia y no agrega la automática.
- · Navbar sin solapes: módulo, logo y acciones en grilla de tres columnas con el logo centrado, y las pantallas del módulo contenidas en su franja con desplazamiento interno.

## 2026-12-15 — Secuencias: resolución canónica, avance atómico y callers explícitos (Fases 1 y 2)

- · Secuencias §13 Fase 1: resolución canónica única con alias legados de venta al código `cbte:{CODIGO}`, serie única de remito y operación de stock, avance atómico en un solo UPDATE ejecutado por `BaseRepository` y empuje del número manual sobre la fila del mismo punto de venta, sin tocar datos; el escaneo de máximos queda como red de seguridad hasta la Fase 4.
- · Secuencias §13 Fase 2: ventas pasa el código AFIP canónico explícito con internas mapeadas por clase a `FX`/`NCX`/`NDX` y la resolución mapea el genérico `INT`; operaciones de stock y remitos piden directamente la serie única `operacion_stock`; la compra interna avanza atómicamente al confirmar y la fiscal conserva el número del proveedor sin tocar el contador de ventas.

## 2026-12-15 — Impuestos: cuenta propia, subcuenta automática e incluido en el precio

- · Impuestos con cuenta propia respetada y discriminación de cálculo: el IVA discrimina su línea por impuesto en los asientos de compra y venta respetando su `cuenta_contable_id` antes que el default de la empresa, el impuesto nuevo sin cuenta, salvo el IVA, recibe su subcuenta automática bajo la cuenta padre de su tipo al crearse, y cada impuesto define si se calcula incluido en el precio, extrayéndolo del neto, o agregado al imponible.

## 2026-12-15 — AFIP: tributo por impuesto y verificación de parámetros WSFE

- · Pantallas de error del servidor: el error no manejado en una petición de página devuelve una página HTML con marca del sistema y mensaje genérico, el detalle queda solo en el log del servidor, la API responde JSON genérico, y un archivo estático inexistente con extensión devuelve 404 real en vez del index de la SPA.
- · Tributo AFIP por impuesto y parámetros WSFE verificables: cada impuesto guarda su Id de tributo de `FEParamGetTiposTributos` con sugerencia oficial al crearse y el comprobante lo usa antes que la heurística por nombre, las consultas `FEParamGetTiposIva` y `FEParamGetTiposTributos` quedan implementadas con botón de verificación en la configuración AFIP, y la ruta de prueba WSFEv1 que faltaba en el backend fue agregada.

## 2026-12-15 — Navegación en pestaña nueva, accesibilidad y selector de empresa

- · Apertura en pestaña nueva respetada en toda la aplicación: el router ya no intercepta Ctrl+clic, clic del medio ni atajos con modificadores, los ítems del selector de módulo son enlaces reales a su primera pantalla, el selector de empresa se refresca al guardar la configuración, y se suman salto al contenido, foco al navegar, retorno de foco al cerrar modales y anuncio de toasts para lectores de pantalla.

## 2026-12-15 — Secuencias: consolidación de datos por PV (Fase 3)

- · Secuencias §13 Fase 3: consolidación idempotente de datos al arrancar que crea las filas canónicas por punto de venta con el siguiente mayor entre filas legadas, canónicas y máximo emitido, desactiva legadas y globales sin borrarlas, y unifica la serie global de operaciones de stock, verificada sobre copia de la base real.

## 2026-12-15 — Secuencias: retiro de fallbacks y auditoría permanente (Fase 4)

- · Secuencias §13 Fase 4: la fila canónica es la única fuente del próximo número, sin escaneo de máximos ni campos legados de empresa ni alias de venta y remito, con recreación desde formato semilla para secuencias internas faltantes, error visible para tipos no configurados y la verificación de desvíos como control permanente.

## 2026-12-15 — Secuencias: pantallas y cierre del §13 (Fase 5)

- · Secuencias §13 Fase 5 y cierre: la configuración de secuencias muestra solo filas vivas y los formularios rotulan el número como sugerido hasta guardar, con lo que la numeración unificada queda completa y el §13 sale del roadmap.

## 2026-12-16 — Tesorería: otros ingresos discriminados en cobros

- · Otros ingresos discriminados en cobros: el cobro elige su cuenta de ingreso con la misma prioridad que el pago elige la de gasto, el ingreso sin cliente cae a la cuenta por defecto de la empresa configurable como otros ingresos, y el formulario suma el selector espejando el de pagos.

## 2026-12-16 — Tesorería: cierre MP, mayor por cuenta y chequeras propias (§9 ítems 6, 7 y 8)

- · Mercado Pago cerrado desde la integración: la cuenta vinculada se valida como billetera activa de la empresa al guardar, el selector solo lista billeteras con alta de billetera nueva desde la propia configuración, cada cuenta de MP tiene su subcuenta transitoria bajo `1.1.09` con reclasificación única del saldo histórico cuando hay una sola cuenta, la factura mensual cancela solo contra la subcuenta de su cuenta y los servicios digitales tienen cuenta propia `5.2.11` separada de la publicidad `5.2.10`.
- · Mayor por cuenta de tesorería: consulta de movimientos por cuenta con saldo inicial, corrido y final por período, accesible desde la grilla de cuentas con exportación CSV y enlace al asiento de cada movimiento.
- · Cheques: marcas cruzado y no a la orden en el alta de terceros y propios, y chequeras propias por cuenta bancaria con rango, correlatividad estricta al emitir, anulación de números con salto del siguiente y rechazos visibles fuera de rango, anulados o fuera de correlatividad.

## 2026-12-16 — Tesorería: cierre del bloque §9 (ítems 1 a 5)

- · Auto-imputación de anticipos al confirmar ventas y compras: los cobros, pagos y notas de crédito disponibles del contacto se imputan solos en orden FIFO contra la factura recién confirmada, marcados con origen automático, y al anular la factura esas imputaciones se revierten sin tocar las manuales.
- · Conciliación bancaria con scoring: cada movimiento del extracto se puntúa contra los del sistema por monto, cercanía de fecha y coincidencia de texto, con sugerencias rankeadas visibles antes de conciliar, auto-conciliación por umbral de puntaje y conciliación parcial con monto conciliado registrado.
- · Pantalla de cartera y cobranza: saldos por contacto con antigüedad en buckets corriente, 1 a 30, 31 a 60, 61 a 90 y más de 90 días, días de mora máximo, promesa de pago registrada por contacto con fecha, monto y nota, y acceso directo al cobro o pago con el contacto preseleccionado.
- · Proyecciones recurrentes con plantillas de alta rápida para sueldos, IVA, IIBB, servicios y alquiler, que crean la definición mensual lista para expandirse en el flujo proyectado.
- · Cortes mensuales y centros de costo: cierre y reapertura por período con bloqueo en el registro de asientos, campo de centro de costo por línea del asiento manual y resumen por centro en el Balance con exportación. El presupuesto anual queda como fase siguiente del ex ítem 5.

## 2026-12-16 — CCT: retiro del texto libre (Fase 6, cierre del bloque 4)

- · CCT Fase 6: empleados y contratos conservan solo las claves foráneas de convenio y categoría, la liquidación resuelve los nombres vigentes desde esas claves para el recibo, el backfill legado quedó protegido para bases sin las columnas viejas y la grilla de empleados ya no expone los textos libres.

## 2026-12-16 — Archivos: modo Detalle y modos reutilizados en fichas (cierre del bloque 5)

- · Archivos modo Detalle en el repositorio general con lista maestra persistida en la URL, metadatos completos, visor integrado de imagen o PDF en el panel, descarga, visor de herramientas y renombre de adjuntos con endpoint propio, más los modos Lista, Mosaico y Detalle reutilizados en la solapa de adjuntos del proyecto sobre el mismo datasource y filtros.

## 2026-12-16 — Portal de terceros por enlace para clientes y proveedores

- · Portal de terceros por token sin login: enlaces vigentes y revocables para comprobantes de venta y compra, órdenes de compra, presupuestos y remitos, con vista pública del documento, descarga de su PDF por la misma ruta pública, registro de accesos, envío del enlace por correo desde la ficha y decisión de aprobación o rechazo del presupuesto con identidad del decisor, huella del contenido y cambio de estado, sin exponer saldos ni otros documentos.

## 2026-12-16 — Inventario: números seriales por unidad (bloque 2)

- · Series por unidad en productos serializables: flag de plantilla, captura obligatoria al recepcionar con unicidad por producto, selección obligatoria al entregar con validación de estado, ubicación y lote, trazabilidad de la serie vendida por línea de venta con su reversa al anular la entrega, reingreso automático de las series de la venta origen al confirmar la nota de crédito, y reversa de recepciones y traslados al anular la operación.

## 2026-12-16 — Vistas: carcasa estandarizada por motor en todas las pantallas (§2 parcial)

- · Ninguna vista no exenta arma su encabezado a mano: las 28 cabeceras manuales de listados y pantallas simples de dashboard, ventas, compras, tesorería, contabilidad, inventario, producción, proyectos, AFIP y base migraron a `mountPageView` conservando ids, acciones y cableado, el motor suma acciones con id y HTML crudo para switchers, y la auditoría de reglas ahora exige motor del engine y prohíbe el encabezado manual en toda vista nueva. Queda pendiente la metadata única de campos por entidad y el estado completo en la URL.

## 2026-12-16 — Vistas: Pedidos declarativo completo y URL de modo y filtros

- · Pedidos migra a `mountEntityView` con búsqueda, filtro de estado y ocultos en la URL y error de carga con reintento, Órdenes y Tareas sincronizan su modo en la URL conservando la persistencia local, y Plantillas lleva rol, tipo, categoría y búsqueda a la URL en cada dibujo.

## 2026-12-16 — Vistas: metadata única, URL de estado y cierre del bloque 2

- · Estándar de vistas completado: Pedidos y Contactos montan con `mountEntityView` con búsqueda, filtros y ocultos en la URL y error de carga con reintento, Órdenes y Tareas sincronizan su modo en la URL, Plantillas, Ventas, Compras y Existencias llevan sus filtros y paginación a la URL, y las etiquetas de Empleado y Producto salen de una definición única de campos consumida por la grilla y por la ficha, sobre la carcasa estandarizada por motor y forzada por auditoría de la tanda anterior.

## 2026-12-16 — Motor PDF: decisiones menores cerradas (bloque 6)

- · Decisiones menores del motor PDF cerradas: la marca de entorno de homologación rige también para el remito con CAI, el nombre de descarga de la venta sigue la convención única por recurso y número, el cliente de impresión propaga la base activa por parámetro en la URL de pestaña nueva, y el correo puede adjuntar un documento generado al vuelo reutilizando el generador declarativo compartido con el portal, quedando el registro de emisiones de reportes como función separada futura, sin acoplar a la generación.

## 2026-12-16 — Paquetes y múltiplos de compra, portal externo de taller, capacidad y rendimiento

- · Paquetes por proveedor y múltiplo de compra: tabla de presentaciones por tarifa con precio por paquete, snapshot completo en compra y orden de compra, normalización silenciosa de cantidad en backend al crear, editar y confirmar (exentas las notas de crédito), recepción en unidades base con último costo por unidad correcto, generadores automáticos de MRP, venta con faltante, cronograma y pedido resolviendo contra la tarifa, columna de múltiplo y presentaciones en la ficha de producto y selector de presentación con re-resolución en Compras y Órdenes de Compra, y extensión a ventas y operaciones de stock detrás de la opción apagada por defecto de la empresa.
- · Portal externo de taller por enlace: la etapa de una orden se comparte por token sin usuario, el taller ve sus insumos y avisa la terminación con cantidades y observaciones, y el aviso queda registrado en el enlace con identidad declarada, huella, fecha e IP, reutilizando el portal de terceros existente.
- · Capacidad de centros de trabajo: centros internos o de taller con capacidad diaria en unidades, carga prorrateada por día desde las ventanas estimadas de las etapas activas y alerta de excedente en el cronograma.
- · Rendimiento de producción: minutos estándar por unidad en la etapa de configuración, snapshot de horas estándar en la etapa de la orden, empleado responsable y horas trabajadas por etapa, porcentaje de rendimiento en la ficha de la orden y resumen por responsable en el cronograma.

## 2026-12-16 — Mapeo producto↔tienda paso 3: retiro de escalares de canales

- · Paso 3 del mapeo producto↔tienda cerrado: retiradas las columnas escalares de Woo y Mercado Libre en productos y plantillas, con migración que corre el backfill de vínculos antes de soltar las columnas en el mismo arranque, resolución e importación de Woo y Mercado Libre únicamente por `vinculos_producto_tienda` y espejos por tienda en curso, desvinculación que también desactiva el vínculo, publicación ya-vinculada derivada del vínculo en la ficha de producto, y regresión actualizada con la migración ejercida sobre columnas legacy recreadas y verificada sobre copia de la base real.
