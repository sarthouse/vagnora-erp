/**
 * Mapa embebido opcional (Leaflet + OpenStreetMap) para fichas de contacto
 * y detalle de hoja de ruta. La librería se carga bajo demanda desde CDN
 * solo cuando hay un mapa para mostrar; si no hay red o el CDN no responde,
 * el contenedor queda con el texto de respaldo y los links directos a
 * Google Maps/Waze siguen siendo la vía principal. Sin dependencias en
 * package.json: Leaflet no es dependencia del servidor.
 */

const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';

let promesaLeaflet = null;

function cargarLeaflet() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Sin ventana'));
  if (window.L) return Promise.resolve(window.L);
  if (promesaLeaflet) return promesaLeaflet;
  promesaLeaflet = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LEAFLET_CSS;
    document.head.appendChild(css);
    const script = document.createElement('script');
    script.src = LEAFLET_JS;
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet no cargó')));
    script.onerror = () => reject(new Error('No se pudo cargar el mapa'));
    document.head.appendChild(script);
  });
  return promesaLeaflet;
}

/**
 * Monta un mapa en `contenedor` con los puntos dados: [{ lat, lng, titulo }].
 * Con un solo punto centra ahí; con varios numera las paradas en orden y
 * encuadra el recorrido. Devuelve el mapa creado o null si no se pudo.
 */
export async function montarMapaEmbebido(contenedor, puntos = []) {
  if (!contenedor) return null;
  const validos = (puntos || []).filter((p) => Number.isFinite(Number(p?.lat)) && Number.isFinite(Number(p?.lng)));
  if (!validos.length) return null;
  contenedor.innerHTML = '<p class="muted text-sm">Cargando el mapa…</p>';
  let L;
  try {
    L = await cargarLeaflet();
  } catch {
    contenedor.innerHTML = '<p class="muted text-sm">El mapa no se pudo cargar. Usá los links de navegación de la ficha.</p>';
    return null;
  }
  contenedor.innerHTML = '';
  const mapEl = document.createElement('div');
  mapEl.className = 'mapa-embebido';
  contenedor.appendChild(mapEl);
  const mapa = L.map(mapEl, { scrollWheelZoom: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© colaboradores de OpenStreetMap',
  }).addTo(mapa);
  const latlngs = [];
  validos.forEach((p, i) => {
    const latlng = [Number(p.lat), Number(p.lng)];
    latlngs.push(latlng);
    const titulo = String(p.titulo || '').trim();
    if (validos.length > 1) {
      const icono = L.divIcon({ className: 'mapa-parada-icono', html: `<span>${i + 1}</span>`, iconSize: [26, 26] });
      L.marker(latlng, { icon: icono }).addTo(mapa).bindPopup(titulo || `Parada ${i + 1}`);
    } else {
      L.marker(latlng).addTo(mapa).bindPopup(titulo || 'Ubicación');
    }
  });
  if (latlngs.length > 1) {
    mapa.fitBounds(L.latLngBounds(latlngs).pad(0.15));
  } else {
    mapa.setView(latlngs[0], 15);
  }
  setTimeout(() => { try { mapa.invalidateSize(); } catch { /* la vista ya quedó centrada */ } }, 250);
  return mapa;
}
