import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { DOMINIOS_COMERCIALES } from '../../../core/stateMachine.js';
import { defaultImputacionService } from './imputacionService.js';
import { defaultProveedoresTransaccionalesService } from '../../base/services/proveedoresTransaccionalesService.js';
import { defaultMailService } from '../../base/services/mailService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

/**
 * Cobranza sistemática (§34): recordatorios a clientes con deuda vencida
 * sobre la cartera ya calculada (`getCartera`), con escalamiento por días
 * de mora y registro de cada gestión. Canales opt-in por empresa: SMS por
 * el evento `cobranza` de Proveedores transaccionales y email con el
 * interruptor `cobranza_email_habilitado`. Sin canal habilitado o sin
 * contacto alcanzable, se omite sin romper el job. Una promesa de pago
 * vigente pausa los recordatorios hasta su fecha.
 */

export const ESCALONES_COBRANZA = Object.freeze([
  { escalon: 'primer_aviso', desde: 1, hasta: 6, rotulo: 'Primer aviso' },
  { escalon: 'segundo_aviso', desde: 7, hasta: 29, rotulo: 'Segundo aviso' },
  { escalon: 'aviso_final', desde: 30, hasta: Infinity, rotulo: 'Aviso final' },
]);

export function escalonParaDiasMora(dias) {
  const d = Math.trunc(Number(dias) || 0);
  if (d <= 0) return null;
  return ESCALONES_COBRANZA.find((e) => d >= e.desde && d <= e.hasta)?.escalon || null;
}

function isoDiaLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtM(n) {
  return `$ ${Number(n || 0).toLocaleString('es-AR')}`;
}

export class CobranzaService {
  constructor(deps = {}) {
    this.gestionRepo = deps.gestionRepo || new BaseRepository({ model: MODELS.cobranza_gestiones });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.imputacionService = deps.imputacionService || defaultImputacionService;
    this.proveedoresSvc = deps.proveedoresSvc || defaultProveedoresTransaccionalesService;
    this.mailService = deps.mailService || defaultMailService;
    this.configFn = deps.configFn || getEmpresaConfig;
  }

  detectarCarteraVencida({ hoy = new Date() } = {}) {
    const corte = isoDiaLocal(hoy);
    const filas = this.imputacionService.getCartera({ dominio: DOMINIOS_COMERCIALES.VENTAS, fecha_corte: corte })
      .filter((f) => Number(f.vencido || 0) > 0);
    return filas.map((f) => {
      const contacto = f.contacto_id ? this.contactoRepo.findById(Number(f.contacto_id)) : null;
      const promesaFecha = f.promesa?.fecha_promesa ? String(f.promesa.fecha_promesa).slice(0, 10) : '';
      return {
        ...f,
        email: String(contacto?.email || '').trim().toLowerCase(),
        telefono: String(contacto?.telefono || '').trim(),
        escalon: escalonParaDiasMora(f.dias_mora_max),
        promesa_vigente: Boolean(promesaFecha && promesaFecha >= corte),
      };
    });
  }

  _yaGestionado(contactoId, canal, escalon, desdeFecha) {
    return Boolean(this.gestionRepo.query()
      .where('contacto_id', Number(contactoId))
      .where('canal', canal)
      .where('escalon', escalon)
      .where('fecha', '>=', desdeFecha)
      .limit(1).get());
  }

  async procesarRecordatoriosCobranza({ hoy = new Date() } = {}) {
    const hoyStr = isoDiaLocal(hoy);
    const cartera = this.detectarCarteraVencida({ hoy });
    const cfg = (() => { try { return this.configFn() || {}; } catch { return {}; } })();
    const emailHabilitado = Number(cfg.cobranza_email_habilitado) === 1;
    const smsHabilitado = (() => { try { return this.proveedoresSvc.eventoSmsHabilitado('cobranza'); } catch { return false; } })();

    let enviados = 0;
    let omitidos = 0;
    let fallidos = 0;
    const detalle = [];

    for (const c of cartera) {
      if (!c.escalon) continue;
      if (c.promesa_vigente) {
        omitidos += 1;
        detalle.push({ contacto_id: c.contacto_id, omitido: 'promesa_vigente' });
        continue;
      }
      const desdeGestion = isoDiaLocal(new Date(hoy.getTime() - Number(c.dias_mora_max || 0) * 86400000));
      const rotulo = ESCALONES_COBRANZA.find((e) => e.escalon === c.escalon)?.rotulo || c.escalon;
      const cuerpoSms = `Vagnora: tenés una deuda vencida de ${fmtM(c.vencido)} (${c.cantidad_facturas} factura(s), mora máxima ${c.dias_mora_max} días). Escribinos para coordinar el pago.`;

      if (smsHabilitado && c.telefono) {
        try {
          const ref = `cobranza:${c.contacto_id}:${c.escalon}:${desdeGestion}`;
          const res = this.proveedoresSvc.encolarSms({
            telefono: c.telefono, cuerpo: cuerpoSms, evento: 'cobranza', referencia: ref,
          });
          if (res?.id && !res.existente && !res.omitido) {
            this.gestionRepo.create({
              contacto_id: c.contacto_id, canal: 'sms', escalon: c.escalon, fecha: hoyStr,
              total_vencido: Number(c.vencido || 0), resultado: 'enviado',
              detalle: `${rotulo} por SMS (${c.cantidad_facturas} factura(s) vencidas)`,
            });
            enviados += 1;
          } else {
            omitidos += 1;
          }
        } catch (err) {
          fallidos += 1;
          detalle.push({ contacto_id: c.contacto_id, canal: 'sms', error: String(err?.message || err) });
        }
      }

      if (emailHabilitado && c.email) {
        if (this._yaGestionado(c.contacto_id, 'email', c.escalon, desdeGestion)) {
          omitidos += 1;
        } else {
          const cuerpoHtml = `<p>Hola${c.contacto_nombre ? ` ${String(c.contacto_nombre).replace(/</g, '')}` : ''}:</p>`
            + `<p>Te recordamos que tenés una deuda vencida de <strong>${fmtM(c.vencido)}</strong> (${c.cantidad_facturas} factura(s), mora máxima ${c.dias_mora_max} días).</p>`
            + '<p>Escribinos para coordinar el pago. ¡Gracias!</p>';
          try {
            await this.mailService.enviarMail({
              destinatario_email: c.email,
              destinatario_nombre: c.contacto_nombre || '',
              asunto: `Recordatorio de deuda vencida — ${fmtM(c.vencido)}`,
              cuerpo_html: cuerpoHtml,
              cuerpo_texto: `Hola: tenés una deuda vencida de ${fmtM(c.vencido)} (${c.cantidad_facturas} factura(s), mora máxima ${c.dias_mora_max} días). Escribinos para coordinar el pago. ¡Gracias!`,
            }, null);
            this.gestionRepo.create({
              contacto_id: c.contacto_id, canal: 'email', escalon: c.escalon, fecha: hoyStr,
              total_vencido: Number(c.vencido || 0), resultado: 'enviado',
              detalle: `${rotulo} por email (${c.cantidad_facturas} factura(s) vencidas)`,
            });
            enviados += 1;
          } catch (err) {
            fallidos += 1;
            this.gestionRepo.create({
              contacto_id: c.contacto_id, canal: 'email', escalon: c.escalon, fecha: hoyStr,
              total_vencido: Number(c.vencido || 0), resultado: 'fallido',
              detalle: String(err?.message || err).slice(0, 300),
            });
          }
        }
      }
    }

    return { procesados: cartera.length, enviados, omitidos, fallidos, detalle };
  }

  listarGestiones({ contacto_id = null, limite = 100 } = {}) {
    const q = this.gestionRepo.query().orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .limit(Math.min(1000, Math.max(1, Math.trunc(Number(limite) || 100))));
    if (contacto_id) q.where('contacto_id', Number(contacto_id));
    return q.all();
  }
}

export const defaultCobranzaService = new CobranzaService();

export const detectarCarteraVencida = (...args) => defaultCobranzaService.detectarCarteraVencida(...args);
export const procesarRecordatoriosCobranza = (...args) => defaultCobranzaService.procesarRecordatoriosCobranza(...args);
export const listarGestionesCobranza = (...args) => defaultCobranzaService.listarGestiones(...args);
