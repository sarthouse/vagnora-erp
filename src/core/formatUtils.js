/**
 * Utilidades numericas/de fecha compartidas por los servicios.
 * round2: redondeo monetario a 2 decimales (reemplaza las definiciones
 * locales duplicadas en los servicios mas cargados).
 */
export function round2(n) {
  return Number(Number(n || 0).toFixed(2));
}

/** Fecha ISO YYYY-MM-DD (de un Date, una cadena o hoy). */
export function hoyIso(fecha = null) {
  if (fecha instanceof Date) return fecha.toISOString().slice(0, 10);
  const texto = String(fecha || '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(texto) ? texto.slice(0, 10) : new Date().toISOString().slice(0, 10);
}

/** Dia YYYY-MM-DD de un valor de fecha de DB (Date de timestamptz o cadena); '' si no hay fecha valida. */
export function diaIso(valor) {
  if (!valor) return '';
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? '' : valor.toISOString().slice(0, 10);
  const texto = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(texto)) return texto.slice(0, 10);
  const fecha = new Date(texto);
  return Number.isNaN(fecha.getTime()) ? '' : fecha.toISOString().slice(0, 10);
}

/** Periodo YYYY-MM de una fecha (o del mes actual). */
export function periodoActual(fecha = null) {
  return hoyIso(fecha).slice(0, 7);
}
