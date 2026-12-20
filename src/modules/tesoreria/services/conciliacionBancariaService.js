import { BaseRepository } from '../../../core/BaseRepository.js';
import { parseCsvExtracto } from '../../../core/csvParser.js';

export { parseCsvExtracto };
import { MODELS } from '../../../db/models.js';
import {
  importarExtractoMovimientos,
  sugerirConciliacionesExtracto,
  conciliarExtractoItem,
  ignorarExtractoItem,
  desconciliarExtractoItem,
} from '../../contabilidad/services/contabilidadAvanzadaService.js';

const extractoRepo = new BaseRepository({ model: MODELS.extracto_movimientos });

export class ConciliacionBancariaService {
  constructor(deps = {}) {
    this.extractoRepo = deps.extractoRepo || extractoRepo;
  }

  importarDesdeCsv(cuentaId, csvText, mapping = {}) {
    const movimientos = parseCsvExtracto(csvText, mapping);
    return importarExtractoMovimientos({ cuenta_id: cuentaId, movimientos });
  }

  listConciliacion(cuentaId) {
    const lineas = this.extractoRepo.query()
      .where('cuenta_id', Number(cuentaId))
      .orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .limit(500)
      .all();
    const resumen = {
      total: lineas.length,
      pendientes: lineas.filter((l) => l.estado === 'pendiente').length,
      conciliados: lineas.filter((l) => ['conciliado', 'conciliado_parcial'].includes(l.estado)).length,
      ignorados: lineas.filter((l) => l.estado === 'ignorado').length,
      monto_pendiente: Number(lineas.filter((l) => l.estado === 'pendiente').reduce((s, l) => s + Number(l.monto || 0), 0).toFixed(2)),
    };
    return { cuenta_id: Number(cuentaId), resumen, lineas };
  }

  /**
   * Sugerencias por línea pendiente: monto exacto (dif ≤ 0,01) y fecha
   * dentro de ±5 días, priorizando coincidencia de referencia.
   */
  sugerirMatches(cuentaId) {
    const pendientes = this.extractoRepo.query()
      .where('cuenta_id', Number(cuentaId))
      .where('estado', 'pendiente')
      .orderBy('fecha', 'ASC').orderBy('id', 'ASC')
      .all();
    return pendientes.map((linea) => {
      const todas = sugerirConciliacionesExtracto(linea.id) || [];
      const sugerencias = todas
        .filter((s) => s.diferencia_monto <= 0.01 && s.dias_diferencia <= 5)
        .sort((a, b) => {
          const refA = linea.referencia && String(a.movimiento?.numero || '') === String(linea.referencia) ? 0 : 1;
          const refB = linea.referencia && String(b.movimiento?.numero || '') === String(linea.referencia) ? 0 : 1;
          return (refA - refB) || (b.score - a.score);
        })
        .map((s) => ({
          entidad_tipo: s.movimiento.entidad_tipo,
          entidad_id: s.movimiento.entidad_id,
          fecha: s.movimiento.fecha,
          numero: s.movimiento.numero || '',
          concepto: s.movimiento.concepto || '',
          monto: s.movimiento.monto,
          score: s.score,
          dias_diferencia: s.dias_diferencia,
          referencia_coincide: Boolean(linea.referencia && String(s.movimiento?.numero || '') === String(linea.referencia)),
        }));
      return { linea, sugerencias };
    });
  }

  conciliarLinea(lineaId, { movimiento_tipo = null, movimiento_id = null, entidad_tipo = null, entidad_id = null, monto_parcial = undefined } = {}) {
    let tipo = entidad_tipo || movimiento_tipo;
    if (tipo === 'movimiento') tipo = 'asiento_linea';
    const id = entidad_id ?? movimiento_id;
    return conciliarExtractoItem(Number(lineaId), { entidad_tipo: tipo || 'manual', entidad_id: id, monto_parcial });
  }

  ignorarLinea(lineaId) {
    return ignorarExtractoItem(Number(lineaId));
  }

  desconciliarLinea(lineaId) {
    return desconciliarExtractoItem(Number(lineaId));
  }
}

export const defaultConciliacionBancariaService = new ConciliacionBancariaService();
