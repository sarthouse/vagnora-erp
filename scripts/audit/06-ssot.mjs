export const id = '06-ssot';
export const titulo = 'Literales SSOT de estados y tipos';
export const reglas = ['7', '7b', '7c'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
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
}
