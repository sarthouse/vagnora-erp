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

## Documentación por audiencia

Cada documento tiene **una sola audiencia y una sola fuente de verdad**; los demás enlazan en vez de copiar. Si un cambio toca una pantalla, un flujo o un contrato, se actualiza en el mismo commit el documento de su audiencia (ver *Calidad documental* en [Reglas de desarrollo](DEVELOPMENT_RULES.md#14-optimización-declarativa-documentación-viva-y-tutoriales-continuos)):

| Audiencia | Dónde | Qué responde |
|---|---|---|
| Usuario final | [Manual de usuario](MANUAL.md) + tutoriales in-app (`public/modules/<mod>/tour.js`) | Qué hace cada pantalla, paso a paso, con límites claros |
| Operación / implementación | [Producción](PRODUCCION.md), [Integraciones](INTEGRACIONES.md), [Primera implementación](PRIMERA_IMPLEMENTACION.md) | Cómo se instala, configura y opera cada integración |
| Negocio / funcional | [Flujos funcionales](FLUJOS_FUNCIONALES.md), [Módulos](MODULOS.md) | Cómo se conectan los ciclos (comercial, stock, finanzas, producción) |
| Integradores | [API pública](API_PUBLICA.md) | Contrato externo: API Keys, paginación, webhooks firmados |
| Desarrollo / técnica | [Arquitectura](ARQUITECTURA.md), [Specs técnicas](SPECS_TECNICAS.md), [Componentes](COMPONENTES.md), [Reglas de desarrollo](DEVELOPMENT_RULES.md) | Diseño, endpoints/servicios, componentes y estándares obligatorios |
| Histórico / planificación | [Cambios](CAMBIOS.md), [Completados](COMPLETADOS.md), [Roadmap](ROADMAP_Y_SPECS_PENDIENTES.md) | Qué se entregó (por versión), qué se cerró y qué sigue pendiente |

## Para desarrolladores

API REST versionada con API Keys por empresa, paginación y webhooks firmados. El contrato vive en el OpenAPI de cada instancia. Guía completa en [API pública](API_PUBLICA.md).

## Presentaciones y versiones

- [Vagnora para tu industria](PRESENTACIONES.md) — la propuesta para gráficas, calzado, servicios y estudios.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.
