import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_INDICE_ECONOMIA } from '../../../core/stateMachine.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const cut10 = (v) => String(v || '').slice(0, 10);

const SERIES_VALIDAS = new Set(Object.values(TIPOS_INDICE_ECONOMIA));

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Series económicas oficiales (IPIM, IPC, UVA, BADLAR) cargadas por fecha.
 * Generaliza a `cotizaciones_moneda`: cualquier serie se consulta con la
 * última cotización publicada a una fecha (los índices se publican con
 * rezago). Sin cotización disponible no hay fallback silencioso: error.
 */
export class IndicesService {
  constructor(deps = {}) {
    this.indiceRepo = deps.indiceRepo || new BaseRepository({ model: MODELS.indices_economia });
  }

  _assertSerie(serie) {
    const s = String(serie || '').trim().toLowerCase();
    if (!SERIES_VALIDAS.has(s)) throw badRequest(`Serie de índice inválida: ${serie || '(vacía)'}.`);
    return s;
  }

  /** Alta o actualización de la cotización de una serie en una fecha. */
  cargarIndice({ serie, fecha, valor } = {}, user = null) {
    const s = this._assertSerie(serie);
    const f = cut10(fecha);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw badRequest('La fecha del índice debe ser YYYY-MM-DD.');
    const v = Number(valor);
    if (!(v > 0)) throw badRequest('El valor del índice debe ser mayor a cero.');
    const existente = this.indiceRepo.query().where('serie', s).where('fecha', f).get();
    if (existente) {
      this.indiceRepo.update(existente.id, { valor: round4(v) }, user);
      return this.indiceRepo.findById(existente.id);
    }
    const id = this.indiceRepo.create({ serie: s, fecha: f, valor: round4(v) }, user);
    return this.indiceRepo.findById(id);
  }

  listIndices({ serie, desde, hasta } = {}) {
    const qb = this.indiceRepo.query().orderBy('fecha', 'DESC').orderBy('id', 'DESC');
    if (serie) qb.where('serie', this._assertSerie(serie));
    let rows = qb.all();
    if (desde) rows = rows.filter((r) => cut10(r.fecha) >= cut10(desde));
    if (hasta) rows = rows.filter((r) => cut10(r.fecha) <= cut10(hasta));
    return rows;
  }

  /** Última cotización de la serie publicada en o antes de la fecha. */
  cotizacionA(serie, fecha) {
    const s = this._assertSerie(serie);
    const f = cut10(fecha) || new Date().toISOString().slice(0, 10);
    const fila = this.indiceRepo.query()
      .where('serie', s)
      .where('fecha', '<=', f)
      .orderBy('fecha', 'DESC')
      .get();
    if (!fila) throw badRequest(`No hay cotización de ${s} publicada hasta ${f}.`);
    return { serie: s, fecha: cut10(fila.fecha), valor: Number(fila.valor) };
  }

  /** Monto de `fechaDesde` llevado a pesos de `fechaHasta` según la serie. */
  convertir(monto, serie, fechaDesde, fechaHasta) {
    const desde = this.cotizacionA(serie, fechaDesde);
    const hasta = this.cotizacionA(serie, fechaHasta);
    if (!(desde.valor > 0)) throw badRequest('La cotización de origen del índice no es válida.');
    const unidades = round4(Number(monto || 0) / desde.valor);
    return {
      serie: desde.serie,
      unidades,
      valor_desde: desde.valor,
      fecha_desde: desde.fecha,
      valor_hasta: hasta.valor,
      fecha_hasta: hasta.fecha,
      monto_hasta: round2(unidades * hasta.valor),
    };
  }
}

export const defaultIndicesService = new IndicesService();
