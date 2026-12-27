import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_OPERACION_STOCK } from '../../../core/stateMachine.js';
import { defaultOperacionStockService } from './operacionStockService.js';

/**
 * Conteo cíclico guiado (§35): snapshot de quants por ubicación/lote →
 * carga de cantidades reales → diferencias contra la foto → ajuste recién
 * al aprobar (operación de stock `ajuste` existente). Operar durante el
 * conteo no corrompe el resultado: las diferencias se calculan contra el
 * snapshot y los movimientos posteriores quedan visibles en el kardex.
 */

const ESTADOS_CONTEO = Object.freeze({
  EN_CONTEO: 'En conteo',
  CONTADO: 'Contado',
  APROBADO: 'Aprobado',
  CANCELADO: 'Cancelado',
});

function r2(n) {
  return Number(Number(n || 0).toFixed(2));
}

export class ConteoCiclicoService {
  constructor(deps = {}) {
    this.conteoRepo = deps.conteoRepo || new BaseRepository({ model: MODELS.conteos_ciclicos });
    this.lineaRepo = deps.lineaRepo || new BaseRepository({ model: MODELS.conteo_ciclico_lineas });
    this.quantRepo = deps.quantRepo || new BaseRepository({ model: MODELS.stock_quants });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.ubicacionRepo = deps.ubicacionRepo || new BaseRepository({ model: MODELS.ubicaciones });
    this.operacionStockService = deps.operacionStockService || defaultOperacionStockService;
  }

  crearConteo({ nombre = '', ubicacion_id = null, descripcion = '' } = {}, user = null) {
    const ubicId = ubicacion_id ? Number(ubicacion_id) : null;
    const quants = this.quantRepo.query().limit(200000).all()
      .filter((q) => !ubicId || Number(q.ubicacion_id) === ubicId);
    const grupos = new Map();
    for (const q of quants) {
      const clave = [q.producto_id, q.ubicacion_id, q.lote_id || '', q.lote || ''].join('|');
      const previa = grupos.get(clave) || {
        producto_id: Number(q.producto_id),
        ubicacion_id: Number(q.ubicacion_id),
        lote_id: q.lote_id ? Number(q.lote_id) : null,
        lote: String(q.lote || ''),
        cantidad_teorica: 0,
      };
      previa.cantidad_teorica = r2(previa.cantidad_teorica + Number(q.cantidad || 0));
      grupos.set(clave, previa);
    }
    const lineasSnapshot = [...grupos.values()].filter((l) => l.cantidad_teorica !== 0);
    if (!lineasSnapshot.length) {
      throw new Error('No hay stock en quants para contar con ese alcance.');
    }
    return this.conteoRepo.transaction(() => {
      const conteoId = this.conteoRepo.create({
        nombre: String(nombre || '').trim() || `Conteo ${new Date().toISOString().slice(0, 10)}`,
        estado: ESTADOS_CONTEO.EN_CONTEO,
        ubicacion_id: ubicId,
        descripcion: String(descripcion || '').trim(),
      }, user);
      for (const l of lineasSnapshot) {
        this.lineaRepo.create({ conteo_id: conteoId, ...l, cantidad_contada: null }, user);
      }
      return this.getConteoById(conteoId);
    });
  }

  listarConteos() {
    const conteos = this.conteoRepo.query().orderBy('id', 'DESC').limit(200).all();
    return conteos.map((c) => this._resumir(c));
  }

  _resumir(conteo) {
    const lineas = this.lineaRepo.query().where('conteo_id', Number(conteo.id)).limit(100000).all();
    return {
      ...conteo,
      total_lineas: lineas.length,
      contadas: lineas.filter((l) => l.cantidad_contada !== null && l.cantidad_contada !== undefined).length,
      con_diferencia: lineas.filter((l) => l.cantidad_contada !== null && l.cantidad_contada !== undefined
        && r2(Number(l.cantidad_contada) - Number(l.cantidad_teorica || 0)) !== 0).length,
    };
  }

  getConteoById(id) {
    const conteo = this.conteoRepo.findById(Number(id));
    if (!conteo) return null;
    const lineasCrudas = this.lineaRepo.query().where('conteo_id', Number(conteo.id)).orderBy('id', 'ASC').limit(100000).all();
    const prodIds = [...new Set(lineasCrudas.map((l) => Number(l.producto_id)))];
    const ubiIds = [...new Set(lineasCrudas.map((l) => Number(l.ubicacion_id)))];
    const productos = new Map();
    const ubicaciones = new Map();
    if (prodIds.length) {
      for (const p of this.productoRepo.query().whereIn('id', prodIds).select('id', 'nombre', 'sku').limit(10000).all()) {
        productos.set(Number(p.id), p);
      }
    }
    if (ubiIds.length) {
      for (const u of this.ubicacionRepo.query().whereIn('id', ubiIds).select('id', 'nombre', 'codigo').limit(10000).all()) {
        ubicaciones.set(Number(u.id), u);
      }
    }
    const lineas = lineasCrudas.map((l) => ({
      ...l,
      producto_nombre: productos.get(Number(l.producto_id))?.nombre || '',
      sku: productos.get(Number(l.producto_id))?.sku || '',
      ubicacion_nombre: ubicaciones.get(Number(l.ubicacion_id))?.nombre || '',
      diferencia: l.cantidad_contada === null || l.cantidad_contada === undefined
        ? null
        : r2(Number(l.cantidad_contada) - Number(l.cantidad_teorica || 0)),
    }));
    return { conteo: this._resumir(conteo), lineas };
  }

  cargarConteo(id, lineasEntrada = [], user = null) {
    const conteo = this.conteoRepo.findById(Number(id));
    if (!conteo) return null;
    if (![ESTADOS_CONTEO.EN_CONTEO, ESTADOS_CONTEO.CONTADO].includes(conteo.estado)) {
      throw new Error(`No se puede cargar un conteo en estado ${conteo.estado}.`);
    }
    if (!Array.isArray(lineasEntrada) || !lineasEntrada.length) {
      throw new Error('Indicá al menos una línea contada.');
    }
    return this.conteoRepo.transaction(() => {
      for (const entrada of lineasEntrada) {
        const lineaId = Number(entrada.id || entrada.linea_id || 0);
        const linea = lineaId ? this.lineaRepo.findById(lineaId) : null;
        if (!linea || Number(linea.conteo_id) !== Number(conteo.id)) {
          throw new Error(`La línea ${entrada.id || '(sin id)'} no pertenece a este conteo.`);
        }
        const contada = Number(entrada.cantidad_contada);
        if (!Number.isFinite(contada) || contada < 0) {
          throw new Error('La cantidad contada debe ser un número mayor o igual a 0.');
        }
        this.lineaRepo.update(linea.id, { cantidad_contada: r2(contada) }, user);
      }
      const restantes = this.lineaRepo.query().where('conteo_id', Number(conteo.id)).all()
        .filter((l) => l.cantidad_contada === null || l.cantidad_contada === undefined).length;
      const nuevoEstado = restantes === 0 ? ESTADOS_CONTEO.CONTADO : ESTADOS_CONTEO.EN_CONTEO;
      if (nuevoEstado !== conteo.estado) this.conteoRepo.update(conteo.id, { estado: nuevoEstado }, user);
      return this.getConteoById(conteo.id);
    });
  }

  aprobarConteo(id, user = null) {
    const det = this.getConteoById(Number(id));
    if (!det?.conteo) return null;
    const conteo = det.conteo;
    if (conteo.estado !== ESTADOS_CONTEO.CONTADO) {
      throw new Error(`Solo se puede aprobar un conteo completo en estado Contado (todas las líneas contadas); el actual está ${conteo.estado}.`);
    }
    const conDiferencia = (det.lineas || []).filter((l) => l.diferencia !== null && l.diferencia !== 0);
    const operacionIds = [];
    if (conDiferencia.length) {
      const porUbicacion = new Map();
      for (const l of conDiferencia) {
        const clave = Number(l.ubicacion_id);
        if (!porUbicacion.has(clave)) porUbicacion.set(clave, []);
        porUbicacion.get(clave).push(l);
      }
      for (const [ubicId, ls] of porUbicacion) {
        const opId = this.operacionStockService.createOperacionStock({
          tipo: TIPOS_OPERACION_STOCK.AJUSTE,
          ubicacion_id: ubicId,
          ubicacion_origen_id: ubicId,
          ubicacion_destino_id: ubicId,
          motivo: `Conteo cíclico #${conteo.id} — ${conteo.nombre}`,
          referencia_tipo: 'conteo_ciclico',
          referencia_id: Number(conteo.id),
          lineas: ls.map((l) => ({
            producto_id: Number(l.producto_id),
            lote_id: l.lote_id ? Number(l.lote_id) : null,
            lote: String(l.lote || ''),
            cantidad: Math.abs(Number(l.diferencia)),
            direccion: Number(l.diferencia) > 0 ? 'ingreso' : 'egreso',
            descripcion: `Diferencia conteo #${conteo.id}: teórico ${l.cantidad_teorica} → contado ${l.cantidad_contada}`,
          })),
        }, user);
        operacionIds.push(opId);
      }
    }
    this.conteoRepo.update(conteo.id, {
      estado: ESTADOS_CONTEO.APROBADO,
      aprobado_usuario_id: user?.id || null,
      aprobado_en: new Date().toISOString(),
    }, user);
    return { conteo_id: conteo.id, estado: ESTADOS_CONTEO.APROBADO, operacion_ids: operacionIds, lineas_ajustadas: conDiferencia.length };
  }

  cancelarConteo(id, user = null) {
    const conteo = this.conteoRepo.findById(Number(id));
    if (!conteo) return false;
    if (![ESTADOS_CONTEO.EN_CONTEO, ESTADOS_CONTEO.CONTADO].includes(conteo.estado)) {
      throw new Error(`No se puede cancelar un conteo en estado ${conteo.estado}.`);
    }
    this.conteoRepo.update(conteo.id, { estado: ESTADOS_CONTEO.CANCELADO }, user);
    return true;
  }
}

export const defaultConteoCiclicoService = new ConteoCiclicoService();

export const crearConteoCiclico = (...args) => defaultConteoCiclicoService.crearConteo(...args);
export const listarConteosCiclicos = (...args) => defaultConteoCiclicoService.listarConteos(...args);
export const getConteoCiclicoById = (...args) => defaultConteoCiclicoService.getConteoById(...args);
export const cargarConteoCiclico = (...args) => defaultConteoCiclicoService.cargarConteo(...args);
export const aprobarConteoCiclico = (...args) => defaultConteoCiclicoService.aprobarConteo(...args);
export const cancelarConteoCiclico = (...args) => defaultConteoCiclicoService.cancelarConteo(...args);
