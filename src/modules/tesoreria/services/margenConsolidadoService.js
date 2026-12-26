import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_VENTA, CLASES_DOCUMENTO } from '../../../core/stateMachine.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

const r2 = (n) => Number(Number(n || 0).toFixed(2));

export function canalDeVenta(venta) {
  const src = String(venta?.external_source || '').trim().toLowerCase();
  if (src.includes('mercadolibre') || src.includes('meli')) return 'mercadolibre';
  if (src.includes('woocommerce') || src.includes('woo')) return 'web';
  if (src.includes('mercadopago') || src === 'mp') return 'mercadopago';
  return 'directo';
}

export function pctCanal(canal, configsPorCanal) {
  const cfg = configsPorCanal.get(canal);
  if (!cfg) return 0;
  return Math.max(0,
    Number(cfg.comision_pct || 0)
    + Number(cfg.financiacion_pct || 0)
    + Number(cfg.adquisicion_pct || 0)
    + Number(cfg.gestion_pct || 0));
}

/**
 * Núcleo puro del margen (§20): sin base de datos. Entran filas ya leídas
 * (ventas, líneas, productos, lotes y configs de canal) y sale el mismo
 * resultado que consume el servicio. Invariantes: por fila
 * margen_neto = ingresos − cmv − cargos_canal; las NC restan (signo −1);
 * el costo unitario es el del lote si existe, si no el del producto
 * (promedio o costo según método de valuación).
 */
export function calcularMargenConsolidado({
  ventas = [],
  lineas = [],
  productos = [],
  lotes = [],
  configsCanal = [],
  metodoPromedio = false,
  agrupar = 'producto',
  usuarioPorId = new Map(),
  contactoPorId = new Map(),
} = {}) {
  const modo = String(agrupar || 'producto');
  const porProducto = modo === 'producto';
  const porVendedor = modo === 'vendedor';
  const ventaPorId = new Map(ventas.map((v) => [Number(v.id), v]));
  const prodPorId = new Map(productos.map((p) => [Number(p.id), p]));
  const lotePorId = new Map(lotes.map((l) => [Number(l.id), l]));
  const configsPorCanal = configsCanal instanceof Map
    ? configsCanal
    : new Map(configsCanal.map((c) => [String(c.canal), c]));

  const grupos = new Map();
  const filaDe = (clave, base) => {
    if (!grupos.has(clave)) grupos.set(clave, { ...base, ingresos: 0, cmv: 0, cargos_canal: 0 });
    return grupos.get(clave);
  };

  for (const linea of lineas) {
    const venta = ventaPorId.get(Number(linea.venta_id));
    if (!venta) continue;
    const signo = venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -1 : 1;
    const prod = linea.producto_id ? prodPorId.get(Number(linea.producto_id)) : null;
    const lote = linea.lote_id ? lotePorId.get(Number(linea.lote_id)) : null;
    const costoUnit = lote?.costo_unitario !== undefined && Number(lote.costo_unitario) > 0
      ? Number(lote.costo_unitario)
      : (metodoPromedio
          ? (Number(prod?.costo_promedio) > 0 ? Number(prod.costo_promedio) : Number(prod?.costo || 0))
          : Number(prod?.costo || 0));

    const canal = canalDeVenta(venta);
    const fila = porVendedor
      ? filaDe(venta.vendedor_usuario_id ? `u:${venta.vendedor_usuario_id}` : (venta.comisionista_contacto_id ? `c:${venta.comisionista_contacto_id}` : 'sin-vendedor'), {
          clave: venta.vendedor_usuario_id ? `u:${venta.vendedor_usuario_id}` : (venta.comisionista_contacto_id ? `c:${venta.comisionista_contacto_id}` : 'sin-vendedor'),
          vendedor_usuario_id: venta.vendedor_usuario_id || null,
          comisionista_contacto_id: venta.comisionista_contacto_id || null,
          vendedor_nombre: venta.vendedor_usuario_id
            ? (usuarioPorId.get(Number(venta.vendedor_usuario_id)) || `Usuario #${venta.vendedor_usuario_id}`)
            : (venta.comisionista_contacto_id
              ? (contactoPorId.get(Number(venta.comisionista_contacto_id)) || `Contacto #${venta.comisionista_contacto_id}`)
              : 'Sin vendedor'),
          canal,
        })
      : porProducto
      ? filaDe(`p:${linea.producto_id || 's'}`, {
          clave: `p:${linea.producto_id || 's'}`,
          producto_id: linea.producto_id || null,
          producto_nombre: prod?.nombre || 'Sin producto',
          canal,
        })
      : filaDe(`c:${canal}`, { clave: `c:${canal}`, canal });

    const ingreso = signo * Number(linea.subtotal || 0);
    fila.ingresos += ingreso;
    fila.cmv += signo * Number(linea.cantidad || 0) * costoUnit;
    fila.cargos_canal += ingreso * (pctCanal(canal, configsPorCanal) / 100);
  }

  const filas = [...grupos.values()].map((f) => {
    const margenNeto = r2(f.ingresos - f.cmv - f.cargos_canal);
    return {
      ...f,
      ingresos: r2(f.ingresos),
      cmv: r2(f.cmv),
      cargos_canal: r2(f.cargos_canal),
      margen_neto: margenNeto,
      margen_pct: f.ingresos !== 0 ? r2((margenNeto / f.ingresos) * 100) : 0,
    };
  }).sort((a, b) => b.margen_neto - a.margen_neto);

  const totales = filas.reduce((acc, f) => ({
    ingresos: acc.ingresos + f.ingresos,
    cmv: acc.cmv + f.cmv,
    cargos_canal: acc.cargos_canal + f.cargos_canal,
    margen_neto: acc.margen_neto + f.margen_neto,
  }), { ingresos: 0, cmv: 0, cargos_canal: 0, margen_neto: 0 });
  return {
    filas,
    totales: {
      ingresos: r2(totales.ingresos),
      cmv: r2(totales.cmv),
      cargos_canal: r2(totales.cargos_canal),
      margen_neto: r2(totales.margen_neto),
      margen_pct: totales.ingresos !== 0 ? r2((totales.margen_neto / totales.ingresos) * 100) : 0,
    },
  };
}

export class MargenConsolidadoService {
  constructor(deps = {}) {
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.ventaLineaRepo = deps.ventaLineaRepo || new BaseRepository({ model: MODELS.venta_lineas });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.loteRepo = deps.loteRepo || new BaseRepository({ model: MODELS.lotes });
    this.canalConfigRepo = deps.canalConfigRepo || new BaseRepository({ model: MODELS.canal_costos_config });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ model: MODELS.usuarios });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.getEmpresaConfigFn = deps.getEmpresaConfigFn || getEmpresaConfig;
  }


/**
 * Margen consolidado (MVP): ingresos netos de ventas confirmadas menos CMV
 * (costo del lote consumido, o costo/promedio del producto según método de
 * valuación de la empresa) menos cargos de canal estimados desde la
 * configuración de costos por canal (`canal_costos_config`). Las NC
 * restan (signo -1). Sin prorrateo de indirectos todavía.
 * La matemática vive en `calcularMargenConsolidado` (pura, §20); este método
 * solo lee las filas y delega.
 */
  getMargenConsolidado({ desde = null, hasta = null, agrupar = 'producto' } = {}) {
  const modo = String(agrupar || 'producto');
  const porVendedor = modo === 'vendedor';
  const qb = this.ventaRepo.query('v')
    .select('v.id', 'v.fecha', 'v.estado', 'v.clase_documento', 'v.external_source', 'v.total', 'v.neto', 'v.vendedor_usuario_id', 'v.comisionista_contacto_id', 'v.contacto_id')
    .whereIn('v.estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA]);
  if (desde) qb.where('v.fecha', '>=', String(desde).slice(0, 10));
  if (hasta) qb.where('v.fecha', '<=', String(hasta).slice(0, 10));
  const ventas = qb.all();
  if (!ventas.length) return { agrupar: modo, filas: [], totales: { ingresos: 0, cmv: 0, cargos_canal: 0, margen_neto: 0, margen_pct: 0 } };

  const ventaIds = ventas.map((v) => v.id);
  const lineas = this.ventaLineaRepo.query('vl')
    .select('vl.venta_id', 'vl.producto_id', 'vl.cantidad', 'vl.subtotal', 'vl.lote_id')
    .whereIn('vl.venta_id', ventaIds)
    .all();

  const usuarioPorId = new Map();
  const contactoPorIdMargen = new Map();
  if (porVendedor) {
    for (const u of this.usuarioRepo.query().all()) usuarioPorId.set(Number(u.id), u.nombre || u.username || '');
    for (const c of this.contactoRepo.query().all()) contactoPorIdMargen.set(Number(c.id), c.nombre || '');
  }
  const prodIds = [...new Set(lineas.map((l) => Number(l.producto_id)).filter(Boolean))];
  const productos = prodIds.length ? this.productoRepo.query().whereIn('id', prodIds).all() : [];
  const loteIds = [...new Set(lineas.map((l) => Number(l.lote_id)).filter(Boolean))];
  const lotes = loteIds.length ? this.loteRepo.query().whereIn('id', loteIds).all() : [];
  const configsCanal = this.canalConfigRepo.query().where('activo', 1).all();
  const metodoPromedio = this.getEmpresaConfigFn()?.metodo_valuacion_inventario === 'promedio';

  const { filas, totales } = calcularMargenConsolidado({
    ventas, lineas, productos, lotes, configsCanal, metodoPromedio,
    agrupar: modo, usuarioPorId, contactoPorId: contactoPorIdMargen,
  });
  return {
    agrupar: modo,
    desde: desde || null,
    hasta: hasta || null,
    filas,
    totales,
  };
}

}

export const defaultMargenConsolidadoService = new MargenConsolidadoService();
export const getMargenConsolidado = (...args) => defaultMargenConsolidadoService.getMargenConsolidado(...args);
