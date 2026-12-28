/**
 * Agrupación temporal compartida para las series de evolución de los canales
 * (WooCommerce, Mercado Libre y Mercado Pago): día, semana (lunes) o mes.
 */

export function normalizarAgrupacion(valor) {
  const v = String(valor || 'dia').trim().toLowerCase();
  return v === 'semana' || v === 'mes' ? v : 'dia';
}

export function normalizarDiasPreset(valor) {
  const n = Number(valor);
  return [7, 14, 30, 60, 90, 180].includes(n) ? n : 0;
}

/**
 * Rango de los últimos N días terminando en la fecha más reciente de la serie
 * (así el preset no queda vacío si la última sincronización es vieja).
 */
export function rangoUltimosDias(fechas, dias) {
  const diasN = normalizarDiasPreset(dias);
  if (!diasN) return null;
  const validas = (fechas || [])
    .map(f => String(f || '').slice(0, 10))
    .filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f))
    .sort();
  const hasta = validas[validas.length - 1] || '';
  if (!hasta) return null;
  const desdeMs = new Date(`${hasta}T00:00:00Z`).getTime() - (diasN - 1) * 86400000;
  return { desde: new Date(desdeMs).toISOString().slice(0, 10), hasta, dias: diasN };
}

function isoFecha(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Devuelve el período que contiene a `fecha` (YYYY-MM-DD) según la agrupación:
 * `{ fecha, desde, hasta }` donde `fecha` es el inicio del bucket.
 */
export function periodoDesdeFecha(fecha, agrupacion) {
  const agr = normalizarAgrupacion(agrupacion);
  const texto = String(fecha || '').slice(0, 10);
  const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  if (agr === 'mes') {
    const inicio = `${match[1]}-${match[2]}-01`;
    const fin = isoFecha(new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)));
    return { fecha: inicio, desde: inicio, hasta: fin };
  }

  if (agr === 'semana') {
    const base = new Date(`${texto}T00:00:00Z`);
    const diffLunes = (base.getUTCDay() + 6) % 7;
    const lunes = new Date(base.getTime() - diffLunes * 86400000);
    const domingo = new Date(lunes.getTime() + 6 * 86400000);
    return { fecha: isoFecha(lunes), desde: isoFecha(lunes), hasta: isoFecha(domingo) };
  }

  return { fecha: texto, desde: texto, hasta: texto };
}

/**
 * Agrega una serie diaria (`[{ fecha, count, ...montos }]`) al período
 * elegido sumando todos los campos numéricos. Conserva `fecha` = inicio del
 * bucket y agrega `desde`/`hasta` para etiquetar en la UI.
 */
export function agregarSeriePorPeriodo(filas = [], agrupacion) {
  const agr = normalizarAgrupacion(agrupacion);
  const porBucket = new Map();

  for (const fila of filas || []) {
    const periodo = periodoDesdeFecha(fila?.fecha, agr);
    if (!periodo) continue;
    const clave = periodo.fecha;
    let bucket = porBucket.get(clave);
    if (!bucket) {
      bucket = { fecha: clave, desde: periodo.desde, hasta: periodo.hasta };
      porBucket.set(clave, bucket);
    }
    for (const [campo, valor] of Object.entries(fila)) {
      if (campo === 'fecha' || campo === 'desde' || campo === 'hasta') continue;
      const n = Number(valor);
      if (!Number.isFinite(n)) continue;
      bucket[campo] = Number(((Number(bucket[campo] || 0)) + n).toFixed(2));
    }
  }

  return [...porBucket.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}
