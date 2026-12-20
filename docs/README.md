<div class="hero">
  <div class="hero-text">
    <span class="badge-version">v0.7.1</span>
    <h1>Vagnora ERP</h1>
    <p>ERP local-first en Node.js + SQLite con cero dependencias runtime: ventas, producción, stock, tesorería, sueldos, proyectos e integraciones en una sola aplicación para PyMEs argentinas.</p>
    <div class="hero-actions">
      <a class="btn-primary" href="https://vng-erp-production.up.railway.app" target="_blank" rel="noopener">Probar Demo</a>
      <a class="btn-secondary" href="https://github.com/sarthouse/vagnora-erp" target="_blank" rel="noopener">Ver en GitHub</a>
    </div>
    <p class="hero-manual"><a href="MANUAL.md">Ver el manual ilustrado por módulo</a></p>
    <div class="hero-stats">
      <span>0 dependencias runtime</span><span>SQLite local-first</span><span>620 tests en CI</span>
    </div>
  </div>
  <img class="hero-shot" src="assets/manual/dashboard.png" alt="Panel general de Vagnora ERP">
</div>

## Capacidades

<div class="feature-grid">
  <a class="feature-card" href="MANUAL.md#ventas">
    <h3>Ventas, POS y Catálogo público</h3>
    <ul>
      <li>Facturación ARCA/AFIP, presupuestos y POS con caja propia</li>
      <li>Catálogo público por slug con pedido de presupuesto</li>
      <li>Comisiones de vendedores y comisionistas</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
  <a class="feature-card" href="MANUAL.md#productos-e-inventario">
    <h3>Inventario, MRP y Rutas de stock</h3>
    <ul>
      <li>Lotes FEFO/FIFO con CMV real y series con garantía</li>
      <li>Órdenes por etapas y taller externo (facón) con QC</li>
      <li>Reglas push/pull entre ubicaciones con guarda anti-bucle</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
  <a class="feature-card" href="MANUAL.md#herramientas-crediticias">
    <h3>Tesorería, Contabilidad y Crédito</h3>
    <ul>
      <li>Partida doble automática y libro IVA</li>
      <li>Cheques y eCheqs con vencimiento en el calendario</li>
      <li>Préstamos con cuotas automáticas y carpeta de crédito en PDF</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
  <a class="feature-card" href="MANUAL.md#kiosco-de-fichaje-y-control-horario">
    <h3>RRHH, Nómina y Kiosco</h3>
    <ul>
      <li>Legajos, CCT versionados, anticipos y alertas de ausentismo</li>
      <li>Kiosco <code>/fichaje</code> con PIN por empleado, sin sesión</li>
      <li>Control horario PDF/CSV con llegadas tarde</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
  <a class="feature-card" href="MANUAL.md#proyectos">
    <h3>Proyectos y Expedientes</h3>
    <ul>
      <li>Kanban, Gantt, etiquetas, checklists y timer en vivo</li>
      <li>Miembros con roles, hitos y sprints, Markdown y firma electrónica</li>
      <li>Expedientes jerárquicos con documentos cifrados</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
  <a class="feature-card" href="MANUAL.md#canales-de-venta">
    <h3>Integraciones y API</h3>
    <ul>
      <li>API REST con OpenAPI vivo y webhooks firmados HMAC</li>
      <li>Portal de clientes y casos de soporte/RMA</li>
      <li>Proveedores transaccionales con credenciales cifradas</li>
    </ul>
    <span class="card-link">Ver en el manual</span>
  </a>
</div>

## Un flujo, cero fricción

<div class="flow-steps">
  <div class="flow-step"><span class="flow-num">1</span><strong>Venta</strong><span>Presupuesto, POS y facturación ARCA</span></div>
  <span class="flow-arrow" aria-hidden="true">›</span>
  <div class="flow-step"><span class="flow-num">2</span><strong>Stock</strong><span>Lotes, series y operaciones netas</span></div>
  <span class="flow-arrow" aria-hidden="true">›</span>
  <div class="flow-step"><span class="flow-num">3</span><strong>Tesorería</strong><span>Cobros, pagos, cheques y flujo</span></div>
  <span class="flow-arrow" aria-hidden="true">›</span>
  <div class="flow-step"><span class="flow-num">4</span><strong>Contabilidad</strong><span>Partida doble automática, libro IVA</span></div>
  <span class="flow-arrow" aria-hidden="true">›</span>
  <div class="flow-step"><span class="flow-num">5</span><strong>Personas</strong><span>Nómina CCT, fichajes y vencimientos</span></div>
</div>

<div class="rubro-band">
  <div>
    <h3>Propuestas por rubro</h3>
    <p>El mismo ERP contado desde cada industria: qué resuelve en el mostrador, con sus módulos clave.</p>
  </div>
  <div class="rubro-links">
    <a href="presentaciones/grafica.html">Gráficas e imprentas</a>
    <a href="presentaciones/servicios.html">Servicios y estudios</a>
    <a href="presentaciones/index.html">Todos los rubros</a>
  </div>
</div>

## Para desarrolladores

API REST versionada con API Keys por empresa, paginación, rate-limit con `Retry-After` y webhooks salientes firmados HMAC. El contrato completo vive en el OpenAPI de cada instancia (`GET /api/docs/openapi.json`).

```bash
curl -H "Authorization: Bearer TU_API_KEY" https://tu-instancia/api/v1/ventas
```

Guía completa en [API pública](API_PUBLICA.md).

## Arquitectura — por qué Vagnora

- **Cero dependencias runtime:** Node.js puro + SQLite nativo, sin build step ni `npm install` de terceros.
- **Local-first multi-empresa:** una instancia por cliente, aislamiento por empresa dentro de cada base y bases separadas por sesión.
- **PDFs declarativos:** un único motor de impresión alimenta comprobantes, remitos, etiquetas y reportes (siempre por GET, en pestaña nueva).
- **Auditorías en CI:** reglas de arquitectura, seguridad y diseño visual verifican cada cambio antes de integrarlo.

## Documentación

- [Recorrido rápido por módulos](MODULOS.md) — capacidades nuevas: catálogo público, rutas push/pull, proyectos, préstamos y kiosco.
- [Manual de usuario](MANUAL.md) — guía ilustrada por módulo, con pasos y capturas reales.
- [Primera implementación](PRIMERA_IMPLEMENTACION.md) — de la instalación a la primera venta cobrada y la primera compra pagada.
- [Guía para integradores (API pública)](API_PUBLICA.md) — API Keys, paginación, errores, webhooks firmados y OpenAPI vivo.
- [Producción y despliegue](PRODUCCION.md) — instalación, reverse proxy, HTTPS, backups y checklist de salida.
- [Integraciones](INTEGRACIONES.md) — canales, correo, Slack y el worker compartido.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.

<div class="cta-band">
  <h3>Probalo en 2 minutos</h3>
  <p>Demo pública con datos de ejemplo: entrá, recorré los módulos y fijate si encaja con tu operación.</p>
  <a class="btn-primary" href="https://vng-erp-production.up.railway.app" target="_blank" rel="noopener">Abrir la demo</a>
</div>
