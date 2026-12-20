<div class="hero">
  <span class="badge-version">v0.7.1</span>
  <h1>Vagnora ERP</h1>
  <p>ERP local-first en Node.js + SQLite con cero dependencias runtime: ventas, producción, stock, tesorería, sueldos, proyectos e integraciones en una sola aplicación para PyMEs argentinas.</p>
  <div class="hero-actions">
    <a class="btn-primary" href="https://vng-erp-production.up.railway.app" target="_blank" rel="noopener">Probar Demo</a>
    <a class="btn-secondary" href="https://github.com/sarthouse/vagnora-erp" target="_blank" rel="noopener">Ver en GitHub</a>
  </div>
</div>

<p><a href="manual/index.html">Ver el manual ilustrado</a> · <a href="manual/manual.pdf">Descargar el manual en PDF</a></p>


## Capacidades

<div class="feature-grid">
  <div class="feature-card">
    <h3>Ventas, POS y Catálogo público</h3>
    <ul>
      <li>Facturación ARCA/AFIP, presupuestos y POS con caja propia</li>
      <li>Catálogo público por slug con pedido de presupuesto</li>
      <li>Comisiones de vendedores y comisionistas</li>
    </ul>
  </div>
  <div class="feature-card">
    <h3>Inventario, MRP y Rutas de stock</h3>
    <ul>
      <li>Lotes FEFO/FIFO con CMV real y series con garantía</li>
      <li>Órdenes por etapas y taller externo (facón) con QC</li>
      <li>Reglas push/pull entre ubicaciones con guarda anti-bucle</li>
    </ul>
  </div>
  <div class="feature-card">
    <h3>Tesorería, Contabilidad y Crédito</h3>
    <ul>
      <li>Partida doble automática y libro IVA</li>
      <li>Cheques y eCheqs con vencimiento en el calendario</li>
      <li>Préstamos con cuotas automáticas y carpeta de crédito en PDF</li>
    </ul>
  </div>
  <div class="feature-card">
    <h3>RRHH, Nómina y Kiosco</h3>
    <ul>
      <li>Legajos, CCT versionados, anticipos y alertas de ausentismo</li>
      <li>Kiosco <code>/fichaje</code> con PIN por empleado, sin sesión</li>
      <li>Control horario PDF/CSV con llegadas tarde</li>
    </ul>
  </div>
  <div class="feature-card">
    <h3>Proyectos y Expedientes</h3>
    <ul>
      <li>Kanban, Gantt, etiquetas, checklists y timer en vivo</li>
      <li>Miembros con roles, hitos y sprints, Markdown y firma electrónica</li>
      <li>Expedientes jerárquicos con documentos cifrados</li>
    </ul>
  </div>
  <div class="feature-card">
    <h3>Integraciones y API</h3>
    <ul>
      <li>API REST con OpenAPI vivo y webhooks firmados HMAC</li>
      <li>Portal de clientes y casos de soporte/RMA</li>
      <li>Proveedores transaccionales con credenciales cifradas</li>
    </ul>
  </div>
</div>

## Arquitectura — por qué Vagnora

- **Cero dependencias runtime:** Node.js puro + SQLite nativo, sin build step ni `npm install` de terceros.
- **Local-first multi-empresa:** una instancia por cliente, aislamiento por empresa dentro de cada base y bases separadas por sesión.
- **PDFs declarativos:** un único motor de impresión alimenta comprobantes, remitos, etiquetas y reportes (siempre por GET, en pestaña nueva).
- **Auditorías en CI:** reglas de arquitectura, seguridad y diseño visual verifican cada cambio antes de integrarlo.

## Documentación

- [Recorrido rápido por módulos](MODULOS.md) — capacidades nuevas: catálogo público, rutas push/pull, proyectos, préstamos y kiosco.
- [Primera implementación](PRIMERA_IMPLEMENTACION.md) — de la instalación a la primera venta cobrada y la primera compra pagada.
- [Guía para integradores (API pública)](API_PUBLICA.md) — API Keys, paginación, errores, webhooks firmados y OpenAPI vivo (`GET /api/docs/openapi.json`).
- [Producción y despliegue](PRODUCCION.md) — instalación, reverse proxy, HTTPS, backups y checklist de salida.
- [Integraciones](INTEGRACIONES.md) — canales, correo, Slack y el worker compartido.
- [Presentaciones por rubro](presentaciones/index.html) — la propuesta para gráficas, calzado, textil, carpintería y servicios.
- [Resumen de versiones](CAMBIOS.md) — qué trae cada release.
