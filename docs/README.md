<div class="hero">
  <div>
    <h1>Vagnora ERP</h1>
    <p>El sistema completo para tu PyME argentina: vendé, cobrá, producí, controlá el stock y pagá sueldos desde un solo lugar, con facturación ARCA y conexión con tu tienda online.</p>
    <div class="hero-actions">
      <a class="btn-primary" href="https://vng-erp-production.up.railway.app/">Probar la demo pública</a>
    </div>
    <div class="hero-audiencias">
      <span class="hero-aud-label">¿Por dónde entro?</span>
      <a class="hero-aud" href="#/PRIMERA_IMPLEMENTACION">Soy usuario nuevo</a>
      <a class="hero-aud" href="#/PRODUCCION">Voy a implementar</a>
      <a class="hero-aud" href="#/API_PUBLICA">Soy desarrollador</a>
    </div>
  </div>
  <div>
    <img class="hero-shot" src="assets/manual/dashboard.png" alt="Panel general de Vagnora ERP con indicadores de ventas, cobros, pagos y stock" />
    <p class="hero-manual"><a href="#/MANUAL">Ver el manual ilustrado con capturas reales</a></p>
  </div>
</div>

**Estado: Beta activa.** El núcleo productivo es estable y usable en PyMEs locales; los criterios de salida a la 1.0 (homologación fiscal real, migraciones versionadas, operación probada en cliente) viven en [Reglas de desarrollo](DEVELOPMENT_RULES.md#20-criterios-de-evolución-plataforma-calidad-y-escala-orden-por-valoresfuerzo). **Repositorio:** [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)

## Objetivo de Vagnora, en lenguaje simple

**Que ninguna tarea se cargue dos veces y que los números cierren solos.** Hoy, en muchas PyMEs, la venta se anota en un lado, el stock en una planilla, el cobro en otro cuaderno y el contador arma todo de nuevo a fin de mes. Vagnora reemplaza esa cadena de copias por un solo circuito:

1. **Vendés** → baja el stock, sale el costo de lo vendido y queda registrado a quién cobrarle.
2. **Comprás o producís** → entra el stock y queda registrado a quién pagarle y por cuánto.
3. **Cobrás y pagás** → caja y bancos se mueven solos en los números, y la contabilidad se arma en el momento, no a fin de mes.

El resultado buscado es simple de enunciar: **saber cuánto tenés, cuánto te deben, cuánto debés y cuánto ganás en cada producto, sin estar persiguiendo papeles.**

## Beneficios para tu negocio

| Si hoy pasa esto… | Con Vagnora… |
|---|---|
| La misma operación se carga en dos o tres lugares | Se carga **una sola vez**: al confirmar una venta, el stock, la cuenta corriente, la caja y la contabilidad se actualizan juntos. |
| El stock de la planilla no coincide con el depósito | El stock solo cambia con movimientos registrados (recepciones, entregas, ajustes, conteos), así que **lo que figura es lo que hay** — y se puede auditar quién lo movió. |
| Te enterás tarde de que un cliente no pagó | La deuda vencida aparece en el panel y los recordatorios de cobro pueden salir **automáticamente**, con registro de cada gestión. |
| A fin de mes nadie sabe si ganó o perdió en un producto | Cada venta guarda su costo real (por lote, por etapa de producción o por taller externo), así que la rentabilidad se ve **por producto y por canal de venta**. |
| La tienda online vende y el negocio se entera después | Los pedidos de WooCommerce y Mercado Libre entran al sistema, reservan stock y se convierten en venta revisando entrega, cobro y depósito antes de confirmar. |
| El dueño pregunta "¿y cómo viene el mes?" | El panel general y los informes guardados muestran ventas, cobros, pagos, caja y alertas de stock del período, incluso con un **resumen automático por correo**. |

## ¿En qué se diferencia de otras opciones?

No hay un sistema "mejor" en abstracto: hay opciones pensadas para problemas distintos. La comparación honesta es esta:

| Necesidad | Papel y planillas | Un sistema de una sola cosa (solo factura, solo contabilidad…) | Vagnora |
|---|---|---|---|
| Facturación ARCA | Manual, comprobante por comprobante | Suele estar cubierta | Incluida, conectada con la venta, el cobro y el stock |
| Stock y producción | A ojo o en planillas paralelas | Generalmente fuera del sistema | Integrados: lotes, etapas, taller externo y costo real por producto |
| Caja, bancos e impuestos | Se arma a fin de mes | Es su fuerte, pero sin el negocio atrás | Integrados: los asientos salen de las operaciones del día a día |
| Venta, empleados, proyectos y tienda online | Todo por separado | Hay que sumar otro sistema por cada tema | Todo en el mismo lugar, con una sola ficha de cada cliente, proveedor y empleado |
| Dónde corre y qué pagás | En tu compu, sin costo de licencia | Suele ser un abono, a veces por usuario | En tu propia computadora o servidor, con **licencia abierta y sin pago por usuario**; lo podés usar en tu red local sin depender de internet |

**Lo que Vagnora hoy no es** (para que nadie se lleve una sorpresa): no es un servicio en la nube listo para abrir desde cualquier lado sin instalar nada — se instala en tu empresa y, si querés acceso desde afuera, se publica con acceso seguro (ver [Ponerlo en marcha de verdad](PRODUCCION.md)) —, y está en **versión beta activa**: el núcleo productivo es estable y usable, pero todavía estamos en el camino a la versión 1.0. El detalle pantalla por pantalla está en el [Manual de usuario](MANUAL.md) y el recorrido completo de cada módulo, en [Recorrido rápido por módulos](MODULOS.md).

## Empezar

<div class="feature-grid">
<div class="feature-card">
<h3>Primera implementación</h3>
De la instalación a la primera venta cobrada y la primera compra pagada.

[Empezar ahora](PRIMERA_IMPLEMENTACION.md)
</div>
<div class="feature-card">
<h3>Manual de usuario</h3>
Guía ilustrada por módulo, con pasos y capturas reales.

[Ir al manual](MANUAL.md)
</div>
<div class="feature-card">
<h3>Ponerlo en marcha de verdad</h3>
Instalarlo en tu empresa, con acceso seguro y copias de seguridad probadas.

[Guía de producción](PRODUCCION.md)
</div>
<div class="feature-card">
<h3>Conectar otros servicios</h3>
Tienda online, correo, mensajes y avisos automáticos.

[Ver integraciones](INTEGRACIONES.md)
</div>
</div>

## Qué puede hacer (en simple)

Detalle completo, módulo por módulo, en [Recorrido rápido por módulos](MODULOS.md):

- **Vender y cobrar:** presupuestos, ventas de mostrador con caja por cajero, factura electrónica ARCA, cobros en partes y comisiones de vendedores calculadas solas.
- **Saber qué tenés y qué producís:** stock por depósito y por lote, números de serie con garantía, órdenes de producción por etapas y trabajo en taller externo con recepción controlada.
- **Cuidar la plata:** caja y bancos, cheques y préstamos con sus vencimientos, contabilidad automática, libro IVA, calendario de impuestos y recordatorios de cobro automáticos.
- **Ver cómo viene el negocio:** panel del día a día, reportes guardados por correo, un pronóstico que sugiere qué comprar o producir, y un bot interno que responde consultas simples (stock, caja, vencimientos) solo a quien tiene permiso.
- **Organizar el trabajo:** proyectos con tareas en tablero, cronogramas, registro de horas, documentos y expedientes.
- **Trabajar con tu equipo:** fichas de empleados, licencias, sueldos, fichaje con clave personal en planta y control de horarios.
- **Vender también online:** pedidos de WooCommerce, Mercado Libre y Mercado Pago que entran al sistema, portal para que cada cliente vea sus comprobantes y conexión para otros programas.

## Documentación por audiencia

Cada documento tiene **una sola audiencia y una sola fuente de verdad**; los demás enlazan en vez de copiar. Si un cambio toca una pantalla, un flujo o un contrato, se actualiza en el mismo commit el documento de su audiencia (ver *Calidad documental* en [Reglas de desarrollo](DEVELOPMENT_RULES.md#14-optimización-declarativa-documentación-viva-y-tutoriales-continuos)):

La documentación se organiza en **4 pilares** (aprender / resolver / consultar / comprender); cada documento principal cumple un rol primario:

| Pilar | Audiencia | Dónde | Qué responde |
|---|---|---|---|
| Tutoriales (aprender) | Usuario nuevo | [Primera implementación](PRIMERA_IMPLEMENTACION.md) + tutoriales in-app (`public/modules/<mod>/tour.js`) | De cero a la primera operación funcionando, guiado |
| Guías prácticas (resolver) | Usuario operativo | [Manual de usuario](MANUAL.md), [Integraciones](INTEGRACIONES.md), [Producción](PRODUCCION.md), [Seguridad operativa](SEGURIDAD_OPERATIVA.md) | Cómo resolver cada tarea o configuración concreta |
| Referencia (consultar) | Integradores y desarrollo | [API pública](API_PUBLICA.md), [Specs técnicas](SPECS_TECNICAS.md), [Componentes](COMPONENTES.md) | Contrato exacto: endpoints, parámetros, errores y límites |
| Explicación (comprender) | Negocio y desarrollo | [Arquitectura](ARQUITECTURA.md), [Flujos funcionales](FLUJOS_FUNCIONALES.md), [Reglas de desarrollo](DEVELOPMENT_RULES.md), [Módulos](MODULOS.md) | Por qué el sistema funciona así: ciclos, decisiones y criterios |
| Histórico / planificación | Todas | [Cambios](CAMBIOS.md), [Completados](COMPLETADOS.md), [Roadmap](ROADMAP_Y_SPECS_PENDIENTES.md) | Qué se entregó (por versión), qué se cerró y qué sigue pendiente |

## Para desarrolladores

API REST versionada con API Keys por empresa, paginación y webhooks firmados. El contrato vive en el OpenAPI de cada instancia. Guía completa en [API pública](API_PUBLICA.md).

## Presentaciones y versiones

- [Vagnora para tu industria](PRESENTACIONES.md) — la propuesta por rubro: gráficas e imprentas, calzado, servicios y estudios, textil e indumentaria, y carpintería y muebles.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.
