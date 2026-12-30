# Arquitectura Técnica — Vagnora ERP (`vagnora-erp`)

> Las reglas normativas de diseño, POO, ORM, ACID y seguridad viven exclusivamente en [`DEVELOPMENT_RULES.md`](DEVELOPMENT_RULES.md). Este documento describe la arquitectura estructural y el flujo de ejecución del sistema.

---

## 1. Arquitectura en Capas (Backend)

El servidor HTTP nativo (`server.js`) recibe cada request, aplica cabeceras de seguridad, valida el host (`isAllowedHost`), resuelve la base activa desde la cookie firmada `calc_db` (archivo `.sqlite` o base Postgres `PG_DB_PREFIX + nombre`, según `DB_DRIVER`) y ejecuta el pipeline completo dentro de un contexto `AsyncLocalStorage` (`runWithDatabase`).

```mermaid
flowchart TD
    REQ["Request HTTP /api/*"] --> SEC["server.js + middlewares/security.js<br/>Headers, Host, Log"]
    SEC --> ALS["db/connection.js<br/>resolveRequestDatabase + runWithDatabase (ALS)"]
    ALS --> API["routes/api.js<br/>handleDbRoutes, Sesion (calc_sid), RBAC por prefijo"]
    API --> RT["routes/*Routes.js<br/>Parseo JSON/PDF y respuesta"]
    RT --> SVC["services/<dominio>/*Service.js<br/>Clases POO + Facade + Helpers"]
    SVC --> SM["core/stateMachine.js<br/>Validacion declarativa de transiciones"]
    SVC --> BUS["core/eventBus.js (domainBus)<br/>Listeners sincronos por prioridad"]
    SVC --> REPO["core/BaseRepository.js + QueryBuilder.js<br/>Validacion SSOT + SAVEPOINT re-entrante"]
    BUS --> REPO
    REPO --> DB[("node:sqlite (WAL)<br/>./db/<nombre>.sqlite")]
```

### Responsabilidad por directorio (`src/`)

| Carpeta / Archivo | Rol arquitectónico |
|---|---|
| `server.js` | Servidor `node:http`, estáticos SPA desde `public/`, logging HTTP (`hrtime`), arranque de workers (`startWooPollingWorker`, `startMeliPollingWorker`) y `shutdown` ordenado |
| `src/config/env.js` | Carga `.env` y expone `ENV` |
| `src/middlewares/security.js` | Cabeceras de seguridad HTTP, resolución de IP y rate limiting |
| `src/core/` | `BaseRepository.js` (CRUD tipado, auditoría, `SAVEPOINT`), `QueryBuilder.js` (SQL parametrizado con whitelisting), `schemaBuilder.js` (DDL desde `MODELS`), `stateMachine.js`, `eventBus.js`, `moduleRegistry.js`, `logger.js` y `print/` (`BasePrintDocument`, `pdfBuilder`, `PdfTheme`) |
| `src/db/` | `models.js` (agregador de `src/modules/*/models.js`), `schema.js` + `migrations.js` (migración idempotente al abrir base), `seed.js` (`seedBase` vs `seedDemo`), `connection.js` (pool por archivo o fachada PG sobre worker + `AsyncLocalStorage`, aislado en `os.tmpdir()` en tests); con `DB_DRIVER=pg` la misma capa repo corre sobre `pgFacade.js`/`pgWorker.mjs` (una base PG por cliente) sin cambiar los call sites |
| `src/routes/` | `api.js` (pipeline HTTP, gate de módulos activos, REST API `/api/v1/*` con API Keys y booleanos nativos) y `http.js` (`json`, `parseBody`, `parsePaginationParams`, `serializeApiBooleans`, `handlePdfPrint`) |
| `src/modules/` | Arquitectura **Monolito Modular Vertical**: cada dominio (`base`, `contactos`, `inventario`, `tesoreria`, `contabilidad`, `compras`, `ventas`, `mrp`, `afip`, `rrhh`, `pos`, `crm`, `etiquetas`, `proyectos`, `woocommerce`, `mercadolibre`, `mercadopago`, etc.) agrupa `models.js`, `services/`, `routes/`, `print/` e `index.js`, orquestados por `manifests.js`, `ModuleRegistry` (DAG 18 módulos), `routeRegistry.js` y `domainEvents.js` |

---

## 2. Ciclo de Vida Transaccional y Eventos (`SAVEPOINT` + `domainBus`)

Todas las operaciones compuestas corren bajo `BEGIN IMMEDIATE` en `BaseRepository.transaction()`. Si un listener de `domainBus` o helper interno invoca otra transacción, `BaseRepository` detecta `this.db.isTransaction === true` y abre un `SAVEPOINT` re-entrante. Cualquier excepción revierte todo atómicamente. Las integraciones externas salientes (WooCommerce, Mercado Libre) se ejecutan post-commit vía `setImmediate` + `runWithDatabase(dbName,...)`.

```mermaid
sequenceDiagram
    participant R as Ruta HTTP
    participant S as Servicio POO (ej. VentaService)
    participant B as domainBus
    participant L as Listener (domainEvents.js)
    participant DB as BaseRepository / SQLite (WAL)

    R->>S: createVenta(payload, user)
    S->>DB: repo.transaction() -> BEGIN IMMEDIATE
    S->>DB: validar y persistir cabecera + lineas
    S->>B: domainBus.emit("venta.confirmada", ctx)
    B->>L: ejecutar listeners sincronos (priority 20 -> 10)
    L->>DB: repo.transaction() -> SAVEPOINT sp_xxx
    alt Exito en todos los listeners
        DB-->>L: RELEASE SAVEPOINT sp_xxx
        L-->>B: ok
        B-->>S: ok
        S->>DB: COMMIT
        opt Sincronizacion externa no bloqueante
            B--)DB: setImmediate(runWithDatabase -> syncStock)
        end
        S-->>R: 201 Created
    else Falla cualquier paso o listener
        DB-->>L: ROLLBACK TO SAVEPOINT sp_xxx
        L-->>B: lanza Error (fail-fast)
        B-->>S: propaga Error
        S->>DB: ROLLBACK completo
        S-->>R: 400 / 500 (cero cambios persistidos)
    end
```

---

## 3. Arquitectura Frontend SPA (`public/`)

El frontend es una Single Page Application en **Vanilla ESM** sin bundler ni framework externo.

### Shell, Navegación y Ciclo de Vida
- **`public/index.html` + `public/app.js`**: montan la navbar horizontal (`public/lib/appShell.js`: selector de módulo con sus pantallas/dropdowns a la derecha, logo centrado y extremo derecho `[empresa] [escaneo] [buscar] [tutoriales] [usuario]` solo íconos; `NAV_GROUPS` define secciones filtradas por `perm` y módulos activos; el drawer lateral vertical queda solo en móvil ≤960px) y delegan el registro de módulos y rutas a `public/modules/index.js` (`registerFrontendModules`).
- **Módulos Frontend (`public/modules/<mod>/`)**: cada módulo agrupa `views/`, `components/` / `print/`, `tour.js` (guías paso a paso para principiantes) e `index.js`.
- **`public/router.js`**: resuelve rutas SPA y expone `registerRouteUnmount(fn)` para ejecutar limpieza de listeners/timers al navegar fuera de una vista, además de re-observar selects mejorados (`enhanceAllSelects`, `observeSelects`).
- **Impresión**: toda salida imprimible llama a `/api/print/*-pdf` mediante `openPdfFromEndpoint` (`public/lib/printClient.js`, sin ventanas `about:blank`).

### Motores Declarativos (`public/lib/engine/`, exportados desde `index.js`)

| Motor | Archivo | Responsabilidad |
|---|---|---|
| Tablas | `tableEngine.js` | Listados con paginación, ordenamiento, columnas configurables (`localStorage`), selección múltiple, acciones masivas, CSV y agrupamiento jerárquico (`groupBy`) |
| Grilla Editable | `sheetEngine.js` | Tabla tipo hoja de cálculo (`renderSpreadsheetTable`) con edición inline, navegación por teclado y pegado TSV |
| Ficha ERP | `detailEngine.js` | Vista de detalle (`mountDetailView`) con breadcrumb, statusbar + stepper, smart buttons, tabs con memoria por ruta y sidebar |
| Layout de Página | `layoutEngine.js` | `mountPageView`, `renderKpiStrip`, `renderFilterBar`, `renderViewSwitcher` |
| Vistas Alternativas | `viewsEngine.js` | `renderKanbanBoard` (drag & drop), `renderGanttChart`, `renderGroupedList`, `renderHierarchyTree` |
| Modales | `modalEngine.js` | Único sistema de diálogos (`createModal`, `showAlertModal`, `showConfirmModal`, `showPromptModal`, `showFormModal`) |
| Formularios | `formEngine.js` | `mountFormFields` declarativo |
| Matrices, Gráficos y Tours | `matrixEngine.js`, `chartEngine.js`, `tourEngine.js` | `renderMatrixTable` (flujo de stock), `renderComboFlowChart` y Centro de Tutoriales / recorridos guiados (`localStorage`) |

### Arquitectura CSS Modular (`public/styles/`)

`public/styles.css` importa hojas modulares ordenadas por especificidad:
1. `tokens.css` — Variables de diseño (colores, tipografía, espaciados, radios, sombras).
2. `layout.css` — Estructura del shell, sidebar y contenedores principales.
3. `components.css` — Botones, badges, tarjetas, inputs y dropdowns.
4. `engines.css` — Estilos dedicados a `tableEngine`, `detailEngine`, `sheetEngine`, `modalEngine` y `viewsEngine`.
5. `views.css` — Ajustes específicos de pantallas.
6. `utilities.css` — Clases utilitarias (`mb-sm`, alineaciones, etc.).
7. `responsive.css` — Breakpoints móviles y tablet.

---

## 4. Módulos Transversales Recientes (SSOT, Shortcuts, POS, Etiquetas y Spool)

- **SSOT Compartido (`public/lib/ssotConstants.js`)**: diccionarios puros (`ESTADOS_*`, `CLASES_DOCUMENTO`, `DOMINIOS_COMERCIALES`, `TIPOS_*`, `CONDICIONES_IVA`, `CARACTERES_DOCUMENTO`, etc.) consumidos tanto por `public/modules/**` como por el backend vía re-export en `src/core/stateMachine.js`.
- **Atajos de Teclado (`public/lib/shortcuts.js`)**: registro centralizado con limpieza automática por ruta en `public/router.js`, prioridad sobre modales/paleta (`Ctrl+K`) y soporte declarativo `data-shortcut="..."`.
- **Punto de Venta (`src/modules/pos/services/posService.js` + `public/modules/pos/views/posView.js`)**: sesiones de caja (`caja_sesiones`, `caja_movimientos`, `CAJA_SESION_SM`), búsqueda por código de barras/SKU, cobro multipago atómico y ticket `ticket80`.
- **Etiquetas y Spool (`src/modules/etiquetas/print/labelExporters.js`, `printerAdapters.js` + `src/modules/etiquetas/services/labelService.js`, `printSpoolService.js`)**: exportadores puros ZPL, TSPL y PDF (`BasePrintDocument`) compatibles con `utils/btw`, presets con/sin precio, listas de precios, entidades `ubicacion`, `stock_quant`, `venta` y `activo_fijo`, adaptadores TCP/IP (9100), Windows RAW (`winspool.Drv`) y navegador, y cola persistente `print_jobs` (`PRINT_JOB_SM`).
- **Lector de Barras y Tareas Contextuales (`public/lib/barcodeScanner.js`, `public/modules/base/components/contextTasksTab.js`)**: captura unificada HID/input con generación EAN-13 e impresión rápida, y pestaña automática de tareas vinculadas (`referencia_tipo`/`referencia_id`) en `mountDetailView`.
- **CRM Omnicanal, Comunicaciones, Analíticas y Comisiones (`src/modules/crm/services/`, `src/modules/ventas/services/comisionService.js`)**:
  - `CrmPipelineService` (`OPORTUNIDAD_SM`), motivos de pérdida y lista de espera automática por reposición de stock.
  - Integraciones y canales (Telegram, WhatsApp/Meta, Mercado Libre, WooCommerce, Mercado Pago, Slack, AFIP y correo): credenciales cifradas con `cryptoVault`, despacho por el worker compartido `dispatchWorkerService` y configuración operativa en [`INTEGRACIONES.md`](INTEGRACIONES.md).
  - `CrmAnalyticsService` (embudo, Pareto de pérdidas, ventas por canal, RFM y campañas de reactivación).
  - `ComisionService` (`COMISION_SM`), vínculo unificado `Contacto ↔ Usuario ↔ Empleado`, cálculo por producto/categoría y liquidación dual a Nómina o Proveedores.
- **Migraciones versionadas expand–contract (`src/db/migrations.js` + `src/db/schema.js`)**: el DDL sale de los modelos declarativos y solo agrega columnas/tablas (expand permanente); toda transformación de datos es un **paso registrado** en `schema_migraciones` por base (`ejecutarPasoMigracion`, atómico por savepoint, reintento al arrancar siguiente si falla), incluidos los pasos pre-schema. La versión de una base es el conjunto de pasos aplicados (`versionEsquema()`). Contraer (retirar lo viejo) es siempre un paso posterior separado, con test sobre base vieja. En producción el arranque se niega a migrar una base existente sin restore drill verificado reciente (`verificarGateRespaldo`).
- **Canales multi-empresa con ingesta única (`wooService`)**: la tienda global separa conexión física (compartida, con polling/webhook únicos) del perfil por empresa (que emite con su propio contexto ALS: misma maquinaria de procesamiento, otro tenant). El crudo vive una sola vez (`woo_pedidos_globales`) y el puente por empresa (`woo_pedido_empresas`) referencia venta/cobro; el despacho respeta el gate de gateway/estado de cada perfil y la validación de solapes impide que dos perfiles activos cubran el mismo gateway o publiquen el mismo eje en la tienda física.
- **Adjuntos con pipeline (versionado + texto + links)**: el archivo vigente y sus versiones históricas conviven (`adjunto_versiones`, snapshot append-only al reemplazar/restaurar); un job del worker extrae texto liviano (PDF/txt/docx, sin OCR, con topes) a `texto_extraido` para búsqueda por contenido sin cargar el texto en los listados; y el link compartido reusa la infraestructura de tokens del portal (`portal_enlaces`, entidad `adjunto`) con expiración, revocación y conteo de accesos.
- **Cobertura de Arquitectura:** 117 servicios POO+DI (`0` pendientes procedurales en `scripts/auditRules.mjs`), 24 módulos DAG (0 ciclos) y suite `node --test` (ver `npm test`).
