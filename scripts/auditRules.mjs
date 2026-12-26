import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

async function walkFiles(dir, exts = ['.js', '.mjs'], acc = []) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkFiles(full, exts, acc);
      } else if (entry.isFile() && exts.some(e => entry.name.endsWith(e))) {
        acc.push(full);
      }
    }));
  } catch { /* ignore missing dir */ }
  return acc;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replaceAll('\\', '/');
}

function stripComments(line) {
  const idx = line.indexOf('//');
  return idx >= 0 ? line.slice(0, idx) : line;
}

const errors = [];
const warnings = [];
const infos = [];

async function main() {
  const t0 = Date.now();
  const [
    srcAllFiles,
    publicJsFiles,
    publicEngineFiles,
    cssFiles,
    docFiles,
    testFiles,
  ] = await Promise.all([
    walkFiles(path.join(ROOT, 'src')),
    walkFiles(path.join(ROOT, 'public')),
    walkFiles(path.join(ROOT, 'public/lib/engine')),
    walkFiles(path.join(ROOT, 'public/styles'), ['.css']),
    walkFiles(path.join(ROOT, 'docs'), ['.md']),
    walkFiles(path.join(ROOT, 'tests')),
  ]);
  const publicViewFiles = publicJsFiles.filter(f => /^public\/modules\/[^/]+\/views\//.test(rel(f)));
  const srcServiceFiles = srcAllFiles.filter(f => /^src\/modules\/[^/]+\/services\//.test(rel(f)));
  const srcRouteFiles = srcAllFiles.filter(f => /^src\/(routes\/|modules\/[^/]+\/routes\/)/.test(rel(f)));
  const srcPrintFiles = srcAllFiles.filter(f => /^src\/(core|modules\/[^/]+)\/print\//.test(rel(f)));

  const fileContents = new Map();
  const allToRead = new Set([
    ...srcServiceFiles,
    ...srcRouteFiles,
    ...srcPrintFiles,
    ...srcAllFiles,
    ...publicJsFiles,
    ...cssFiles,
    ...docFiles,
    ...testFiles,
    path.join(ROOT, 'docs', 'DEVELOPMENT_RULES.md'),
    path.join(ROOT, 'tsconfig.json'),
  ]);
  await Promise.all(Array.from(allToRead).map(async (f) => {
    try {
      fileContents.set(f, await fs.readFile(f, 'utf8'));
    } catch { /* ignore */ }
  }));

  // 1. ORM: Prohibido db.prepare / db.exec fuera de src/core/, src/db/ y src/db.js
  for (const file of [...srcServiceFiles, ...srcRouteFiles]) {
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\bdb\.(prepare|exec)\s*\(/.test(code)) {
        errors.push(`[Regla 1 - ORM] Uso prohibido de db.prepare/exec en ${rel(file)}:${i + 1}`);
      }
    });
  }

  // 1b. Tests sobre la capa ORM (§20/§28): prohibido .prepare( contra la
  // conexión en tests (la lectura de negocio va por repos/QueryBuilder).
  // El DDL de fixtures (.exec CREATE/ALTER) sigue permitido; el único
  // .prepare( tolerado es el nombre del propio test de arquitectura.
  // Excepciones cerradas (§28): verificar integridad a nivel DB exige tocar
  // la base por fuera del ORM —triggers de §25 (rechazo de SQL crudo) y
  // tamper-evidence de la cadena de auditoría (§27)—. Solo esos dos archivos.
  const EXENTOS_PREPARE_TESTS = new Set([
    'tests/contableInvariants.test.js',
    'tests/auditoriaCadena.test.js',
  ]);
  for (const file of testFiles) {
    const r = rel(file);
    if (r === 'tests/ormArchitecture.test.js' || EXENTOS_PREPARE_TESTS.has(r)) continue;
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\.prepare\s*\(/.test(code)) {
        errors.push(`[Regla 1 - ORM Tests] SQL crudo con prepare() en test ${r}:${i + 1} (usar repos/QueryBuilder; excepciones en roadmap §28)`);
      }
    });
  }

  // 2. SRP en src/services/print/: Prohibido BaseRepository o MODELS
  for (const file of srcPrintFiles) {
    const content = fileContents.get(file) || '';
    if (/\b(BaseRepository|MODELS)\b/.test(content)) {
      errors.push(`[Regla 2 - SRP Print] Referencia a BaseRepository/MODELS en ${rel(file)}`);
    }
  }

  // 3 & 4. Frontend UI: Prohibido alert/confirm/prompt y about:blank en public/
  for (const file of publicJsFiles) {
    const r = rel(file);
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (!r.endsWith('modalEngine.js') && /(?<![.\w$])(alert|confirm|prompt)\s*\(/.test(code)) {
        errors.push(`[Regla 3 - UI Modales] Llamada nativa a alert/confirm/prompt en ${r}:${i + 1}`);
      }
      if (/about:blank/.test(code)) {
        errors.push(`[Regla 4 - Impresión] Uso prohibido de about:blank en ${r}:${i + 1}`);
      }
    });
  }

  // 5. POO & Stateless en *Service.js (excluyendo print/)
  let oopCount = 0;
  let proceduralCount = 0;
  for (const file of srcServiceFiles) {
    const r = rel(file);
    if (!r.endsWith('Service.js')) continue;
    const content = fileContents.get(file) || '';
    if (/export\s+class\s+\w+/.test(content)) {
      oopCount++;
      if (!/constructor\s*\(/.test(content)) {
        warnings.push(`[Regla 5 - DI] Clase sin constructor explícito en ${r}`);
      }
    } else {
      proceduralCount++;
      errors.push(`[Regla 5 - POO] Servicio procedural sin clase POO+DI en ${r}`);
    }
    content.split('\n').forEach((line, i) => {
      const code = stripComments(line);
      if (/\bthis\.(currentUser|tx|user)\s*=/.test(code)) {
        errors.push(`[Regla 5 - Stateless] Posible estado mutable por request en singleton (${r}:${i + 1})`);
      }
    });
  }
  infos.push(`[Regla 5 - POO] Servicios con clase POO+DI: ${oopCount} | Pendientes procedurales: ${proceduralCount}`);

  // 6. Documentación (numeración en DEVELOPMENT_RULES.md) y tsconfig.json (checkJs)
  const rulesPath = path.join(ROOT, 'docs', 'DEVELOPMENT_RULES.md');
  const rulesRaw = fileContents.get(rulesPath);
  if (rulesRaw) {
    const headings = rulesRaw.split('\n').map(l => l.match(/^##\s+(\d+)\./)?.[1]).filter(Boolean);
    const seen = new Set();
    for (const num of headings) {
      if (seen.has(num)) errors.push(`[Regla 6 - Docs] Numeración duplicada "## ${num}." en DEVELOPMENT_RULES.md`);
      seen.add(num);
    }
  } else {
    errors.push('[Regla 6 - Docs] No se encontró DEVELOPMENT_RULES.md');
  }

  const tsconfigRaw = fileContents.get(path.join(ROOT, 'tsconfig.json'));
  if (!tsconfigRaw) {
    errors.push('[Regla 6 - checkJs] Falta tsconfig.json en la raíz');
  } else {
    try {
      const ts = JSON.parse(tsconfigRaw);
      if (!ts.compilerOptions?.checkJs || !ts.compilerOptions?.noEmit) {
        errors.push('[Regla 6 - checkJs] tsconfig.json debe tener compilerOptions.checkJs=true y noEmit=true');
      }
    } catch (err) {
      errors.push(`[Regla 6 - checkJs] tsconfig.json inválido: ${err.message}`);
    }
  }

  // 7. Literales de estado en src/services/ y public/views/ (SSOT: stateMachine.js)
  const STATE_NAMES_RE = '(?:Borrador|Presupuesto|Confirmad[oa]|confirmad[oa]|Anulad[oa]|Entregad[oa]|Cancelad[oa]|Planificada|En Proceso|Completada|Pendiente|Enviada|Facturada|Recibida Parcial|En Producción|Entrega Parcial|Aprobado|Rechazado|En Progreso|cerrado|reabierto)';
  const stateChecks = [
    new RegExp(`\\.estado\\s*[!=]==?\\s*['"]${STATE_NAMES_RE}['"]`, 'g'),
    new RegExp(`\\bestado\\s*:\\s*['"]${STATE_NAMES_RE}['"]`, 'g'),
    new RegExp(`\\.where(?:Not)?(?:In)?\\s*\\(\\s*['"][a-z0-9_.]*estado['"]\\s*,\\s*(?:\\[[^\\]]*['"]${STATE_NAMES_RE}['"]|['"]${STATE_NAMES_RE}['"])`, 'g'),
    new RegExp(`\\[[^\\]]*['"]${STATE_NAMES_RE}['"][^\\]]*\\]\\.includes\\([^)]*\\.estado\\)`, 'g'),
  ];
  for (const file of [...srcServiceFiles, ...publicViewFiles]) {
    const r = rel(file);
    const content = fileContents.get(file) || '';
    let hits = 0;
    for (const rx of stateChecks) {
      const m = content.match(rx);
      if (m) hits += m.length;
    }
    if (r.startsWith('src/modules/') && /createStateMachine\s*\(\s*\{[^}]*\n\s*[A-Za-z'"]+\s*:/.test(content)) {
      hits += 1;
    }
    if (hits > 0) {
      warnings.push(`[Regla 7 - Literales de estado] ${hits} uso(s) de estado literal en ${r} (usar ESTADOS_* de stateMachine.js)`);
    }
  }

  // 7b. Literales de referencia_tipo en src/services/ (SSOT: REFERENCIAS_TIPO en stateMachine.js)
  const REF_TYPES_RE = '(?:venta|compra|orden|orden_produccion|operacion_stock|receta|importacion|caja_sesion)';
  const refChecks = [
    new RegExp(`\\breferencia_tipo\\s*:\\s*['"]${REF_TYPES_RE}['"]`, 'g'),
    new RegExp(`\\.where\\s*\\(\\s*['"][a-z0-9_.]*referencia_tipo['"]\\s*,\\s*['"]${REF_TYPES_RE}['"]`, 'g'),
    new RegExp(`\\.referencia_tipo\\s*[!=]==?\\s*['"]${REF_TYPES_RE}['"]`, 'g'),
  ];
  for (const file of srcServiceFiles) {
    const r = rel(file);
    const content = fileContents.get(file) || '';
    let hits = 0;
    for (const rx of refChecks) {
      const m = content.match(rx);
      if (m) hits += m.length;
    }
    if (hits > 0) {
      warnings.push(`[Regla 7b - Literales referencia_tipo] ${hits} uso(s) de referencia_tipo literal en ${r} (usar REFERENCIAS_TIPO de stateMachine.js)`);
    }
  }

  // 7c. Literales de tipos/dominios/subtipos en src/services/ (SSOT: stateMachine.js)
  const ssotGroups = [
    { name: 'TIPOS_OPERACION_STOCK', field: 'tipo', values: 'recepcion|recepcion_compra|entrega|traslado|remito_taller|ajuste' },
    { name: 'ORIGENES_CHEQUE', field: 'origen', values: 'terceros|propio' },
    { name: 'MODALIDADES_CHEQUE', field: 'modalidad', values: 'comun|diferido' },
    { name: 'NATURALEZAS_CUENTA', field: 'naturaleza', values: 'deudora|acreedora' },
    { name: 'CARACTERES_DOCUMENTO', field: 'caracter', values: 'fiscal|interno|ambos' },
    { name: 'TIPOS_COMPROBANTE_TESORERIA', field: 'comprobante_tipo', values: 'pago|cobro|nota_credito' },
    { name: 'ENTORNOS_AFIP', field: 'entorno', values: 'homologacion|produccion' },
    { name: 'TIPOS_CONCEPTO_NOMINA', field: 'tipo', values: 'remunerativo|no_remunerativo|descuento_retencion|contribucion_patronal' },
    { name: 'TIPOS_PRODUCTO', field: 'tipo', values: 'almacenable|consumible|servicio' },
    { name: 'TIPOS_PLAN_CUENTA', field: 'tipo', values: 'activo|pasivo|patrimonio|ingreso|egreso' },
    { name: 'CLASES_DOCUMENTO', field: 'clase_documento', values: 'factura|nota_credito|nota_debito' },
    { name: 'DOMINIOS_COMERCIALES', field: 'dominio', values: 'ventas|compras' },
    { name: 'TIPOS_IMPUESTO', field: 'tipo', values: 'iva|percepcion|retencion' },
    { name: 'TIPOS_CONTACTO', field: 'tipo_contacto', values: 'principal|contacto|entrega|facturacion' },
    { name: 'CONDICIONES_IVA', field: 'condicion_iva', values: 'responsable_inscripto|monotributista|exento|consumidor_final|no_categorizado' },
    { name: 'TIPOS_DOCUMENTO_IDENTIDAD', field: 'tipo_documento', values: 'CUIT|CUIL|DNI|CDI|Pasaporte' },
    { name: 'TIPOS_CUENTA_TESORERIA', field: 'tipo', values: 'efectivo|caja|banco|billetera|cheque|digital|otro' },
    { name: 'TIPOS_AUSENCIA', field: 'tipo', values: 'Vacaciones|Ausencia Injustificada|Ausencia Justificada|Licencia Médica|Licencia Maternidad|Permiso Especial' },
    { name: 'FRECUENCIAS_FLUJO', field: 'frecuencia', values: 'unico|semanal|quincenal|mensual|bimestral|trimestral|anual' },
  ];
  for (const file of [...srcServiceFiles, ...publicViewFiles]) {
    const r = rel(file);
    const content = fileContents.get(file) || '';
    let hits = 0;
    const matchedGroups = new Set();
    for (const g of ssotGroups) {
      const checks = [
        new RegExp(`\\.${g.field}\\s*[!=]==?\\s*['"](?:${g.values})['"]`, 'g'),
        new RegExp(`\\b${g.field}\\s*:\\s*['"](?:${g.values})['"]`, 'g'),
        new RegExp(`\\.where(?:In)?\\s*\\(\\s*['"][a-z0-9_.]*${g.field}['"]\\s*,\\s*(?:\\[[^\\]]*['"](?:${g.values})['"]|['"](?:${g.values})['"])`, 'g'),
      ];
      for (const rx of checks) {
        const m = content.match(rx);
        if (m) {
          hits += m.length;
          matchedGroups.add(g.name);
        }
      }
    }
    if (hits > 0) {
      const srcHint = r.startsWith('public/') ? 'public/lib/ssotConstants.js' : 'stateMachine.js';
      warnings.push(`[Regla 7c - Literales SSOT] ${hits} uso(s) de literal en ${r} (usar ${[...matchedGroups].join(', ')} de ${srcHint})`);
    }
  }

  // 8. Frontend, Motores UI y Higiene (views + engines)
  for (const file of [...publicViewFiles, ...publicEngineFiles]) {
    const r = rel(file);
    const isView = /^public\/modules\/[^/]+\/views\//.test(r);
    const raw = fileContents.get(file) || '';
    const lines = raw.split('\n');
    const usesDataTable = /renderDataTable\s*\(/.test(raw);
    const hasTabs = /\btabs\s*[:=]/.test(raw) && !/\btabs\s*:\s*\[\s*\]/.test(raw);
    const hasDetailMetaSidebar = /onMountSidebar\s*:[\s\S]*?renderMetaPanel\s*\(/.test(raw) || /sidebarPosition\s*:\s*['"]bottom['"]/.test(raw);

    if (isView && hasTabs && hasDetailMetaSidebar) {
      errors.push(`[Regla 8 - Meta Tab] ${r} usa renderMetaPanel() suelto junto a tabs (usar opción meta en mountDetailView/mountViewSchema)`);
    }

    // Vista declarativa por metadata (§16): toda pantalla monta con un motor
    // del engine y nunca arma su page-header a mano. Exentas: POS (pantalla
    // operativa propia), login y pantallas públicas sin sesión.
    const VISTAS_EXENTAS_ESTANDAR = new Set([
      'public/modules/pos/views/posView.js',
      'public/modules/base/views/authView.js',
      'public/modules/proyectos/views/firmarPublicView.js',
      'public/modules/base/views/catalogoPublicoView.js',
      'public/modules/base/views/portalPublicView.js',
      'public/modules/rrhh/views/fichajePublicView.js',
    ]);
    if (isView && /View\.js$/.test(r) && !VISTAS_EXENTAS_ESTANDAR.has(r)) {
      if (/<div\s+class="page-header/.test(raw)) {
        errors.push(`[Regla 8 - Vista Declarativa] ${r} arma su page-header a mano (usar mountPageView)`);
      }
      if (!/mount(PageView|ViewSchema|DetailView|EntityView|GoogleSheet)\s*\(/.test(raw)) {
        errors.push(`[Regla 8 - Vista Declarativa] ${r} no monta con ningún motor del engine (usar mountPageView, mountViewSchema, mountDetailView o mountEntityView)`);
      }
    }

    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/(?<![.\w$])fetch\s*\(/.test(code)) {
        errors.push(`[Regla 8 - Frontend HTTP] Uso directo de fetch() en ${r}:${i + 1} (usar public/lib/api.js)`);
      }
      if (isView && /\.toLocale(Date|Time)?String\s*\(/.test(code)) {
        warnings.push(`[Regla 8 - Frontend Formato] Uso directo de toLocale*String() en ${r}:${i + 1} (usar public/lib/format.js)`);
      }
      if (/\bstyle\s*=\s*["']/.test(code) && !/\.style\./.test(code)) {
        warnings.push(`[Regla 8 - CSS Modular] Atributo inline style="..." en ${r}:${i + 1}`);
      }
      if (isView && /<table\b/i.test(code)) {
        errors.push(`[Regla 8 - Tablas] Etiqueta <table> manual en ${r}:${i + 1} (usar renderDataTable / renderSpreadsheetTable)`);
      }
      if (isView && usesDataTable && /id=["']btn-export-/.test(code)) {
        warnings.push(`[Regla 8 - Frontend Higiene] Botón manual #btn-export-* junto a renderDataTable() en ${r}:${i + 1} (tableEngine ya provee Exportar CSV)`);
      }
      if (isView && /<svg\b/.test(code) && !/aria-hidden=/.test(code)) {
        warnings.push(`[Regla 8 - Frontend Íconos] <svg> sin aria-hidden en ${r}:${i + 1} (usar public/lib/icons.js)`);
      }
      if (isView && /btn-icon/.test(code) && !/aria-label=/.test(code) && !/renderActionBtn\s*\(/.test(code)) {
        warnings.push(`[Regla 8 - Frontend Íconos] Botón .btn-icon sin aria-label en ${r}:${i + 1}`);
      }
      if (isView && /\bonAddRow\s*:/.test(code)) {
        errors.push(`[Regla 8 - Grilla Líneas] ${r}:${i + 1} usa onAddRow (botón Agregar): usar fila en blanco anexa con defaultNewRow + onCreateRow`);
      }
      if (isView && /\baddRowLabel\s*:/.test(code)) {
        errors.push(`[Regla 8 - Grilla Líneas] ${r}:${i + 1} usa addRowLabel (botón Agregar): usar fila en blanco anexa con defaultNewRow + onCreateRow`);
      }
    });

    if (isView) {
      // Reutilización: nada de checkboxes de selección artesanales junto a
      // renderDataTable con selectable:false (el motor ya trae selección
      // masiva con Shift+clic, preselectedIds y onSelectionChange).
      if (/renderDataTable\s*\(/.test(raw) && /selectable:\s*false/.test(raw) && /<input[^>]*type="checkbox"[^>]*data-[a-z-]*check/.test(raw)) {
        errors.push(`[Regla 8 - Tablas] ${r} reinventa la selección de filas con checkboxes propios junto a un renderDataTable selectable:false (usar selectable del motor con preselectedIds/onSelectionChange)`);
      }
      const actionBlocks = raw.match(/<div\s+class="actions[^"]*">[\s\S]*?<\/div>/g) || [];
      for (const blk of actionBlocks) {
        if (/class="[^"]*\bbtn-sm\b[^"]*"/.test(blk) && !/renderActionBtn\s*\(/.test(blk) && !/<svg\b/.test(blk)) {
          warnings.push(`[Regla 8 - Frontend Íconos] Bloque .actions con botones .btn-sm de texto plano en ${r} (usar renderActionBtn)`);
          break;
        }
      }
    }
  }

  // 8a. Ratchet declarativo: una vista es "débil" si solo usa mountPageView
  // (carcasa) con el cuerpo armado a mano. Las justificadas están en lista
  // blanca cerrada (§8 del roadmap: migrarlas de a una y sacarlas de acá);
  // cualquier vista nueva débil (o una migrada que vuelva) es error.
  const VISTAS_HIBRIDAS_JUSTIFICADAS = new Set((
    'afip/views/impuestosView.js afip/views/librosFiscalesView.js base/views/appsView.js base/views/configSlackView.js ' +
    'base/views/databasesView.js base/views/integracionesView.js base/views/mailComposeView.js base/views/mailPlantillaDetalleView.js ' +
    'base/views/mailView.js casos/views/casosView.js compras/views/ordenesCompraView.js contabilidad/views/activosFijosView.js ' +
    'contabilidad/views/contabilidadAvanzadaView.js contabilidad/views/planificacionView.js contactos/views/categoriasContactosView.js crm/views/crmAnalyticsView.js ' +
    'crm/views/crmBandejaView.js crm/views/crmComisionesView.js crm/views/crmPipelineView.js dashboard/views/dashboardView.js ' +
    'eop/views/eopView.js flotas/views/flotasView.js inventario/views/catalogoConfigView.js inventario/views/cuadroStockView.js ' +
    'inventario/views/edicionMasivaView.js inventario/views/flujoStockView.js inventario/views/inventarioView.js inventario/views/kardexView.js ' +
    'inventario/views/plantillasView.js inventario/views/rutasStockView.js inventario/views/trazabilidadView.js legal/views/legalView.js ' +
    'mensajes/views/mensajesView.js mercadolibre/views/meliView.js mercadopago/views/mpView.js mrp/views/costosConsolidadosView.js ' +
    'mrp/views/cronogramaView.js mrp/views/etapasView.js mrp/views/pendientesView.js mrp/views/tallerPortalView.js proyectos/views/archivosView.js ' +
    'proyectos/views/calendarioView.js proyectos/views/contratosView.js proyectos/views/documentosView.js proyectos/views/expedientesView.js ' +
    'proyectos/views/hojasView.js proyectos/views/proyectosView.js proyectos/views/tableroPersonalizadoView.js proyectos/views/tareasView.js ' +
    'rrhh/views/artView.js rrhh/views/nominaView.js rrhh/views/reclutamientoView.js tesoreria/views/chequesView.js ' +
    'base/views/totpView.js base/views/tablerosView.js tesoreria/views/conciliacionBancariaView.js tesoreria/views/flujoCajaView.js tesoreria/views/margenConsolidadoView.js ' +
    'tesoreria/views/prestamosView.js tesoreria/views/tesoreriaCuentasView.js ventas/views/comercialReglasView.js ' +
    'ventas/views/condicionesComercialesView.js ventas/views/suscripcionesView.js woocommerce/views/wooView.js'
  ).split(' '));
  const VISTAS_EXENTAS_RATCHET = new Set([
    'public/modules/pos/views/posView.js',
    'public/modules/base/views/authView.js',
    'public/modules/proyectos/views/firmarPublicView.js',
    'public/modules/base/views/catalogoPublicoView.js',
    'public/modules/base/views/portalPublicView.js',
    'public/modules/rrhh/views/fichajePublicView.js',
  ]);
  let vistasDeclarativasFuertes = 0;
  let vistasHibridas = 0;
  for (const file of publicViewFiles) {
    const r = rel(file);
    if (!/View\.js$/.test(r) || VISTAS_EXENTAS_RATCHET.has(r)) continue;
    const raw = fileContents.get(file) || '';
    const esFuerte = /mount(ViewSchema|DetailView|EntityView)\s*\(/.test(raw);
    if (esFuerte) { vistasDeclarativasFuertes += 1; continue; }
    if (/mountPageView\s*\(/.test(raw)) {
      vistasHibridas += 1;
      const clave = r.replace('public/modules/', '');
      if (!VISTAS_HIBRIDAS_JUSTIFICADAS.has(clave)) {
        errors.push(`[Regla 8 - Declarativa] ${r} solo usa mountPageView (cuerpo imperativo): montar con mountViewSchema/mountEntityView/mountDetailView o justificar en la lista blanca de auditRules (§8 roadmap)`);
      }
    }
  }
  infos.push(`[Regla 8 - Declarativa] Vistas fuertes (schema/entidad/detalle): ${vistasDeclarativasFuertes} | híbridas justificadas: ${vistasHibridas}`);

  // 8b. CSS: tamaño de módulos <= 950 líneas, .ve-doc-fields-grid responsive y estilo subrayado
  const selectorSources = new Map();
  let cssTotalLines = 0;
  for (const file of cssFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    const lineCount = raw.split('\n').length;
    cssTotalLines += lineCount;
    if (lineCount > 950) {
      warnings.push(`[Regla 8 - CSS Modular] ${r} tiene ${lineCount} líneas (máximo recomendado: 950)`);
    }
    // Detectar selectores top-level duplicados exactos entre archivos CSS distintos
    const matches = raw.matchAll(/^([.#a-zA-Z][^\r\n{,@]{2,60})\s*\{/gm);
    for (const m of matches) {
      const sel = m[1].replace(/\s+/g, ' ').trim();
      if (!selectorSources.has(sel)) selectorSources.set(sel, new Set());
      selectorSources.get(sel).add(r);
    }
  }
  for (const [sel, filesSet] of selectorSources.entries()) {
    if (filesSet.size > 1) {
      warnings.push(`[Regla 8 - CSS Duplicado] Selector "${sel}" definido en múltiples archivos: ${Array.from(filesSet).join(', ')}`);
    }
  }
  const enginesCss = (fileContents.get(path.join(ROOT, 'public/styles/engines.css')) || '') + '\n' + (fileContents.get(path.join(ROOT, 'public/styles/engines-doc.css')) || '');
  const respCss = fileContents.get(path.join(ROOT, 'public/styles/responsive.css')) || '';
  if (!/\.ve-doc-fields-grid[\s\S]*?minmax\(0,\s*1fr\)/.test(enginesCss)) {
    errors.push('[Regla 8 - CSS Responsive] .ve-doc-fields-grid debe usar minmax(0, 1fr) en engines.css');
  }
  if (!/@media\s*\(max-width:\s*1100px\)[\s\S]*?\.ve-doc-fields-grid/.test(respCss)) {
    errors.push('[Regla 8 - CSS Responsive] Falta colapso @media (max-width: 1100px) para .ve-doc-fields-grid en responsive.css');
  }
  // 8b-tokens: tokens legacy en [data-theme="dark"] deben ser alias var(--...) y no repetir hexadecimales
  const tokensCss = fileContents.get(path.join(ROOT, 'public/styles/tokens.css')) || '';
  const darkBlockMatch = tokensCss.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
  if (darkBlockMatch) {
    const legacySection = darkBlockMatch[1].split('Paleta legacy remapeada')[1] || '';
    const legacyHexHits = [];
    for (const line of legacySection.split('\n')) {
      const m = line.match(/^\s*(--(?:color-(?:text|secondary|muted|muted-dark|surface|surface-alt|border|border-light|border-subtle|blue|blue-dark|blue-bg|danger|danger-bg|danger-border|danger-dark|success|success-dark|success-text|success-bg|success-border|warn-dark|warn-text|warn-bg|warn-border|info-text|info-border)|text-strong|brand-action|brand-action-hover|doc-paper-bg|doc-paper-text))\s*:\s*#[0-9a-fA-F]{3,8}\b/);
      if (m) legacyHexHits.push(m[1]);
    }
    if (legacyHexHits.length) {
      warnings.push(`[Regla 8 - CSS Tokens] ${legacyHexHits.length} token(s) legacy con #hex hardcoded en [data-theme="dark"]: ${legacyHexHits.join(', ')} (usar alias var(--...))`);
    }
  }
  // 8b-card-body: detectar .card con .card-header seguido de un div sin .card-body ni clase con padding en components.css
  const PADDED_CARD_CHILD_CLASSES = /^(?:card-body|table-wrap|data-table|kv-grid|form-grid|toolbar|actions|kpis|ve-detail-tabs|ve-toolbar-actions|bulk-bar)\b/;
  for (const file of publicViewFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    const hdrRe = /<div\s+class="card(?:\s+[^"]*)?">\s*<div\s+class="card-header(?:\s+[^"]*)?">/g;
    let m;
    while ((m = hdrRe.exec(raw))) {
      let idx = m.index + m[0].length;
      let depth = 1;
      const tagRe = /<\/?div\b[^>]*>/g;
      tagRe.lastIndex = idx;
      let t;
      while (depth > 0 && (t = tagRe.exec(raw))) {
        if (t[0].startsWith('</')) depth -= 1;
        else if (!t[0].endsWith('/>')) depth += 1;
        if (depth === 0) {
          idx = t.index + t[0].length;
          break;
        }
      }
      if (depth !== 0) continue;
      const after = raw.slice(idx).trimStart();
      const nextDiv = after.match(/^<div\s+class="([^"]*)"[^>]*>\s*(?:<label\b|<input\b|<select\b|<textarea\b|<button\b|<p\b)/);
      if (nextDiv && !PADDED_CARD_CHILD_CLASSES.test(nextDiv[1].trim())) {
        warnings.push(`[Regla 8 - Card Padding] ${r} tiene <div class="${nextDiv[1]}"> con controles/texto directo en .card tras .card-header sin .card-body`);
        break;
      }
    }
  }
  // 8b-mobile: reglas de higiene mobile en public/styles/responsive.css (§19 DEVELOPMENT_RULES.md)
  for (const m of respCss.matchAll(/^\s*\.(card|card-body|btn|modal)\s*\{[^}]*\bpadding\s*:\s*0\s*;/gm)) {
    warnings.push(`[Regla 8 - Mobile] padding: 0 genérico sobre .${m[1]} en responsive.css (pisa variantes definidas antes en la cascada)`);
  }
  for (const m of respCss.matchAll(/^\s*\.kpi-card(?::not\([^)]*\))?\s*\{[^}]*display\s*:\s*none/gm)) {
    warnings.push('[Regla 8 - Mobile] .kpi-card con display: none sin scope (.topbar .kpi-card) en responsive.css');
  }
  for (const m of respCss.matchAll(/(?:input|select|textarea)[^{]*\{[^}]*font-size\s*:\s*([0-9]+(?:\.[0-9]+)?)px/gi)) {
    if (Number(m[1]) < 16) {
      warnings.push(`[Regla 8 - Mobile] font-size: ${m[1]}px (< 16px) en campo de formulario en responsive.css (provoca zoom automático en iOS)`);
    }
  }
  for (const m of respCss.matchAll(/\bposition\s*:\s*fixed\b([^}]*)\}/g)) {
    const body = m[1];
    if (!/\b(inset|left|right|max-width|width)\s*:/.test(body)) {
      warnings.push('[Regla 8 - Mobile] Regla position: fixed en responsive.css sin acotar left/right/width/max-width al viewport');
    }
  }
  infos.push(`[Regla 8 - CSS] Módulos CSS: ${cssFiles.length} | Total líneas: ${cssTotalLines}`);

  // 8c. Consistencia Visual y FormData seguro en public/views/**
  for (const file of publicViewFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    if (/grid-template-columns\s*:[^;'"`]+(?:1fr|auto|px)[^;'"`]+(?:1fr|auto|px)[^;'"`]+(?:1fr|auto|px)/.test(raw)) {
      errors.push(`[Regla 8 - Grilla Artesanal] Grilla inline de 3+ columnas en ${r} (usar .ve-doc-sheet o clase CSS modular)`);
    }
    const fdMatches = raw.matchAll(/new\s+FormData\s*\(\s*[^)]*querySelector\s*\(\s*['"]#([^'"]+)['"]\s*\)\s*\)/g);
    for (const fm of fdMatches) {
      const targetId = fm[1];
      const hasFormTag = new RegExp(`<form\\b[^>]*\\bid\\s*=\\s*['"]${targetId}['"]`, 'i').test(raw);
      if (!hasFormTag) {
        errors.push(`[Regla 8 - FormData Seguro] new FormData(#${targetId}) sin <form id="${targetId}"> en ${r}`);
      }
    }
    const tabsBlockMatch = raw.match(/\btabs\s*:\s*\[([\s\S]{10,4000}?)\n\s*\]/);
    if (tabsBlockMatch && /\bid\s*:/.test(tabsBlockMatch[1])) {
      const tabBlocks = tabsBlockMatch[1].split(/\{\s*\n?\s*id\s*:/).slice(1);
      for (const tb of tabBlocks) {
        if (!/\b(onMount|render|customRender|html|content)\b/.test(tb)) {
          errors.push(`[Regla 8 - Tabs Motor] Pestaña sin onMount/render/html/content en ${r}`);
          break;
        }
      }
    }
  }

  // 9. Motores de Importación y Exchange (*Import*.js / *Exchange*.js en src/)
  for (const file of srcAllFiles) {
    const r = rel(file);
    if (!/(Import|Exchange|import|exchange).*\.js$/i.test(path.basename(file))) continue;
    const content = fileContents.get(file) || '';
    const lines = content.split('\n');

    if (!/\.transaction\s*\(/.test(content)) {
      errors.push(`[Regla 9 - Import/Exchange] Falta uso de repo.transaction(...) en ${r}`);
    }
    if (/(stock_quants|movimientos_stock)/.test(content)) {
      errors.push(`[Regla 9 - Import/Exchange] Referencia directa a stock_quants/movimientos_stock en ${r} (usar OperacionStockService)`);
    }
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\.(create|update)\s*\([^)]*\b(stock|saldo|saldo_actual)\s*:/.test(code)) {
        errors.push(`[Regla 9 - Import/Exchange] Escritura directa de stock/saldo en ${r}:${i + 1}`);
      }
    });

    let loopDepth = 0;
    let braceBalance = 0;
    const loopEntryDepths = [];
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\b(for\s*\(|\.(forEach|map)\s*\()/.test(code)) {
        loopDepth++;
        loopEntryDepths.push(braceBalance);
      }
      braceBalance += (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length;
      while (loopEntryDepths.length > 0 && braceBalance <= loopEntryDepths[loopEntryDepths.length - 1]) {
        loopEntryDepths.pop();
        loopDepth = loopEntryDepths.length;
      }
      if (loopDepth > 0 && /\.(findAll|findBy|first|findWhere|query)\s*\(/.test(code)) {
        warnings.push(`[Regla 9 - Posible N+1] Query dentro de bucle en ${r}:${i + 1}`);
      }
    });

    if (/JSON\.parse\s*\(/.test(content) && !/(__proto__|constructor|prototype)/.test(content)) {
      warnings.push(`[Regla 9 - Seguridad JSON] JSON.parse sin filtrado de __proto__/constructor/prototype en ${r}`);
    }
    if (/import.*(Contactos|Productos)/i.test(r) && !/sanitizeCsv/i.test(content) && !/[=+@]/.test(content)) {
      warnings.push(`[Regla 9 - Seguridad CSV] Sin protección explícita contra CSV Formula Injection en ${r}`);
    }
  }

  // 10. SSOT Territorial: prohibido arrays literales de provincias fuera de jurisdicciones.js y seed.js
  for (const file of [...srcAllFiles, ...publicJsFiles]) {
    const r = rel(file);
    if (r === 'public/lib/jurisdicciones.js' || r === 'src/db/seed.js' || r === 'src/core/jurisdicciones.js') continue;
    const raw = fileContents.get(file) || '';
    const arrayMatches = raw.match(/\[[^\[\]]{10,800}\]/g) || [];
    for (const arr of arrayMatches) {
      const hits = ['Buenos Aires', 'Córdoba', 'Santa Fe', 'CABA', 'Mendoza', 'Tucumán'].filter(p => new RegExp(`['"]${p}['"]`).test(arr));
      if (hits.length >= 3) {
        errors.push(`[Regla 1 - SSOT Provincias] Array literal de provincias (${hits.join(', ')}) fuera de jurisdicciones.js/seed.js en ${r}`);
        break;
      }
    }
  }

  // 15. Impresión: prohibido window.print() en public/ (todo PDF va por el motor declarativo).
  for (const file of publicJsFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    raw.split('\n').forEach((linea, i) => {
      if (/window\.print\s*\(/.test(linea) && !linea.includes('audit-allow-print')) {
        errors.push(`[Regla 15 - Print] window.print() prohibido en ${r}:${i + 1} (usar openPdfFromGetEndpoint; opt-out explícito: comentario audit-allow-print)`);
      }
    });
  }

  // 12. POO & SSOT en generadores PDF (src/services/print/*PdfService.js)
  let pdfOopCount = 0;
  for (const file of srcPrintFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    if (r.endsWith('PdfService.js')) {
      const extendsBase = /export\s+class\s+\w+\s+extends\s+(BasePrintDocument|ComprobanteFiscalPdf|DocumentoLogisticoPdf|ReciboTesoreriaPdf|ReciboNominaPdf)\b/.test(raw);
      if (!extendsBase) {
        errors.push(`[Regla 3 - POO Print] El generador ${r} debe extender de BasePrintDocument o una de sus familias documentales`);
      } else {
        pdfOopCount++;
      }
      if (!/constructor\s*\(/.test(raw)) {
        warnings.push(`[Regla 3 - DI Print] Clase sin constructor(deps) explícito en ${r}`);
      }
      if (/function\s+fmtMoney/.test(raw)) {
        warnings.push(`[Regla 1 - SSOT Print] Helper local fmtMoney() en ${r} (usar this.fmtMoney / PdfTheme)`);
      }
    }
    if (!r.endsWith('pdfTheme.js') && /<style[\s\S]{80,}<\/style>/i.test(raw)) {
      warnings.push(`[Regla 1 - SSOT Print] Bloque <style> largo hardcodeado fuera de pdfTheme.js en ${r}`);
    }
  }
  infos.push(`[Regla 3 - POO Print] Generadores PDF sobre BasePrintDocument: ${pdfOopCount}`);

  // 13. Documentación consistente con la implementación: links que existen,
  // versión declarada en CAMBIOS.md y variables de entorno documentadas.
  {
    const vistosLinks = new Set();
    for (const file of docFiles) {
      const r = rel(file);
      const raw = fileContents.get(file) || '';
      for (const m of raw.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
        const link = String(m[1] || '').split('#')[0].trim();
        if (!link || /^(https?:|mailto:|\/)/.test(link)) continue;
        const clave = `${r}->${link}`;
        if (vistosLinks.has(clave)) continue;
        vistosLinks.add(clave);
        const existe = await fs.stat(path.join(path.dirname(file), link)).then(() => true).catch(() => false);
        if (!existe) {
          errors.push(`[Regla 13 - Documentación] Link roto en ${r}: ${link}`);
        }
      }
    }
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
      const cambios = fileContents.get(docFiles.find((f) => rel(f) === 'docs/CAMBIOS.md')) || '';
      if (pkg.version && !cambios.includes(`## v${pkg.version} `) && !cambios.includes(`## v${pkg.version}—`)) {
        errors.push(`[Regla 13 - Documentación] CAMBIOS.md no tiene sección para la versión v${pkg.version} de package.json`);
      }
    } catch { /* sin package.json legible: nada que auditar */ }
    try {
      const envSrc = fileContents.get(srcAllFiles.find((f) => rel(f) === 'src/config/env.js')) || '';
      const bloqueTemplate = envSrc.match(/ENV_TEMPLATE_FIELDS\s*=\s*\[([\s\S]*?)\];/)?.[1] || '';
      const clavesTemplate = [...bloqueTemplate.matchAll(/\['([A-Z_]+)'/g)].map((m) => m[1]);
      const envExample = await fs.readFile(path.join(ROOT, '.env.example'), 'utf8');
      const faltantesEnv = clavesTemplate.filter((c) => !new RegExp(`^#?${c}=`, 'm').test(envExample));
      if (faltantesEnv.length) {
        errors.push(`[Regla 13 - Documentación] .env.example sin las claves del template: ${faltantesEnv.join(', ')}`);
      }
    } catch { /* sin .env.example: nada que auditar */ }
    try {
      const roadmap = fileContents.get(docFiles.find((f) => rel(f) === 'docs/ROADMAP_Y_SPECS_PENDIENTES.md')) || '';
      const numeros = [...roadmap.matchAll(/^## (\d+)\./gm)].map((m) => m[1]);
      const duplicados = numeros.filter((n, i) => numeros.indexOf(n) !== i);
      if (duplicados.length) {
        errors.push(`[Regla 13 - Documentación] Secciones duplicadas en el roadmap: §${[...new Set(duplicados)].join(', §')}`);
      }
    } catch { /* sin roadmap legible: nada que auditar */ }
    infos.push(`[Regla 13 - Documentación] Links, versión, entorno y roadmap consistentes`);
  }

  // ── Regla 10: Desacoplamiento de Integraciones Externas ─────────────────────
  for (const file of fileContents.keys()) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    if (
      r.startsWith('src/modules/inventario/services/')
      || r === 'src/modules/contactos/services/contactoService.js'
      || r === 'src/modules/ventas/services/ventaService.js'
      || r === 'src/modules/compras/services/compraService.js'
    ) {
      if (/from\s+['"][^'"]*(wooService|meliService)\.js['"]/.test(raw)) {
        errors.push(`[Regla 10 - Desacoplamiento] Servicio core ${r} no debe importar integraciones externas (wooService/meliService)`);
      }
    }
    if (r === 'src/modules/woocommerce/services/wooService.js' || r === 'src/modules/mercadolibre/services/meliService.js') {
      if (/\b(contactoRepo|ventaRepo|compraRepo|plantillaRepo)\.(create|update)\s*\(/.test(raw)) {
        warnings.push(`[Regla 10 - Cero Bypass] ${r} escribe directo en repo core (usar createContacto/createVenta/createPlantilla)`);
      }
    }
  }

  // Regla 11: Integridad de Módulos ES en Frontend (public/ & server.js)
  const publicRoot = path.resolve(ROOT, 'public');
  const esmSpecRe = /(?:from\s+|^\s*import\s+|import\s*\(\s*)['"]([^'"]+)['"]/gm;
  for (const file of publicJsFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    for (const match of raw.matchAll(esmSpecRe)) {
      const spec = match[1];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const cleanSpec = spec.split('?')[0].split('#')[0];
        const resolved = path.resolve(path.dirname(file), cleanSpec);
        if (!resolved.startsWith(publicRoot + path.sep)) {
          errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa '${spec}' fuera de public/`);
        } else {
          const exists = await fs.access(resolved).then(() => true, () => false);
          if (!exists) {
            errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa '${spec}' pero no existe ${rel(resolved)}`);
          }
        }
      } else if (/^\/?(src|public)\//.test(spec)) {
        errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa ruta no servible '${spec}'`);
      }
    }
  }
  const serverRaw = await fs.readFile(path.join(ROOT, 'server.js'), 'utf8').catch(() => '');
  if (/(['"`])\/(lib|views)\/[^'"`]*\1[\s\S]{0,250}path\.join\([^)]*['"`]src['"`]/.test(serverRaw)) {
    errors.push(`[Regla 11 - ES Modules Frontend] server.js intercepta /lib/ o /views/ para servir archivos de src/`);
  }

  // Regla 13: Grafo Acíclico de Módulos (ModuleRegistry)
  try {
    const { ModuleRegistry } = await import('../src/core/moduleRegistry.js');
    const { registerCoreManifests } = await import('../src/modules/manifests.js');
    const reg = registerCoreManifests(new ModuleRegistry());
    reg.validateGraph();
    infos.push(`[Regla 13 - Módulos DAG] Módulos registrados en ModuleRegistry: ${reg.manifests.size} (0 ciclos)`);
  } catch (e) {
    errors.push(`[Regla 13 - Módulos DAG] ${e.message}`);
  }

  // Regla 14: Cero ciclos bidireccionales entre servicios de módulos en src/modules/
  const serviceEdges = new Set();
  for (const file of srcServiceFiles) {
    const r = rel(file);
    const parts = r.split('/');
    if (parts.length < 4) continue;
    const m1 = parts[2];
    const raw = fileContents.get(file) || '';
    for (const m of raw.matchAll(/import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g)) {
      if (!m[1].startsWith('.')) continue;
      const targetRel = rel(path.resolve(path.dirname(file), m[1]));
      const tParts = targetRel.split('/');
      if (tParts[0] === 'src' && tParts[1] === 'modules' && tParts[3] === 'services' && tParts[2] !== m1) {
        serviceEdges.add(`${m1}->${tParts[2]}`);
      }
    }
  }
  for (const edge of serviceEdges) {
    const [a, b] = edge.split('->');
    if (a < b && serviceEdges.has(`${b}->${a}`)) {
      errors.push(`[Regla 14 - Cero Ciclos] Dependencia circular entre módulos: ${a} <-> ${b}`);
    }
  }

  // Regla 16: Cero wiring manual de rutas/PDFs de dominio en src/routes/api.js y vistas en public/app.js
  const apiRaw = fileContents.get(path.join(ROOT, 'src/routes/api.js')) || '';
  if (/Routes\.js['"]|PdfService\.js['"]/.test(apiRaw)) {
    errors.push('[Regla 16 - Registro Único] src/routes/api.js no debe importar *Routes.js ni *PdfService.js manualmente');
  }
  const appRaw = fileContents.get(path.join(ROOT, 'public/app.js')) || '';
  if (/View\.js['"]/.test(appRaw)) {
    errors.push('[Regla 16 - Registro Único] public/app.js no debe importar *View.js manualmente (usar public/modules/index.js)');
  }

  // Regla 15: src/db/models.js debe mantenerse como agregador de src/modules/*/models.js
  const modelsAggRaw = await fs.readFile(path.join(ROOT, 'src/db/models.js'), 'utf8').catch(() => '');
  const modelsAggLines = modelsAggRaw.split(/\r?\n/).length;
  if (modelsAggLines > 120) {
    errors.push(`[Regla 15 - Propiedad de Modelos] src/db/models.js tiene ${modelsAggLines} líneas (máx 120); definir tablas en src/modules/<dominio>/models.js`);
  }

  // Regla 17: el cambio de empresa no debe dejar datos de la empresa anterior.
  // El callback de switch en public/app.js tiene que limpiar el caché de GETs
  // (claveado por URL) y recargar los formatos de la empresa activa antes de
  // remontar la vista; el selector debe seguir pasando por switch-empresa.
  const erroresAntes17 = errors.length;
  const switchBlock = (appRaw.match(/renderTopbarEmpresaSelector\(user,[\s\S]*?\n    \}\);/)?.[0] || '')
    .split('\n').map((l) => stripComments(l)).join('\n');
  if (!/clearApiCache\(\)/.test(switchBlock)) {
    errors.push('[Regla 17 - Cambio de Empresa] El callback de cambio de empresa en public/app.js debe llamar a clearApiCache() antes de remontar (los GET cacheados son de la empresa anterior)');
  }
  if (!/setDecimalesConfig/.test(switchBlock) || !/\/api\/auth\/me/.test(switchBlock)) {
    errors.push('[Regla 17 - Cambio de Empresa] El callback de cambio de empresa en public/app.js debe recargar los formatos (/api/auth/me + setDecimalesConfig) de la empresa activa antes de remontar');
  }
  const appShellRaw = fileContents.get(path.join(ROOT, 'public/lib/appShell.js')) || '';
  if (!/\/api\/auth\/switch-empresa/.test(appShellRaw)) {
    errors.push('[Regla 17 - Cambio de Empresa] public/lib/appShell.js debe cambiar de empresa vía /api/auth/switch-empresa');
  }
  if (switchBlock && errors.length === erroresAntes17) {
    infos.push('[Regla 17 - Cambio de Empresa] Switch limpia caché y recarga formatos de la empresa activa');
  }

  // Regla 18: los handlers de grilla reciben un objeto ({ row, key, value });
  // declarar un parámetro simple ((row) / (ctx)) lee campos del objeto
  // equivocado y las altas salen con datos vacíos o duplicados.
  const rxHandlerSimple = /\b(onCreateRow|onCellChange)\s*:\s*(?:async\s*)?\(\s*([A-Za-z_$][\w$]*)\s*\)/;
  for (const file of publicJsFiles) {
    const r = rel(file);
    if (!r.startsWith('public/modules/')) continue;
    (fileContents.get(file) || '').split('\n').forEach((line, i) => {
      const code = stripComments(line);
      const m = code.match(rxHandlerSimple);
      if (m) {
        errors.push(`[Regla 18 - Handlers de Grilla] ${m[1]} recibe ({ row, key, value }) y debe desestructurarlo en ${r}:${i + 1}`);
      }
    });
  }

  // Regla 19: Registros SSOT — los mapas/registros canónicos (códigos AFIP
  // de comprobante y documento, condición IVA, estados externos de canales)
  // viven en una sola fuente (fiscalRules / public/lib/ssotConstants.js).
  // Redefinirlos como literales en un servicio diverge en silencio (así
  // pasaron los mapas AFIP duplicados y los mapeos de condición IVA).
  for (const file of srcAllFiles) {
    const r = rel(file);
    if (r === 'src/modules/afip/services/fiscalRules.js') continue;
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\bAFIP_(CBTE_TIPO|DOC_TIPO|CBTE_COD|DOC_COD)\b/.test(code)) {
        errors.push(`[Regla 19 - Registros SSOT] Mapa AFIP local en ${r}:${i + 1} — usar fiscalRules (codigoTipoComprobanteAfip / codigoDocumentoAfip)`);
      }
      if (/\b(CUIT|CUIL|CDI|LE|LC|CI|DNI|Pasaporte)\s*:\s*'?(80|86|87|89|90|91|94|96|99)'?\b/.test(code)) {
        errors.push(`[Regla 19 - Registros SSOT] Código de documento AFIP literal en ${r}:${i + 1} — usar CODIGOS_DOCUMENTO_AFIP de fiscalRules`);
      }
      if (/['"](FA|ND|NC|REC|FCE|NDE|NCE)-[ABCME]['"]\s*:/.test(code)) {
        errors.push(`[Regla 19 - Registros SSOT] Código de comprobante AFIP literal en ${r}:${i + 1} — derivar de COMPROBANTES_AR (fiscalRules)`);
      }
      if (r !== 'src/modules/afip/services/afipService.js'
        && /condicionIva\s*=\s*'(Responsable Inscripto|Monotributo|Monotributista|Exento|Consumidor Final)'/.test(code)) {
        errors.push(`[Regla 19 - Registros SSOT] Condición IVA hardcodeada en ${r}:${i + 1} — usar normalizarCondicionIva/canonicalizeCondicionIva de fiscalRules`);
      }
    });
  }
  const reglasEstadosExternos = [
    { file: 'src/modules/woocommerce/services/wooService.js', rx: /\[\s*'(processing|completed|on-hold|pending|cancelled|refunded|failed|trash|draft)'/, registro: 'ESTADOS_PEDIDO_WOO' },
    { file: 'src/modules/mercadopago/services/mpService.js', rx: /\[\s*'(approved|authorized|pending|in_process|in_mediation|rejected|cancelled|refunded|charged_back)'/, registro: 'ESTADOS_PAGO_MP' },
  ];
  for (const { file, rx, registro } of reglasEstadosExternos) {
    const lines = (fileContents.get(path.join(ROOT, file)) || '').split('\n');
    lines.forEach((line, i) => {
      if (rx.test(stripComments(line))) {
        errors.push(`[Regla 19 - Registros SSOT] Lista literal de estados externos en ${file}:${i + 1} — usar ${registro} del SSOT`);
      }
    });
  }

  console.log(`=== Auditoría de Reglas (vagnora-erp) [${Date.now() - t0} ms] ===`);
  for (const info of infos) console.log(`INFO: ${info}`);
  for (const warn of warnings) console.log(`WARN: ${warn}`);
  for (const err of errors) console.error(`ERROR: ${err}`);

  if (errors.length === 0) {
    console.log('OK: Todas las reglas críticas se cumplen (0 errores).');
    process.exit(0);
  } else {
    console.error(`FALLO: Se encontraron ${errors.length} violaciones críticas.`);
    process.exit(1);
  }
}

main();
