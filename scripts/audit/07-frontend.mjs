export const id = '07-frontend';
export const titulo = 'Frontend: vistas declarativas, CSS y grillas';
export const reglas = ['8'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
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
        // Los bloques con acción primaria etiquetada son toolbars intencionales
        // (Guardar/Aprobar/Facturar...): la etiqueta visible manda sobre el ícono.
        if (/class="[^"]*\bbtn-sm\b[^"]*"/.test(blk) && !/btn-primary/.test(blk) && !/renderActionBtn\s*\(/.test(blk) && !/<svg\b/.test(blk)) {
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
    'inventario/views/conteoCiclicoView.js inventario/views/edicionMasivaView.js inventario/views/flujoStockView.js inventario/views/inventarioView.js inventario/views/kardexView.js ' +
    'inventario/views/plantillasView.js inventario/views/rutasStockView.js inventario/views/trazabilidadView.js legal/views/legalView.js ' +
    'mensajes/views/mensajesView.js mercadolibre/views/meliView.js mercadopago/views/mpView.js mrp/views/costosConsolidadosView.js ' +
    'mrp/views/cronogramaView.js mrp/views/seguimientoProduccionView.js mrp/views/etapasView.js mrp/views/pendientesView.js mrp/views/tallerPortalView.js proyectos/views/archivosView.js ' +
    'proyectos/views/calendarioView.js proyectos/views/contratosView.js proyectos/views/documentosView.js proyectos/views/expedientesView.js ' +
    'proyectos/views/hojasView.js proyectos/views/proyectosView.js proyectos/views/tableroPersonalizadoView.js proyectos/views/tareasView.js ' +
    'rrhh/views/artView.js rrhh/views/nominaView.js rrhh/views/reclutamientoView.js tesoreria/views/chequesView.js ' +
    'base/views/totpView.js base/views/tablerosView.js tesoreria/views/conciliacionBancariaView.js tesoreria/views/flujoCajaView.js tesoreria/views/margenConsolidadoView.js ' +
    'tesoreria/views/prestamosView.js tesoreria/views/tesoreriaCuentasView.js ventas/views/comercialReglasView.js ' +
    'ventas/views/condicionesComercialesView.js ventas/views/pedidosVentaView.js ventas/views/suscripcionesView.js woocommerce/views/wooView.js'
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
      // La apertura de pestaña es `{\n id:`; un `{ id:` inline (ej. attrs de
      // renderActionBtn dentro del html) no abre una pestaña nueva.
      const tabBlocks = tabsBlockMatch[1].split(/\{\s*\n\s*id\s*:/).slice(1);
      for (const tb of tabBlocks) {
        if (!/\b(onMount|render|customRender|html|content)\b/.test(tb)) {
          errors.push(`[Regla 8 - Tabs Motor] Pestaña sin onMount/render/html/content en ${r}`);
          break;
        }
      }
    }
  }
}
