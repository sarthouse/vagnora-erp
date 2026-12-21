# Recorrido rápido por módulos

> Resumen de capacidades de Vagnora ERP **v0.7.1**. Para la puesta en marcha paso a paso, ver [Primera implementación](PRIMERA_IMPLEMENTACION.md); para despliegue, [Producción](PRODUCCION.md).

## Ventas, POS y catálogo público

- Presupuestos, ventas y facturación fiscal ARCA/AFIP con CAE, QR fiscal y snapshot inmutable al confirmar.
- POS con sesión de caja propia por cajero, escaneo de código de barras, cobro mixto con recargos por medio de pago, redondeo de vuelto, cola offline con idempotencia y cola visible de tickets pendientes de emisión fiscal.
- **Catálogo público** por slug (`/catalogo/<empresa>`): solo productos publicados, sin costo ni stock exacto, con pedido de presupuesto acotado a la empresa del slug.
- Comisiones de vendedores y comisionistas con planes por base/total/margen y prorrateo por cobro.

## Inventario, MRP y rutas de stock

- Stock por movimientos, con lotes que vencen primero o entran primero según la estrategia elegida, valuado al costo del lote, series con garantía y ajuste por conteo.
- Órdenes de producción por etapas con facón a taller externo, recepción con control de calidad y tarifa pactada guardada en cada etapa.
- **Rutas de stock push/pull**: reglas automáticas entre ubicaciones con guarda anti-bucle por profundidad, ventana horaria, bloqueo por QC, reposicionamiento por stock mínimo y recepción con captura obligatoria de series.

## Tesorería, contabilidad y crédito

- Partida doble automática, libro IVA, balances y conciliación bancaria por CSV.
- Cheques de terceros, cheques propios y **eCheqs**, con vencimiento en el **calendario unificado** y en el flujo de caja proyectado.
- **Préstamos tomados**: al cargar acreedor, capital, interés y cantidad de cuotas se generan las cuotas mensuales solas; vencen en calendario y flujo, y al pagar la última el préstamo se cierra.
- **Carpeta de crédito**: sobre un expediente existente se arma el checklist bancario con balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias, y se imprime la carátula en PDF.

## RRHH, nómina y kiosco

- Legajos, contratos CCT versionados, licencias sincronizadas, liquidación de sueldos con LSD/F.931, anticipos con descuento automático, alertas de ausentismo y liquidación final.
- **Kiosco de fichaje** en `/fichaje`: pantalla completa sin sesión para planta; el operario ingresa legajo o CUIL más su PIN personal, guardado cifrado, y registra entrada, salida o pausa. El empleado dado de baja no puede fichar.
- **Control horario** en PDF y CSV desde la ficha del empleado: primera entrada, última salida, pausas, horas trabajadas y llegadas tarde contra la hora esperada más la tolerancia.

## Proyectos y expedientes

- Tareas en **Kanban** con arrastrar y soltar y reversión automática si el movimiento falla, subtareas, dependencias duras, **etiquetas** filtrables y **checklist liviano** dentro de la tarea.
- **Miembros por proyecto** con roles (responsable, colaborador, observador) y filtro «Mis proyectos».
- **Hitos y sprints** con fecha de inicio, avance calculado y **Gantt**; **timer en vivo** por tarea que registra minutos al detenerlo; registro de horas con costo CCT y facturación de horas pendientes.
- Documentos con editor enriquecido, cláusulas reutilizables, **importación y exportación Markdown** entre `.md` y HTML, expedientes jerárquicos y firma electrónica de contratos y recibos.

## Legal, portal e integraciones

- Sociedades, expedientes judiciales y documentos privados cifrados con acceso por permiso; casos de soporte/RMA con portal de clientes por contacto.
- Portal autenticado y enlaces públicos por token; API REST versionada con OpenAPI vivo (`GET /api/docs/openapi.json`), API Keys por empresa y webhooks firmados HMAC.
- Canales WooCommerce, Mercado Libre y Mercado Pago con credenciales cifradas; correo transaccional por eventos con plantillas y campañas; avisos a Slack; y proveedores transaccionales como Brevo, SendGrid y Twilio, que se desactivan solos cuando no están configurados.
- **Conversaciones** como app propia: directos, canales, notas para mí, bot, llamadas y reuniones nativas WebRTC, stickers, mensajes programados y tópicos del sistema.
- **Importación masiva con previsualización**: CSV, XLSX y JSON con validación de columnas, corrida en seco sin guardar nada, valores por defecto para celdas vacías y errores por fila en la misma pantalla, antes de importar en forma atómica.
