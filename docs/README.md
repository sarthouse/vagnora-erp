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
      <a class="hero-aud" href="#/MANUAL">Soy comerciante</a>
      <a class="hero-aud" href="#/CONTADORES">Soy contador</a>
      <a class="hero-aud" href="#/API_PUBLICA">Soy desarrollador</a>
    </div>
  </div>
  <div>
    <img class="hero-shot" src="assets/manual/dashboard.png" alt="Panel general de Vagnora ERP con indicadores de ventas, cobros, pagos y stock" />
    <p class="hero-manual"><a href="#/MANUAL">Ver el manual ilustrado con capturas reales</a></p>
  </div>
</div>

**Estado: Beta activa.** El núcleo productivo es estable y usable en PyMEs locales; los criterios de salida a la 1.0 (homologación fiscal real, migraciones versionadas, operación probada en cliente) viven en [Reglas de desarrollo](DEVELOPMENT_RULES.md#20-criterios-de-evolución-plataforma-calidad-y-escala-orden-por-valoresfuerzo). **Repositorio:** [github.com/sarthouse/vagnora-erp](https://github.com/sarthouse/vagnora-erp)

## ¿Para qué sirve Vagnora?

**Para que ninguna tarea se cargue dos veces y los números cierren solos.** Hoy, en muchas PyMEs, la venta se anota en un lado, el stock en una planilla, el cobro en otro cuaderno y el contador arma todo de nuevo a fin de mes. Vagnora reemplaza esa cadena de copias por un solo circuito:

1. **Vendés** → baja el stock, sale el costo de lo vendido y queda registrado a quién cobrarle.
2. **Comprás o producís** → entra el stock y queda registrado a quién pagarle y por cuánto.
3. **Cobrás y pagás** → caja y bancos se mueven solos en los números, y la contabilidad se arma en el momento, no a fin de mes.

Un ejemplo: vendés una campera en cuotas en el mostrador. En ese momento baja de tu stock, queda el costo que te dejó, nace la deuda del cliente y se asienta la venta; cuando el cliente paga cada cuota, el dinero entra en caja sin volver a cargar nada. En resumen: **saber cuánto tenés, cuánto te deben, cuánto debés y cuánto ganás en cada producto, sin estar persiguiendo papeles.**

## Qué cambia en tu negocio

| Si hoy pasa esto… | Con Vagnora… |
|---|---|
| El stock de la planilla no coincide con el depósito | El stock solo cambia con movimientos registrados (recepciones, entregas, ajustes, conteos), así que **lo que figura es lo que hay**, y se puede ver quién lo movió. |
| Te enterás tarde de que un cliente no pagó | La deuda vencida aparece en el panel y los recordatorios de cobro pueden salir **automáticamente**, con registro de cada gestión. |
| A fin de mes nadie sabe si ganó o perdió en un producto | Cada venta guarda su costo real (por lote, por etapa de producción o por taller externo), así que la rentabilidad se ve **por producto y por canal de venta**. |
| La tienda online vende y el negocio se entera después | Los pedidos de WooCommerce y Mercado Libre entran al sistema, reservan stock y se convierten en venta revisando entrega, cobro y depósito antes de confirmar. |

## ¿Para quién encaja?

Para PyMEs argentinas que venden, compran y muchas veces producen. Si tenés un comercio de mostrador (con o sin tienda online), el preset **Genérico** del asistente inicial más el POS te deja vendiendo y cobrando el primer día. Si tu negocio es de alguno de estos rubros, Vagnora ya trae cargadas las unidades, categorías y etapas típicas de tu trabajo: [calzado](PRESENTACION_CALZADO.md), [gráficas e imprentas](PRESENTACION_GRAFICA.md), [textil e indumentaria](PRESENTACION_TEXTIL.md), [carpintería y muebles](PRESENTACION_CARPINTERIA.md) y [servicios y estudios](PRESENTACION_SERVICIOS.md).

**No encaja si:**

- Buscás un servicio en la nube para abrir sin instalar nada: Vagnora se instala en tu empresa y, para acceder desde afuera, se publica con acceso seguro (ver [Ponerlo en marcha de verdad](PRODUCCION.md)).
- Necesitás hoy una versión 1.0 cerrada: está en **beta activa** (ver el estado arriba); el núcleo productivo es estable y usable, pero el camino a la 1.0 sigue abierto.

## Frente a otras opciones

La elección depende de qué problema querés resolver. Antes de decidir, conviene responder tres preguntas sobre cualquier opción (papel y planillas, un sistema de una sola cosa —solo factura, solo contabilidad…— o Vagnora):

| Pregunta | Papel y planillas | Un sistema de una sola cosa | Vagnora |
|---|---|---|---|
| ¿Qué incluye, además de facturar? | Cada tema se lleva por separado: stock en una planilla, cobros en otra, producción a ojo | Suele cubrir bien su tema y dejar el resto afuera: para el resto hay que sumar otro sistema | Venta, stock, producción, caja, contabilidad, sueldos y tienda online en un mismo circuito, con una sola ficha de cada cliente, proveedor y empleado |
| ¿Qué pagás? | Sin licencia, pero con horas de carga repetida y armado de fin de mes | Depende del proveedor: suele ser un abono, a veces por usuario | **Licencia abierta, sin pago por usuario.** Tu gasto es tu equipo o servidor, y la ayuda de instalación si la contratás |
| ¿Dónde quedan tus datos y qué pasa sin internet? | En tu compu, sin respaldo probado | Donde decida el proveedor | En tu propia computadora o servidor, con copias de seguridad que se prueban restaurando. El trabajo diario corre en tu red local sin internet; las funciones online (tienda, correo) sí necesitan conexión |

## Qué necesitás para empezar

- **Una computadora o servidor** de tu empresa donde quede instalado (puede ser la PC de tu oficina o tu red local).
- **Los datos básicos de tu negocio**: razón social, CUIT y condición frente al IVA; tu rubro; tus productos con precios; el stock que tenés hoy; y tus clientes y proveedores. Nada de esto se tipea dos veces: se carga una vez, o se importa en lote desde planillas u otro sistema.
- **Opcional, para vender online**: tu tienda de WooCommerce o Mercado Libre y una conexión para publicar el acceso (ver [Conectar otros servicios](INTEGRACIONES.md)).

Si querés verlo antes de instalar, la [demo pública](https://vng-erp-production.up.railway.app/) muestra el sistema con datos de ejemplo: recorriendo el **Panel general** (cómo viene el mes), una **venta o el POS** del mostrador y **Productos e inventario** (qué hay en cada depósito) se entiende el circuito completo en pocos minutos.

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

## Qué podés hacer con Vagnora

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
| Guías prácticas (resolver) | Usuario operativo y contador | [Manual de usuario](MANUAL.md), [Para contadores](CONTADORES.md), [Integraciones](INTEGRACIONES.md), [Producción](PRODUCCION.md), [Seguridad operativa](SEGURIDAD_OPERATIVA.md) | Cómo resolver cada tarea o configuración concreta; el cierre mensual y fiscal, en orden |
| Referencia (consultar) | Integradores y desarrollo | [API pública](API_PUBLICA.md), [Specs técnicas](SPECS_TECNICAS.md), [Componentes](COMPONENTES.md) | Contrato exacto: endpoints, parámetros, errores y límites |
| Explicación (comprender) | Negocio y desarrollo | [Arquitectura](ARQUITECTURA.md), [Flujos funcionales](FLUJOS_FUNCIONALES.md), [Reglas de desarrollo](DEVELOPMENT_RULES.md), [Módulos](MODULOS.md) | Por qué el sistema funciona así: ciclos, decisiones y criterios |
| Histórico / planificación | Todas | [Cambios](CAMBIOS.md), [Completados](COMPLETADOS.md), [Roadmap](ROADMAP_Y_SPECS_PENDIENTES.md) | Qué se entregó (por versión), qué se cerró y qué sigue pendiente |

## Para desarrolladores

API REST versionada con API Keys por empresa, paginación y webhooks firmados. El contrato vive en el OpenAPI de cada instancia. Guía completa en [API pública](API_PUBLICA.md).

## Presentaciones y versiones

- [Vagnora para tu industria](PRESENTACIONES.md) — la propuesta por rubro: gráficas e imprentas, calzado, servicios y estudios, textil e indumentaria, y carpintería y muebles.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.
