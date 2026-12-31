# Reglas de Desarrollo — Vagnora ERP


## Contenido

- [1. SSOT (Single Source of Truth)](#1-ssot-single-source-of-truth)
- [2. ORM Obligatorio (`BaseRepository` y `QueryBuilder`)](#2-orm-obligatorio-baserepository-y-querybuilder)
- [3. SOLID y DRY](#3-solid-y-dry)
- [4. Modularización](#4-modularizacion)
- [5. Seed e Inicialización Productiva (`src/db/seed.js`)](#5-seed-e-inicializacion-productiva-srcdbseedjs)
- [6. Verificación Obligatoria](#6-verificacion-obligatoria)
- [7. Vistas de Detalle (`mountDetailView`) y Documentos Comerciales](#7-vistas-de-detalle-mountdetailview-y-documentos-comerciales)
- [8. Frontend (`public/`) — SSOT, Seguridad y Ciclo de Vida](#8-frontend-public-ssot-seguridad-y-ciclo-de-vida)
- [9. Motores de Importación y Exchange (`importService.js` / `jsonExchangeService.js`)](#9-motores-de-importacion-y-exchange-importservicejs-jsonexchangeservicejs)
- [10. Integraciones Externas (`wooService.js` / `meliService.js`)](#10-integraciones-externas-wooservicejs-meliservicejs)
- [11. Motor de Impresión y Generadores PDF (`src/core/print/` + `src/modules/*/print/`)](#11-motor-de-impresion-y-generadores-pdf-srccoreprint-srcmodulesprint)
- [12. Multiempresa, Multi-tienda, POS, Etiquetas y Spool](#12-multiempresa-multi-tienda-pos-etiquetas-y-spool)
- [13. Arquitectura Modular y Propiedad de Dominios (`src/modules/`)](#13-arquitectura-modular-y-propiedad-de-dominios-srcmodules)
- [14. Optimización Declarativa, Documentación Viva y Tutoriales Continuos](#14-optimizacion-declarativa-documentacion-viva-y-tutoriales-continuos)
- [15. Migraciones de datos y backfills (`src/db/migrations.js`)](#15-migraciones-de-datos-y-backfills-srcdbmigrationsjs)
- [16. Vistas declarativas por metadata en el frontend (`mountEntityView`) — estándar único](#16-vistas-declarativas-por-metadata-en-el-frontend-mountentityview-estandar-unico)
- [17. Flujo de trabajo con git: rama `dev`, commits por tema e integración a `main`](#17-flujo-de-trabajo-con-git-rama-dev-commits-por-tema-e-integracion-a-main)
- [18. Impresión PDF: constructor declarativo, rutas `/pdf` y snapshots](#18-impresion-pdf-constructor-declarativo-rutas-pdf-y-snapshots)
- [19. Estándares y Criterios UI/UX Mobile (`public/styles/responsive.css`)](#19-estandares-y-criterios-uiux-mobile-publicstylesresponsivecss)
- [20. Criterios de evolución: plataforma, calidad y escala (orden por valor/esfuerzo)](#20-criterios-de-evolucion-plataforma-calidad-y-escala-orden-por-valoresfuerzo)

## 1. SSOT (Single Source of Truth)
- **Esquema de base de datos**: Todo modelo, columna, restricción, índice y vista se define en el `models.js`
  del módulo dueño (`src/modules/<dominio>/models.js`, ver Regla 15); `src/db/models.js` es solo el agregador
  (`MODELS`/`VIEWS`) que además marca `scopedByEmpresa`/`sharedByEmpresa` por tabla.
- `src/core/schemaBuilder.js` genera los `CREATE TABLE`, `ALTER TABLE` y validaciones a partir de `MODELS`.
  Prohibido duplicar DDL manualmente en servicios (las únicas excepciones son los índices/migraciones guardadas
  de `src/db/migrations.js`).
- **Reglas fiscales y constantes compartidas (Backend + Frontend)**:
  - Reglas fiscales y catálogos regionales en `src/modules/afip/services/fiscalRules.js`,
    `public/lib/comprobantesAr.js` y `public/lib/jurisdicciones.js`.
  - **Diccionarios SSOT puros (`public/lib/ssotConstants.js`)**: todos los estados (`ESTADOS_*`), clases de
    documento (`CLASES_DOCUMENTO`), dominios (`DOMINIOS_COMERCIALES`), tipos de operación/movimiento/referencia
    (`TIPOS_OPERACION_STOCK`, `TIPOS_MOVIMIENTO_STOCK`, `REFERENCIAS_TIPO`), tipos
    contables/tesorería/impuestos/RRHH/impresión (`TIPOS_PLAN_CUENTA`, `NATURALEZAS_CUENTA`,
    `TIPOS_CUENTA_TESORERIA`, `TIPOS_COMPROBANTE_TESORERIA`, `TIPOS_FLUJO_CAJA`, `ORIGENES_FLUJO_CAJA`,
    `FRECUENCIAS_FLUJO`, `TIPOS_IMPUESTO`, `CARACTERES_DOCUMENTO`, `ORIGENES_CHEQUE`, `MODALIDADES_CHEQUE`,
    `TIPOS_PRODUCTO`, `TIPOS_CONTACTO`, `CONDICIONES_IVA`, `TIPOS_DOCUMENTO_IDENTIDAD`, `ENTORNOS_AFIP`,
    `TIPOS_AUSENCIA`, `TIPOS_CONCEPTO_NOMINA`, `LENGUAJES_IMPRESION`, `DRIVERS_IMPRESORA`, `ROLES_IMPRESORA`)
    viven en `public/lib/ssotConstants.js` (cero dependencias Node) y se re-exportan desde
    `src/core/stateMachine.js` (backend) y `public/lib/stateMachine.js` (frontend).
  - **Prohibido el manejo por strings sueltos** tanto en `src/modules/**` como en `public/modules/**` (validado
    automáticamente por **Reglas 7, 7b y 7c** en `scripts/auditRules.mjs`).
- **Stock Disponible vs Stock Futuro (`v_productos`)**: `stock_disponible` (`cantidad - cantidad_reservada`) es
  la única fuente de verdad para entregas físicas, bloqueo de stock negativo y sincronización con canales
  externos; `stock_futuro` (`stock_fisico + stock_entrante - stock_saliente`) es exclusivamente de
  visualización/planificación.
- **Ruteo de Abastecimiento (`se_fabrica` vs `se_compra`)**: ante faltantes en ventas confirmadas, los
  productos fabricables (`se_fabrica = 1`) deben emitir alerta/evento de producción
  (`venta.abastecimiento_produccion`) sin disparar órdenes de compra.

## 2. ORM Obligatorio (`BaseRepository` y `QueryBuilder`)
- **Prohibido `db.prepare(...)` fuera de `src/core/` (`BaseRepository.js`, `QueryBuilder.js`,
  `schemaBuilder.js`) y `src/db/schema.js`**.
- Todo acceso a datos en `src/modules/**/services/**` debe hacerse a través de:
  - `new BaseRepository({ model: MODELS.<tabla> })`:
    - Lectura: `find(id)` / `findById(id)`, `findOrFail(id, msg?)` (HTTP 404), `findBy(whereObj)`,
      `first(whereObj?)`, `findWhere(filters)`, `findAll()`, `pluck(col, whereObj?)`, `count(whereObj?)`,
      `exists(whereObj?)`.
    - Encadenamiento fluido: `repo.where(col, opOrVal, val?)`, `repo.whereIn(col, values)`,
      `repo.whereNull(col)`, `repo.whereNotNull(col)` retornan `QueryBuilder`.
    - Escritura y atomicidad: `validate(data, { partial })`, `create(data, actor)`, `insertMany(filas, actor)`
      (misma preparación que `create` —columnas, empresa, custom fields y auditoría— en lotes multi-fila dentro
      de una única transacción), `createIfAbsent(uniqueWhere, data, actor)` (idempotente para reintentos:
      devuelve la fila existente sin pisarla; atómico con `ON CONFLICT DO NOTHING` cuando el modelo declara la
      `UNIQUE` coincidente), `update(id, data, actor, { versionEsperada })`, `delete(id)`,
      `findOrCreate(uniqueWhere, defaults, actor)`, `upsert(uniqueWhere, data, actor)` (atómico con `ON
      CONFLICT` cuando el modelo declara una `UNIQUE` que coincide con la clave + empresa; en cualquier otro
      caso, camino transaccional clásico), `transaction(fn)` (con soporte automático de `SAVEPOINT`s anidados).
    - **Concurrencia optimista (`version`)**: si el modelo declara el campo `version` (hoy ventas, compras,
      cobros y pagos), `create` arranca en 1 y todo `update` lo incrementa; el `version` del payload nunca se
      escribe directo, se interpreta como versión esperada y el `UPDATE` solo aplica si coincide (si no, error
      409 `conflicto_version`). Las fichas de venta/compra ya mandan su versión al guardar.
  - `repo.query('alias')` (`QueryBuilder`):
    - Joins y selección: `select(...)`, `leftJoin(...)`, `innerJoin(...)`, `groupBy(...)`, `orderBy(col, dir)`,
      `limit(n)`.
    - Filtros seguros (operadores whitelisteados `=`, `!=`, `<>`, `<`, `<=`, `>`, `>=`, `LIKE`, `NOT LIKE`,
      `IS`, `IS NOT`): `where(...)`, `orWhere(...)`, `whereIn(...)`, `whereNotIn(...)`, `whereNull(...)`,
      `whereNotNull(...)`, `whereBetween(col, [min, max])`.
    - Terminadores: `all()`, `get()` / `first()` (`LIMIT 1`, retorna objeto o `null`), `count(col?)`,
      `sum(col)`, `pluck(col)`, `exists()`, `insert(data)`, `insertMany(filas)`, `update(data)`, `delete()`.
    - **Archivados (scope seguro):** si el modelo declara `archivable: true` (y tiene campo `archivado`), las
      lecturas del QueryBuilder y `findAll` excluyen las archivadas por defecto; `findById` no (el
      detalle/impresión de un documento archivado sigue abriendo). Escape explícito:
      `query().incluirArchivadas()` o `findAll({ incluirArchivadas: true })`; `excluirArchivadas()` fuerza el
      filtro sin modelo.
    - **Dialecto e instrumentación:** todo `prepare` de `BaseRepository`/`QueryBuilder` pasa por su `_prepare`,
      que convierte placeholders (`?` → `$n`) y `whereJson` (`json_extract` → `->>`) vía `src/db/dialect.js`
      sobre PostgreSQL (`DB_DRIVER` es siempre `pg`; la fachada síncrona sobre worker de
      `src/db/pgFacade.js` — la única dependencia runtime del repo, el driver `pg` pineado a versión exacta,
      aceptada solo para la migración a PostgreSQL; no sumar otras) y registra la
      ejecución en `src/db/queryStats.js` (conteo por tipo, duración máxima y aviso `Consulta lenta` sobre
      `DB_SLOW_QUERY_MS`, default 200).
    - **Motor único PostgreSQL:** prohibido reintroducir `node:sqlite`/`DatabaseSync` en `src/` (única
      excepción: el lector de archivos de origen en `src/db/pgMigrateData.js`, que audita la Regla 1c);
      `DB_DRIVER=sqlite` falla al configurar. El modo de instancia es `PG_DB_MODE` (`database` default |
      `schema` para administrados sin `CREATE DATABASE`): crear/borrar instancias solo vía los helpers de
      `src/db/connection.js`, y `pg_dump`/`psql` solo vía `src/db/pgDump.js` (nunca credenciales por argv).
- **Uso de `QueryBuilder.insert/update/delete`**: en servicios de dominio, preferir siempre
  `BaseRepository.create/update/delete` para garantizar `validate()` contra `MODELS` y campos de auditoría
  (`actor`, `updated_at`); reservar `QueryBuilder.insert/update/delete` para operaciones internas de
  `BaseRepository` o bajas en lote controladas.
- Si un query necesita un operador o cláusula que `QueryBuilder` no soporta, extender `QueryBuilder.js` (con
  validación de identificadores) antes que escribir SQL crudo en un servicio.
- **Propiedades ACID obligatorias en PostgreSQL**:
  - **Atomicidad:** Toda operación compuesta (documento + líneas + stock + asiento contable + `domainBus`) debe
    ejecutarse dentro de un único `repo.transaction(...)` (con `SAVEPOINT`s re-entrantes); si falla cualquier
    paso, se revierte todo.
  - **Consistencia:** Validar siempre con `BaseRepository.validate()` contra `MODELS`, partida doble estricta
    (`Debe === Haber`), reglas de `stateMachine.js`, claves foráneas activas en PostgreSQL e
    invariantes de stock/saldos antes de commitear. La partida doble debe además estar garantizada **en la
    base** (check/trigger Debe=Haber) y ningún flujo puede postear en un período cerrado: invariantes siempre
    activas, no habilitables por configuración.
  - **Aislamiento:** Toda escritura transaccional corre dentro de una transacción PostgreSQL (`BEGIN`) en
    `BaseRepository.transaction()`, serializada por el worker de la fachada síncrona para evitar condiciones de
    carrera entre lectura y escritura.
  - **Durabilidad:** Persistir siempre en PostgreSQL antes de dar por confirmada la operación y nunca
    acoplar rollbacks locales a fallos post-commit de integraciones externas (ej. sync saliente a WooCommerce);
    las migraciones/seeds deben ser idempotentes y atómicas.

## 3. SOLID y DRY
- **SRP (Single Responsibility)**:
  - `src/modules/<dominio>/routes/*.js`: solo parseo HTTP, autorización y respuesta JSON/PDF; sin lógica de
    negocio ni queries.
  - `src/modules/<dominio>/services/*Service.js`: reglas de negocio puras del dominio.
  - `src/modules/<dominio>/print/*.js`: únicamente maquetación PDF nativa sobre `BasePrintDocument`
    (`basePrintDocument.js`), `PdfTheme` (`pdfTheme.js`) y `PdfDocument` (`pdfBuilder.js`), sin acceso a
    `BaseRepository` ni `MODELS`.
- **OCP / LSP / DIP y Patrón POO de Servicios**:
  - Todo servicio de dominio principal (`*Service.js`) debe implementarse como `export class <Nombre>Service`
    recibiendo repositorios, `domainBus`, `registerSubscribers` y sub-servicios inyectables en su
    `constructor(deps = {})` con defaults de producción (como `ContactoService`, `AsientoService`,
    `InventarioBaseService`, `VentaService`, `CompraService`, `OrdenCompraService`).
  - Exportar una instancia singleton (`export const default<Nombre>Service = new <Nombre>Service()`) y wrappers
    de funciones compatibles hacia atrás para no acoplar rutas ni romper consumidores existentes.
  - **Servicios 100% *stateless***: las clases `*Service` solo almacenan dependencias inyectadas en `this.*`
    durante el `constructor`; **prohibido** guardar estado mutable por request (`this.currentUser`, `this.tx`,
    cachés temporales) en propiedades de la instancia singleton.
  - **Resolución lazy ante ciclos ESM**: si un servicio inyecta otro servicio hermano con posible importación
    circular (ej. `OrdenCompraService` → `CompraService`), usar default `null` en el `constructor` y resolver
    `this.<servicio> || default<Servicio>` en tiempo de ejecución, nunca al evaluar el módulo.
  - **Tipado estático incremental (`checkJs`)**: el proyecto mantiene `tsconfig.json` (`allowJs: true`,
    `checkJs: true`, `noEmit: true`) sobre `src/**/*.js` sin agregar dependencias de producción; documentar
    constructores y contratos con JSDoc.
- **Patrón Facade + Helpers Especializados**:
  - Los servicios principales (`*Service.js` como `tesoreriaService.js`, `ventaService.js`, `compraService.js`,
    `produccionService.js`, `inventarioService.js`) actúan como **fachada pública (Facade / Barrel)**
    re-exportando su API hacia rutas y tests, y delegando responsabilidades internas cohesivas en `*Helper.js` o
    sub-servicios (`cuentasService.js`, `pagosService.js`, `cobrosService.js`, `ventaEfectosHelper.js`,
    `compraEfectosHelper.js`, `produccionStockHelper.js`, `produccionCierreHelper.js`, `stockQuantHelper.js`,
    `stockProyeccionHelper.js`) para evitar archivos monolíticos y preservar SSOT.
- **Integridad Transaccional / Documental**:
  - **Prohibido el borrado físico (`DELETE`)** de cualquier documento confirmado o anulado con impacto contable
    o de inventario (Ventas, Compras, Pagos, Cobros, Operaciones de Stock, Órdenes con movimientos/compras
    confirmadas). Toda reversión debe ejecutarse mediante anulación con contra-asiento y contra-movimiento.
  - **Transiciones declarativas (`stateMachine.js`)**: las transiciones válidas de estado deben declararse
    mediante `createStateMachine(...)` en `src/core/stateMachine.js`, bloqueando saltos inválidos (ej. `Anulada
    → Confirmado` o anular borradores) con errores 400 claros.
  - **Eventos de dominio síncronos (`eventBus.js` + `domainEvents.js`)**: los efectos secundarios cross-domain
    (ej. Ventas/Compras disparando Operaciones de Stock y Asientos) se desacoplan mediante `domainBus.emit(...)`
    dentro de `repo.transaction(...)`, ejecutándose de forma estrictamente síncrona y fail-fast dentro del mismo
    `SAVEPOINT`.
  - **Atomicidad obligatoria**: toda operación compuesta (creación, confirmación o anulación que impacte estado
    + líneas + stock + asiento contable) debe envolverse en un único bloque `repo.transaction(...)`
    (aprovechando los `SAVEPOINT`s re-entrantes de `BaseRepository`), propagando la transacción entre helpers y
    listeners para garantizar ejecución atómica (todo o nada).
- **DRY**:
  - Reutilizar helpers compartidos (`documentoComercialHelper.js`, `public/lib/format.js`,
    `public/lib/autocomplete.js`, `public/lib/remitoPrint.js`).

## 4. Modularización
- **Backend**:
  - `src/core/`: ORM, logger, schemaBuilder.
  - `src/db/`: conexión, `models.js` (agregador SSOT), `schema.js` (aplicación del esquema), `migrations.js`
    (backfills guardados), `seed.js`.
  - `src/modules/<dominio>/`: vertical completa por dominio (`models.js`, `services/` Facade + sub-servicios y
    `*Helper.js`, `routes/`, `print/` cuando aplica).
  - `src/routes/`: infraestructura HTTP compartida (`api.js` con gate de sesión + ACL, `http.js`, registries);
    sin rutas de dominio cableadas a mano (Regla 16).
- **Frontend (`public/`)**:
  - `public/lib/engine/`: motores reutilizables (`layoutEngine.js` = página/filtros/switcher, `viewEngine.js` =
    esquema declarativo y `mountEntityView`, `detailEngine.js`, `tableEngine.js`, `formEngine.js`,
    `modalEngine.js`, `sheetEngine.js`, `matrixEngine.js`, `chartEngine.js`, `viewsEngine.js`,
    `calendarEngine.js`, editores de texto/bloques/tours). **Prohibido** crear modales ad-hoc o
    `alert`/`confirm` nativos fuera de `modalEngine.js`.
  - `public/lib/`: infraestructura agnóstica y utilidades compartidas (`api.js`, `format.js`,
    `autocomplete.js`, `metaPanel.js`, `comprobantesAr.js`, `ssotConstants.js`, `printClient.js`, `icons.js`);
    los helpers de dominio viven en su módulo (`public/modules/<mod>/`), no acá.
  - `public/styles/`: CSS modular particionado por responsabilidad (`tokens.css`, `layout.css`,
    `components.css`, `controls.css`, `engines.css`, `engines-doc.css`, `views.css`, `utilities.css`,
    `responsive.css`), orquestado desde el manifiesto `public/styles.css` (sin superar 950 líneas por archivo ni
    duplicar reglas entre módulos).
  - `public/modules/<modulo>/`: vertical completa por dominio (`index.js` de registro frontend, `views/`,
    `components/`, `print/`, `tour.js`).

- **Tamaño de archivos (recomendación, no obligación):** la auditoría lista como recomendación los servicios y
  vistas de más de 2500 líneas (Regla 29), pero partir un archivo no es un requisito: solo se hace cuando el
  cluster a extraer se toca por otra causa y el beneficio supera el riesgo del refactor. Una extracción sin
  necesidad puntual se difiere; el tamaño por sí solo nunca bloquea un merge.

## 5. Seed e Inicialización Productiva (`src/db/seed.js`)
- **Idempotencia estricta y no-sobrescritura**: `seedBase(db)` inserta registros faltantes por clave natural
  (`codigo`, `nombre`) mediante `BaseRepository.validate()` + `BaseRepository.create()`, **sin sobrescribir**
  nombres, alícuotas ni configuraciones editadas por el usuario.
- **Separación Base vs. Demo**: `runSeeds(db)` ejecuta por defecto solo `seedBase(db)` (datos obligatorios de
  sistema). Los datos de ejemplo (`seedDemo(db)`) nunca se cargan automáticamente en bases productivas;
  requieren `{ includeDemo: true }`.
- **SSOT y cero saldos/stock directos**: `seed.js` consume `JURISDICCIONES_AR`, `PLAN_CUENTAS_TEMPLATES` y
  `MODELS` sin duplicar catálogos maestros ni escribir stock o saldos iniciales distintos de cero.
- **Orden topológico y atomicidad**: toda la inicialización corre dentro de una única transacción
  (`repo.transaction(...)`), cargando tablas independientes antes que las tablas con claves foráneas.

## 6. Verificación Obligatoria
- Ejecutar `node --check <archivo>` sobre todo JS modificado.
- Todo servicio migrado a clase POO debe sumar su test unitario sin base real (inyectando repositorios/servicios
  mockeados) en `tests/solid.test.js` validando reglas de negocio o contratos reales (no passthroughs
  triviales).
- **Tests sin SQL crudo ni flakiness**: Prohibido usar `db.prepare(...)` o `db.exec(...)` en `tests/*.test.js`
  para consultas o escrituras de negocio (usar `BaseRepository` y `QueryBuilder`); solo se admite SQL directo
  para verificar cifrado crudo en BD, `PRAGMA table_info` o tests en memoria del propio `QueryBuilder`.
  Reutilizar `assertValidPdf` (`tests/helpers/assertPdf.js`) para PDFs y evitar `setTimeout` fijos o fechas UTC
  sin `t.mock.timers`.
- **Helper único de DB aislada**: todo test que necesite una base efímera debe usar `withIsolatedDb` de
  `tests/helpers/isolatedDb.js`. Prohibido redefinir copias locales del helper (única excepción documentada:
  `seed.test.js`, que inyecta la conexión en el callback).
- Ejecutar `node --test` y verificar que toda la suite pase sin errores antes de cerrar una tarea.
- *(Opcional si TypeScript está disponible en el entorno)*: ejecutar `tsc --noEmit` contra `tsconfig.json` para
  validar contratos JSDoc (`checkJs`).

## 7. Vistas de Detalle (`mountDetailView`) y Documentos Comerciales
- **Cabecera siempre visible en `.ve-doc-sheet` (nunca en tab separado):** En todas las pantallas de detalle
  que usen `mountDetailView`, la cabecera / datos generales del documento debe renderizarse en `mainHtml` (en
  formato ficha 2 columnas `.ve-doc-sheet`), nunca dentro de una pestaña (`tab`) separada llamada `Cabecera`. Si
  el documento tiene una sola sección principal, usar `tabs: []` sin pestaña única redundante.
- **Sin KPIs en pantallas de detalle:** Las tarjetas KPI (`kpis`) se reservan para listados y dashboards; las
  fichas de detalle de documentos usan `kpis: []` y muestran el estado mediante `.ve-detail-statusbar` (acciones
  a la izquierda y stepper de máquina de estados `steps` / `currentStep` a la derecha).
- **Impuestos reales, Descuentos y Totales en Documentos con Líneas:** Todo documento comercial con ítems
  (Órdenes de Compra, Compras, Ventas, Presupuestos) debe incluir columna de `Impuestos` (`chips` desde
  `impuestos_config`), columna `Dto. %` (`descuento_pct`) y bloque único de totales a la derecha
  (`renderDocTotalsBlock` con `Subtotal Neto`, desglose por impuesto y `Total`, más `Margen` en Ventas).
- **Panel Meta / Auditoría (`renderMetaPanel`):** Toda entidad que monte `renderMetaPanel` debe estar
  registrada en `VALID_ENTIDADES` dentro de `src/modules/base/services/metaService.js` y pasar `record` para
  evitar `404 Endpoint no encontrado`.

## 8. Frontend (`public/`) — SSOT, Seguridad y Ciclo de Vida
- **SSOT de HTTP (`api.js`)**: Todo llamado al backend desde `public/modules/**` y `public/lib/engine/**` debe
  pasar por `public/lib/api.js` (`api()`, `toast()`). **Prohibido** usar `fetch()` nativo directamente en vistas
  o motores.
- **Prevención de XSS en templates**: Todo dato dinámico proveniente de la API o de inputs debe sanitizarse con
  `esc()` (o `sanitizeRichHtml()` para HTML enriquecido) de `public/lib/format.js` antes de interpolarse en
  `innerHTML` / `insertAdjacentHTML`, o bien asignarse vía `textContent`.
- **Ciclo de vida y limpieza de listeners**: Toda vista o motor que registre listeners globales
  (`window.addEventListener`, `document.addEventListener`, `setInterval`) debe limpiarlos al desmontarse (vía
  `unmount()`/`destroy()` o `AbortController`) para evitar memory leaks en la SPA.
- **SSOT de formatos y estados (`format.js`)**: Todo formateo de moneda (`fmtMoney`), fechas (`fmtDateAr`),
  documentos (`formatDocumento`) y badges de estado (`badgeForEstado`, `badgeForTipo`, `renderDocEstadoBadges`)
  debe consumirse desde `public/lib/format.js` (sin `toLocaleString` ni mapeos de color ad-hoc por vista).
- **Motores agnósticos al dominio (`public/lib/engine/`)**: `viewEngine`, `tableEngine`, `formEngine`,
  `detailEngine`, `modalEngine` y `layoutEngine` deben ser 100% independientes del dominio (sin `if (modulo
  ===...)`). La lógica específica de negocio se inyecta desde `public/modules/<modulo>/` mediante callbacks o
  configuración declarativa. El estándar de vistas es la definición por metadata: `mountEntityView` como motor
  único de entidad y `mountViewSchema` (`viewEngine.js`) como render interno de la ficha (vistas migradas:
  `plantillaFormView`, `contactosView`, `ventasView`, `comprasView`, `operacionesStockView`,
  `recetaDetalleView`, `ordenDetalleView`, `pedidoDetalleView`, `empleadoDetalleView`,
  `liquidacionDetalleView`).
- **Estándar de inputs subrayados y grilla responsive en `.ve-doc-sheet`**: Todo `<input>`, `<select>`,
  `.combo-input` y `.ve-ms-control` dentro de `.ve-doc-sheet` y `.form-grid` debe mantener el estilo subrayado
  limpio (`height: var(--control-height)`, sin caja gris), y las celdas de `sheetEngine.js` en edición no deben
  renderizar bordes internos. Las grillas de 2 columnas deben usar `minmax(0, 1fr)` + `min-width: 0` en sus
  hijos y colapsar a 1 columna bajo `1100px`.
- **Auditoría y tareas en lateral (`meta`)**: Cuando una vista de detalle declare `meta`, el panel de actividad
  se monta a la derecha en su contenedor propio —junto a la ficha, con toggle «Actividad y tareas» persistido y
  cajón en móvil— en lugar de una pestaña. **Prohibido** renderizar bloques sueltos de `renderMetaPanel` debajo
  del notebook (`sidebarPosition: 'bottom'`). Las solapas automáticas «Tareas»/«Auditoría y Notas» solo vuelven
  con `metaLateral: false` explícito.
- **Reutilización estricta de motores y CSS modular**: **Prohibido** escribir etiquetas `<table>` manuales o
  inputs de búsqueda/filtro artesanales en `public/modules/**` (usar `renderDataTable`, `renderSpreadsheetTable`
  y `renderFilterBar`/`mountPageView`). **Prohibido** usar `style="..."` inline en template literals o colores
  hardcodeados fuera de `public/styles/tokens.css`; usar clases utilitarias de `public/styles/utilities.css` y
  tokens `var(--...)`.
- **UX defensiva (doble envío y errores)**: Todo botón de acción transaccional debe deshabilitarse (`disabled`
  + estado de carga) mientras espera respuesta de `api.js` (p. ej. vía `withButtonLock` en
  `comprobanteFormHelper.js`), y todo fallo HTTP debe mostrarse al usuario vía `toast()` o `modalEngine.js`,
  nunca silenciarse en consola.
- **Atajos de teclado y `Enter` en formularios (`public/app.js` + `public/lib/shortcuts.js`)**:
  - Todo atajo de teclado en vistas debe registrarse mediante `registerViewShortcuts()`
    (`public/lib/shortcuts.js`) o atributos `data-shortcut="..."` para que `router.js` limpie los bindings al
    cambiar de ruta y se pausen automáticamente sobre modales/paleta (`Ctrl+K`).
  - El bloqueo de `Enter` en formularios complejos evita envíos accidentales en carga multi-línea o lecturas de
    escáner HID; los formularios simples de autenticación, registro, recuperación, clave maestra y modales
    cortos deben permitir envío con `Enter` (`ALLOW_ENTER_SUBMIT_FORMS` o `data-allow-enter="true"`).

### Estándar de Vistas ABM (Catálogos y Maestros)
1.  **ABM Simple / Catálogo Plano** (`categorias`, `unidades`, `variantes`, `etapas`, `impuestos`,
   `terminos_pago`, `metodos_pago`, `ubicaciones`): debe implementarse exclusivamente con
   `renderSpreadsheetTable` (`sheetEngine.js`) usando `defaultNewRow` + `onCreateRow` (fila vacía al pie,
   edición inline en celda y acción de desactivar/eliminar en la fila). **Prohibido** agregar `<form>` superior,
   botón `+ Agregar` externo o modales de alta/edición.
2.  **ABM Maestro / Entidad Compleja** (`productos`, `contactos`, `recetas`, `activos_fijos`, `empleados`): debe
   usar listado con `mountPageView` + `renderDataTable` (`tableEngine.js`) y ficha con `mountDetailView`
   (`detailEngine.js`) o `showFormModal` (`modalEngine.js`). **Prohibido** armar formularios CRUD artesanales
   fuera de los motores.
3.  **Baja lógica (`activo = 0`)**: los registros maestros o de catálogo referenciados por
   movimientos/documentos no se borran físicamente; se desactivan (`activo = 0`) y se filtran mediante
   `renderFilterBar`.

### Higiene de Pantallas, Vistas y Botones
- **Cero botones redundantes**: **Prohibido** agregar botones `+ Nuevo` / `+ Agregar` externos cuando la grilla
  usa `renderSpreadsheetTable` con `defaultNewRow`. **Prohibido** duplicar botones de exportar CSV o limpiar
  filtros que ya proveen `tableEngine` y `renderFilterBar`.
- **Grillas de líneas de documentos, asientos y medios**: `renderSpreadsheetTable` siempre con fila en blanco
  anexa (`defaultNewRow` + `onCreateRow` con guarda de la clave que completa la línea) y el arreglo de líneas
  solo con filas reales; al completar una línea, el motor anexa la siguiente vacía. **Prohibido** `onAddRow` /
  `addRowLabel` (botón «+ Agregar…») en estas grillas; forzado por auditoría (`Regla 8 - Grilla Líneas` en
  `auditRules.mjs`). El botón «+ Agregar…» solo procede para acciones que no son líneas de una grilla.
- **Jerarquía de acciones**: máximo **una** acción principal (`.btn-primary`) por cabecera de página.
- **Vistas especializadas con criterio real**: usar `renderGanttChart`, `renderKanbanBoard` o
  `renderGroupedList` únicamente cuando el modelo de datos tenga fechas reales de inicio/fin o estados de flujo
  reales.

### Estándar de Grillas (`tableEngine.js`)
- **Filtros unificados**: todo filtrado en listados debe canalizarse vía `renderFilterBar` (con debounce y
  botón `Limpiar`).
- **Selector de columnas**: toda grilla `renderDataTable` soporta selector de columnas visibles persistido en
  `localStorage`, respetando columnas clave bloqueadas (`lock: true`).
- **Redimensionamiento de columnas (`resizable`)**: soporte nativo de ajuste manual de ancho por columna
  persistido en `localStorage`, con botón **"Restaurar columnas y anchos"** en el menú del selector para
  restablecer los valores por defecto.

## 9. Motores de Importación y Exchange (`importService.js` / `jsonExchangeService.js`)
- **Atomicidad y Simulación (`dryRun`)**: Toda importación masiva debe ejecutarse dentro de un único
  `repo.transaction(...)` (todo o nada) y soportar un modo `dryRun: true` que ejecute parseo, resolución de FKs
  y `BaseRepository.validate()` sin commitear, devolviendo errores detallados por fila y columna.
- **Motores XLSX sin dependencias**: la lectura/escritura XLSX vive en `src/core/xlsxEngine.js` (ZIP almacenado
  con CRC32 + XML, celdas inlineStr/numéricas) y la reutilizan la importación masiva (CSV o XLSX en base64
  convergen a las mismas filas), el intercambio JSON (respaldo y importación de entidades planas) y el detalle
  de transacciones de Mercado Pago (`mpXlsxReader.js` es un re-export).
- **Resolución por Clave Natural sin N+1**: El intercambio entre bases debe resolver referencias exclusivamente
  por clave natural (`sku`, `codigo`, `cuit`, `nombre` normalizado) precargando mapas en memoria (`Map`) al
  inicio de la transacción, prohibiendo queries `SELECT` dentro del bucle de filas.
- **Orden Topológico e Idempotencia Protegida**: Procesar entidades compuestas en orden topológico (catálogos
  base → entidades raíz → líneas/etapas). En modo `upsert`/`update`, proteger campos estructurales inmutables
  (ej. `tipo` de producto con movimientos o `naturaleza` de cuenta con asientos).
- **Cero Stock o Saldos Directos**: Prohibido escribir directamente en `stock_quants`, `productos.stock` o
  `cuentas.saldo` durante una importación. Todo stock inicial debe canalizarse mediante `operaciones_stock`
  (`tipo: 'ajuste'`) y todo saldo inicial mediante asientos balanceados (`Debe === Haber`).
- **Seguridad y Normalización Regional (AR)**:
  - Proteger contra **CSV Formula Injection** (sanitizar o rechazar celdas de texto que inicien con `=`, `+`,
    `-`, `@`), límites de tamaño/filas y filtrado de llaves peligrosas (`__proto__`, `constructor`, `prototype`)
    al parsear JSON.
  - Limpiar BOM (`\uFEFF`), autodetectar delimitador (`,` vs `;`), normalizar números argentinos (`1.250,50` →
    `1250.50`), validar CUIT/CUIL y cruzar jurisdicciones contra `JURISDICCIONES_AR`.
- **Batching de Eventos (`domainBus`)**: Prohibido disparar eventos individuales hacia workers externos
  (WooCommerce / Mercado Libre) por cada fila importada; emitir un único evento agregado por lote tras el commit
  o marcar sincronización diferida.

## 10. Integraciones Externas (`wooService.js` / `meliService.js`)
- **Desacoplamiento unidireccional y cero bypass al dominio core**:
  - Los servicios/vistas nativos (`productoService.js`, `contactoService.js`, `ventaService.js`,
    `plantillaFormView.js`) **nunca** deben importar módulos de integraciones (`wooService.js`,
    `meliService.js`); como máximo pueden consultar endpoints de canal de forma opcional en runtime.
  - Ninguna integración externa puede llamar directo a `contactoRepo.create/update`, `plantillaRepo.create` o
    `ventaRepo.create`; debe delegar en `createContacto()`, `updateContacto()`, `createPlantilla()` y
    `createVenta()` para heredar normalización, validaciones y eventos.
- **Workers salientes post-commit con debounce (fuera de transacción)**: Toda sincronización saliente ante
  eventos de dominio debe ejecutarse de forma asíncrona tras el commit (`setImmediate` +
  `runWithDatabase(dbId,...)`), **nunca** dentro de `repo.transaction(...)` ni de un `SAVEPOINT`, agrupando
  ráfagas mediante debounce por DB/entidad para no saturar APIs externas.
- **Pulling incremental con reintento de errores**: Todo ciclo de polling con cursor temporal (`ultimo_sync_*`)
  debe incluir reproceso automático de registros en `sync_estado = 'error'` para evitar que queden perdidos al
  avanzar el cursor.
- **Corte histórico y Modo Mock ACID**: Toda integración de pedidos debe soportar `fecha_corte_historico`
  (`es_historico = 1`) y modo de pruebas (`es_mock = 1` / `dryRun`), persistiendo espejos para analítica sin
  crear `ventas`, `cobros`, `asientos` ni reservas en `operaciones_stock`.
- **Higiene de entidades y máquina de estados externa**:
  - Usar máquina de estados propia en `src/core/stateMachine.js` (ej. `WOO_PEDIDO_SM` / `ESTADOS_WOO_PEDIDO`).
  - Excluir cuentas no compradoras (`is_paying_customer: false` sin datos de facturación/DNI) y omitir pedidos
    en estados terminales inválidos (`cancelled`, `failed`, `trash`, `auto-draft`) antes de crear contactos o
    ventas.
- **Criterio unificado de impuestos externos**: en ventas `interno` forzar `alicuota_iva: 0`; en ventas
  `fiscal`, respetar `total_tax`/`subtotal_tax` cuando exista impuesto discriminado, mantener `0` en líneas
  exentas cuando el pedido ya tenga impuestos, o desglosar neto cuando `prices_include_tax = true` y `total_tax
  = 0`, garantizando `neto + IVA === total_externo === cobro`.
- **Idempotencia por ID externo**: Toda importación de catálogo, cliente, pedido o pago debe resolver y
  deduplicar por su identificador externo (`woo_id` / `meli_id`) antes de crear registros locales.
- **Vínculo producto↔tienda como SSOT (`vinculos_producto_tienda`)**: la asociación entre un producto ERP y su
  publicación por canal/tienda vive en la tabla de vínculos (modelo en Inventario, `scopedByEmpresa`, únicas
  `(empresa, canal, tienda, producto)` y `(empresa, canal, tienda, ítem, variación)`). Los escalares legacy en
  productos y plantillas fueron retirados (paso 3 del mapeo): prohibido reintroducirlos; todo import, sync,
  publicación y vinculación resuelve y escribe únicamente por la tabla de vínculos de la tienda en curso, con
  los espejos de canal como respaldo de importación.
- **Normalización territorial AR**: El mapeo de provincias recibidas desde plataformas externas debe resolverse
  contra `JURISDICCIONES_AR` (`public/lib/jurisdicciones.js` / `src/modules/afip/services/fiscalRules.js`).
- **Enmascaramiento obligatorio de credenciales**: Todo endpoint `GET` de configuración de integraciones debe
  enmascarar secretos, tokens y claves privadas (`****` / últimos 4 caracteres), preservando el valor almacenado
  si el cliente reenvía el valor enmascarado en `PUT`/`POST`.
- **Mercado Pago (`mpService.js`)**: el módulo `mercadopago` espeja el extracto de cuenta (`settlement_report`)
  y los pagos (`/v1/payments/search`) sin crear ventas ni asientos propios; el cobro desde un pago aprobado
  delega en `createCobro()` de Tesorería (Regla 10), con percepciones como retenciones sufridas y
  comisiones/cuotas/envío a la transitoria `1.1.09 Comisiones MP a Rendir` (se cancela contra la factura mensual
  de MP cargada como compra); soporta multi-cuenta por empresa (`mp_config` con `es_default`, espejos y logs con
  `cuenta_id`; credenciales solo en DB enmascaradas, nunca en `.env`), deduplica por clave natural compuesta en
  movimientos `(cuenta_id, source_id, transaction_type, fecha, monto_neto)` y por `(cuenta_id, payment_id)` en
  pagos, clasifica rubros desde `RUBROS_MP` (SSOT en `ssotConstants.js`), respeta
  `fecha_corte_historico`/`dryRun` y desglosa los cargos de la API (`charges_details` actual; `fee_details`
  legacy como respaldo) en comisión, costo de cuotas, impuestos (retenciones `tax_withholding_*` SIRTAC/IIBB y
  servicios digitales) y costo de envío. El cliente HTTP y la espera de generación del extracto son dependencias
  inyectables (`fetchImpl`/`sleepImpl`) para tests sin red. El extracto mensual de cuenta (`YYYYMM.csv` de la
  web, prototipo en `utils/resumen-cuenta`) se importa a `extracto_movimientos` de la cuenta de tesorería
  vinculada vía `contabilidadAvanzadaService.importarExtractoMovimientos` (deduplicación por clave natural
  completa y validación de continuidad de saldos entre períodos), sin mezclar su grano neto/saldo con el detalle
  bruto de los espejos. La factura mensual de servicios (MP/MeLi/envíos/publicidad/software) se carga como
  Compra al proveedor del servicio y se cancela contra la transitoria 1.1.09 y la cuenta MP (sin duplicar el
  gasto ya reconocido en los cobros); el detalle `.xlsx` de transacciones se lee con el lector cero-dependencias
  `mpXlsxReader.js` y enriquece los espejos por `source_id`. Las liberaciones MP futuras (pagos aprobados sin
  cobro, por `fecha_liberacion`) alimentan `getFlujoProyectado` como eventos Comprometidos por el neto,
  reemplazando el evento genérico de la venta vinculada para no duplicar ingresos. Los pagos en mediación,
  reembolsados o con contracargo se espejan con `estado_detalle` y `monto_reembolsado` desde
  `transaction_amount_refunded`, no crean cobro ni gasto y no suman al resultado del canal; un reembolso parcial
  aprobado se cobra solo por el bruto retenido y, si un pago con cobro entra en revisión, la importación lo
  registra como aviso en el historial; como excepción, un egreso autorizado en captura pendiente sí puede
  registrarse como gasto por el bruto, porque su neto recién aparece al capturarse. Los cargos
  `tax_withholding-{jurisdicción}` y la percepción de IIBB sobre servicios digitales se mapean por jurisdicción
  contra las percepciones sembradas en Impuestos para las 24 jurisdicciones, con régimen IIBB, y el detalle de
  cada operación se lee en su modal de detalle en vez de en las celdas del listado.
- **ART y licencias de salud (`nominaService.js`)**: la póliza ART vigente es única por empresa
  (`art_polizas`); cada siniestro vive en `empleado_siniestros` y puede vincularse a una licencia paga por ART,
  marcando su `paga_art` y `siniestro_id`. Los días de licencias pagas por ART no entran en el básico del
  recibo: quedan en `dias_art` e `importe_art` del recibo y fuerzan la situación de revista 20 en los registros
  02 y 04 del LSD del período. Los tipos Accidente de Trabajo y Enfermedad Profesional no se solicitan desde el
  portal del empleado.
- **Exportaciones en segundo plano (`exportJobService.js`)**: los trabajos pesados viven en `export_jobs` con
  estado Pendiente, Procesando, Listo o Error; un worker al arrancar el servidor los procesa por base y deja el
  archivo en `src/uploads/exportaciones/<db>/`. El reporte contable de comprobantes sale en XLSX de tres solapas
  —cabecera, líneas e impuestos— con el motor XLSX de múltiples hojas, y el ZIP lleva cada PDF por separado con
  el Excel del mismo lote adentro (escritor ZIP del motor XLSX); la descarga es por ID de trabajo ya autenticada
  y con permiso por prefijo.
- **Ubicaciones y depósitos (`ubicaciones`)**: no hay entidad almacén separada; el depósito es la ubicación
  interna raíz y las estanterías cuelgan de ella por `parent_id`, mientras que las virtuales de sistema
  (`VIRT-*`, `PROD-TERM`) son la contraparte de los movimientos y quedan sin padre. El código es único por
  empresa (`UNIQUE(empresa_id, codigo)`, con reconstrucción de la tabla en `migrateCompositeUniqueTables` para
  bases viejas) y las filas creadas por usuario se sellan con la empresa activa, porque el catálogo es
  compartido y las filas sin empresa son visibles para todas. El stock de un depósito se consulta expandiendo el
  subtree con `ubicacionIdsSubarbol` y el parámetro `incluir_hijas` de `/api/stock-quants`; Existencias filtra
  por subtree en pantalla y la ubicación puntal exacta queda como respaldo sin hijas. Los campos de depósito o
  ubicación de stock por defecto —canales, venta y compra— ofrecen solo ubicaciones físicas activas, internas y
  dedicadas, con el camino padre visible en la opción; las virtuales nunca se ofrecen ni se aceptan al guardar,
  porque son la contraparte interna de los movimientos y no tienen stock real.
- **Valuación de inventario (`stockQuantHelper.js`, `inventarioService.js`)**: el método se elige por empresa
  en `metodo_valuacion_inventario` —por lote, con promedio ponderado dentro del lote al recibir, o promedio
  ponderado móvil por producto en `productos.costo_promedio`, que se recalcula en cada entrada con costo a
  depósito interno— y alimenta el valor de existencias, el CMV al confirmar entregas de venta, el costo
  productivo de los costos consolidados y el kardex valorizado; el total valorizado se cuadra contra la cuenta
  de Bienes de Cambio en el endpoint de valoración.
- **Costos consolidados por canal (`costoConsolidadoService.js`)**: pantalla de análisis en Inventario que
  calcula el margen por producto vendible desde los parámetros por defecto de cada canal en
  `canal_costos_config`; cada producto puede tener su ajuste propio en `canal_costos_producto_config`, donde los
  campos vacíos heredan el default y los cargados pisan solo para ese producto, editable desde la solapa
  Rentabilidad por Canal de la ficha de plantilla y enlazada desde cada fila del listado; las definiciones de
  parámetros viven en la lista única `PARAMETROS_COSTO_CANAL` de la SSOT compartida y alimentan defaults,
  guardado y formularios de ambos lugares. El costo productivo es `productos.costo`, así que depende de la
  última compra o del costo de receta aplicado, y el reporte no escribe costos, precios ni asientos.
- **Mercado Libre (`meliService.js`)**: los datos fiscales del comprador salen del flujo vigente
  `buyer.billing_info.id` → `/orders/billing-info/{site}/{id}?order.id=` (el legado `/orders/{id}/billing_info`
  queda solo como respaldo); si el resultado de `/orders/search` no trae ese identificador, se busca antes la
  orden completa con `/orders/{id}`; si ambos endpoints fallan se registra un aviso único por orden en el
  historial de sincronización, porque un `403` de políticas indica que falta el permiso funcional Facturación en
  la aplicación y hay que reconectar la cuenta tras habilitarlo. El espejo nunca pisa un `billing_info_json` con
  contenido por una pasada vacía. Cuando una orden pagada pasa a `cancelled` con venta confirmada o entregada,
  se crea una nota de crédito automática idempotente sobre la factura fiscal vinculada si existe —en Borrador
  hasta obtener el CAE— o sobre la venta interna —confirmada—; solo revierte stock si hubo una entrega
  confirmada, porque una cancelación previa al despacho nunca movió mercadería.

## 11. Motor de Impresión y Generadores PDF (`src/core/print/` + `src/modules/*/print/`)
- **SSOT de diseño y tema (`PdfTheme`)**: Toda paleta de colores, especificación de página (`getPageSpec`:
  `A4`, `A5`, `ticket80`, `ticket58`) y escala tipográfica (`getTypography`) reside exclusivamente en
  `src/core/print/pdfTheme.js` (`PdfTheme.resolve(emp)`). Prohibido duplicar bloques `<style>`, constantes de
  color o reglas tipográficas locales en generadores.
- **Patrón Template Method + 4 Familias (`BasePrintDocument`)**: Todo generador `*PdfService.js` debe
  implementarse como `export class <Nombre>PdfService` extendiendo `BasePrintDocument`
  (`src/core/print/basePrintDocument.js`) o una de sus 4 subclases especializadas:
  - `ComprobanteFiscalPdf` (facturas, NC, ND, presupuestos fiscales)
  - `DocumentoLogisticoPdf` (remitos, órdenes de producción, presupuestos, fichas técnicas/recetas)
  - `ReciboTesoreriaPdf` (recibos de cobro/pago, certificados de retención, extractos de cuenta corriente,
    listados de existencias)
  - `ReciboNominaPdf` (recibos de sueldo LCT, listados de liquidación de nómina)
- **DI, Singleton y Formateo Unificado**: Cada `*PdfService` debe recibir dependencias en `constructor(deps =
  {})`, exportar su instancia `default<Nombre>PdfService` y mantener wrappers funcionales retrocompatibles para
  rutas y tests. Todo formateo debe usar `this.fmtMoney()`, `this.fmtDate()` y `this.fmtNum()` (prohibido
  declarar `fmtMoney` locales).
- **Primitives compartidas y SRP**: Reutilizar `createPageContext()`, `createReportSession()` (`drawRows()`),
  `drawTopBand()`, `drawFiscalHeader()`, `drawTicketHeader()`, `drawEmpresa()`, `drawSignatureLine()` y
  `stampFooter()`. Prohibido importar `BaseRepository`, `MODELS` o ejecutar queries dentro de `src/core/print/`
  (validado por **Regla 12** en `scripts/auditRules.mjs`).

## 12. Multiempresa, Multi-tienda, POS, Etiquetas y Spool
- **Multiempresa verdadero (`empresaContext.js`)**:
  - Toda tabla transaccional, contable, de tesorería, producción, RRHH, POS, etiquetas, spool e integraciones
    (`woo_*`, `meli_*`) debe estar en `SCOPED_BY_EMPRESA_MODELS` (`src/db/models.js`) para aislamiento
    automático por `empresa_id` en `BaseRepository`.
  - El stock por empresa se consulta vía `v_producto_stock_empresa` (`productoService.js`), y todo worker
    post-commit (`domainEvents.js`) o polling (`wooService.js`, `meliService.js`) debe propagar
    `runWithEmpresa(empresaId,...)`.
  - WooCommerce y Mercado Libre operan en modo **multi-tienda** por empresa (`nombre_tienda`, `es_default`,
    `tienda_id` en espejos y claves únicas compuestas `(empresa_id, tienda_id,...)`).
  - Toda tabla nueva de un módulo transaccional/integración debe agregarse a `SCOPED_BY_EMPRESA_MODELS` en
    `src/db/models.js` (sin `empresa_id` manual si el agregado lo inyecta).
- **ACL declarativa obligatoria por ruta**: todo módulo declara sus reglas `aclRules` en su manifiesto
  (`src/modules/manifests.js`); ninguna ruta `/api/*` de dominio puede quedar sin regla (se evalúa por prefijo
  más largo, `exact` primero). Excepciones justificadas y cerradas: endpoints públicos de sesión (`/api/auth/*`
  pre-sesión), bases de datos (clave maestra propia), lecturas del shell y notas/adjuntos colaborativos. Los
  endpoints `POST` de solo lectura (impresiones `/api/print/*`, sugerencias) deben declarar el permiso en
  `write` además de `read`, porque el gate trata todo no-GET como escritura.
- **Scopes finos para acciones sensibles**: además de `ver`/`editar` por módulo, las acciones irreversibles o
  de dinero tienen scope propio (`tesoreria.cobrar/pagar`, `ventas.anular`, `compras.anular`,
  `comisiones.liquidar`, `inventario.ajustar`, `contabilidad.cerrar`, `rrhh.liquidar`, `canales.config`,
  `fiscal.config`, `sistema.importar`). El scope general `editar` **no** implica el fino cuando la acción
  comparte endpoint con la edición común: en ese caso el handler exige el fino directo (`assertFinePermission`
  en `authService.js`, sin alias). Los grupos previos reciben los finos por migración de permisos para no perder
  acceso.
- **Punto de Venta (`PosService` + `/pos`)**:
  - Las sesiones de caja (`caja_sesiones`) se rigen por `CAJA_SESION_SM` (`Abierta` → `Cerrada`) y registran
    ventas confirmadas/entregadas + cobros multipago + `caja_movimientos` dentro de una única transacción ACID
    (emitiendo CAE AFIP post-commit si aplica).
  - Lote y series en mostrador: `buscarProductosPos` devuelve `requiere_lote`/`requiere_serial` y los lotes con
    stock de la ubicación de la sesión, y `GET /api/pos/serial` resuelve una serie escaneada a su producto, lote
    y estado; el carrito agrupa por producto y lote, sincroniza la cantidad con las series cargadas y valida
    lote y cantidad exacta de series antes de cobrar, y la venta entrega ambos datos a la operación de stock (el
    servidor rechaza sin lote o sin series).
  - Cobro mixto y fiado: la pantalla carga varios medios con cuenta y monto por fila, con una fila vacía que
    completa el resto; con `permitir_fiado` el resto queda como saldo del cliente, solo para clientes
    identificados que no sean Consumidor Final y respetando el límite de crédito sobre el resto.
  - Sin stock bloqueable: con `pos_bloquear_sin_stock` de empresa activo por defecto, la venta POS con
    ubicación rechaza cantidades que superan el disponible de esa ubicación, y el carrito avisa al superar el
    stock visible.
  - Tickets, anulación y devolución en el POS: `GET /api/pos/sesiones/:id/ventas` lista las ventas de la sesión
    desde `caja_movimientos`; anular y emitir la nota de crédito exigen `ventas.anular`, solo con la caja
    abierta, y revierten cobro, totales de sesión, stock y asiento. La NC devuelve el/los ítem elegido con su
    lote y registra la devolución de dinero como retiro de caja, o deja el saldo a favor del cliente si la
    devolución es cero.
  - Impresión térmica y cajón: con una impresora de ticket ESC/POS configurada, el POS imprime por el spool con
    pulso de cajón opcional y puede abrir el cajón suelto; sin impresora térmica responde modo PDF o sin
    impresora y la pantalla abre el ticket PDF. El arqueo de cierre admite el conteo por denominaciones en
    `arqueo_json` y el contado sale de esa suma.
- **Motor de Etiquetas (`LabelService` + `labelExporters.js`) y Spool (`PrintSpoolService` +
  `printerAdapters.js`)**:
  - Separación estricta SRP: los exportadores puros (`ZplExporter`, `TsplExporter`, `LabelPdfExporter extends
    BasePrintDocument`) y adaptadores de transporte (`TcpRawAdapter`, `WindowsRawAdapter`, `BrowserPdfAdapter`)
    residen en `src/core/print/` sin acceso a DB/repositorios; la gestión de `etiqueta_plantillas`,
    `impresoras_config` y cola `print_jobs` (`PRINT_JOB_SM` + lock por `impresora_id`) reside en
    `src/modules/base/services/`.

## 13. Arquitectura Modular y Propiedad de Dominios (`src/modules/`)
- **Regla 13 — Grafo Acíclico de Módulos (`ModuleRegistry`)**: Todo módulo/app en `src/modules/manifests.js`
  debe declarar su `requires` como DAG acíclico validado por `ModuleRegistry.validateGraph()`.
- **Regla 14 — Cero Ciclos Bidireccionales entre Módulos**: Prohibidas las dependencias circulares entre
  `src/modules/<mod>/services/` (`A ↔ B`); las integraciones cruzadas se resuelven mediante capas compartidas,
  providers en `defaultModuleRegistry` o eventos síncronos en `domainBus`.
- **Regla 15 — Propiedad de Modelos (`src/modules/<dominio>/models.js`)**: Las tablas se definen en el
  módulo dueño (`src/modules/<dominio>/models.js`); `src/db/models.js` actúa únicamente como agregador
  retrocompatible (`<= 120` líneas).
- **Regla 16 — Registro Único (`No Manual Central Wiring`)**: `src/routes/api.js` no debe importar `*Routes.js`
  ni `*PdfService.js` manualmente (despachar vía `routeRegistry.js`) y `public/app.js` no debe importar
  `*View.js` de dominio (registrar vía `public/modules/index.js`).
- **Regla 17 — Cambio de Empresa sin Datos Residuales**: el callback de cambio de empresa (`public/app.js`)
  debe limpiar el caché de GETs y recargar los formatos de la empresa activa (`/api/auth/me` +
  `setDecimalesConfig`) antes de remontar la vista; el selector debe pasar por `/api/auth/switch-empresa`.
- **Regla 18 — Handlers de Grilla Desestructurados**: `onCreateRow`/`onCellChange` reciben un objeto (`{ row,
  key, value, … }`); toda vista debe desestructurarlo (`async ({ row }) =>`), nunca un parámetro simple.

## 14. Optimización Declarativa, Documentación Viva y Tutoriales Continuos
- **Patrones declarativos y pipelines sobre `if/else` extensos**:
  - Preferir **tablas declarativas / mapas de políticas** (`ACL_RULES`, `StateMachine`, `viewEngine`,
    `routeRegistry`) y **pipelines de responsabilidad única** en lugar de cadenas largas de `if/else` o `switch`
    repetitivos.
  - Extraer componentes y helpers de dominio desde `public/lib/` o `public/lib/engine/` hacia su módulo dueño
    (`public/modules/<mod>/`), manteniendo en `public/lib/` únicamente infraestructura agnóstica y fuentes SSOT
    compartidas (`ssotConstants.js`, `jurisdicciones.js`, `comprobantesAr.js`).
- **Actualización constante de documentación**:
  - Todo cambio de arquitectura, flujo de negocio, regla fiscal/contable o variable de entorno (bloque
    comentado de `.env` que genera `env.js`) debe actualizar en el mismo cambio `DEVELOPMENT_RULES.md` y la
    documentación/planes afectados (`docs/`, `utils/`).
  - **Completados en formato changelog**: al cerrar un ítem del roadmap se agrega **una línea** a
    `docs/COMPLETADOS.md` (sección · qué se entregó · dónde verificarlo) y el ítem desaparece del roadmap (sin
    punteros). `docs/ROADMAP_Y_SPECS_PENDIENTES.md` conserva solo trabajo pendiente o parcial, renumerado en
    cada cierre.
- **Actualización permanente de tutoriales (`public/modules/<mod>/tour.js`)**:
  - Toda funcionalidad nueva, cambio de flujo operativo o modificación de pantalla relevante debe crear o
    actualizar el tutorial correspondiente dentro de su módulo, redactado para usuarios sin experiencia previa
    (*¿Para qué sirve?*, *Paso a paso* y *A tener en cuenta*), preservando las anclas estables
    `data-tour="..."`. Si el módulo no tiene tutorial (ej. Conversaciones), se crea uno mínimo en el mismo
    cambio y se registra en su `index.js`.
- **Calidad documental (criterios de revisión de todo cambio con superficie visible o contractual)**:
  - **Marco de 4 pilares** (toda pieza documental nueva se clasifica en uno y enlaza a las demás):
    *Tutoriales/Aprender* → `PRIMERA_IMPLEMENTACION.md` (puesta en marcha hasta la primera operación) + tours
    in-app `public/modules/<mod>/tour.js`; *Guías prácticas/Resolver* → `MANUAL.md` (tareas por módulo) e
    `INTEGRACIONES.md`/`PRODUCCION.md` (configuración y operación paso a paso); *Referencia/Consultar* →
    `API_PUBLICA.md` (contrato externo), `SPECS_TECNICAS.md` (endpoints/servicios/modelos) y `COMPONENTES.md`;
    *Explicación/Comprender* → `ARQUITECTURA.md`, `FLUJOS_FUNCIONALES.md` y este documento (decisiones y el
    porqué). El mapa vigente vive en `docs/README.md` y debe coincidir con `docs/_sidebar.md`.
  - **Una audiencia, una fuente**: usuario → `MANUAL.md` + tours; operación →
    `INTEGRACIONES.md`/`PRODUCCION.md`; negocio → `FLUJOS_FUNCIONALES.md`; contrato técnico →
    `SPECS_TECNICAS.md`/`ARQUITECTURA.md`; norma → este documento; histórico → `CAMBIOS.md`/`COMPLETADOS.md`;
    pendiente → `ROADMAP_Y_SPECS_PENDIENTES.md`. Prohibido duplicar el mismo contenido en dos documentos: se
    enlaza a la fuente.
  - **Mínimos obligatorios del repositorio** (si falta alguno, es deuda documental del cambio que lo detecta):
    README con qué hace el proyecto, qué problema resuelve y un **quickstart en menos de 5 minutos** hasta ver
    la aplicación andando; instalación con versiones y comandos exactos; al menos un **ejemplo copiable con
    entrada y salida esperada** en la guía de API; sección de **errores y límites** (códigos, mensajes, rate
    limits y cotas vigentes); **changelog** por versión con los cambios incompatibles rotulados «**Cambio
    incompatible:**»; y **licencia + contribución** enlazadas desde el README (`LICENSE`, `CONTRIBUTING.md`).
  - **Lenguaje por audiencia**: superficie de usuario sin jerga interna (nada de referencias internas, ids de
    servicios, nombres de tablas/columnas ni códigos de estado crudos en manuales y tours); documentación
    técnica con rutas, campos, servicios y referencias exactas y verificables contra el código de la misma rama.
  - **Explicación completa**: qué hace, paso a paso cuando hay carga de datos, un ejemplo concreto y **qué no
    hace** (límites, supuestos y casos borde). Nada de afirmar comportamientos no implementados ni de dejar
    huecos "se explica en otro lado" sin enlace.
  - **Sincronía obligatoria en el mismo commit**: pantalla nueva/cambiada → manual + tour; endpoint o contrato
    → `SPECS_TECNICAS.md` (+ `API_PUBLICA.md` si es externo); flujo → `FLUJOS_FUNCIONALES.md`. Verificación
    automática: `npm run check:docs` (diff contra HEAD/staged, con hook `.githooks/pre-commit` versionado —
    activación con `git config core.hooksPath .githooks`), el auditor modularizado en `scripts/audit/` (`node
    scripts/auditRules.mjs [--only N] [--changed] [--timing]`, con ratchet de warnings contra
    `scripts/audit-baseline.json`) y borrador de release notes desde los commits con `npm run release:notes`
    (nunca publica solo: se revisa antes de pegar en `CAMBIOS.md`); decisión/regla nueva → este documento;
    cierre de ítem → una línea en `COMPLETADOS.md` y baja del roadmap; cambios visibles por release →
    `CAMBIOS.md` (sección *Sin publicar* en `dev`, promovida al taggear).
  - **Forma escaneable y tono preciso**: títulos claros, listas y tablas para parámetros, bloques de código
    copiables; nada de párrafos eternos de relleno. Obligatorio/opcional/requerido se dice explícitamente (nunca
    "se puede" para algo que el código exige ni al revés), y los límites se enuncian con número (máximos,
    defaults, timeouts) verificado contra el código de la misma rama.
  - **Trazabilidad**: los documentos técnicos citan la fuente de verdad del código (servicio/ruta/registro
    SSOT) en vez de transcribir valores que pueden divergir; las capturas del manual llevan texto alternativo
    descriptivo y se regeneran cuando cambia la pantalla (`node scripts/capturasManual.mjs` contra la demo
    local, ver su encabezado).
- **Léxico accesible en la interfaz (Cero jerga técnica)**:
  - Todo título, subtítulo, etiqueta de campo, botón y descripción visible debe usar español cotidiano de
    negocio (ej. *"Frecuencia de consulta en minutos"* en vez de *"Intervalo Polling (min)"*, *"Campo de
    DNI/CUIT en la tienda"* en vez de *"Meta Key DNI/CUIT"*, *"Modo de prueba"* en vez de *"Modo Mock /
    Testing"*). Evitar anglicismos técnicos (`polling`, `mock`, `payload`, `cero exposición`, `Go-Live ISO`) y
    aclaraciones innecesarias entre paréntesis en etiquetas.
  - Los grupos de casillas (`.checkbox-group`) dentro de `.form-grid` deben ocupar el ancho completo
    (`grid-column: 1 / -1`) con separación uniforme en grilla responsive.

## 15. Migraciones de datos y backfills (`src/db/migrations.js`)
- **Tablas nuevas solo vía `MODELS`**: la creación de tablas la hace `schemaBuilder` desde el modelo del módulo
  dueño; prohibido `CREATE TABLE` manual en servicios o rutas. Si la tabla es transaccional/de integración,
  agregarla a `SCOPED_BY_EMPRESA_MODELS` (`src/db/models.js`).
- **Backfills idempotentes, guardados y registrados**: todo backfill corre en `runPostSchemaMigrations`
  (después de crear el esquema) como **paso** de `ejecutarPasoMigracion` (`src/db/migrations.js`): verifica que
  la tabla destino exista, es re-ejecutable sin duplicar (`ON CONFLICT(<claves únicas>) DO NOTHING` con target
  explícito, o `NOT EXISTS`) y queda registrado en `schema_migraciones` (qué paso corrió y cuándo, por base).
  Cada paso corre en su propia transacción/savepoint (`conTransaccion`): si falla, se revierte solo ese paso, se
  reporta con su id (`console.warn` + estado `fallida`) y el arranque sigue sin registrarlo (se reintenta la
  próxima vez). Nunca debe impedir el arranque ante datos históricos incompatibles (duplicados preexistentes,
  fuentes ausentes): se omite esa fuente (patrón `ensureNumeroUnicoIndexes` / `backfillVinculosProductoTienda`).
  Las inserciones masivas de un backfill van por `BaseRepository.insertMany` (lotes), no fila por fila.
- **Introspección por dialecto**: «qué columnas tiene esta tabla» y «existe esta tabla» se piden a
  `src/db/dialect.js` (`columnasDeTabla`/`existeTabla`/`listarTablas` vía `information_schema`) y el «ahora» SQL a `ahoraSql()`; prohibido sumar introspección fuera de ahí
  nuevos fuera de ahí. Los ids nuevos se obtienen con `RETURNING <pk declarada>`, nunca `lastInsertRowid` fuera
  de los fallbacks sin PK de la capa repositorio.
- **Por empresa**: cuando las tablas fuente son `scopedByEmpresa`, el backfill propaga `empresa_id` fila a
  fila; cuando son compartidas (`productos`, `contactos`, …), usa `COALESCE(empresa_id, 1)` y resuelve la
  tienda/cuenta principal de esa empresa (`es_default`) en vez de un id fijo global.
- **Protocolo expand–contract (obligatorio para todo cambio de schema)**: (1) **Expandir**: el modelo declara
  lo nuevo (`syncModelColumns` solo agrega; tablas nuevas conviven con las viejas) sin tocar lecturas; (2)
  **Backfill**: paso registrado en `runPostSchemaMigrations` (o paso nuevo `_vN` si toca
  `runSchemaDataMigrations`, nunca editar un paso ya registrado) que puebla lo nuevo desde lo viejo,
  idempotente; (3) **Contraer**: paso registrado **posterior** que recién ahí retira lo viejo
  (columna/tabla/escalar), solo cuando el código ya no lo lee. Nunca destructivo en el mismo paso que expande;
  antes de contraer, volver atrás es volver el código. Cada paso commitea solo con su test de regresión **sobre
  una base "vieja"** que verifica las tres fases (convivencia expand → backfill → contracción sin perder datos;
  patrón `tests/migrationsOldDb.test.js`), además del arranque completo en `withIsolatedDb`.
- **Gate de respaldo pre-migración**: al inicializar una conexión, `verificarGateRespaldo` bloquea el arranque
  en producción (o con `VAGNORA_REQUIRE_BACKUP_GATE=1`) si la base existente no tiene un restore drill `ok`
  dentro de la ventana (`VAGNORA_BACKUP_GATE_DIAS`, default 35). Bases nuevas y `DEMO_MODE` no se gatean;
  `VAGNORA_SKIP_BACKUP_GATE=1` es el bypass de emergencia documentado (queda en el log de arranque vía el error
  que no se lanzó — usar solo con respaldo manual confirmado).
- **Índices únicos nuevos**: declarar `UNIQUE` en el modelo desde el alta; si una DB histórica ya viola la
  unicidad, la migración omite el índice con aviso (nunca revienta el boot) y el servicio mantiene el
  pre-chequeo amable.

## 16. Vistas declarativas por metadata en el frontend (`mountEntityView`) — estándar único
- **La vista se define por metadata, no por HTML**: cada entidad declara su vista una sola vez como datos puros
  — campos (`name`, `label`, tipo/widget, relación, requerido, solo-lectura, condicionales), dominios de
  búsqueda/filtros, modos (lista, ficha, kanban, calendario, gráfico, hoja), agrupamientos, orden por defecto y
  acciones — y **un único motor declarativo** (`mountEntityView` en `public/lib/engine/viewEngine.js`, sobre
  `tableEngine`/`detailEngine`/`sheetEngine`/`viewsEngine`) la renderiza. El código de la vista aporta solo esa
  metadata, el datasource y callbacks de dominio puntuales; nunca estructura de página.
- **Una sola fuente de campos por entidad**: la misma lista de campos alimenta columnas de lista, campos de
  ficha, filtros y buscador (prohibido redeclarar el mismo campo en lista y en formulario con etiquetas/tipos
  distintos). Los metadatos de campos personalizados se suman a esa definición, no en paralelo.
- **Prohibido el HTML de página a mano**: nada de `<div class="page-header">`, toolbars, fetchs ni estados
  locales armados por vista fuera del motor. Toda pantalla nueva nace declarativa; las existentes migran módulo
  por módulo hasta que el estándar sea único (excepciones cerradas abajo). Forzado por auditoría: `Regla 8 -
  Vista Declarativa` en `auditRules.mjs` exige un motor (`mountPageView`, `mountViewSchema`, `mountDetailView`,
  `mountEntityView` o `mountGoogleSheet`) en toda vista no exenta y prohíbe el encabezado manual.
- **Renderer único, widgets registrables**: los tipos de campo/widget se resuelven en un solo render de campos
  compartido por lista, ficha y modal (su unificación fue la fase (d) del estándar de vistas); un widget nuevo
  se agrega una vez ahí, no por vista.
- **Modos = vistas alternativas; alta/edición = ruta de detalle**: el selector de modo (`renderViewSwitcher`)
  solo enumera vistas alternativas del mismo conjunto de datos (Lista, Kanban, Calendario, Gráfico, Mosaicos).
  Crear y editar son la **ruta de detalle** de la entidad (`/<entidad>/nuevo`, `/<entidad>/:id`, gateadas por el
  permiso de edición en el router), nunca un modo «Nuevo» dentro de la lista: la ruta da URL
  canónica/compartible, atrás/adelante natural y consistencia con el resto del ERP.
- **Estado de vista en la URL**: modo, búsqueda, filtros y orden viven en la query string
  (`history.replaceState`, claves declaradas en `stateKeys`); recargar o compartir el enlace restaura la vista.
  Helpers puros: `parseEntityUrlState`/`buildEntityUrlSearch`.
- **Errores de carga visibles**: si el datasource falla, la vista muestra el mensaje y un botón Reintentar
  (nunca pantalla en blanco ni `catch` silencioso).
- **Excepciones explícitas**: login/setup, portal público de firma y pantalla operativa POS quedan fuera de la
  definición por entidad (son superficies standalone, no ABM).
- **Migración progresiva**: se migra módulo por módulo (referencia: Contactos) empezando por la metadata única
  de campos; `mountViewSchema` queda como render interno de la ficha y `mountFormFields`/`showFormModal` como
  render interno de campos hasta su unificación en el motor (roadmap, estándar de vistas). Ninguna pantalla
  nueva puede nacer fuera del estándar, aunque sea provisoria.
- **Respiro en tarjetas**: ningún texto suelto (títulos/párrafos) hijo directo de `.card` sin padding lateral —
  lo cubre la regla global de `components.css`; las tarjetas con contenido propio usan `.card-header` +
  `.card-body` o el shell del motor.
- **Biblioteca de componentes**: antes de crear un componente se consulta `docs/COMPONENTES.md`; todo
  componente nuevo nace en `public/lib/engine/`/`public/styles/` con tokens (nunca estilos sueltos en la vista)
  y se cataloga en ese documento en el mismo cambio. Las tablas declaran `width`/`minWidth` por columna cuando
  el contenido lo amerita (el ancho arrastrado por el usuario, persistido por `tableKey`, siempre gana).

## 17. Flujo de trabajo con git: rama `dev`, commits por tema e integración a `main`
- **Rama de trabajo: `dev`**: todo el desarrollo cotidiano se hace sobre `dev`. `main` es solo la rama de
  integración/releases: nunca se desarrolla directo ahí (salvo un hotfix explícito, que igual respeta commits
  por tema y se integra de vuelta a `dev`).
- **Commits por tema**: un commit = un cambio determinado y revisable (una funcionalidad, un arreglo o un tema
  de documentación con sus tests). Prohibido mezclar módulos sin relación en el mismo commit; si un archivo
  compartido cruza dos temas, se stagea por hunks (`git add -p`) o va en el commit principal del tema que lo
  justifica.
- **Formato del mensaje**: `tipo(alcance): título` en español y sin acentos. Tipos habituales: `feat`, `fix`,
  `docs`, `chore`, `refactor`, `test`, `perf`. Alcance = módulo o dominio tocado (ej. `rrhh`, `produccion`,
  `canales`, `frontend`, `contabilidad`); título breve en imperativo (ej. `feat(rrhh): convenios CCT con escalas
  por vigencia integrados a nomina`). El hook `commit-msg` de `.githooks/` valida el formato, la ausencia de
  acentos en el asunto, el título en minúscula y un máximo de 100 caracteres; los merges y reverts automáticos
  de git quedan exentos.
- **Sin commits sin pedido**: no se commitea ni se pushea nada hasta que el usuario lo pida explícitamente. Al
  cerrar una tanda a pedido, se agrupa por tema, se reportan los hashes creados y el árbol queda limpio.
- **Cada commit queda verde**: antes de commitear se corre como mínimo la suite del alcance tocado más
  `auditRules` (y la suite completa + `audit:security` al cerrar una tanda grande). Cada paso de una transición
  de modelo commitea solo con su test de regresión.
- **Documentación en el mismo commit**: todo cambio funcional actualiza en su propio commit la documentación
  afectada (`FLUJOS_FUNCIONALES.md`, instructivos ES/EN, `COMPLETADOS.md` una línea por ítem cerrado, roadmap
  renumerando solo pendientes). Los estándares nuevos de desarrollo se escriben primero en este documento.
- **Integración y publicación (a pedido)**: al cerrar una tanda se integra `dev` → `main` (fast-forward cuando
  se puede; si `origin/main` avanzó, se mergea primero, nunca force-push), se mueve/crea el tag de versión
  (`vX.Y.Z`) sobre `main` y se pushean `main` + `dev` + tag.

## 18. Impresión PDF: constructor declarativo, rutas `/pdf` y snapshots

- **Una ruta por documento, con id en el path:** todo documento persistido se imprime con `GET
  /api/print/{recurso}/:id/pdf`, generado en el servidor desde la DB. Los reportes sobre una entidad llevan el
  id de esa entidad en el path (`libro-mayor/:cuentaId/pdf`, `cuenta-corriente/:contactoId/pdf`,
  `codigos-interno/:hojaId/pdf`) con los filtros secundarios por query; los reportes de período o de conjunto
  (balance, estado de resultados, existencias) usan `GET /api/print/{reporte}/pdf` porque no existe una fila que
  los represente: su identidad canónica es el período o el conjunto de filtros de la URL. Prohibido volver a los
  POST `/api/print/*-pdf` con el payload armado en pantalla; los legados se retiran por fase (del roadmap).
- **Un solo motor de construcción:** los servicios nuevos devuelven un spec declarativo
  (`core/print/declarative.js`: encabezado, contraparte y bloques de tabla, texto, sección, totales, nota
  fiscal, firmas) y el renderer aplica la plantilla con zonas reservadas. Prohibido dibujar con coordenadas
  sueltas en servicios nuevos: cada bloque mide su alto real y el cursor solo lo avanza el motor, así ningún
  bloque pisa al siguiente, al código de barras ni al pie sellado. El constructor de bajo nivel
  (`pdfBuilder.js`) queda como renderer de primitivas.
- **Snapshot al confirmar:** todo documento que se confirma guarda `snapshot_json` con los campos que imprime
  (emisor, contraparte, líneas, impuestos, totales y datos fiscales) y nunca se actualiza; el PDF se genera on
  the fly desde ese snapshot. Sin snapshot (borrador o histórico previo) se imprime desde los datos vivos, con
  relleno perezoso en la primera impresión de un confirmado. La marca ANULADO es dinámica: se evalúa con el
  estado actual del registro y se estampa al final del documento.
- **Letra fiscal única:** la resuelve `resolverLetraFiscal` para venta, compra, remito y ticket. Oficial solo
  con CAE/CAI vigente y letra válida (A/B/C/M/E con su código por clase); todo lo demás es X con código 099 y la
  leyenda «DOCUMENTO NO VÁLIDO COMO FACTURA». La discriminación de IVA en totales aplica solo con letra A/M.
- **Código de barras declarativo:** campo del spec, renderizado en la zona reservada del pie con el payload
  legible debajo. Payload único buscable por documento (prefijo de tipo, CUIT emisor —en compras el del
  proveedor—, punto de venta, número y fecha) o formato AFIP con CAE; el escaneo global lo reconoce junto al EAN
  legado.
- **Frontend:** un solo motor abre rutas en pestaña nueva (`printClient`), sin blob, sin visor y sin
  formularios POST. Todo PDF responde `application/pdf` inline.
- **Código muerto:** `npm run audit:code` falla si aparece un archivo JS sin importadores en todo el repo
  (imports dinámicos incluidos). Un endpoint o servicio legacy solo se borra cuando sus callers llegan a cero,
  al cerrar su fase de migración.

## 19. Estándares y Criterios UI/UX Mobile (`public/styles/responsive.css`)

Toda pantalla, motor UI y estilo nuevo debe cumplir estos criterios en viewports móviles (`360×800` Android,
`390×844` iPhone y `<= 768px` tablet vertical):

- **Breakpoints únicos:** usar `<= 1100px` (formularios 2→1 col), `<= 960px` (drawer mobile y layouts
  partidos), `<= 768px` (topbar compacta y tablas), `<= 640px` (KPIs 2 cols, botones de header, dropdowns
  anclados al viewport) y `<= 480px` (filtros 1 col). Evitar breakpoints sueltos (como `767px`).
- **Cero overrides destructivos sobre clases base:** prohibido poner `padding: 0` genérico sobre `.card`,
  `.card-body`, `.btn` o `.modal` en `responsive.css`, ya que pisa variantes definidas antes en la cascada
  (`.dash-filter-card`, `.api-docs-index`, `.api-docs-detail`). Todo `display: none` en `responsive.css` sobre
  clases compartidas (como `.kpi-card`) debe ir scopeado a su contenedor (`.topbar.kpi-card`).
- **Topbar sin superposiciones:** en `<= 768px`, la barra superior muestra solo controles esenciales (`☰`,
  selector de empresa compacto, notificaciones, búsqueda global y usuario). Las herramientas de escritorio
  (módulos en línea, escáner físico, tutoriales, toggle de tema) se ocultan o viven dentro del drawer/menú de
  usuario.
- **Drawer mobile limpio:** el drawer (`.sidebar`) lleva el logo enlazado a `/` arriba; no duplicar el buscador
  global dentro del drawer cuando ya está accesible en la topbar.
- **KPIs y grillas sin huérfanos:** en `<= 640px`, `.summary-cards`, `.ve-detail-kpis` y `.kv-grid` van en **2
  columnas** (`repeat(2, minmax(0, 1fr))`) con `overflow-wrap: anywhere` y `font-variant-numeric: tabular-nums`.
  Si la cantidad de ítems es impar, el último ocupa todo el ancho (`:last-child:nth-child(odd) { grid-column: 1
  / -1; }`).
- **Jerarquía de acciones en headers:** en `<= 640px`, en `.page-header.actions` el botón primario
  (`.btn-primary`) sube arriba a ancho completo (`order: -1; flex: 1 1 100%;`) y los secundarios se reparten
  parejo debajo.
- **Entradas táctiles y prevención de zoom iOS:** todo `input`, `select` y `textarea` (incluidos `date` y
  `month`) debe tener `font-size >= 16px` (`max(16px, var(--fs-md))`) en mobile. En `@media (pointer: coarse)`,
  los controles interactivos (`.btn-sm`, `.btn-icon`) mantienen mínimo `36×36px` (ideal `44×44px` en pantallas
  operativas).
- **Paneles flotantes y modales acotados al viewport:** todo dropdown, panel de notificaciones/escaneo o menú
  `position: fixed` en `<= 640px` debe usar `left: 8px; right: 8px; width: auto; max-width: none; max-height:
  calc(100dvh - 72px); overflow-y: auto;`.
- **Flex y scroll horizontal controlado:** prohibido usar `flex: 1 1 0` en un `textarea` o campo de texto que
  comparta fila con botones de toolbar en mobile (primero toolbar en `width: 100%`, luego input a ancho
  completo). Las tablas anchas van siempre dentro de `.table-wrap` con `overflow-x: auto` y columnas sticky `<=
  130px`.
- **Pantallas de chat / alta densidad:** ocultar `.page-header` si resta espacio crítico al contenido en `<=
  768px`, permitir wrap en headers de acciones y priorizar navegación lista ↔ detalle en mobile en lugar de
  apilar ambos paneles.
- **Sin vacío inferior ni doble scroll:** evitar sumar `padding-bottom` grandes simultáneamente en
  `.container`, `.main-content` y `#app-view::after` en mobile.

## 20. Criterios de evolución: plataforma, calidad y escala (orden por valor/esfuerzo)

Además de lo asentado en (SSOT por modelos, `BaseRepository`/`QueryBuilder` obligatorio, SOLID/POO con DIP y
servicios *stateless*, eventos de dominio + máquinas de estado, transacciones atómicas, ACL declarativa y
`cryptoVault`, vistas declarativas por metadata, tokens/mobile en UI, PDF por snapshot y auditorías
bloqueantes), toda funcionalidad nueva debe evaluarse contra estos criterios. Se adoptan en este orden de
prioridad:

| Criterio | Regla para código nuevo | Primer paso |
|---|---|---|
| **Integridad contable en DB (no negociable)** | La corrección contable se garantiza en la base, no solo en el servicio | Checks/triggers Debe=Haber, candado total de períodos cerrados, hash-chain de asientos confirmados con campos blindados por trigger, arrastre saldo-inicial=cierre-anterior verificado e invariantes contables en CI; aserciones de saldo declarativas en runtime cableadas al estado operativo/`sistema.alerta`, diario en texto legible exportable con su cadena, recurrentes por plantilla, valuación de stock recepción/CMV contra Bienes de Cambio y revalúo ME con la serie de cotizaciones (cruza Fase 2b); lo normativo habilitable va por empresa; operaciones delicadas con re-autenticación por contraseña (`requirePasswordConfirmation`: anular ventas/compras/cobros/pagos/liquidaciones, eliminar ventas, cerrar/reabrir meses y ejercicios, aplicar plantilla de cuentas, amortizar/dar de baja activos, restaurar respaldos, resetear 2FA ajeno y todo lo ya cubierto —credenciales, API Keys, webhooks, certificados ARCA—), con prompt automático en `api.js` y rate-limit de intentos; excepción deliberada: la **descarga** de respaldos no lleva step-up (baja por navegación, sin header posible) — en el contexto local-first mono-operador se acepta el riesgo residual compensado con permiso `sistema.config` + registro de acceso de cada descarga (`descarga_respaldo`); rever si hay hosting multi-usuario expuesto) |
|---|---|---|
| **SSO (OIDC/SAML) — diferido** | No implementar hasta que exista hosting multi-empresa o un cliente corporativo con IdP propio que lo exija | Hoy: usuarios locales + TOTP obligatorio para administradores + re-autenticación por contraseña + API Keys. Gatillos para reevaluar: venta SaaS multi-tenant, directorio corporativo (Google Workspace/Microsoft 365) o auditoría de compliance que lo exija. Si se hace: OIDC con mapeo de grupos→permisos finos existentes, provisión JIT acotada y baja de cuentas por IdP; nunca reemplazar la re-autenticación de operaciones delicadas |
| **Tests sobre la capa ORM** | Los tests ejercitan servicios/repos/`QueryBuilder` (la misma capa que producción), no SQL crudo contra la conexión | Excepciones cerradas y justificadas: fixtures DDL en memoria, simulación de bases legadas pre-modelo (`ALTER`/`INSERT` legacy), verificación de integridad a nivel archivo/DB (`PRAGMA` vía `dialect.js`, corrupción de archivos). La integridad contable se verifica por la misma capa ORM (los triggers de viven en la DB y disparan igual vía `BaseRepository`); no hay tests con `prepare` fuera del nombre del test de arquitectura. Plan de migración en roadmap |
| **Observabilidad con SLO** | Nada «anda»: debe cumplir. Salud, colas y umbrales visibles y alertables | Extender `queryStats`/`DB_SLOW_QUERY_MS` y el estado del worker: atraso por cola + alertas por umbral a Slack |
| **Presupuesto de rendimiento por pantalla** | Ninguna pantalla crece con llamadas ni N+1 sin medir | Presupuesto de consultas por ruta medido con `queryStats` (el router etiqueta cada ejecución con `METODO patron` vía ALS y `worker-status` expone el top por ruta); puerta en CI para listados calientes, arranca con `listVentas` paginado |
| **Idempotencia y concurrencia optimista** | Todo reintento (integraciones, POS offline, workers) es seguro sin duplicar | `createIfAbsent` en `BaseRepository` (atómico con `ON CONFLICT` si hay `UNIQUE` declarada) + clave `client_tx_id` del POS; `version` optimista en ventas/compras/cobros/pagos con 409 al pisarse dos ediciones |
| **Puertos y adaptadores (hexagonal)** | Cambiar un proveedor externo no toca servicios de dominio | Formalizar `ProveedorMail`, `ProveedorSms`, `AlmacenamientoBackups` y `FacturacionFiscal` como interfaces con mocks de contrato en tests |
| **Migraciones versionadas expand–contract** | Bases vivas sin downtime ni rollback imposible | Registro por paso en `schema_migraciones` por base (la versión de la base es el conjunto de pasos aplicados; `versionEsquema()`); `syncModelColumns` solo agrega (expand permanente) y toda contracción es un paso registrado posterior con su test sobre base vieja (protocolo). Gate de respaldo: en producción el arranque se niega a migrar una base existente sin restore drill verificado reciente (`verificarGateRespaldo`) |
| **Núcleo funcional puro para cálculos** | Impuestos, costos, redondeos y comisiones se testean sin DB | Cálculo puro con dependencias inyectadas y tests de propiedades/invariantes en `tests/pureCalculations.test.js`: totales de documento (`catalogoImpuestos`), margen consolidado (`calcularMargenConsolidado`, el servicio solo lee filas), comisiones (`calcularBaseYComision` + `prorratearComisionPorCobro`) y totales POS con redondeo de vuelto (`posTotales.js`, ya puro compartido front/back); sigue la depreciación cuando se haga activos fijos completo |
| **Privacidad y retención de datos (Ley 25.326)** | Todo dato personal tiene ciclo de vida completo | Clasificación de datos personales, retención/purga programada (hoy solo logs) y exportación/borrado por titular |
| **Offline-first con resolución de conflictos** | Sedes con internet inestable siguen operando | Generalizar la cola offline del POS a ventas de campo, con reglas de conflicto explícitas y visibles (nunca sobrescritura silenciosa) |
| **Accesibilidad WCAG** | Mobile y ARIA sueltos no alcanzan: estándar medible | Checklist en `ui:audit`: foco visible global, `outline:none` sin reemplazo (excepciones justificadas en el script), `img` sin `alt`, trap de foco + Esc + restauración en `modalEngine` y contraste calculado de tokens |
| **Feature flags + release gradual** | Activar por cliente/empresa sin deploy | Extender `featureFlagsService` al rollout de funciones nuevas y de migraciones riesgosas |
| **Proyecciones de lectura (CQRS-lite)** | Los reportes pesados no pelean con el modelo transaccional | Materializar proyecciones (stock, costos, flujo) alimentadas por eventos de dominio; **no** event sourcing completo |

**Evitar de momento:** event sourcing total, microservicios y un ORM externo. La capa
`BaseRepository`/`QueryBuilder` profundizada (dialecto central `src/db/dialect.js`) es el camino validado por el
spike del del roadmap; el crecimiento se hace profundizándola, no reemplazándola.

### Estado Beta y criterios de salida a 1.0

El proyecto se declara **Beta** (badge y nota del README siempre con la versión del último tag; al publicar una
release se actualizan juntos `package.json`, badge y nota, nunca por separado). Beta significa:

- El núcleo productivo (ventas, compras, stock, producción, tesorería, contabilidad y facturación) es estable y
  usable en una PyME local-first; la suite completa pasa en verde en cada release y las invariantes están en CI.
- Los esquemas pueden evolucionar: todo cambio incompatible se rotula **«Cambio incompatible:»** en
  `docs/CAMBIOS.md` (sección *Sin publicar* en `dev`) y la migración automática cubre bases existentes.
- Las features condicionales del roadmap se etiquetan como tales; nada condicional bloquea una release Beta.

**Bloqueantes para declarar la 1.0** (todos deben cumplirse):

1.  **Homologación ARCA real en producción** (del roadmap): emisión validada end-to-end con el
   certificado/entorno reales del operador, no solo homologación de pruebas.
2.  **Migraciones versionadas expand–contract**: registro por paso en `schema_migraciones` por base (pre-schema
   incluidos), protocolo expand–contract con test sobre base vieja y gate de respaldo verificado antes de migrar
   en producción.
3.  **Operación probada en cliente real**: drills de restore corriendo en la instalación de un cliente, con el
   runbook de `docs/SEGURIDAD_OPERATIVA.md` ejercitado al menos una vez.
4.  **Congelamiento blando de esquemas**: a partir de la 1.0, todo cambio de esquema incompatible requiere nota
   de release explícita y ventana de migración documentada (el criterio de rotulado ya aplica desde Beta).

## 21. Verificación de las reglas (mapa de enforcement)

Cada sección declara cómo se verifica; lo que no tiene verificación automática ni test queda explícito como revisión manual para que nadie asuma que está cubierto:

| Sección | Verificación |
|---|---|
| 1. SSOT | Auditoría: literales de estado/tipos y registros SSOT; tests `stateMachines` |
| 2. ORM Obligatorio | Auditoría: ORM y tests sobre la capa ORM |
| 3. SOLID y DRY | Auditoría: POO y stateless en servicios |
| 4. Modularización | Auditoría: DAG de módulos, cero ciclos entre servicios; tamaños de archivo como recomendación no bloqueante (Regla 29) |
| 5. Seed e Inicialización | Auditoría: SSOT territorial (excepción del seed); test `seed` |
| 6. Verificación Obligatoria | Proceso: `npm run check` antes de cerrar tandas |
| 7. Vistas de Detalle | Auditoría: frontend y consistencia visual |
| 8. Frontend | Auditoría: UI, CSS, handlers de grilla, cambio de empresa y módulos ES |
| 9. Motores de Importación | Auditoría: importación segura (transacciones, N+1, CSV/JSON) |
| 10. Integraciones Externas | Auditoría: desacoplamiento; tests de integraciones |
| 11. Motor de Impresión | Auditoría: POO de generadores PDF |
| 12. Multiempresa, POS, Etiquetas y Spool | Tests por módulo; auditoría: prefijos lazy (carga fría) |
| 13. Arquitectura Modular | Auditoría: propiedad de modelos (agregador acotado) y DAG |
| 14. Calidad Documental | Auditoría: numeración, links, imágenes, tours, tablas en SPECS y cero referencias al roadmap; `npm run check:docs` en pre-commit |
| 15. Migraciones | Tests sobre base vieja (`migrationsOldDb`); gate de respaldo en runtime |
| 16. Vistas declarativas | Auditoría: ratchet declarativo (vista débil fuera de la lista blanca = error) |
| 17. Flujo con git | Proceso (hook pre-commit: auditorías + sincronía documental; hook commit-msg: formato del mensaje) |
| 18. Impresión PDF | Auditoría: prohibición de `window.print()` e inventario legacy |
| 19. UI/UX Mobile | Auditoría: higiene mobile en CSS |
| 20. Criterios de evolución | Proceso (roadmap): sin enforcement automático a propósito |
| 21. Esta tabla | Auditoría: trazabilidad de secciones sin referencia en auditores ni tests (warning con la lista de deuda) |

