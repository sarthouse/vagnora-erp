export const id = '08-import-exchange';
export const titulo = 'Motores de importación seguros';
export const reglas = ['9'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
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
}
