# Completados — Changelog de especificaciones cerradas

> Una línea por ítem: qué se entregó y dónde verificarlo (código/tests/commits). El detalle de diseño original queda en el historial git del roadmap.
> **Convención:** al cerrar un ítem del roadmap se agrega su línea acá y el ítem deja de existir en el roadmap (sin punteros). Las referencias §N de este changelog usan la numeración vigente al momento del cierre (renumerado el 2026-12-12).

## 2026-12-18 — Canales: Mercado Pago y Mercado Libre

### Canales
- · Datos fiscales del comprador en Mercado Libre: si `/orders/search` no trae `buyer.billing_info.id` se busca la orden completa antes de consultar `/orders/billing-info`, y una pasada posterior sin datos ya no borra el `billing_info_json` guardado; el detalle de la orden muestra el documento con respaldo en el contacto, y un `403` por falta del permiso funcional Facturación queda avisado una vez por orden en el historial de sincronización.
- · Nota de crédito automática al cancelar una orden de Mercado Libre con venta confirmada o entregada: interna confirmada, o fiscal en Borrador hasta el CAE cuando hay factura fiscal vinculada, idempotente por origen y con reversión de stock solo si hubo entrega confirmada.
- · Mercado Pago: estados completos en pantalla con mediación, reembolso y contracargo traducidos; el espejo guarda `estado_detalle` y `monto_reembolsado`, esos pagos no crean cobro ni gasto, el reembolso parcial aprobado cobra solo el bruto retenido y la entrada en revisión de un pago con cobro queda avisada en el historial y en las alertas de analítica.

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
