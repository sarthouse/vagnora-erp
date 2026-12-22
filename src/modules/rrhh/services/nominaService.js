import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  createStateMachine,
  ESTADOS_NOMINA,
  ESTADOS_PAGO,
  ESTADOS_AUSENCIA,
  ESTADOS_CONTRATO,
  TIPOS_CONTRATO_LCT,
  TIPOS_FERIADO,
  TIPOS_ENTRADA_TRABAJO,
  ESTADOS_ENTRADA_TRABAJO,
  TIPOS_PLAN_CUENTA,
  NATURALEZAS_CUENTA,
  TIPOS_AUSENCIA, ESTADOS_ANTICIPO, TIPOS_CONCEPTO_NOMINA, ORIGENES_FICHAJE, TIPOS_FICHAJE
} from '../../../core/stateMachine.js';
import { hashPassword, verifyPassword } from '../../base/services/authService.js';
import { domainBus } from '../../../core/eventBus.js';
import { soloDigitosDocumento, esCuitCuilValido, formatearCuitCuil, parseMontoAr } from '../../../../public/lib/ssotConstants.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { MODELS } from '../../../db/models.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { getEmpresaConfig, getNextNumeroDocumento } from '../../base/services/configService.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
import { defaultCctService, convenioCctRepo } from './cctService.js';
import { lazyLoader } from '../../../core/lazyLoader.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

// Import perezoso: firmaService es de Proyectos y Proyectos ya depende de
// RRHH (CCT); el estático cerraba un ciclo proyectos <-> rrhh.
const cargarFirma = lazyLoader(() => import('../../proyectos/services/firmaService.js'));

/**
 * Cálculo puro de Liquidación Final (helper testeable sin DB).
 * Criterio: SAC proporcional = mejor remuneración del semestre × días
 * trabajados del semestre / 182,5. Vacaciones: días devengados en el año
 * según antigüedad (14/21/28/35 días) menos gozadas, valorizadas a
 * sueldo/30, más SAC proporcional sobre ese monto. Solo despido sin
 * causa: indemnización art. 245 (1 mes por año, fracción > 3 meses
 * cuenta como año) y preaviso (1 mes, 2 meses desde 5 años), cada uno
 * con su SAC proporcional. Renuncia/despido con causa: sin indemnización.
 */
export function calcularLiquidacionFinal({
  sueldoBasico = 0, mejorRemuneracion = null, fechaIngreso = '', fechaEgreso = '',
  motivoEgreso = 'renuncia', diasVacacionesGozadas = 0, diasVacacionesAnteriores = 0,
  preavisoTrabajado = false, topeIndemnizatorio = null, aplicarVizzoti = false,
} = {}) {
  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const parseFecha = (v) => {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]) } : null;
  };
  const aFecha = (f) => new Date(Date.UTC(f.anio, f.mes - 1, f.dia));
  const sueldo = Math.max(0, Number(sueldoBasico || 0));
  const mejorRem = Math.max(0, Number(mejorRemuneracion ?? sueldo) || 0);
  const ingreso = parseFecha(fechaIngreso);
  const egreso = parseFecha(fechaEgreso) || parseFecha(new Date().toISOString().slice(0, 10));
  if (!egreso) throw new Error('La fecha de egreso es obligatoria para la liquidación final.');
  const motivo = ['renuncia', 'despido_sin_causa', 'despido_con_causa'].includes(motivoEgreso) ? motivoEgreso : 'renuncia';

  const diasTrabajadosMes = Math.min(30, egreso.dia);
  const inicioSemestre = { anio: egreso.anio, mes: egreso.mes <= 6 ? 1 : 7, dia: 1 };
  const desdeSemestre = ingreso && aFecha(ingreso) > aFecha(inicioSemestre) ? ingreso : inicioSemestre;
  const diasSemestre = Math.max(0, Math.round((aFecha(egreso) - aFecha(desdeSemestre)) / 86400000) + 1);
  const factorSac = diasSemestre / 182.5;
  const sacProporcional = r2(mejorRem * factorSac);

  const aniosDecimal = ingreso
    ? Math.max(0, (aFecha(egreso) - aFecha(ingreso)) / (365.25 * 86400000))
    : 0;
  const aniosCompletos = Math.floor(aniosDecimal);
  const aniosArt245 = aniosCompletos + ((aniosDecimal - aniosCompletos) > 0.25 ? 1 : 0);
  const diasVacAnuales = aniosCompletos >= 20 ? 35 : aniosCompletos >= 10 ? 28 : aniosCompletos >= 5 ? 21 : 14;
  const inicioAnio = { anio: egreso.anio, mes: 1, dia: 1 };
  const desdeAnio = ingreso && aFecha(ingreso) > aFecha(inicioAnio) ? ingreso : inicioAnio;
  const diasTrabajadosAnio = Math.max(0, Math.round((aFecha(egreso) - aFecha(desdeAnio)) / 86400000) + 1);
  const diasVacDevengados = r2((diasTrabajadosAnio / 365) * diasVacAnuales);
  const diasVacPendientes = r2(Math.max(0, diasVacDevengados - Math.max(0, Number(diasVacacionesGozadas || 0))));
  const diasVacAnteriores = Math.max(0, Number(diasVacacionesAnteriores) || 0);
  const vacacionesValor = r2((sueldo / 30) * (diasVacPendientes + diasVacAnteriores));
  const sacSobreVacaciones = r2(vacacionesValor * factorSac);

  const sinCausa = motivo === 'despido_sin_causa';
  // Base Art. 245: tope CCT opcional con piso Vizzoti del 67% de la mejor remuneración.
  const tope = topeIndemnizatorio === null || topeIndemnizatorio === undefined || topeIndemnizatorio === '' ? null : Math.max(0, Number(topeIndemnizatorio) || 0);
  let baseArt245 = mejorRem;
  if (tope !== null) baseArt245 = Math.min(mejorRem, tope);
  if (aplicarVizzoti && tope !== null) baseArt245 = Math.max(baseArt245, r2(mejorRem * 0.67));
  const indemnizacion = sinCausa ? r2(aniosArt245 * baseArt245) : 0;
  const mesesPreaviso = sinCausa && !preavisoTrabajado ? (aniosCompletos >= 5 ? 2 : 1) : 0;
  const preaviso = r2(mesesPreaviso * mejorRem);
  const sacSobrePreaviso = r2(preaviso * factorSac);

  // Integración del mes de despido: días faltantes hasta fin de mes (solo sin causa y sin preaviso trabajado).
  const diasEnMes = new Date(Date.UTC(egreso.anio, egreso.mes, 0)).getUTCDate();
  const diasIntegracion = sinCausa && !preavisoTrabajado && egreso.dia < diasEnMes ? diasEnMes - egreso.dia : 0;
  const integracionMesDespido = r2((mejorRem / 30) * diasIntegracion);
  const sacSobreIntegracion = r2(integracionMesDespido * factorSac);

  return {
    motivo_egreso: motivo,
    dias_trabajados_mes: diasTrabajadosMes,
    dias_trabajados_semestre: diasSemestre,
    sac_proporcional: sacProporcional,
    dias_vacaciones_devengados: diasVacDevengados,
    dias_vacaciones_pendientes: diasVacPendientes,
    vacaciones_no_gozadas: vacacionesValor,
    sac_sobre_vacaciones: sacSobreVacaciones,
    dias_vacaciones_anteriores: diasVacAnteriores,
    indemnizacion_antiguedad: indemnizacion,
    base_art245: r2(baseArt245),
    tope_art245_aplicado: tope !== null && baseArt245 < mejorRem,
    preaviso,
    sac_sobre_preaviso: sacSobrePreaviso,
    dias_integracion: diasIntegracion,
    integracion_mes_despido: integracionMesDespido,
    sac_sobre_integracion: sacSobreIntegracion,
    preaviso_trabajado: Boolean(preavisoTrabajado),
    total: r2(sacProporcional + vacacionesValor + sacSobreVacaciones + indemnizacion + preaviso + sacSobrePreaviso + integracionMesDespido + sacSobreIntegracion),
  };
}

export const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
export const licenciaRepo = new BaseRepository({ model: MODELS.empleado_licencias });
export const polizaArtRepo = new BaseRepository({ model: MODELS.art_polizas });
export const siniestroRepo = new BaseRepository({ model: MODELS.empleado_siniestros });

export const TIPOS_ART = new Set([TIPOS_AUSENCIA.ACCIDENTE_TRABAJO, TIPOS_AUSENCIA.ENFERMEDAD_PROFESIONAL]);
export const contratoRepo = new BaseRepository({ model: MODELS.empleado_contratos });
export const feriadoRepo = new BaseRepository({ model: MODELS.feriados });
export const asignacionLicenciaRepo = new BaseRepository({ model: MODELS.empleado_asignaciones_licencia });
export const entradaTrabajoRepo = new BaseRepository({ model: MODELS.nomina_entradas_trabajo });
export const conceptoRepo = new BaseRepository({ model: MODELS.nomina_conceptos });
export const liquidacionRepo = new BaseRepository({ model: MODELS.liquidaciones_sueldos });
export const reciboRepo = new BaseRepository({ model: MODELS.liquidacion_recibos });
export const reciboLineaRepo = new BaseRepository({ model: MODELS.liquidacion_recibo_lineas });
export const anticipoRepo = new BaseRepository({ model: MODELS.rrhh_anticipos });
export const comunicacionRepo = new BaseRepository({ model: MODELS.empleado_comunicaciones });
export const fichajeRepo = new BaseRepository({ model: MODELS.empleado_fichajes });
const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
const empresasRepo = new BaseRepository({ model: MODELS.empresas });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const contactoRepoEmp = new BaseRepository({ model: MODELS.contactos });
const usuarioRepoEmp = new BaseRepository({ model: MODELS.usuarios });

export const NOMINA_SM = createStateMachine({
  [ESTADOS_NOMINA.BORRADOR]: [ESTADOS_NOMINA.CONFIRMADA],
  [ESTADOS_NOMINA.CONFIRMADA]: [ESTADOS_NOMINA.ANULADA],
  [ESTADOS_NOMINA.ANULADA]: [],
}, { label: 'Liquidación de Sueldos' });

export const CONTRATO_SM = createStateMachine({
  [ESTADOS_CONTRATO.BORRADOR]: [ESTADOS_CONTRATO.VIGENTE, ESTADOS_CONTRATO.FINALIZADO],
  [ESTADOS_CONTRATO.VIGENTE]: [ESTADOS_CONTRATO.VENCIDO, ESTADOS_CONTRATO.FINALIZADO],
  [ESTADOS_CONTRATO.VENCIDO]: [ESTADOS_CONTRATO.FINALIZADO],
  [ESTADOS_CONTRATO.FINALIZADO]: [],
}, { label: 'Contrato Laboral' });

export const LICENCIA_SM = createStateMachine({
  [ESTADOS_AUSENCIA.PENDIENTE]: [ESTADOS_AUSENCIA.APROBADA, ESTADOS_AUSENCIA.RECHAZADA],
  [ESTADOS_AUSENCIA.APROBADA]: [ESTADOS_AUSENCIA.LIQUIDADA, ESTADOS_AUSENCIA.RECHAZADA],
  [ESTADOS_AUSENCIA.RECHAZADA]: [ESTADOS_AUSENCIA.PENDIENTE],
  [ESTADOS_AUSENCIA.LIQUIDADA]: [],
}, { label: 'Licencia / Ausencia' });

export const ENTRADA_TRABAJO_SM = createStateMachine({
  [ESTADOS_ENTRADA_TRABAJO.BORRADOR]: [ESTADOS_ENTRADA_TRABAJO.CONFIRMADA],
  [ESTADOS_ENTRADA_TRABAJO.CONFIRMADA]: [ESTADOS_ENTRADA_TRABAJO.LIQUIDADA, ESTADOS_ENTRADA_TRABAJO.BORRADOR],
  [ESTADOS_ENTRADA_TRABAJO.LIQUIDADA]: [],
}, { label: 'Entrada de Trabajo' });

function ensureCuenta(codigo, def) {
  const found = planCuentaRepo.query().where('codigo', codigo).get();
  if (found) return found;
  const id = planCuentaRepo.create({
    codigo,
    nombre: def.nombre,
    tipo: def.tipo,
    naturaleza: def.naturaleza,
    imputable: 1,
    activo: 1,
  });
  return planCuentaRepo.findById(id);
}

function formatCuil(raw) {
  const texto = String(raw || '').trim();
  if (!texto) return '';
  const digits = soloDigitosDocumento(texto);
  if (digits.length !== 11) throw new Error('El CUIL debe tener 11 dígitos');
  if (!esCuitCuilValido(digits)) throw new Error('El CUIL no es válido: revisá el número');
  return formatearCuitCuil(digits);
}

function normalizarCodigoAfip(raw, { pad = 3, defecto = '', nombre = 'El código' } = {}) {
  const texto = String(raw ?? '').trim();
  if (!texto) return defecto;
  const digits = soloDigitosDocumento(texto);
  if (!digits || digits.length > pad) throw new Error(`${nombre} debe ser un código numérico de hasta ${pad} dígitos`);
  return digits.padStart(pad, '0');
}

function validateCbu(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const digits = s.replace(/\D+/g, '');
  if (digits.length !== 22) {
    throw new Error('El CBU debe tener exactamente 22 dígitos.');
  }
  return digits;
}

// ── Parámetros Previsionales ──────────────────────────────────────────────────

/** Nunca exponer el hash del PIN de kiosco en respuestas de API. */
export function sinPinEmpleado(emp) {
  if (!emp) return emp;
  const { pin_hash, ...resto } = emp;
  void pin_hash;
  return resto;
}

function errorEstado(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizarHoraEsperada(valor) {
  const v = String(valor || '').trim();
  if (!v) return '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Error('La hora de entrada esperada debe tener formato HH:MM.');
  return v;
}

function minutosDeHora(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export class NominaService {
  /**
   * @param {object} [deps]
   */
  constructor({
    empleadoRepo: eRepo = empleadoRepo,
    licenciaRepo: lRepo = licenciaRepo,
    polizaArtRepo: pArtRepo = polizaArtRepo,
    siniestroRepo: sRepo = siniestroRepo,
    contratoRepo: ctRepo = contratoRepo,
    feriadoRepo: fRepo = feriadoRepo,
    asignacionLicenciaRepo: aRepo = asignacionLicenciaRepo,
    entradaTrabajoRepo: etRepo = entradaTrabajoRepo,
    conceptoRepo: cRepo = conceptoRepo,
    liquidacionRepo: liqRepo = liquidacionRepo,
    reciboRepo: rRepo = reciboRepo,
    reciboLineaRepo: rlRepo = reciboLineaRepo,
    anticipoRepo: aRepo2 = anticipoRepo,
    empresaRepo: empRepo = empresaRepo,
    empresasRepo: empsRepo = empresasRepo,
    planCuentaRepo: pcRepo = planCuentaRepo,
    asientoService = defaultAsientoService,
    bus = domainBus,
    registerSubscribers = registerDomainSubscribers,
  } = {}) {
    this.empleadoRepo = eRepo;
    this.licenciaRepo = lRepo;
    this.polizaArtRepo = pArtRepo;
    this.siniestroRepo = sRepo;
    this.contratoRepo = ctRepo;
    this.feriadoRepo = fRepo;
    this.asignacionLicenciaRepo = aRepo;
    this.entradaTrabajoRepo = etRepo;
    this.conceptoRepo = cRepo;
    this.liquidacionRepo = liqRepo;
    this.reciboRepo = rRepo;
    this.reciboLineaRepo = rlRepo;
    this.anticipoRepo = aRepo2;
    this.empresaRepo = empRepo;
    this.empresasRepo = empsRepo;
    this.planCuentaRepo = pcRepo;
    this.asientoService = asientoService;
    this.domainBus = bus;
    this.registerSubscribers = registerSubscribers;
  }

  getParametrosPrevisionales() {
  const emp = getEmpresaConfig() || {};
  return {
    nomina_base_min: Number(emp.nomina_base_min ?? 100000),
    nomina_base_max: Number(emp.nomina_base_max ?? 3200000),
    nomina_art_fija: Number(emp.nomina_art_fija ?? 1500),
    nomina_art_pct: Number(emp.nomina_art_pct ?? 2.5),
    nomina_scvo_monto: Number(emp.nomina_scvo_monto ?? 1200),
    nomina_ultimo_dep_periodo: emp.nomina_ultimo_dep_periodo || '',
    nomina_ultimo_dep_fecha: emp.nomina_ultimo_dep_fecha || '',
    nomina_ultimo_dep_banco: emp.nomina_ultimo_dep_banco || '',
    nomina_contrib_pct: Number(emp.nomina_contrib_pct ?? 24),
    nomina_prov_vac_dias: Number(emp.nomina_prov_vac_dias ?? 0),
  };
}

  updateParametrosPrevisionales(b = {}) {
  const patch = {};
  if (b.nomina_base_min !== undefined) patch.nomina_base_min = Math.max(0, Number(b.nomina_base_min || 0));
  if (b.nomina_base_max !== undefined) patch.nomina_base_max = Math.max(0, Number(b.nomina_base_max || 0));
  if (b.nomina_art_fija !== undefined) patch.nomina_art_fija = Math.max(0, Number(b.nomina_art_fija || 0));
  if (b.nomina_art_pct !== undefined) patch.nomina_art_pct = Math.max(0, Number(b.nomina_art_pct || 0));
  if (b.nomina_scvo_monto !== undefined) patch.nomina_scvo_monto = Math.max(0, Number(b.nomina_scvo_monto || 0));
  if (b.nomina_ultimo_dep_periodo !== undefined) patch.nomina_ultimo_dep_periodo = String(b.nomina_ultimo_dep_periodo || '').trim();
  if (b.nomina_ultimo_dep_fecha !== undefined) patch.nomina_ultimo_dep_fecha = String(b.nomina_ultimo_dep_fecha || '').trim();
  if (b.nomina_ultimo_dep_banco !== undefined) patch.nomina_ultimo_dep_banco = String(b.nomina_ultimo_dep_banco || '').trim();
  if (b.nomina_contrib_pct !== undefined) patch.nomina_contrib_pct = Math.max(0, Number(b.nomina_contrib_pct || 0));
  if (b.nomina_prov_vac_dias !== undefined) patch.nomina_prov_vac_dias = Math.max(0, Number(b.nomina_prov_vac_dias || 0));

  if (Object.keys(patch).length > 0) {
    const empId = Number(getActiveEmpresaId() || 1);
    if (this.empresasRepo.findById(empId)) {
      this.empresasRepo.update(empId, patch);
    }
    if (empId === 1 && this.empresaRepo.findById(1)) {
      this.empresaRepo.update(1, patch);
    }
  }
  return getParametrosPrevisionales();
}

// ── Conceptos ARCA LSD ────────────────────────────────────────────────────────

  listConceptos({ soloActivos = false } = {}) {
  const q = conceptoRepo.query().orderBy('codigo_interno', 'ASC');
  if (soloActivos) q.where('activo', 1);
  return q.all();
}

  createConcepto(b, user = null) {
  const payload = {
    codigo_interno: String(b.codigo_interno || '').trim().toUpperCase(),
    descripcion: String(b.descripcion || '').trim(),
    tipo: b.tipo || 'remunerativo',
    codigo_afip_lsd: String(b.codigo_afip_lsd || '110000').trim(),
    formula_tipo: b.formula_tipo || 'manual',
    valor_default: Number(b.valor_default || 0),
    aporta_sipa: b.aporta_sipa ? 1 : 0,
    aporta_inssjp: b.aporta_inssjp ? 1 : 0,
    aporta_os: b.aporta_os ? 1 : 0,
    aporta_fsr: b.aporta_fsr ? 1 : 0,
    aporta_lrt: b.aporta_lrt ? 1 : 0,
    base_sac: b.base_sac ? 1 : 0,
    cuenta_contable_id: b.cuenta_contable_id ? Number(b.cuenta_contable_id) : null,
    activo: b.activo === undefined ? 1 : (Number(b.activo) ? 1 : 0),
  };
  conceptoRepo.validate(payload);
  return conceptoRepo.create(payload, user);
}

  updateConcepto(id, b, user = null) {
  const ex = conceptoRepo.findById(id);
  if (!ex) return false;
  const patch = {};
  for (const k of ['codigo_interno', 'descripcion', 'tipo', 'codigo_afip_lsd', 'formula_tipo']) {
    if (b[k] !== undefined) patch[k] = String(b[k] || '').trim();
  }
  if (patch.codigo_interno) patch.codigo_interno = patch.codigo_interno.toUpperCase();
  if (b.valor_default !== undefined) patch.valor_default = Number(b.valor_default || 0);
  for (const boolKey of ['aporta_sipa', 'aporta_inssjp', 'aporta_os', 'aporta_fsr', 'aporta_lrt', 'base_sac', 'activo']) {
    if (b[boolKey] !== undefined) patch[boolKey] = Number(b[boolKey]) ? 1 : 0;
  }
  if (b.cuenta_contable_id !== undefined) patch.cuenta_contable_id = b.cuenta_contable_id ? Number(b.cuenta_contable_id) : null;
  conceptoRepo.validate(patch, { partial: true });
  return conceptoRepo.update(id, patch, user);
}

  deleteConcepto(id) {
  const usado = reciboLineaRepo.query().where('concepto_id', Number(id)).count() > 0;
  if (usado) {
    throw new Error('El concepto ya fue utilizado en recibos; desactivalo en lugar de eliminarlo.');
  }
  return conceptoRepo.delete(id);
}

// ── Empleados ─────────────────────────────────────────────────────────────────

  listEmpleados({ soloActivos = false, search = '' } = {}) {
  const q = empleadoRepo.query('e')
    .select('e.*', "COALESCE(pc.codigo || ' — ' || pc.nombre, '') as cuenta_nombre")
    .leftJoin('plan_cuentas', 'pc', 'pc.id', 'e.cuenta_sueldos_id')
    .orderBy('e.apellido', 'ASC')
    .orderBy('e.nombre', 'ASC')
    .orderBy('e.id', 'ASC');
  if (soloActivos) q.where('e.activo', 1);
  if (search) q.searchWhere(['e.apellido', 'e.nombre', 'e.legajo', 'e.cuil'], search);
  return q.all().map(sinPinEmpleado);
}

  _resolverNombresCct({ convenio_id = null, categoria_id = null } = {}) {
    return defaultCctService.nombresParaFk({ convenio_id, categoria_id });
  }

  _validarBasicoCct({ categoria_id, sueldo_basico, periodo }) {
    const v = defaultCctService.validarBasico({ categoria_id, sueldo_basico, periodo });
    if (!v.ok) throw new Error(v.mensaje);
  }

  _asegurarContactoEmpleado({ nombre = '', apellido = '', cuil = '', contactoId = null } = {}) {
    if (contactoId) {
      if (!contactoRepoEmp.findById(Number(contactoId))) throw new Error('El contacto seleccionado no existe.');
      return Number(contactoId);
    }
    const cuitDigits = String(cuil || '').replace(/\D/g, '');
    const nombreCompleto = `${apellido || ''} ${nombre || ''}`.trim();
    if (cuitDigits) {
      const match = contactoRepoEmp.query().select('id', 'cuit').all()
        .find(c => String(c.cuit || '').replace(/\D/g, '') === cuitDigits);
      if (match) return Number(match.id);
    }
    if (nombreCompleto) {
      const matchNom = contactoRepoEmp.query().select('id', 'nombre').all()
        .find(c => String(c.nombre || '').trim().toLowerCase() === nombreCompleto.toLowerCase());
      if (matchNom) return Number(matchNom.id);
    }
    return contactoRepoEmp.create({
      nombre: nombreCompleto,
      cuit: cuitDigits ? formatCuil(cuil) : '',
      tipo_documento: cuitDigits ? 'CUIL' : 'DNI',
      email: '',
      direccion: '',
    });
  }

  createEmpleado(b, user = null) {
  const payload = {
    legajo: String(b.legajo || '').trim() || getNextNumeroDocumento('legajo', null, { advance: true }).numero,
    cuil: formatCuil(b.cuil),
    nombre: String(b.nombre || '').trim(),
    apellido: String(b.apellido || '').trim(),
    fecha_ingreso: b.fecha_ingreso || new Date().toISOString().slice(0, 10),
    fecha_egreso: b.fecha_egreso || '',
    examen_medico_vto: String(b.examen_medico_vto || '').trim().slice(0, 10),
    vencimiento_contrato: String(b.vencimiento_contrato || '').trim().slice(0, 10),
    modalidad_contrato_afip: normalizarCodigoAfip(b.modalidad_contrato_afip, { pad: 3, defecto: '008', nombre: 'La modalidad de contratación' }),
    situacion_revista_afip: normalizarCodigoAfip(b.situacion_revista_afip, { pad: 2, defecto: '01', nombre: 'La situación de revista' }),
    condicion_afip: String(b.condicion_afip || '01').trim(),
    actividad_afip: String(b.actividad_afip || '049').trim(),
    obra_social_codigo: String(b.obra_social_codigo || '104309').trim(),
    convenio_cct_id: (b.convenio_cct_id || b.categoria_cct_id)
      ? this._resolverNombresCct({ convenio_id: b.convenio_cct_id, categoria_id: b.categoria_cct_id }).convenio_cct_id
      : null,
    categoria_cct_id: (b.convenio_cct_id || b.categoria_cct_id)
      ? this._resolverNombresCct({ convenio_id: b.convenio_cct_id, categoria_id: b.categoria_cct_id }).categoria_cct_id
      : null,
    puesto: String(b.puesto || '').trim(),
    sector: b.sector || 'Producción',
    obra_social_adherentes: Math.max(0, Math.round(Number(b.obra_social_adherentes || 0))),
    cbu: validateCbu(b.cbu),
    sueldo_basico: Math.max(0, parseMontoAr(b.sueldo_basico)),
    cuenta_sueldos_id: b.cuenta_sueldos_id ? Number(b.cuenta_sueldos_id) : null,
    pin_hash: b.pin ? hashPassword(String(b.pin)) : '',
    hora_entrada_esperada: normalizarHoraEsperada(b.hora_entrada_esperada),
    tolerancia_minutos: b.tolerancia_minutos !== undefined ? Math.max(0, Math.round(Number(b.tolerancia_minutos) || 0)) : 10,
    observaciones: String(b.observaciones || '').trim(),
    notas: String(b.notas || '').trim(),
    activo: b.activo === undefined ? 1 : (Number(b.activo) ? 1 : 0),
    contacto_id: this._asegurarContactoEmpleado({
      nombre: String(b.nombre || '').trim(),
      apellido: String(b.apellido || '').trim(),
      cuil: formatCuil(b.cuil),
      contactoId: b.contacto_id ? Number(b.contacto_id) : null,
    }),
    ...(b.custom_fields !== undefined ? { custom_fields: b.custom_fields } : {}),
  };
  if (payload.categoria_cct_id && payload.sueldo_basico > 0) {
    this._validarBasicoCct({
      categoria_id: payload.categoria_cct_id,
      sueldo_basico: payload.sueldo_basico,
      periodo: String(payload.fecha_ingreso || '').slice(0, 7),
    });
  }
  empleadoRepo.validate(payload);
  const empleadoId = empleadoRepo.create(payload, user);
  if (payload.contacto_id) {
    const contactoCreado = contactoRepoEmp.findById(payload.contacto_id);
    const emailContacto = String(contactoCreado?.email || '').trim().toLowerCase();
    if (emailContacto) {
      const usr = usuarioRepoEmp.query().select('id', 'contacto_id').all()
        .find(u => !u.contacto_id && u.email && String(u.email).trim().toLowerCase() === emailContacto);
      if (usr) usuarioRepoEmp.update(usr.id, { contacto_id: payload.contacto_id }, user);
    }
  }
  return empleadoId;
}

  updateEmpleado(id, b, user = null) {
  const ex = empleadoRepo.findById(id);
  if (!ex) return false;
  const patch = {};
  const strFields = [
    'legajo', 'nombre', 'apellido', 'fecha_ingreso', 'fecha_egreso', 'examen_medico_vto', 'vencimiento_contrato',
    'modalidad_contrato_afip', 'situacion_revista_afip', 'condicion_afip',
    'actividad_afip', 'obra_social_codigo',
    'puesto', 'sector', 'observaciones', 'notas',
  ];
  for (const k of strFields) {
    if (b[k] !== undefined) patch[k] = String(b[k] || '').trim();
  }
  if (b.cuil !== undefined) patch.cuil = formatCuil(b.cuil);
  if (b.cbu !== undefined) patch.cbu = validateCbu(b.cbu);
  if (b.obra_social_adherentes !== undefined) patch.obra_social_adherentes = Math.max(0, Math.round(Number(b.obra_social_adherentes || 0)));
  if (b.sueldo_basico !== undefined) patch.sueldo_basico = Math.max(0, parseMontoAr(b.sueldo_basico));
  if (b.modalidad_contrato_afip !== undefined) {
    patch.modalidad_contrato_afip = normalizarCodigoAfip(b.modalidad_contrato_afip, { pad: 3, nombre: 'La modalidad de contratación' });
  }
  if (b.situacion_revista_afip !== undefined) {
    patch.situacion_revista_afip = normalizarCodigoAfip(b.situacion_revista_afip, { pad: 2, nombre: 'La situación de revista' });
  }
  if (b.contacto_id !== undefined) {
    patch.contacto_id = b.contacto_id ? Number(b.contacto_id) : null;
    if (patch.contacto_id && !contactoRepoEmp.findById(patch.contacto_id)) {
      throw new Error('El contacto seleccionado no existe.');
    }
  } else if (!ex.contacto_id) {
    patch.contacto_id = this._asegurarContactoEmpleado({
      nombre: patch.nombre !== undefined ? patch.nombre : ex.nombre,
      apellido: patch.apellido !== undefined ? patch.apellido : ex.apellido,
      cuil: patch.cuil !== undefined ? patch.cuil : ex.cuil,
      contactoId: null,
    });
  }
  if (b.convenio_cct_id !== undefined || b.categoria_cct_id !== undefined) {
    const convFinal = b.convenio_cct_id !== undefined ? (b.convenio_cct_id ? Number(b.convenio_cct_id) : null) : (ex.convenio_cct_id || null);
    const catFinal = b.categoria_cct_id !== undefined ? (b.categoria_cct_id ? Number(b.categoria_cct_id) : null) : (ex.categoria_cct_id || null);
    const nombres = this._resolverNombresCct({ convenio_id: convFinal, categoria_id: catFinal });
    patch.convenio_cct_id = nombres.convenio_cct_id;
    patch.categoria_cct_id = nombres.categoria_cct_id;
  }
  {
    const catFinal = patch.categoria_cct_id !== undefined ? patch.categoria_cct_id : ex.categoria_cct_id;
    const sueldoFinal = patch.sueldo_basico !== undefined ? patch.sueldo_basico : ex.sueldo_basico;
    if (catFinal && Number(sueldoFinal || 0) > 0) {
      this._validarBasicoCct({
        categoria_id: catFinal,
        sueldo_basico: sueldoFinal,
        periodo: String(patch.fecha_ingreso || ex.fecha_ingreso || '').slice(0, 7),
      });
    }
  }
  if (b.pin !== undefined) {
    const pinTxt = String(b.pin || '').trim();
    if (pinTxt && pinTxt.length < 4) throw new Error('El PIN de fichaje debe tener al menos 4 caracteres.');
    patch.pin_hash = pinTxt ? hashPassword(pinTxt) : '';
  }
  if (b.hora_entrada_esperada !== undefined) patch.hora_entrada_esperada = normalizarHoraEsperada(b.hora_entrada_esperada);
  if (b.tolerancia_minutos !== undefined) patch.tolerancia_minutos = Math.max(0, Math.round(Number(b.tolerancia_minutos) || 0));
  if (b.cuenta_sueldos_id !== undefined) patch.cuenta_sueldos_id = b.cuenta_sueldos_id ? Number(b.cuenta_sueldos_id) : null;
  if (b.activo !== undefined) patch.activo = Number(b.activo) ? 1 : 0;
  if (b.custom_fields !== undefined) patch.custom_fields = b.custom_fields;
  empleadoRepo.validate(patch, { partial: true });
  return empleadoRepo.update(id, patch, user);
}

  darDeBajaEmpleado(id, b = {}, user = null) {
    const ex = empleadoRepo.findById(Number(id));
    if (!ex) return null;
    const motivos = ['renuncia', 'despido_sin_causa', 'despido_con_causa', 'mutuo_acuerdo', 'jubilacion', 'fallecimiento'];
    const motivo = String(b.motivo_baja || b.motivo || '').trim();
    if (motivo && !motivos.includes(motivo)) throw new Error(`Motivo de baja inválido: ${motivo}.`);
    const fechaBaja = String(b.fecha_baja || b.fecha_egreso || new Date().toISOString().slice(0, 10)).slice(0, 10);
    empleadoRepo.update(ex.id, {
      activo: 0,
      fecha_baja: fechaBaja,
      fecha_egreso: fechaBaja,
      motivo_baja: motivo,
      baja_por_liquidacion_id: null,
    }, user);
    return sinPinEmpleado(empleadoRepo.findById(ex.id));
  }

  reactivarEmpleado(id, user = null) {
    const ex = empleadoRepo.findById(Number(id));
    if (!ex) return null;
    empleadoRepo.update(ex.id, {
      activo: 1,
      fecha_baja: '',
      motivo_baja: '',
      baja_por_liquidacion_id: null,
    }, user);
    return sinPinEmpleado(empleadoRepo.findById(ex.id));
  }

  // ── Comunicaciones de egreso (telegramas / cartas documento) ─────────────

  listComunicacionesEmpleado(empleadoId) {
    const emp = empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    return comunicacionRepo.query().where('empleado_id', emp.id).orderBy('id', 'DESC').all();
  }

  createComunicacionEmpleado(empleadoId, b = {}, user = null) {
    const emp = empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    const tipos = ['telegrama_renuncia', 'cd_despido', 'cd_preaviso', 'cd_intimacion', 'apercibimiento', 'otro'];
    const tipo = String(b.tipo || 'otro');
    if (!tipos.includes(tipo)) throw new Error(`Tipo de comunicación inválido: ${tipo}.`);
    const direccion = String(b.direccion || 'recibido');
    if (!['recibido', 'enviado'].includes(direccion)) throw new Error(`Dirección inválida: ${direccion}.`);
    const proveedor = String(b.proveedor_postal || 'correo_argentino');
    if (!['correo_argentino', 'andreani', 'oca', 'otro'].includes(proveedor)) throw new Error(`Proveedor postal inválido: ${proveedor}.`);
    const corte = (v) => (v ? String(v).slice(0, 10) : '');
    const id = comunicacionRepo.create({
      empleado_id: emp.id,
      tipo,
      direccion,
      numero_pieza: String(b.numero_pieza || '').trim(),
      proveedor_postal: proveedor,
      fecha_envio: corte(b.fecha_envio),
      fecha_recepcion: corte(b.fecha_recepcion),
      fecha_efecto: corte(b.fecha_efecto),
      resumen: String(b.resumen || '').trim(),
      adjunto_nombre: String(b.adjunto_nombre || '').trim(),
      adjunto_path: String(b.adjunto_path || '').trim(),
      creado_en: new Date().toISOString(),
    }, user);
    return comunicacionRepo.findById(id);
  }

  updateComunicacionEmpleado(empleadoId, comunicacionId, b = {}, user = null) {
    const ex = comunicacionRepo.findById(Number(comunicacionId));
    if (!ex || Number(ex.empleado_id) !== Number(empleadoId)) return null;
    const corte = (v) => (v ? String(v).slice(0, 10) : '');
    const patch = {};
    if (b.tipo !== undefined) patch.tipo = b.tipo;
    if (b.direccion !== undefined) patch.direccion = b.direccion;
    if (b.numero_pieza !== undefined) patch.numero_pieza = String(b.numero_pieza || '').trim();
    if (b.proveedor_postal !== undefined) patch.proveedor_postal = b.proveedor_postal;
    if (b.fecha_envio !== undefined) patch.fecha_envio = corte(b.fecha_envio);
    if (b.fecha_recepcion !== undefined) patch.fecha_recepcion = corte(b.fecha_recepcion);
    if (b.fecha_efecto !== undefined) patch.fecha_efecto = corte(b.fecha_efecto);
    if (b.resumen !== undefined) patch.resumen = String(b.resumen || '').trim();
    if (b.adjunto_nombre !== undefined) patch.adjunto_nombre = String(b.adjunto_nombre || '').trim();
    if (b.adjunto_path !== undefined) patch.adjunto_path = String(b.adjunto_path || '').trim();
    comunicacionRepo.update(ex.id, patch, user);
    return comunicacionRepo.findById(ex.id);
  }

  deleteComunicacionEmpleado(empleadoId, comunicacionId) {
    const ex = comunicacionRepo.findById(Number(comunicacionId));
    if (!ex || Number(ex.empleado_id) !== Number(empleadoId)) return false;
    return comunicacionRepo.delete(ex.id);
  }

  completarChecklistEgreso(empleadoId, b = {}, user = null) {
    const ex = empleadoRepo.findById(Number(empleadoId));
    if (!ex) return null;
    const patch = {};
    if (b.fecha_baja_arca !== undefined) patch.fecha_baja_arca = b.fecha_baja_arca ? String(b.fecha_baja_arca).slice(0, 10) : '';
    if (b.constancia_baja_arca !== undefined) patch.constancia_baja_arca = String(b.constancia_baja_arca || '').trim();
    if (b.art80_entregado_en !== undefined) patch.art80_entregado_en = b.art80_entregado_en ? String(b.art80_entregado_en).slice(0, 10) : '';
    empleadoRepo.update(ex.id, patch, user);
    return sinPinEmpleado(empleadoRepo.findById(ex.id));
  }

  // ── Fichajes (§7b) ─────────────────────────────────────────────────────────

  estadoFichajes() {
    return { habilitado: featureEnabled('rrhh', 'fichajes') };
  }

  ficharEmpleado(empleadoId, b = {}, user = null) {
    const emp = empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    if (!this.estadoFichajes().habilitado) {
      throw new Error('El registro de fichajes está desactivado en la configuración de la empresa.');
    }
    if (Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) {
      throw new Error('El empleado está dado de baja: no puede fichar.');
    }
    const tipo = String(b.tipo || TIPOS_FICHAJE.ENTRADA);
    if (!Object.values(TIPOS_FICHAJE).includes(tipo)) throw new Error(`Tipo de fichaje inválido: ${tipo}.`);
    const fechaHora = String(b.fecha_hora || new Date().toISOString()).slice(0, 19);
    const id = fichajeRepo.create({
      empleado_id: emp.id,
      tipo,
      fecha_hora: fechaHora,
      origen: Object.values(ORIGENES_FICHAJE).includes(b.origen) ? b.origen : ORIGENES_FICHAJE.ADMIN,
      notas: String(b.notas || '').trim(),
      creado_en: new Date().toISOString(),
    }, user);
    return fichajeRepo.findById(id);
  }

  /** Horas trabajadas por día desde pares entrada→salida menos pausas. */
  calcularHorasPorDia(fichajes = []) {
    const ordenados = [...fichajes].sort((a, b2) => String(a.fecha_hora).localeCompare(String(b2.fecha_hora)));
    const porDia = new Map();
    let entrada = null;
    let pausaInicio = null;
    const tocar = (dia) => {
      if (!porDia.has(dia)) porDia.set(dia, { fecha: dia, minutos_trabajados: 0, minutos_pausa: 0, abierto: false });
      return porDia.get(dia);
    };
    for (const f of ordenados) {
      const dia = String(f.fecha_hora || '').slice(0, 10);
      if (!dia) continue;
      const t = new Date(f.fecha_hora).getTime();
      if (f.tipo === 'entrada') { entrada = t; tocar(dia).abierto = true; }
      else if (f.tipo === 'pausa_inicio') { pausaInicio = t; }
      else if (f.tipo === 'pausa_fin' && pausaInicio !== null) {
        tocar(dia).minutos_pausa += Math.max(0, Math.round((t - pausaInicio) / 60000));
        pausaInicio = null;
      } else if (f.tipo === 'salida' && entrada !== null) {
        const filaDia = tocar(dia);
        filaDia.minutos_trabajados += Math.max(0, Math.round((t - entrada) / 60000)) - filaDia.minutos_pausa;
        filaDia.abierto = false;
        entrada = null;
      }
    }
    return [...porDia.values()].map((r) => ({
      ...r,
      minutos_trabajados: Math.max(0, r.minutos_trabajados),
      horas_trabajadas: Math.round((Math.max(0, r.minutos_trabajados) / 60) * 100) / 100,
    })).sort((a, b2) => a.fecha.localeCompare(b2.fecha));
  }

  listFichajesEmpleado(empleadoId, { desde = null, hasta = null } = {}) {
    const emp = empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    const qb = fichajeRepo.query().where('empleado_id', emp.id).orderBy('fecha_hora', 'ASC');
    if (desde) qb.where('fecha_hora', '>=', `${String(desde).slice(0, 10)}T00:00:00`);
    if (hasta) qb.where('fecha_hora', '<=', `${String(hasta).slice(0, 10)}T23:59:59`);
    const fichajes = qb.all();
    return { empleado_id: emp.id, fichajes, resumen: this.calcularHorasPorDia(fichajes) };
  }

  /** Busca un empleado activo por legajo o por CUIL (solo dígitos). */
  _buscarEmpleadoPorIdentificador(identificador) {
    const ident = String(identificador || '').trim();
    if (!ident) return null;
    const digitos = ident.replace(/\D/g, '');
    return empleadoRepo.query().all().find((e) => String(e.legajo || '').trim() === ident
      || (digitos && String(e.cuil || '').replace(/\D/g, '') === digitos)) || null;
  }

  /**
   * Fichaje de kiosco: valida legajo/CUIL + PIN (scrypt, sin usuario ERP)
   * y registra entrada/salida con origen kiosco reutilizando ficharEmpleado.
   */
  ficharConPinKiosco(b = {}) {
    const emp = this._buscarEmpleadoPorIdentificador(b.identificador);
    if (!emp) throw errorEstado('No se encontró un empleado con ese legajo o CUIL.', 401);
    if (Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) {
      throw errorEstado('El empleado está dado de baja: no puede fichar.', 403);
    }
    if (!emp.pin_hash) throw errorEstado('El empleado no tiene PIN de fichaje configurado.', 401);
    if (!verifyPassword(String(b.pin || ''), emp.pin_hash)) {
      throw errorEstado('PIN incorrecto.', 401);
    }
    const tipo = String(b.tipo || TIPOS_FICHAJE.ENTRADA);
    return this.ficharEmpleado(emp.id, {
      tipo,
      fecha_hora: b.fecha_hora,
      origen: ORIGENES_FICHAJE.KIOSCO,
      notas: String(b.notas || '').trim(),
    }, null);
  }

  /**
   * Entrada automática al iniciar sesión (opt-in por empresa): ficha solo si
   * no hay una jornada abierta (entrada sin salida posterior, de cualquier
   * origen). Nunca bloquea el login: ante cualquier problema devuelve null.
   */
  ficharEntradaAutoLogin(empleadoId, user = null) {
    try {
      if (!this.estadoFichajes().habilitado) return null;
      const emp = empleadoRepo.findById(Number(empleadoId));
      if (!emp || Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) return null;
      const fichajes = fichajeRepo.query().where('empleado_id', emp.id).orderBy('fecha_hora', 'ASC').all();
      let abierta = false;
      for (const f of fichajes) {
        if (f.tipo === TIPOS_FICHAJE.ENTRADA) abierta = true;
        else if (f.tipo === TIPOS_FICHAJE.SALIDA) abierta = false;
      }
      if (abierta) return null;
      return this.ficharEmpleado(emp.id, {
        tipo: TIPOS_FICHAJE.ENTRADA,
        origen: ORIGENES_FICHAJE.LOGIN,
        notas: 'Automática al iniciar sesión',
      }, user);
    } catch {
      return null;
    }
  }

  /** Reporte de control horario agrupado por empleado y día, con llegada tarde. */
  getControlHorarioPeriodo({ periodo = '', desde = null, hasta = null, empleado_id = null } = {}) {
    let d = desde ? String(desde).slice(0, 10) : null;
    let h = hasta ? String(hasta).slice(0, 10) : null;
    const per = String(periodo || '').trim();
    if (!d && /^\d{4}-\d{2}$/.test(per)) {
      d = `${per}-01`;
      const ultimo = new Date(Date.UTC(Number(per.slice(0, 4)), Number(per.slice(5, 7)), 0)).getUTCDate();
      h = `${per}-${String(ultimo).padStart(2, '0')}`;
    }
    const qb = fichajeRepo.query().orderBy('fecha_hora', 'ASC');
    if (d) qb.where('fecha_hora', '>=', `${d}T00:00:00`);
    if (h) qb.where('fecha_hora', '<=', `${h}T23:59:59`);
    if (empleado_id) qb.where('empleado_id', Number(empleado_id));
    const fichajes = qb.all();
    const porEmpleado = new Map();
    for (const f of fichajes) {
      if (!porEmpleado.has(Number(f.empleado_id))) porEmpleado.set(Number(f.empleado_id), []);
      porEmpleado.get(Number(f.empleado_id)).push(f);
    }
    const filas = [];
    for (const [empId, lista] of porEmpleado.entries()) {
      const emp = empleadoRepo.findById(empId);
      if (!emp) continue;
      const resumenPorDia = new Map(this.calcularHorasPorDia(lista).map((r) => [r.fecha, r]));
      const entradasPorDia = new Map();
      const salidasPorDia = new Map();
      for (const f of lista) {
        const dia = String(f.fecha_hora || '').slice(0, 10);
        if (f.tipo === TIPOS_FICHAJE.ENTRADA && !entradasPorDia.has(dia)) entradasPorDia.set(dia, f.fecha_hora);
        if (f.tipo === TIPOS_FICHAJE.SALIDA) salidasPorDia.set(dia, f.fecha_hora);
      }
      const limiteMin = minutosDeHora(emp.hora_entrada_esperada);
      const tolerancia = Math.max(0, Number(emp.tolerancia_minutos ?? 10) || 0);
      for (const [fecha, resumen] of resumenPorDia.entries()) {
        const primeraEntrada = entradasPorDia.get(fecha) || '';
        const minutosEntrada = minutosDeHora(String(primeraEntrada).slice(11, 16));
        const minutosTarde = (limiteMin !== null && minutosEntrada !== null)
          ? Math.max(0, minutosEntrada - limiteMin - tolerancia)
          : 0;
        filas.push({
          empleado_id: emp.id,
          legajo: emp.legajo || '',
          empleado_nombre: `${emp.apellido || ''} ${emp.nombre || ''}`.trim(),
          fecha,
          primera_entrada: primeraEntrada ? String(primeraEntrada).slice(11, 16) : '',
          ultima_salida: salidasPorDia.has(fecha) ? String(salidasPorDia.get(fecha)).slice(11, 16) : '',
          minutos_pausa: resumen.minutos_pausa || 0,
          minutos_trabajados: resumen.minutos_trabajados || 0,
          horas_trabajadas: resumen.horas_trabajadas || 0,
          minutos_tarde: minutosTarde,
          llegada_tarde: minutosTarde > 0,
        });
      }
    }
    filas.sort((a, b2) => a.empleado_nombre.localeCompare(b2.empleado_nombre) || a.fecha.localeCompare(b2.fecha));
    return {
      desde: d || '', hasta: h || '', periodo: per,
      filas,
      totales: {
        dias: filas.length,
        minutos_tardanza: filas.reduce((s, f) => s + f.minutos_tarde, 0),
        llegadas_tarde: filas.filter((f) => f.llegada_tarde).length,
        horas_trabajadas: Math.round(filas.reduce((s, f) => s + Number(f.horas_trabajadas || 0), 0) * 100) / 100,
      },
    };
  }

  deleteEmpleado(id) {
  const usado = reciboRepo.query().where('empleado_id', Number(id)).count() > 0;
  if (usado) {
    throw new Error('El empleado tiene recibos asociados; desactivalo en lugar de eliminarlo.');
  }
  return empleadoRepo.delete(id);
}

  getEmpleadoDetalle(id) {
  const emp = this.empleadoRepo.findById(Number(id));
  if (!emp) return null;
  const licencias = this.licenciaRepo.where('empleado_id', emp.id).orderBy('fecha_desde', 'DESC').orderBy('id', 'DESC').all();
  const recibos = this.reciboRepo.query('r')
    .select('r.*', 'l.numero as liquidacion_numero', 'l.periodo', 'l.tipo_liquidacion', 'l.fecha_liquidacion', 'l.fecha_pago', 'l.estado as liquidacion_estado')
    .innerJoin('liquidaciones_sueldos', 'l', 'l.id', 'r.liquidacion_id')
    .where('r.empleado_id', emp.id)
    .orderBy('l.periodo', 'DESC')
    .orderBy('r.id', 'DESC')
    .all();
  const contratos = this.listContratos({ empleado_id: emp.id });
  const asignaciones_licencia = this.listAsignacionesLicencia({ empleado_id: emp.id });
  const entradas_trabajo = this.listEntradasTrabajo({ empleado_id: emp.id });
  const comunicaciones = comunicacionRepo.query().where('empleado_id', emp.id).orderBy('id', 'DESC').all();
  return { empleado: sinPinEmpleado(emp), licencias, recibos, contratos, asignaciones_licencia, entradas_trabajo, comunicaciones };
}

  listLicencias({ empleado_id, periodo, tipo, estado } = {}) {
  const qb = licenciaRepo.query('lic')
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
    const asigs = this.listAsignacionesLicencia({ empleado_id: empId, anio, excludeLicId });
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
      : this.contarDiasHabilesSinFeriados(fechaDesde, fechaHasta, { incluirFinesDeSemana: this._cuentaDiasCorridos(empId, tipo) });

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
  return licenciaRepo.delete(Number(id));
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

// ── Motor de Cálculo de Recibos y Topes Previsionales ─────────────────────────

  _topearBase(monto, minBase, maxBase) {
  if (!(monto > 0)) return 0;
  const low = Math.max(0, Number(minBase || 0));
  const high = Number(maxBase || 0) > 0 ? Number(maxBase) : Infinity;
  return Number(Math.min(high, Math.max(low, monto)).toFixed(2));
}

  _buildLineasCalculadas({ emp, diasTrabajados, conceptosByCode, manualLineas = [], params }) {
  const dias = Math.max(0, Math.min(30, Number(diasTrabajados ?? 30)));
  const basicoProp = Number(((Number(emp.sueldo_basico || 0) * dias) / 30).toFixed(2));
  const cMap = conceptosByCode;

  const lineas = [];
  const cBasico = cMap.get('BASICO');
  if (cBasico && basicoProp > 0) {
    lineas.push({
      concepto: cBasico,
      concepto_id: cBasico.id,
      codigo_afip_lsd: cBasico.codigo_afip_lsd,
      descripcion: cBasico.descripcion,
      cantidad: dias,
      base_calculo: Number(emp.sueldo_basico || 0),
      importe_haber: basicoProp,
      importe_descuento: 0,
      importe_contribucion: 0,
    });
  }

  // Novedades manuales (haberes / no rem / descuentos adicionales)
  for (const ml of manualLineas) {
    const conc = ml.concepto_id ? Array.from(cMap.values()).find(x => Number(x.id) === Number(ml.concepto_id)) : null;
    lineas.push({
      concepto: conc,
      concepto_id: conc?.id || null,
      codigo_afip_lsd: ml.codigo_afip_lsd || conc?.codigo_afip_lsd || '110000',
      descripcion: ml.descripcion || conc?.descripcion || 'Novedad',
      cantidad: Number(ml.cantidad ?? 1),
      base_calculo: Number(ml.base_calculo ?? 0),
      importe_haber: Number(ml.importe_haber || 0),
      importe_descuento: Number(ml.importe_descuento || 0),
      importe_contribucion: Number(ml.importe_contribucion || 0),
    });
  }

  // Calcular totales imponibles para F.931
  let totalRem = 0;
  let totalNoRem = 0;
  let sumSipa = 0;
  let sumInssjp = 0;
  let sumOs = 0;
  let sumLrt = 0;

  for (const l of lineas) {
    const h = Number(l.importe_haber || 0);
    if (!(h > 0)) continue;
    const tipo = l.concepto?.tipo || 'remunerativo';
    if (tipo === 'no_remunerativo') {
      totalNoRem += h;
      if (l.concepto?.aporta_os) sumOs += h;
      if (l.concepto?.aporta_lrt !== 0) sumLrt += h;
    } else if (tipo === 'remunerativo') {
      totalRem += h;
      if (l.concepto?.aporta_sipa !== 0) sumSipa += h;
      if (l.concepto?.aporta_inssjp !== 0) sumInssjp += h;
      if (l.concepto?.aporta_os !== 0) sumOs += h;
      if (l.concepto?.aporta_lrt !== 0) sumLrt += h;
    }
  }

  const base1 = this._topearBase(sumSipa, params.nomina_base_min, params.nomina_base_max);
  const base2 = Number(sumSipa.toFixed(2));
  const base3 = Number(sumInssjp.toFixed(2));
  const base4 = this._topearBase(sumOs, params.nomina_base_min, params.nomina_base_max);
  const base5 = this._topearBase(sumInssjp, params.nomina_base_min, params.nomina_base_max);
  const base8 = Number(sumOs.toFixed(2));
  const base9 = Number(sumLrt.toFixed(2));

  // Retenciones legales automáticas sobre bases topeadas
  const addRet = (code, base) => {
    const c = cMap.get(code);
    if (!c || Number(c.activo) === 0 || !(base > 0)) return;
    const pct = Number(c.valor_default || 0);
    const imp = Number(((base * pct) / 100).toFixed(2));
    if (imp > 0) {
      lineas.push({
        concepto: c,
        concepto_id: c.id,
        codigo_afip_lsd: c.codigo_afip_lsd,
        descripcion: c.descripcion,
        cantidad: pct,
        base_calculo: base,
        importe_haber: 0,
        importe_descuento: imp,
        importe_contribucion: 0,
      });
    }
  };
  addRet('JUBILACION', base1);
  addRet('PAMI', base5);
  addRet('OBRA_SOCIAL', base4);
  addRet('SINDICATO', totalRem);

  // Contribuciones patronales sobre bases sin tope máximo (Bases 2, 8 y 9)
  const addContrib = (code, base) => {
    const c = cMap.get(code);
    if (!c || Number(c.activo) === 0 || !(base > 0)) return;
    const pct = Number(c.valor_default || 0);
    const imp = Number(((base * pct) / 100).toFixed(2));
    if (imp > 0) {
      lineas.push({
        concepto: c,
        concepto_id: c.id,
        codigo_afip_lsd: c.codigo_afip_lsd,
        descripcion: c.descripcion,
        cantidad: pct,
        base_calculo: base,
        importe_haber: 0,
        importe_descuento: 0,
        importe_contribucion: imp,
      });
    }
  };
  addContrib('CONTRIB_SIPA', base2);
  addContrib('CONTRIB_OS', base8);

  const cArt = cMap.get('CONTRIB_ART');
  if (cArt && Number(cArt.activo) !== 0 && base9 > 0) {
    const artImp = Number((((base9 * Number(params.nomina_art_pct || 0)) / 100) + Number(params.nomina_art_fija || 0)).toFixed(2));
    if (artImp > 0) {
      lineas.push({
        concepto: cArt,
        concepto_id: cArt.id,
        codigo_afip_lsd: cArt.codigo_afip_lsd,
        descripcion: cArt.descripcion,
        cantidad: Number(params.nomina_art_pct || 0),
        base_calculo: base9,
        importe_haber: 0,
        importe_descuento: 0,
        importe_contribucion: artImp,
      });
    }
  }

  const cScvo = cMap.get('CONTRIB_SCVO');
  if (cScvo && Number(cScvo.activo) !== 0 && base9 > 0) {
    const scvoImp = Number(Number(params.nomina_scvo_monto || 0).toFixed(2));
    if (scvoImp > 0) {
      lineas.push({
        concepto: cScvo,
        concepto_id: cScvo.id,
        codigo_afip_lsd: cScvo.codigo_afip_lsd,
        descripcion: cScvo.descripcion,
        cantidad: 1,
        base_calculo: scvoImp,
        importe_haber: 0,
        importe_descuento: 0,
        importe_contribucion: scvoImp,
      });
    }
  }

  const totalDescuentos = Number(lineas.reduce((s, l) => s + Number(l.importe_descuento || 0), 0).toFixed(2));
  const totalContrib = Number(lineas.reduce((s, l) => s + Number(l.importe_contribucion || 0), 0).toFixed(2));
  const netoAPagar = Number((totalRem + totalNoRem - totalDescuentos).toFixed(2));

  return {
    dias_trabajados: dias,
    base_imponible_1: base1,
    base_imponible_2: base2,
    base_imponible_3: base3,
    base_imponible_4: base4,
    base_imponible_5: base5,
    base_imponible_6: 0,
    base_imponible_7: 0,
    base_imponible_8: base8,
    base_imponible_9: base9,
    total_remunerativo: Number(totalRem.toFixed(2)),
    total_no_remunerativo: Number(totalNoRem.toFixed(2)),
    total_descuentos: totalDescuentos,
    total_contribuciones: totalContrib,
    neto_a_pagar: netoAPagar,
    lineas,
  };
}

  _syncCabeceraTotales(liqId, user = null) {
  const recibos = reciboRepo.query().where('liquidacion_id', Number(liqId)).all();
  const tot = {
    total_remunerativo: 0,
    total_no_remunerativo: 0,
    total_descuentos: 0,
    total_contribuciones: 0,
    total_neto: 0,
  };
  for (const r of recibos) {
    tot.total_remunerativo += Number(r.total_remunerativo || 0);
    tot.total_no_remunerativo += Number(r.total_no_remunerativo || 0);
    tot.total_descuentos += Number(r.total_descuentos || 0);
    tot.total_contribuciones += Number(r.total_contribuciones || 0);
    tot.total_neto += Number(r.neto_a_pagar || 0);
  }
  for (const k of Object.keys(tot)) tot[k] = Number(tot[k].toFixed(2));
  liquidacionRepo.update(Number(liqId), tot, user);
  return tot;
}

// ── Liquidaciones y Recibos ───────────────────────────────────────────────────

  // ── Costo laboral y ausentismo (§11 fases 2 y 4) ───────────────────────────

  calcularCostoLaboralEmpleado(emp, periodo = '', params = null) {
    const p = params || getParametrosPrevisionales();
    const escalaCct = emp.categoria_cct_id
      ? defaultCctService.resolverEscala({ categoria_id: emp.categoria_cct_id, periodo })
      : null;
    const bruto = Math.max(Number(emp.sueldo_basico || 0), Number(escalaCct?.sueldo_basico || 0));
    const contribuciones = Number(((bruto * Number(p.nomina_contrib_pct ?? 24)) / 100).toFixed(2));
    const provSac = Number((bruto / 12).toFixed(2));
    let diasVacAnuales = Number(p.nomina_prov_vac_dias || 0);
    if (!(diasVacAnuales > 0)) {
      const finPeriodo = periodo ? new Date(`${periodo}-28T00:00:00Z`) : new Date();
      const ingreso = emp.fecha_ingreso ? new Date(`${String(emp.fecha_ingreso).slice(0, 10)}T00:00:00Z`) : null;
      const anios = ingreso ? Math.max(0, Math.floor((finPeriodo - ingreso) / (365.25 * 86400000))) : 0;
      diasVacAnuales = anios >= 20 ? 35 : anios >= 10 ? 28 : anios >= 5 ? 21 : 14;
    }
    const provVacaciones = Number(((bruto * diasVacAnuales) / 365).toFixed(2));
    return {
      empleado_id: emp.id,
      legajo: emp.legajo || '',
      empleado_nombre: `${emp.apellido || ''} ${emp.nombre || ''}`.trim(),
      bruto,
      contribuciones_patronales: contribuciones,
      provision_sac: provSac,
      provision_vacaciones: provVacaciones,
      dias_vacaciones_anuales: diasVacAnuales,
      costo_laboral_total: Number((bruto + contribuciones + provSac + provVacaciones).toFixed(2)),
    };
  }

  getCostoLaboralPeriodo(periodo = '') {
    const per = /^\d{4}-\d{2}$/.test(String(periodo || '')) ? String(periodo) : new Date().toISOString().slice(0, 7);
    const params = getParametrosPrevisionales();
    const empleados = this.empleadoRepo.query().where('activo', 1).orderBy('apellido', 'ASC').orderBy('nombre', 'ASC').all();
    const porEmpleado = empleados.map((emp) => this.calcularCostoLaboralEmpleado(emp, per, params));
    const totales = porEmpleado.reduce((acc, r) => ({
      bruto: acc.bruto + r.bruto,
      contribuciones_patronales: acc.contribuciones_patronales + r.contribuciones_patronales,
      provision_sac: acc.provision_sac + r.provision_sac,
      provision_vacaciones: acc.provision_vacaciones + r.provision_vacaciones,
      costo_laboral_total: acc.costo_laboral_total + r.costo_laboral_total,
    }), { bruto: 0, contribuciones_patronales: 0, provision_sac: 0, provision_vacaciones: 0, costo_laboral_total: 0 });
    for (const k of Object.keys(totales)) totales[k] = Number(totales[k].toFixed(2));
    return { periodo: per, contrib_pct: Number(params.nomina_contrib_pct ?? 24), por_empleado: porEmpleado, totales };
  }

  getAusentismoPeriodo(periodo = '') {
    const per = /^\d{4}-\d{2}$/.test(String(periodo || '')) ? String(periodo) : new Date().toISOString().slice(0, 7);
    const [anio, mes] = per.split('-').map(Number);
    const diasEnMes = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    let diasHabiles = 0;
    for (let d = 1; d <= diasEnMes; d++) {
      const dow = new Date(Date.UTC(anio, mes - 1, d)).getUTCDay();
      if (dow >= 1 && dow <= 5) diasHabiles++;
    }
    const empleados = this.empleadoRepo.query().orderBy('apellido', 'ASC').orderBy('nombre', 'ASC').all();
    const empPorId = new Map(empleados.map((e) => [Number(e.id), e]));
    const licencias = this.licenciaRepo.query().where('periodo', per).where('estado', ESTADOS_AUSENCIA.APROBADA).all();
    const entradasAus = this.entradaTrabajoRepo.query()
      .where('periodo', per)
      .where('tipo', TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA)
      .where('estado', ESTADOS_ENTRADA_TRABAJO.CONFIRMADA)
      .all();
    const porEmp = new Map();
    const fila = (empleadoId) => {
      const k = Number(empleadoId);
      if (!porEmp.has(k)) {
        const emp = empPorId.get(k) || {};
        porEmp.set(k, {
          empleado_id: k, legajo: emp.legajo || '',
          empleado_nombre: `${emp.apellido || ''} ${emp.nombre || ''}`.trim(),
          dias_justificados: 0, dias_sin_goce: 0, dias_injustificados: 0, licencias_por_tipo: {},
        });
      }
      return porEmp.get(k);
    };
    for (const lic of licencias) {
      const f = fila(lic.empleado_id);
      const diasLic = Number(lic.dias || 0);
      if (Number(lic.con_goce) === 0) f.dias_sin_goce += diasLic;
      else f.dias_justificados += diasLic;
      const tipo = String(lic.tipo || 'licencia');
      f.licencias_por_tipo[tipo] = (f.licencias_por_tipo[tipo] || 0) + diasLic;
    }
    for (const en of entradasAus) {
      fila(en.empleado_id).dias_injustificados += Number(en.cantidad || 0);
    }
    const por_empleado = [...porEmp.values()].map((f) => {
      const total = f.dias_justificados + f.dias_sin_goce + f.dias_injustificados;
      return {
        ...f,
        dias_justificados: Number(f.dias_justificados.toFixed(2)),
        dias_sin_goce: Number(f.dias_sin_goce.toFixed(2)),
        dias_injustificados: Number(f.dias_injustificados.toFixed(2)),
        total_dias_ausencia: Number(total.toFixed(2)),
        pct_ausentismo: diasHabiles > 0 ? Number(((total / diasHabiles) * 100).toFixed(2)) : 0,
      };
    }).sort((a, b) => b.total_dias_ausencia - a.total_dias_ausencia);
    const totales = por_empleado.reduce((acc, f) => ({
      dias_justificados: acc.dias_justificados + f.dias_justificados,
      dias_sin_goce: acc.dias_sin_goce + f.dias_sin_goce,
      dias_injustificados: acc.dias_injustificados + f.dias_injustificados,
    }), { dias_justificados: 0, dias_sin_goce: 0, dias_injustificados: 0 });
    const totalDias = totales.dias_justificados + totales.dias_sin_goce + totales.dias_injustificados;
    return {
      periodo: per,
      dias_habiles: diasHabiles,
      por_empleado,
      totales: {
        ...totales,
        total_dias_ausencia: Number(totalDias.toFixed(2)),
        pct_ausentismo: diasHabiles > 0 ? Number(((totalDias / diasHabiles) * 100).toFixed(2)) : 0,
      },
    };
  }

  /**
   * §11 Fase 4: alertas de ausentismo reiterado y vencimientos próximos
   * (alta médica, examen médico, contrato) reutilizando fichajes/licencias.
   */
  getAlertasAusentismo({ hoy = null, umbralFaltas = 3, diasVentana = 30, diasProximos = 7 } = {}) {
    const hoyIso = String(hoy || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const desde = new Date(`${hoyIso}T00:00:00Z`);
    desde.setUTCDate(desde.getUTCDate() - Number(diasVentana || 30));
    const desdeIso = desde.toISOString().slice(0, 10);
    const nombreDe = (emp) => (emp ? `${emp.apellido || ''} ${emp.nombre || ''}`.trim() : '');
    const alertas = [];

    // 1) Ausencias reiteradas: licencias injustificadas + entradas de ausencia en la ventana.
    const licenciasVentana = this.licenciaRepo.query()
      .where('fecha_desde', '>=', desdeIso)
      .where('fecha_desde', '<=', hoyIso)
      .all();
    const porEmpleadoAus = new Map();
    for (const lic of licenciasVentana) {
      if (lic.tipo !== TIPOS_AUSENCIA.AUSENCIA_INJUSTIFICADA) continue;
      porEmpleadoAus.set(lic.empleado_id, (porEmpleadoAus.get(lic.empleado_id) || 0) + Number(lic.dias || 0));
    }
    try {
      const entradasAus = this.entradaTrabajoRepo.query()
        .where('tipo', TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA)
        .where('estado', ESTADOS_ENTRADA_TRABAJO.CONFIRMADA)
        .all()
        .filter((en) => String(en.fecha || '').slice(0, 10) >= desdeIso && String(en.fecha || '').slice(0, 10) <= hoyIso);
      for (const en of entradasAus) {
        porEmpleadoAus.set(en.empleado_id, (porEmpleadoAus.get(en.empleado_id) || 0) + Number(en.cantidad || 0));
      }
    } catch { /* sin entradas legibles */ }
    for (const [empleadoId, dias] of porEmpleadoAus.entries()) {
      if (dias >= Number(umbralFaltas || 3)) {
        const emp = this.empleadoRepo.findById(Number(empleadoId));
        alertas.push({
          tipo: 'ausentismo_reiterado', empleado_id: Number(empleadoId),
          empleado_nombre: nombreDe(emp), legajo: emp?.legajo || '',
          detalle: `${dias} día(s) de ausencia injustificada en los últimos ${diasVentana} días.`,
          fecha: hoyIso, nivel: 'warn',
        });
      }
    }

    // 2) Alta médica vencida o próxima (≤ díasProximos) en licencias de salud/ART abiertas.
    const hastaAlta = new Date(`${hoyIso}T00:00:00Z`);
    hastaAlta.setUTCDate(hastaAlta.getUTCDate() + Number(diasProximos || 7));
    const hastaIso = hastaAlta.toISOString().slice(0, 10);
    for (const lic of this.licenciaRepo.query().where('fecha_alta_medica', '!=', '').all()) {
      if (['Rechazada'].includes(String(lic.estado || ''))) continue;
      const alta = String(lic.fecha_alta_medica || '').slice(0, 10);
      if (!alta || alta > hastaIso) continue;
      const emp = this.empleadoRepo.findById(Number(lic.empleado_id));
      alertas.push({
        tipo: 'alta_medica', empleado_id: Number(lic.empleado_id),
        empleado_nombre: nombreDe(emp), legajo: emp?.legajo || '',
        detalle: `Alta médica ${alta <= hoyIso ? 'vencida' : 'próxima'} (${alta})${lic.numero_siniestro_art ? ` · Siniestro ART ${lic.numero_siniestro_art}` : ''}.`,
        fecha: alta, nivel: alta <= hoyIso ? 'danger' : 'warn',
      });
    }

    // 3) Vencimientos de legajo: examen médico y contrato próximos (≤30 días) o vencidos.
    const hastaVto = new Date(`${hoyIso}T00:00:00Z`);
    hastaVto.setUTCDate(hastaVto.getUTCDate() + 30);
    const hastaVtoIso = hastaVto.toISOString().slice(0, 10);
    for (const emp of this.empleadoRepo.query().where('activo', 1).all()) {
      for (const [campo, etiqueta] of [['examen_medico_vto', 'Examen médico'], ['vencimiento_contrato', 'Contrato']]) {
        const fecha = String(emp[campo] || '').slice(0, 10);
        if (!fecha || fecha > hastaVtoIso) continue;
        alertas.push({
          tipo: campo === 'examen_medico_vto' ? 'examen_medico_vto' : 'contrato_vto',
          empleado_id: emp.id, empleado_nombre: nombreDe(emp), legajo: emp.legajo || '',
          detalle: `${etiqueta} ${fecha <= hoyIso ? 'vencido' : 'próximo'} (${fecha}).`,
          fecha, nivel: fecha <= hoyIso ? 'danger' : 'warn',
        });
      }
    }
    alertas.sort((a, b2) => String(a.fecha).localeCompare(String(b2.fecha)));
    return { hoy: hoyIso, umbral_faltas: Number(umbralFaltas || 3), dias_ventana: Number(diasVentana || 30), alertas };
  }

  // ── Anticipos de sueldo ────────────────────────────────────────────────────

  listAnticipos({ empleado_id = null, estado = null } = {}) {
    const qb = this.anticipoRepo.query('a')
      .select('a.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido')
      .innerJoin('empleados', 'e', 'e.id', 'a.empleado_id')
      .orderBy('a.fecha', 'DESC').orderBy('a.id', 'DESC');
    if (empleado_id) qb.where('a.empleado_id', Number(empleado_id));
    if (estado) qb.where('a.estado', String(estado));
    return qb.all().map((r) => ({
      ...r,
      empleado_nombre_completo: `${r.empleado_apellido || ''} ${r.empleado_nombre || ''}`.trim(),
    }));
  }

  createAnticipo(b = {}, user = null) {
    const empleadoId = Number(b.empleado_id || 0);
    if (!empleadoId || !this.empleadoRepo.findById(empleadoId)) throw new Error('El anticipo debe estar vinculado a un empleado válido.');
    const monto = Number(b.monto || 0);
    if (!(monto > 0)) throw new Error('El monto del anticipo debe ser mayor a cero.');
    const id = this.anticipoRepo.create({
      empleado_id: empleadoId,
      fecha: String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10),
      monto: Number(monto.toFixed(2)),
      motivo: String(b.motivo || '').trim(),
      estado: ESTADOS_ANTICIPO.PENDIENTE,
      liquidacion_id: null,
      creado_en: new Date().toISOString(),
    }, user);
    return this.anticipoRepo.findById(id);
  }

  updateAnticipo(id, b = {}, user = null) {
    const ex = this.anticipoRepo.findById(Number(id));
    if (!ex) return null;
    if (ex.estado === 'Descontado') throw new Error('Un anticipo ya descontado no se puede editar; anulá o reabrí su liquidación.');
    const patch = {};
    if (b.monto !== undefined) {
      const monto = Number(b.monto || 0);
      if (!(monto > 0)) throw new Error('El monto del anticipo debe ser mayor a cero.');
      patch.monto = Number(monto.toFixed(2));
    }
    if (b.fecha !== undefined) patch.fecha = String(b.fecha).slice(0, 10);
    if (b.motivo !== undefined) patch.motivo = String(b.motivo || '').trim();
    if (b.estado !== undefined) {
      if (![ESTADOS_ANTICIPO.PENDIENTE, ESTADOS_ANTICIPO.CANCELADO].includes(b.estado)) throw new Error('Estado de anticipo inválido; Descontado se marca desde la liquidación.');
      patch.estado = b.estado;
    }
    this.anticipoRepo.update(ex.id, patch, user);
    return this.anticipoRepo.findById(ex.id);
  }

  deleteAnticipo(id) {
    const ex = this.anticipoRepo.findById(Number(id));
    if (!ex) return false;
    if (ex.estado === 'Descontado') throw new Error('Un anticipo ya descontado no se puede eliminar; anulá o reabrí su liquidación.');
    return this.anticipoRepo.delete(ex.id);
  }

  _anticiposPendientesDe(empleadoId) {
    return this.anticipoRepo.query().where('empleado_id', Number(empleadoId)).where('estado', ESTADOS_ANTICIPO.PENDIENTE).orderBy('fecha', 'ASC').orderBy('id', 'ASC').all();
  }

  _conceptoAnticipo() {
    let conc = conceptoRepo.query().where('codigo_interno', 'ANTICIPO').get();
    if (!conc) {
      const id = conceptoRepo.create({
        codigo_interno: 'ANTICIPO', descripcion: 'Anticipo de sueldo',
        tipo: TIPOS_CONCEPTO_NOMINA.DESCUENTO_RETENCION, codigo_afip_lsd: '819999',
        formula_tipo: 'manual', valor_default: 0,
        aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1,
      });
      conc = conceptoRepo.findById(id);
    }
    return conc;
  }

  _revertirAnticiposDeLiquidacion(liquidacionId) {
    for (const a of this.anticipoRepo.query().where('liquidacion_id', Number(liquidacionId)).where('estado', 'Descontado').all()) {
      this.anticipoRepo.update(a.id, { estado: ESTADOS_ANTICIPO.PENDIENTE, liquidacion_id: null });
    }
  }

  // ── Firma de recibos ───────────────────────────────────────────────────────

  async solicitarFirmaRecibo(reciboId, user = null) {
    const rec = this.reciboRepo.findById(Number(reciboId));
    if (!rec) throw new Error('Recibo no encontrado.');
    const emp = this.empleadoRepo.findById(Number(rec.empleado_id));
    const nombreCompleto = emp ? `${emp.apellido || ''} ${emp.nombre || ''}`.trim() : '';
    const { defaultFirmaElectronicaService } = await cargarFirma();
    return defaultFirmaElectronicaService.crearEnlaceExterno({
      entidad_tipo: 'liquidacion_recibo',
      entidad_id: rec.liquidacion_id,
      contacto_id: emp?.contacto_id || null,
      firmante_nombre: nombreCompleto,
      firmante_dni: String(emp?.cuil || '').trim(),
      firmante_email: String(emp?.email || '').trim(),
    }, user);
  }

  estadoFirmaRecibo(reciboId) {
    // Sin importar firmaService (ciclo de módulos): alcanza la existencia
    // de una firma válida; la integridad se valida al timbrar el PDF.
    try {
      const rec = this.reciboRepo.findById(Number(reciboId));
      if (!rec) return 'Pendiente';
      const firmaRepoLocal = new BaseRepository({ model: MODELS.documento_firmas });
      const existe = firmaRepoLocal.query()
        .where('entidad_tipo', 'liquidacion_recibo')
        .where('entidad_id', Number(rec.liquidacion_id))
        .count() > 0;
      return existe ? 'Firmado' : 'Pendiente';
    } catch {
      return 'Pendiente';
    }
  }

  listLiquidaciones() {
  return liquidacionRepo.query()
    .orderBy('periodo', 'DESC')
    .orderBy('id', 'DESC')
    .all();
}

  getLiquidacionById(id) {
  const liquidacion = liquidacionRepo.findById(id);
  if (!liquidacion) return null;
  const recibos = reciboRepo.query('r')
    .select(
      'r.*',
      'e.legajo',
      'e.nombre as empleado_nombre',
      'e.apellido as empleado_apellido',
      'e.cuil',
      'e.fecha_ingreso',
      'e.modalidad_contrato_afip',
      'e.situacion_revista_afip',
      'e.condicion_afip',
      'e.actividad_afip',
      'e.obra_social_codigo',
      'e.convenio_cct_id',
      'e.categoria_cct_id',
      'e.puesto',
      'e.sector',
      'e.obra_social_adherentes',
      'e.cbu',
      'e.sueldo_basico',
      'e.cuenta_sueldos_id',
    )
    .innerJoin('empleados', 'e', 'e.id', 'r.empleado_id')
    .where('r.liquidacion_id', Number(id))
    .orderBy('e.apellido', 'ASC')
    .orderBy('e.nombre', 'ASC')
    .all();

  const reciboIds = recibos.map(r => r.id);
  const allLineas = reciboIds.length
    ? reciboLineaRepo.query('l')
        .select('l.*', 'c.codigo_interno', 'c.tipo as concepto_tipo')
        .leftJoin('nomina_conceptos', 'c', 'c.id', 'l.concepto_id')
        .whereIn('l.recibo_id', reciboIds)
        .orderBy('l.id', 'ASC')
        .all()
    : [];
  const lineasByRecibo = new Map();
  for (const l of allLineas) {
    if (!lineasByRecibo.has(l.recibo_id)) lineasByRecibo.set(l.recibo_id, []);
    lineasByRecibo.get(l.recibo_id).push(l);
  }
  for (const r of recibos) {
    const nombresCctRecibo = this._resolverNombresCct({ convenio_id: r.convenio_cct_id, categoria_id: r.categoria_cct_id });
    r.convenio_cct = nombresCctRecibo.convenio_cct;
    r.categoria_laboral = nombresCctRecibo.categoria_laboral;
    r.lineas = lineasByRecibo.get(r.id) || [];
    r.nombre_completo = [r.empleado_apellido, r.empleado_nombre].filter(Boolean).join(', ') || r.empleado_nombre;
    r.firma_estado = this.estadoFirmaRecibo(r.id);
  }
  return { liquidacion, recibos };
}

  createLiquidacion(b = {}, user = null) {
    const basicoCalculoFinal = (emp, bb) => Number(bb?.sueldo_basico || emp.sueldo_basico || 0);
  const periodo = String(b.periodo || new Date().toISOString().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(periodo)) {
    throw new Error('El período debe tener formato YYYY-MM.');
  }
  const fechaLiq = b.fecha_liquidacion || b.fecha || new Date().toISOString().slice(0, 10);
  const params = getParametrosPrevisionales();
  const conceptos = listConceptos();
  const conceptosByCode = new Map(conceptos.map(c => [c.codigo_interno, c]));

  return liquidacionRepo.transaction(() => {
    const count = liquidacionRepo.query().count();
    const numero = String(b.numero || `LIQ-${periodo.replace('-', '')}-${String(count + 1).padStart(3, '0')}`).trim();
    const payload = {
      numero,
      periodo,
      tipo_liquidacion: b.tipo_liquidacion || 'Mensual',
      fecha: fechaLiq,
      fecha_liquidacion: fechaLiq,
      fecha_pago: b.fecha_pago || fechaLiq,
      banco_deposito_aportes: String(b.banco_deposito_aportes || params.nomina_ultimo_dep_banco || '').trim(),
      fecha_egreso: b.tipo_liquidacion === 'Liquidación Final' ? String(b.fecha_egreso || '').slice(0, 10) : '',
      motivo_egreso: b.tipo_liquidacion === 'Liquidación Final' ? String(b.motivo_egreso || 'renuncia').trim() : '',
      estado: ESTADOS_NOMINA.BORRADOR,
      observaciones: String(b.observaciones || '').trim(),
    };
    liquidacionRepo.validate(payload);
    const liqId = liquidacionRepo.create(payload, user);

    let activos = empleadoRepo.query().where('activo', 1).orderBy('apellido', 'ASC').orderBy('nombre', 'ASC').all();
    if (Array.isArray(b.empleado_ids) && b.empleado_ids.length > 0) {
      const allowed = new Set(b.empleado_ids.map(Number).filter(Boolean));
      activos = activos.filter(e => allowed.has(Number(e.id)));
    }
    const novedadesPorEmp = new Map();
    if (Array.isArray(b.recibos)) {
      for (const r of b.recibos) {
        novedadesPorEmp.set(Number(r.empleado_id), r);
      }
    }

    const licenciasPeriodo = this.licenciaRepo.where('periodo', periodo).where('estado', ESTADOS_AUSENCIA.APROBADA).all();
    const licPorEmp = new Map();
    for (const lic of licenciasPeriodo) {
      const k = Number(lic.empleado_id);
      if (!licPorEmp.has(k)) licPorEmp.set(k, []);
      licPorEmp.get(k).push(lic);
    }

    const entradasPeriodo = (typeof this.entradaTrabajoRepo?.query === 'function')
      ? this.entradaTrabajoRepo.query().where('periodo', periodo).where('estado', ESTADOS_ENTRADA_TRABAJO.CONFIRMADA).all()
      : [];
    const entradasPorEmp = new Map();
    for (const ent of entradasPeriodo) {
      const k = Number(ent.empleado_id);
      if (!entradasPorEmp.has(k)) entradasPorEmp.set(k, []);
      entradasPorEmp.get(k).push(ent);
    }

    for (const emp of activos) {
      const nov = novedadesPorEmp.get(Number(emp.id));
      if (Array.isArray(b.recibos) && !nov) continue;

      const empLics = licPorEmp.get(Number(emp.id)) || [];
      const empEntradas = entradasPorEmp.get(Number(emp.id)) || [];
      const diasSinGoceLic = empLics
        .filter(l => Number(l.con_goce) === 0)
        .reduce((s, l) => s + Number(l.dias || 0), 0);
      const diasArtLic = empLics
        .filter(l => Number(l.paga_art) === 1)
        .reduce((s, l) => s + Number(l.dias || 0), 0);
      const diasAusEntradas = empEntradas
        .filter(en => en.tipo === TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA && !(Number(en.importe_override) > 0))
        .reduce((s, en) => s + Number(en.cantidad || 0), 0);
      const defaultDias = Math.max(0, 30 - diasSinGoceLic - diasAusEntradas - diasArtLic);

      const autoNovedades = this._buildNovedadesDesdeEntradas(emp, empEntradas, conceptosByCode);
      const anticiposPendientes = this._anticiposPendientesDe(emp.id);
      const lineasAnticipo = anticiposPendientes.length
        ? anticiposPendientes.map((a) => ({
            concepto_id: this._conceptoAnticipo()?.id || null,
            descripcion: `Anticipo de sueldo (${String(a.fecha || '').slice(0, 10)})`,
            cantidad: 1, importe_haber: 0, importe_descuento: Number(a.monto || 0),
          }))
        : [];
      let lineasFinales = [];
      let diasCalcFinal = null;
      if (payload.tipo_liquidacion === 'Liquidación Final') {
        const empCfgFinal = (() => { try { return getEmpresaConfig() || {}; } catch { return {}; } })();
        const mejorRemAuto = (() => {
          if (b.mejor_remuneracion) return Number(b.mejor_remuneracion);
          try {
            const filas = reciboRepo.query('r')
              .select('r.total_remunerativo', 'l.periodo AS periodo')
              .innerJoin('liquidaciones_sueldos', 'l', 'l.id', 'r.liquidacion_id')
              .where('r.empleado_id', emp.id)
              .where('l.estado', ESTADOS_NOMINA.CONFIRMADA)
              .orderBy('l.periodo', 'DESC')
              .limit(6)
              .all();
            const mejor = filas.reduce((mx, f) => Math.max(mx, Number(f.total_remunerativo || 0)), 0);
            return mejor > 0 ? mejor : undefined;
          } catch { return undefined; }
        })();
        const vacGozadasAuto = b.dias_vacaciones_gozadas !== undefined && b.dias_vacaciones_gozadas !== null && b.dias_vacaciones_gozadas !== ''
          ? Number(b.dias_vacaciones_gozadas) || 0
          : (() => {
              try {
                const anioEgreso = String(payload.fecha_egreso || `${periodo}-28`).slice(0, 4);
                return licenciaRepo.query()
                  .where('empleado_id', emp.id)
                  .where('tipo', TIPOS_AUSENCIA.VACACIONES)
                  .where('estado', 'Aprobada')
                  .all()
                  .filter(l => String(l.fecha_desde || '').slice(0, 4) === anioEgreso)
                  .reduce((s2, l) => s2 + Number(l.dias || 0), 0);
              } catch { return 0; }
            })();
        const lf = calcularLiquidacionFinal({
          sueldoBasico: basicoCalculoFinal(emp, b),
          mejorRemuneracion: mejorRemAuto,
          fechaIngreso: emp.fecha_ingreso || '',
          fechaEgreso: payload.fecha_egreso || `${periodo}-28`,
          motivoEgreso: payload.motivo_egreso || 'renuncia',
          diasVacacionesGozadas: vacGozadasAuto,
          diasVacacionesAnteriores: Number(b.dias_vacaciones_anteriores) || 0,
          preavisoTrabajado: b.preaviso_trabajado === true || b.preaviso_trabajado === 1 || b.preaviso_trabajado === '1',
          topeIndemnizatorio: empCfgFinal.rrhh_tope_indemnizatorio ?? null,
          aplicarVizzoti: Number(empCfgFinal.rrhh_aplicar_vizzoti) === 1,
        });
        diasCalcFinal = lf.dias_trabajados_mes;
        const lineaHaber = (descripcion, monto) => ({ descripcion, cantidad: 1, importe_haber: Number(monto || 0), importe_descuento: 0 });
        if (lf.sac_proporcional > 0) lineasFinales.push(lineaHaber('SAC proporcional', lf.sac_proporcional));
        if (lf.vacaciones_no_gozadas > 0) lineasFinales.push(lineaHaber('Vacaciones no gozadas proporcionales', lf.vacaciones_no_gozadas));
        if (lf.sac_sobre_vacaciones > 0) lineasFinales.push(lineaHaber('SAC sobre vacaciones', lf.sac_sobre_vacaciones));
        if (lf.indemnizacion_antiguedad > 0) lineasFinales.push(lineaHaber('Indemnización por antigüedad (art. 245)', lf.indemnizacion_antiguedad));
        if (lf.preaviso > 0) lineasFinales.push(lineaHaber('Preaviso', lf.preaviso));
        if (lf.sac_sobre_preaviso > 0) lineasFinales.push(lineaHaber('SAC sobre preaviso', lf.sac_sobre_preaviso));
        if (lf.integracion_mes_despido > 0) lineasFinales.push(lineaHaber('Integración mes de despido', lf.integracion_mes_despido));
        if (lf.sac_sobre_integracion > 0) lineasFinales.push(lineaHaber('SAC sobre integración mes de despido', lf.sac_sobre_integracion));
        // Las vacaciones de años anteriores ya van dentro de vacaciones_no_gozadas (mismo cálculo).
      }
      const manualLineas = [...autoNovedades, ...(nov?.novedades || []), ...lineasAnticipo, ...lineasFinales];

      const escalaCct = emp.categoria_cct_id
        ? defaultCctService.resolverEscala({ categoria_id: emp.categoria_cct_id, periodo })
        : null;
      const basicoEfectivo = Math.max(Number(emp.sueldo_basico || 0), Number(escalaCct?.sueldo_basico || 0));
      const empCalc = basicoEfectivo !== Number(emp.sueldo_basico || 0)
        ? { ...emp, sueldo_basico: basicoEfectivo }
        : emp;
      const calc = this._buildLineasCalculadas({
        emp: empCalc,
        diasTrabajados: nov?.dias_trabajados ?? diasCalcFinal ?? defaultDias,
        conceptosByCode,
        manualLineas,
        params,
      });

      const recId = reciboRepo.create({
        liquidacion_id: liqId,
        empleado_id: emp.id,
        dias_trabajados: calc.dias_trabajados,
        dias_art: diasArtLic,
        importe_art: Number(((basicoEfectivo * diasArtLic) / 30).toFixed(2)),
        base_imponible_1: calc.base_imponible_1,
        base_imponible_2: calc.base_imponible_2,
        base_imponible_3: calc.base_imponible_3,
        base_imponible_4: calc.base_imponible_4,
        base_imponible_5: calc.base_imponible_5,
        base_imponible_6: calc.base_imponible_6,
        base_imponible_7: calc.base_imponible_7,
        base_imponible_8: calc.base_imponible_8,
        base_imponible_9: calc.base_imponible_9,
        total_remunerativo: calc.total_remunerativo,
        total_no_remunerativo: calc.total_no_remunerativo,
        total_descuentos: calc.total_descuentos,
        total_contribuciones: calc.total_contribuciones,
        neto_a_pagar: calc.neto_a_pagar,
        forma_pago: nov?.forma_pago || (emp.cbu ? 'Transferencia CBU' : 'Efectivo'),
      });

      for (const a of anticiposPendientes) {
        this.anticipoRepo.update(a.id, { estado: 'Descontado', liquidacion_id: liqId }, user);
      }
      for (const l of calc.lineas) {
        reciboLineaRepo.create({
          recibo_id: recId,
          concepto_id: l.concepto_id,
          codigo_afip_lsd: l.codigo_afip_lsd,
          descripcion: l.descripcion,
          cantidad: l.cantidad,
          base_calculo: l.base_calculo,
          importe_haber: l.importe_haber,
          importe_descuento: l.importe_descuento,
          importe_contribucion: l.importe_contribucion,
        });
      }
    }

    this._syncCabeceraTotales(liqId, user);
    return liqId;
  });
}

  _recalcularReciboInternal(reciboId, user = null) {
  const rec = reciboRepo.findById(reciboId);
  if (!rec) return false;
  const liq = liquidacionRepo.findById(rec.liquidacion_id);
  if (!liq || liq.estado !== ESTADOS_NOMINA.BORRADOR) {
    throw new Error('Solo se pueden editar recibos en estado Borrador.');
  }
  const emp = empleadoRepo.findById(rec.empleado_id);
  const params = getParametrosPrevisionales();
  const conceptos = listConceptos();
  const conceptosByCode = new Map(conceptos.map(c => [c.codigo_interno, c]));
  const autoCodes = new Set(['BASICO', 'JUBILACION', 'PAMI', 'OBRA_SOCIAL', 'SINDICATO', 'CONTRIB_SIPA', 'CONTRIB_OS', 'CONTRIB_ART', 'CONTRIB_SCVO']);

  const existingLineas = reciboLineaRepo.query('l')
    .select('l.*', 'c.codigo_interno')
    .leftJoin('nomina_conceptos', 'c', 'c.id', 'l.concepto_id')
    .where('l.recibo_id', Number(reciboId))
    .all();
  const manualLineas = existingLineas.filter(l => !autoCodes.has(l.codigo_interno));

  const calc = this._buildLineasCalculadas({
    emp,
    diasTrabajados: rec.dias_trabajados,
    conceptosByCode,
    manualLineas,
    params,
  });

  reciboLineaRepo.query().where('recibo_id', Number(reciboId)).delete();
  for (const l of calc.lineas) {
    reciboLineaRepo.create({
      recibo_id: Number(reciboId),
      concepto_id: l.concepto_id,
      codigo_afip_lsd: l.codigo_afip_lsd,
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      base_calculo: l.base_calculo,
      importe_haber: l.importe_haber,
      importe_descuento: l.importe_descuento,
      importe_contribucion: l.importe_contribucion,
    });
  }

  reciboRepo.update(Number(reciboId), {
    base_imponible_1: calc.base_imponible_1,
    base_imponible_2: calc.base_imponible_2,
    base_imponible_3: calc.base_imponible_3,
    base_imponible_4: calc.base_imponible_4,
    base_imponible_5: calc.base_imponible_5,
    base_imponible_6: calc.base_imponible_6,
    base_imponible_7: calc.base_imponible_7,
    base_imponible_8: calc.base_imponible_8,
    base_imponible_9: calc.base_imponible_9,
    total_remunerativo: calc.total_remunerativo,
    total_no_remunerativo: calc.total_no_remunerativo,
    total_descuentos: calc.total_descuentos,
    total_contribuciones: calc.total_contribuciones,
    neto_a_pagar: calc.neto_a_pagar,
  });

  this._syncCabeceraTotales(rec.liquidacion_id, user);
  return true;
}

  updateRecibo(reciboId, patch = {}, user = null) {
  const rec = reciboRepo.findById(reciboId);
  if (!rec) return false;
  const liq = liquidacionRepo.findById(rec.liquidacion_id);
  if (!liq || liq.estado !== ESTADOS_NOMINA.BORRADOR) {
    throw new Error('Solo se pueden editar recibos en estado Borrador.');
  }

  return reciboRepo.transaction(() => {
    const upd = {};
    if (patch.dias_trabajados !== undefined) upd.dias_trabajados = Math.max(0, Math.min(30, Math.round(Number(patch.dias_trabajados || 0))));
    if (patch.forma_pago !== undefined) upd.forma_pago = patch.forma_pago;
    if (Object.keys(upd).length > 0) reciboRepo.update(Number(reciboId), upd);
    if (patch.dias_trabajados !== undefined) {
      this._recalcularReciboInternal(reciboId, user);
    }
    return true;
  });
}

  _calcAntiguedadAnios(fechaIngreso, fechaRef) {
  if (!fechaIngreso) return 0;
  const d1 = new Date(`${String(fechaIngreso).slice(0, 10)}T00:00:00`);
  const d2 = fechaRef ? new Date(`${String(fechaRef).slice(0, 10)}T00:00:00`) : new Date();
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 < d1) return 0;
  let years = d2.getFullYear() - d1.getFullYear();
  const mDiff = d2.getMonth() - d1.getMonth();
  if (mDiff < 0 || (mDiff === 0 && d2.getDate() < d1.getDate())) years--;
  return Math.max(0, years);
}

  addReciboNovedad(reciboId, novedad = {}, user = null) {
  const rec = reciboRepo.findById(reciboId);
  if (!rec) throw new Error('Recibo no encontrado');
  const liq = liquidacionRepo.findById(rec.liquidacion_id);
  if (!liq || liq.estado !== ESTADOS_NOMINA.BORRADOR) {
    throw new Error('Solo se pueden agregar novedades en estado Borrador.');
  }
  const emp = empleadoRepo.findById(rec.empleado_id);
  const conc = novedad.concepto_id ? conceptoRepo.findById(Number(novedad.concepto_id)) : null;

  let cantidad = Number(novedad.cantidad ?? 1);
  let baseCalculo = Number(novedad.base_calculo ?? 0);
  let importeHaber = Math.max(0, Number(novedad.importe_haber || 0));
  const importeDescuento = Math.max(0, Number(novedad.importe_descuento || 0));

  if (conc && importeHaber === 0 && importeDescuento === 0 && conc.formula_tipo === 'porcentaje_basico') {
    const basicoProp = Number(((Number(emp?.sueldo_basico || 0) * Number(rec.dias_trabajados ?? 30)) / 30).toFixed(2));
    baseCalculo = basicoProp;
    if (conc.codigo_interno === 'ANTIGUEDAD') {
      const anios = this._calcAntiguedadAnios(emp?.fecha_ingreso, liq.fecha_liquidacion);
      const cantAnios = cantidad > 1 ? cantidad : Math.max(1, anios);
      cantidad = cantAnios;
      importeHaber = Number(((basicoProp * Number(conc.valor_default || 1) * cantAnios) / 100).toFixed(2));
    } else {
      const pct = Number(conc.valor_default || 0);
      cantidad = pct;
      importeHaber = Number(((basicoProp * pct) / 100).toFixed(2));
    }
  }

  return reciboRepo.transaction(() => {
    reciboLineaRepo.create({
      recibo_id: Number(reciboId),
      concepto_id: conc?.id || null,
      codigo_afip_lsd: novedad.codigo_afip_lsd || conc?.codigo_afip_lsd || '110000',
      descripcion: String(novedad.descripcion || conc?.descripcion || 'Novedad').trim(),
      cantidad,
      base_calculo: baseCalculo,
      importe_haber: importeHaber,
      importe_descuento: importeDescuento,
      importe_contribucion: Math.max(0, Number(novedad.importe_contribucion || 0)),
    });
    this._recalcularReciboInternal(reciboId, user);
    return true;
  });
}

  updateReciboLinea(lineaId, patch = {}, user = null) {
  const linea = reciboLineaRepo.findById(lineaId);
  if (!linea) return false;
  const rec = reciboRepo.findById(linea.recibo_id);
  const liq = rec ? liquidacionRepo.findById(rec.liquidacion_id) : null;
  if (!liq || liq.estado !== ESTADOS_NOMINA.BORRADOR) {
    throw new Error('Solo se pueden editar líneas en estado Borrador.');
  }
  const updates = {};
  if (patch.concepto_id !== undefined) {
    const conc = patch.concepto_id ? conceptoRepo.findById(Number(patch.concepto_id)) : null;
    updates.concepto_id = conc?.id || null;
    if (conc && patch.codigo_afip_lsd === undefined) updates.codigo_afip_lsd = conc.codigo_afip_lsd;
    if (conc && patch.descripcion === undefined) updates.descripcion = conc.descripcion;
  }
  if (patch.descripcion !== undefined) updates.descripcion = String(patch.descripcion || '').trim() || linea.descripcion;
  if (patch.cantidad !== undefined) updates.cantidad = Number(patch.cantidad || 0);
  if (patch.importe_haber !== undefined) updates.importe_haber = Math.max(0, Number(patch.importe_haber || 0));
  if (patch.importe_descuento !== undefined) updates.importe_descuento = Math.max(0, Number(patch.importe_descuento || 0));
  if (Object.keys(updates).length === 0) return true;

  return reciboRepo.transaction(() => {
    reciboLineaRepo.update(Number(lineaId), updates);
    this._recalcularReciboInternal(rec.id, user);
    return true;
  });
}

  deleteReciboLinea(lineaId, user = null) {
  const linea = reciboLineaRepo.findById(lineaId);
  if (!linea) return false;
  const rec = reciboRepo.findById(linea.recibo_id);
  const liq = rec ? liquidacionRepo.findById(rec.liquidacion_id) : null;
  if (!liq || liq.estado !== ESTADOS_NOMINA.BORRADOR) {
    throw new Error('Solo se pueden quitar líneas en estado Borrador.');
  }
  return reciboRepo.transaction(() => {
    reciboLineaRepo.delete(lineaId);
    this._recalcularReciboInternal(rec.id, user);
    return true;
  });
}

// ── Contabilidad, StateMachine y EventBus ─────────────────────────────────────

  generarAsientoNomina({ liquidacion, recibos }, user = null) {
  const ctaSueldosProd = defaultAsientoService.resolveDefaultCuenta('cta_mano_obra_id', '5.1.02')
    || ensureCuenta('5.1.02', { nombre: 'Gastos de Producción y Taller', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA });
  const ctaSueldosAdmin = defaultAsientoService.resolveDefaultCuenta('cta_sueldos_admin_id', '5.2.06')
    || ensureCuenta('5.2.06', { nombre: 'Sueldos y Cargas Sociales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA });
  const ctaSueldosPagar = defaultAsientoService.resolveDefaultCuenta('cta_sueldos_pagar_id', '2.1.06')
    || ensureCuenta('2.1.06', { nombre: 'Sueldos y Jornales a Pagar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA });
  const ctaCargasPagar = defaultAsientoService.resolveDefaultCuenta('cta_cargas_pagar_id', '2.1.07')
    || ensureCuenta('2.1.07', { nombre: 'Cargas Sociales y Retenciones a Depositar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA });
  const ctaSindicatoPagar = defaultAsientoService.resolveDefaultCuenta('cta_sindicato_pagar_id', '2.1.08')
    || ensureCuenta('2.1.08', { nombre: 'Cuota Sindical a Depositar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA });

  const debePorCuenta = new Map();
  let totalNeto = 0;
  let totalSindicato = 0;
  let totalF931 = 0;

  for (const r of recibos) {
    const bruto = Number(r.total_remunerativo || 0) + Number(r.total_no_remunerativo || 0);
    const contrib = Number(r.total_contribuciones || 0);
    const costoTotal = Number((bruto + contrib).toFixed(2));

    if (costoTotal > 0) {
      const ctaId = r.cuenta_sueldos_id
        ? Number(r.cuenta_sueldos_id)
        : (r.sector === 'Producción' ? ctaSueldosProd.id : ctaSueldosAdmin.id);
      debePorCuenta.set(ctaId, Number(((debePorCuenta.get(ctaId) || 0) + costoTotal).toFixed(2)));
    }

    let sindRecibo = 0;
    for (const l of (r.lineas || [])) {
      if (l.codigo_interno === 'SINDICATO' || l.codigo_afip_lsd === '810004') {
        sindRecibo += Number(l.importe_descuento || 0);
      }
    }
    const retPrevisionales = Math.max(0, Number(r.total_descuentos || 0) - sindRecibo);
    totalNeto = Number((totalNeto + Number(r.neto_a_pagar || 0)).toFixed(2));
    totalSindicato = Number((totalSindicato + sindRecibo).toFixed(2));
    totalF931 = Number((totalF931 + retPrevisionales + contrib).toFixed(2));
  }

  const lineas = [];
  for (const [ctaId, monto] of debePorCuenta.entries()) {
    if (monto > 0) {
      lineas.push({
        plan_cuenta_id: ctaId,
        debe: monto,
        haber: 0,
        descripcion: `Devengamiento Sueldos y Cargas (${liquidacion.periodo})`,
      });
    }
  }
  if (totalNeto > 0) {
    lineas.push({
      plan_cuenta_id: ctaSueldosPagar.id,
      debe: 0,
      haber: totalNeto,
      descripcion: `Sueldos netos a pagar (${liquidacion.periodo})`,
    });
  }
  if (totalF931 > 0) {
    lineas.push({
      plan_cuenta_id: ctaCargasPagar.id,
      debe: 0,
      haber: totalF931,
      descripcion: `Aportes y Contribuciones F.931 ARCA (${liquidacion.periodo})`,
    });
  }
  if (totalSindicato > 0) {
    lineas.push({
      plan_cuenta_id: ctaSindicatoPagar.id,
      debe: 0,
      haber: totalSindicato,
      descripcion: `Cuota Sindical a Depositar (${liquidacion.periodo})`,
    });
  }

  if (lineas.length < 2) return null;

  const diario = defaultAsientoService.resolveDiario({ tipo: 'general' });
  const asientoId = defaultAsientoService.createAsiento({
    diario_id: diario?.id || null,
    fecha: liquidacion.fecha_liquidacion,
    tipo_origen: 'nomina',
    origen_id: Number(liquidacion.id),
    concepto: `Devengamiento Nómina ${liquidacion.tipo_liquidacion || 'Mensual'} ${liquidacion.periodo}`,
    estado: ESTADOS_PAGO.CONFIRMADO,
    lineas,
  });
  if (asientoId) {
    liquidacionRepo.update(liquidacion.id, { asiento_id: asientoId }, user);
  }
  return asientoId;
}

  congelarSnapshotLiquidacion(id) {
    try {
      const det = this.getLiquidacionById(id);
      if (!det?.liquidacion) return;
      const empCfg = getEmpresaConfig() || {};
      const snap = {
        liquidacion: det.liquidacion,
        recibos: det.recibos || [],
        params: this.getParametrosPrevisionales(),
        emp: {
          razon_social: empCfg.razon_social || '',
          nombre_fantasia: empCfg.nombre_fantasia || '',
          cuit: empCfg.cuit || '',
          condicion_iva: empCfg.condicion_iva || '',
          direccion: empCfg.direccion || '',
          localidad: empCfg.localidad || '',
          provincia: empCfg.provincia || '',
          telefono: empCfg.telefono || '',
          email: empCfg.email || '',
          lct_ultimo_deposito_periodo: empCfg.lct_ultimo_deposito_periodo || '',
          lct_ultimo_deposito_fecha: empCfg.lct_ultimo_deposito_fecha || '',
          lct_ultimo_deposito_banco: empCfg.lct_ultimo_deposito_banco || '',
        },
      };
      const doc = { ...snap.liquidacion };
      delete doc.snapshot_json;
      snap.liquidacion = doc;
      this.liquidacionRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  confirmarLiquidacion(id, user = null) {
    const det = this.getLiquidacionById(id);
    if (!det) return false;
    NOMINA_SM.assertTransition(det.liquidacion.estado, ESTADOS_NOMINA.CONFIRMADA);
    if (!det.recibos.length) {
      throw new Error('La liquidación no tiene recibos cargados.');
    }

    return this.liquidacionRepo.transaction(() => {
      this.registerSubscribers();
      this.liquidacionRepo.update(id, { estado: ESTADOS_NOMINA.CONFIRMADA }, user);
      if (det.liquidacion.tipo_liquidacion === 'Liquidación Final') {
        const fechaBaja = String(det.liquidacion.fecha_egreso || det.liquidacion.fecha || '').slice(0, 10);
        const motivoBaja = String(det.liquidacion.motivo_egreso || 'renuncia').trim() || 'renuncia';
        for (const rec of det.recibos) {
          this.empleadoRepo.update(rec.empleado_id, {
            activo: 0, fecha_egreso: fechaBaja, fecha_baja: fechaBaja,
            motivo_baja: motivoBaja, baja_por_liquidacion_id: Number(id),
          }, user);
        }
      }
      this.congelarSnapshotLiquidacion(id);
      this.domainBus.emit('nomina.confirmada', {
        liquidacion: { ...det.liquidacion, estado: ESTADOS_NOMINA.CONFIRMADA },
        recibos: det.recibos,
        user,
      });
      return true;
    });
  }

  anularLiquidacion(id, user = null) {
    const det = this.getLiquidacionById(id);
    if (!det) return false;
    NOMINA_SM.assertTransition(det.liquidacion.estado, ESTADOS_NOMINA.ANULADA);

    return this.liquidacionRepo.transaction(() => {
      this.registerSubscribers();
      this.domainBus.emit('nomina.anulada', {
        liquidacion: det.liquidacion,
        user,
      });
      this.liquidacionRepo.update(id, { estado: ESTADOS_NOMINA.ANULADA }, user);
      this._revertirAnticiposDeLiquidacion(id);
      if (det.liquidacion.tipo_liquidacion === 'Liquidación Final') {
        const afectados = this.empleadoRepo.query().where('baja_por_liquidacion_id', Number(id)).all();
        for (const empBaja of afectados) {
          this.empleadoRepo.update(empBaja.id, { activo: 1, fecha_baja: '', motivo_baja: '', baja_por_liquidacion_id: null }, user);
        }
      }
      return true;
    });
  }

  deleteLiquidacion(id) {
    const liq = this.liquidacionRepo.findById(id);
    if (!liq) return false;
    if (liq.estado !== ESTADOS_NOMINA.BORRADOR) {
      throw new Error('No se puede eliminar físicamente una liquidación Confirmada o Anulada; utilizá Anular.');
    }
    return this.liquidacionRepo.transaction(() => {
      this._revertirAnticiposDeLiquidacion(id);
      return this.liquidacionRepo.delete(id);
    });
  }

  // ── Contratos Laborales ─────────────────────────────────────────────────────

  listContratos({ empleado_id = null, estado = null } = {}) {
    const qb = this.contratoRepo.query('ct')
      .select('ct.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido')
      .innerJoin('empleados', 'e', 'e.id', 'ct.empleado_id')
      .orderBy('ct.fecha_inicio', 'DESC')
      .orderBy('ct.id', 'DESC');
    if (empleado_id) qb.where('ct.empleado_id', Number(empleado_id));
    if (estado) qb.where('ct.estado', String(estado).trim());
    return qb.all().map((r) => ({
      ...r,
      empleado_nombre_completo: `${r.empleado_apellido || ''} ${r.empleado_nombre || ''}`.trim(),
    }));
  }

  _syncEmpleadoDesdeContrato(empId, contrato, user = null) {
    if (!empId || !contrato || contrato.estado !== ESTADOS_CONTRATO.VIGENTE) return;
    this.empleadoRepo.update(Number(empId), {
      sueldo_basico: Number(contrato.sueldo_basico || 0),
      modalidad_contrato_afip: contrato.modalidad_contrato_afip || '008',
      convenio_cct_id: contrato.convenio_cct_id || null,
      categoria_cct_id: contrato.categoria_cct_id || null,
      puesto: contrato.puesto || '',
      sector: contrato.sector || 'Producción',
    }, user);
  }

  createContrato(b = {}, user = null) {
    const empId = Number(b.empleado_id || 0);
    const emp = empId ? this.empleadoRepo.findById(empId) : null;
    if (!emp) throw new Error('Empleado no encontrado.');

    const estado = b.estado || ESTADOS_CONTRATO.VIGENTE;
    const fechaInicio = String(b.fecha_inicio || emp.fecha_ingreso || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const fechaFin = b.fecha_fin ? String(b.fecha_fin).slice(0, 10) : '';
    if (fechaFin && fechaFin < fechaInicio) {
      throw new Error('La fecha de fin del contrato no puede ser anterior a la fecha de inicio.');
    }

    const catIdContrato = b.categoria_cct_id !== undefined
      ? (b.categoria_cct_id ? Number(b.categoria_cct_id) : null)
      : (emp.categoria_cct_id || null);
    const convIdContrato = b.convenio_cct_id !== undefined
      ? (b.convenio_cct_id ? Number(b.convenio_cct_id) : null)
      : (emp.convenio_cct_id || null);
    const nombresCctContrato = (catIdContrato || convIdContrato)
      ? this._resolverNombresCct({ convenio_id: convIdContrato, categoria_id: catIdContrato })
      : {};
    const payload = {
      empleado_id: empId,
      tipo_contrato: b.tipo_contrato || TIPOS_CONTRATO_LCT.INDETERMINADO,
      modalidad_contrato_afip: String(b.modalidad_contrato_afip || emp.modalidad_contrato_afip || '008').trim(),
      convenio_cct_id: nombresCctContrato.convenio_cct_id || convIdContrato || null,
      categoria_cct_id: nombresCctContrato.categoria_cct_id || catIdContrato || null,
      puesto: String(b.puesto ?? emp.puesto ?? '').trim(),
      sector: b.sector || emp.sector || 'Producción',
      horas_semanales: Math.max(1, Number(b.horas_semanales ?? 48)),
      sueldo_basico: Math.max(0, Number(b.sueldo_basico ?? emp.sueldo_basico ?? 0)),
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      estado,
      observaciones: String(b.observaciones || '').trim(),
    };
    if (payload.categoria_cct_id && payload.sueldo_basico > 0) {
      this._validarBasicoCct({
        categoria_id: payload.categoria_cct_id,
        sueldo_basico: payload.sueldo_basico,
        periodo: fechaInicio.slice(0, 7),
      });
    }
    this.contratoRepo.validate(payload);

    return this.contratoRepo.transaction(() => {
      if (estado === ESTADOS_CONTRATO.VIGENTE) {
        const vigentes = this.contratoRepo.query()
          .where('empleado_id', empId)
          .where('estado', ESTADOS_CONTRATO.VIGENTE)
          .all();
        for (const v of vigentes) {
          this.contratoRepo.update(v.id, { estado: ESTADOS_CONTRATO.FINALIZADO }, user);
        }
      }
      const id = this.contratoRepo.create(payload, user);
      const created = this.contratoRepo.findById(id);
      this._syncEmpleadoDesdeContrato(empId, created, user);
      return created;
    });
  }

  cambiarEstadoContrato(id, nuevoEstado, user = null) {
    const ex = this.contratoRepo.findById(Number(id));
    if (!ex) {
      const err = new Error('Contrato no encontrado.');
      err.status = 404;
      throw err;
    }
    CONTRATO_SM.assertTransition(ex.estado, nuevoEstado);
    return this.contratoRepo.transaction(() => {
      if (nuevoEstado === ESTADOS_CONTRATO.VIGENTE) {
        const vigentes = this.contratoRepo.query()
          .where('empleado_id', ex.empleado_id)
          .where('estado', ESTADOS_CONTRATO.VIGENTE)
          .all();
        for (const v of vigentes) {
          if (v.id !== ex.id) {
            this.contratoRepo.update(v.id, { estado: ESTADOS_CONTRATO.FINALIZADO }, user);
          }
        }
      }
      this.contratoRepo.update(ex.id, { estado: nuevoEstado }, user);
      const updated = this.contratoRepo.findById(ex.id);
      this._syncEmpleadoDesdeContrato(ex.empleado_id, updated, user);
      return updated;
    });
  }

  // ── Feriados Nacionales y Días Hábiles ──────────────────────────────────────

  listFeriados({ anio = null, soloActivos = false } = {}) {
    const qb = this.feriadoRepo.query().orderBy('fecha', 'ASC');
    if (soloActivos) qb.where('activo', 1);
    const rows = qb.all();
    if (!anio) return rows;
    const prefix = `${Number(anio)}-`;
    return rows.filter((r) => String(r.fecha || '').startsWith(prefix));
  }

  createFeriado(b = {}, user = null) {
    const fecha = String(b.fecha || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      throw new Error('La fecha del feriado debe tener formato YYYY-MM-DD.');
    }
    const payload = {
      fecha,
      nombre: String(b.nombre || '').trim(),
      tipo: b.tipo || TIPOS_FERIADO.NACIONAL,
      activo: b.activo === undefined ? 1 : (Number(b.activo) ? 1 : 0),
    };
    this.feriadoRepo.validate(payload);
    const id = this.feriadoRepo.create(payload, user);
    return this.feriadoRepo.findById(id);
  }

  deleteFeriado(id) {
    return this.feriadoRepo.delete(Number(id));
  }

  contarDiasHabilesSinFeriados(desde, hasta, { incluirFinesDeSemana = false } = {}) {
    const d0 = new Date(`${String(desde).slice(0, 10)}T00:00:00Z`);
    const d1 = new Date(`${String(hasta).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d0.getTime()) || Number.isNaN(d1.getTime()) || d1 < d0) return 0;

    const feriadosSet = new Set(
      (typeof this.feriadoRepo?.query === 'function' ? this.feriadoRepo.query().where('activo', 1).all() : [])
        .map((f) => String(f.fecha || '').slice(0, 10)),
    );

    let count = 0;
    const cur = new Date(d0);
    while (cur <= d1) {
      const iso = cur.toISOString().slice(0, 10);
      const day = cur.getUTCDay();
      const esFinde = day === 0 || day === 6;
      if (incluirFinesDeSemana) {
        count += 1;
      } else if (!esFinde && !feriadosSet.has(iso)) {
        count += 1;
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return count;
  }

  // ── Asignaciones y Saldos de Vacaciones / Licencias (LCT) ───────────────────

  calcularDiasVacacionesLct(fechaIngreso, anio) {
    if (!fechaIngreso) return 14;
    const ing = new Date(`${String(fechaIngreso).slice(0, 10)}T00:00:00Z`);
    const corte = new Date(`${Number(anio)}-12-31T00:00:00Z`);
    if (Number.isNaN(ing.getTime()) || corte < ing) return 0;
    const meses = (corte.getUTCFullYear() - ing.getUTCFullYear()) * 12 + (corte.getUTCMonth() - ing.getUTCMonth());
    if (meses < 6) {
      const diasTrab = Math.max(1, Math.floor((corte - ing) / 86_400_000));
      return Math.max(1, Math.floor(diasTrab / 20));
    }
    const anios = meses / 12;
    if (anios < 5) return 14;
    if (anios < 10) return 21;
    if (anios < 20) return 28;
    return 35;
  }

  listAsignacionesLicencia({ empleado_id = null, anio = null, excludeLicId = null } = {}) {
    const qb = this.asignacionLicenciaRepo.query('a')
      .select('a.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido', 'e.fecha_ingreso')
      .innerJoin('empleados', 'e', 'e.id', 'a.empleado_id')
      .orderBy('a.anio', 'DESC')
      .orderBy('e.apellido', 'ASC');
    if (empleado_id) qb.where('a.empleado_id', Number(empleado_id));
    if (anio) qb.where('a.anio', Number(anio));
    const asigs = qb.all();

    const lics = this.licenciaRepo.query()
      .whereIn('estado', [ESTADOS_AUSENCIA.APROBADA, ESTADOS_AUSENCIA.LIQUIDADA])
      .all()
      .filter((l) => Number(l.id) !== Number(excludeLicId));

    const tomadosMap = new Map();
    for (const l of lics) {
      const lAnio = Number(String(l.fecha_desde || l.periodo || '').slice(0, 4));
      const key = `${l.empleado_id}|${lAnio}|${l.tipo}`;
      tomadosMap.set(key, (tomadosMap.get(key) || 0) + Number(l.dias || 0));
    }

    return asigs.map((a) => {
      const key = `${a.empleado_id}|${a.anio}|${a.tipo}`;
      const diasTomados = Number(tomadosMap.get(key) || 0);
      const totalAsignado = Number(a.dias_asignados || 0) + Number(a.dias_arrastre || 0);
      return {
        ...a,
        empleado_nombre_completo: `${a.empleado_apellido || ''} ${a.empleado_nombre || ''}`.trim(),
        dias_tomados: diasTomados,
        saldo_disponible: Number((totalAsignado - diasTomados).toFixed(2)),
      };
    });
  }

  saveAsignacionLicencia(b = {}, user = null) {
    const empId = Number(b.empleado_id || 0);
    if (!empId) throw new Error('Debe seleccionar un empleado.');
    const anio = Number(b.anio || new Date().getFullYear());
    const tipo = b.tipo || TIPOS_AUSENCIA.VACACIONES;
    const existente = b.id
      ? this.asignacionLicenciaRepo.findById(Number(b.id))
      : this.asignacionLicenciaRepo.query()
        .where('empleado_id', empId)
        .where('anio', anio)
        .where('tipo', tipo)
        .get();

    const payload = {
      empleado_id: empId,
      anio,
      tipo,
      dias_asignados: Math.max(0, Number(b.dias_asignados ?? 14)),
      dias_arrastre: Math.max(0, Number(b.dias_arrastre ?? 0)),
      observaciones: String(b.observaciones || '').trim(),
    };
    this.asignacionLicenciaRepo.validate(payload);

    if (existente) {
      this.asignacionLicenciaRepo.update(existente.id, payload, user);
      return this.asignacionLicenciaRepo.findById(existente.id);
    }
    const id = this.asignacionLicenciaRepo.create(payload, user);
    return this.asignacionLicenciaRepo.findById(id);
  }

  generarAsignacionesVacacionesAnuales(anio = new Date().getFullYear(), user = null) {
    const targetAnio = Number(anio);
    const activos = this.empleadoRepo.query().where('activo', 1).all();
    let creadas = 0;
    for (const emp of activos) {
      const yaExiste = this.asignacionLicenciaRepo.query()
        .where('empleado_id', emp.id)
        .where('anio', targetAnio)
        .where('tipo', TIPOS_AUSENCIA.VACACIONES)
        .get();
      if (yaExiste) continue;
      const diasLct = this.calcularDiasVacacionesLct(emp.fecha_ingreso, targetAnio);
      this.asignacionLicenciaRepo.create({
        empleado_id: emp.id,
        anio: targetAnio,
        tipo: TIPOS_AUSENCIA.VACACIONES,
        dias_asignados: diasLct,
        dias_arrastre: 0,
        observaciones: `Asignación automática LCT ${targetAnio}`,
      }, user);
      creadas += 1;
    }
    return { anio: targetAnio, generadas: creadas, total_empleados: activos.length };
  }

  // ── Calendario de Ausencias y Feriados ──────────────────────────────────────

  getCalendarioAusencias({ mes = new Date().toISOString().slice(0, 7) } = {}) {
    const cleanMes = String(mes || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const inicioMes = `${cleanMes}-01`;
    const finMes = `${cleanMes}-31`;

    const feriados = this.feriadoRepo.query()
      .where('activo', 1)
      .all()
      .filter((f) => f.fecha >= inicioMes && f.fecha <= finMes);

    const licencias = this.listLicencias({})
      .filter((l) => {
        if (l.estado === ESTADOS_AUSENCIA.RECHAZADA) return false;
        const d = String(l.fecha_desde || '').slice(0, 10);
        const h = String(l.fecha_hasta || l.fecha_desde || '').slice(0, 10);
        return d <= finMes && h >= inicioMes;
      });

    return { mes: cleanMes, feriados, licencias };
  }

  // ── Entradas de Trabajo / Novedades ─────────────────────────────────────────

  listEntradasTrabajo({ empleado_id = null, periodo = null, estado = null } = {}) {
    const qb = this.entradaTrabajoRepo.query('en')
      .select('en.*', 'e.legajo', 'e.nombre as empleado_nombre', 'e.apellido as empleado_apellido')
      .innerJoin('empleados', 'e', 'e.id', 'en.empleado_id')
      .orderBy('en.fecha', 'DESC')
      .orderBy('en.id', 'DESC');
    if (empleado_id) qb.where('en.empleado_id', Number(empleado_id));
    if (periodo) qb.where('en.periodo', String(periodo).trim());
    if (estado) qb.where('en.estado', String(estado).trim());
    return qb.all().map((r) => ({
      ...r,
      empleado_nombre_completo: `${r.empleado_apellido || ''} ${r.empleado_nombre || ''}`.trim(),
    }));
  }

  createEntradaTrabajo(b = {}, user = null) {
    const empId = Number(b.empleado_id || 0);
    if (!empId) throw new Error('Debe seleccionar un empleado.');
    const fecha = String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const periodo = String(b.periodo || fecha.slice(0, 7)).trim();
    const payload = {
      empleado_id: empId,
      periodo,
      fecha,
      tipo: b.tipo || TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_50,
      cantidad: Math.max(0, Number(b.cantidad ?? 1)),
      concepto_id: b.concepto_id ? Number(b.concepto_id) : null,
      importe_override: Math.max(0, Number(b.importe_override || 0)),
      estado: b.estado || ESTADOS_ENTRADA_TRABAJO.CONFIRMADA,
      observaciones: String(b.observaciones || '').trim(),
    };
    this.entradaTrabajoRepo.validate(payload);
    const id = this.entradaTrabajoRepo.create(payload, user);
    return this.entradaTrabajoRepo.findById(id);
  }

  deleteEntradaTrabajo(id) {
    const ex = this.entradaTrabajoRepo.findById(Number(id));
    if (!ex) return false;
    if (ex.estado === ESTADOS_ENTRADA_TRABAJO.LIQUIDADA) {
      throw new Error('No se puede eliminar una entrada de trabajo ya liquidada.');
    }
    return this.entradaTrabajoRepo.delete(Number(id));
  }

  _buildNovedadesDesdeEntradas(emp, entradas = [], conceptosByCode) {
    if (!entradas.length) return [];
    const valorHora = Number(emp.sueldo_basico || 0) > 0 ? Number(emp.sueldo_basico) / 200 : 0;
    const out = [];
    for (const en of entradas) {
      const qty = Number(en.cantidad || 0);
      const override = Number(en.importe_override || 0);
      if (en.tipo === TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA && !(override > 0)) {
        continue; // Se descuenta vía días trabajados
      }
      let importe = override;
      let desc = 'Novedad de Trabajo';
      let esDescuento = false;

      if (en.tipo === TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_50) {
        if (!(importe > 0)) importe = Number((valorHora * 1.5 * qty).toFixed(2));
        desc = `Horas Extras 50% (${qty} hs)`;
      } else if (en.tipo === TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_100) {
        if (!(importe > 0)) importe = Number((valorHora * 2 * qty).toFixed(2));
        desc = `Horas Extras 100% (${qty} hs)`;
      } else if (en.tipo === TIPOS_ENTRADA_TRABAJO.FERIADO_TRABAJADO) {
        if (!(importe > 0)) importe = Number((valorHora * 2 * qty).toFixed(2));
        desc = `Feriado Trabajado (${qty} hs)`;
      } else if (en.tipo === TIPOS_ENTRADA_TRABAJO.HORAS_NORMALES) {
        if (!(importe > 0)) importe = Number((valorHora * qty).toFixed(2));
        desc = `Horas Trabajadas (${qty} hs)`;
      } else if (en.tipo === TIPOS_ENTRADA_TRABAJO.PREMIO_ASISTENCIA) {
        desc = en.observaciones || 'Premio / Adicional';
      } else if (en.tipo === TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA) {
        esDescuento = true;
        desc = en.observaciones || `Descuento Ausencia (${qty})`;
      }

      if (!(importe > 0)) continue;
      const conc = en.concepto_id
        ? Array.from(conceptosByCode.values()).find((c) => Number(c.id) === Number(en.concepto_id))
        : null;
      out.push({
        concepto_id: conc?.id || null,
        codigo_afip_lsd: conc?.codigo_afip_lsd || '110000',
        descripcion: desc,
        cantidad: qty,
        base_calculo: valorHora,
        importe_haber: esDescuento ? 0 : importe,
        importe_descuento: esDescuento ? importe : 0,
        importe_contribucion: 0,
      });
    }
    return out;
  }
}

export const defaultNominaService = new NominaService();

export const getParametrosPrevisionales = (...args) => defaultNominaService.getParametrosPrevisionales(...args);
export const updateParametrosPrevisionales = (...args) => defaultNominaService.updateParametrosPrevisionales(...args);
export const listConceptos = (...args) => defaultNominaService.listConceptos(...args);
export const createConcepto = (...args) => defaultNominaService.createConcepto(...args);
export const updateConcepto = (...args) => defaultNominaService.updateConcepto(...args);
export const deleteConcepto = (...args) => defaultNominaService.deleteConcepto(...args);
export const listEmpleados = (...args) => defaultNominaService.listEmpleados(...args);
export const createEmpleado = (...args) => defaultNominaService.createEmpleado(...args);
export const updateEmpleado = (...args) => defaultNominaService.updateEmpleado(...args);
export const deleteEmpleado = (...args) => defaultNominaService.deleteEmpleado(...args);
export const darDeBajaEmpleado = (...args) => defaultNominaService.darDeBajaEmpleado(...args);
export const reactivarEmpleado = (...args) => defaultNominaService.reactivarEmpleado(...args);
export const listComunicacionesEmpleado = (...args) => defaultNominaService.listComunicacionesEmpleado(...args);
export const createComunicacionEmpleado = (...args) => defaultNominaService.createComunicacionEmpleado(...args);
export const updateComunicacionEmpleado = (...args) => defaultNominaService.updateComunicacionEmpleado(...args);
export const deleteComunicacionEmpleado = (...args) => defaultNominaService.deleteComunicacionEmpleado(...args);
export const completarChecklistEgreso = (...args) => defaultNominaService.completarChecklistEgreso(...args);
export const ficharEmpleado = (...args) => defaultNominaService.ficharEmpleado(...args);
export const ficharEntradaAutoLogin = (...args) => defaultNominaService.ficharEntradaAutoLogin(...args);
export const listFichajesEmpleado = (...args) => defaultNominaService.listFichajesEmpleado(...args);
export const ficharConPinKiosco = (...args) => defaultNominaService.ficharConPinKiosco(...args);
export const estadoFichajes = (...args) => defaultNominaService.estadoFichajes(...args);
export const getControlHorarioPeriodo = (...args) => defaultNominaService.getControlHorarioPeriodo(...args);
export const getEmpleadoDetalle = (...args) => defaultNominaService.getEmpleadoDetalle(...args);
export const listLicencias = (...args) => defaultNominaService.listLicencias(...args);
export const createLicencia = (...args) => defaultNominaService.createLicencia(...args);
export const updateLicencia = (...args) => defaultNominaService.updateLicencia(...args);
export const deleteLicencia = (...args) => defaultNominaService.deleteLicencia(...args);
export const listLiquidaciones = (...args) => defaultNominaService.listLiquidaciones(...args);
export const getLiquidacionById = (...args) => defaultNominaService.getLiquidacionById(...args);
export const createLiquidacion = (...args) => defaultNominaService.createLiquidacion(...args);
export const updateRecibo = (...args) => defaultNominaService.updateRecibo(...args);
export const addReciboNovedad = (...args) => defaultNominaService.addReciboNovedad(...args);
export const updateReciboLinea = (...args) => defaultNominaService.updateReciboLinea(...args);
export const deleteReciboLinea = (...args) => defaultNominaService.deleteReciboLinea(...args);
export const generarAsientoNomina = (...args) => defaultNominaService.generarAsientoNomina(...args);
export const confirmarLiquidacion = (...args) => defaultNominaService.confirmarLiquidacion(...args);
export const listAnticipos = (...args) => defaultNominaService.listAnticipos(...args);
export const createAnticipo = (...args) => defaultNominaService.createAnticipo(...args);
export const updateAnticipo = (...args) => defaultNominaService.updateAnticipo(...args);
export const deleteAnticipo = (...args) => defaultNominaService.deleteAnticipo(...args);
export const solicitarFirmaRecibo = (...args) => defaultNominaService.solicitarFirmaRecibo(...args);
export const getCostoLaboralPeriodo = (...args) => defaultNominaService.getCostoLaboralPeriodo(...args);
export const getAusentismoPeriodo = (...args) => defaultNominaService.getAusentismoPeriodo(...args);
export const getAlertasAusentismo = (...args) => defaultNominaService.getAlertasAusentismo(...args);
export const estadoFirmaRecibo = (...args) => defaultNominaService.estadoFirmaRecibo(...args);
export const anularLiquidacion = (...args) => defaultNominaService.anularLiquidacion(...args);
export const deleteLiquidacion = (...args) => defaultNominaService.deleteLiquidacion(...args);
export const cambiarEstadoLicencia = (...args) => defaultNominaService.cambiarEstadoLicencia(...args);
export const listContratos = (...args) => defaultNominaService.listContratos(...args);
export const createContrato = (...args) => defaultNominaService.createContrato(...args);
export const cambiarEstadoContrato = (...args) => defaultNominaService.cambiarEstadoContrato(...args);
export const listFeriados = (...args) => defaultNominaService.listFeriados(...args);
export const createFeriado = (...args) => defaultNominaService.createFeriado(...args);
export const deleteFeriado = (...args) => defaultNominaService.deleteFeriado(...args);
export const listAsignacionesLicencia = (...args) => defaultNominaService.listAsignacionesLicencia(...args);
export const saveAsignacionLicencia = (...args) => defaultNominaService.saveAsignacionLicencia(...args);
export const generarAsignacionesVacacionesAnuales = (...args) => defaultNominaService.generarAsignacionesVacacionesAnuales(...args);
export const getCalendarioAusencias = (...args) => defaultNominaService.getCalendarioAusencias(...args);
export const listEntradasTrabajo = (...args) => defaultNominaService.listEntradasTrabajo(...args);
export const createEntradaTrabajo = (...args) => defaultNominaService.createEntradaTrabajo(...args);
export const deleteEntradaTrabajo = (...args) => defaultNominaService.deleteEntradaTrabajo(...args);

export const congelarSnapshotLiquidacion = (...args) => defaultNominaService.congelarSnapshotLiquidacion(...args);
export const listPolizasArt = (...args) => defaultNominaService.listPolizasArt(...args);
export const createPolizaArt = (...args) => defaultNominaService.createPolizaArt(...args);
export const updatePolizaArt = (...args) => defaultNominaService.updatePolizaArt(...args);
export const deletePolizaArt = (...args) => defaultNominaService.deletePolizaArt(...args);
export const listSiniestrosArt = (...args) => defaultNominaService.listSiniestrosArt(...args);
export const createSiniestroArt = (...args) => defaultNominaService.createSiniestroArt(...args);
export const updateSiniestroArt = (...args) => defaultNominaService.updateSiniestroArt(...args);
export const deleteSiniestroArt = (...args) => defaultNominaService.deleteSiniestroArt(...args);
