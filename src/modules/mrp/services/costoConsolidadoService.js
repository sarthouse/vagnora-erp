import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { PARAMETROS_COSTO_CANAL } from '../../../../public/lib/ssotConstants.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

export const CANALES_COSTO = ['web', 'mercadolibre', 'afiliados'];

const CANAL_COSTOS_NOMBRES = {
  web: 'Web / Mercado Pago',
  mercadolibre: 'Mercado Libre',
  afiliados: 'Afiliados',
};

/**
 * Parámetros por defecto de cada canal, derivados de la lista única de
 * definiciones en la SSOT compartida. Los % son sobre el precio final con
 * IVA; las deducciones con IVA propio (comisión, financiación, envío) se
 * “gross-up” con IVA.
 */
export const UMBRALES_MARGEN_DEFAULT = Object.freeze({ margen_verde_min_pct: 20, margen_amarillo_min_pct: 10 });

export const CANAL_COSTOS_DEFAULTS = Object.fromEntries(
  CANALES_COSTO.map(canal => [canal, {
    nombre: CANAL_COSTOS_NOMBRES[canal],
    ...UMBRALES_MARGEN_DEFAULT,
    ...Object.fromEntries(PARAMETROS_COSTO_CANAL.map(def => [
      def.key,
      def.mapaCuotas ? JSON.stringify(def.porDefecto[canal] || {}) : (def.porDefecto[canal] ?? 0),
    ])),
  }]),
);

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const pctNum = (v) => Math.max(0, Number(v || 0));

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const CAMPOS_AJUSTE_PRODUCTO = PARAMETROS_COSTO_CANAL.map(def => def.key);

function limpiarFinanciacionJson(valor) {
  const parsed = typeof valor === 'string' ? JSON.parse(valor || '{}') : (valor || {});
  const limpio = {};
  for (const [k, v] of Object.entries(parsed || {})) {
    const n = Number(k);
    if (Number.isFinite(n) && n > 0) limpio[String(n)] = pctNum(v);
  }
  return JSON.stringify(limpio);
}

export class CostoConsolidadoService {
  constructor(deps = {}) {
    this.overrideRepo = deps.overrideRepo || new BaseRepository({ model: MODELS.canal_costos_producto_config });
    this.configRepo = deps.configRepo || new BaseRepository({ model: MODELS.canal_costos_config });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.listaItemRepo = deps.listaItemRepo || new BaseRepository({ model: MODELS.lista_precio_items });
  }

  _resolverConfig(canal) {
    const key = String(canal || 'web').trim().toLowerCase();
    const row = this.configRepo.query().where('canal', key).get();
    return { canal: key, ...(CANAL_COSTOS_DEFAULTS[key] || {}), ...(row || {}), _persistida: Boolean(row?.id) };
  }

  listConfig() {
    return CANALES_COSTO.map(canal => this._resolverConfig(canal));
  }

  saveConfig(canal, b = {}, user = null) {
    const key = String(canal || '').trim().toLowerCase();
    if (!CANALES_COSTO.includes(key)) throw badRequest(`Canal inválido: ${canal}`);
    const actual = this._resolverConfig(key);
    const payload = {
      canal: key,
      nombre: String(b.nombre !== undefined ? b.nombre : actual.nombre || '').trim() || actual.nombre || key,
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(actual.activo ?? 1),
    };
    for (const def of PARAMETROS_COSTO_CANAL) {
      if (def.mapaCuotas) {
        payload[def.key] = b[def.key] !== undefined
          ? limpiarFinanciacionJson(b[def.key])
          : (actual[def.key] || '{}');
      } else {
        payload[def.key] = pctNum(b[def.key] !== undefined ? b[def.key] : actual[def.key]);
      }
    }
    payload.margen_verde_min_pct = pctNum(b.margen_verde_min_pct !== undefined ? b.margen_verde_min_pct : (actual.margen_verde_min_pct ?? UMBRALES_MARGEN_DEFAULT.margen_verde_min_pct));
    payload.margen_amarillo_min_pct = pctNum(b.margen_amarillo_min_pct !== undefined ? b.margen_amarillo_min_pct : (actual.margen_amarillo_min_pct ?? UMBRALES_MARGEN_DEFAULT.margen_amarillo_min_pct));
    if (payload.margen_verde_min_pct < payload.margen_amarillo_min_pct) {
      throw badRequest('El margen verde debe ser mayor o igual que el margen amarillo.');
    }
    this.configRepo.validate(payload);
    if (actual._persistida) {
      this.configRepo.update(Number(actual.id), payload, user);
      return this.configRepo.findById(Number(actual.id));
    }
    const id = this.configRepo.create(payload, user);
    return this.configRepo.findById(id);
  }

  _mergeConfigProducto(base, ajuste) {
    if (!ajuste) return base;
    const efectiva = { ...base };
    for (const campo of CAMPOS_AJUSTE_PRODUCTO) {
      if (ajuste[campo] !== null && ajuste[campo] !== undefined) efectiva[campo] = ajuste[campo];
    }
    return efectiva;
  }

  ajusteDeProducto(productoId, canal) {
    return this.overrideRepo.query()
      .where('producto_id', Number(productoId))
      .where('canal', String(canal || 'web').trim().toLowerCase())
      .get() || null;
  }

  getConfigProducto(productoId, canal = 'web', user = null) {
    const key = String(canal || 'web').trim().toLowerCase();
    if (!CANALES_COSTO.includes(key)) throw badRequest(`Canal inválido: ${canal}`);
    const producto = this.productoRepo.findById(Number(productoId));
    if (!producto) throw badRequest('Producto no encontrado.', 404);
    const defecto = this._resolverConfig(key);
    const ajuste = this.ajusteDeProducto(producto.id, key);
    return {
      canal: key,
      producto_id: Number(producto.id),
      defecto,
      ajuste,
      efectiva: this._mergeConfigProducto(defecto, ajuste),
    };
  }

  saveConfigProducto(productoId, b = {}, user = null) {
    const key = String(b.canal || 'web').trim().toLowerCase();
    if (!CANALES_COSTO.includes(key)) throw badRequest(`Canal inválido: ${b.canal || 'web'}`);
    const producto = this.productoRepo.findById(Number(productoId));
    if (!producto) throw badRequest('Producto no encontrado.', 404);
    const actual = this.ajusteDeProducto(producto.id, key);
    const payload = { producto_id: Number(producto.id), canal: key };
    for (const campo of CAMPOS_AJUSTE_PRODUCTO) {
      if (b[campo] === undefined) {
        payload[campo] = actual?.[campo] ?? null;
      } else if (b[campo] === null || b[campo] === '') {
        payload[campo] = null;
      } else if (campo === 'financiacion_json') {
        payload[campo] = limpiarFinanciacionJson(b[campo]);
      } else {
        payload[campo] = pctNum(b[campo]);
      }
    }
    payload.activo = b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(actual?.activo ?? 1);
    this.overrideRepo.upsert({ producto_id: Number(producto.id), canal: key }, payload, user);
    return this.getConfigProducto(producto.id, key, user);
  }

  /**
   * Costo consolidado por producto para un canal.
   * Fórmula (misma que la planilla de costos): del precio final con IVA se
   * restan IIBB (% s/precio), comisión y financiación (gross-up con IVA),
   * adquisición (% + fijo), envío (fijo gross-up) y gestión (%); a eso se le
   * resta el costo productivo con IVA (costo neto ERP × (1 + alícuota)).
   * El costo productivo sale de `productos.costo` (receta aplicada o última compra).
   * Los parámetros salen de la configuración por defecto del canal, salvo los
   * campos con ajuste propio cargado para ese producto en
   * `canal_costos_producto_config`, que pisan al default solo en ese producto.
   */
  calcularConsolidado({ canal = 'web', cuotas = 6, lista_precio_id = null, plantilla_id = null, descuento_pct = 0 } = {}) {
    const descuentoPct = Math.max(0, Math.min(99, Number(descuento_pct) || 0));
    const empresaCfg = getEmpresaConfig() || {};
    const condicionIva = String(empresaCfg.condicion_iva || '').toLowerCase();
    const esMonotributo = condicionIva.includes('monotributo');
    const cfg = this._resolverConfig(canal);
    const cuotasNum = Math.max(1, Number(cuotas) || 6);
    const finPctDe = (config) => {
      let finMap = {};
      try { finMap = JSON.parse(config.financiacion_json || '{}'); } catch { finMap = {}; }
      return finMap[String(cuotasNum)] !== undefined ? pctNum(finMap[String(cuotasNum)]) : pctNum(config.financiacion_pct);
    };
    const finPctBase = finPctDe(cfg);
    const ajustesPorProducto = new Map(
      this.overrideRepo.query().where('canal', cfg.canal).where('activo', 1).all()
        .map(fila => [Number(fila.producto_id), fila]),
    );

    let precioPorProducto = new Map();
    let precioPorPlantilla = new Map();
    if (lista_precio_id) {
      for (const it of this.listaItemRepo.query().where('lista_precio_id', Number(lista_precio_id)).all()) {
        if (it.producto_id && it.precio_fijo !== null && it.precio_fijo !== undefined) precioPorProducto.set(Number(it.producto_id), Number(it.precio_fijo));
        if (it.plantilla_id && it.precio_fijo !== null && it.precio_fijo !== undefined) precioPorPlantilla.set(Number(it.plantilla_id), Number(it.precio_fijo));
      }
    }

    // Combinación por variante (para la matriz por talle): fuente indexable
    // producto_variantes, con el JSON del producto como respaldo.
    const comboPorProducto = new Map();
    try {
      for (const r of new BaseRepository({ table: 'producto_variantes' }).query('pv')
        .select('pv.producto_id, v.atributo, v.valor')
        .innerJoin('variantes', 'v', 'v.id', 'pv.variante_id')
        .all()) {
        const pid = Number(r.producto_id);
        if (!comboPorProducto.has(pid)) comboPorProducto.set(pid, {});
        comboPorProducto.get(pid)[String(r.atributo)] = String(r.valor);
      }
    } catch { /* sin join de variantes: se usa el JSON de cada producto */ }

    const qProductos = this.productoRepo.query('p')
      .select('p.id', 'p.nombre', 'p.sku', 'p.costo', 'p.costo_promedio', 'p.precio', 'p.plantilla_id', 'p.combinacion_json', 'pt.nombre as plantilla_nombre', 'pt.alicuota_iva')
      .innerJoin('producto_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .where('pt.se_vende', 1)
      .where('p.activo', 1);
    if (plantilla_id) qProductos.where('p.plantilla_id', Number(plantilla_id));
    const productos = qProductos.all();

    const filas = [];
    for (const p of productos) {
      const precioLista = precioPorProducto.get(Number(p.id)) ?? precioPorPlantilla.get(Number(p.plantilla_id)) ?? Number(p.precio || 0);
      if (!(precioLista > 0)) continue;
      const precio = round2(precioLista * (1 - descuentoPct / 100));
      const cfgProducto = this._mergeConfigProducto(cfg, ajustesPorProducto.get(Number(p.id)) || null);
      const finPct = finPctDe(cfgProducto);
      const grossUp = esMonotributo ? 1 : 1 + pctNum(cfgProducto.iva_deducciones_pct) / 100;
      const costoNeto = getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio'
        ? (Number(p.costo_promedio || 0) > 0 ? Number(p.costo_promedio) : Number(p.costo || 0))
        : Number(p.costo || 0);
      const alicuota = Number(p.alicuota_iva ?? 21);
      const iibb = round2(precio * pctNum(cfgProducto.iibb_pct) / 100);
      const comision = round2(precio * pctNum(cfgProducto.comision_pct) / 100 * grossUp);
      const financiacion = round2(precio * finPct / 100 * grossUp);
      const adquisicion = round2(precio * pctNum(cfgProducto.adquisicion_pct) / 100 + pctNum(cfgProducto.adquisicion_fijo));
      const envio = round2(pctNum(cfgProducto.envio_fijo) * grossUp);
      const gestion = round2(precio * pctNum(cfgProducto.gestion_pct) / 100);
      const costoProdCiva = esMonotributo ? round2(costoNeto) : round2(costoNeto * (1 + alicuota / 100));
      const deducciones = round2(iibb + comision + financiacion + adquisicion + envio + gestion);
      const margen = round2(precio - deducciones - costoProdCiva);
      filas.push({
        producto_id: Number(p.id),
        nombre: p.nombre || '',
        sku: p.sku || '',
        plantilla_id: Number(p.plantilla_id),
        plantilla_nombre: p.plantilla_nombre || '',
        combinacion: (() => {
          const desdeTabla = comboPorProducto.get(Number(p.id));
          if (desdeTabla && Object.keys(desdeTabla).length) return desdeTabla;
          try { return typeof p.combinacion_json === 'string' ? JSON.parse(p.combinacion_json || '{}') : (p.combinacion_json || {}); } catch { return {}; }
        })(),
        descuento_pct: descuentoPct,
        precio_lista: round2(precioLista),
        costo_neto: round2(costoNeto),
        alicuota_iva: alicuota,
        costo_civa: costoProdCiva,
        precio,
        precio_sin_iva: round2(precio / (1 + alicuota / 100)),
        iibb,
        comision,
        financiacion,
        adquisicion,
        envio,
        gestion,
        deducciones,
        margen,
        margen_pct: precio > 0 ? round2(margen / precio * 100) : 0,
      });
    }
    filas.sort((a, b) => a.margen_pct - b.margen_pct);
    const resumen = {
      cantidad: filas.length,
      negativos: filas.filter(f => f.margen < 0).length,
      margen_promedio_pct: filas.length ? round2(filas.reduce((s, f) => s + f.margen_pct, 0) / filas.length) : 0,
      financiacion_pct_aplicada: finPctBase,
    };
    return { canal: cfg.canal, cuotas: cuotasNum, descuento_pct: descuentoPct, monotributo: esMonotributo, config: cfg, resumen, filas };
  }
}

export const defaultCostoConsolidadoService = new CostoConsolidadoService();
export const calcularConsolidado = (...args) => defaultCostoConsolidadoService.calcularConsolidado(...args);
export const listCanalCostosConfig = (...args) => defaultCostoConsolidadoService.listConfig(...args);
export const getCanalCostosProducto = (productoId, canal, user) => defaultCostoConsolidadoService.getConfigProducto(productoId, canal, user);
export const saveCanalCostosProducto = (productoId, body, user) => defaultCostoConsolidadoService.saveConfigProducto(productoId, body, user);
