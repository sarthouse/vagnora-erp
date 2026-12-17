import { soloDigitosDocumento, esCuitCuilValido, formatearCuitCuil } from '../../../../public/lib/ssotConstants.js';
import { MODELS } from '../../../db/models.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  ESTADOS_CHEQUE,
  ESTADOS_ASIENTO,
  ORIGENES_CHEQUE,
  MODALIDADES_CHEQUE,
  TIPOS_DIARIO,
  CARACTERES_DOCUMENTO,
  TIPOS_CUENTA_TESORERIA,
} from '../../../core/stateMachine.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { recalcCuentaSaldo } from './tesoreriaService.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const todayIso = () => new Date().toISOString().slice(0, 10);

export class ChequeService {
  constructor({
    chequeRepo = new BaseRepository({ model: MODELS.cheques }),
    chequeraRepo = new BaseRepository({ model: MODELS.chequeras }),
    cuentaRepo = new BaseRepository({ model: MODELS.cuentas }),
    asientoService = defaultAsientoService,
  } = {}) {
    this.chequeRepo = chequeRepo;
    this.chequeraRepo = chequeraRepo;
    this.cuentaRepo = cuentaRepo;
    this.asientoService = asientoService;
  }

  _buildCuentaLine(codigo, fallbackNombre, monto, side, contactoId = null, cuentaId = null) {
    const plan = this.asientoService.resolvePlanCuenta(codigo);
    return {
      plan_cuenta_id: plan?.id || null,
      plan_cuenta_codigo: plan?.codigo || codigo,
      contacto_id: contactoId,
      cuenta_id: cuentaId,
      cuenta_contable: plan ? `${plan.codigo} ${plan.nombre}` : `${codigo} ${fallbackNombre}`,
      debe: side === 'debe' ? round2(monto) : 0,
      haber: side === 'haber' ? round2(monto) : 0,
    };
  }

  listCheques({ origen, modalidad, estado, vencimiento_desde, vencimiento_hasta, search } = {}) {
    const qb = this.chequeRepo.query('ch')
      .select(
        'ch.*',
        "COALESCE(cb.nombre, '') as cuenta_bancaria_nombre",
        "COALESCE(co.nombre, '') as contacto_origen_nombre",
        "COALESCE(cd.nombre, '') as contacto_destino_nombre",
      )
      .leftJoin('cuentas', 'cb', 'cb.id', 'ch.cuenta_bancaria_id')
      .leftJoin('contactos', 'co', 'co.id', 'ch.contacto_origen_id')
      .leftJoin('contactos', 'cd', 'cd.id', 'ch.contacto_destino_id')
      .orderBy('ch.fecha_pago', 'ASC')
      .orderBy('ch.id', 'DESC');

    if (origen) qb.where('ch.origen', origen);
    if (modalidad) qb.where('ch.modalidad', modalidad);
    if (estado) qb.where('ch.estado', estado);
    if (vencimiento_desde) qb.where('ch.fecha_pago', '>=', vencimiento_desde);
    if (vencimiento_hasta) qb.where('ch.fecha_pago', '<=', vencimiento_hasta);

    const rows = qb.all();
    if (!search) return rows;
    const q = String(search).trim().toLowerCase();
    return rows.filter(r =>
      `${r.numero || ''} ${r.banco || ''} ${r.librador_nombre || ''} ${r.contacto_origen_nombre || ''}`.toLowerCase().includes(q),
    );
  }

  getChequeById(id) {
    return this.chequeRepo.query('ch')
      .select(
        'ch.*',
        "COALESCE(cb.nombre, '') as cuenta_bancaria_nombre",
        "COALESCE(co.nombre, '') as contacto_origen_nombre",
        "COALESCE(cd.nombre, '') as contacto_destino_nombre",
      )
      .leftJoin('cuentas', 'cb', 'cb.id', 'ch.cuenta_bancaria_id')
      .leftJoin('contactos', 'co', 'co.id', 'ch.contacto_origen_id')
      .leftJoin('contactos', 'cd', 'cd.id', 'ch.contacto_destino_id')
      .where('ch.id', Number(id))
      .get() || null;
  }

  registrarChequeTercero(b, user = null) {
    const monto = round2(b.monto);
    const numero = String(b.numero || '').trim();
    if (!numero) throw new Error('El número de cheque es obligatorio');
    if (monto <= 0) throw new Error('El monto del cheque debe ser mayor a 0');

    const fechaEmision = b.fecha_emision || todayIso();
    const fechaPago = b.fecha_pago || fechaEmision;
    const modalidad = b.modalidad === MODALIDADES_CHEQUE.COMUN ? MODALIDADES_CHEQUE.COMUN : MODALIDADES_CHEQUE.DIFERIDO;
    const contactoId = b.contacto_origen_id ? Number(b.contacto_origen_id) : null;

    return this.chequeRepo.transaction(() => {
      const id = this.chequeRepo.create({
        origen: ORIGENES_CHEQUE.TERCEROS,
        modalidad,
        echeq: b.echeq ? 1 : 0,
        cruzado: b.cruzado ? 1 : 0,
        no_a_la_orden: b.no_a_la_orden ? 1 : 0,
        numero,
        banco: String(b.banco || '').trim(),
        sucursal: String(b.sucursal || '').trim(),
        cuit_librador: (() => {
          const raw = String(b.cuit_librador || '').trim();
          if (!raw) return '';
          const digits = soloDigitosDocumento(raw);
          if (digits.length !== 11) throw new Error('El CUIT del librador debe tener 11 dígitos');
          if (!esCuitCuilValido(digits)) throw new Error('El CUIT del librador no es válido: revisá el número');
          return formatearCuitCuil(digits);
        })(),
        librador_nombre: String(b.librador_nombre || '').trim(),
        fecha_emision: fechaEmision,
        fecha_pago: fechaPago,
        monto,
        estado: ESTADOS_CHEQUE.EN_CARTERA,
        contacto_origen_id: contactoId,
        cobro_id: b.cobro_id ? Number(b.cobro_id) : null,
        observaciones: String(b.observaciones || '').trim(),
      }, user);

      if (b.generar_asiento !== false) {
        const diario = this.asientoService.resolveDiario({ tipo: TIPOS_DIARIO.CAJA, caracter: CARACTERES_DOCUMENTO.AMBOS });
        this.asientoService.createAsiento({
          diario_id: diario?.id || null,
          fecha: fechaEmision,
          tipo_origen: 'cheque_tercero',
          origen_id: id,
          concepto: `Ingreso cheque tercero N° ${numero}${b.banco ? ` (${b.banco})` : ''}`,
          estado: ESTADOS_ASIENTO.CONFIRMADO,
          lineas: [
            this._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', monto, 'debe'),
            this._buildCuentaLine('1.1.03', 'Deudores por Ventas (Clientes)', monto, 'haber', contactoId),
          ],
        });
      }
      return id;
    });
  }

  depositarCheque(id, { cuenta_id, fecha, acreditar = true } = {}) {
    const ch = this.chequeRepo.findById(Number(id));
    if (!ch) throw new Error('Cheque no encontrado');
    if (ch.origen !== ORIGENES_CHEQUE.TERCEROS) throw new Error('Solo se pueden depositar cheques de terceros');
    if (ch.estado !== ESTADOS_CHEQUE.EN_CARTERA) throw new Error(`El cheque debe estar En Cartera para depositarse (estado actual: ${ch.estado})`);

    const cta = this.cuentaRepo.findById(Number(cuenta_id));
    if (!cta) throw new Error('Cuenta bancaria destino no encontrada');
    if (cta.tipo === TIPOS_CUENTA_TESORERIA.EFECTIVO) throw new Error('No se puede depositar un cheque en una caja de efectivo');

    const fechaOp = fecha || todayIso();
    return this.chequeRepo.transaction(() => {
      const nextEstado = acreditar ? ESTADOS_CHEQUE.ACREDITADO : ESTADOS_CHEQUE.DEPOSITADO;
      this.chequeRepo.update(ch.id, {
        estado: nextEstado,
        cuenta_bancaria_id: cta.id,
        fecha_deposito: fechaOp,
        fecha_acreditacion: acreditar ? fechaOp : '',
      });

      if (acreditar) {
        const diario = this.asientoService.resolveDiario({ tipo: TIPOS_DIARIO.BANCO, cuenta_tesoreria_id: cta.id });
        const ctaPlanCodigo = cta.cuenta_contable_id || '1.1.02';
        this.asientoService.createAsiento({
          diario_id: diario?.id || null,
          fecha: fechaOp,
          tipo_origen: 'cheque_deposito',
          origen_id: ch.id,
          concepto: `Depósito cheque N° ${ch.numero} en ${cta.nombre}`,
          estado: ESTADOS_ASIENTO.CONFIRMADO,
          lineas: [
            this._buildCuentaLine(ctaPlanCodigo, cta.nombre || 'Bancos Cuenta Corriente', ch.monto, 'debe', null, cta.id),
            this._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', ch.monto, 'haber'),
          ],
        });
        recalcCuentaSaldo(cta.id);
      }
      return this.getChequeById(ch.id);
    });
  }

  acreditarChequeDepositado(id, { fecha } = {}) {
    const ch = this.chequeRepo.findById(Number(id));
    if (!ch) throw new Error('Cheque no encontrado');
    if (ch.origen !== ORIGENES_CHEQUE.TERCEROS || ch.estado !== ESTADOS_CHEQUE.DEPOSITADO) {
      throw new Error('Solo se pueden acreditar cheques de terceros en estado Depositado');
    }
    const cta = this.cuentaRepo.findById(ch.cuenta_bancaria_id);
    if (!cta) throw new Error('El cheque no tiene una cuenta bancaria asociada');

    const fechaOp = fecha || todayIso();
    return this.chequeRepo.transaction(() => {
      this.chequeRepo.update(ch.id, { estado: ESTADOS_CHEQUE.ACREDITADO, fecha_acreditacion: fechaOp });
      const diario = this.asientoService.resolveDiario({ tipo: TIPOS_DIARIO.BANCO, cuenta_tesoreria_id: cta.id });
      this.asientoService.createAsiento({
        diario_id: diario?.id || null,
        fecha: fechaOp,
        tipo_origen: 'cheque_acreditacion',
        origen_id: ch.id,
        concepto: `Acreditación cheque N° ${ch.numero} en ${cta.nombre}`,
        estado: ESTADOS_ASIENTO.CONFIRMADO,
        lineas: [
          this._buildCuentaLine(cta.cuenta_contable_id || '1.1.02', cta.nombre || 'Bancos Cuenta Corriente', ch.monto, 'debe', null, cta.id),
          this._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', ch.monto, 'haber'),
        ],
      });
      recalcCuentaSaldo(cta.id);
      return this.getChequeById(ch.id);
    });
  }

  endosarCheque(id, { contacto_destino_id, pago_id = null, fecha, generar_asiento = true } = {}) {
    const ch = this.chequeRepo.findById(Number(id));
    if (!ch) throw new Error('Cheque no encontrado');
    if (ch.origen !== ORIGENES_CHEQUE.TERCEROS) throw new Error('Solo se pueden endosar cheques de terceros');
    if (ch.estado !== ESTADOS_CHEQUE.EN_CARTERA) throw new Error(`El cheque debe estar En Cartera para endosarse (estado actual: ${ch.estado})`);

    const destinoId = contacto_destino_id ? Number(contacto_destino_id) : null;
    const fechaOp = fecha || todayIso();

    return this.chequeRepo.transaction(() => {
      this.chequeRepo.update(ch.id, {
        estado: ESTADOS_CHEQUE.ENDOSADO,
        contacto_destino_id: destinoId,
        pago_id: pago_id ? Number(pago_id) : ch.pago_id,
      });

      if (generar_asiento !== false) {
        const diario = this.asientoService.resolveDiario({ tipo: 'general' });
        this.asientoService.createAsiento({
          diario_id: diario?.id || null,
          fecha: fechaOp,
          tipo_origen: 'cheque_endoso',
          origen_id: ch.id,
          concepto: `Endoso cheque N° ${ch.numero} a proveedor`,
          estado: ESTADOS_ASIENTO.CONFIRMADO,
          lineas: [
            this._buildCuentaLine('2.1.01', 'Proveedores', ch.monto, 'debe', destinoId),
            this._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', ch.monto, 'haber'),
          ],
        });
      }
      return this.getChequeById(ch.id);
    });
  }

  registrarChequePropio(b, user = null) {
    const monto = round2(b.monto);
    const numero = String(b.numero || '').trim();
    if (!numero) throw new Error('El número de cheque propio es obligatorio');
    if (monto <= 0) throw new Error('El monto del cheque debe ser mayor a 0');

    const cta = this.cuentaRepo.findById(Number(b.cuenta_bancaria_id));
    if (!cta) throw new Error('La cuenta bancaria emisora es obligatoria');
    if (cta.tipo === TIPOS_CUENTA_TESORERIA.EFECTIVO) throw new Error('No se puede emitir un cheque desde una caja de efectivo');

    const fechaEmision = b.fecha_emision || todayIso();
    const fechaPago = b.fecha_pago || fechaEmision;
    const modalidad = b.modalidad === MODALIDADES_CHEQUE.COMUN ? MODALIDADES_CHEQUE.COMUN : MODALIDADES_CHEQUE.DIFERIDO;
    const contactoId = b.contacto_origen_id ? Number(b.contacto_origen_id) : null;

    return this.chequeRepo.transaction(() => {
      const chequera = this.chequeraRepo.query()
        .where('cuenta_bancaria_id', cta.id)
        .where('activo', 1)
        .orderBy('numero_desde', 'ASC')
        .first();
      if (chequera) {
        const nro = parseInt(String(numero).replace(/\D/g, ''), 10);
        const desde = Number(chequera.numero_desde);
        const hasta = Number(chequera.numero_hasta);
        if (!Number.isFinite(nro) || nro < desde || nro > hasta) {
          throw new Error(`El número de cheque ${numero} está fuera de la chequera de la cuenta (rango ${desde} a ${hasta}).`);
        }
        let anulados = [];
        try { anulados = JSON.parse(chequera.anulados_json || '[]'); } catch { anulados = []; }
        if (anulados.map(Number).includes(nro)) {
          throw new Error(`El número de cheque ${numero} fue anulado en la chequera.`);
        }
        if (nro !== Number(chequera.siguiente_numero)) {
          throw new Error(`El próximo número de la chequera es ${chequera.siguiente_numero} y se intentó emitir el ${numero}.`);
        }
        this.chequeraRepo.update(chequera.id, { siguiente_numero: nro + 1 });
      }
      const id = this.chequeRepo.create({
        origen: ORIGENES_CHEQUE.PROPIO,
        modalidad,
        echeq: b.echeq ? 1 : 0,
        cruzado: b.cruzado ? 1 : 0,
        no_a_la_orden: b.no_a_la_orden ? 1 : 0,
        numero,
        banco: String(b.banco || cta.nombre || '').trim(),
        sucursal: String(b.sucursal || '').trim(),
        fecha_emision: fechaEmision,
        fecha_pago: fechaPago,
        monto,
        estado: ESTADOS_CHEQUE.EMITIDO,
        cuenta_bancaria_id: cta.id,
        contacto_origen_id: contactoId,
        pago_id: b.pago_id ? Number(b.pago_id) : null,
        observaciones: String(b.observaciones || '').trim(),
      }, user);

      if (b.generar_asiento !== false) {
        const diario = this.asientoService.resolveDiario({ tipo: TIPOS_DIARIO.BANCO, cuenta_tesoreria_id: cta.id });
        this.asientoService.createAsiento({
          diario_id: diario?.id || null,
          fecha: fechaEmision,
          tipo_origen: 'cheque_propio',
          origen_id: id,
          concepto: `Emisión cheque propio N° ${numero} (${cta.nombre})`,
          estado: ESTADOS_ASIENTO.CONFIRMADO,
          lineas: [
            this._buildCuentaLine('2.1.01', 'Proveedores', monto, 'debe', contactoId),
            this._buildCuentaLine('2.1.04', 'Cheques Diferidos a Pagar', monto, 'haber'),
          ],
        });
      }
      return id;
    });
  }

  listChequeras({ cuenta_bancaria_id = null } = {}) {
    const qb = this.chequeraRepo.query('ch')
      .select("ch.*, COALESCE(cb.nombre, '') as cuenta_bancaria_nombre")
      .leftJoin('cuentas', 'cb', 'cb.id', 'ch.cuenta_bancaria_id')
      .orderBy('ch.cuenta_bancaria_id', 'ASC')
      .orderBy('ch.numero_desde', 'ASC');
    if (cuenta_bancaria_id) qb.where('ch.cuenta_bancaria_id', Number(cuenta_bancaria_id));
    return qb.all();
  }

  createChequera(b) {
    const cuentaId = b.cuenta_bancaria_id ? Number(b.cuenta_bancaria_id) : null;
    if (!cuentaId) throw new Error('La cuenta bancaria de la chequera es obligatoria');
    const cta = this.cuentaRepo.findById(cuentaId);
    if (!cta) throw new Error('La cuenta bancaria indicada no existe');
    const desde = parseInt(b.numero_desde, 10);
    const hasta = parseInt(b.numero_hasta, 10);
    if (!Number.isFinite(desde) || desde < 1) throw new Error('El número desde de la chequera debe ser mayor a 0');
    if (!Number.isFinite(hasta) || hasta < desde) throw new Error('El número hasta de la chequera no puede ser menor que el número desde');
    const siguiente = b.siguiente_numero !== undefined && b.siguiente_numero !== null && b.siguiente_numero !== ''
      ? parseInt(b.siguiente_numero, 10)
      : desde;
    if (!Number.isFinite(siguiente) || siguiente < desde || siguiente > hasta + 1) {
      throw new Error(`El próximo número de la chequera debe estar entre ${desde} y ${hasta + 1}`);
    }
    return this.chequeraRepo.create({
      cuenta_bancaria_id: cuentaId,
      nombre: String(b.nombre || '').trim() || `Chequera ${cta.nombre}`,
      numero_desde: desde,
      numero_hasta: hasta,
      siguiente_numero: siguiente,
      anulados_json: '[]',
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : 1,
    });
  }

  updateChequera(id, b) {
    const ex = this.chequeraRepo.findById(Number(id));
    if (!ex) return false;
    const desde = b.numero_desde !== undefined ? parseInt(b.numero_desde, 10) : Number(ex.numero_desde);
    const hasta = b.numero_hasta !== undefined ? parseInt(b.numero_hasta, 10) : Number(ex.numero_hasta);
    if (!Number.isFinite(desde) || desde < 1) throw new Error('El número desde de la chequera debe ser mayor a 0');
    if (!Number.isFinite(hasta) || hasta < desde) throw new Error('El número hasta de la chequera no puede ser menor que el número desde');
    const patch = {
      nombre: b.nombre !== undefined ? String(b.nombre || '').trim() : ex.nombre,
      numero_desde: desde,
      numero_hasta: hasta,
      siguiente_numero: b.siguiente_numero !== undefined ? parseInt(b.siguiente_numero, 10) : Number(ex.siguiente_numero),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : Number(ex.activo),
    };
    if (!Number.isFinite(patch.siguiente_numero) || patch.siguiente_numero < desde || patch.siguiente_numero > hasta + 1) {
      throw new Error(`El próximo número de la chequera debe estar entre ${desde} y ${hasta + 1}`);
    }
    this.chequeraRepo.update(Number(id), patch);
    return true;
  }

  anularNumeroChequera(id, { numero } = {}) {
    const chequera = this.chequeraRepo.findById(Number(id));
    if (!chequera) throw new Error('Chequera no encontrada');
    const nro = parseInt(String(numero || '').replace(/\D/g, ''), 10);
    if (!Number.isFinite(nro)) throw new Error('Indicá el número a anular');
    if (nro < Number(chequera.numero_desde) || nro > Number(chequera.numero_hasta)) {
      throw new Error(`El número ${nro} está fuera de la chequera (rango ${chequera.numero_desde} a ${chequera.numero_hasta}).`);
    }
    let anulados = [];
    try { anulados = JSON.parse(chequera.anulados_json || '[]'); } catch { anulados = []; }
    if (anulados.map(Number).includes(nro)) {
      throw new Error(`El número ${nro} ya está anulado en esta chequera.`);
    }
    anulados.push(nro);
    anulados.sort((a, b2) => a - b2);
    let siguiente = Number(chequera.siguiente_numero);
    while (anulados.includes(siguiente)) siguiente += 1;
    this.chequeraRepo.update(chequera.id, {
      anulados_json: JSON.stringify(anulados),
      siguiente_numero: siguiente,
    });
    return this.chequeraRepo.findById(chequera.id);
  }

  debitarCheque(id, { fecha } = {}) {
    const ch = this.chequeRepo.findById(Number(id));
    if (!ch) throw new Error('Cheque no encontrado');
    if (ch.origen !== ORIGENES_CHEQUE.PROPIO) throw new Error('Solo se pueden debitar cheques propios');
    if (ch.estado !== ESTADOS_CHEQUE.EMITIDO) throw new Error(`El cheque debe estar Emitido para debitarse (estado actual: ${ch.estado})`);

    const cta = this.cuentaRepo.findById(ch.cuenta_bancaria_id);
    if (!cta) throw new Error('Cuenta bancaria emisora no encontrada');

    const fechaOp = fecha || todayIso();
    return this.chequeRepo.transaction(() => {
      this.chequeRepo.update(ch.id, { estado: ESTADOS_CHEQUE.DEBITADO, fecha_acreditacion: fechaOp });

      const diario = this.asientoService.resolveDiario({ tipo: TIPOS_DIARIO.BANCO, cuenta_tesoreria_id: cta.id });
      this.asientoService.createAsiento({
        diario_id: diario?.id || null,
        fecha: fechaOp,
        tipo_origen: 'cheque_debito',
        origen_id: ch.id,
        concepto: `Débito cheque propio N° ${ch.numero} (${cta.nombre})`,
        estado: ESTADOS_ASIENTO.CONFIRMADO,
        lineas: [
          this._buildCuentaLine('2.1.04', 'Cheques Diferidos a Pagar', ch.monto, 'debe'),
          this._buildCuentaLine(cta.cuenta_contable_id || '1.1.02', cta.nombre || 'Bancos Cuenta Corriente', ch.monto, 'haber', null, cta.id),
        ],
      });
      recalcCuentaSaldo(cta.id);
      return this.getChequeById(ch.id);
    });
  }

  rechazarCheque(id, { fecha, motivo = '', gastos_bancarios = 0 } = {}) {
    const ch = this.chequeRepo.findById(Number(id));
    if (!ch) throw new Error('Cheque no encontrado');
    if ([ESTADOS_CHEQUE.RECHAZADO, ESTADOS_CHEQUE.ANULADO].includes(ch.estado)) {
      throw new Error(`El cheque ya se encuentra en estado ${ch.estado}`);
    }

    const fechaOp = fecha || todayIso();
    const gastos = Math.max(0, round2(gastos_bancarios));

    return this.chequeRepo.transaction(() => {
      const prevEstado = ch.estado;
      const obs = [ch.observaciones, motivo ? `Rechazo: ${motivo}` : ''].filter(Boolean).join(' | ');
      this.chequeRepo.update(ch.id, { estado: ESTADOS_CHEQUE.RECHAZADO, observaciones: obs });

      const lineas = [];
      if (ch.origen === ORIGENES_CHEQUE.TERCEROS) {
        const totalRechazo = round2(ch.monto + gastos);
        lineas.push(this._buildCuentaLine('1.1.03', 'Deudores por Ventas (Clientes)', totalRechazo, 'debe', ch.contacto_origen_id));
        if (prevEstado === ESTADOS_CHEQUE.ACREDITADO && ch.cuenta_bancaria_id) {
          const cta = this.cuentaRepo.findById(ch.cuenta_bancaria_id);
          if (cta) {
            lineas.push(this._buildCuentaLine(cta.cuenta_contable_id || '1.1.02', cta.nombre || 'Bancos Cuenta Corriente', totalRechazo, 'haber', null, cta.id));
          }
        } else if (prevEstado === ESTADOS_CHEQUE.ENDOSADO) {
          lineas.push(this._buildCuentaLine('2.1.01', 'Proveedores', ch.monto, 'haber', ch.contacto_destino_id));
          if (gastos > 0) {
            lineas.push(this._buildCuentaLine('1.1.02', 'Bancos Cuenta Corriente', gastos, 'haber'));
          }
        } else {
          lineas.push(this._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', ch.monto, 'haber'));
          if (gastos > 0) {
            lineas.push(this._buildCuentaLine('1.1.02', 'Bancos Cuenta Corriente', gastos, 'haber'));
          }
        }
      } else {
        // Cheque propio rechazado/anulado antes o después de débito
        lineas.push(this._buildCuentaLine('2.1.04', 'Cheques Diferidos a Pagar', ch.monto, 'debe'));
        if (gastos > 0) {
          lineas.push(this._buildCuentaLine('5.2.05', 'Impuestos, Tasas y Contribuciones', gastos, 'debe'));
        }
        lineas.push(this._buildCuentaLine('2.1.01', 'Proveedores', ch.monto, 'haber', ch.contacto_origen_id));
        if (gastos > 0 && ch.cuenta_bancaria_id) {
          const cta = this.cuentaRepo.findById(ch.cuenta_bancaria_id);
          if (cta) {
            lineas.push(this._buildCuentaLine(cta.cuenta_contable_id || '1.1.02', cta.nombre || 'Bancos Cuenta Corriente', gastos, 'haber', null, cta.id));
          }
        }
      }

      if (lineas.length >= 2) {
        const diario = this.asientoService.resolveDiario({ tipo: 'general' });
        this.asientoService.createAsiento({
          diario_id: diario?.id || null,
          fecha: fechaOp,
          tipo_origen: 'cheque_rechazo',
          origen_id: ch.id,
          concepto: `Rechazo cheque N° ${ch.numero}${motivo ? ` (${motivo})` : ''}`,
          estado: ESTADOS_ASIENTO.CONFIRMADO,
          lineas,
        });
        if (ch.cuenta_bancaria_id) recalcCuentaSaldo(ch.cuenta_bancaria_id);
      }
      return this.getChequeById(ch.id);
    });
  }
}

export const defaultChequeService = new ChequeService();
export const listCheques = (f) => defaultChequeService.listCheques(f);
export const getChequeById = (id) => defaultChequeService.getChequeById(id);
export const registrarChequeTercero = (b, u) => defaultChequeService.registrarChequeTercero(b, u);
export const depositarCheque = (id, opts) => defaultChequeService.depositarCheque(id, opts);
export const acreditarChequeDepositado = (id, opts) => defaultChequeService.acreditarChequeDepositado(id, opts);
export const endosarCheque = (id, opts) => defaultChequeService.endosarCheque(id, opts);
export const registrarChequePropio = (b, u) => defaultChequeService.registrarChequePropio(b, u);
export const debitarCheque = (id, opts) => defaultChequeService.debitarCheque(id, opts);
export const rechazarCheque = (id, opts) => defaultChequeService.rechazarCheque(id, opts);
export const listChequeras = (f) => defaultChequeService.listChequeras(f);
export const createChequera = (b) => defaultChequeService.createChequera(b);
export const updateChequera = (id, b) => defaultChequeService.updateChequera(id, b);
export const anularNumeroChequera = (id, opts) => defaultChequeService.anularNumeroChequera(id, opts);
