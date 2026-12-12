# Completados — Changelog de especificaciones cerradas

> Una línea por ítem: qué se entregó y dónde verificarlo (código/tests/commits). El detalle de diseño original queda en el historial git del roadmap.
> **Convención:** al cerrar un ítem del roadmap se agrega su línea acá y el ítem deja de existir en el roadmap (sin punteros). Las referencias §N de este changelog usan la numeración vigente al momento del cierre (renumerado el 2026-12-12).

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
