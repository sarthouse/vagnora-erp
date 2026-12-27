# Recorrido rápido por módulos

> Resumen de capacidades de Vagnora ERP. Para la puesta en marcha paso a paso, ver [Primera implementación](PRIMERA_IMPLEMENTACION.md); para despliegue, [Producción](PRODUCCION.md); para el detalle pantalla por pantalla, [Manual de usuario](MANUAL.md).

## Ventas, POS y catálogo público

- Presupuestos, ventas y facturación fiscal ARCA/AFIP con CAE, QR fiscal y snapshot inmutable al confirmar.
- POS con sesión de caja propia por cajero, escaneo de código de barras, cobro mixto con recargos por medio de pago, redondeo de vuelto, cola offline con idempotencia y cola visible de tickets pendientes de emisión fiscal.
- **Catálogo público** por slug (`/catalogo/<empresa>`): solo productos publicados, sin costo ni stock exacto, con pedido de presupuesto acotado a la empresa del slug.
- Comisiones de vendedores y comisionistas con planes por base/total/margen y prorrateo por cobro.
- **Pedidos de venta internos**: pedido a mano con reserva de stock, remito parcial y facturación parcial (total o con entrega inmediata), duplicar/cerrar/reabrir y mail al cliente.
- **Canales online unificados**: los pedidos de WooCommerce y Mercado Libre se espejan, reservan stock al ingresar si corresponde y se convierten en venta revisando antes entrega, cobro y depósito (individual o en lote); la misma tienda puede facturar en dos empresas con ingesta única y despacho por método de pago. App **POS** incluida arriba en este grupo.

## Compras, contactos y CRM

- **Compras**: órdenes de compra con **aprobación por monto** (sobre el umbral configurable, envía quien tiene el permiso fino), recepción valuada que ingresa stock contra Bienes de Cambio, y sugerencia de compra desde el pronóstico de ventas. Los comprobantes recibidos de **ARCA** se importan y se convierten en compra en un click (proveedor buscado por CUIT), con respaldo `@cuenta` por código de gasto.
- **Contactos**: cliente único entre canales (Woo, Melí y carga manual deduplican por identidad, CUIT y email), con condiciones comerciales propias (lista de precios, término de pago, vendedor) y el motor de condiciones del módulo Comercial (cupones, recargos por medio de pago).
- **CRM**: bandeja unificada de WhatsApp/Telegram/correo con respuestas rápidas, borradores por conversación, ayuda del bot con herramientas permisionadas (resumir hilos y sugerir respuestas) y salud de TURN monitoreada; casos de soporte/RMA con portal de seguimiento.

## Inventario, MRP y rutas de stock

- Stock por movimientos, con lotes que vencen primero o entran primero según la estrategia elegida, valuado al costo del lote, series con garantía y ajuste por conteo.
- Órdenes de producción por etapas con facón a taller externo, recepción con control de calidad y tarifa pactada guardada en cada etapa.
- **Rutas de stock push/pull**: reglas automáticas entre ubicaciones con guarda anti-bucle por profundidad, ventana horaria, bloqueo por QC, reposicionamiento por stock mínimo y recepción con captura obligatoria de series.
- **Conteo cíclico guiado**: snapshot del teórico, carga de cantidades y ajuste recién al aprobar, con los movimientos posteriores a la foto listados aparte.
- **Flotas y hojas de ruta**: vehículos y transportistas reutilizados por los remitos y las operaciones de stock; etiquetas imprimibles para bultos y góndola.

## Tesorería, contabilidad y crédito

- Partida doble automática, libro IVA, balances y conciliación bancaria por CSV.
- Cheques de terceros, cheques propios y **eCheqs**, con vencimiento en el **calendario unificado** y en el flujo de caja proyectado.
- **Préstamos tomados**: al cargar acreedor, capital, interés y cantidad de cuotas se generan las cuotas mensuales solas; vencen en calendario y flujo, y al pagar la última el préstamo se cierra.
- **Carpeta de crédito**: sobre un expediente existente se arma el checklist bancario con balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias, y se imprime la carátula en PDF.
- **Estados contables completos**: flujo de efectivo directo conciliado contra caja/bancos, cambios en el patrimonio, mayor por centro de costo, cuentas memo y revalúo de moneda extranjera.
- **Presupuestos y calendario fiscal**: presupuestos por centro de costo con **alertas de desvío** por umbral en el estado operativo, y calendario de vencimientos por terminación de CUIT.
- **Cobranza sistemática**: recordatorios escalonados por mora (SMS/correo opt-in), pausa ante promesa vigente y registro de cada gestión sobre la cartera vencida.
- **Activos fijos**: amortización mensual automática integrada al cierre, baja por venta con comprobante asociado y revalúo con asiento a reserva.
- **Integridad contable en la base**: partida doble e inalterabilidad por triggers, cadena hash de asientos confirmados, candado de períodos cerrados e invariantes chequeadas en cada arranque; **migraciones versionadas** expand–contract por base, con gate de respaldo verificado antes de migrar en producción.

## RRHH, nómina y kiosco

- Legajos, contratos CCT versionados, licencias sincronizadas, liquidación de sueldos con LSD/F.931, anticipos con descuento automático, alertas de ausentismo y liquidación final.
- **Kiosco de fichaje** en `/fichaje`: pantalla completa sin sesión para planta; el operario ingresa legajo o CUIL más su PIN personal, guardado cifrado, y registra entrada, salida o pausa. El empleado dado de baja no puede fichar.
- **Control horario** en PDF y CSV desde la ficha del empleado: primera entrada, última salida, pausas, horas trabajadas y llegadas tarde contra la hora esperada más la tolerancia.

## Proyectos y expedientes

- Tareas en **Kanban** con arrastrar y soltar y reversión automática si el movimiento falla, subtareas, dependencias duras, **etiquetas** filtrables y **checklist liviano** dentro de la tarea.
- **Miembros por proyecto** con roles (responsable, colaborador, observador) y filtro «Mis proyectos».
- **Hitos y sprints** con fecha de inicio, avance calculado y **Gantt**; **timer en vivo** por tarea que registra minutos al detenerlo; registro de horas con costo CCT y facturación de horas pendientes.
- Documentos con editor enriquecido, cláusulas reutilizables, **importación y exportación Markdown** entre `.md` y HTML, expedientes jerárquicos y firma electrónica de contratos y recibos.
- **Presupuesto vs. real**: la ficha compara lo presupuestado por el centro de costo del proyecto contra lo asentado, sin salir a Presupuestos.
- **Plantillas de proyecto**: estructura tipo instanciable (hitos, tareas y documentos base en fechas relativas) para no armar cada proyecto de cero.
- **Tareas que se repiten** (diaria/semanal/mensual, la siguiente nace al completar) y **resumen automático** del proyecto por correo programado con avance y vencimientos.

## Legal, portal e integraciones

- Sociedades, expedientes judiciales y documentos privados cifrados con acceso por permiso; casos de soporte/RMA con portal de clientes por contacto.
- **Legal societario y concursal**: libro de participaciones con movimientos y % de capital, comunicaciones a socios y publicaciones registrales con vencimiento, concursos y quiebras con etapas Ley 24.522 y créditos verificados, actuaciones de peritos/inspecciones/sindicatura, borradores legales desde plantilla y libros de actas con folio correlativo inalterable.
- **Documentos**: versionado con restauración (documentos y archivos adjuntos), vencimientos automáticos de contratos con tarea de revisión, carpetas con ACL heredable por usuario/grupo y aprobación multinivel de contratos; las presentaciones legales se imprimen también en papel **oficio**.
- **Archivos**: búsqueda por contenido en PDFs y textos (extracción liviana sin OCR), favoritos y etiquetas en Mis archivos, y links compartidos con vencimiento y registro de accesos.
- Portal autenticado y enlaces públicos por token; API REST versionada con OpenAPI vivo (`GET /api/docs/openapi.json`), API Keys por empresa y webhooks firmados HMAC.
- Canales WooCommerce, Mercado Libre y Mercado Pago con credenciales cifradas; correo transaccional por eventos con plantillas y campañas; avisos a Slack; y proveedores transaccionales como Brevo, SendGrid y Twilio, que se desactivan solos cuando no están configurados.
- **Conversaciones** como app propia: directos, canales, notas para mí, bot, llamadas y reuniones nativas WebRTC, stickers, mensajes programados y tópicos del sistema.
- **Importación masiva con previsualización**: CSV, XLSX y JSON con validación de columnas, corrida en seco sin guardar nada, valores por defecto para celdas vacías y errores por fila en la misma pantalla, antes de importar en forma atómica.
- **Panel, tableros y operación**: tableros a medida con envíos programados por correo (resumen, tablero, reporte o proyecto), comandos del bot para pedirlos, estado operativo con alertas (vencimientos, desvíos, salud de colas), **respaldos con ensayos de recuperación calendarizados** y evidencia, y auditoría por entidad con cadena hash exportable.
