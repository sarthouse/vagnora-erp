import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { hasPermission } from './authService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const compraRepo = new BaseRepository({ model: MODELS.compras });
const pedidoRepo = new BaseRepository({ model: MODELS.requerimientos });
const ordenRepo = new BaseRepository({ model: MODELS.ordenes_produccion });
const proyectoRepo = new BaseRepository({ model: MODELS.proyectos });
const tareaRepo = new BaseRepository({ model: MODELS.tareas });
const casoRepo = new BaseRepository({ model: MODELS.casos });

function like(q) {
  return `%${String(q).replace(/[%_]/g, ' ')}%`;
}

function nombresDe(ids, repo, campos) {
  const limpios = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (!limpios.length) return new Map();
  return new Map(repo.query().select('id', ...campos).whereIn('id', limpios).all().map((r) => [Number(r.id), r]));
}

/**
 * Buscador global (§13 Fase 2): un solo endpoint sobre las entidades
 * principales, filtrado por los permisos ACL del usuario autenticado.
 * Cada entidad busca en paralelo con LIKE acotado por `limit` por tipo.
 */
export class BuscadorService {
  constructor(deps = {}) {
    this.contactoRepo = deps.contactoRepo || contactoRepo;
    this.productoRepo = deps.productoRepo || productoRepo;
    this.ventaRepo = deps.ventaRepo || ventaRepo;
    this.compraRepo = deps.compraRepo || compraRepo;
    this.pedidoRepo = deps.pedidoRepo || pedidoRepo;
    this.ordenRepo = deps.ordenRepo || ordenRepo;
    this.proyectoRepo = deps.proyectoRepo || proyectoRepo;
    this.tareaRepo = deps.tareaRepo || tareaRepo;
    this.casoRepo = deps.casoRepo || casoRepo;
  }

  buscarGlobal({ q = '', limit = 5, user = null } = {}) {
  const consulta = String(q || '').trim();
  if (consulta.length < 2) return { resultados: [] };
  const lim = Math.min(20, Math.max(1, Math.trunc(Number(limit) || 5)));
  const patron = like(consulta);
  const puede = (perm) => hasPermission(user, perm);
  const salida = [];

  if (puede('contactos.ver')) {
    const rows = this.contactoRepo.query()
      .where('nombre', 'like', patron).orWhere('razon_social', 'like', patron).orWhere('cuit', 'like', patron).orWhere('email', 'like', patron)
      .orderBy('nombre', 'ASC').limit(lim).all();
    for (const c of rows) {
      salida.push({
        tipo: 'contacto', id: c.id,
        titulo: c.nombre || c.razon_social || 'Contacto',
        subtitulo: [c.cuit, c.email].filter(Boolean).join(' · '),
        ruta_ui: `/contactos/${c.id}`, badge: 'Contacto',
      });
    }
  }

  if (puede('inventario.ver')) {
    const rows = this.productoRepo.query()
      .where('nombre', 'like', patron).orWhere('sku', 'like', patron).orWhere('codigo_barras', 'like', patron)
      .orderBy('nombre', 'ASC').limit(lim).all();
    for (const p of rows) {
      salida.push({
        tipo: 'producto', id: p.id,
        titulo: p.nombre || 'Producto',
        subtitulo: [p.sku, p.codigo_barras].filter(Boolean).join(' · '),
        ruta_ui: p.plantilla_id ? `/plantillas/${p.plantilla_id}` : `/inventario`,
        badge: 'Producto',
      });
    }
  }

  if (puede('ventas.ver')) {
    const rows = this.ventaRepo.query('v')
      .select('v.*', "COALESCE(c.nombre, '') as cliente_nombre")
      .leftJoin('contactos', 'c', 'c.id', 'v.contacto_id')
      .where('v.numero', 'like', patron).orWhere('v.cae', 'like', patron).orWhere('v.observaciones', 'like', patron)
      .orderBy('v.fecha', 'DESC').orderBy('v.id', 'DESC').limit(lim).all();
    for (const v of rows) {
      salida.push({
        tipo: 'venta', id: v.id,
        titulo: `Venta ${v.numero || `#${v.id}`}`,
        subtitulo: [v.cliente_nombre, v.estado].filter(Boolean).join(' · '),
        ruta_ui: `/ventas/${v.id}`, badge: 'Venta',
      });
    }
  }

  if (puede('compras.ver')) {
    const rows = this.compraRepo.query('c')
      .select('c.*', "COALESCE(ct.nombre, '') as proveedor_nombre")
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .where('c.numero', 'like', patron).orWhere('ct.nombre', 'like', patron)
      .orderBy('c.fecha', 'DESC').orderBy('c.id', 'DESC').limit(lim).all();
    for (const c of rows) {
      salida.push({
        tipo: 'compra', id: c.id,
        titulo: `Compra ${c.numero || `#${c.id}`}`,
        subtitulo: [c.proveedor_nombre, c.estado].filter(Boolean).join(' · '),
        ruta_ui: `/compras/${c.id}`, badge: 'Compra',
      });
    }
  }

  if (puede('produccion.ver')) {
    const rowsPed = this.pedidoRepo.query('ped')
      .select('ped.*', "COALESCE(pt.nombre, '') as plantilla_nombre")
      .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
      .where('ped.observaciones', 'like', patron).orWhere('ped.requerimiento', 'like', patron)
      .orderBy('ped.id', 'DESC').limit(lim).all();
    for (const p of rowsPed) {
      salida.push({
        tipo: 'requerimiento', id: p.id,
        titulo: `Requerimiento #${p.requerimiento}`,
        subtitulo: [p.plantilla_nombre, p.estado].filter(Boolean).join(' · '),
        ruta_ui: `/requerimientos/${p.id}`, badge: 'Requerimiento',
      });
    }

    const rowsOrd = this.ordenRepo.query('op')
      .select('op.*', "COALESCE(pt.nombre, '') as plantilla_nombre")
      .leftJoin('producto_plantillas', 'pt', 'pt.id', 'op.plantilla_id')
      .where('op.codigo', 'like', patron).orWhere('op.notas', 'like', patron)
      .orderBy('op.id', 'DESC').limit(lim).all();
    for (const o of rowsOrd) {
      salida.push({
        tipo: 'orden', id: o.id,
        titulo: `OP ${o.codigo || `#${o.id}`}`,
        subtitulo: [o.plantilla_nombre, o.estado].filter(Boolean).join(' · '),
        ruta_ui: `/ordenes/${o.id}`, badge: 'Orden',
      });
    }
  }

  if (puede('proyectos.ver')) {
    const rowsPry = this.proyectoRepo.query()
      .where('nombre', 'like', patron).orWhere('codigo', 'like', patron)
      .orderBy('nombre', 'ASC').limit(lim).all();
    for (const p of rowsPry) {
      salida.push({
        tipo: 'proyecto', id: p.id,
        titulo: p.nombre || 'Proyecto',
        subtitulo: [p.codigo, p.estado].filter(Boolean).join(' · '),
        ruta_ui: `/proyectos/${p.id}`, badge: 'Proyecto',
      });
    }

    const rowsTar = this.tareaRepo.query()
      .where('titulo', 'like', patron)
      .orderBy('id', 'DESC').limit(lim).all();
    const pryIds = rowsTar.map((t) => t.proyecto_id);
    const pryPorId = nombresDe(pryIds, this.proyectoRepo, ['nombre']);
    for (const t of rowsTar) {
      salida.push({
        tipo: 'tarea', id: t.id,
        titulo: t.titulo || 'Tarea',
        subtitulo: [pryPorId.get(Number(t.proyecto_id))?.nombre, t.estado].filter(Boolean).join(' · '),
        ruta_ui: '/tareas', badge: 'Tarea',
      });
    }
  }

  if (puede('casos.ver')) {
    const rowsCaso = this.casoRepo.query()
      .where('numero', 'like', patron).orWhere('titulo', 'like', patron)
      .orderBy('id', 'DESC').limit(lim).all();
    for (const c of rowsCaso) {
      salida.push({
        tipo: 'caso', id: c.id,
        titulo: `Caso ${c.numero || `#${c.id}`}: ${c.titulo || ''}`.trim(),
        subtitulo: [c.tipo, c.estado].filter(Boolean).join(' · '),
        ruta_ui: `/casos/${c.id}`, badge: 'Caso',
      });
    }
  }

  return { resultados: salida };
}

}

export const defaultBuscadorService = new BuscadorService();
export const buscarGlobal = (...args) => defaultBuscadorService.buscarGlobal(...args);
export const buscar = (...args) => defaultBuscadorService.buscarGlobal(...args);
