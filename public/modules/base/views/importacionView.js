import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, exportRowsToCSV } from '../../../lib/format.js';
import { mountFileDropzone } from '../../../lib/avatarUploader.js';
import { mountViewSchema, showConfirmModal, renderDataTable } from '../../../lib/engine/index.js';

let activeImportTab = 'csv';

const CSV_TEMPLATES = {
  contactos: {
    filename: 'plantilla_contactos.csv',
    hint: 'Columnas clave: nombre (obligatorio), cuit, condicion_iva (RI/Monotributo/Exento/CF), categoria (ej. Insumos, Servicios), iibb_numero, regimen_iibb, provincia, contacto_padre y tipo_contacto, banco, cbu_cvu, alias.',
    headers: ['nombre', 'razon_social', 'tipo_documento', 'cuit', 'condicion_iva', 'iibb_numero', 'regimen_iibb', 'categoria', 'es_cliente', 'es_proveedor', 'es_taller', 'contacto_padre', 'tipo_contacto', 'sector', 'telefono', 'email', 'direccion', 'localidad', 'provincia', 'codigo_postal', 'banco', 'cbu_cvu', 'alias', 'observaciones'],
    rows: [
      ['Zapatería Centro', 'Zapatería Centro SRL', 'CUIT', '30-12345678-9', 'Responsable Inscripto', '901-123456-7', 'convenio_multilateral', 'Mayorista', '1', '0', '0', '', 'principal', '', '11-4455-6677', 'compras@ejemplo.com', 'Av. Principal 123', 'CABA', 'CABA', '1000', '', '', '', 'Cliente mayorista'],
      ['Curtiembre Sur', 'Curtiembre Sur SA', 'CUIT', '30-98765432-1', 'Responsable Inscripto', '902-987654-3', 'local', 'Insumos / Productos', '0', '1', '0', '', 'principal', '', '11-4400-1122', 'ventas@curtiembre.com', 'Calle Industrial 450', 'Avellaneda', 'Buenos Aires', '1870', 'Galicia', '0070012345678901234567', 'CURTIEMBRE.SUR', 'Proveedor principal'],
      ['María López (Admin)', '', '', '', '', '', '', '', '0', '1', '0', 'Curtiembre Sur', 'facturacion', 'Administración', '11-4400-1123', 'facturacion@curtiembre.com', '', '', '', '', '', '', '', 'Enviar órdenes de pago aquí'],
    ],
  },
  productos: {
    filename: 'plantilla_productos.csv',
    hint: 'Columnas clave: codigo, nombre (obligatorio), tipo, categoria, se_fabrica, se_compra, se_vende, costo, precio, stock, proveedor, codigo_proveedor, precio_proveedor.',
    headers: ['codigo', 'nombre', 'tipo', 'categoria', 'se_fabrica', 'se_compra', 'se_vende', 'requiere_lote', 'costo', 'precio', 'alicuota_iva', 'udm', 'stock', 'proveedor', 'codigo_proveedor', 'precio_proveedor', 'moneda_proveedor', 'cantidad_minima', 'multiplo_compra', 'lead_time_dias', 'prioridad_proveedor'],
    rows: [
      ['MOD-01', 'Bota Urbana Clásica', 'almacenable', 'Calzado', '1', '0', '1', '1', '22000', '48000', '21', 'pares', '0', '', '', '', '', '', '', '', ''],
      ['INS-CUERO', 'Cuero Vacuno Negro', 'almacenable', 'Insumos', '0', '1', '0', '0', '8500', '0', '21', 'metros', '50', 'Curtiembre Sur', 'CS-CUERO-01', '8500', 'ARS', '10', '10', '5', '1'],
    ],
  },
  recetas: {
    filename: 'plantilla_recetas.csv',
    hint: 'Cada fila define una línea de insumo y su etapa. Las filas con igual plantilla + receta_nombre se agrupan en una misma receta.',
    headers: ['plantilla_codigo', 'plantilla_nombre', 'receta_nombre', 'referencia', 'activa', 'notas', 'etapa_orden', 'etapa_nombre', 'etapa_dias', 'etapa_costo', 'taller_nombre', 'cuenta_codigo', 'insumo_sku', 'insumo_nombre', 'coeficiente', 'udm_receta', 'variantes'],
    rows: [
      ['MOD-01', 'Bota Urbana Clásica', 'Receta Bota Urbana', 'BOM-001', '1', 'Producción estándar', '1', 'Cortado', '2', '500', '', '', 'INS-CUERO', 'Cuero Vacuno Negro', '0.45', 'metros', ''],
      ['MOD-01', 'Bota Urbana Clásica', 'Receta Bota Urbana', 'BOM-001', '1', 'Producción estándar', '2', 'Armado', '3', '800', '', '', 'BASE-38', 'Base Goma (38)', '1', 'pares', 'Talle: 38'],
    ],
  },
};

function parseCsvText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const lines = [];
  let row = [];
  let val = '';
  let inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQ) {
      if (ch === '"' && clean[i + 1] === '"') { val += '"'; i++; }
      else if (ch === '"') inQ = false;
      else val += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',' || ch === ';') {
      row.push(val.trim());
      val = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(val.trim());
      if (row.some(c => c !== '')) lines.push(row);
      row = [];
      val = '';
    } else {
      val += ch;
    }
  }
  row.push(val.trim());
  if (row.some(c => c !== '')) lines.push(row);
  if (lines.length < 2) return [];
  const headers = lines[0].map(h => h.trim().toLowerCase());
  return lines.slice(1).map(cols => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
    return obj;
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function downloadJsonFile(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function renderImportacionView() {
  const root = document.getElementById('app-view');
  let csvRows = [];
  let xlsxBase64Archivo = null;
  let csvEntity = 'contactos';
  let jsonPayload = null;
  let jsonEntity = 'cuentas_contables';
  let jsonMode = 'upsert';
  let defaultsCsv = {};
  let defaultsJson = {};

  const normalizarResultado = (res) => ({
    total: res?.total ?? 0,
    creados: Number(res?.creados ?? res?.created ?? 0),
    actualizados: Number(res?.actualizados ?? res?.updated ?? 0),
    omitidos: Number(res?.omitidos ?? res?.skipped ?? 0),
    errores: Array.isArray(res?.errores) ? res.errores : (Array.isArray(res?.errors) ? res.errors : []),
  });

  const erroresHtml = (errores) => errores.length
    ? `<ul class="mt-sm mb-0">${errores.map((e) => `<li class="text-xs"><strong>Fila ${esc(e.fila ?? '-')}</strong> · ${esc(e.campo || 'registro')}: ${esc(e.motivo || e.message || JSON.stringify(e))}</li>`).join('')}</ul>`
    : '';

  const renderResultadoImportacion = (box, res, { dryRun = false } = {}) => {
    if (!box) return;
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="card-body">
        <h3>${dryRun ? 'Resultado de la simulación' : 'Resultado de la importación'}</h3>
        <p class="mb-0">Total: <strong>${res.total}</strong> · Creados: <strong>${res.creados}</strong> · Actualizados: <strong>${res.actualizados}</strong> · Omitidos: <strong>${res.omitidos}</strong> · Errores: <strong>${res.errores.length}</strong></p>
        ${erroresHtml(res.errores)}
      </div>`;
  };

  const renderPreviewPanel = (box, preview, { prefix, defaults, onReprevisualizar }) => {
    if (!box) return;
    box.classList.remove('hidden');
    const cols = preview.columnas?.esperadas?.length ? preview.columnas.esperadas : (preview.columnas?.detectadas || []);
    const aplicadas = Object.entries(defaults || {});
    box.innerHTML = `
      <div class="card-body">
        <h3>Previsualización</h3>
        <p>Total: <strong>${preview.total}</strong> · Crearían: <strong>${preview.creados}</strong> · Actualizarían: <strong>${preview.actualizados}</strong> · Omitidos: <strong>${preview.omitidos}</strong> · Con error: <strong>${preview.errores.length}</strong> <span class="text-muted text-xs">(corrida en seco: no guardó nada)</span></p>
        <p class="text-xs mb-0"><strong>Columnas detectadas:</strong> ${esc((preview.columnas?.detectadas || []).join(', ') || 'ninguna')}</p>
        ${preview.columnas?.obligatoriasFaltantes?.length ? `<p class="text-xs text-danger mb-0 mt-xs"><strong>Faltan columnas obligatorias:</strong> ${esc(preview.columnas.obligatoriasFaltantes.join(', '))}. Esas filas van a fallar en la simulación.</p>` : ''}
        ${preview.columnas?.faltantes?.length ? `<p class="text-xs text-muted mb-0 mt-xs">No vienen de la plantilla: ${esc(preview.columnas.faltantes.join(', '))}</p>` : ''}
        ${preview.columnas?.desconocidas?.length ? `<p class="text-xs text-muted mb-0 mt-xs">Columnas no reconocidas (se ignoran al importar): ${esc(preview.columnas.desconocidas.join(', '))}</p>` : ''}
        <div class="mt-md">
          <strong class="text-sm">Valores por defecto</strong>
          <p class="text-xs text-muted mb-sm">Se aplican a las celdas vacías o faltantes al previsualizar e importar.</p>
          <div class="flex gap-sm flex-wrap">
            <select id="${prefix}-default-col" aria-label="Columna para el valor por defecto">${cols.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
            <input type="text" id="${prefix}-default-val" placeholder="Valor por defecto" aria-label="Valor por defecto">
            <button type="button" class="btn btn-sm" id="${prefix}-default-add">Agregar valor por defecto</button>
          </div>
          ${aplicadas.length ? `<div class="flex gap-sm flex-wrap mt-sm">${aplicadas.map(([c, v]) => `<span class="badge badge-muted">${esc(c)} = ${esc(v)} <button type="button" class="btn btn-sm" data-default-quitar="${esc(c)}" title="Quitar valor por defecto" aria-label="Quitar valor por defecto de ${esc(c)}">×</button></span>`).join('')}</div>` : ''}
        </div>
        <div id="${prefix}-preview-tabla" class="mt-md"></div>
        ${preview.errores.length ? `<h4 class="mt-md">Errores de la simulación</h4>${erroresHtml(preview.errores)}` : ''}
      </div>`;
    const colsVisibles = (preview.columnas?.detectadas || []).slice(0, 8);
    renderDataTable(box.querySelector(`#${prefix}-preview-tabla`), {
      rows: (preview.muestra || []).map((m) => ({ ...m.valores, __fila: m.fila, __errores: m.errores || [] })),
      selectable: false,
      paginate: false,
      emptyText: 'Sin filas para mostrar.',
      columns: [
        { key: '__fila', label: 'Fila' },
        ...colsVisibles.map((c) => ({ key: c, label: c, render: (r) => esc(String(r[c] ?? '')) })),
        { key: '__resultado', label: 'Resultado', render: (r) => r.__errores.length ? `<span class="text-danger">${esc(r.__errores.map((e) => e.motivo || e.message || '').join('; '))}</span>` : '<span class="text-muted">OK</span>' },
      ],
    });
    box.querySelector(`#${prefix}-default-add`)?.addEventListener('click', async () => {
      const col = box.querySelector(`#${prefix}-default-col`)?.value || '';
      const val = box.querySelector(`#${prefix}-default-val`)?.value.trim() || '';
      if (!col || !val) { toast('Elegí una columna y un valor por defecto.', true); return; }
      defaults[col] = val;
      await onReprevisualizar();
    });
    box.querySelectorAll('[data-default-quitar]').forEach((b) => {
      b.addEventListener('click', async () => {
        delete defaults[b.dataset.defaultQuitar];
        await onReprevisualizar();
      });
    });
  };

  const jsonEntities = await api('/api/json/entidades').catch(() => [
    { key: 'categorias', label: 'Categorías', description: 'Rubros de productos e insumos' },
    { key: 'variantes', label: 'Variantes', description: 'Atributos y valores (ej. Talle, Color)' },
    { key: 'cuentas_contables', label: 'Plan de Cuentas', description: 'Cuentas contables jerárquicas por código' },
    { key: 'contactos', label: 'Contactos', description: 'Clientes, proveedores y talleres' },
    { key: 'productos', label: 'Productos (Plantillas y Variantes)', description: 'Plantillas con sus variantes, precios, costos y categorías' },
    { key: 'recetas', label: 'Recetas (BoM)', description: 'Recetas completas con etapas, insumos y variantes aplicadas' },
  ]);
  if (jsonEntities.length && !jsonEntities.some(e => e.key === jsonEntity)) {
    jsonEntity = jsonEntities[0].key;
  }

  mountViewSchema(root, {
    entity: 'importacion',
    title: 'Importación y Exportación',
    subtitle: 'Carga masiva atómica de catálogos mediante CSV o XLSX, y respaldo/intercambio completo mediante JSON o XLSX.',
    kpis: [],
    defaultTab: activeImportTab,
    sheet: {
      tabs: [
        {
          id: 'csv',
          label: 'CSV · XLSX',
          onMount: (panelEl) => {
            const tplInfo = CSV_TEMPLATES[csvEntity] || CSV_TEMPLATES.contactos;
            panelEl.innerHTML = `
              <div class="ve-doc-sheet mb-md">
                <h2 class="ve-doc-sheet-title">Importador Masivo CSV / XLSX (Atómico)</h2>
                <div class="ve-doc-fields-grid">
                  <div class="ve-doc-field">
                    <label class="ve-doc-field-label" for="imp-csv-entity">Entidad Destino</label>
                    <div class="ve-doc-field-ctrl">
                      <select id="imp-csv-entity">
                        <option value="contactos">Contactos (Clientes / Proveedores / Talleres)</option>
                        <option value="productos">Productos y Variantes</option>
                        <option value="recetas">Recetas (BoM — Etapas e Insumos)</option>
                      </select>
                    </div>
                  </div>
                  <div class="ve-doc-field">
                    <span class="ve-doc-field-label">Plantilla de Ejemplo</span>
                    <div class="ve-doc-field-ctrl">
                      <button type="button" class="btn btn-sm" id="btn-csv-template">Descargar Plantilla CSV</button>
                      <button type="button" class="btn btn-sm" id="btn-xlsx-template">Descargar Plantilla XLSX</button>
                      <div class="text-xs text-muted mt-xs" id="imp-csv-hint">${esc(tplInfo.hint)}</div>
                    </div>
                  </div>
                  <div class="ve-doc-field">
                    <span class="ve-doc-field-label">Registros detectados</span>
                    <div class="ve-doc-field-ctrl"><input type="text" id="imp-csv-count" value="0 filas" readonly /></div>
                  </div>
                  <div class="ve-doc-field ve-doc-field-full">
                    <span class="ve-doc-field-label">Archivo CSV o XLSX</span>
                    <div class="ve-doc-field-ctrl">
                      <div id="imp-csv-dropzone"></div>
                      <div class="mt-sm flex gap-sm">
                        <button type="button" class="btn btn-sm" id="btn-csv-dryrun" disabled>Previsualizar y simular</button>
                        <button type="button" class="btn btn-primary btn-sm" id="btn-csv-run" disabled>Importar Definitivo</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div id="imp-csv-result" class="card hidden"></div>
            `;

            const entitySel = panelEl.querySelector('#imp-csv-entity');
            const hintEl = panelEl.querySelector('#imp-csv-hint');
            const countInp = panelEl.querySelector('#imp-csv-count');
            const dryBtn = panelEl.querySelector('#btn-csv-dryrun');
            const runBtn = panelEl.querySelector('#btn-csv-run');
            const resBox = panelEl.querySelector('#imp-csv-result');

            if (entitySel) entitySel.value = csvEntity;
            entitySel?.addEventListener('change', (e) => {
              csvEntity = e.target.value;
              defaultsCsv = {};
              resBox?.classList.add('hidden');
              const info = CSV_TEMPLATES[csvEntity];
              if (hintEl && info) hintEl.textContent = info.hint;
            });

            panelEl.querySelector('#btn-csv-template')?.addEventListener('click', () => {
              const info = CSV_TEMPLATES[csvEntity];
              if (!info) return;
              exportRowsToCSV(info.headers, info.rows, info.filename);
            });

            panelEl.querySelector('#btn-xlsx-template')?.addEventListener('click', async () => {
              try {
                const blob = await apiBlob(`/api/importar/plantilla/${csvEntity}?formato=xlsx`);
                downloadBlob(blob, `plantilla_${csvEntity}.xlsx`);
              } catch (err) { toast(err.message, true); }
            });

            mountFileDropzone(panelEl.querySelector('#imp-csv-dropzone'), {
              label: 'Arrastrá un archivo .csv o .xlsx o hacé click para seleccionar',
              hint: 'CSV en UTF-8 (coma o punto y coma) o XLSX de Excel/LibreOffice con los mismos encabezados de la plantilla',
              accept: '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              readAsText: true,
              onFileSelected: async ({ file, text }) => {
                if (String(file?.name || '').toLowerCase().endsWith('.xlsx')) {
                  xlsxBase64Archivo = await fileToBase64(file);
                  csvRows = [];
                  if (countInp) countInp.value = `${file.name} (XLSX)`;
                  if (dryBtn) dryBtn.disabled = false;
                  if (runBtn) runBtn.disabled = false;
                  return;
                }
                xlsxBase64Archivo = null;
                csvRows = parseCsvText(text);
                if (countInp) countInp.value = `${csvRows.length} filas`;
                const ok = csvRows.length > 0;
                if (dryBtn) dryBtn.disabled = !ok;
                if (runBtn) runBtn.disabled = !ok;
                if (!ok) toast('El archivo CSV no contiene filas válidas.', true);
              },
              onClear: () => {
                csvRows = [];
                xlsxBase64Archivo = null;
                if (countInp) countInp.value = '0 filas';
                if (dryBtn) dryBtn.disabled = true;
                if (runBtn) runBtn.disabled = true;
                resBox?.classList.add('hidden');
              },
            });

            const cuerpoCsv = (extra = {}) => (xlsxBase64Archivo
              ? { archivo_base64: xlsxBase64Archivo, defaults: defaultsCsv, ...extra }
              : { rows: csvRows, defaults: defaultsCsv, ...extra });

            const previewCsv = async () => {
              if (!csvRows.length && !xlsxBase64Archivo) return;
              try {
                const preview = await api(`/api/intercambio/${csvEntity}/previsualizar`, {
                  method: 'POST',
                  body: JSON.stringify(cuerpoCsv()),
                });
                renderPreviewPanel(resBox, preview, { prefix: 'csv', defaults: defaultsCsv, onReprevisualizar: previewCsv });
                if (preview.errores.length) toast(`Simulación con ${preview.errores.length} error(es)`, true);
              } catch (err) { toast(err.message, true); }
            };

            const execCsv = async (dryRun) => {
              if (!csvRows.length && !xlsxBase64Archivo) return;
              const detalle = xlsxBase64Archivo ? 'el archivo XLSX' : `${csvRows.length} filas`;
              if (!dryRun && !(await showConfirmModal(`¿Confirmar importación de ${detalle} en ${csvEntity}?`))) return;
              try {
                const res = await api(`/api/intercambio/${csvEntity}/importar`, {
                  method: 'POST',
                  body: JSON.stringify(cuerpoCsv({ dryRun })),
                });
                const norm = normalizarResultado(res);
                if (dryRun) {
                  toast(norm.errores.length > 0 ? `Simulación con ${norm.errores.length} error(es)` : `Simulación OK (${norm.creados} nuevos, ${norm.actualizados} actualizados)`, norm.errores.length > 0);
                } else {
                  toast(`Importación completada (${norm.creados} nuevos, ${norm.actualizados} actualizados)`);
                }
                renderResultadoImportacion(resBox, norm, { dryRun });
              } catch (err) { toast(err.message, true); }
            };

            dryBtn?.addEventListener('click', () => previewCsv());
            runBtn?.addEventListener('click', () => execCsv(false));
          },
        },
        {
          id: 'json',
          label: 'JSON',
          onMount: (panelEl) => {
            const entityOptions = jsonEntities
              .map(e => `<option value="${esc(e.key)}">${esc(e.label)}</option>`)
              .join('');

            panelEl.innerHTML = `
              <div class="ve-doc-sheet mb-md">
                <h2 class="ve-doc-sheet-title">Exportación e Importación JSON</h2>
                <div class="ve-doc-fields-grid">
                  <div class="ve-doc-field">
                    <label class="ve-doc-field-label" for="imp-json-entity">Entidad</label>
                    <div class="ve-doc-field-ctrl">
                      <select id="imp-json-entity">${entityOptions}</select>
                      <div class="text-xs text-muted mt-xs" id="imp-json-desc"></div>
                    </div>
                  </div>
                  <div class="ve-doc-field">
                    <span class="ve-doc-field-label">Respaldo y Plantilla Guía</span>
                    <div class="ve-doc-field-ctrl flex gap-sm flex-wrap">
                      <button type="button" class="btn btn-sm" id="btn-json-template">Descargar Plantilla Guía</button>
                      <button type="button" class="btn btn-sm" id="btn-json-export">Descargar Respaldo JSON</button>
                      <button type="button" class="btn btn-sm" id="btn-xlsx-export">Descargar Respaldo XLSX</button>
                    </div>
                  </div>
                  <div class="ve-doc-field">
                    <label class="ve-doc-field-label" for="imp-json-mode">Modo de Importación</label>
                    <div class="ve-doc-field-ctrl">
                      <select id="imp-json-mode">
                        <option value="upsert">Crear y actualizar existentes (Upsert)</option>
                        <option value="skip_existing">Solo crear nuevos (Omitir existentes)</option>
                      </select>
                    </div>
                  </div>
                  <div class="ve-doc-field ve-doc-field-full">
                    <span class="ve-doc-field-label">Importar Archivo JSON o XLSX</span>
                    <div class="ve-doc-field-ctrl">
                      <div id="imp-json-dropzone"></div>
                      <div class="mt-sm flex gap-sm">
                        <button type="button" class="btn btn-sm" id="btn-json-dryrun" disabled>Previsualizar y simular</button>
                        <button type="button" class="btn btn-primary btn-sm" id="btn-json-import" disabled>Importar JSON</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="card mb-md">
                <div class="card-header">
                  <div>
                    <div class="card-title">Plantilla Guía JSON (según servicio de importación)</div>
                    <div class="text-xs text-muted" id="imp-json-guide-subtitle">Estructura esperada para la entidad seleccionada</div>
                  </div>
                  <button type="button" class="btn btn-sm" id="btn-json-copy-guide">Copiar JSON</button>
                </div>
                <div class="card-body">
                  <pre class="text-xs" id="imp-json-guide-pre">Cargando plantilla guía...</pre>
                </div>
              </div>

              <div id="imp-json-result" class="card hidden"></div>
            `;

            const entitySel = panelEl.querySelector('#imp-json-entity');
            const modeSel = panelEl.querySelector('#imp-json-mode');
            const descEl = panelEl.querySelector('#imp-json-desc');
            const guideSubEl = panelEl.querySelector('#imp-json-guide-subtitle');
            const guidePre = panelEl.querySelector('#imp-json-guide-pre');
            const dryBtn = panelEl.querySelector('#btn-json-dryrun');
            const impBtn = panelEl.querySelector('#btn-json-import');
            const resBox = panelEl.querySelector('#imp-json-result');

            let currentTemplateData = null;

            const loadJsonGuide = async () => {
              const meta = jsonEntities.find(e => e.key === jsonEntity);
              if (descEl) descEl.textContent = meta?.description || '';
              if (guideSubEl) guideSubEl.textContent = meta ? `Esquema vanguard.export.v1 — ${meta.label}` : 'Esquema vanguard.export.v1';
              if (guidePre) guidePre.textContent = 'Cargando plantilla guía...';
              try {
                currentTemplateData = await api(`/api/json/plantilla/${jsonEntity}`);
                if (guidePre) guidePre.textContent = JSON.stringify(currentTemplateData, null, 2);
              } catch (err) {
                currentTemplateData = null;
                if (guidePre) guidePre.textContent = `No se pudo cargar la plantilla: ${err.message}`;
              }
            };

            if (entitySel) entitySel.value = jsonEntity;
            if (modeSel) modeSel.value = jsonMode;
            loadJsonGuide();

            entitySel?.addEventListener('change', (e) => {
              jsonEntity = e.target.value;
              defaultsJson = {};
              resBox?.classList.add('hidden');
              loadJsonGuide();
            });
            modeSel?.addEventListener('change', (e) => {
              jsonMode = e.target.value;
            });

            panelEl.querySelector('#btn-json-template')?.addEventListener('click', async () => {
              try {
                const tpl = currentTemplateData?.entidad === jsonEntity
                  ? currentTemplateData
                  : await api(`/api/json/plantilla/${jsonEntity}`);
                downloadJsonFile(tpl, `plantilla_${jsonEntity}.json`);
              } catch (err) { toast(err.message, true); }
            });

            panelEl.querySelector('#btn-json-copy-guide')?.addEventListener('click', async () => {
              if (!currentTemplateData) return;
              try {
                await navigator.clipboard.writeText(JSON.stringify(currentTemplateData, null, 2));
                toast('Plantilla guía copiada al portapapeles');
              } catch {
                toast('No se pudo copiar al portapapeles', true);
              }
            });

            panelEl.querySelector('#btn-json-export')?.addEventListener('click', async () => {
              try {
                const data = await api(`/api/json/exportar/${jsonEntity}`);
                downloadJsonFile(data, `${jsonEntity}_${new Date().toISOString().slice(0, 10)}.json`);
              } catch (err) { toast(err.message, true); }
            });

            panelEl.querySelector('#btn-xlsx-export')?.addEventListener('click', async () => {
              try {
                const blob = await apiBlob(`/api/json/exportar/${jsonEntity}?formato=xlsx`);
                downloadBlob(blob, `${jsonEntity}_${new Date().toISOString().slice(0, 10)}.xlsx`);
              } catch (err) { toast(err.message, true); }
            });

            mountFileDropzone(panelEl.querySelector('#imp-json-dropzone'), {
              label: 'Arrastrá un archivo .json o .xlsx o hacé click para seleccionar',
              hint: 'JSON vanguard.export.v1 o XLSX plano con los encabezados de la entidad',
              accept: '.json,.xlsx,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              readAsText: true,
              onFileSelected: async ({ file, text }) => {
                if (String(file?.name || '').toLowerCase().endsWith('.xlsx')) {
                  jsonPayload = { archivo_base64: await fileToBase64(file) };
                  if (dryBtn) dryBtn.disabled = false;
                  if (impBtn) impBtn.disabled = false;
                  toast('XLSX listo para importar');
                  return;
                }
                try {
                  jsonPayload = JSON.parse(text);
                  if (dryBtn) dryBtn.disabled = false;
                  if (impBtn) impBtn.disabled = false;
                  toast('JSON validado y listo para importar');
                } catch {
                  jsonPayload = null;
                  if (dryBtn) dryBtn.disabled = true;
                  if (impBtn) impBtn.disabled = true;
                  toast('El archivo no contiene JSON válido.', true);
                }
              },
              onClear: () => {
                jsonPayload = null;
                if (dryBtn) dryBtn.disabled = true;
                if (impBtn) impBtn.disabled = true;
                resBox?.classList.add('hidden');
              },
            });

            const cuerpoJson = (extra = {}) => {
              if (jsonPayload?.archivo_base64) return { archivo_base64: jsonPayload.archivo_base64, defaults: defaultsJson, mode: jsonMode, fuente: 'json', ...extra };
              const items = Array.isArray(jsonPayload) ? jsonPayload : (jsonPayload?.items || []);
              return { items, defaults: defaultsJson, mode: jsonMode, fuente: 'json', ...extra };
            };

            const previewJson = async () => {
              if (!jsonPayload) return;
              try {
                const preview = await api(`/api/intercambio/${jsonEntity}/previsualizar`, {
                  method: 'POST',
                  body: JSON.stringify(cuerpoJson()),
                });
                renderPreviewPanel(resBox, preview, { prefix: 'json', defaults: defaultsJson, onReprevisualizar: previewJson });
                if (preview.errores.length) toast(`Simulación con ${preview.errores.length} error(es)`, true);
              } catch (err) { toast(err.message, true); }
            };

            const execJson = async (dryRun) => {
              if (!jsonPayload) return;
              if (!dryRun && !(await showConfirmModal(`¿Importar JSON en ${jsonEntity}?`))) return;
              try {
                const res = await api(`/api/intercambio/${jsonEntity}/importar`, {
                  method: 'POST',
                  body: JSON.stringify(cuerpoJson({ dryRun })),
                });
                const norm = normalizarResultado(res);
                if (dryRun) {
                  toast(norm.errores.length > 0 ? `Simulación con ${norm.errores.length} error(es)` : `Simulación OK (${norm.creados} nuevos, ${norm.actualizados} actualizados, ${norm.omitidos} omitidos)`, norm.errores.length > 0);
                } else {
                  toast(`Importación JSON completada (${norm.creados} nuevos, ${norm.actualizados} actualizados, ${norm.omitidos} omitidos)`);
                }
                renderResultadoImportacion(resBox, norm, { dryRun });
              } catch (err) { toast(err.message, true); }
            };

            dryBtn?.addEventListener('click', () => previewJson());
            impBtn?.addEventListener('click', () => execJson(false));
          },
        },
      ],
    },
    onTabChange: (tabId) => { activeImportTab = tabId; },
  });
}
