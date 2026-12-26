import { createStateMachine, ESTADOS_AUSENCIA, TIPOS_AUSENCIA } from '../../../core/stateMachine.js';
import { convenioCctRepo } from './cctService.js';

export const TIPOS_ART = new Set([TIPOS_AUSENCIA.ACCIDENTE_TRABAJO, TIPOS_AUSENCIA.ENFERMEDAD_PROFESIONAL]);

export const LICENCIA_SM = createStateMachine({
  [ESTADOS_AUSENCIA.PENDIENTE]: [ESTADOS_AUSENCIA.APROBADA, ESTADOS_AUSENCIA.RECHAZADA],
  [ESTADOS_AUSENCIA.APROBADA]: [ESTADOS_AUSENCIA.LIQUIDADA, ESTADOS_AUSENCIA.RECHAZADA],
  [ESTADOS_AUSENCIA.RECHAZADA]: [ESTADOS_AUSENCIA.PENDIENTE],
  [ESTADOS_AUSENCIA.LIQUIDADA]: [],
}, { label: 'Licencia / Ausencia' });

/**
 * Licencias/ausencias y ART (pólizas y siniestros), extraído de
 * NominaService: primitivas puras de ABM sobre sus repos; las reglas que
 * cruzan con otros dominios (saldos por asignación, conteo de días
 * hábiles) vuelven al host por `this.host`.
 */
export class NominaLicenciasArtService {
  constructor(host) {
    this.host = host;
    this.empleadoRepo = host.empleadoRepo;
    this.licenciaRepo = host.licenciaRepo;
    this.polizaArtRepo = host.polizaArtRepo;
    this.siniestroRepo = host.siniestroRepo;
    this.domainBus = host.domainBus;
    this.registerSubscribers = host.registerSubscribers;
  }

  listLicencias({ empleado_id, periodo, tipo, estado } = {}) {
    const qb = this.licenciaRepo.query('lic')
      .select('lic.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido', 'e.sector', 'e.convenio_cct_id', 'cv.modo_dias_licencia as convenio_modo_dias')
      .innerJoin('empleados', 'e', 'e.id', 'lic.empleado_id')
      .leftJoin('convenios_cct', 'cv', 'cv.id', 'e.convenio_cct_id')
      .orderBy('lic.fecha_desde', 'DESC')
      .orderBy('lic.id', 'DESC');
    if (empleado_id) qb.where('lic.empleado_id', Number(empleado_id));
    if (periodo) qb.where('lic.periodo', String(periodo).trim());
    if (tipo) qb.where('lic.tipo', String(tipo).trim());
    if (estado) qb.where('lic.estado', String(estado).trim());
    return qb.all().map(r => ({
      ...r,
      empleado_nombre_completo: `${r.empleado_apellido || ''} ${r.empleado_nombre || ''}`.trim(),
    }));
  }

  /** Días corridos o hábiles según el convenio del empleado; sin convenio manda el tipo. */
  _cuentaDiasCorridos(empId, tipo) {
    const emp = empId ? this.empleadoRepo.findById(Number(empId)) : null;
    if (emp?.convenio_cct_id) {
      const conv = convenioCctRepo.findById(Number(emp.convenio_cct_id));
      if (conv?.modo_dias_licencia === 'corridos') return true;
      if (conv?.modo_dias_licencia === 'habiles') return false;
    }
    return true;
  }

  _assertSinSolapamientoLicencia(empId, fechaDesde, fechaHasta, excludeId = null) {
    if (!fechaDesde || !fechaHasta) return;
    if (fechaHasta < fechaDesde) {
      throw new Error('La fecha hasta no puede ser anterior a la fecha desde.');
    }
    const existentes = this.licenciaRepo.query()
      .where('empleado_id', Number(empId))
      .all()
      .filter((l) => Number(l.id) !== Number(excludeId) && l.estado !== ESTADOS_AUSENCIA.RECHAZADA);
    for (const lic of existentes) {
      const d = String(lic.fecha_desde || '').slice(0, 10);
      const h = String(lic.fecha_hasta || lic.fecha_desde || '').slice(0, 10);
      if (d <= fechaHasta && h >= fechaDesde) {
        throw new Error(`El empleado ya tiene una licencia/ausencia (${lic.tipo}: ${d} a ${h}) que se superpone.`);
      }
    }
  }

  _assertSaldoLicenciaDisponible(empId, tipo, anio, diasSolicitados, excludeLicId = null) {
    const asigs = this.host.listAsignacionesLicencia({ empleado_id: empId, anio, excludeLicId });
    const match = asigs.find((a) => a.tipo === tipo);
    if (!match) return; // Si no tiene asignación configurada para ese tipo/año, no bloquea
    if (Number(diasSolicitados || 0) > Number(match.saldo_disponible || 0)) {
      throw new Error(`Saldo insuficiente para ${tipo} (${anio}): disponible ${match.saldo_disponible} días, solicitados ${diasSolicitados}.`);
    }
  }

  createLicencia(b = {}, user = null) {
    const empId = Number(b.empleado_id || 0);
    if (!empId) throw new Error('Debe seleccionar un empleado');
    const fechaDesde = String(b.fecha_desde || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const fechaHasta = String(b.fecha_hasta || fechaDesde).slice(0, 10);
    const periodo = String(b.periodo || fechaDesde.slice(0, 7)).trim();
    const tipo = b.tipo || TIPOS_AUSENCIA.VACACIONES;
    const estado = b.estado || ESTADOS_AUSENCIA.PENDIENTE;
    const dias = b.dias !== undefined && b.dias !== ''
      ? Math.max(0, Math.round(Number(b.dias)))
      : this.host.contarDiasHabilesSinFeriados(fechaDesde, fechaHasta, { incluirFinesDeSemana: this._cuentaDiasCorridos(empId, tipo) });

    this._assertSinSolapamientoLicencia(empId, fechaDesde, fechaHasta);
    if (estado === ESTADOS_AUSENCIA.APROBADA) {
      this._assertSaldoLicenciaDisponible(empId, tipo, Number(fechaDesde.slice(0, 4)), dias);
    }

    const payload = {
      empleado_id: empId,
      tipo,
      periodo,
      fecha_desde: fechaDesde,
      fecha_hasta: fechaHasta,
      dias,
      con_goce: b.con_goce === undefined ? (tipo === TIPOS_AUSENCIA.AUSENCIA_INJUSTIFICADA ? 0 : 1) : (Number(b.con_goce) ? 1 : 0),
      siniestro_id: this._validarSiniestroParaLicencia(b.siniestro_id, empId),
      certificado_vencimiento: String(b.certificado_vencimiento || '').trim().slice(0, 10),
      certificado_numero: String(b.certificado_numero || '').trim(),
      institucion_medica: String(b.institucion_medica || '').trim(),
      fecha_alta_medica: String(b.fecha_alta_medica || '').slice(0, 10),
      numero_siniestro_art: String(b.numero_siniestro_art || '').trim(),
      reintegro_art: b.reintegro_art !== undefined ? (Number(b.reintegro_art) ? 1 : 0) : 0,
      paga_art: b.paga_art !== undefined ? (Number(b.paga_art) ? 1 : 0) : (TIPOS_ART.has(tipo) ? 1 : 0),
      estado,
      observaciones: String(b.observaciones || '').trim(),
    };
    this.licenciaRepo.validate(payload);
    const licenciaId = this.licenciaRepo.create(payload, user);
    this.registerSubscribers?.();
    this.domainBus.emit('licencia.solicitada', {
      licencia: this.licenciaRepo.findById(licenciaId) || { id: licenciaId, ...payload },
      user,
    });
    return licenciaId;
  }

  updateLicencia(id, b = {}, user = null) {
    const ex = this.licenciaRepo.findById(Number(id));
    if (!ex) return false;
    const patch = {};
    if (b.tipo !== undefined) patch.tipo = b.tipo;
    if (b.fecha_desde !== undefined) patch.fecha_desde = String(b.fecha_desde || '').slice(0, 10);
    if (b.fecha_hasta !== undefined) patch.fecha_hasta = String(b.fecha_hasta || '').slice(0, 10);
    if (b.periodo !== undefined) patch.periodo = String(b.periodo || '').trim();
    else if (patch.fecha_desde) patch.periodo = patch.fecha_desde.slice(0, 7);
    if (b.dias !== undefined) patch.dias = Math.max(0, Math.round(Number(b.dias || 0)));
    if (b.con_goce !== undefined) patch.con_goce = Number(b.con_goce) ? 1 : 0;
    if (b.siniestro_id !== undefined) patch.siniestro_id = this._validarSiniestroParaLicencia(b.siniestro_id, ex.empleado_id);
    if (b.certificado_vencimiento !== undefined) patch.certificado_vencimiento = String(b.certificado_vencimiento || '').trim().slice(0, 10);
    if (b.certificado_numero !== undefined) patch.certificado_numero = String(b.certificado_numero || '').trim();
    if (b.institucion_medica !== undefined) patch.institucion_medica = String(b.institucion_medica || '').trim();
    if (b.fecha_alta_medica !== undefined) patch.fecha_alta_medica = String(b.fecha_alta_medica || '').slice(0, 10);
    if (b.numero_siniestro_art !== undefined) patch.numero_siniestro_art = String(b.numero_siniestro_art || '').trim();
    if (b.reintegro_art !== undefined) patch.reintegro_art = Number(b.reintegro_art) ? 1 : 0;
    if (b.paga_art !== undefined) patch.paga_art = Number(b.paga_art) ? 1 : 0;
    if (b.estado !== undefined && b.estado !== ex.estado) {
      LICENCIA_SM.assertTransition(ex.estado, b.estado);
      patch.estado = b.estado;
    }
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();

    const nextDesde = patch.fecha_desde || ex.fecha_desde;
    const nextHasta = patch.fecha_hasta || ex.fecha_hasta || nextDesde;
    const nextEstado = patch.estado || ex.estado;
    const nextTipo = patch.tipo || ex.tipo;
    const nextDias = patch.dias !== undefined ? patch.dias : ex.dias;

    if (nextEstado !== ESTADOS_AUSENCIA.RECHAZADA) {
      this._assertSinSolapamientoLicencia(ex.empleado_id, nextDesde, nextHasta, ex.id);
    }
    if (nextEstado === ESTADOS_AUSENCIA.APROBADA && ex.estado !== ESTADOS_AUSENCIA.APROBADA) {
      this._assertSaldoLicenciaDisponible(ex.empleado_id, nextTipo, Number(String(nextDesde).slice(0, 4)), nextDias, ex.id);
    }

    this.licenciaRepo.validate(patch, { partial: true });
    return this.licenciaRepo.update(Number(id), patch, user);
  }

  cambiarEstadoLicencia(id, nuevoEstado, user = null) {
    return this.updateLicencia(id, { estado: nuevoEstado }, user);
  }

  deleteLicencia(id) {
    return this.licenciaRepo.delete(Number(id));
  }

  _validarSiniestroParaLicencia(siniestroId, empleadoId) {
    if (siniestroId === undefined || siniestroId === null || siniestroId === '') return null;
    const sin = this.siniestroRepo.findById(Number(siniestroId));
    if (!sin) throw new Error('El siniestro indicado no existe.');
    if (Number(sin.empleado_id) !== Number(empleadoId)) throw new Error('El siniestro pertenece a otro empleado.');
    return Number(sin.id);
  }

  // ── ART: pólizas y siniestros ─────────────────────────────────────────────

  listPolizasArt() {
    return this.polizaArtRepo.query().orderBy('vigencia_desde', 'DESC').orderBy('id', 'DESC').all();
  }

  _payloadPolizaArt(b = {}, fallback = {}) {
    const nombreVal = (campo) => (b[campo] !== undefined ? String(b[campo] || '').trim() : (fallback[campo] || ''));
    const numVal = (campo) => (b[campo] !== undefined ? Math.max(0, Number(b[campo]) || 0) : Number(fallback[campo] || 0));
    return {
      aseguradora: nombreVal('aseguradora'),
      numero_poliza: nombreVal('numero_poliza'),
      cuit: nombreVal('cuit'),
      cuota_fija: numVal('cuota_fija'),
      alicuota_variable_pct: numVal('alicuota_variable_pct'),
      vigencia_desde: nombreVal('vigencia_desde').slice(0, 10),
      vigencia_hasta: nombreVal('vigencia_hasta').slice(0, 10),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (fallback.activo ?? 1),
    };
  }

  _desactivarPolizasArtRestantes(activaId) {
    for (const p of this.polizaArtRepo.query().where('activo', 1).all()) {
      if (Number(p.id) !== Number(activaId)) this.polizaArtRepo.update(p.id, { activo: 0 });
    }
  }

  createPolizaArt(b = {}, user = null) {
    const payload = this._payloadPolizaArt(b);
    if (!payload.aseguradora) throw new Error('La aseguradora es obligatoria');
    this.polizaArtRepo.validate(payload);
    return this.polizaArtRepo.transaction(() => {
      const id = this.polizaArtRepo.create(payload, user);
      if (payload.activo) this._desactivarPolizasArtRestantes(id);
      return this.polizaArtRepo.findById(id);
    });
  }

  updatePolizaArt(id, b = {}, user = null) {
    const ex = this.polizaArtRepo.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadPolizaArt(b, ex);
    if (!payload.aseguradora) throw new Error('La aseguradora es obligatoria');
    this.polizaArtRepo.validate(payload, { partial: true });
    return this.polizaArtRepo.transaction(() => {
      this.polizaArtRepo.update(ex.id, payload, user);
      if (payload.activo) this._desactivarPolizasArtRestantes(ex.id);
      return this.polizaArtRepo.findById(ex.id);
    });
  }

  deletePolizaArt(id) {
    const ex = this.polizaArtRepo.findById(Number(id));
    if (!ex) return false;
    return this.polizaArtRepo.delete(ex.id);
  }

  listSiniestrosArt() {
    return this.siniestroRepo.query('s')
      .select('s.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido', 'lic.tipo as licencia_tipo', 'lic.fecha_desde as licencia_desde', 'lic.fecha_hasta as licencia_hasta')
      .innerJoin('empleados', 'e', 'e.id', 's.empleado_id')
      .leftJoin('empleado_licencias', 'lic', 'lic.id', 's.licencia_id')
      .orderBy('s.fecha_siniestro', 'DESC')
      .orderBy('s.id', 'DESC')
      .all()
      .map(s => ({ ...s, empleado_nombre_completo: `${s.empleado_apellido || ''} ${s.empleado_nombre || ''}`.trim() }));
  }

  _payloadSiniestroArt(b = {}, fallback = {}) {
    const empleadoId = b.empleado_id !== undefined ? Number(b.empleado_id || 0) : Number(fallback.empleado_id || 0);
    if (!empleadoId || !this.empleadoRepo.findById(empleadoId)) throw new Error('Debe seleccionar un empleado válido');
    let licenciaId = b.licencia_id !== undefined ? (b.licencia_id ? Number(b.licencia_id) : null) : (fallback.licencia_id ?? null);
    if (licenciaId) {
      const lic = this.licenciaRepo.findById(licenciaId);
      if (!lic) throw new Error('La licencia indicada no existe.');
      if (Number(lic.empleado_id) !== empleadoId) throw new Error('La licencia pertenece a otro empleado.');
    }
    return {
      empleado_id: empleadoId,
      licencia_id: licenciaId,
      fecha_siniestro: String(b.fecha_siniestro !== undefined ? b.fecha_siniestro : (fallback.fecha_siniestro || '')).trim().slice(0, 10),
      tipo: b.tipo !== undefined ? String(b.tipo || '').trim() : (fallback.tipo || 'Accidente de trabajo'),
      descripcion: b.descripcion !== undefined ? String(b.descripcion || '').trim() : (fallback.descripcion || ''),
      estado: b.estado !== undefined ? String(b.estado || '').trim() : (fallback.estado || 'Abierto'),
      fecha_alta_medica: String(b.fecha_alta_medica !== undefined ? b.fecha_alta_medica : (fallback.fecha_alta_medica || '')).trim().slice(0, 10),
      observaciones: b.observaciones !== undefined ? String(b.observaciones || '').trim() : (fallback.observaciones || ''),
    };
  }

  _vincularLicenciaSiniestro(siniestro, user = null) {
    if (!siniestro?.licencia_id) return;
    this.licenciaRepo.update(Number(siniestro.licencia_id), { siniestro_id: Number(siniestro.id), paga_art: 1 }, user);
  }

  createSiniestroArt(b = {}, user = null) {
    const payload = this._payloadSiniestroArt(b);
    if (!payload.fecha_siniestro) throw new Error('La fecha del siniestro es obligatoria');
    this.siniestroRepo.validate(payload);
    return this.siniestroRepo.transaction(() => {
      const id = this.siniestroRepo.create(payload, user);
      const creado = this.siniestroRepo.findById(id);
      this._vincularLicenciaSiniestro(creado, user);
      return creado;
    });
  }

  updateSiniestroArt(id, b = {}, user = null) {
    const ex = this.siniestroRepo.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadSiniestroArt(b, ex);
    if (!payload.fecha_siniestro) throw new Error('La fecha del siniestro es obligatoria');
    this.siniestroRepo.validate(payload, { partial: true });
    return this.siniestroRepo.transaction(() => {
      this.siniestroRepo.update(ex.id, payload, user);
      const actualizado = this.siniestroRepo.findById(ex.id);
      this._vincularLicenciaSiniestro(actualizado, user);
      return actualizado;
    });
  }

  deleteSiniestroArt(id) {
    const ex = this.siniestroRepo.findById(Number(id));
    if (!ex) return false;
    return this.siniestroRepo.transaction(() => {
      for (const lic of this.licenciaRepo.query().where('siniestro_id', ex.id).all()) {
        this.licenciaRepo.update(lic.id, { siniestro_id: null, paga_art: 0 });
      }
      return this.siniestroRepo.delete(ex.id);
    });
  }
}
