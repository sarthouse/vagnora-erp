# Registro de cambios

> Resumen público por versión. El detalle ítem por ítem (con commits) vive en [COMPLETADOS.md](COMPLETADOS.md) y en el historial git de cada tag.
> Las versiones se reconstruyeron desde los tags `v0.1.0` a `v0.7.1` y el changelog de tandas; la sección v0.8.0 reúne todo lo hecho después de v0.7.1.
> Los cambios de comportamiento obligatorios para quien actualiza (breaking changes) se rotulan **«Cambio incompatible:»** dentro de su versión; el trabajo en curso vive en la sección *Sin publicar* hasta el próximo tag.

## v0.11.0 - 2026-12-31

Cambios incluidos en esta versión:

### Base de datos: PostgreSQL como único motor

- **Cambio incompatible:** el motor de persistencia pasa a PostgreSQL exclusivamente. `DB_DRIVER=sqlite` deja de estar soportado y el default es `pg`; las instancias SQLite existentes se migran con `pgMigrateData` (conversión validada por conteos y sumas, con rescate de los respaldos ZIP legados `.sqlite`). La migración se hizo en pasos verificados: spike de equivalencia, fachada síncrona sobre worker (misma API de repositorios, sin tocar los servicios), DDL PostgreSQL en dos pasadas con triggers de integridad, gestor de bases con backups y demo en PG, suite dual PG con arranque verificado y migración de datos SQLite→PG.
- **Modo schema para Postgres administrados**: con `PG_DB_MODE=schema`, cada instancia de la app vive en un schema de una única base física (para servicios que no permiten `CREATE DATABASE`, como Supabase). Crear, borrar, duplicar, respaldar y migrar instancias opera igual en este modo.
- **Cambio incompatible:** las columnas marcadas `boolean` en los modelos pasan a tipo `boolean` nativo de PostgreSQL (antes `bigint` con valores 0/1). El paso registrado `booleanos_nativos_pg` convierte las bases existentes sin perder datos al actualizar. Sin impacto visible: la API `/api/v1` ya exponía estos campos como `true`/`false` nativos.
- **Ajustes del motor**: el payload de impresión del spool se codifica en base64 (PostgreSQL no admite el NUL del pulso ESC/POS en texto), las instancias se rotulan según el motor activo, el historial de cambios queda bajo savepoint dentro de las transacciones (una reversión ya no deja filas fantasma) y las expresiones JSON usan cast a `jsonb` en PG.
- **Right-sizing de tipos e índices (Track E)**: se eliminaron 16 índices redundantes (duplicados exactos de una restricción `UNIQUE` o cubiertos por su prefijo), las claves primarias y foráneas internas pasan de `bigint` a `integer` (los ids externos quedan en `bigint`) y `created_at`/`updated_at` pasan de `text` a `timestamptz`. Pasos de migración registrados (`limpiar_indices_redundantes`, `pks_fks_integer`, `timestamps_timestamptz`) convierten las bases existentes sin perder datos.
- **Parsers PG e índices parciales en colas (Track F)**: `pgWorker.mjs` registra parsers estables para `date` (conserva `YYYY-MM-DD`), `numeric` (como `number`) y `json`/`jsonb` (como texto JSON); `schemaBuilder` soporta índices parciales (`where`) y el paso registrado `indices_parciales_colas` reemplaza los índices completos de `export_jobs`, `print_jobs` y `crm_outbox` por índices parciales sobre filas activas/con error más el índice parcial `idx_mail_envios_reintento` en `mail_envios`. Además se normalizan `f.boolean` en `pgMigrateData` y `parseBoolParam` pasa a devolver `true`/`false`.

### Producción y MRP

- **Centro de trabajo explícito por etapa**: cada etapa declara su centro de trabajo, con lote automático y compra consolidada; el alta se difiere hasta completar nombre y taller.
- **Seguimiento en pantalla propia**: el seguimiento de producción salió de Abastecimiento a su pantalla, con modal de reparto horizontal y copia de insumos seleccionados.
- **Reparto en órdenes chicas**: reparto con lote, snapshot de costos por etapa y estado derivado; al asignar una etapa se avisa al taller y los requerimientos se generan desde la curva («aviso al taller» y faltante vivo, con orden de compra borrador para insumos sin proveedor).
- **Receta y requerimientos**: snapshot a costo y recálculo automático en borrador al editar la receta; el requerimiento se congela fuera del borrador salvo observaciones; el código `REQ` sale de la secuencia y la edición es segura.
- **Impresión de órdenes**: el detalle de la orden de producción ocupa el ancho pleno y los documentos internos no llevan número de punto de venta.

### Rendimiento

- **Inventario N+1 previo a la migración**: escaneo de consultas dentro de bucles y batchificación de los tres caminos masivos detectados —edición masiva de precios por selección explícita, trazabilidad de inventario en dos consultas agrupadas y liquidación de comisiones a proveedores con usuarios y contactos precargados—, conservando orden, filtros y advertencias.
- **Micro-caché de catálogos y batching adicional**: caché en memoria con invalidación automática en `BaseRepository` (`catalogCache.js`) para 10 catálogos casi estáticos, tope LRU de 500 sentencias preparadas en `pgWorker.mjs` y batching de lecturas en `stockProyeccionHelper`, `conversacionesService` y `produccionService`.
- **Logs estructurados de migraciones y esquema**: `createLogger('MIGRACIONES')` y `createLogger('SCHEMA')` persisten pasos aplicados, fallos y tiempos totales en `logs/app-YYYY-MM-DD.log`.
- **Corrección para modo `schema` (Supabase)**: `current_schema()` en `sincronizarSecuenciasPg` y `listarTablas`, `execArgv: []` en el worker PG, `booleanos_nativos_pg` previo a vistas/índices parciales y filtro `BASE TABLE` en `timestamps_timestamptz`.

### Seguridad y acceso

- **Passkeys (WebAuthn)**: segundo factor con llave de acceso y acceso sin contraseña mediante passkey, con recordatorio suave de activación del segundo factor para roles sensibles y el enlace de «olvidé mi contraseña» visible en el login.

### Ventas y facturación

- **Facturación por fecha elegible y masiva**: emisión retroactiva por fecha elegible y en lote, con cobertura de comprobantes ARCA WSFEX, CAEA y FCE (exportación de granos).

### Listados y formularios

- **Copia por selección**: copiar filas de los listados con selector de columnas visibles (picker) y copia de columnas visibles en grillas.

### Correcciones varias

- **PostgreSQL**: handshake del worker sin esperas de 200 ms, planes preparados tras cambios de DDL y código de unicidad reconocido; el estado 3 de una respuesta de error del worker ya no se confunde con un error de arranque; el constructor de DDL respeta el dialecto SQLite real cuando se usa para el archivo de origen del migrador.
- **Secuencias**: `ensure` devuelve la fila base sin punto de venta cuando corresponde.
- **Sellos EOP**: parseo robusto de fechas `created_at` provenientes de PostgreSQL.
- **Mercado Pago**: se ignoran referencias no numéricas al buscar por `meli_order_id`.
- **Interfaz**: escapes visibles en las asignaciones `innerHTML` marcadas por la auditoría.
- **Tests**: expectativa de segunda corrida de migraciones corregida, regex de DDL de `domain` actualizado a `bigint`, WARN simulados de `queryStats` silenciados durante la suite y tests renombrados por comportamiento, sin referencias a fases ni secciones.

### CI e infraestructura

- **Plantilla PG de tests**: plantilla compartida por corrida con timeouts de administración acotados; el runner usa PostgreSQL como service container con probe de conectividad (TCP → driver `pg` → fachada) e instala el driver `pg` reportando errores de arranque del worker.
- **Actions en v7** para correr en Node 24 sin deprecación, **concurrencia 4** en la suite para reducir el tiempo de CI y workflow de purga sin hardcodear usuario ni dominio de Hostinger.
- **Auditorías**: el motor único PostgreSQL quedó guardado en las reglas de arquitectura y en CI; la dependencia `pg` quedó justificada con pin exacto y `encodeURIComponent` reconocido por la auditoría de seguridad.

### Documentación

- **Roadmap reordenado**: pendientes repriorizados por valor/esfuerzo, especificación de lotes chicos de producción y firma electrónica en documentos de gestión como trabajo planificado.
- **Guías por audiencia**: guía para contadores y accesos reorganizados en el mapa documental.
- **Registro de la migración PG**: resultados del spike de Fase 0 en `PRODUCCION.md`, inventario N+1 y batchificaciones de Fase 0, y registro de Fase 1 (conexión y DDL ejecutados y verificados).

## v0.10.1 - 2026-12-28

Cambios incluidos en esta versión:

### Producción y motor de formularios/grillas

- **Requerimientos**: las cantidades por variante ya no se reinician al cambiar de modelo ni se pierden los datos cargados; guardián de cambios sin guardar (navegación, Cancelar y cierre de pestaña); el PDF suma el bloque Detalle del requerimiento con código, producto, cantidad requerida y pendiente, y los insumos muestran su SKU; la ficha muestra código y producto en columnas separadas, se puede copiar como imagen o texto (con los datos generales del requerimiento encima) y el panel de actividades y tareas quedó en el lateral derecho como en el resto de las fichas.
- **Motor de grillas a nivel motor**: botones −/+ en columna Acciones separada para cantidades e importes, flechas ↑/↓ que suman/restan el paso en celdas numéricas (también con `Alt` = ×10), editor que ya no cambia el tamaño de la celda al editar, y copiado de tablas a imagen/texto reutilizable en cualquier grilla.
- **Autosave de borradores** en formularios declarativos (piloto en Plantillas): lo tipeado se guarda en el navegador y al volver se ofrece recuperar o descartar; se limpia al guardar y vence a los 7 días.

### Canales en línea (WooCommerce)

- **Detalle de pedido en página propia**: el pedido abre su ficha completa con acciones bajo el Resumen y metadatos técnicos colapsados; los estados llevan color y el listado muestra los ítems.
- **Analítica de productos**: filtros por búsqueda y categoría de WooCommerce (preset de 180 días incluido) y **asistente de curva de producción** de solo lectura con ventas 30/60/90/180 y cantidad sugerida por ventana y cobertura.
- **Categorías importadas y mapeables**: espejo propio de categorías de la tienda (con jerarquía y conteos), mapeo a categorías del ERP que alimenta analítica, asistente, búsqueda de productos y la categoría inicial al importar.

### Instalación, entrega y documentación

- **Wizard inicial de puesta en marcha** en 4 pasos (cuenta, empresa, rubro y módulos) con validación completa antes de crear el primer usuario, y template de entorno reducido a las variables documentadas.
- **Entrega de estáticos**: `index.html` se revalida siempre y el CSS va versionado, para que el CDN de 7 días no mezcle archivos viejos con el JS nuevo.
- Documentación pública reescrita en lenguaje simple (recorrido por módulos, primera implementación e integraciones con tablas de configuración).

## v0.10.0 - 2026-12-26

Cambios incluidos en esta versión:

### Contabilidad y planificación

- **Pantalla Recurrentes y Presupuestos**: administración completa de plantillas recurrentes (editor de líneas con cuadre en vivo, activación y generación manual de vencidos) y presupuestos por centro de costo con comparativo contra el real.
- **Unificación con el flujo de caja**: cada plantilla recurrente espeja automáticamente su proyección mensual en Tesorería, sin cargarla dos veces.
- **Recurrentes que pagan solos**: desde el Libro Diario podés confirmar los borradores recurrentes con un botón; si la plantilla tiene pago automático, al confirmar se crea el pago desde su cuenta de tesorería cancelando la cuenta por pagar (una sola vez).
- **Monotributista como consumidor final**: las compras/ventas con IVA no computable ya no rompen al cargar — el IVA va entero al gasto o al ingreso según corresponda.
- **Retenciones sufridas por impuesto**: analítico nuevo (compras/ventas) en la misma pantalla, insumo para liquidaciones; la plantilla Responsable Inscripto suma la cuenta *Anticipos de Ganancias*.
- **Activos fijos completo**: la amortización mensual corre sola (worker y al cerrar el mes, sin duplicar), la baja por venta genera su comprobante asociado con el resultado contra el valor neto contable, y el revalúo asienta contra la Reserva por Revalúo o a resultado, con constancia en la ficha.
- **Estados contables en Cierres**: Estado de Flujo de Efectivo (directo, concilia caja y bancos contra el mayor) y Estado de Cambios en el Patrimonio por período, de solo lectura sobre el libro.
- **Alertas de presupuesto**: podés cargar un umbral de desvío por centro de costo (ej. 20%); al superarlo, la pantalla lo marca y el estado operativo avisa solo.

### Tesorería e impuestos

- **VEPs en pagos**: número de volante, período y jurisdicción, con desglose de componentes del monotributo (impuesto integrado, jubilación y obra social) validado contra el total; el formulario acepta cuentas pasivas a cancelar (ej. retenciones a depositar).
- **Centro de costo en pagos directos**: el gasto operativo pagado sin compra entra al real del presupuesto por centro; la categoría se autocompleta desde la cuenta elegida.
- **Indicadores de ciclo** en Flujo de Caja: cobranza (DSO), pago (DPO), stock (DIO) y ciclo de caja, con sus rotaciones (ventana 90 días).
- **Calendario fiscal** (en Cierres): cargás los vencimientos del año por impuesto y terminación de CUIT; el sistema avisa en el estado operativo los que vencen en los próximos 7 días según tu CUIT.
- **Cobranza automática** (Tesorería → Cartera): recordatorios escalonados a clientes con deuda vencida por SMS y/o email según los canales que habilites, con registro de cada gestión; una promesa de pago vigente pausa los avisos.
- **Conteo cíclico** (Inventario): foto del stock por ubicación/lote, carga de lo contado y ajuste recién al aprobar — el stock no se mueve hasta la aprobación.

### Canales y conversaciones

- **WooCommerce**: los dígitos del documento mandan sobre el tipo declarado (11 = CUIT/CUIL, 7-8 = DNI Consumidor Final); campo tipo de documento configurable por tienda; solo los estados facturables crean venta/cobro.
- **Históricos de canales**: botón «Crear ventas históricas» en WooCommerce y Mercado Libre que convierte en lote (con vista previa y reporte) los pedidos anteriores a la fecha de corte que están en estado facturable y todavía no tienen venta.
- **Pedidos con estado claro**: los listados de WooCommerce y Mercado Libre muestran por separado si el pedido ya se facturó y si ya se entregó, con filtro «Sin facturar» para encontrar rápido lo pendiente.
- **Pedidos completos**: al ingresar, un pedido todavía no facturable puede reservar el stock sin crear la venta (se libera sola al facturar o cancelar); al crear la venta desde un pedido podés revisar antes la entrega, el cobro y el depósito, y también crear ventas en lote desde la selección de la grilla. Si la venta se anula, el pedido se puede «marcar no facturado» y re-facturar.
- **Pedidos de venta internos**: nueva pantalla para cargar pedidos a mano con reserva de stock, remitos parciales y facturación parcial (total o con entrega inmediata), duplicar, cerrar/reabrir y armar el mail al cliente.
- **Una tienda WooCommerce, varias empresas**: dos empresas pueden vender en la misma tienda con una sola conexión e ingesta; cada pedido se despacha a la empresa dueña de su método de pago, cada una factura con su CUIT y solo un perfil publica stock y precios. La migración desde las tiendas actuales se hace desde Integraciones → WooCommerce.
- **Documentos con historial y vencimientos**: los documentos de proyecto guardan cada versión al editarse (y se puede restaurar cualquiera sin perder el historial); los contratos pasan solos a «Por Vencer» y «Vencido» en la fecha que corresponde, con su tarea de revisión; las carpetas pueden restringirse por usuario o grupo (la restricción hereda a las subcarpetas) y el pase a firma/vigencia de un contrato lo controla su responsable y otra persona distinta al aprobar.
- **Legal societario**: libro de participaciones con movimientos y % de capital, comunicaciones a socios y publicaciones registrales con vencimiento, concursos y quiebras con etapas y créditos verificados, actuaciones de peritos e inspecciones, borradores legales desde plantilla y libros de actas con folio correlativo. Las presentaciones legales también se pueden imprimir en papel oficio.
- **Proyectos con presupuesto y plantillas**: la ficha muestra presupuestado vs. real del centro de costo del proyecto; los proyectos nuevos pueden nacer desde una plantilla (hitos, tareas y documentos base); las tareas pueden repetirse sola al completarse (diaria, semanal o mensual); y el resumen del proyecto puede enviarse por correo en forma programada con avance y vencimientos.
- **Archivos buscables y versionados**: Mis archivos busca también por contenido (PDF y textos, sin OCR), los adjuntos guardan el historial de versiones al reemplazarse (con descarga y restauración), se pueden marcar favoritos y etiquetar, y compartir con un link que vence y cuenta accesos.
- **Dos empresas, una tienda**: en WooCommerce podés limitar qué métodos de pago factura cada tienda (ej. transferencia en una empresa, checkout en la otra) sin duplicar la tienda global — cada pedido se factura con el CUIT que corresponde.
- **Conversaciones**: menú de comandos unificado (`/ayuda` abre el menú, sin enviar nada al bot), el rayito queda solo para respuestas rápidas, búsqueda global desde la sidebar andando, y `/estado` guarda efectivamente tu texto de presencia.
- **Borradores y llamadas con salud**: lo que escribís en un chat queda guardado aunque cambies de conversación (y se borra al enviar); si tu servidor TURN se cae, el estado operativo avisa en vez de enterarte cuando un cliente no puede conectar.
- **IA en la conversación**: con la IA del bot activada, el encabezado del hilo suma «Resumir» (síntesis de los últimos mensajes) y «Sugerir respuesta» (borrador editable en el composer, nunca se envía solo).
- **«Cambio incompatible:» Bot con permisos e IA con datos**: cada comando pide el mismo permiso que su pantalla (sin permiso, el bot lo avisa) —los usuarios que antes podían pedir `caja`/`costos`/`ventas` sin el permiso del módulo ahora reciben la negativa— y con `ia <pregunta>` —si la IA del bot está activada— podés preguntar en lenguaje natural (ventas del mes, saldo de caja, vencimientos) y la respuesta sale de consultar herramientas de solo lectura con tu permiso, sin inventar números.

### Informes y correo

- **Envíos programados (Tableros e informes)**: el resumen del dueño (ventas, caja, cheques por vencer, stock crítico y pendientes), un tablero o un reporte guardado salen por correo en el horario y la frecuencia elegidos (diaria, semanal o mensual), con PDF y CSV adjuntos en los reportes. Sin correo configurado, el intento queda asentado con el motivo legible.
- **Reportes a medida**: suma la fuente de stock, la segunda agrupación (pivote) y la exportación en PDF además del CSV.
- **Bot**: `reporte <nombre>` y `tablero <nombre>` ejecutan lo guardado y contestan con el resumen y el gráfico.

### Robustez interna

- **Seguridad operativa**: ensayos de recuperación automáticos mensuales con evidencia (si un ensayo vence o falla, el estado operativo avisa), auditoría de cambios por entidad con cadena de control verificable, y escaneo de dependencias en cada merge.
- **Aprobación de compras por monto**: configurás un umbral y las órdenes de compra que lo superan quedan Pendientes de Aprobación hasta que las envíe un usuario con el permiso «Compras · Aprobar órdenes».
- **Comprar desde el pronóstico**: en Flujo de Stock, el botón «OC borrador» genera la orden de compra desde la cantidad sugerida por el pronóstico de ventas (proveedor habitual o el que elijas), lista para revisar.

- Registros únicos (SSOT) para códigos AFIP de comprobante/documento, condición IVA y estados de canales, con nueva **Regla 19** en la auditoría que bloquea duplicarlos fuera de su fuente.
- **Operaciones delicadas con re-confirmación de contraseña**: anular documentos confirmados, cerrar/reabrir períodos, aplicar la plantilla de cuentas, amortizar o dar de baja activos, restaurar respaldos y resetear el 2FA ajeno ahora piden tu contraseña actual en el momento (además del permiso de tu rol).

## v0.9.1 - 2026-12-26

### Canales online

- **CUIT validado contra el padrón ARCA (opt-in por tienda WooCommerce)**: al importar clientes, si activás la opción en la configuración de la tienda, el CUIT se contrasta con el padrón oficial para determinar la condición frente al IVA (Responsable Inscripto, Monotributo, Exento o Consumidor Final). El DNI siempre queda como Consumidor Final, y el tipo de documento que declara tu tienda se mapea automáticamente. Si el servicio no responde, la importación sigue sin interrupciones.

### Correcciones y robustez

- **Libro IVA**: los documentos LE, LC y CI se reportan ahora con su código AFIP correcto (antes caían en un código genérico).
- **Auditoría de código reforzada**: nuevos chequeos automáticos que impiden duplicar registros y mapeos fuera de su fuente única (sin impacto visible).

## v0.9.0 - 2026-12-26

### Contabilidad más sólida

- **El libro no se puede descuadrar**: la base rechaza confirmar asientos que no cuadran y protege lo ya confirmado (no se edita ni se borra; se revierte con contra-asiento). Cada asiento cerrado queda encadenado a un sello de control, así cualquier manipulación posterior se detecta.
- **La mercadería queda valuada al entrar**: al confirmar la recepción de una compra, el stock se activa en Bienes de Cambio al costo de ingreso; al entregar una venta, ese costo pasa a gasto. El saldo de Bienes de Cambio coincide con el stock valorizado, y anular una operación revierte su asiento.
- **Cierres verificados**: al abrir un ejercicio, su saldo inicial es exactamente el cierre anterior, y el sistema lo comprueba solo. El libro diario se puede exportar en texto plano para auditarlo fuera del sistema.
- **Saldos en dólares al cierre**: se puede revaluar la posición en moneda extranjera a la cotización del día, con la diferencia de cambio asentada y reversible.
- **Controles configurables**: cada empresa puede definir condiciones sobre saldos de cuentas (mínimos, máximos o valores exactos); si alguna no se cumple, aparece un aviso en la salud operativa y en los canales de alerta.

### Reportes a medida y tableros

- **Reportes propios**: armá informes sobre ventas y compras (agrupaciones, totales y filtros) y guardalos con nombre; se exportan a CSV.
- **Tableros**: organizá tus reportes guardados en paneles con tablas, gráficos y números destacados. Viene incluido un "Panel del dueño" de ejemplo.

### Respaldos y salud operativa

- **Respaldos completos**: se generan comprimidos y cifrados, con descarga y recuperación en una base nueva desde la pantalla.
- **Salud operativa visible**: la pantalla de Configuración muestra el tamaño de la base, los correos fallidos, los tickets POS pendientes de factura, el atraso de las colas de trabajo y las consultas lentas, con avisos automáticos cuando algo supera los umbrales.

### Uso diario

- **Mensajes**: al entrar ya no se abre una conversación sola; se vuelve a la lista con un botón para no perderse. La búsqueda de la sidebar encuentra mensajes en todas tus conversaciones, y el comando para tu texto de estado ya guarda correctamente.
- **Canales online**: el mismo cliente se reconoce al comprar por WooCommerce o por Mercado Libre (sin duplicarse), las ventas importadas no se duplican aunque se reimporten, y el stock y los precios se publican en todos los canales desde un solo lugar (automático al cambiar un precio).
- **SMS transaccional**: avisos cortos por Twilio (venta confirmada, despacho y pago de Mercado Pago en revisión) con registro de cada envío, reintentos acotados y activación por evento en Proveedores transaccionales. El evento de vencimientos avisa cheques en cartera y facturas próximas a vencer, sin repetir avisos. Sin proveedor configurado, todo se omite sin bloquear nada.
- **Selector de empresa**: muestra razón social, nombre de fantasía o CUIT según esté cargado.
- **Interruptores más claros**: los activado/desactivado de formularios y configuraciones se ven como interruptores de encendido.
- **Accesibilidad**: foco visible al navegar con teclado y auditoría automática de contraste y textos alternativos.

## v0.8.8 - 2026-12-24

### Requerimientos y producción

- **Pedidos ahora se llaman requerimientos**: la pantalla, la API y el PDF usan el nombre nuevo (los datos existentes se migran solos al arrancar). El requerimiento puede llevar un **taller por defecto** que se hereda a las etapas al lanzar la orden, con protección contra lanzar una segunda orden sobre el mismo requerimiento.
- **Carga de talles más rápida**: botones −/+ en cada cantidad y acción «Repetir último lote» para copiar las cantidades del pedido anterior del mismo producto.

### Facturación electrónica (ARCA)

- **Producción conecta de verdad**: el servidor de ARCA en producción usaba un cifrado que los sistemas actuales rechazaban; la conexión quedó corregida y verificada en ambos ambientes.
- **Un certificado por ambiente y por empresa**: homologación y producción conservan cada uno su clave, solicitud y certificado sin pisarse; el ya cargado sigue funcionando sin trámites nuevos.
- **Certificado visible**: la pantalla muestra titular, emisor, serie y vencimiento, y permite descargar el certificado cargado. La clave privada nunca se muestra ni se descarga.

### Usuarios y empresas

- **Empresas habilitadas por usuario**: desde la ficha de cada usuario se eligen las empresas entre las que puede cambiar; solo un administrador puede hacer esa asignación.
- **Un solo superadmin**: nadie que no sea superadmin puede otorgar el grupo Administrador ni crear grupos con privilegios de administrador. El grupo común «Administración» trae todos los permisos operativos sin gestión de usuarios.
- **Cambiar de empresa ya no deja datos de la anterior**: la pantalla se repinta con la información correcta al instante, con los formatos de fecha, hora y montos de la empresa nueva.

### Conversaciones

- **Compositor en el celular**: en pantallas chicas los botones quedan arriba y el cuadro de texto abajo, separado y a todo el ancho, con enviar y micrófono a su derecha.

## v0.8.7 — 2026-12-22

### Usuarios y contactos

- **Sincronización entre la cuenta y la persona**: lo que se corrige en la ficha de usuario (nombre, email, tipo y número de documento y domicilio) se refleja en el contacto vinculado, y lo que la persona cambia en Mis datos del portal (nombre y email) se espeja en su cuenta de acceso. Antes ambas copias podían divergir en silencio.

## v0.8.6 — 2026-12-22

### Seguridad

- **Recordar usuario y dispositivo confiable**: el login puede recordar el usuario en ese navegador, y el paso 2FA ofrece «Confiar este dispositivo por 30 días» para no repetir el código en el mismo equipo. Los dispositivos confiables se listan en Mi cuenta → Seguridad con su último uso y se pueden revocar; se revocan solos al cambiar la contraseña, resetear el 2FA o desactivar la cuenta. Todo queda en la auditoría de accesos.

## v0.8.5 — 2026-12-22

### Seguridad y usuarios

- **Códigos de recuperación en un solo campo**: al activar o regenerar el 2FA, los códigos se muestran en un textarea de solo lectura (uno por línea) para copiarlos de una vez.
- **Solapa Accesos en la ficha de usuario**: el historial de ingresos y eventos de seguridad salió del formulario y vive en una solapa propia con tabla (evento, fecha, IP y detalle).

## v0.8.4 — 2026-12-22

### Seguridad

- **Verificación en dos pasos (TOTP)**: alta autoservicio desde Mi cuenta → Seguridad con QR y código manual (secreto cifrado), login en dos pasos con challenge de 5 minutos, 10 códigos de recuperación de un solo uso, baja y regeneración con contraseña + código, y reset por administrador desde la ficha de usuario. Obligatoria para administradores (la API queda gateada y el frente fuerza el alta), optativa para el resto. Todo evento queda en la auditoría de accesos.

### Recursos humanos

- **Fichaje automático al iniciar sesión (opcional, apagado por defecto)**: con el casillero de Parámetros técnicos activado, el login registra la entrada del empleado solo si no hay una jornada abierta (origen `login`, sin duplicar si ya fichó por kiosco o botón). Salida y pausas siguen siendo manuales.

### Conversaciones

- **Presencia verdadera**: el indicador «en línea» sale de las conexiones SSE vivas del servidor (no del timestamp de última conexión, que queda como dato informativo), con aviso en vivo cuando un usuario entra o sale y el comando `en linea` del bot sobre la misma fuente.

## v0.8.3 — 2026-12-22

### Costos consolidados

- **Matriz comparativa por talle y modelo**: modo alternativo a la tabla conmutables y persistido, con el margen % (y $) por variante, semáforo por umbrales del canal, promedio por modelo y copia como imagen por matriz. El consolidado expone la combinación de cada variante para ubicarla por talle.
- **Fuera el gráfico de extremos**: la pantalla queda con filtros, KPIs y tabla; el gráfico de 5 peores/5 mejores márgenes por variante duplicaba talles y no aportaba lectura gerencial.

### Navegación

- **Sin breadcrumb en pantallas independientes**: Flujo de Stock, Flujo de Caja y Cheques ya no muestran el enlace al módulo padre sobre el título, porque son ítems propios de su menú. El breadcrumb queda solo en fichas y formularios dependientes.

## v0.8.2 — 2026-12-22

### Conversaciones

- **Barra de formato en el compositor**: botón «Aa» que despliega Negrita, Cursiva, Tachado, Código, Cita, Lista y Enlace sobre el texto seleccionado (con toggle al volver a aplicar), reutilizada al editar mensajes. El cuerpo sigue guardándose como texto Markdown; `markdownLite` suma el tachado `~~texto~~`.

## v0.8.1 — 2026-12-22

### Inventario y catálogo

- **Menús de Inventario rebalanceados**: Catálogo (Productos, Edición masiva, Configuración de catálogo con tira interna entre Categorías/Variantes/Unidades/Ubicaciones), Stock (Existencias, Operaciones, Flotas) y un tercer desplegable Reportes (Cuadro de stock, Flujo de Stock, Kardex, Trazabilidad, Rutas y Costos consolidados).
- **Ubicaciones unificadas**: la tabla y el árbol viven en una sola tarjeta con selector Lista Editable/Árbol Jerárquico persistido, igual que Categorías y el Plan contable.
- **Editor masivo rehecho**: filtros por búsqueda/categoría/ítem, selección persistente entre filtros con el motor de tablas (Shift+clic por rango), selector de campo (precio/costo/ambos) y de modo (porcentaje/importe fijo) con validaciones y formato monetario, costo editable en preview con grilla planilla y SKU antes que el nombre.
- **Árbol de contactos**: la lista de Contactos suma el modo Árbol sobre el motor de listas del engine (`list.tree`), con nodos enlazados a la ficha y alta de subcontacto desde el propio árbol.

### Sistema

- **Motor de tablas**: selección masiva con `preselectedIds`/`onSelectionChange` reutilizable (Shift+clic nativo) y regla de auditoría contra selecciones artesanales en vistas.
- **Imágenes**: la copia como imagen quedó unificada en la librería compartida (Recetas la reutiliza en vez de su copia local) y el Pronóstico de ventas suma su botón de copia.

## v0.8.0 — 2026-12-22

### Producción, compras e inventario

- **Recepciones parciales en los dos flujos**: la orden de compra se sincroniza con las recepciones de stock (cantidad recibida por línea con tope y estado Recibida Parcial, reversible al anular); la recepción de etapa de taller admite parciales acumulativas con `cantidad_aceptada` (la etapa sigue abierta hasta la final) y el ingreso parcial de producto terminado valida el remanente neto en el backend.
- **Cuadro simple de mando de stock**: pantalla nueva con un cuadro por categoría (ítem, variantes y totales), exportable a imagen por categoría y como función del bot (`cuadro stock`).
- **Pronóstico segmentado y des-censurado**: filtro por canal (WooCommerce, Mercado Libre, POS, interna), foto diaria de disponibilidad con velocidad corregida por días vendibles, detección de spike promocional, cantidad sugerida a producir (objetivo + lead time menos disponible y en camino, con múltiplo de lote) y orden borrador creada desde la sugerencia. Lead time real por taller desglosado por etapa.
- **Garantías y cambios**: plazo de garantía por producto que completa la fecha de la serie al recepcionar, motivos cerrados validados, vencimientos en el calendario y cambio guiado desde el caso (NC por devolución + venta de reemplazo vinculadas, matriz destino × resolución con retención QC resolvedora de destino final).
- **Analítica de fábricas**: scorecard por taller (a tiempo, completa, primera pasada, Pareto de desvíos por motivo y de motivos de garantía), desvíos clasificados por motivo en la recepción de etapa, tope de preventa por variante sumado al stock publicado en WooCommerce y editor masivo de precios con vista previa sin persistir.
- **Tabs ancladas en la URL**: las solapas de los engines escriben `?tab=` al cambiar (sobrevive recarga y se puede compartir), preservando el resto de la URL.
- **Despliegue Hostinger**: purga de caché al arrancar el servidor y workflow de GitHub Actions tras el push a `main`, más `robots.txt` sin rastreo de `/api/`.

### Limpieza y consistencia interna

- **Auditoría en cero y split de CSS**: literales de estado migrados a la SSOT (`stateMachine`/`ssotConstants`, con grupos nuevos de casos, hojas de ruta, campañas, anticipos y planes), botones a `renderActionBtn`, cero `style` inline residuales y `views.css` dividido en tres módulos con la misma cascada.

### Conversaciones

- **Chat interno completo**: directos, canales con miembros, «Notas para mí», presencia con estados capitalizados y «No disponible» para quien nunca se conectó, ficha «Mi información», bandeja de entradas navegable, fijados, reacciones, recordatorios desde menú rápido, edición hasta una hora con historial, cita clickeable que salta al mensaje citado y ↑ para editar el último propio.
- **Bot de consultas**: responde por directo `stock`, `ventas`, `caja`, `compras`, `resumen`, `vencimientos`, `stock bajo`, `casos`, `tareas`, `en linea`, `hora` y `ayuda`; avisa cuotas de suscripciones y manda los recordatorios vencidos.
- **Multimedia**: notas de voz grabables con vista previa, adjuntos de imagen, documento, audio y video, tarjeta de enlace estilo Open Graph —imagen grande, título, descripción y dominio— resuelta en segundo plano también al escribir, visor de imágenes y videos con navegación entre medios, galería de adjuntos en la información y stickers por usuario comprimidos a 512 px, guardables desde cualquier imagen recibida.
- **Adjuntos cifrados en reposo y tope unificado**: los archivos de Conversaciones se guardan cifrados con AES-256-GCM (`cryptoVault`, retrocompatible con archivos legados sin cifrar) y el tamaño máximo de adjunto es un parámetro global (`adjunto_max_mb`, 1-100 MB) aplicado en Conversaciones, registros, Mis archivos, correo y editores. El `.env.example` ahora se regenera desde `src/config/env.js` con `node scripts/genEnvExample.mjs`.
- **Llamadas flotantes y reuniones grupales**: el modal de llamada pasó a panel flotante minimizable sobre el chat, con temporizador desde la conexión, controles de micrófono y cámara, compartir pantalla con reemplazo de pista en todos los pares y registro de llamadas y reuniones —directas y de canal— visible en la información de cada conversación. Las reuniones grupales nativas resuelven por malla WebRTC señalizada por el SSE propio, con presencia en memoria del servidor, invitación al resto del canal al unirse el primer participante y negociación perfecta ante ofertas simultáneas.
- **Organización**: selección múltiple para copiar, reenviar y eliminar en bloque; papelera con restauración; mensajes programados con solapa propia; respuestas rápidas enlazadas con los comandos `/`; encuestas votables en canales; buscador por conversación con sintaxis `desde:`/`hasta:`/`de:`/`tipo:`; rutas directas `/mensajes/<usuario>`, `/mensajes/me`, `/mensajes/bot` y `/mensajes/canal/<id>`.
- **Preferencias y tópicos**: Enter envía configurable, marcado automático de leídos, avisos de escritorio y sonido, mostrar hora y vistos, fondo del chat con motivos —Trama por defecto, Rayas, Cuadros o Ninguno— y suscripción a tópicos del sistema con avisos del bot por directo o en el canal elegido. Slack, webhooks y plantillas de correo siguen configurándose en Integraciones/Correo (credenciales de administrador), enlazados desde Preferencias.
- **Campana flotante, bandeja con filtros y tareas desde el chat**: la campana de la barra superior abre un menú de notificaciones sin cambiar de pantalla —filtros Todas/No leídas/Leídas, descartar con ×, marcar todas leídas y navegación al contexto—; la Bandeja suma filtros por tipo y destaca los mensajes que te mencionan a vos o a `@todos`; y `/tarea <título> @<usuario>` crea tareas asignadas desde el compositor de cualquier conversación. Los adjuntos muestran ícono por tipo de archivo y las solapas Bandeja/Papelera/Programados comparten estilo.

### Sistema

- **Formato de fecha global configurable**: en Parámetros técnicos → Formatos numéricos se elige `dd/mm/aaaa` o `dd/mm/aa` y aplica a todas las pantallas del sistema desde el formateador central, con actualización en vivo al guardar y al cambiar de empresa.
- **Fichas con lateral de Actividad y tareas**: las pantallas de detalle muestran dos contenedores —la ficha y, separado por un espacio, el panel de auditoría y tareas— que arrancan en la misma línea superior y cierran en la misma inferior. El panel reúne auditoría siempre visible, tareas vinculadas, un compositor único con destino Nota interna/Mensaje al equipo y la línea de tiempo filtrable por tipo; se despliega con «Actividad y tareas» o como cajón en pantallas chicas.
- **Selector de fecha y hora propio**: reemplaza al nativo del navegador en Conversaciones y en los formularios, con estilos de ambos temas. Respeta el formato de hora configurable —24 h por defecto o 12 h— y la zona horaria de la empresa —Buenos Aires por defecto—, ambos en Parámetros técnicos → Formatos numéricos.
- **Previsualización de importaciones**: antes de importar en la pantalla de Importación y Exportación se puede validar el archivo en la misma pantalla —columnas detectadas, faltantes, obligatorias y desconocidas, muestra de filas con el error de cada una y corrida en seco sin guardar nada— y fijar valores por defecto para celdas vacías o faltantes, que aplican también en la importación definitiva.

### Proyectos

- **Mejoras estilo Trello/Jira/Redmine/Notion**: etiquetas y checklist liviano en tareas (filtros y chips en Kanban), miembros por proyecto con roles y filtro «Mis proyectos», sprints sobre hitos, timer en vivo sobre `tarea_tiempos` e import/export Markdown en documentos.

### Crédito, tesorería y control horario

- **Herramientas crediticias**: cheques en cartera/emitidos y cuotas de préstamos en el calendario unificado y el flujo proyectado, préstamos con cuotas mensuales automáticas y cierre al pagar la última, y carpeta de crédito sobre expedientes con checklist bancario y PDF de carátula.
- **Kiosco de fichaje**: PIN hasheado por empleado (legajo/CUIL + PIN, sin usuario ERP), pantalla pública `/fichaje` y reporte de control horario PDF/CSV con llegadas tarde contra hora esperada y tolerancia.
- **Seed de bancos argentinos**: catálogo `bancos` con los principales bancos del país, sembrado idempotente y selector buscable (con texto libre) al cargar cheques.

### Órdenes firmadas (e-OP) — módulo opcional apagado por defecto

- **Sellos Ed25519**: payload canónico, Merkle del BOM y firma de la orden al crearla y de la recepción de etapa al recepcionarla, con clave por empresa cifrada (`cryptoVault`) y verificación anti-manipulación; scoring de talleristas desde los datos reales de etapas.
- **Índices económicos y montos indexados**: tabla de series oficiales (IPIM, IPC, UVA, BADLAR) con carga por fecha y conversión entre cotizaciones; los hitos del módulo fiduciario pueden guardarse en unidades indexadas con snapshot y liberarse al valor vigente, sin fallback cuando falta la cotización.
- **Módulo fiduciario**: escrow por hitos del facón (libera pago al taller en borrador), timelocks con mora y silencio positivo sobre el worker de despacho, declaraciones de avance del taller desde el portal y eventos webhook salientes firmados (`orden.sello_creado`, `eop.hito_liberado`, `eop.timelock_vencido`). Vive apagado por defecto (`defaultEnabled: false`): solo se activa para un piloto que lo requiera.

### Sitio público y navegación

- **GitHub Pages propio** (`3f8af0f`, `e60ad95`, y trabajo posterior sin publicar): landing oscura integrada como portada Docsify con hero y tarjetas enlazadas al manual, documentación con buscador, favicon reutilizado de la app, recorrido por módulos, manual ilustrado convertido a páginas Docsify buscables (`MANUAL.md` con capturas regeneradas) y presentaciones por rubro como secciones armonizadas (Gráficas, Servicios).
- **Modo oscuro en la documentación**: la landing es oscura siempre; Docsify suma toggle manual claro/oscuro persistente (además de respetar la preferencia del sistema), con etiquetas de títulos y bloques de código unificados en ambos modos.
- **Navbar sin desborde**: máximo 3 dropdowns de pantalla por módulo (Tesorería en uno solo), prefijos lazy de `/fichaje` y `/catalogo` (daban 404 en frío) y teclado del kiosco rehecho como keypad 3×4 accesible para dedo.

## v0.7.1 — 2026-12-20

- **Alertas de ausentismo**: endpoint y sección en Nómina con faltas reiteradas en ventana configurable, altas médicas próximas/vencidas y vencimientos de examen médico/contrato.
- **CRM avanzado**: webhook público de leads por slug con dedupe por email, segmentos guardados, plantillas de envío programables y conversión por campaña/origen en Analíticas; `campana`/`utm_*` persistidos al crear oportunidades y conversión a presupuesto preservando vendedor/comisionista.
- **Proveedores transaccionales**: adaptadores Brevo/SendGrid/Twilio con `fetch` nativo y degradación honesta sin configurar, credenciales cifradas por empresa y solapa en Integraciones.
- **Rutas de stock avanzadas**: QC que bloquea la auto-confirmación, reglas por producto, pull por stock mínimo con reposición, ventana horaria push y tablero de flujo.
- **Fix de seguridad CI**: whitelist estricta en `restoreCheck` y escapado de interpolaciones en el tablero personalizado; el auditor de seguridad quedó en 0 críticos.

## v0.7.0 — 2026-12-20

- **Catálogo público por slug**: solo productos publicados, sin costo ni stock exacto, con pedido de presupuesto acotado a la empresa del slug; y **rutas de stock push/pull MVP** (`stock_rutas`, guarda anti-bucle por profundidad siguiendo la cadena de operaciones).
- **POS completo**: sesión propia por cajero, cola de pendientes de CAE con reintento, escaneo de series y lotes, cobro mixto con recargos por medio de pago, redondeo de vuelto, idempotencia por `client_tx_id`, cola offline con ticket provisional y arqueo por denominaciones.
- **Worker de despacho compartido**: una única cola extensible (correo, CRM outbox, Telegram, preguntas MeLi, notificaciones, reintentos webhook, pollings Woo/MeLi, suscripciones y backups) con guard anti-solape y estado visible.
- **CRM conversacional y comunicaciones**: conversaciones bidireccionales con dedupe, Bandeja de consultas sin responder con métricas FRT, preguntas de Mercado Libre en la bandeja, webhook WhatsApp/Meta opt-in con firma y atribución CTWA, Telegram por polling y saneamiento general de credenciales cifradas.
- **Slack como canal operativo**: webhooks cifrados con reglas y plantillas editables, eventos reales de caja/presupuesto/AFIP/caso/pago MP/backup y comandos entrantes firmados (stock, caja, pendientes).
- **Integraciones endurecidas**: cifrado en reposo de WooCommerce/Mercado Libre/Mercado Pago, timeouts nativos, NC automática en cancelaciones Woo, eventos de pago MP en revisión y atribución UTM/click IDs desde `meta_data`.
- **Suscripciones**: ciclos idempotentes que crean la venta (borrador o confirmada), precio de catálogo o fijo, link de pago de Mercado Pago con regeneración y conciliación de cobros.
- **Backups y operación**: ZIP local con retención, Google Drive (scope `drive.file`) y S3 compatible cifrado (SigV4 + AES-256-GCM), ensayo de restore verificable, purga de logs/accesos y tarjeta de salud con umbrales.
- **Flotas y logística**: vehículos con vencimientos al calendario, hojas de ruta con paradas desde remitos, geocodificación manual y tracking postal con adaptadores reales para Correo Argentino y Andreani.
- **Legal**: módulo opcional de sociedades, expedientes, documentos cifrados, DFE, intimaciones y planes de pago ARCA con cuotas automáticas, todo proyectado al calendario.
- **Casos/RMA, chatter y calendario**: módulo de casos con máquina de estados, historial de cambios por entidad (`entidad_cambios` + panel unificado), calendario unificado (suscripciones, requerimientos, facturas, AFIP, legal, flota), feed `.ics` revocable y Kanban con reversión optimista.
- **RRHH**: reclutamiento con conversión a empleado, bajas explícitas con telegramas y checklist de egreso, liquidación final extendida (integración de mes, SAC, tope Art. 245/Vizzoti), anticipos con descuento automático, firma de recibos, costo laboral, ausentismo y vencimientos legales.
- **Proyectos y rentabilidad**: requerimientos de producción renombrados, `estado_cliente` en portal, `venta_id`/`proyecto_id` vinculables y rentabilidad extendida; documentos con Markdown como base del workspace posterior.
- **Motor de impresión declarativo**: PDFs por GET en pestaña nueva (sin blob ni `window.print()`, forzado por Regla 15), etiquetas por GET, reportes PDF/CSV de margen, costo laboral, ausentismo y conciliación, y helper único de descargas.
- **Vendedores y comisiones**: vendedor/comisionista persistidos en ventas y POS, visibles en PDF de venta y remito, con herencia desde el contacto y liquidación a Nómina o Proveedor.
- **Intercambio de datos**: parser CSV único, registro unificado de importación/exportación, Google Sheets/Docs por API y importador local de documentos.
- **API pública endurecida**: whitelist IP respetando `TRUST_PROXY`, headers `Retry-After`/rate-limit en 429, rate-limits en portal público y webhook Meta, eventos nuevos y guía para integradores.
- **Buscador global**: endpoint único `GET /api/buscar` con ACL por entidad consumido por la paleta Ctrl+K, y conciliación bancaria sobre el extracto existente.
- **Kit visual y rendimiento**: modo oscuro completo con tokens semánticos y auditores `ui:audit`/`ui:screens`, cockpit del POS rediseñado, valuación por lote o promedio ponderado, trazabilidad de lotes, costos consolidados por canal con umbrales de margen, exportaciones en segundo plano y caché de catálogos en el cliente API.

## v0.6.0 — 2026-12-17

- **Licencias**: el alta nace siempre «Pendiente»; días y fechas quedan sincronizados (corridos por defecto o según el convenio CCT, `modo_dias_licencia`).

## v0.5.0 — 2026-12-17

- **Usuarios y empleados**: contacto-persona automático por email/CUIT, habilitar/deshabilitar con cierre de sesiones y generar contraseña segura desde la ficha.
- **RRHH**: alta de empleado como pantalla detalle con precarga y licencias LCT; menú de usuario con acceso a Mi portal.
- **Validaciones argentinas**: CUIT/CUIL con dígito verificador AFIP en servidor y montos en formato argentino al cargar e importar.
- **Seguridad**: pantallas separadas de usuarios y grupos en el menú de usuario, con el detalle de permisos por acción ya sembrado en el roadmap de la tanda.

## v0.4.0 — 2026-12-17

- **Secuencias y numeración** (el bloque más grande): resolución canónica de secuencias internas, avance atómico contra el máximo real, consolidación de series por punto de venta, retiro de fallbacks con auditoría permanente de desvíos, pantallas con número sugerido en vivo y punto de venta solo donde manda AFIP.
- **Portal de terceros**: enlaces públicos por token para clientes y proveedores, portal autenticado por contacto con permiso fino propio, auto-vinculación, tareas y archivos gestionables, y pedidos desde Mi portal en estado «Solicitado».
- **Tesorería operativa**: cheque usable en cobro/pago con contraparte visible, cierre del bloque de tesorería (otros ingresos discriminados, mayor por cuenta, chequeras propias, cierre MP) y tipos de cuenta canónicos sin códigos sueltos.
- **CCT y archivos**: retiro del texto libre (convenios y categorías solo por claves foráneas versionadas en PDF homologado) y modos Lista/Mosaico/Detalle reutilizables en las fichas.
- **Inventario y producción**: números de serie por unidad con captura obligatoria y trazabilidad en ventas, paquetes por proveedor con normalización silenciosa y snapshot en líneas, portal externo de taller con aviso de terminación, capacidad prorrateada por centro de trabajo y rendimiento por etapa.
- **Vistas declarativas**: carcasa cerrada por metadata en todas las pantallas (piloto y catálogo comercial completos), estado de vista en la URL y **grillas de líneas sin botón Agregar** como norma auditada; ajuste de stock simple y por conteo con columnas de diferencia.
- **Correo propio**: pantalla completa de composición con borradores sobre el dominio `base-correo`.
- **Impuestos**: cuenta propia en IVA con subcuenta automática, incluido en el precio y tributo por impuesto verificado contra parámetros WSFE de AFIP.
- **Canales**: factura fiscal en la orden de Mercado Libre con documento del comprador, cuenta MP agregable desde Configuración, retiro de columnas escalares con el paso 3 del mapeo producto↔tienda y mapeo por tienda.
- **Despliegue**: retiro del Dockerfile para volver a la autodetección Node de Railway y páginas de error HTML reales para archivos estáticos.

## v0.3.0 — 2026-12-12

- **Multiempresa blindada**: `empresa_id` forzado en create/update y secuencias scopeadas, para que ningún servicio escriba en la empresa equivocada.
- **Marca Vagnora**: rebranding completo con OG y social preview nuevos.
- **Frontend por metadata**: vistas por entidad con modos conmutables (piloto en Contactos), navbar horizontal con selector de módulo alfabético y logo centrado, escaneo global dedicado y **Tareas unificadas** como pantalla única.
- **Canales en serio**: sincronización total Woo/MeLi/MP (metadatos y cobros sin duplicar), analítica segmentable con comparación contra el período anterior, mapeo producto↔tienda por vínculo y selector de cuenta en MeLi.
- **Facturación**: conversión de venta interna a fiscal con CAE, cuentas por defecto y jurisdicciones, factura mensual de Mercado Pago y control de Monotributo.
- **RBAC fino**: scopes por acción (anular, liquidar, ajustar stock, cerrar ejercicio), permisos en rutas que no tenían ACL y presets de grupos por rol.
- **Impresión y códigos**: códigos de barras (EAN-13 determinístico, Code128, QR real), PDFs directos y etiquetas con plantillas, ticket y reportes contables con percepciones incorporadas.
- **Tablas y listados**: paginación server-side en Ventas/Compras/Movimientos, exportación CSV completa, errores de carga visibles (sin confundirlos con lista vacía) y limpieza de KPIs redundantes.
- **Suite ordenada**: fusión de tests por dominio y helper único de base aislada que comparten todos los archivos.

## v0.2.0 — 2026-12-07

- **Modularización en cuatro fases**: `ModuleRegistry` con grafo de dependencias, ruptura de ciclos entre servicios, extracción de RRHH/Nómina y luego Contabilidad y AFIP como apps independientes, configurador de aplicaciones en Configuración y partir `models.js` en 15 modelos por módulo, activando las reglas de arquitectura 13–15.
- **Proyectos en diez fases**: núcleo de proyectos/hitos/tareas con subtareas, dependencias y partes de horas; calendario unificado; documentos tipo wiki con métricas; hojas de cálculo tipadas con motor de fórmulas seguro y CSV; tableros personalizados y productividad; firma electrónica con validez legal, vínculo usuario–contacto, portal público y QR en PDF; integración cross-app por bus de eventos (CRM→proyecto, facturación de horas, rentabilidad); expedientes, contratos y cláusulas; panel transversal de notas/adjuntos y tutoriales por módulo.
- **API REST v1 y webhooks**: booleanos nativos en `/api/v1`, paginación server-side, webhooks salientes con reintentos, matriz de comprobantes AFIP y editor de bloques enriquecido transversal.
- **PDF nativo**: creador PDF/AcroForm propio (dividir, fusionar, anotar, rellenar formularios) con visor de archivos del proyecto.
- **Venta fiscal estricta**: solo se confirma con CAE; ticket diferido con distintivo X cuando la emisión queda pendiente.
- **Sistema de diseño**: tokens semánticos con Inter autoalojada, densidad única compacta y colores migrados a variables primero (el modo oscuro completo llegó en v0.7.0).

## v0.1.0 — 2026-12-05

- **La base del ERP**: ventas/compras con líneas, inventario por movimientos con quants, producción con recetas, tesorería y contabilidad de partida doble, facturación ARCA/AFIP, POS e impresión térmica.
- **Multi-empresa y multimoneda** desde el primer día, con aislamiento por empresa dentro de cada base y bases separadas por sesión.
- **Integraciones semilla**: WooCommerce y Mercado Libre con mapeo producto↔publicación, Mercado Pago, y CRM con comisiones.
- **RRHH avanzado**: legajos, licencias y liquidación con convenios CCT versionados.
- **Seguridad y plataforma**: SMTP propio sobre sockets TLS, credenciales cifradas (AES-256-GCM), CSP estricta, re-autenticación para acciones sensibles, CI con auditorías y tests (`node --test`), y repositorio público GPL-3.0 con README bilingüe y `CITATION.cff`.
- **Motores internos**: vistas declarativas iniciales (tablas, planillas con fórmulas, grillas editables), separación de dominio de configuración y refactors de POO/SOLID sobre los servicios.
