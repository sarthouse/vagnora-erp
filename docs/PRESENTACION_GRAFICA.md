# Presentación para gráficas e imprentas

Un sistema de gestión pensado para **fabricar**, listo para las gráficas: presupuestos, pedidos, producción por etapas, inventario de papel, facturación y portal del cliente, en un solo sistema y sin planillas paralelas.

- Repositorio: [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)
- Demo pública: [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/)

## El trabajo típico

<div class="flow-steps">
<div class="flow-step"><span class="flow-num">1</span><strong>Cotizar</strong><span>Presupuesto armado desde la receta del trabajo</span></div>
<span class="flow-arrow" aria-hidden="true">›</span>
<div class="flow-step"><span class="flow-num">2</span><strong>Pedir</strong><span>Pedido de producción con insumos calculados</span></div>
<span class="flow-arrow" aria-hidden="true">›</span>
<div class="flow-step"><span class="flow-num">3</span><strong>Producir</strong><span>Órdenes por etapas, también tercerizadas</span></div>
<span class="flow-arrow" aria-hidden="true">›</span>
<div class="flow-step"><span class="flow-num">4</span><strong>Entregar</strong><span>Remitos por operación de stock</span></div>
<span class="flow-arrow" aria-hidden="true">›</span>
<div class="flow-step"><span class="flow-num">5</span><strong>Cobrar</strong><span>Caja, bancos, cheques y cuenta corriente</span></div>
<span class="flow-arrow" aria-hidden="true">›</span>
<div class="flow-step"><span class="flow-num">6</span><strong>Declarar</strong><span>Facturación ARCA y contabilidad completa</span></div>
</div>

*El proyecto*

Un sistema integral para PyMEs, en desarrollo activo y en constante mejora, con los datos en poder de la empresa. Todos los módulos comparten la misma información: lo que se carga una vez queda disponible en ventas, stock, producción, tesorería y contabilidad.

## El problema

Cotizar sin la medida adentro, consumir papel «a ojo», no saber cuántos cortes le quedan a un troquel y seguir el trabajo en tres planillas distintas. El problema no es producir: es que el cálculo vive fuera del sistema.

## Qué resuelve Vagnora

<div class="feature-grid">
<div class="feature-card">
<h3>Presupuestos y pedidos</h3>
La cotización se arma desde la receta del trabajo, con insumos explotados. El pedido aprobado pasa a producción sin volver a cargar nada.
</div>
<div class="feature-card">
<h3>Producción por etapas</h3>
Impresión, troquelado y terminación como etapas con cantidades, mermas, costos y recepción con control.
</div>
<div class="feature-card">
<h3>Trabajo tercerizado</h3>
Si troquela un taller externo, sale con remito, se consume por lote y se recepciona con control de cantidades.
</div>
<div class="feature-card">
<h3>Inventario de papel</h3>
Ingreso por lote con su unidad —pliegos, resmas, bobinas o kilos— y conversión automática entre unidades.
</div>
<div class="feature-card">
<h3>Compras</h3>
Papel, tintas e insumos con tarifa por proveedor, presentaciones de compra y múltiplos.
</div>
<div class="feature-card">
<h3>Ventas y portal del cliente</h3>
Facturación electrónica, remitos, cuenta corriente y portal donde el cliente ve sus comprobantes y aprueba presupuestos online.
</div>
<div class="feature-card">
<h3>Proyectos por cliente</h3>
Cada trabajo con su responsable y su contacto, hitos con avance y fechas estimadas y reales.
</div>
<div class="feature-card">
<h3>Tareas con dependencias</h3>
Diseño, preprensa, impresión y troquelado como tareas encadenadas: ninguna arranca hasta que la anterior termina, con horas registradas.
</div>
<div class="feature-card">
<h3>Todo junto</h3>
Calendario unificado, documentos, hojas de cálculo, tableros, archivos buscables por contenido (con versiones guardadas) y expedientes por trabajo, en un solo lugar.
</div>
<div class="feature-card">
<h3>1 · Medidas</h3>
Ancho y alto de cada pieza en el producto y en la línea del presupuesto y del pedido, para cotizar y producir por medida concreta.
</div>
<div class="feature-card">
<h3>2 · Imposición</h3>
El pliego de trabajo como formato de referencia: cuántas piezas entran, cuánto papel se consume y cuánto desperdicio queda. El cálculo que hoy se hace a mano o en una planilla.
</div>
<div class="feature-card">
<h3>3 · Troqueles</h3>
Cada matriz registrada con sus medidas, su costo, quién la fabricó y su vida útil en cortes, asignada a la etapa de troquelado de la orden.
</div>
<div class="feature-card">
<h3>Reposición, conteo y cobranza</h3>
El pronóstico de ventas sugiere la próxima compra de papel e insumos (orden de compra en borrador, en un click); el conteo cíclico congela el stock por lote y ajusta recién al aprobar; y los clientes con deuda vencida reciben recordatorios escalonados por SMS o email, con cada gestión registrada.
</div>
</div>

Y con el portal del cliente, cada parte ve lo suyo: el taller sus tareas, el empleado su legajo y licencias, el cliente sus comprobantes.

## Cómo quedaría un trabajo típico

El mismo circuito de siempre, con las medidas adentro desde la cotización:

| Momento | Qué pasa en el sistema |
|---|---|
| Cotización | El presupuesto se carga con la medida de la pieza: muestra piezas por pliego, pliegos a consumir y desperdicio, con el precio de la lista del cliente. |
| Pedido | Al aprobarse, nace el pedido de producción con la curva de cantidades ya cargada. |
| Producción | La orden sigue sus etapas; la de troquelado lleva el troquel asignado y consume el papel que dice la imposición, no el que se cargó a ojo. |
| Tercerizado | Si troquela una imprenta externa, el papel sale con remito a taller y vuelve con control de recepción y merma. |
| Entrega y cobro | Remito al cliente, factura electrónica y cuenta corriente, todo desde el mismo circuito. |

## Módulos clave

- **Despliegue en tu red**: local o LAN para empezar, VPN privada para acceso remoto sin exponer nada, o dominio propio con HTTPS. Detalle en [Producción](PRODUCCION.md).
- **Facturación con certificados en casa**: el certificado y la llave de AFIP viven en tu servidor y no salen de tu red; la única salida a internet es la autorización al emitir cada comprobante.
- **MRP**: recetas del trabajo, presupuestos convertibles en pedido y órdenes por etapas con taller externo.
- **Inventario**: papel e insumos por lote y unidad, con conversión automática entre unidades.
- **Proyectos**: cada trabajo con su gente, sus vencimientos y sus horas en un solo lugar.
- **Patrón multirrubro**: las mismas tres piezas se llaman troquel, molde de suela, molde de prenda o plantilla según el rubro — una sola implementación reutilizable que se configura por catálogos.

## Tu experiencia

La construcción es técnica, pero el criterio es del rubro. Cuatro respuestas valen más que cualquier especificación:

- **Formatos:** ¿qué pliegos y papeles son los habituales en tu trabajo?
- **Cotización:** ¿cómo cotizás hoy, por pliego, por millar o por pieza?
- **Troqueles:** ¿cómo los registrás, son propios o del cliente, llevás la cuenta de cortes?
- **Desperdicio:** ¿qué merma típica manejás en el corte y cómo la imputás?

Con eso, lo sumamos sobre el sistema que ya está en desarrollo, por fases y validándolo con tu uso real, paso a paso.

---

> Un sistema argentino para fabricar mejor, que crece rubro por rubro — y que ahora aprende a hablar de medidas, pliegos y troqueles.

Cotizar con la medida adentro, consumir el papel que el cálculo indica y saber cuánto le queda de vida útil a cada troquel, en un sistema hecho para el trabajo argentino.

- Repositorio: [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)
- Demo pública: [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/)
- Ver también: [Calzado](PRESENTACION_CALZADO.md) · [Servicios y estudios](PRESENTACION_SERVICIOS.md) · [Todas las propuestas](PRESENTACIONES.md)
