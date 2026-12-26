export const id = '19-ssot-registros';
export const titulo = 'Registros SSOT sin redefinir';
export const reglas = ['19'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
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
}
