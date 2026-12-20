# Vagnora ERP

ERP completo para pymes industriales y comerciales: ventas, compras, stock valorizado por lote, producción (MRP) y talleres, tesorería y contabilidad, sueldos, canales (WooCommerce, Mercado Libre, Mercado Pago), portal de clientes y API pública — todo en una sola aplicación Node.js sin dependencias externas, sobre SQLite.

**Demo pública:** [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/) · **Repositorio:** [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)

## Qué resuelve

- **Ventas y mostrador:** presupuestos, facturación fiscal ARCA/AFIP, POS con caja, cobros parciales, comisiones de vendedores y suscripciones con cobro recurrente.
- **Inventario y producción:** variantes por talle/color, lotes FEFO/FIFO con CMV real, números de serie con garantía, órdenes de producción por etapas, taller externo (facón) y requerimientos de fabricación.
- **Finanzas:** tesorería y bancos, cheques y eCheqs con vencimiento en el calendario, préstamos tomados con cuotas automáticas, carpetas de crédito bancarias, imputaciones, contabilidad partida doble, libro IVA y reportes de margen consolidado.
- **Proyectos:** Kanban de tareas con etiquetas, checklist, subtareas y timer; miembros con roles, hitos y sprints, Gantt y documentos con Markdown.
- **Personas:** legajos, licencias, liquidaciones de sueldos (CCT), reloj de fichaje por kiosco con PIN y reporte de control horario, firma de recibos por el empleado, anticipos y liquidación final.
- **Canales e integraciones:** WooCommerce, Mercado Libre y Mercado Pago con credenciales cifradas, webhooks firmados HMAC, correo transaccional por eventos y avisos a Slack.
- **Postventa:** casos de soporte, garantía, RMA y servicio técnico con seguimiento por estados.
- **Operación local-first:** una instancia por cliente, SQLite por base, backups locales y en Google Drive, API REST versionada con API Keys por empresa.

## Documentación

- [Guía para integradores (API pública)](API_PUBLICA.md) — autenticación con API Keys, paginación, errores, webhooks firmados y referencia al OpenAPI vivo (`GET /api/docs/openapi.json`).
- [Despliegue y producción](PRODUCCION.md) — instalación, reverse proxy, HTTPS, backups y checklist de salida a producción.
- [Presentaciones por rubro](presentaciones/index.html) — la propuesta de Vagnora contada para gráficas e imprentas, calzado, textil y carpintería.
