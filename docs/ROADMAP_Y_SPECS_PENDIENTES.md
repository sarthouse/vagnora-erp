# Roadmap y Especificaciones Técnicas Pendientes — Vanguard Production

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> **Nota de auditoría:** Funcionalidades que figuraban como pendientes en documentación anterior —como el **asiento automático de CMV** (`entrega_venta.confirmada:cmv`) y la **sincronización bidireccional WooCommerce / Mercado Libre**— ya se encuentran implementadas y cubiertas en `src/services/domainEvents.js` y `tests/`.

### Completados Recientes
- **Módulo Mercado Pago (extracto y pagos espejo):** portado desde `utils/mp-reportes` al ERP como módulo propio (`src/modules/mercadopago/` + `public/modules/mercadopago/`): descarga de `settlement_report` con espera de generación, pagos desde `payments/search` con desglose de comisiones/costo de cuotas/impuestos, clasificación por rubro (`RUBROS_MP` SSOT), espejos idempotentes `mp_movimientos`/`mp_pagos` **multi-cuenta** (`mp_config.es_default` + `cuenta_id` en espejos/logs, selector y alta de cuentas en la UI, igual que las multi-tiendas de Woo/MeLi), corte histórico, modo `dryRun`, importación de CSV ya generados, resumen y tutorial. Sin crear ventas/cobros/asientos (conciliación contra Tesorería pendiente como fase siguiente). Cubierto en `tests/mp.test.js` con API simulada inyectada. **Fase 1 conciliación:** el extracto mensual `YYYYMM.csv` (de `utils/resumen-cuenta`) se importa a `extracto_movimientos` de la cuenta MP vinculada con validación de totales/cadena de saldos, continuidad entre meses y deduplicación; **Cobro nativo:** `CobrosService` ahora soporta retenciones sufridas y cargos extra (espejo de `PagosService`); el módulo MP sugiere venta por orden ML/referencia exacta/monto-fecha, vincula pagos ya cobrados por ML sin duplicar y crea el cobro de tienda propia (neto a la cuenta MP, percepciones a 1.1.05, comisiones/cuotas/envío a la transitoria 1.1.09, servicios digitales a 5.2.05), automático solo con coincidencia exacta única si `auto_crear_cobros` está activo. **Factura mensual, Fase 2 y Fase 3:** la factura de servicios (MP/Meli/envíos/publicidad/software) se carga como compra al proveedor con IVA crédito y se cancela contra la transitoria 1.1.09 y la cuenta MP; las constancias SIRTAC se aplican sobre `cobro_retenciones`. El detalle `.xlsx/.csv` de transacciones enriquece `mp_movimientos` (emisor/pagador/marca/canal) y sirve de backfill histórico. Cada extracto mensual persiste su cierre en `mp_resumenes_mensuales` (comparado contra el saldo contable al cierre) y las liquidaciones se concilian agrupadas contra la suma de netos de pagos ya cobrados liberados ese día. Botones por pedido «Crear venta» también en WooCommerce y Mercado Libre. **Analítica por canal:** MeLi (`getMeliAnalytics`) y MP (`getMpAnalytics`) suman su pestaña Analítica con el mismo estilo que WooCommerce (KPIs, alertas operativas y tablas por producto/medio/provincia/rubro), con **gráfico de evolución diaria** (`renderComboFlowChart` sobre `serie_diaria`), selector de período desde/hasta (default: últimos 30 días con datos) y **delta vs período anterior** en el KPI principal desde `comparativo`; Woo y MeLi suman la tabla de detalle diario (MP ya la tenía) y su refresh ya no recarga la pantalla completa; **Cobro online:** preferencia de Checkout Pro generada desde la venta confirmada/entregada con saldo (`POST /api/mercadopago/ventas/:id/crear-preferencia`, ítems por línea con IVA, `external_reference` = número de venta, `url_notificacion` opcional por cuenta MP); el link queda guardado en `ventas.mp_link_pago` y se comparte desde la pestaña Trazabilidad y Cobros. El Dashboard global sigue llevando la evolución general.
- **Reservas reales de stock (`cantidad_reservada`), Disponible / Próximo y eliminación de fallback `productos.stock`:** implementado en `stockQuantHelper.js`, `operacionStockService.js` (`reconciliarReservasStock`) y `v_productos`.
- **Lotes con `fecha_vencimiento` e índice único en `stock_quants`:** `MODELS.lotes.fecha_vencimiento`, deduplicación + índice `idx_quants_prod_ubic_lote_uniq` en `src/db/schema.js`, y validación por lote/ubicación en salidas (`confirmarOperacionStock`).
- **Endurecimiento de importadores (`importService.js` / `jsonExchangeService.js`):** modo `dryRun: true` con rollback y errores `{ fila, campo, motivo }`, precarga `Map` sin N+1, protección contra CSV Formula Injection, normalización AR y batching de stock inicial vía `operaciones_stock`.
- **Unificación de rutas legacy y redimensionamiento de columnas:** redirección de `/entregas`, `/remitos` y `/traslados` hacia `/operaciones-stock?tipo=...` en `public/app.js`, y soporte `resizable` + `lock` + botón **"Restaurar columnas y anchos"** en `public/lib/engine/tableEngine.js`.
- **POS, Barcode, Etiquetas Fase 6 y Spool:** caja mostrador `/pos` con atajos ampliados (`F2–F12`), lector de barras (`barcodeScanner.js`) + generación EAN-13, presets con/sin precio, `lista_precio_id`, entidades `ubicacion`, `stock_quant`, `venta`, `activo_fijo`, y UI `/config` para impresoras, plantillas y monitor de spool (`impresionConfigTabs.js`).
- **RRHH Avanzado:** contratos laborales (`CONTRATO_SM`), feriados nacionales, saldos LCT de vacaciones, flujo de licencias sin solapamiento (`LICENCIA_SM`), calendario mensual y liquidación automática de entradas de trabajo (`nomina_entradas_trabajo`).
- **CRM Fases 1, 2, 4 y 5 + Tareas Contextuales:** Pipeline (`/crm/pipeline`), motivos de pérdida + lista de espera automática por reposición de stock, Outbox + adaptadores (`FluentCRM`, `WhatsApp`, `Telegram`, `Mailchimp`), Analíticas RFM (`/crm/analiticas`), Comisiones (`/crm/comisiones` + vínculo `Contacto ↔ Usuario ↔ Empleado`) y pestaña **Tareas** automática en `mountDetailView`.
- **Paginación Server-Side y Filtros `cf_*`:** soportado en `QueryBuilder` / `parsePaginationParams` / `parseCustomFieldFilters` y `tableEngine.js` (`serverSide: true`), validado en `tests/serverPagination.test.js`.
- **Matriz ARCA/AFIP Completa (`WSAA` / `WSFEv1` / `WSCDC`):** soporte `FA-A/B/C`, `NC-A/B/C`, `ND-A/B/C` con `CbtesAsoc`, persistencia de CAE, tributos, moneda extranjera y FCE MiPyME en `tests/afip.test.js`.
- **Modularización Completa + ACL Declarativa por Módulo:** `ModuleRegistry` (DAG de 18 módulos, 0 ciclos), ACL declarativa por manifiesto y micro-router frontend.
- **Módulo Proyectos, BlockEditor, PDF Toolkit y REST API v1 + Webhooks:** gestión integral de proyectos/tareas/Gantt/calendario/expedientes/contratos/hojas/wiki, `BlockEditor` con comandos `/`, creador/visor/firma PDF nativos, API `/api/v1/*` con API Keys, booleanos nativos (`true`/`false`), OpenAPI y Webhooks `HMAC-SHA256` (`tests/apiWebhooks.test.js`).

---

## 1. Reservas Reales de Stock y Cálculo de Disponible / Próximo — [COMPLETADO]

### Estado actual vs. objetivo
- **Hoy:** `stock_quants.cantidad_reservada` existe en `src/db/models.js`, pero el reservado se calcula al vuelo solo para órdenes de producción (`computeStockReservadoPorOrdenes`). `v_productos` aún usa `COALESCE(vps.stock_fisico, p.stock, 0)`.
- **Objetivo:** Una única fuente de verdad para **Físico**, **Reservado**, **Disponible** y **Próximo**.

### Fórmulas exactas
- $\text{Físico} = \sum \text{stock\_quants.cantidad}$ (ubicaciones `interna` y `dedicada`).
- $\text{Reservado} = \sum \text{salidas en Borrador (entrega de venta + remito\_taller)} + \sum \text{consumos pendientes de OP } (\text{stock\_consumido} = 0)$.
- $\text{Disponible} = \text{Físico} - \text{Reservado}$.
- $\text{Próximo} = \text{Físico} + \text{Entradas previstas} - \text{Salidas previstas}$ *(sin restar dos veces el reservado)*.

### Modelo y reglas de transición
- Actualizar `stock_quants.cantidad_reservada` dentro de `BaseRepository.transaction()` al crear/modificar/anular operaciones de salida en `Borrador` y al confirmarlas (liberando la reserva al descontar físico).
- Eliminar el fallback a `productos.stock` en `v_productos`.

### Criterios de aceptación y tests requeridos
- Confirmar una `entrega` en `Borrador` descuenta simultáneamente `cantidad` y `cantidad_reservada` sin dejar saldo negativo en `cantidad_reservada`.
- Anular la venta o borrar el `Borrador` libera `cantidad_reservada`.
- Test en `tests/inventarioAvanzado.test.js` cubriendo reserva por Venta + OP, liberación por confirmación y liberación por anulación.

---

## 2. Asistente de Ajustes de Stock y Carga Inicial

### Alcance técnico
- Canalizar toda carga de stock inicial y ajuste manual mediante `OperacionStockService.createOperacionStock({ tipo: 'ajuste', ... })` + confirmación inmediata opcional.
- Exigir `lote_id` cuando `producto_plantillas.requiere_lote = 1` (o permitir resolución/creación de lote desde el asistente).
- Exigir `motivo` obligatorio para trazabilidad en `operaciones_stock.motivo` y `movimientos_stock`.

### Criterios de aceptación
- Cero escrituras directas sobre `stock_quants` o `productos.stock`.
- Acceso directo desde Existencias (`/inventario`) y Productos (`/productos`).

---

## 3. Paginación Server-Side para Tablas de Alto Volumen — [COMPLETADO]

### Tablas objetivo
`movimientos_stock`, `asientos`, `ventas`, `compras`, `operaciones_stock`.

### Especificación API y UI
- **Backend (`QueryBuilder` + rutas):** soportar query params `?page=1&pageSize=50&search=...&sortBy=...&sortDir=DESC`, devolviendo `{ items, total, page, pageSize }`.
- **Frontend (`tableEngine.js`):** agregar modo opcional `serverSide: true` con callback `onPageChange({ page, pageSize, sortBy, sortDir })` manteniendo compatibilidad con `paginate: true` client-side.

---

## 4. Homologación ARCA / AFIP en Producción — [COMPLETADO EN MOCKS / PENDIENTE CERT REAL]

### Alcance técnico
- Validar flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js`:
  - Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento.
  - Persistencia obligatoria de `cae`, `cae_vto` y `afip_resultado` en `ventas` al aprobar `WSFEv1`.
  - Manejo explícito de rechazos (`Resultado = R` / observaciones AFIP) sin marcar comprobante como emitido fiscalmente, permitiendo reintento limpio.
- Tests con mocks de XML SOAP en `tests/afip.test.js` para todos los códigos de comprobante (`FA-A/B/C`, `NC-A/B/C`, `ND-A/B/C`).
- **Alertas de vencimiento:** `getAfipStatus` expone `cert_vence_en_dias`/`cert_vencido` y `getVencimientosAfip(dias)` unifica certificado digital + CAI de puntos de venta (incluye vencidos y «sin configurar»); la pantalla de AFIP muestra los badges y el Dashboard suma la tarjeta «Vencimientos AFIP (30 días)».
- **Mis Comprobantes recibidos:** importación del CSV/Excel exportado desde ARCA → Mis Comprobantes → Recibidos (`afip_comprobantes_recibidos`, pestaña AFIP → Comprobantes Recibidos) con deduplicación por CUIT+tipo+punto+número, estados Pendiente/Vinculado/Ignorado, match automático contra compras existentes y creación de compra fiscal (proveedor por CUIT) desde un pendiente. ARCA no expone WS para listar recibidos: el control es por archivo exportado, reusando el motor XLSX/CSV del core.

---

## 5. Tareas Contextuales (`referencia_tipo` / `referencia_id`) — [COMPLETADO]

### Alcance técnico
- Filtro `GET /api/tareas?referencia_tipo=...&referencia_id=...` en `tareaRoutes.js` / `tareaService.js`.
- Tab automático **Tareas** en `mountDetailView` (`public/lib/engine/detailEngine.js` + `contextTasksTab.js`) para todas las fichas con `meta` (Órdenes, Pedidos, Ventas, Compras, Contactos, Empleados).

---

## 6. Deuda Técnica Arquitectónica (POO + Frontend SSOT)

- **Backend POO (`src/modules/*/services/`):** `63` servicios con clase POO+DI (`0` pendientes procedurales detectados por `scripts/auditRules.mjs`).
- **Frontend SSOT (`public/modules/*/views/`):** 0 usos restantes de `toLocaleString()` (limpieza completada), más motor de tutoriales `tourEngine.js` con cobertura en los 18 módulos.

---

## 7. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 8. ACL de API declarativa por módulo (`ACL_RULES` → manifiesto de cada módulo) — [COMPLETADO]

### Situación actual
- Las reglas de permisos por prefijo de ruta viven centralizadas en `ACL_RULES` de `src/routes/api.js` y se evalúan con `checkAclPolicy()`. Cada módulo nuevo obliga a editar ese archivo central.

### Alcance técnico
- Cada módulo declara sus reglas en su manifiesto (`ModuleRegistry`) o junto a sus rutas, por ejemplo `acl: [{ prefixes, read, write, denyCode }]`.
- `api.js` recolecta las reglas de los módulos habilitados al iniciar. Las reglas transversales de sistema (`/api/permisos`, `/api/usuarios`, `/api/config/*`) quedan en el núcleo.
- Se conserva el orden de evaluación actual (primera coincidencia gana, reglas específicas antes que las genéricas). Para eso, las reglas llevan `priority` explícita o se ordenan por longitud de prefijo.
- Un módulo deshabilitado no registra sus reglas, y sus rutas ya no responden.

### Criterios de aceptación
- `ACL_RULES` deja de existir en `api.js`, y la matriz RBAC de `apiAuthRbac.test.js` pasa sin cambios.
- Test que verifica que ninguna ruta de módulo quede sin regla (`scripts/auditRules.mjs` falla si un prefijo `/api/*` no tiene ACL).
- Documentar en `DEVELOPMENT_RULES.md` que todo módulo nuevo declara su ACL en el manifiesto.

---

## 9. Módulo de Proyectos, Productividad, Documentos y Contratos — [COMPLETADO]

Plan completo y detallado en [`utils/PLAN_PROYECTOS_PRODUCTIVIDAD.md`](../utils/PLAN_PROYECTOS_PRODUCTIVIDAD.md). Evoluciona la tabla `tareas` de `base` hacia un módulo vertical **`proyectos`** (`src/modules/proyectos/` + `public/modules/proyectos/`), sin dependencias npm externas.

### Fases

| Fase | Entregable | Reutiliza |
| :--- | :--- | :--- |
| **1** | Proyectos, hitos, tareas avanzadas (subtareas, dependencias) y partes de horas. Vista "Mi Día". | `viewsEngine.js` (Kanban/Gantt), `mountDetailView` |
| **2** | `calendarEngine.js` y eventos (Mes/Semana/Agenda). Calendario global que unifica hitos, vencimientos y reuniones. | Tokens CSS, `shortcuts.js` |
| **3** | Informes escritos, artículos (wiki) y archivos. PDF de informe ejecutivo con métricas. | `uploadService.js`, `adjuntos`, `BasePrintDocument` |
| **4** | Tablas tipadas y hojas de cálculo con evaluador de fórmulas seguro (sin `eval`). | `sheetEngine.js` |
| **5** | Tableros personalizados, panel de productividad y tutoriales. | `chartEngine.js`, `tourEngine.js` |
| **6** | Firma electrónica nativa (`documento_firmas`, `node:crypto`, Ley 25.506) y portal `/firmar/:token`. | `BasePrintDocument` |
| **7** | Integración cross-app vía `domainBus`: CRM→Proyecto, facturar horas, MRP/Compras, RRHH, Tesorería (rentabilidad). | `domainEvents.js` |
| **8** | Editor enriquecido transversal `richEditorEngine.js`, extraído de `format.js`. | `mountRichEditor`, `sanitizeRichHtml` |
| **9** | Expedientes y carpetas, biblioteca de cláusulas, plantillas de redacción y contratos comerciales (`CONTRATO_SM`). | `adjuntos`, Fase 6 y Fase 8 |

### Orden recomendado
`8` (editor) → `1` → `2` → `3` → `4` → `5` → `6` → `9` → `7`. El editor va primero porque lo usan informes, artículos y contratos, y la firma (6) precede a los contratos (9).

### Pendientes de decisión
- **Portales para terceros:** hoy solo hay descarga directa de PDF. Un portal público (comprobantes, aprobación de presupuestos) reutilizaría el mecanismo de token de `/firmar/:token`.
- **Permisos:** `proyectos.ver`, `proyectos.editar`, `proyectos.informes`. Deben declararse junto con la ACL por módulo (sección 8).

### Criterios de aceptación generales
- `auditRules.mjs` con 0 errores (sin `style=` inline, 0 ciclos) y `securityAudit.mjs` con 0 críticos.
- Tests en `tests/proyectos.test.js` (ACID, multiempresa, fórmulas, informes).
- Actualizar `docs/SPECS_TECNICAS.md`, `docs/FLUJOS_FUNCIONALES.md` y `README.md` al cerrar cada fase.

---

## 10. Integraciones WooCommerce / Mercado Libre — Multi-tienda y robustez (PENDIENTE / PARCIAL)

> Estado auditado sobre código real. Prioridad operativa: P0 correctitud, P1 cumplimiento Regla 10, P2 UX/Regla 14, P3 docs+tests. Los cambios deben ir con regresiones.

### Avance parcial ya aplicado (base)
- **Woo estados configurables de importación/facturación:** `woo_config.estados_venta` (default `processing,completed`, opciones `processing/completed/on-hold`) en modelo/servicio/UI; pedidos fuera de estados habilitados quedan como espejo pendiente (sin venta/cobro/stock) y son reprocesables al habilitar el estado.
- **Numeración cronológica al importar (Woo y MeLi):** cada lote se procesa ordenado por fecha de creación ascendente antes de crear las ventas, así el correlativo (`max+1` de la serie) sigue la cronología — la primera venta desde el corte histórico se lleva el primer número disponible y la última, el mayor. El «Traer histórico completo» de Woo además pide las páginas en `asc` desde el origen. (Las ventas ya importadas en orden inverso conservan su número asignado; no se renumeran documentos emitidos.)
- **Woo UX/etiquetas:** estados de pedido, sync y tipo de publicación traducidos al español (tabla/modal/filtro/selector); modal de producto con vínculo ERP vía buscador desplegable y mejor jerarquía/espaciado; modal de pedido reordenado por secciones.
- **Seguridad UI:** toggle mostrar/ocultar contraseña para inputs de contraseña (login/reset/setup y formularios), excluyendo keys/secrets de integración (`consumer_*`, `client_*`, `api_key`, etc.).
- **Woo multi-tienda (parcial):** selector de tienda + “Agregar tienda” + nombre/es_principal en configuración; rutas/listados/analítica/logs/mock/reproceso/prueba de conexión aceptan `tienda_id`; confirmación de contraseña obligatoria en `PUT/POST /api/woo/config` y crear tienda.
- **MeLi (parcial):** reconciliación básica cuando una orden ya tiene `venta_id` y pasa a `paid` (crea cobro faltante si corresponde y confirma presupuesto sin re-reservar stock), cancelado manejado antes del early-return; listados/logs/test/publicaciones/órdenes aceptan `tienda_id`; confirmación de contraseña al crear cuenta. IVA fiscal MeLi desagregado (`unit_price/1.21` + alícuota 21 con diario fiscal) con test explícito `neto + IVA === total === cobro`. **Corte histórico y modo prueba:** `meli_config.fecha_corte_historico/modo_mock` y espejos `es_historico/es_mock` — las órdenes anteriores al corte (o en modo prueba) quedan como espejo `historico`/`mock` sin venta, cobro ni stock. **Cursor unificado:** el polling filtra y checkpoint-ea por `date_last_updated` (`order.date_last_updated.from` + `maxUpdated`), y reprocesa errores de sync en cada ciclo (`reprocesarOrdenesErrorMeli`, también manual desde la pantalla).

### P0 — Correctitud (pendiente)
1. **Cablear `tienda_id` en todos los espejos y deduplicar por `(tienda_id, id_externo)`:** completar `wooService.js` (`syncWooDescuentosMirror`, upserts de cupones/métodos envío/pago/logs donde corresponda) y `meliService.js`; pasar `cfg.id` en todos los imports/catálogos.
2. **Modelo de mapeo producto↔tienda:** definir tabla de vínculos o IDs por tienda; agregar `tienda_id` a export/import/sync (`syncPreciosWoo`, `exportarProductoAWoo`, importar productos/publicaciones, sync stock/precios). Hoy `productos.woo_id`, `producto_plantillas.woo_id`, `productos.meli_item_id/meli_variation_id` son escalares.
3. **IVA fiscal MeLi:** validar criterio contable final (`unit_price/1.21` o alícuota 0 con precio final) y agregar test con `diario_venta_id` asegurando `neto + IVA === total_amount === cobro`.
4. **Reconciliar estado de órdenes:** MeLi/Woo deben actualizar estado/cobro al cambiar estado remoto; cubrir transición `pending→paid` y cancelación posterior sin duplicar venta/cobro ni re-reservar stock.
5. **Cursor MeLi:** usar el mismo campo para filtrar y checkpoint (o ventana de solapamiento por `date_last_updated`) y normalizar fechas a UTC antes de comparar.

### P1 — Cumplimiento Regla 10 (pendiente)
6. Agregar a MeLi `fecha_corte_historico`, `modo_mock`, `es_historico`, `es_mock` (modelo + servicio + UI + tests), replicando Woo.
7. Crear `reprocesarOrdenesErrorMeli()` e invocarlo en cada ciclo de polling.
8. Debounce de sync de stock para MeLi (mismo bucket DB/empresa que Woo).
9. Exigir `requirePasswordConfirmation` también donde falte (p. ej. flujos sensibles restantes de MeLi/config).
10. Usar `diario_cobro_id` o eliminarlo de config/UI.
11. Mover `calcularStockDisponibleProducto` a inventario y desacoplar `meliService` de `wooService`.
12. Limpiar `webhook_secret` muerto y el alta implícita en `getMeliConfig`.

### P2 — UX / Regla 14 (pendiente)
13. Selector de tienda + “Agregar cuenta/tienda” + columna/filtro “Tienda” en pedidos/productos (Woo/MeLi), reutilizando endpoints `/tiendas`.
14. Exponer `nombre_tienda` y `es_default` en formularios MeLi (Woo ya parcial).
15. Igualar funciones MeLi: “Reprocesar errores”, modo prueba, corte histórico y (opcional) analítica.
16. Reemplazar jerga: “Logs”→“Historial”, “OAuth/Seller”→“Conexión”, “App ID (client_id)”→“ID de aplicación”, “Client Secret”→“Clave secreta”, “Redirect URI”→“URL de retorno”, “Consumer Key/Secret”→“Clave/Clave secreta”, “Method/Gateway ID”→“Identificador”, “Importar/Limpiar Mock”→“Importar/Borrar ejemplos”, “Ejecutar Polling Ahora”→“Buscar pedidos ahora”.
17. Mostrar errores de carga en vez de `.catch(() => [])` silenciosos.
18. Corregir badge “Vincular producto” para separar “impaga” de “sin producto”.
19. Paginar `listWooPedidos` y avisar tope de 200 en MeLi.

### P3 — Documentación y tests (pendiente)
20. Actualizar tours y `docs/` cuando se cablee multi-tienda (Regla 14).
21. Tests faltantes: multi-tienda (dos configs con mismo `woo_id`/order id externo aislados por tienda), MeLi fiscal, transición `pending→paid`, cancelación posterior, reproceso de errores, cursor con actualizaciones.
