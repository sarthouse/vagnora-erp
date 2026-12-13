import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

export const CANALES_COSTO = ['web', 'mercadolibre', 'afiliados'];

/**
 * Parámetros por defecto de cada canal (los configurables en pantalla pisan
 * estos valores). Los % son sobre el precio final con IVA; las deducciones
 * con IVA propio (comisión, financiación, envío) se “gross-up” con IVA.
 */
export const CANAL_COSTOS_DEFAULTS = {
  web: {
    nombre: 'Web / Mercado Pago',
    iibb_pct: 3,
    comision_pct: 5.79,
    financiacion_pct: 10.3,
    financiacion_json: JSON.stringify({ 6: 10.3, 12: 17.8 }),
    adquisicion_pct: 8,
    adquisicion_fijo: 0,
    envio_fijo: 0,
    gestion_pct: 0,
    iva_deducciones_pct: 21,
  },
  mercadolibre: {
    nombre: 'Mercado Libre',
    iibb_pct: 3,
    comision_pct: 14.49,
    financiacion_pct: 5,
    financiacion_json: JSON.stringify({ 1: 0, 6: 5 }),
    adquisicion_pct: 0,
    adquisicion_fijo: 0,
    envio_fijo: 10890,
    gestion_pct: 6,
    iva_deducciones_pct: 21,
  },
  afiliados: {
    nombre: 'Afiliados',
    iibb_pct: 3,
    comision_pct: 0,
    financiacion_pct: 17.8,
    financiacion_json: JSON.stringify({ 12: 17.8 }),
    adquisicion_pct: 0,
    adquisicion_fijo: 10000,
    envio_fijo: 0,
    gestion_pct: 0,
    iva_deducciones_pct: 21,
  },
};

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const pctNum = (v) => Math.max(0, Number(v || 0));

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export class CostoConsolidadoService {
  constructor(deps = {}) {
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
    let financiacionJson = actual.financiacion_json || '{}';
    if (b.financiacion_json !== undefined) {
      const parsed = typeof b.financiacion_json === 'string' ? JSON.parse(b.financiacion_json || '{}') : b.financiacion_json;
      const limpio = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        const n = Number(k);
        if (Number.isFinite(n) && n > 0) limpio[String(n)] = pctNum(v);
      }
      financiacionJson = JSON.stringify(limpio);
    }
    const payload = {
      canal: key,
      nombre: String(b.nombre !== undefined ? b.nombre : actual.nombre || '').trim() || actual.nombre || key,
      iibb_pct: pctNum(b.iibb_pct !== undefined ? b.iibb_pct : actual.iibb_pct),
      comision_pct: pctNum(b.comision_pct !== undefined ? b.comision_pct : actual.comision_pct),
      financiacion_pct: pctNum(b.financiacion_pct !== undefined ? b.financiacion_pct : actual.financiacion_pct),
      financiacion_json: financiacionJson,
      adquisicion_pct: pctNum(b.adquisicion_pct !== undefined ? b.adquisicion_pct : actual.adquisicion_pct),
      adquisicion_fijo: pctNum(b.adquisicion_fijo !== undefined ? b.adquisicion_fijo : actual.adquisicion_fijo),
      envio_fijo: pctNum(b.envio_fijo !== undefined ? b.envio_fijo : actual.envio_fijo),
      gestion_pct: pctNum(b.gestion_pct !== undefined ? b.gestion_pct : actual.gestion_pct),
      iva_deducciones_pct: pctNum(b.iva_deducciones_pct !== undefined ? b.iva_deducciones_pct : actual.iva_deducciones_pct ?? 21),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(actual.activo ?? 1),
    };
    this.configRepo.validate(payload);
    if (actual._persistida) {
      this.configRepo.update(Number(actual.id), payload, user);
      return this.configRepo.findById(Number(actual.id));
    }
    const id = this.configRepo.create(payload, user);
    return this.configRepo.findById(id);
  }

  /**
   * Costo consolidado por producto para un canal.
   * Fórmula (misma que la planilla de costos): del precio final con IVA se
   * restan IIBB (% s/precio), comisión y financiación (gross-up con IVA),
   * adquisición (% + fijo), envío (fijo gross-up) y gestión (%); a eso se le
   * resta el costo productivo con IVA (costo neto ERP × (1 + alícuota)).
   * El costo productivo sale de `productos.costo` (receta aplicada o última compra).
   */
  calcularConsolidado({ canal = 'web', cuotas = 6, lista_precio_id = null } = {}) {
    const cfg = this._resolverConfig(canal);
    const cuotasNum = Math.max(1, Number(cuotas) || 6);
    let finMap = {};
    try { finMap = JSON.parse(cfg.financiacion_json || '{}'); } catch { finMap = {}; }
    const finPct = finMap[String(cuotasNum)] !== undefined ? pctNum(finMap[String(cuotasNum)]) : pctNum(cfg.financiacion_pct);
    const grossUp = 1 + pctNum(cfg.iva_deducciones_pct) / 100;

    let precioPorProducto = new Map();
    let precioPorPlantilla = new Map();
    if (lista_precio_id) {
      for (const it of this.listaItemRepo.query().where('lista_precio_id', Number(lista_precio_id)).all()) {
        if (it.producto_id && it.precio_fijo !== null && it.precio_fijo !== undefined) precioPorProducto.set(Number(it.producto_id), Number(it.precio_fijo));
        if (it.plantilla_id && it.precio_fijo !== null && it.precio_fijo !== undefined) precioPorPlantilla.set(Number(it.plantilla_id), Number(it.precio_fijo));
      }
    }

    const productos = this.productoRepo.query('p')
      .select('p.id', 'p.nombre', 'p.sku', 'p.costo', 'p.precio', 'p.plantilla_id', 'pt.nombre as plantilla_nombre', 'pt.alicuota_iva')
      .innerJoin('producto_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .where('pt.se_vende', 1)
      .where('p.activo', 1)
      .all();

    const filas = [];
    for (const p of productos) {
      const precio = precioPorProducto.get(Number(p.id)) ?? precioPorPlantilla.get(Number(p.plantilla_id)) ?? Number(p.precio || 0);
      if (!(precio > 0)) continue;
      const costoNeto = Number(p.costo || 0);
      const alicuota = Number(p.alicuota_iva ?? 21);
      const iibb = round2(precio * pctNum(cfg.iibb_pct) / 100);
      const comision = round2(precio * pctNum(cfg.comision_pct) / 100 * grossUp);
      const financiacion = round2(precio * finPct / 100 * grossUp);
      const adquisicion = round2(precio * pctNum(cfg.adquisicion_pct) / 100 + pctNum(cfg.adquisicion_fijo));
      const envio = round2(pctNum(cfg.envio_fijo) * grossUp);
      const gestion = round2(precio * pctNum(cfg.gestion_pct) / 100);
      const costoProdCiva = round2(costoNeto * (1 + alicuota / 100));
      const deducciones = round2(iibb + comision + financiacion + adquisicion + envio + gestion);
      const margen = round2(precio - deducciones - costoProdCiva);
      filas.push({
        producto_id: Number(p.id),
        nombre: p.nombre || '',
        sku: p.sku || '',
        plantilla_id: Number(p.plantilla_id),
        plantilla_nombre: p.plantilla_nombre || '',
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
      financiacion_pct_aplicada: finPct,
    };
    return { canal: cfg.canal, cuotas: cuotasNum, config: cfg, resumen, filas };
  }
}

export const defaultCostoConsolidadoService = new CostoConsolidadoService();
export const calcularConsolidado = (...args) => defaultCostoConsolidadoService.calcularConsolidado(...args);
export const listCanalCostosConfig = (...args) => defaultCostoConsolidadoService.listConfig(...args);
