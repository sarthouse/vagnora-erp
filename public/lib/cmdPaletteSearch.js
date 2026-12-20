// Búsqueda global de objetos para la paleta Ctrl+K (§13 Fase 1): mapeo puro
// de resultados de los endpoints de listado existentes a ítems de la paleta.
// Sin DOM ni red: la paleta orquesta los fetch; acá vive el contrato de
// tipos, permisos, URLs y presentación (testeable).

export function extraerItems(res) {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.items)) return res.items;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

function subtituloPartes(...partes) {
  return partes.filter(Boolean).join(' · ');
}

export const TIPOS_BUSQUEDA_PALETA = Object.freeze([
  {
    tipo: 'contactos',
    grupo: 'Contactos',
    perm: 'contactos.ver',
    url: (q) => `/api/contactos?search=${encodeURIComponent(q)}&pageSize=5`,
    mapear: (c) => ({
      label: c.nombre || c.razon_social || 'Contacto',
      subtitle: subtituloPartes(c.cuit, c.email),
      href: `/contactos/${c.id}`,
    }),
  },
  {
    tipo: 'ventas',
    grupo: 'Ventas',
    perm: 'ventas.ver',
    url: (q) => `/api/ventas?search=${encodeURIComponent(q)}&pageSize=5`,
    mapear: (v, fmtTotal) => ({
      label: v.numero || 'Venta',
      subtitle: subtituloPartes(v.estado, fmtTotal(v.total)),
      href: `/ventas/${v.id}`,
    }),
  },
  {
    tipo: 'compras',
    grupo: 'Compras',
    perm: 'compras.ver',
    url: (q) => `/api/compras?search=${encodeURIComponent(q)}&pageSize=5`,
    mapear: (c, fmtTotal) => ({
      label: c.numero || 'Compra',
      subtitle: subtituloPartes(c.estado, fmtTotal(c.total)),
      href: `/compras/${c.id}`,
    }),
  },
  {
    tipo: 'productos',
    grupo: 'Productos',
    perm: 'inventario.ver',
    url: (q) => `/api/productos?search=${encodeURIComponent(q)}&pageSize=6`,
    mapear: (p, _fmtTotal, q) => {
      const consulta = String(q || '').toLowerCase();
      const exacto = String(p.codigo_barras || '').toLowerCase() === consulta
        || String(p.sku || '').toLowerCase() === consulta;
      return {
        label: `${p.nombre || 'Producto'}${p.codigo_barras ? ` — ${p.codigo_barras}` : (p.sku ? ` — ${p.sku}` : '')}`,
        subtitle: '',
        href: `/plantillas/${p.plantilla_id}`,
        exact: exacto,
      };
    },
  },
  {
    tipo: 'proyectos',
    grupo: 'Proyectos',
    perm: 'proyectos.ver',
    url: (q) => `/api/proyectos?search=${encodeURIComponent(q)}&pageSize=5`,
    mapear: (p) => ({
      label: p.nombre || p.codigo || 'Proyecto',
      subtitle: subtituloPartes(p.codigo, p.estado),
      href: `/proyectos/${p.id}`,
    }),
  },
  {
    tipo: 'empleados',
    grupo: 'Empleados',
    perm: 'rrhh.ver',
    url: (q) => `/api/nomina/empleados?search=${encodeURIComponent(q)}`,
    mapear: (e) => ({
      label: [e.apellido, e.nombre].filter(Boolean).join(', ') || e.nombre_completo || 'Empleado',
      subtitle: subtituloPartes(e.legajo ? `Legajo ${e.legajo}` : '', e.cuil || e.cuit),
      href: `/rrhh/empleados/${e.id}`,
    }),
  },
]);

export function tiposPermitidos(hasPerm) {
  if (typeof hasPerm !== 'function') return [...TIPOS_BUSQUEDA_PALETA];
  return TIPOS_BUSQUEDA_PALETA.filter((t) => {
    try { return hasPerm(t.perm); } catch { return false; }
  });
}

export function mapearGrupoResultados(definicion, res, { q = '', fmtTotal = (n) => (n === undefined || n === null || n === '' ? '' : `$ ${Number(n) || 0}`) } = {}) {
  const items = extraerItems(res).slice(0, 5);
  return items.map((item) => {
    const mapped = definicion.mapear(item, fmtTotal, q);
    return {
      label: mapped.label,
      subtitle: mapped.subtitle || '',
      href: mapped.href,
      group: definicion.grupo,
      tipo: definicion.tipo,
      exact: Boolean(mapped.exact),
      el: null,
    };
  });
}

export function ordenarItemsPaleta(objectItems) {
  const exactos = objectItems.filter((i) => i.exact);
  const resto = objectItems.filter((i) => !i.exact);
  return [...exactos, ...resto];
}

const GRUPO_POR_TIPO_BUSCADOR = Object.freeze({
  contacto: 'Contactos', producto: 'Productos', venta: 'Ventas', compra: 'Compras',
  requerimiento: 'Requerimientos', orden: 'Órdenes de producción', proyecto: 'Proyectos',
  tarea: 'Tareas', caso: 'Casos',
});

/** Mapea la respuesta de GET /api/buscar a ítems de la paleta (puro, testeable). */
export function mapearResultadosBuscador(res) {
  const lista = Array.isArray(res) ? res : (res?.resultados || []);
  return lista.map((r) => ({
    label: r.titulo || '',
    subtitle: r.subtitulo || '',
    group: GRUPO_POR_TIPO_BUSCADOR[r.tipo] || r.badge || 'Resultados',
    href: r.ruta_ui || '',
    tipo: r.tipo || '',
    id: r.id ?? null,
  }));
}
