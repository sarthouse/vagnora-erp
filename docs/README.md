<div class="hero">
  <div>
    <h1>Vagnora ERP</h1>
    <p>ERP local-first en Node.js + SQLite, sin dependencias runtime: ventas, producción, stock, tesorería, sueldos, proyectos e integraciones en una sola aplicación para PyMEs argentinas.</p>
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
<h3>Producción</h3>
Instalación, reverse proxy, HTTPS, backups y checklist de salida.

[Guía de producción](PRODUCCION.md)
</div>
<div class="feature-card">
<h3>Integraciones</h3>
Canales online, correo, Slack y el worker compartido.

[Ver integraciones](INTEGRACIONES.md)
</div>
</div>

## Capacidades

Detalle completo en [Recorrido rápido por módulos](MODULOS.md):

- **Ventas y mostrador:** presupuestos, facturación fiscal ARCA/AFIP, POS con caja, cobros parciales y comisiones.
- **Inventario y producción:** lotes con CMV real, series con garantía, órdenes por etapas y taller externo.
- **Finanzas:** tesorería y bancos, cheques y préstamos, contabilidad de partida doble con estados contables, libro IVA, calendario fiscal y cobranza automática.
- **Informes y bot:** reportes a medida y tableros (BI) con envíos programados por correo, pronóstico de ventas que sugiere compras/producción, y bot de Conversaciones con comandos y consultas en lenguaje natural de solo lectura.
- **Proyectos:** tareas en Kanban, hitos y sprints, timer de horas, documentos con Markdown y expedientes.
- **Personas:** legajos, licencias, sueldos, fichajes con PIN y control horario.
- **Canales:** WooCommerce, Mercado Libre y Mercado Pago, con portal de clientes y API pública.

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
