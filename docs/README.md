# Vagnora ERP

ERP local-first en Node.js + SQLite, sin dependencias runtime: ventas, producción, stock, tesorería, sueldos, proyectos e integraciones en una sola aplicación para PyMEs argentinas.

**Demo pública:** [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/) · **Repositorio:** [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)

## Empezar

- [Primera implementación](PRIMERA_IMPLEMENTACION.md) — de la instalación a la primera venta cobrada y la primera compra pagada.
- [Manual de usuario](MANUAL.md) — guía ilustrada por módulo, con pasos y capturas reales.
- [Producción](PRODUCCION.md) — instalación, reverse proxy, HTTPS, backups y checklist de salida.
- [Integraciones](INTEGRACIONES.md) — canales, correo, Slack y el worker compartido.

## Capacidades

Detalle completo en [Recorrido rápido por módulos](MODULOS.md):

- **Ventas y mostrador:** presupuestos, facturación fiscal ARCA/AFIP, POS con caja, cobros parciales y comisiones.
- **Inventario y producción:** lotes con CMV real, series con garantía, órdenes por etapas y taller externo.
- **Finanzas:** tesorería y bancos, cheques y préstamos, contabilidad de partida doble y libro IVA.
- **Proyectos:** tareas en Kanban, hitos y sprints, timer de horas, documentos con Markdown y expedientes.
- **Personas:** legajos, licencias, sueldos, fichajes con PIN y control horario.
- **Canales:** WooCommerce, Mercado Libre y Mercado Pago, con portal de clientes y API pública.

## Para desarrolladores

API REST versionada con API Keys por empresa, paginación y webhooks firmados. El contrato vive en el OpenAPI de cada instancia. Guía completa en [API pública](API_PUBLICA.md).

## Presentaciones y versiones

- [Presentaciones por rubro](PRESENTACIONES.md) — la propuesta para gráficas, calzado, textil, carpintería y servicios.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.
