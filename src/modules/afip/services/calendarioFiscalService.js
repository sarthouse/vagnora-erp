import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

/**
 * Calendario fiscal (§32): vencimientos generales por impuesto y terminación
 * de CUIT, cargados por año (los vencimientos AFIP salen por RG anual: la
 * tabla es editable por empresa, nunca hardcodeada). El chequeo contra el
 * CUIT configurado alimenta el estado operativo; sin CUIT o sin tabla,
 * degrada en silencio (sin vencimientos, sin alertas).
 */

export function terminacionCuit(cuit) {
  const digitos = String(cuit || '').replace(/\D/g, '');
  if (digitos.length < 2) return null;
  return Number(digitos[digitos.length - 1]);
}

function isoDiaLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export class CalendarioFiscalService {
  constructor(deps = {}) {
    this.repo = deps.repo || new BaseRepository({ model: MODELS.vencimientos_fiscales });
    this.empresaConfigFn = deps.empresaConfigFn || getEmpresaConfig;
  }

  listarVencimientos({ anio = null } = {}) {
    const q = this.repo.query().where('activo', 1).orderBy('anio', 'ASC').orderBy('impuesto', 'ASC').orderBy('terminacion_cuit', 'ASC');
    if (anio) q.where('anio', Math.trunc(Number(anio) || 0));
    return q.all();
  }

  guardarVencimiento(body = {}, user = null) {
    const anio = Math.trunc(Number(body.anio) || 0);
    if (anio < 2000 || anio > 2100) throw new Error('Indicá el año del vencimiento (AAAA).');
    const impuesto = String(body.impuesto || '').trim();
    if (!impuesto) throw new Error('Indicá el impuesto (ej. IVA, Ganancias, Autónomos).');
    const terminacion = Math.trunc(Number(body.terminacion_cuit ?? -1));
    if (terminacion < 0 || terminacion > 9) throw new Error('La terminación de CUIT debe ser un dígito del 0 al 9.');
    const dia = Math.trunc(Number(body.dia_vencimiento) || 0);
    if (dia < 1 || dia > 31) throw new Error('El día de vencimiento debe estar entre 1 y 31.');
    const payload = {
      anio,
      impuesto,
      terminacion_cuit: terminacion,
      dia_vencimiento: dia,
      descripcion: String(body.descripcion || '').trim(),
      activo: 1,
    };
    const existente = this.repo.query()
      .where('anio', anio).where('impuesto', impuesto).where('terminacion_cuit', terminacion).get();
    if (existente) {
      this.repo.update(existente.id, payload, user);
      return this.repo.findById(existente.id);
    }
    const id = this.repo.create(payload, user);
    return this.repo.findById(id);
  }

  eliminarVencimiento(id, user = null) {
    const fila = this.repo.findById(Number(id));
    if (!fila) return false;
    if (Number(fila.activo) !== 0) this.repo.update(fila.id, { activo: 0 }, user);
    return true;
  }

  /** Próxima fecha >= hoy para una fila del calendario (mismo mes o siguientes). */
  _proximaFecha(fila, hoy) {
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    for (let i = 0; i < 14; i += 1) {
      const base = new Date(inicio.getFullYear(), inicio.getMonth() + i, 1);
      if (base.getFullYear() !== Number(fila.anio)) continue;
      const ultimoDia = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
      const fecha = new Date(base.getFullYear(), base.getMonth(), Math.min(Number(fila.dia_vencimiento) || 1, ultimoDia));
      const diaHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
      if (fecha >= diaHoy) return fecha;
    }
    return null;
  }

  proximosVencimientos({ cuit = null, hoy = new Date(), dias = 7 } = {}) {
    const cuitFinal = cuit || (() => { try { return this.empresaConfigFn()?.cuit || ''; } catch { return ''; } })();
    const terminacion = terminacionCuit(cuitFinal);
    if (terminacion === null) return [];
    const limiteDias = Math.min(366, Math.max(0, Math.trunc(Number(dias) || 0)));
    const desde = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    const hasta = new Date(desde.getTime() + limiteDias * 86400000);
    const filas = this.repo.query().where('activo', 1).where('terminacion_cuit', terminacion).limit(10000).all()
      .filter((f) => Number(f.anio) === hoy.getFullYear() || Number(f.anio) === hoy.getFullYear() + 1);
    const salida = [];
    for (const fila of filas) {
      const fecha = this._proximaFecha(fila, hoy);
      if (!fecha || fecha > hasta) continue;
      salida.push({
        impuesto: fila.impuesto,
        descripcion: fila.descripcion || '',
        terminacion_cuit: terminacion,
        fecha: isoDiaLocal(fecha),
        dias: Math.round((fecha.getTime() - desde.getTime()) / 86400000),
      });
    }
    return salida.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.impuesto.localeCompare(b.impuesto));
  }

  /** Alertas para el estado operativo (mismo formato que el resto de las alertas). */
  detectarVencimientosProximos({ hoy = new Date(), dias = 7 } = {}) {
    return this.proximosVencimientos({ hoy, dias }).map((v) => ({
      ...v,
      codigo: 'vencimiento_fiscal',
      mensaje: `${v.impuesto} vence el ${v.fecha} (en ${v.dias} día(s))${v.descripcion ? ` — ${v.descripcion}` : ''}.`,
    }));
  }
}

export const defaultCalendarioFiscalService = new CalendarioFiscalService();

export const listarVencimientosFiscales = (...args) => defaultCalendarioFiscalService.listarVencimientos(...args);
export const guardarVencimientoFiscal = (...args) => defaultCalendarioFiscalService.guardarVencimiento(...args);
export const eliminarVencimientoFiscal = (...args) => defaultCalendarioFiscalService.eliminarVencimiento(...args);
export const proximosVencimientosFiscales = (...args) => defaultCalendarioFiscalService.proximosVencimientos(...args);
export const detectarVencimientosProximos = (...args) => defaultCalendarioFiscalService.detectarVencimientosProximos(...args);
