import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  createStateMachine,
  BASES_CALCULO_COMISION,
  BASES_IMPONIBLE_COMISION,
  ESTADOS_COMISION,
  CLASES_DOCUMENTO,
  TIPOS_ENTRADA_TRABAJO,
  ESTADOS_ENTRADA_TRABAJO,
  CARACTERES_DOCUMENTO,
  ESTADOS_COMPRA,
  ESTADOS_COBRO, DOMINIOS_COMERCIALES, TIPOS_COMPROBANTE_TESORERIA
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';

export const COMISION_SM = createStateMachine({
  [ESTADOS_COMISION.PENDIENTE]: [ESTADOS_COMISION.APROBADA, ESTADOS_COMISION.ANULADA],
  [ESTADOS_COMISION.APROBADA]: [ESTADOS_COMISION.LIQUIDADA, ESTADOS_COMISION.ANULADA],
  [ESTADOS_COMISION.LIQUIDADA]: [],
  [ESTADOS_COMISION.ANULADA]: [],
}, { label: 'Comisión de Venta' });

/**
 * Núcleo puro de comisiones (§20): base imponible y comisión por línea/día
 * sin base de datos. La regla manda por producto, después por categoría, y
 * si no hay regla aplica el porcentaje default del plan. Las NC revierten
 * con signo −1. `lineas` ya trae `producto_costo` y `categoria_id` resueltos.
 */
export function calcularBaseYComision({ venta, lineas = [], plan, reglas = [] }) {
  const sign = venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -1 : 1;
  let baseTotal = 0;
  let comisionTotal = 0;

  if (lineas.length > 0) {
    for (const l of lineas) {
      const sub = Number(l.subtotal || 0);
      const qty = Number(l.cantidad || 1);
      const iva = Number(l.alicuota_iva || 0);
      let baseLinea = sub;
      if (plan.base_imponible === BASES_IMPONIBLE_COMISION.TOTAL) {
        baseLinea = Number((sub * (1 + iva / 100)).toFixed(2));
      } else if (plan.base_imponible === BASES_IMPONIBLE_COMISION.MARGEN) {
        baseLinea = Number((sub - Number(l.producto_costo || 0) * qty).toFixed(2));
      }

      const regla = reglas.find((r) => r.producto_id && Number(r.producto_id) === Number(l.producto_id))
        || reglas.find((r) => r.categoria_id && Number(r.categoria_id) === Number(l.categoria_id));
      const pct = regla ? Number(regla.porcentaje || 0) : Number(plan.porcentaje_default || 0);
      const fijo = regla ? Number(regla.monto_fijo || 0) * qty : 0;

      baseTotal += baseLinea * sign;
      comisionTotal += ((baseLinea * pct) / 100 + fijo) * sign;
    }
  } else {
    const baseDoc = plan.base_imponible === BASES_IMPONIBLE_COMISION.TOTAL
      ? Number(venta.total || 0)
      : Number(venta.neto || venta.total || 0);
    baseTotal = baseDoc * sign;
    comisionTotal = ((baseDoc * Number(plan.porcentaje_default || 0)) / 100) * sign;
  }

  return {
    baseTotal: Number(baseTotal.toFixed(2)),
    comisionTotal: Number(comisionTotal.toFixed(2)),
  };
}

/**
 * Prorrateo por cobro (planes venta_cobrada): un cobro parcial devenga solo
 * la proporción cobrada y la suma acumulada nunca supera el total (el último
 * movimiento ajusta por diferencia). Puro: montos ya resueltos por el servicio.
 */
export function prorratearComisionPorCobro({ baseTotal, comisionTotal, montoCobro, totalVentaAbs, sumaPrevia }) {
  const ratio = (montoCobro !== null && montoCobro !== undefined && totalVentaAbs > 0)
    ? Math.min(1, Math.max(0, montoCobro / totalVentaAbs))
    : 1;
  let prorrateada = Number((comisionTotal * ratio).toFixed(2));
  let restante = Number((comisionTotal - sumaPrevia).toFixed(2));
  if (comisionTotal >= 0) {
    restante = Math.max(0, restante);
    if (ratio >= 1 || prorrateada > restante) prorrateada = restante;
  } else {
    restante = Math.min(0, restante);
    if (ratio >= 1 || prorrateada < restante) prorrateada = restante;
  }
  const factor = comisionTotal !== 0 ? prorrateada / comisionTotal : ratio;
  return {
    baseTotal: Number((baseTotal * factor).toFixed(2)),
    comisionTotal: prorrateada,
  };
}

export class ComisionService {
  constructor({
    planRepo = new BaseRepository({ model: MODELS.comision_planes }),
    reglaRepo = new BaseRepository({ model: MODELS.comision_reglas }),
    movRepo = new BaseRepository({ model: MODELS.comision_movimientos }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    usuarioRepo = new BaseRepository({ model: MODELS.usuarios }),
    empleadoRepo = new BaseRepository({ model: MODELS.empleados }),
    entradaTrabajoRepo = new BaseRepository({ model: MODELS.nomina_entradas_trabajo }),
    compraRepo = new BaseRepository({ model: MODELS.compras }),
    cobroRepo = new BaseRepository({ model: MODELS.cobros }),
    imputacionRepo = new BaseRepository({ model: MODELS.imputaciones }),
  } = {}) {
    this.planRepo = planRepo;
    this.reglaRepo = reglaRepo;
    this.movRepo = movRepo;
    this.ventaRepo = ventaRepo;
    this.ventaLineaRepo = ventaLineaRepo;
    this.contactoRepo = contactoRepo;
    this.usuarioRepo = usuarioRepo;
    this.empleadoRepo = empleadoRepo;
    this.entradaTrabajoRepo = entradaTrabajoRepo;
    this.compraRepo = compraRepo;
    this.cobroRepo = cobroRepo;
    this.imputacionRepo = imputacionRepo;
  }

  /**
   * Patrón unificado Contacto <-> Usuario <-> Empleado:
   * Garantiza un contacto vinculado sin duplicar personas cuando el empleado ya tiene usuario.
   */
  vincularOCrearContacto({ usuario_id = null, empleado_id = null, nombre = '', email = '', cuil = '' } = {}, user = null) {
    return this.contactoRepo.transaction(() => {
      const usr = usuario_id ? this.usuarioRepo.findById(Number(usuario_id)) : null;
      const emp = empleado_id ? this.empleadoRepo.findById(Number(empleado_id)) : null;

      let contactoId = usr?.contacto_id || emp?.contacto_id || null;
      if (!contactoId) {
        const cleanName = String(nombre || `${emp?.apellido || ''} ${emp?.nombre || ''}`.trim() || usr?.nombre || usr?.username || '').trim();
        if (!cleanName) throw new Error('Debe indicar un nombre para crear el contacto vinculado.');
        contactoId = this.contactoRepo.create({
          nombre: cleanName,
          email: String(email || usr?.email || '').trim(),
          cuit: String(cuil || emp?.cuil || '').trim(),
          es_cliente: 0,
          es_proveedor: 1,
          es_taller: 0,
        }, user);
      }

      if (usr && Number(usr.contacto_id || 0) !== Number(contactoId)) {
        this.usuarioRepo.update(usr.id, { contacto_id: contactoId }, user);
      }
      if (emp) {
        const patch = {};
        if (Number(emp.contacto_id || 0) !== Number(contactoId)) patch.contacto_id = contactoId;
        if (usr && Number(emp.usuario_id || 0) !== Number(usr.id)) patch.usuario_id = usr.id;
        if (Object.keys(patch).length) this.empleadoRepo.update(emp.id, patch, user);
      }
      return this.contactoRepo.findById(contactoId);
    });
  }

  listPlanes({ soloActivos = false } = {}) {
    const qb = this.planRepo.query().orderBy('id', 'ASC');
    if (soloActivos) qb.where('activo', 1);
    return qb.all();
  }

  savePlan(b = {}, user = null) {
    const id = b.id ? Number(b.id) : null;
    const existing = id ? this.planRepo.findById(id) : null;
    const payload = {
      nombre: String(b.nombre ?? existing?.nombre ?? '').trim(),
      base_calculo: b.base_calculo || existing?.base_calculo || BASES_CALCULO_COMISION.VENTA_CONFIRMADA,
      base_imponible: b.base_imponible || existing?.base_imponible || BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
      porcentaje_default: Math.max(0, Number(b.porcentaje_default ?? existing?.porcentaje_default ?? 5)),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : (existing ? Number(existing.activo) : 1),
    };
    if (existing) {
      this.planRepo.validate(payload, { partial: true });
      this.planRepo.update(existing.id, payload, user);
      return this.planRepo.findById(existing.id);
    }
    this.planRepo.validate(payload);
    return this.planRepo.findById(this.planRepo.create(payload, user));
  }

  listReglas(planId = null) {
    const qb = this.reglaRepo.query('r')
      .select('r.*', 'p.nombre as producto_nombre', 'c.nombre as categoria_nombre')
      .leftJoin('productos', 'p', 'p.id', 'r.producto_id')
      .leftJoin('categorias', 'c', 'c.id', 'r.categoria_id')
      .orderBy('r.prioridad', 'ASC')
      .orderBy('r.id', 'ASC');
    if (planId) qb.where('r.plan_id', Number(planId));
    return qb.all();
  }

  saveRegla(b = {}, user = null) {
    const payload = {
      plan_id: Number(b.plan_id || 0),
      categoria_id: b.categoria_id ? Number(b.categoria_id) : null,
      producto_id: b.producto_id ? Number(b.producto_id) : null,
      porcentaje: Math.max(0, Number(b.porcentaje || 0)),
      monto_fijo: Math.max(0, Number(b.monto_fijo || 0)),
      prioridad: Number(b.prioridad ?? 10),
    };
    this.reglaRepo.validate(payload);
    return this.reglaRepo.findById(this.reglaRepo.create(payload, user));
  }

  deleteRegla(id) {
    return this.reglaRepo.delete(Number(id));
  }

  listMovimientos({ estado = null, vendedor_usuario_id = null, comisionista_contacto_id = null } = {}) {
    const qb = this.movRepo.query('m')
      .select(
        'm.*',
        'p.nombre as plan_nombre',
        'v.numero as venta_numero',
        'v.fecha as venta_fecha',
        'u.nombre as vendedor_nombre',
        'c.nombre as comisionista_nombre',
      )
      .innerJoin('comision_planes', 'p', 'p.id', 'm.plan_id')
      .innerJoin('ventas', 'v', 'v.id', 'm.venta_id')
      .leftJoin('usuarios', 'u', 'u.id', 'm.vendedor_usuario_id')
      .leftJoin('contactos', 'c', 'c.id', 'm.comisionista_contacto_id')
      .orderBy('m.id', 'DESC');
    if (estado) qb.where('m.estado', String(estado).trim());
    if (vendedor_usuario_id) qb.where('m.vendedor_usuario_id', Number(vendedor_usuario_id));
    if (comisionista_contacto_id) qb.where('m.comisionista_contacto_id', Number(comisionista_contacto_id));
    return qb.all();
  }

  /**
   * Monto que un cobro imputo efectivamente a esta venta: suma de las
   * imputaciones cobro->venta; fallback al total del cobro si es de esta
   * venta y no hay imputaciones cargadas. null = no determinable (ratio 1).
   */
  _montoCobradoParaVenta(venta, cobroId, montoCobroOverride = null) {
    if (montoCobroOverride !== null && montoCobroOverride !== undefined && Number.isFinite(Number(montoCobroOverride))) {
      return Math.abs(Number(montoCobroOverride));
    }
    if (!cobroId) return null;
    try {
      const imps = this.imputacionRepo.query()
        .where('comprobante_id', Number(cobroId))
        .where('factura_id', Number(venta.id))
        .where('dominio', DOMINIOS_COMERCIALES.VENTAS)
        .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.COBRO)
        .all();
      const suma = imps.reduce((s, i) => s + Number(i.monto_imputado || 0), 0);
      if (suma > 0) return suma;
    } catch { /* sin imputaciones: fallback al cobro */ }
    const cobro = this.cobroRepo.findById(Number(cobroId));
    if (cobro && Number(cobro.venta_id || 0) === Number(venta.id) && cobro.estado !== ESTADOS_COBRO.ANULADO) {
      const m = Number(cobro.total_bruto || cobro.monto || 0);
      if (m > 0) return m;
    }
    return null;
  }

  calcularComisionParaVenta(ventaId, { plan_id = null, cobro_id = null, monto_cobro = null, estado_inicial = ESTADOS_COMISION.PENDIENTE } = {}, user = null) {
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) {
      const err = new Error('Venta no encontrada.');
      err.status = 404;
      throw err;
    }

    const plan = plan_id
      ? this.planRepo.findById(Number(plan_id))
      : this.planRepo.query().where('activo', 1).orderBy('id', 'ASC').get();
    if (!plan) throw new Error('No hay un plan de comisiones activo.');

    const contacto = venta.contacto_id ? this.contactoRepo.findById(venta.contacto_id) : null;
    const vendedorUsuarioId = venta.vendedor_usuario_id || contacto?.vendedor_usuario_id || null;
    const comisionistaContactoId = venta.comisionista_contacto_id || contacto?.comisionista_contacto_id || null;
    if (!vendedorUsuarioId && !comisionistaContactoId) {
      return null;
    }

    const previosNoAnulados = this.movRepo.query()
      .where('venta_id', venta.id)
      .where('plan_id', plan.id)
      .all()
      .filter((m) => m.estado !== ESTADOS_COMISION.ANULADA);
    const existente = previosNoAnulados
      .find((m) => Number(m.cobro_id || 0) === Number(cobro_id || 0));
    if (existente) return existente;

    const reglas = this.reglaRepo.query().where('plan_id', plan.id).orderBy('prioridad', 'ASC').all();
    const lineas = this.ventaLineaRepo.query('vl')
      .select('vl.*', 'pr.costo as producto_costo', 'pt.categoria_id as categoria_id')
      .leftJoin('productos', 'pr', 'pr.id', 'vl.producto_id')
      .leftJoin('producto_plantillas', 'pt', 'pt.id', 'pr.plantilla_id')
      .where('vl.venta_id', venta.id)
      .all();

    let { baseTotal, comisionTotal } = calcularBaseYComision({ venta, lineas, plan, reglas });

    // Prorrateo por cobro (planes venta_cobrada): un cobro parcial devenga
    // solo la proporcion cobrada de la base, y la suma acumulada de la venta
    // nunca supera el 100% de la comision total (tope = restante; si el
    // cobro completa la venta, el ultimo movimiento ajusta por diferencia).
    if (cobro_id) {
      const totalVentaAbs = Math.abs(Number(venta.total || 0));
      const montoCobro = this._montoCobradoParaVenta(venta, cobro_id, monto_cobro);
      const sumaPrevia = Number(previosNoAnulados
        .reduce((s, m) => s + Number(m.importe_comision || 0), 0).toFixed(2));
      ({ baseTotal, comisionTotal } = prorratearComisionPorCobro({
        baseTotal, comisionTotal, montoCobro, totalVentaAbs, sumaPrevia,
      }));
    }
    const pctEfectivo = baseTotal !== 0 ? Number(((comisionTotal / baseTotal) * 100).toFixed(2)) : Number(plan.porcentaje_default || 0);

    const id = this.movRepo.create({
      plan_id: plan.id,
      venta_id: venta.id,
      cobro_id: cobro_id ? Number(cobro_id) : null,
      vendedor_usuario_id: vendedorUsuarioId,
      comisionista_contacto_id: comisionistaContactoId,
      base_monto: baseTotal,
      porcentaje: pctEfectivo,
      importe_comision: comisionTotal,
      estado: estado_inicial,
      observaciones: venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'Reversión por Nota de Crédito' : '',
    }, user);

    return this.movRepo.findById(id);
  }

  /** Anula los movimientos no liquidados de una venta (al anularla). Devuelve cuántos revirtió. */
  anularComisionesDeVenta(ventaId, user = null) {
    const movs = this.movRepo.query().where('venta_id', Number(ventaId)).all()
      .filter(m => [ESTADOS_COMISION.PENDIENTE, ESTADOS_COMISION.APROBADA].includes(m.estado));
    let n = 0;
    for (const m of movs) {
      this.cambiarEstadoMovimiento(m.id, ESTADOS_COMISION.ANULADA, user);
      n++;
    }
    return n;
  }

  /** Anula los movimientos no liquidados vinculados a un cobro (al anularlo). */
  anularComisionesDeCobro(cobroId, user = null) {
    const movs = this.movRepo.query().where('cobro_id', Number(cobroId)).all()
      .filter(m => [ESTADOS_COMISION.PENDIENTE, ESTADOS_COMISION.APROBADA].includes(m.estado));
    let n = 0;
    for (const m of movs) {
      this.cambiarEstadoMovimiento(m.id, ESTADOS_COMISION.ANULADA, user);
      n++;
    }
    return n;
  }

  cambiarEstadoMovimiento(id, nuevoEstado, user = null) {
    const ex = this.movRepo.findById(Number(id));
    if (!ex) {
      const err = new Error('Movimiento de comisión no encontrado.');
      err.status = 404;
      throw err;
    }
    COMISION_SM.assertTransition(ex.estado, nuevoEstado);
    this.movRepo.update(ex.id, { estado: nuevoEstado }, user);
    return this.movRepo.findById(ex.id);
  }

  liquidarComisiones({ ids = [], destino = 'nomina', periodo = null, fecha = null } = {}, user = null) {
    const cleanIds = [...new Set((ids || []).map(Number).filter(Boolean))];
    if (!cleanIds.length) throw new Error('Debe seleccionar al menos una comisión para liquidar.');
    const targetPeriodo = String(periodo || new Date().toISOString().slice(0, 7)).trim();
    const targetFecha = String(fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);

    return this.movRepo.transaction(() => {
      const movs = this.movRepo.query().whereIn('id', cleanIds).all();
      if (!movs.length) throw new Error('No se encontraron comisiones.');
      for (const m of movs) {
        if (m.estado === ESTADOS_COMISION.PENDIENTE) {
          COMISION_SM.assertTransition(m.estado, ESTADOS_COMISION.APROBADA);
          this.movRepo.update(m.id, { estado: ESTADOS_COMISION.APROBADA }, user);
          m.estado = ESTADOS_COMISION.APROBADA;
        }
        COMISION_SM.assertTransition(m.estado, ESTADOS_COMISION.LIQUIDADA);
      }

      if (destino === 'nomina') {
        const porVendedor = new Map();
        for (const m of movs) {
          if (!m.vendedor_usuario_id) throw new Error(`La comisión #${m.id} no tiene vendedor usuario asignado para liquidar en Nómina.`);
          const k = Number(m.vendedor_usuario_id);
          if (!porVendedor.has(k)) porVendedor.set(k, []);
          porVendedor.get(k).push(m);
        }

        const entradasCreadas = [];
        const advertencias = [];
        const noLiquidadas = [];
        for (const [usuarioId, list] of porVendedor.entries()) {
          const usr = this.usuarioRepo.findById(usuarioId);
          let emp = this.empleadoRepo.query().where('usuario_id', usuarioId).get();
          if (!emp && usr?.contacto_id) {
            emp = this.empleadoRepo.query().where('contacto_id', usr.contacto_id).get();
          }
          if (!emp) throw new Error(`El usuario vendedor #${usuarioId} no tiene un empleado vinculado en RRHH.`);

          const total = Number(list.reduce((s, m) => s + Number(m.importe_comision || 0), 0).toFixed(2));
          // Reversion neta negativa (p. ej. NC posterior a la liquidacion):
          // nomina_entradas_trabajo no admite monto negativo ni hay un tipo
          // de descuento comisionable en el SSOT, asi que el grupo NO se
          // liquida ni se clampea a 0: queda Aprobada con advertencia
          // explicita para que la reversión nunca se pierda en silencio.
          if (total < 0) {
            advertencias.push(`Las comisiones ${list.map((x) => `#${x.id}`).join(', ')} del vendedor #${usuarioId} suman ${total} (reversión neta): quedan sin liquidar en Nómina hasta compensarlas con comisiones positivas del mismo vendedor.`);
            noLiquidadas.push(...list.map((x) => x.id));
            continue;
          }
          const entradaId = this.entradaTrabajoRepo.create({
            empleado_id: emp.id,
            periodo: targetPeriodo,
            fecha: targetFecha,
            tipo: TIPOS_ENTRADA_TRABAJO.PREMIO_ASISTENCIA,
            cantidad: 1,
            importe_override: total,
            estado: ESTADOS_ENTRADA_TRABAJO.CONFIRMADA,
            observaciones: `Comisiones liquidadas (${list.map((x) => `#${x.id}`).join(', ')})`,
          }, user);
          for (const m of list) {
            this.movRepo.update(m.id, { estado: ESTADOS_COMISION.LIQUIDADA, nomina_entrada_id: entradaId }, user);
          }
          entradasCreadas.push({ empleado_id: emp.id, nomina_entrada_id: entradaId, total });
        }
        return { destino: 'nomina', liquidaciones: entradasCreadas, advertencias, comisiones_no_liquidadas: noLiquidadas };
      }

      // destino === 'proveedor'
      const advertenciasProv = [];
      const porComisionista = new Map();
      // Batch (Fase 0 PG): usuarios y contactos de toda la liquidación en dos consultas.
      const usuarioIds = [...new Set(movs
        .filter((m) => !m.comisionista_contacto_id && m.vendedor_usuario_id)
        .map((m) => Number(m.vendedor_usuario_id)).filter((x) => x > 0))];
      const usuarioPorId = new Map((usuarioIds.length ? this.usuarioRepo.query().whereIn('id', usuarioIds).all() : []).map((u) => [Number(u.id), u]));
      const ctoIdDe = (m) => m.comisionista_contacto_id
        || (m.vendedor_usuario_id ? usuarioPorId.get(Number(m.vendedor_usuario_id))?.contacto_id : null);
      const contactoIds = [...new Set(movs.map(ctoIdDe).map(Number).filter((x) => x > 0))];
      const contactoPorId = new Map((contactoIds.length ? this.contactoRepo.query().whereIn('id', contactoIds).all() : []).map((c) => [Number(c.id), c]));
      for (const m of movs) {
        const ctoId = ctoIdDe(m);
        if (!ctoId) throw new Error(`La comisión #${m.id} no tiene comisionista/contacto vinculado.`);
        const k = Number(ctoId);
        if (!porComisionista.has(k)) porComisionista.set(k, []);
        const ctoComisionista = contactoPorId.get(k);
        if (ctoComisionista && !ctoComisionista.contrato_comision_id) {
          advertenciasProv.push(`El comisionista ${ctoComisionista.nombre || `#${k}`} no tiene contrato de comisión vinculado.`);
        }
        porComisionista.get(k).push(m);
      }

      const comprasCreadas = [];
      for (const [ctoId, list] of porComisionista.entries()) {
        const total = Number(list.reduce((s, m) => s + Number(m.importe_comision || 0), 0).toFixed(2));
        const compraId = this.compraRepo.create({
          numero: `COM-${targetPeriodo.replace('-', '')}-${ctoId}`,
          clase_documento: CLASES_DOCUMENTO.FACTURA,
          caracter: CARACTERES_DOCUMENTO.INTERNO,
          tipo_comprobante: 'FC-X',
          fecha: targetFecha,
          contacto_id: ctoId,
          estado: ESTADOS_COMPRA.BORRADOR,
          neto: total,
          iva_monto: 0,
          total,
          observaciones: `Liquidación comisiones (${list.map((x) => `#${x.id}`).join(', ')})`,
        }, user);
        for (const m of list) {
          this.movRepo.update(m.id, { estado: ESTADOS_COMISION.LIQUIDADA, compra_id: compraId }, user);
        }
        comprasCreadas.push({ contacto_id: ctoId, compra_id: compraId, total });
      }
      return { destino: 'proveedor', liquidaciones: comprasCreadas, advertencias: advertenciasProv };
    });
  }
}

export const defaultComisionService = new ComisionService();
