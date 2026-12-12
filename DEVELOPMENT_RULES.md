# Reglas de Desarrollo — Vanguard Production

## 1. SSOT (Single Source of Truth)
- **Esquema de base de datos**: Todo modelo, columna, restricción, índice y vista se define exclusivamente en `src/db/models.js` (`MODELS` y `VIEWS`).
- `src/core/schemaBuilder.js` genera los `CREATE TABLE`, `ALTER TABLE` y validaciones a partir de `MODELS`. Prohibido duplicar DDL manualmente en servicios.
- **Reglas fiscales y constantes compartidas (Backend + Frontend)**:
  - Reglas fiscales y catálogos regionales en `src/services/afip/fiscalRules.js`, `public/lib/comprobantesAr.js` y `public/lib/jurisdicciones.js`.
  - **Diccionarios SSOT puros (`public/lib/ssotConstants.js`)**: todos los estados (`ESTADOS_*`), clases de documento (`CLASES_DOCUMENTO`), dominios (`DOMINIOS_COMERCIALES`), tipos de operación/movimiento/referencia (`TIPOS_OPERACION_STOCK`, `TIPOS_MOVIMIENTO_STOCK`, `REFERENCIAS_TIPO`), tipos contables/tesorería/impuestos/RRHH/impresión (`TIPOS_PLAN_CUENTA`, `NATURALEZAS_CUENTA`, `TIPOS_CUENTA_TESORERIA`, `TIPOS_COMPROBANTE_TESORERIA`, `TIPOS_FLUJO_CAJA`, `ORIGENES_FLUJO_CAJA`, `FRECUENCIAS_FLUJO`, `TIPOS_IMPUESTO`, `CARACTERES_DOCUMENTO`, `ORIGENES_CHEQUE`, `MODALIDADES_CHEQUE`, `TIPOS_PRODUCTO`, `TIPOS_CONTACTO`, `CONDICIONES_IVA`, `TIPOS_DOCUMENTO_IDENTIDAD`, `ENTORNOS_AFIP`, `TIPOS_AUSENCIA`, `TIPOS_CONCEPTO_NOMINA`, `LENGUAJES_IMPRESION`, `DRIVERS_IMPRESORA`, `ROLES_IMPRESORA`) viven en `public/lib/ssotConstants.js` (cero dependencias Node) y se re-exportan desde `src/core/stateMachine.js` (backend) y `public/lib/stateMachine.js` (frontend).
  - **Prohibido el manejo por strings sueltos** tanto en `src/services/**` como en `public/views/**` (validado automáticamente por **Reglas 7, 7b y 7c** en `scripts/auditRules.mjs`).
- **Stock Disponible vs Stock Futuro (`v_productos`)**: `stock_disponible` (`cantidad - cantidad_reservada`) es la única fuente de verdad para entregas físicas, bloqueo de stock negativo y sincronización con canales externos; `stock_futuro` (`stock_fisico + stock_entrante - stock_saliente`) es exclusivamente de visualización/planificación.
- **Ruteo de Abastecimiento (`se_fabrica` vs `se_compra`)**: ante faltantes en ventas confirmadas, los productos fabricables (`se_fabrica = 1`) deben emitir alerta/evento de producción (`venta.abastecimiento_produccion`) sin disparar órdenes de compra.

## 2. ORM Obligatorio (`BaseRepository` y `QueryBuilder`)
- **Prohibido `db.prepare(...)` fuera de `src/core/` (`BaseRepository.js`, `QueryBuilder.js`, `schemaBuilder.js`) y `src/db/schema.js`**.
- Todo acceso a datos en `src/services/**` debe hacerse a través de:
  - `new BaseRepository({ model: MODELS.<tabla> })`:
    - Lectura: `find(id)` / `findById(id)`, `findOrFail(id, msg?)` (HTTP 404), `findBy(whereObj)`, `first(whereObj?)`, `findWhere(filters)`, `findAll()`, `pluck(col, whereObj?)`, `count(whereObj?)`, `exists(whereObj?)`.
    - Encadenamiento fluido: `repo.where(col, opOrVal, val?)`, `repo.whereIn(col, values)`, `repo.whereNull(col)`, `repo.whereNotNull(col)` retornan `QueryBuilder`.
    - Escritura y atomicidad: `validate(data, { partial })`, `create(data, actor)`, `update(id, data, actor)`, `delete(id)`, `findOrCreate(uniqueWhere, defaults, actor)`, `upsert(uniqueWhere, data, actor)`, `transaction(fn)` (con soporte automático de `SAVEPOINT`s anidados).
  - `repo.query('alias')` (`QueryBuilder`):
    - Joins y selección: `select(...)`, `leftJoin(...)`, `innerJoin(...)`, `groupBy(...)`, `orderBy(col, dir)`, `limit(n)`.
    - Filtros seguros (operadores whitelisteados `=`, `!=`, `<>`, `<`, `<=`, `>`, `>=`, `LIKE`, `NOT LIKE`, `IS`, `IS NOT`): `where(...)`, `orWhere(...)`, `whereIn(...)`, `whereNotIn(...)`, `whereNull(...)`, `whereNotNull(...)`, `whereBetween(col, [min, max])`.
    - Terminadores: `all()`, `get()` / `first()` (`LIMIT 1`, retorna objeto o `null`), `count(col?)`, `sum(col)`, `pluck(col)`, `exists()`, `insert(data)`, `update(data)`, `delete()`.
- **Uso de `QueryBuilder.insert/update/delete`**: en servicios de dominio, preferir siempre `BaseRepository.create/update/delete` para garantizar `validate()` contra `MODELS` y campos de auditoría (`actor`, `updated_at`); reservar `QueryBuilder.insert/update/delete` para operaciones internas de `BaseRepository` o bajas en lote controladas.
- Si un query necesita un operador o cláusula que `QueryBuilder` no soporta, extender `QueryBuilder.js` (con validación de identificadores) antes que escribir SQL crudo en un servicio.
- **Propiedades ACID obligatorias en Base de Datos (`node:sqlite`)**:
  - **Atomicidad:** Toda operación compuesta (documento + líneas + stock + asiento contable + `domainBus`) debe ejecutarse dentro de un único `repo.transaction(...)` (con `SAVEPOINT`s re-entrantes); si falla cualquier paso, se revierte todo.
  - **Consistencia:** Validar siempre con `BaseRepository.validate()` contra `MODELS`, partida doble estricta (`Debe === Haber`), reglas de `stateMachine.js`, claves foráneas activas (`PRAGMA foreign_keys = ON`) e invariantes de stock/saldos antes de commitear.
  - **Aislamiento:** Toda escritura transaccional corre bajo `BEGIN IMMEDIATE` en `BaseRepository.transaction()` para serializar escrituras concurrentes en SQLite y evitar condiciones de carrera entre lectura y escritura.
  - **Durabilidad:** Persistir siempre en SQLite (`WAL`) antes de dar por confirmada la operación y nunca acoplar rollbacks locales a fallos post-commit de integraciones externas (ej. sync saliente a WooCommerce); las migraciones/seeds deben ser idempotentes y atómicas.

## 3. SOLID y DRY
- **SRP (Single Responsibility)**:
  - `src/routes/*.js`: solo parseo HTTP, autorización y respuesta JSON/PDF; sin lógica de negocio ni queries.
  - `src/services/<dominio>/*Service.js`: reglas de negocio puras del dominio.
  - `src/services/print/*.js`: únicamente maquetación PDF nativa sobre `BasePrintDocument` (`basePrintDocument.js`), `PdfTheme` (`pdfTheme.js`) y `PdfDocument` (`pdfBuilder.js`), sin acceso a `BaseRepository` ni `MODELS`.
- **OCP / LSP / DIP y Patrón POO de Servicios**:
  - Todo servicio de dominio principal (`*Service.js`) debe implementarse como `export class <Nombre>Service` recibiendo repositorios, `domainBus`, `registerSubscribers` y sub-servicios inyectables en su `constructor(deps = {})` con defaults de producción (como `ContactoService`, `AsientoService`, `InventarioBaseService`, `VentaService`, `CompraService`, `OrdenCompraService`).
  - Exportar una instancia singleton (`export const default<Nombre>Service = new <Nombre>Service()`) y wrappers de funciones compatibles hacia atrás para no acoplar rutas ni romper consumidores existentes.
  - **Servicios 100% *stateless***: las clases `*Service` solo almacenan dependencias inyectadas en `this.*` durante el `constructor`; **prohibido** guardar estado mutable por request (`this.currentUser`, `this.tx`, cachés temporales) en propiedades de la instancia singleton.
  - **Resolución lazy ante ciclos ESM**: si un servicio inyecta otro servicio hermano con posible importación circular (ej. `OrdenCompraService` → `CompraService`), usar default `null` en el `constructor` y resolver `this.<servicio> || default<Servicio>` en tiempo de ejecución, nunca al evaluar el módulo.
  - **Tipado estático incremental (`checkJs`)**: el proyecto mantiene `tsconfig.json` (`allowJs: true`, `checkJs: true`, `noEmit: true`) sobre `src/**/*.js` sin agregar dependencias de producción; documentar constructores y contratos con JSDoc.
- **Patrón Facade + Helpers Especializados**:
  - Los servicios principales (`*Service.js` como `tesoreriaService.js`, `ventaService.js`, `compraService.js`, `produccionService.js`, `inventarioService.js`) actúan como **fachada pública (Facade / Barrel)** re-exportando su API hacia rutas y tests, y delegando responsabilidades internas cohesivas en `*Helper.js` o sub-servicios (`cuentasService.js`, `pagosService.js`, `cobrosService.js`, `ventaEfectosHelper.js`, `compraEfectosHelper.js`, `produccionStockHelper.js`, `produccionCierreHelper.js`, `stockQuantHelper.js`, `stockProyeccionHelper.js`) para evitar archivos monolíticos y preservar SSOT.
- **Integridad Transaccional / Documental**:
  - **Prohibido el borrado físico (`DELETE`)** de cualquier documento confirmado o anulado con impacto contable o de inventario (Ventas, Compras, Pagos, Cobros, Operaciones de Stock, Órdenes con movimientos/compras confirmadas). Toda reversión debe ejecutarse mediante anulación con contra-asiento y contra-movimiento.
  - **Transiciones declarativas (`stateMachine.js`)**: las transiciones válidas de estado deben declararse mediante `createStateMachine(...)` en `src/core/stateMachine.js`, bloqueando saltos inválidos (ej. `Anulada → Confirmado` o anular borradores) con errores 400 claros.
  - **Eventos de dominio síncronos (`eventBus.js` + `domainEvents.js`)**: los efectos secundarios cross-domain (ej. Ventas/Compras disparando Operaciones de Stock y Asientos) se desacoplan mediante `domainBus.emit(...)` dentro de `repo.transaction(...)`, ejecutándose de forma estrictamente síncrona y fail-fast dentro del mismo `SAVEPOINT`.
  - **Atomicidad obligatoria**: toda operación compuesta (creación, confirmación o anulación que impacte estado + líneas + stock + asiento contable) debe envolverse en un único bloque `repo.transaction(...)` (aprovechando los `SAVEPOINT`s re-entrantes de `BaseRepository`), propagando la transacción entre helpers y listeners para garantizar ejecución atómica (todo o nada).
- **DRY**:
  - Reutilizar helpers compartidos (`documentoComercialHelper.js`, `public/lib/format.js`, `public/lib/autocomplete.js`, `public/lib/remitoPrint.js`).

## 4. Modularización
- **Backend**:
  - `src/core/`: ORM, logger, schemaBuilder.
  - `src/db/`: conexión, `models.js` (SSOT), `schema.js` (migraciones), `seed.js`.
  - `src/services/{afip,auth,comercial,config,finanzas,inventario,print,produccion,rrhh,tareas}/`: servicios Facade + sub-servicios y `*Helper.js` especializados por dominio.
  - `src/routes/`: enrutadores por módulo.
- **Frontend (`public/`)**:
  - `public/lib/engine/`: motores reutilizables (`pageEngine.js`, `detailEngine.js`, `tableEngine.js`, `formEngine.js`, `modalEngine.js`, `ganttEngine.js`, `sheetEngine.js`, `layoutEngine.js`, `matrixEngine.js`, `chartEngine.js`, `viewsEngine.js`). **Prohibido** crear modales ad-hoc o `alert`/`confirm` nativos fuera de `modalEngine.js`.
  - `public/lib/`: utilidades compartidas (`api.js`, `format.js`, `autocomplete.js`, `comprobanteFormHelper.js`, `remitoPrint.js`, `metaPanel.js`, `comprobantesAr.js`).
  - `public/styles/`: CSS modular particionado por responsabilidad (`tokens.css`, `layout.css`, `components.css`, `engines.css`, `views.css`, `utilities.css`, `responsive.css`), orquestado desde el manifiesto `public/styles.css` (sin superar 950 líneas por archivo ni duplicar reglas entre módulos).
  - `public/views/<modulo>/`: vistas modulares por dominio.

## 5. Seed e Inicialización Productiva (`src/db/seed.js`)
- **Idempotencia estricta y no-sobrescritura**: `seedBase(db)` inserta registros faltantes por clave natural (`codigo`, `nombre`) mediante `BaseRepository.validate()` + `BaseRepository.create()`, **sin sobrescribir** nombres, alícuotas ni configuraciones editadas por el usuario.
- **Separación Base vs. Demo**: `runSeeds(db)` ejecuta por defecto solo `seedBase(db)` (datos obligatorios de sistema). Los datos de ejemplo (`seedDemo(db)`) nunca se cargan automáticamente en bases productivas; requieren `{ includeDemo: true }`.
- **SSOT y cero saldos/stock directos**: `seed.js` consume `JURISDICCIONES_AR`, `PLAN_CUENTAS_TEMPLATES` y `MODELS` sin duplicar catálogos maestros ni escribir stock o saldos iniciales distintos de cero.
- **Orden topológico y atomicidad**: toda la inicialización corre dentro de una única transacción (`repo.transaction(...)`), cargando tablas independientes antes que las tablas con claves foráneas.

## 6. Verificación Obligatoria
- Ejecutar `node --check <archivo>` sobre todo JS modificado.
- Todo servicio migrado a clase POO debe sumar su test unitario sin SQLite (inyectando repositorios/servicios mockeados) en `tests/solid.test.js` validando reglas de negocio o contratos reales (no passthroughs triviales).
- **Tests sin SQL crudo ni flakiness**: Prohibido usar `db.prepare(...)` o `db.exec(...)` en `tests/*.test.js` para consultas o escrituras de negocio (usar `BaseRepository` y `QueryBuilder`); solo se admite SQL directo para verificar cifrado crudo en BD, `PRAGMA table_info` o tests en memoria del propio `QueryBuilder`. Reutilizar `assertValidPdf` (`tests/helpers/assertPdf.js`) para PDFs y evitar `setTimeout` fijos o fechas UTC sin `t.mock.timers`.
- Ejecutar `node --test` y verificar que toda la suite pase sin errores antes de cerrar una tarea.
- *(Opcional si TypeScript está disponible en el entorno)*: ejecutar `tsc --noEmit` contra `tsconfig.json` para validar contratos JSDoc (`checkJs`).

## 7. Vistas de Detalle (`mountDetailView`) y Documentos Comerciales
- **Cabecera siempre visible en `.ve-doc-sheet` (nunca en tab separado):** En todas las pantallas de detalle que usen `mountDetailView`, la cabecera / datos generales del documento debe renderizarse en `mainHtml` (en formato ficha 2 columnas `.ve-doc-sheet`), nunca dentro de una pestaña (`tab`) separada llamada `Cabecera`. Si el documento tiene una sola sección principal, usar `tabs: []` sin pestaña única redundante.
- **Sin KPIs en pantallas de detalle:** Las tarjetas KPI (`kpis`) se reservan para listados y dashboards; las fichas de detalle de documentos usan `kpis: []` y muestran el estado mediante `.ve-detail-statusbar` (acciones a la izquierda y stepper de máquina de estados `steps` / `currentStep` a la derecha).
- **Impuestos reales, Descuentos y Totales en Documentos con Líneas:** Todo documento comercial con ítems (Órdenes de Compra, Compras, Ventas, Presupuestos) debe incluir columna de `Impuestos` (`chips` desde `impuestos_config`), columna `Dto. %` (`descuento_pct`) y bloque único de totales a la derecha (`renderDocTotalsBlock` con `Subtotal Neto`, desglose por impuesto y `Total`, más `Margen` en Ventas).
- **Panel Meta / Auditoría (`renderMetaPanel`):** Toda entidad que monte `renderMetaPanel` debe estar registrada en `VALID_ENTIDADES` dentro de `src/services/auth/metaService.js` y pasar `record` para evitar `404 Endpoint no encontrado`.

## 8. Frontend (`public/`) — SSOT, Seguridad y Ciclo de Vida
- **SSOT de HTTP (`api.js`)**: Todo llamado al backend desde `public/views/**` y `public/lib/engine/**` debe pasar por `public/lib/api.js` (`api()`, `toast()`). **Prohibido** usar `fetch()` nativo directamente en vistas o motores.
- **Prevención de XSS en templates**: Todo dato dinámico proveniente de la API o de inputs debe sanitizarse con `esc()` (o `sanitizeRichHtml()` para HTML enriquecido) de `public/lib/format.js` antes de interpolarse en `innerHTML` / `insertAdjacentHTML`, o bien asignarse vía `textContent`.
- **Ciclo de vida y limpieza de listeners**: Toda vista o motor que registre listeners globales (`window.addEventListener`, `document.addEventListener`, `setInterval`) debe limpiarlos al desmontarse (vía `unmount()`/`destroy()` o `AbortController`) para evitar memory leaks en la SPA.
- **SSOT de formatos y estados (`format.js`)**: Todo formateo de moneda (`fmtMoney`), fechas (`fmtDateAr`), documentos (`formatDocumento`) y badges de estado (`badgeForEstado`, `badgeForTipo`, `renderDocEstadoBadges`) debe consumirse desde `public/lib/format.js` (sin `toLocaleString` ni mapeos de color ad-hoc por vista).
- **Motores agnósticos al dominio (`public/lib/engine/`)**: `viewEngine`, `tableEngine`, `formEngine`, `detailEngine`, `modalEngine` y `layoutEngine` deben ser 100% independientes del dominio (sin `if (modulo === ...)`). La lógica específica de negocio se inyecta desde `public/views/<modulo>/` mediante callbacks o configuración declarativa. Las nuevas vistas declarativas de detalle/listado deben usar `mountViewSchema` (`viewEngine.js`) como estándar (vistas migradas: `plantillaFormView`, `contactosView`, `ventasView`, `comprasView`, `operacionesStockView`, `recetaDetalleView`, `ordenDetalleView`, `pedidoDetalleView`, `empleadoDetalleView`, `liquidacionDetalleView`).
- **Estándar de inputs subrayados y grilla responsive en `.ve-doc-sheet`**: Todo `<input>`, `<select>`, `.combo-input` y `.ve-ms-control` dentro de `.ve-doc-sheet` y `.form-grid` debe mantener el estilo subrayado limpio (`height: var(--control-height)`, sin caja gris), y las celdas de `sheetEngine.js` en edición no deben renderizar bordes internos. Las grillas de 2 columnas deben usar `minmax(0, 1fr)` + `min-width: 0` en sus hijos y colapsar a 1 columna bajo `1100px`.
- **Auditoría integrada en pestaña (`meta`)**: Cuando una vista de detalle tenga pestañas (`tabs`), **prohibido** renderizar bloques sueltos de `renderMetaPanel` debajo del notebook (`sidebarPosition: 'bottom'`). Debe usarse la opción `meta` de `mountDetailView` / `mountViewSchema` para inyectar automáticamente la pestaña final **"Auditoría y Notas"**.
- **Reutilización estricta de motores y CSS modular**: **Prohibido** escribir etiquetas `<table>` manuales o inputs de búsqueda/filtro artesanales en `public/views/**` (usar `renderDataTable`, `renderSpreadsheetTable` y `renderFilterBar`/`mountPageView`). **Prohibido** usar `style="..."` inline en template literals o colores hardcodeados fuera de `public/styles/tokens.css`; usar clases utilitarias de `public/styles/utilities.css` y tokens `var(--...)`.
- **UX defensiva (doble envío y errores)**: Todo botón de acción transaccional debe deshabilitarse (`disabled` + estado de carga) mientras espera respuesta de `api.js` (p. ej. vía `withButtonLock` en `comprobanteFormHelper.js`), y todo fallo HTTP debe mostrarse al usuario vía `toast()` o `modalEngine.js`, nunca silenciarse en consola.
- **Atajos de teclado y `Enter` en formularios (`public/app.js` + `public/lib/shortcuts.js`)**:
  - Todo atajo de teclado en vistas debe registrarse mediante `registerViewShortcuts()` (`public/lib/shortcuts.js`) o atributos `data-shortcut="..."` para que `router.js` limpie los bindings al cambiar de ruta y se pausen automáticamente sobre modales/paleta (`Ctrl+K`).
  - El bloqueo de `Enter` en formularios complejos evita envíos accidentales en carga multi-línea o lecturas de escáner HID; los formularios simples de autenticación, registro, recuperación, clave maestra y modales cortos deben permitir envío con `Enter` (`ALLOW_ENTER_SUBMIT_FORMS` o `data-allow-enter="true"`).

### Estándar de Vistas ABM (Catálogos y Maestros)
1. **ABM Simple / Catálogo Plano** (`categorias`, `unidades`, `variantes`, `etapas`, `impuestos`, `terminos_pago`, `metodos_pago`, `ubicaciones`): debe implementarse exclusivamente con `renderSpreadsheetTable` (`sheetEngine.js`) usando `defaultNewRow` + `onCreateRow` (fila vacía al pie, edición inline en celda y acción de desactivar/eliminar en la fila). **Prohibido** agregar `<form>` superior, botón `+ Agregar` externo o modales de alta/edición.
2. **ABM Maestro / Entidad Compleja** (`productos`, `contactos`, `recetas`, `activos_fijos`, `empleados`): debe usar listado con `mountPageView` + `renderDataTable` (`tableEngine.js`) y ficha con `mountDetailView` (`detailEngine.js`) o `showFormModal` (`modalEngine.js`). **Prohibido** armar formularios CRUD artesanales fuera de los motores.
3. **Baja lógica (`activo = 0`)**: los registros maestros o de catálogo referenciados por movimientos/documentos no se borran físicamente; se desactivan (`activo = 0`) y se filtran mediante `renderFilterBar`.

### Higiene de Pantallas, Vistas y Botones
- **Cero botones redundantes**: **Prohibido** agregar botones `+ Nuevo` / `+ Agregar` externos cuando la grilla usa `renderSpreadsheetTable` con `defaultNewRow`. **Prohibido** duplicar botones de exportar CSV o limpiar filtros que ya proveen `tableEngine` y `renderFilterBar`.
- **Jerarquía de acciones**: máximo **una** acción principal (`.btn-primary`) por cabecera de página.
- **Vistas especializadas con criterio real**: usar `renderGanttChart`, `renderKanbanBoard` o `renderGroupedList` únicamente cuando el modelo de datos tenga fechas reales de inicio/fin o estados de flujo reales.

### Estándar de Grillas (`tableEngine.js`)
- **Filtros unificados**: todo filtrado en listados debe canalizarse vía `renderFilterBar` (con debounce y botón `Limpiar`).
- **Selector de columnas**: toda grilla `renderDataTable` soporta selector de columnas visibles persistido en `localStorage`, respetando columnas clave bloqueadas (`lock: true`).
- **Redimensionamiento de columnas (`resizable`)**: soporte nativo de ajuste manual de ancho por columna persistido en `localStorage`, con botón **"Restaurar columnas y anchos"** en el menú del selector para restablecer los valores por defecto.

## 9. Motores de Importación y Exchange (`importService.js` / `jsonExchangeService.js`)
- **Atomicidad y Simulación (`dryRun`)**: Toda importación masiva debe ejecutarse dentro de un único `repo.transaction(...)` (todo o nada) y soportar un modo `dryRun: true` que ejecute parseo, resolución de FKs y `BaseRepository.validate()` sin commitear, devolviendo errores detallados por fila y columna.
- **Motores XLSX sin dependencias**: la lectura/escritura XLSX vive en `src/core/xlsxEngine.js` (ZIP almacenado con CRC32 + XML, celdas inlineStr/numéricas) y la reutilizan la importación masiva (CSV o XLSX en base64 convergen a las mismas filas), el intercambio JSON (respaldo y importación de entidades planas) y el detalle de transacciones de Mercado Pago (`mpXlsxReader.js` es un re-export).
- **Resolución por Clave Natural sin N+1**: El intercambio entre bases debe resolver referencias exclusivamente por clave natural (`sku`, `codigo`, `cuit`, `nombre` normalizado) precargando mapas en memoria (`Map`) al inicio de la transacción, prohibiendo queries `SELECT` dentro del bucle de filas.
- **Orden Topológico e Idempotencia Protegida**: Procesar entidades compuestas en orden topológico (catálogos base → entidades raíz → líneas/etapas). En modo `upsert`/`update`, proteger campos estructurales inmutables (ej. `tipo` de producto con movimientos o `naturaleza` de cuenta con asientos).
- **Cero Stock o Saldos Directos**: Prohibido escribir directamente en `stock_quants`, `productos.stock` o `cuentas.saldo` durante una importación. Todo stock inicial debe canalizarse mediante `operaciones_stock` (`tipo: 'ajuste'`) y todo saldo inicial mediante asientos balanceados (`Debe === Haber`).
- **Seguridad y Normalización Regional (AR)**:
  - Proteger contra **CSV Formula Injection** (sanitizar o rechazar celdas de texto que inicien con `=`, `+`, `-`, `@`), límites de tamaño/filas y filtrado de llaves peligrosas (`__proto__`, `constructor`, `prototype`) al parsear JSON.
  - Limpiar BOM (`\uFEFF`), autodetectar delimitador (`,` vs `;`), normalizar números argentinos (`1.250,50` → `1250.50`), validar CUIT/CUIL y cruzar jurisdicciones contra `JURISDICCIONES_AR`.
- **Batching de Eventos (`domainBus`)**: Prohibido disparar eventos individuales hacia workers externos (WooCommerce / Mercado Libre) por cada fila importada; emitir un único evento agregado por lote tras el commit o marcar sincronización diferida.

## 10. Integraciones Externas (`wooService.js` / `meliService.js`)
- **Desacoplamiento unidireccional y cero bypass al dominio core**:
  - Los servicios/vistas nativos (`productoService.js`, `contactoService.js`, `ventaService.js`, `plantillaFormView.js`) **nunca** deben importar módulos de integraciones (`wooService.js`, `meliService.js`); como máximo pueden consultar endpoints de canal de forma opcional en runtime.
  - Ninguna integración externa puede llamar directo a `contactoRepo.create/update`, `plantillaRepo.create` o `ventaRepo.create`; debe delegar en `createContacto()`, `updateContacto()`, `createPlantilla()` y `createVenta()` para heredar normalización, validaciones y eventos.
- **Workers salientes post-commit con debounce (fuera de transacción)**: Toda sincronización saliente ante eventos de dominio debe ejecutarse de forma asíncrona tras el commit (`setImmediate` + `runWithDatabase(dbId, ...)`), **nunca** dentro de `repo.transaction(...)` ni de un `SAVEPOINT`, agrupando ráfagas mediante debounce por DB/entidad para no saturar APIs externas.
- **Pulling incremental con reintento de errores**: Todo ciclo de polling con cursor temporal (`ultimo_sync_*`) debe incluir reproceso automático de registros en `sync_estado = 'error'` para evitar que queden perdidos al avanzar el cursor.
- **Corte histórico y Modo Mock ACID**: Toda integración de pedidos debe soportar `fecha_corte_historico` (`es_historico = 1`) y modo de pruebas (`es_mock = 1` / `dryRun`), persistiendo espejos para analítica sin crear `ventas`, `cobros`, `asientos` ni reservas en `operaciones_stock`.
- **Higiene de entidades y máquina de estados externa**:
  - Usar máquina de estados propia en `src/core/stateMachine.js` (ej. `WOO_PEDIDO_SM` / `ESTADOS_WOO_PEDIDO`).
  - Excluir cuentas no compradoras (`is_paying_customer: false` sin datos de facturación/DNI) y omitir pedidos en estados terminales inválidos (`cancelled`, `failed`, `trash`, `auto-draft`) antes de crear contactos o ventas.
- **Criterio unificado de impuestos externos**: en ventas `interno` forzar `alicuota_iva: 0`; en ventas `fiscal`, respetar `total_tax`/`subtotal_tax` cuando exista impuesto discriminado, mantener `0` en líneas exentas cuando el pedido ya tenga impuestos, o desglosar neto cuando `prices_include_tax = true` y `total_tax = 0`, garantizando `neto + IVA === total_externo === cobro`.
- **Idempotencia por ID externo**: Toda importación de catálogo, cliente, pedido o pago debe resolver y deduplicar por su identificador externo (`woo_id` / `meli_id`) antes de crear registros locales.
- **Normalización territorial AR**: El mapeo de provincias recibidas desde plataformas externas debe resolverse contra `JURISDICCIONES_AR` (`public/lib/jurisdicciones.js` / `src/services/afip/fiscalRules.js`).
- **Enmascaramiento obligatorio de credenciales**: Todo endpoint `GET` de configuración de integraciones debe enmascarar secretos, tokens y claves privadas (`****` / últimos 4 caracteres), preservando el valor almacenado si el cliente reenvía el valor enmascarado en `PUT`/`POST`.
- **Mercado Pago (`mpService.js`)**: el módulo `mercadopago` espeja el extracto de cuenta (`settlement_report`) y los pagos (`/v1/payments/search`) sin crear ventas ni asientos propios; el cobro desde un pago aprobado delega en `createCobro()` de Tesorería (Regla 10), con percepciones como retenciones sufridas y comisiones/cuotas/envío a la transitoria `1.1.09 Comisiones MP a Rendir` (se cancela contra la factura mensual de MP cargada como compra); soporta multi-cuenta por empresa (`mp_config` con `es_default`, espejos y logs con `cuenta_id`; credenciales solo en DB enmascaradas, nunca en `.env`), deduplica por clave natural compuesta en movimientos `(cuenta_id, source_id, transaction_type, fecha, monto_neto)` y por `(cuenta_id, payment_id)` en pagos, clasifica rubros desde `RUBROS_MP` (SSOT en `ssotConstants.js`), respeta `fecha_corte_historico`/`dryRun` y desglosa los cargos de la API (`charges_details` actual; `fee_details` legacy como respaldo) en comisión, costo de cuotas, impuestos (retenciones `tax_withholding_*` SIRTAC/IIBB y servicios digitales) y costo de envío. El cliente HTTP y la espera de generación del extracto son dependencias inyectables (`fetchImpl`/`sleepImpl`) para tests sin red. El extracto mensual de cuenta (`YYYYMM.csv` de la web, prototipo en `utils/resumen-cuenta`) se importa a `extracto_movimientos` de la cuenta de tesorería vinculada vía `contabilidadAvanzadaService.importarExtractoMovimientos` (deduplicación por clave natural completa y validación de continuidad de saldos entre períodos), sin mezclar su grano neto/saldo con el detalle bruto de los espejos. La factura mensual de servicios (MP/MeLi/envíos/publicidad/software) se carga como Compra al proveedor del servicio y se cancela contra la transitoria 1.1.09 y la cuenta MP (sin duplicar el gasto ya reconocido en los cobros); el detalle `.xlsx` de transacciones se lee con el lector cero-dependencias `mpXlsxReader.js` y enriquece los espejos por `source_id`. Las liberaciones MP futuras (pagos aprobados sin cobro, por `fecha_liberacion`) alimentan `getFlujoProyectado` como eventos Comprometidos por el neto, reemplazando el evento genérico de la venta vinculada para no duplicar ingresos.

## 11. Motor de Impresión y Generadores PDF (`src/services/print/`)
- **SSOT de diseño y tema (`PdfTheme`)**: Toda paleta de colores, especificación de página (`getPageSpec`: `A4`, `A5`, `ticket80`, `ticket58`) y escala tipográfica (`getTypography`) reside exclusivamente en `src/services/print/pdfTheme.js` (`PdfTheme.resolve(emp)`). Prohibido duplicar bloques `<style>`, constantes de color o reglas tipográficas locales en generadores.
- **Patrón Template Method + 4 Familias (`BasePrintDocument`)**: Todo generador `*PdfService.js` debe implementarse como `export class <Nombre>PdfService` extendiendo `BasePrintDocument` (`src/services/print/basePrintDocument.js`) o una de sus 4 subclases especializadas:
  - `ComprobanteFiscalPdf` (facturas, NC, ND, presupuestos fiscales)
  - `DocumentoLogisticoPdf` (remitos, órdenes de producción, presupuestos, fichas técnicas/recetas)
  - `ReciboTesoreriaPdf` (recibos de cobro/pago, certificados de retención, extractos de cuenta corriente, listados de existencias)
  - `ReciboNominaPdf` (recibos de sueldo LCT, listados de liquidación de nómina)
- **DI, Singleton y Formateo Unificado**: Cada `*PdfService` debe recibir dependencias en `constructor(deps = {})`, exportar su instancia `default<Nombre>PdfService` y mantener wrappers funcionales retrocompatibles para rutas y tests. Todo formateo debe usar `this.fmtMoney()`, `this.fmtDate()` y `this.fmtNum()` (prohibido declarar `fmtMoney` locales).
- **Primitives compartidas y SRP**: Reutilizar `createPageContext()`, `createReportSession()` (`drawRows()`), `drawTopBand()`, `drawFiscalHeader()`, `drawTicketHeader()`, `drawEmpresa()`, `drawSignatureLine()` y `stampFooter()`. Prohibido importar `BaseRepository`, `MODELS` o ejecutar queries dentro de `src/services/print/` (validado por **Regla 12** en `scripts/auditRules.mjs`).

## 12. Multiempresa, Multi-tienda, POS, Etiquetas y Spool
- **Multiempresa verdadero (`empresaContext.js`)**:
  - Toda tabla transaccional, contable, de tesorería, producción, RRHH, POS, etiquetas, spool e integraciones (`woo_*`, `meli_*`) debe estar en `SCOPED_BY_EMPRESA_MODELS` (`src/db/models.js`) para aislamiento automático por `empresa_id` en `BaseRepository`.
  - El stock por empresa se consulta vía `v_producto_stock_empresa` (`productoService.js`), y todo worker post-commit (`domainEvents.js`) o polling (`wooService.js`, `meliService.js`) debe propagar `runWithEmpresa(empresaId, ...)`.
  - WooCommerce y Mercado Libre operan en modo **multi-tienda** por empresa (`nombre_tienda`, `es_default`, `tienda_id` en espejos y claves únicas compuestas `(empresa_id, tienda_id, ...)`).
- **Punto de Venta (`PosService` + `/pos`)**:
  - Las sesiones de caja (`caja_sesiones`) se rigen por `CAJA_SESION_SM` (`Abierta` → `Cerrada`) y registran ventas confirmadas/entregadas + cobros multipago + `caja_movimientos` dentro de una única transacción ACID (emitiendo CAE AFIP post-commit si aplica).
- **Motor de Etiquetas (`LabelService` + `labelExporters.js`) y Spool (`PrintSpoolService` + `printerAdapters.js`)**:
  - Separación estricta SRP: los exportadores puros (`ZplExporter`, `TsplExporter`, `LabelPdfExporter extends BasePrintDocument`) y adaptadores de transporte (`TcpRawAdapter`, `WindowsRawAdapter`, `BrowserPdfAdapter`) residen en `src/services/print/` sin acceso a DB/repositorios; la gestión de `etiqueta_plantillas`, `impresoras_config` y cola `print_jobs` (`PRINT_JOB_SM` + lock por `impresora_id`) reside en `src/services/config/`.

## 13. Arquitectura Modular y Propiedad de Dominios (`src/modules/`)
- **Regla 13 — Grafo Acíclico de Módulos (`ModuleRegistry`)**: Todo módulo/app en `src/modules/manifests.js` debe declarar su `requires` como DAG acíclico validado por `ModuleRegistry.validateGraph()`.
- **Regla 14 — Cero Ciclos Bidireccionales entre Módulos**: Prohibidas las dependencias circulares entre `src/modules/<mod>/services/` (`A ↔ B`); las integraciones cruzadas se resuelven mediante capas compartidas, providers en `defaultModuleRegistry` o eventos síncronos en `domainBus`.
- **Regla 15 — Propiedad de Modelos (`src/modules/<dominio>/models.js`)**: Las tablas SQLite se definen en el módulo dueño (`src/modules/<dominio>/models.js`); `src/db/models.js` actúa únicamente como agregador retrocompatible (`<= 120` líneas).
- **Regla 16 — Registro Único (`No Manual Central Wiring`)**: `src/routes/api.js` no debe importar `*Routes.js` ni `*PdfService.js` manualmente (despachar vía `routeRegistry.js`) y `public/app.js` no debe importar `*View.js` de dominio (registrar vía `public/modules/index.js`).

## 14. Optimización Declarativa, Documentación Viva y Tutoriales Continuos
- **Patrones declarativos y pipelines sobre `if/else` extensos**:
  - Preferir **tablas declarativas / mapas de políticas** (`ACL_RULES`, `StateMachine`, `viewEngine`, `routeRegistry`) y **pipelines de responsabilidad única** en lugar de cadenas largas de `if/else` o `switch` repetitivos.
  - Extraer componentes y helpers de dominio desde `public/lib/` o `public/lib/engine/` hacia su módulo dueño (`public/modules/<mod>/`), manteniendo en `public/lib/` únicamente infraestructura agnóstica y fuentes SSOT compartidas (`ssotConstants.js`, `jurisdicciones.js`, `comprobantesAr.js`).
- **Actualización constante de documentación**:
  - Todo cambio de arquitectura, flujo de negocio, regla fiscal/contable o variable de entorno (`.env.example`) debe actualizar en el mismo cambio `DEVELOPMENT_RULES.md` y la documentación/planes afectados (`docs/`, `utils/`).
- **Actualización permanente de tutoriales (`public/modules/<mod>/tour.js`)**:
  - Toda funcionalidad nueva, cambio de flujo operativo o modificación de pantalla relevante debe crear o actualizar el tutorial correspondiente dentro de su módulo, redactado para usuarios sin experiencia previa (*¿Para qué sirve?*, *Paso a paso* y *A tener en cuenta*), preservando las anclas estables `data-tour="..."`.
- **Léxico accesible en la interfaz (Cero jerga técnica)**:
  - Todo título, subtítulo, etiqueta de campo, botón y descripción visible debe usar español cotidiano de negocio (ej. *"Frecuencia de consulta en minutos"* en vez de *"Intervalo Polling (min)"*, *"Campo de DNI/CUIT en la tienda"* en vez de *"Meta Key DNI/CUIT"*, *"Modo de prueba"* en vez de *"Modo Mock / Testing"*). Evitar anglicismos técnicos (`polling`, `mock`, `payload`, `cero exposición`, `Go-Live ISO`) y aclaraciones innecesarias entre paréntesis en etiquetas.
  - Los grupos de casillas (`.checkbox-group`) dentro de `.form-grid` deben ocupar el ancho completo (`grid-column: 1 / -1`) con separación uniforme en grilla responsive.
