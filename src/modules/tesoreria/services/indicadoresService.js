import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_ASIENTO, ESTADOS_VENTA, ESTADOS_COMPRA } from '../../../core/stateMachine.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';

/**
 * Indicadores de ciclo (§29): cobranza (DSO), pago (DPO), stock (DIO) y
 * ciclo de conversión de caja (CCC = DIO + DSO − DPO), con sus rotaciones.
 * Los saldos promedio salen del mayor (CxC/CxP por cuenta del plan) y el
 * inventario del subdiario de movimientos valorizado (mismo criterio que
 * el chequeo stock_vs_mayor: signo por ubicación y costo lote/promedio).
 */
function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function iso(d) {
  return d.toISOString().slice(0, 10);
}

export class IndicadoresService {
  constructor(deps = {}) {
    this.lineas = deps.lineas || new BaseRepository({ model: MODELS.asiento_lineas });
    this.asientos = deps.asientos || new BaseRepository({ model: MODELS.asientos });
    this.ventas = deps.ventas || new BaseRepository({ model: MODELS.ventas });
    this.compras = deps.compras || new BaseRepository({ model: MODELS.compras });
    this.movimientos = deps.movimientos || new BaseRepository({ model: MODELS.movimientos_stock });
    this.asientoService = deps.asientoService || defaultAsientoService;
  }

  _saldoCuentaAl(planId, fecha, inclusivo = true) {
    if (!planId) return 0;
    const qb = this.lineas.query('l')
      .select('COALESCE(SUM(l.debe - l.haber), 0) AS saldo')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .where('l.plan_cuenta_id', Number(planId))
      .whereIn('a.estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO]);
    if (inclusivo) qb.where('a.fecha', '<=', fecha);
    else qb.where('a.fecha', '<', fecha);
    return r2(qb.get()?.saldo || 0);
  }

  _valorizadoStockAl(fecha, inclusivo = true) {
    const metodoPromedio = getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio';
    const costoExpr = metodoPromedio
      ? 'COALESCE(NULLIF(p.costo_promedio, 0), p.costo, 0)'
      : 'CASE WHEN l.costo_unitario > 0 THEN l.costo_unitario ELSE COALESCE(p.costo, 0) END';
    const signoExpr = "(CASE WHEN ud.tipo IN ('interna', 'dedicada') THEN 1 ELSE 0 END"
      + " - CASE WHEN uo.tipo IN ('interna', 'dedicada') THEN 1 ELSE 0 END)";
    const qb = this.movimientos.query('m')
      .select(`COALESCE(SUM(${signoExpr} * ABS(m.cantidad) * ${costoExpr}), 0) AS valorizado`)
      .leftJoin('lotes', 'l', 'l.id', 'm.lote_id')
      .leftJoin('productos', 'p', 'p.id', 'm.producto_id')
      .leftJoin('ubicaciones', 'uo', 'uo.id', 'm.ubicacion_origen_id')
      .leftJoin('ubicaciones', 'ud', 'ud.id', 'm.ubicacion_destino_id');
    if (inclusivo) qb.where('m.fecha', '<=', fecha);
    else qb.where('m.fecha', '<', fecha);
    return r2(qb.get()?.valorizado || 0);
  }

  _cmvPeriodo(desde, hasta, planCmvId) {
    const qb = this.lineas.query('l')
      .select('COALESCE(SUM(l.debe - l.haber), 0) AS cmv')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .where('a.tipo_origen', 'operacion_stock_cmv')
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
      .whereBetween('a.fecha', [desde, hasta]);
    if (planCmvId) qb.where('l.plan_cuenta_id', Number(planCmvId));
    return r2(qb.get()?.cmv || 0);
  }

  getIndicadores({ desde = '', hasta = '' } = {}) {
    const hoy = new Date();
    const hastaF = /^\d{4}-\d{2}-\d{2}$/.test(hasta) ? hasta : iso(hoy);
    const desdeF = /^\d{4}-\d{2}-\d{2}$/.test(desde)
      ? desde
      : iso(new Date(new Date(hastaF).getTime() - 89 * 86400000));
    const dias = Math.max(1, Math.round((new Date(hastaF).getTime() - new Date(desdeF).getTime()) / 86400000) + 1);

    const ventasBrutas = r2(this.ventas.query('v')
      .select("COALESCE(SUM(CASE WHEN v.clase_documento = 'nota_credito' THEN -v.total ELSE v.total END), 0) AS t")
      .whereBetween('v.fecha', [desdeF, hastaF])
      .whereIn('v.estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
      .get()?.t || 0);
    const comprasBrutas = r2(this.compras.query('c')
      .select('COALESCE(SUM(c.total), 0) AS t')
      .whereBetween('c.fecha', [desdeF, hastaF])
      .where('c.estado', ESTADOS_COMPRA.CONFIRMADO)
      .get()?.t || 0);

    const ctaCxC = this.asientoService.resolveDefaultCuenta('cta_clientes_id', '1.1.03');
    const ctaCxP = this.asientoService.resolveDefaultCuenta('cta_proveedores_id', '2.1.01');
    const ctaCmv = this.asientoService.resolveDefaultCuenta('cta_cmv_id', '5.1.01');

    const bloque = (saldoIni, saldoFin, flujo) => {
      const promedio = r2((saldoIni + saldoFin) / 2);
      const rotaciones = promedio > 0 && flujo > 0 ? r2(flujo / promedio) : null;
      const diasCiclo = promedio > 0 && flujo > 0 ? r2((promedio / flujo) * dias) : null;
      return { saldo_inicial: saldoIni, saldo_final: saldoFin, promedio, rotaciones, dias: diasCiclo };
    };

    const cobranza = bloque(
      this._saldoCuentaAl(ctaCxC?.id, desdeF, false),
      this._saldoCuentaAl(ctaCxC?.id, hastaF, true),
      ventasBrutas,
    );
    const pago = bloque(
      r2(-this._saldoCuentaAl(ctaCxP?.id, desdeF, false)),
      r2(-this._saldoCuentaAl(ctaCxP?.id, hastaF, true)),
      comprasBrutas,
    );

    const cmv = this._cmvPeriodo(desdeF, hastaF, ctaCmv?.id);
    const inventario = bloque(
      this._valorizadoStockAl(desdeF, false),
      this._valorizadoStockAl(hastaF, true),
      cmv,
    );

    const ccc = (cobranza.dias !== null && pago.dias !== null && inventario.dias !== null)
      ? r2(inventario.dias + cobranza.dias - pago.dias)
      : null;

    return {
      desde: desdeF,
      hasta: hastaF,
      dias,
      ventas_brutas: ventasBrutas,
      compras_brutas: comprasBrutas,
      cmv,
      cobranza,
      pago,
      inventario,
      ciclo_conversion_caja_dias: ccc,
    };
  }
}

export const defaultIndicadoresService = new IndicadoresService();
export const getIndicadores = (opts) => defaultIndicadoresService.getIndicadores(opts);
