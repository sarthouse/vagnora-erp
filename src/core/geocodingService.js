/**
 * Geocodificación opcional vía Nominatim (OpenStreetMap): solo manual,
 * un resultado, sin dependencias. Uso responsable: identificar la app en
 * el User-Agent y no hacer bulk (política de Nominatim).
 */

export function parsearRespuestaNominatim(data) {
  const primero = Array.isArray(data) ? data[0] : null;
  if (!primero) return null;
  const lat = Number(primero.lat);
  const lng = Number(primero.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    display_name: String(primero.display_name || '').trim(),
  };
}

export function armarDireccionParaGeocodificar({ direccion = '', localidad = '', provincia = '', codigo_postal = '', pais = '' } = {}) {
  return [direccion, localidad, provincia, codigo_postal, pais]
    .map((p) => String(p || '').trim())
    .filter(Boolean)
    .join(', ');
}

export async function geocodificarDireccion(texto, { fetchFn = null } = {}) {
  const consulta = String(texto || '').trim();
  if (!consulta) throw new Error('No hay dirección para geocodificar.');
  const fetcher = fetchFn || ((...args) => globalThis.fetch(...args));
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(consulta)}&format=json&limit=1`;
  let res;
  try {
    res = await fetcher(url, {
      headers: { 'User-Agent': 'VagnoraERP/1.0 (geocodificacion manual)' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error('No se pudo contactar el servicio de geocodificación (Nominatim/OSM). Revisá la conexión e intentá de nuevo.');
  }
  if (!res?.ok) throw new Error(`El servicio de geocodificación respondió ${res?.status || 'sin respuesta'}.`);
  const data = await res.json().catch(() => []);
  const resultado = parsearRespuestaNominatim(data);
  if (!resultado) throw new Error('No se encontró la dirección en OpenStreetMap. Revisá el texto e intentá de nuevo.');
  return resultado;
}
