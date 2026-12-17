/**
 * Ajuste de stock por conteo físico: convierte las líneas cargadas con la
 * cantidad contada en líneas de movimiento (cantidad = |contado − stock| y
 * dirección según el signo), que es lo que el backend ya procesa para el
 * tipo 'ajuste'. Las líneas sin diferencia se excluyen, como en el asistente.
 */

function round4(v) {
  return Number(Number(v || 0).toFixed(4));
}

export function contarSeriesLinea(linea) {
  let valor = linea?.seriales ?? linea?.seriales_json ?? '';
  try {
    if (typeof valor === 'string' && valor.trim().startsWith('[')) valor = JSON.parse(valor);
  } catch { /* texto libre separado por coma */ }
  if (Array.isArray(valor)) return valor.filter(Boolean).length;
  return String(valor || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).length;
}

/** Stock en sistema (suma de quants) para un producto, ubicación y lote dados. */
export function stockActualDesdeQuants(quants, { producto_id, ubicacion_id = null, lote = '' } = {}) {
  const rows = Array.isArray(quants) ? quants : (quants?.items || []);
  const loteNorm = String(lote || '').trim();
  const filtrados = rows.filter(q =>
    String(q.producto_id) === String(producto_id)
    && (!ubicacion_id || Number(q.ubicacion_id) === Number(ubicacion_id))
    && (!loteNorm || String(q.lote_codigo || q.lote || '') === loteNorm),
  );
  return round4(filtrados.reduce((sum, q) => sum + Number(q.cantidad || 0), 0));
}

/**
 * @param {Array<object>} lineas Líneas reales con `contado` cargado.
 * @param {(linea: object) => number} stockActualFn Stock en sistema por línea.
 * @returns {{ lineas: Array<object>, errores: Array<string> }}
 */
export function convertirLineasAjusteConteo(lineas, stockActualFn) {
  const salida = [];
  const errores = [];
  (lineas || []).forEach((linea, idx) => {
    if (!linea?.producto_id) return;
    const nro = idx + 1;
    const contadoRaw = linea.contado;
    if (contadoRaw === null || contadoRaw === undefined || contadoRaw === '') {
      errores.push(`Falta la cantidad contada en la línea ${nro}`);
      return;
    }
    const contado = Number(contadoRaw);
    if (!Number.isFinite(contado) || contado < 0) {
      errores.push(`La cantidad contada de la línea ${nro} debe ser un número desde cero`);
      return;
    }
    const stock = Number(stockActualFn(linea));
    if (!Number.isFinite(stock)) {
      errores.push(`No se pudo consultar el stock actual de la línea ${nro}`);
      return;
    }
    const diferencia = round4(contado - stock);
    if (diferencia === 0) return;
    const cantidad = Math.abs(diferencia);
    if (Number(linea._requiere_serial) === 1 && contarSeriesLinea(linea) !== cantidad) {
      errores.push(`La línea ${nro} requiere ${cantidad} series para la cantidad a ${diferencia > 0 ? 'ingresar' : 'egresar'}`);
      return;
    }
    const limpia = {};
    for (const [k, v] of Object.entries(linea)) {
      // La cantidad ya va en unidades base: la presentación no viaja.
      if (k.startsWith('_') || k === 'contado' || k === 'presentacion_id' || k === 'presentacion_denominacion'
        || k === 'cantidad_paquete' || k === 'cantidad_paquetes' || k === 'precio_paquete') continue;
      limpia[k] = v;
    }
    salida.push({
      ...limpia,
      cantidad,
      direccion: diferencia > 0 ? 'ingreso' : 'egreso',
    });
  });
  return { lineas: salida, errores };
}
