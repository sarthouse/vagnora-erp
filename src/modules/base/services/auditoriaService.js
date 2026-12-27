import { BaseRepository, hashFilaAuditoria } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

/**
 * Auditoría por entidad tamper-evident (§27): verifica la hash-chain de
 * `entidad_cambios` (cada fila guarda el hash de la anterior, calculado en
 * `BaseRepository._registrarCambioEntidad`) y exporta el historial con su
 * estado de verificación. Las filas previas a la cadena (hash vacío) se
 * tratan como génesis heredada: la verificación arranca en la primera
 * fila encadenada y cualquier alteración posterior rompe la cadena.
 */
export class AuditoriaService {
  constructor(deps = {}) {
    this.cambiosRepo = deps.cambiosRepo || new BaseRepository({ model: MODELS.entidad_cambios });
  }

  _filas() {
    return this.cambiosRepo.query().orderBy('id', 'ASC').limit(100000).all();
  }

  verificarCadena() {
    const filas = this._filas();
    let previo = null;
    let conCadena = 0;
    for (const fila of filas) {
      if (!String(fila.hash_fila || '').trim()) continue;
      conCadena += 1;
      if (previo !== null && String(fila.hash_anterior || '') !== previo) {
        return { ok: false, filas: filas.length, filas_con_cadena: conCadena, primera_rota_id: fila.id, motivo: 'El hash anterior no coincide con la fila previa.' };
      }
      const esperado = hashFilaAuditoria(fila.hash_anterior || '', fila);
      if (esperado !== fila.hash_fila) {
        return { ok: false, filas: filas.length, filas_con_cadena: conCadena, primera_rota_id: fila.id, motivo: 'El contenido de la fila no coincide con su hash.' };
      }
      previo = fila.hash_fila;
    }
    return { ok: true, filas: filas.length, filas_con_cadena: conCadena, primera_rota_id: null, motivo: '' };
  }

  exportarCadena({ limite = 1000 } = {}) {
    const verificacion = this.verificarCadena();
    const filas = this._filas().slice(-Math.min(10000, Math.max(1, Math.trunc(Number(limite) || 1000))));
    return { verificacion, filas };
  }
}

export const defaultAuditoriaService = new AuditoriaService();

export const verificarCadenaAuditoria = (...args) => defaultAuditoriaService.verificarCadena(...args);
export const exportarCadenaAuditoria = (...args) => defaultAuditoriaService.exportarCadena(...args);
