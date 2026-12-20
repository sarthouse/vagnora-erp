# Presentación para gráficas e imprentas

Un sistema de gestión pensado para **fabricar**, listo para las gráficas: presupuestos, pedidos, producción por etapas, inventario de papel, facturación y portal del cliente, en un solo sistema y sin planillas paralelas.

- Repositorio: [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)
- Demo pública: [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/)

## Qué es Vagnora ERP

*El proyecto*

Un sistema integral para PyMEs, en desarrollo activo y en constante mejora, con los datos en poder de la empresa. Todos los módulos comparten la misma información: lo que se carga una vez queda disponible en ventas, stock, producción, tesorería y contabilidad.

<div class="flow-steps">
</div>

## Pensado para tu red de trabajo

*Despliegue*

El sistema nació para correr adentro de la oficina, con los datos en tu propio servidor. Cómo lo exponés es tu elección:

La demo pública que enlazamos en la portada corre en modo aislado por visitante: sirve para mirar, no guarda tus datos.

<div class="feature-grid">
<div class="feature-card">
<h3>Solo en tu oficina</h3>
Local o red de área local: ningún dato sale de tu red. Es la forma más simple y la que más recomendamos para empezar.
</div>
<div class="feature-card">
<h3>VPN privada</h3>
WireGuard o Tailscale: acceso remoto para vos y tu equipo sin exponer nada a internet. Cero exposición pública y la misma experiencia que en la oficina.
</div>
<div class="feature-card">
<h3>Dominio público</h3>
Con dominio propio y HTTPS, para dar acceso amplio o a clientes. Es la opción más visible: requiere los cuidados habituales de cualquier sistema expuesto.
</div>
</div>

## Módulos que una gráfica ya puede aprovechar

*Lo que ya existe*

Sin adaptar nada, gran parte del circuito de una imprenta ya está cubierto.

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
</div>

## Proyectos y tareas, el seguimiento del trabajo

*Seguimiento*

Cada trabajo puede vivir como proyecto, con su gente y sus vencimientos a la vista:

Y con el portal del cliente, cada parte ve lo suyo: el taller sus tareas, el empleado su legajo y licencias, el cliente sus comprobantes.

<div class="feature-grid">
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
Calendario unificado, documentos, hojas de cálculo, tableros, archivos y expedientes por trabajo, en un solo lugar.
</div>
</div>

## Facturación electrónica, con tus certificados en casa

*Fiscal*

La emisión se autoriza contra ARCA en el momento de facturar, pero todo el material sensible queda en tu servidor:

<div class="feature-grid">
<div class="feature-card">
<h3>Certificados siempre locales</h3>
El certificado y la llave privada de AFIP viven en tu servidor, nunca se suben a ningún servicio intermedio y no salen de tu red.
</div>
<div class="feature-card">
<h3>Sin exposición, sin filtración</h3>
Trabajando solo en local o por VPN, no hay superficie pública que atacar: la única salida a internet es la consulta puntual de autorización al emitir cada comprobante.
</div>
</div>

## Lo que sumamos para tu trabajo: medidas, pliegos y troqueles

*Adaptación*

El sistema ya sabe producir y costear. Para acompañar al rubro gráfico suma estas tres piezas, pensadas con criterio general:

<div class="feature-grid">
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
</div>

## Cómo quedaría un trabajo típico

*Flujo completo*

El mismo circuito de siempre, con las medidas adentro desde la cotización:

| Momento | Qué pasa en el sistema |
|---|---|
| Cotización | El presupuesto se carga con la medida de la pieza: muestra piezas por pliego, pliegos a consumir y desperdicio, con el precio de la lista del cliente. |
| Pedido | Al aprobarse, nace el pedido de producción con la curva de cantidades ya cargada. |
| Producción | La orden sigue sus etapas; la de troquelado lleva el troquel asignado y consume el papel que dice la imposición, no el que se cargó a ojo. |
| Tercerizado | Si troquela una imprenta externa, el papel sale con remito a taller y vuelve con control de recepción y merma. |
| Entrega y cobro | Remito al cliente, factura electrónica y cuenta corriente, todo desde el mismo circuito. |

## Para cualquier rubro argentino, con tu trabajo como primer caso

*Multirrubro*

Las tres piezas no son exclusivas de la gráfica: son el mismo problema con otros nombres en cada rubro.

<div class="feature-grid">
<div class="feature-card">
<h3>La misma idea, otros nombres</h3>
- **Gráfica:** troquel, pliego, imposición.
- **Calzado:** molde de suela, cuero, pares por cuero.
- **Textil:** molde de prenda, mesa de corte, piezas por paño.
- **Carpintería:** plantilla, placa de MDF, piezas por placa.
</div>
<div class="feature-card">
<h3>Qué significa para vos</h3>
Una sola implementación que se reutiliza: cada rubro se configura con sus catálogos —etapas, formatos, unidades y recursos— sobre la misma base. Lo que se aprende en una gráfica sirve después en cualquier taller que corta desde un formato fijo.
</div>
</div>

## Para qué se necesita tu mirada

*Tu experiencia*

La construcción es técnica, pero el criterio es del rubro. Cuatro respuestas valen más que cualquier especificación:

- **Formatos:** ¿qué pliegos y papeles son los habituales en tu trabajo?
- **Cotización:** ¿cómo cotizás hoy —por pliego, por millar, por pieza?
- **Troqueles:** ¿cómo los registrás?, ¿son propios o del cliente?, ¿llevás la cuenta de cortes?
- **Desperdicio:** ¿qué merma típica manejás en el corte y cómo la imputás?

Con eso, lo sumamos sobre el sistema que ya está en desarrollo, por fases y validándolo con tu uso real, paso a paso.

---

> Un sistema argentino para fabricar mejor, que crece rubro por rubro — y que ahora aprende a hablar de medidas, pliegos y troqueles.

Cotizar con la medida adentro, consumir el papel que el cálculo indica y saber cuánto le queda de vida útil a cada troquel, en un sistema hecho para el trabajo argentino.

- Repositorio: [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)
- Demo pública: [vng-erp-production.up.railway.app](https://vng-erp-production.up.railway.app/)
- Ver también: [Servicios y estudios](PRESENTACION_SERVICIOS.md) · [Todas las propuestas](PRESENTACIONES.md)
