import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CUOTA_PLAN, ESTADOS_PLAN_PAGO } from '../../../core/stateMachine.js';
import { ENV } from '../../../config/env.js';
import { cifrarBufferBackup, descifrarBufferBackup } from '../../../core/backupCrypto.js';
import { hasPermission } from '../../base/services/authService.js';
import { DB_DIR, getCurrentDbName } from '../../../db.js';

const TIPOS_SOCIEDAD = ['SAS', 'SRL', 'SA', 'Cooperativa', 'Otra'];
const TIPOS_EXPEDIENTE = ['juicio', 'concurso', 'quiebra', 'administrativo', 'otro'];
const ESTADOS_EXPEDIENTE = ['Abierto', 'En trámite', 'Suspendido', 'Cerrado'];
const TIPOS_DOCUMENTO = ['estatuto', 'acta', 'contrato', 'presentacion', 'otro'];

function ahoraIso() {
  return new Date().toISOString();
}

function err403(msg) {
  const e = new Error(msg);
  e.status = 403;
  return e;
}

export class LegalService {
  constructor(deps = {}) {
    this.sociedadRepo = deps.sociedadRepo || new BaseRepository({ model: MODELS.legal_sociedades });
    this.expedienteRepo = deps.expedienteRepo || new BaseRepository({ model: MODELS.legal_expedientes });
    this.documentoRepo = deps.documentoRepo || new BaseRepository({ model: MODELS.legal_documentos });
    this.movimientoRepo = deps.movimientoRepo || new BaseRepository({ model: MODELS.legal_movimientos });
    this.accesoRepo = deps.accesoRepo || new BaseRepository({ model: MODELS.legal_accesos });
    this.dfeRepo = deps.dfeRepo || new BaseRepository({ model: MODELS.legal_dfe_registros });
    this.intimacionRepo = deps.intimacionRepo || new BaseRepository({ model: MODELS.legal_intimaciones });
    this.planRepo = deps.planRepo || new BaseRepository({ model: MODELS.legal_planes_pago });
    this.cuotaRepo = deps.cuotaRepo || new BaseRepository({ model: MODELS.legal_plan_cuotas });
    this.secret = deps.secret !== undefined ? deps.secret : ENV.SECRET_TOKEN;
    this.dirPrivadoFn = deps.dirPrivadoFn || (() => path.join(DB_DIR, 'legal-privado', getCurrentDbName()));
  }

  _siguienteCodigo() {
    const filas = this.expedienteRepo.query().select('codigo').all();
    let max = 0;
    for (const f of filas) {
      const m = String(f.codigo || '').match(/(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `LEG-${String(max + 1).padStart(5, '0')}`;
  }

  // ── Sociedades ─────────────────────────────────────────────────────────────

  listSociedades({ soloActivas = false } = {}) {
    const qb = this.sociedadRepo.query().orderBy('denominacion', 'ASC');
    if (soloActivas) qb.where('activa', 1);
    return qb.all();
  }

  getSociedad(id) {
    return this.sociedadRepo.findById(Number(id));
  }

  createSociedad(b = {}, user = null) {
    const denominacion = String(b.denominacion || '').trim();
    if (!denominacion) throw new Error('La denominación de la sociedad es obligatoria.');
    const tipo = String(b.tipo || 'Otra');
    if (!TIPOS_SOCIEDAD.includes(tipo)) throw new Error(`Tipo de sociedad inválido: ${tipo}.`);
    const ahora = ahoraIso();
    const id = this.sociedadRepo.create({
      denominacion,
      cuit: String(b.cuit || '').trim(),
      tipo,
      fecha_constitucion: b.fecha_constitucion ? String(b.fecha_constitucion).slice(0, 10) : '',
      fecha_vencimiento_mandatos: b.fecha_vencimiento_mandatos ? String(b.fecha_vencimiento_mandatos).slice(0, 10) : '',
      observaciones: String(b.observaciones || '').trim(),
      activa: b.activa === undefined ? 1 : (b.activa ? 1 : 0),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.sociedadRepo.findById(id);
  }

  updateSociedad(id, b = {}, user = null) {
    const ex = this.sociedadRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.denominacion !== undefined) patch.denominacion = String(b.denominacion || '').trim() || ex.denominacion;
    if (b.cuit !== undefined) patch.cuit = String(b.cuit || '').trim();
    if (b.tipo !== undefined) {
      if (!TIPOS_SOCIEDAD.includes(b.tipo)) throw new Error(`Tipo de sociedad inválido: ${b.tipo}.`);
      patch.tipo = b.tipo;
    }
    if (b.fecha_constitucion !== undefined) patch.fecha_constitucion = b.fecha_constitucion ? String(b.fecha_constitucion).slice(0, 10) : '';
    if (b.fecha_vencimiento_mandatos !== undefined) patch.fecha_vencimiento_mandatos = b.fecha_vencimiento_mandatos ? String(b.fecha_vencimiento_mandatos).slice(0, 10) : '';
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    if (b.activa !== undefined) patch.activa = b.activa ? 1 : 0;
    this.sociedadRepo.update(ex.id, patch, user);
    return this.sociedadRepo.findById(ex.id);
  }

  deleteSociedad(id) {
    return this.sociedadRepo.delete(Number(id));
  }

  // ── Expedientes ────────────────────────────────────────────────────────────

  listExpedientes({ tipo = null, estado = null } = {}) {
    const qb = this.expedienteRepo.query().orderBy('id', 'DESC');
    if (tipo) qb.where('tipo', String(tipo));
    if (estado) qb.where('estado', String(estado));
    return qb.all();
  }

  getExpediente(id) {
    const ex = this.expedienteRepo.findById(Number(id));
    if (!ex) return null;
    const movimientos = this.movimientoRepo.query().where('expediente_id', ex.id).orderBy('fecha', 'DESC').orderBy('id', 'DESC').all();
    const documentos = this.documentoRepo.query().where('expediente_id', ex.id).orderBy('id', 'DESC').all();
    return { ...ex, movimientos, documentos };
  }

  createExpediente(b = {}, user = null) {
    const caratula = String(b.caratula || '').trim();
    if (!caratula) throw new Error('La carátula del expediente es obligatoria.');
    const tipo = String(b.tipo || 'otro');
    if (!TIPOS_EXPEDIENTE.includes(tipo)) throw new Error(`Tipo de expediente inválido: ${tipo}.`);
    const estado = String(b.estado || 'Abierto');
    if (!ESTADOS_EXPEDIENTE.includes(estado)) throw new Error(`Estado inválido: ${estado}.`);
    const ahora = ahoraIso();
    const id = this.expedienteRepo.create({
      codigo: this._siguienteCodigo(),
      caratula,
      juzgado: String(b.juzgado || '').trim(),
      numero_causa: String(b.numero_causa || '').trim(),
      tipo,
      estado,
      contacto_id: b.contacto_id ? Number(b.contacto_id) : null,
      abogado_responsable: String(b.abogado_responsable || '').trim(),
      fecha_inicio: b.fecha_inicio ? String(b.fecha_inicio).slice(0, 10) : '',
      proximo_vencimiento: b.proximo_vencimiento ? String(b.proximo_vencimiento).slice(0, 10) : '',
      resumen: String(b.resumen || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.expedienteRepo.findById(id);
  }

  updateExpediente(id, b = {}, user = null) {
    const ex = this.expedienteRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.caratula !== undefined) patch.caratula = String(b.caratula || '').trim() || ex.caratula;
    if (b.juzgado !== undefined) patch.juzgado = String(b.juzgado || '').trim();
    if (b.numero_causa !== undefined) patch.numero_causa = String(b.numero_causa || '').trim();
    if (b.tipo !== undefined) {
      if (!TIPOS_EXPEDIENTE.includes(b.tipo)) throw new Error(`Tipo inválido: ${b.tipo}.`);
      patch.tipo = b.tipo;
    }
    if (b.estado !== undefined) {
      if (!ESTADOS_EXPEDIENTE.includes(b.estado)) throw new Error(`Estado inválido: ${b.estado}.`);
      patch.estado = b.estado;
    }
    if (b.contacto_id !== undefined) patch.contacto_id = b.contacto_id ? Number(b.contacto_id) : null;
    if (b.abogado_responsable !== undefined) patch.abogado_responsable = String(b.abogado_responsable || '').trim();
    if (b.fecha_inicio !== undefined) patch.fecha_inicio = b.fecha_inicio ? String(b.fecha_inicio).slice(0, 10) : '';
    if (b.proximo_vencimiento !== undefined) patch.proximo_vencimiento = b.proximo_vencimiento ? String(b.proximo_vencimiento).slice(0, 10) : '';
    if (b.resumen !== undefined) patch.resumen = String(b.resumen || '').trim();
    this.expedienteRepo.update(ex.id, patch, user);
    return this.expedienteRepo.findById(ex.id);
  }

  deleteExpediente(id) {
    return this.expedienteRepo.delete(Number(id));
  }

  // ── Movimientos ────────────────────────────────────────────────────────────

  listMovimientos(expedienteId) {
    return this.movimientoRepo.query().where('expediente_id', Number(expedienteId)).orderBy('fecha', 'DESC').orderBy('id', 'DESC').all();
  }

  createMovimiento(expedienteId, b = {}, user = null) {
    const exp = this.expedienteRepo.findById(Number(expedienteId));
    if (!exp) return null;
    const descripcion = String(b.descripcion || '').trim();
    if (!descripcion) throw new Error('La descripción del movimiento es obligatoria.');
    const id = this.movimientoRepo.create({
      expediente_id: exp.id,
      fecha: String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10),
      descripcion,
      vencimiento: b.vencimiento ? String(b.vencimiento).slice(0, 10) : '',
      cumplido: b.cumplido ? 1 : 0,
      creado_en: ahoraIso(),
    }, user);
    return this.movimientoRepo.findById(id);
  }

  updateMovimiento(id, b = {}, user = null) {
    const ex = this.movimientoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.fecha !== undefined) patch.fecha = String(b.fecha || '').slice(0, 10);
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim() || ex.descripcion;
    if (b.vencimiento !== undefined) patch.vencimiento = b.vencimiento ? String(b.vencimiento).slice(0, 10) : '';
    if (b.cumplido !== undefined) patch.cumplido = b.cumplido ? 1 : 0;
    this.movimientoRepo.update(ex.id, patch, user);
    return this.movimientoRepo.findById(ex.id);
  }

  deleteMovimiento(id) {
    return this.movimientoRepo.delete(Number(id));
  }

  // ── Documentos cifrados ────────────────────────────────────────────────────

  listDocumentos({ sociedad_id = null, expediente_id = null, es_privado = null } = {}) {
    const qb = this.documentoRepo.query().orderBy('id', 'DESC');
    if (sociedad_id) qb.where('sociedad_id', Number(sociedad_id));
    if (expediente_id) qb.where('expediente_id', Number(expediente_id));
    if (es_privado !== null && es_privado !== undefined && es_privado !== '') qb.where('es_privado', Number(es_privado));
    return qb.all().map((d) => ({ ...d, archivo_cifrado_path: undefined }));
  }

  getDocumento(id) {
    const doc = this.documentoRepo.findById(Number(id));
    if (!doc) return null;
    return { ...doc, archivo_cifrado_path: undefined };
  }

  /**
   * Guarda un documento cifrando el contenido en disco (AES-256-GCM,
   * reutilizando el formato de backups) y registrando el SHA-256 del original.
   */
  guardarDocumento({ contenido, archivo_nombre, titulo, tipo = 'otro', sociedad_id = null, expediente_id = null, es_privado = false, firma_id = null } = {}, user = null) {
    const nombre = String(archivo_nombre || titulo || 'documento').trim();
    if (!nombre) throw new Error('El nombre del archivo es obligatorio.');
    const plano = Buffer.isBuffer(contenido) ? contenido : Buffer.from(String(contenido || ''), 'utf8');
    if (!plano.length) throw new Error('El contenido del documento está vacío.');
    const tipoDoc = String(tipo || 'otro');
    if (!TIPOS_DOCUMENTO.includes(tipoDoc)) throw new Error(`Tipo de documento inválido: ${tipoDoc}.`);
    const sha256 = crypto.createHash('sha256').update(plano).digest('hex');
    const dir = this.dirPrivadoFn();
    fs.mkdirSync(dir, { recursive: true });
    const nombreCifrado = `${crypto.randomUUID()}.enc`;
    const ruta = path.join(dir, nombreCifrado);
    fs.writeFileSync(ruta, cifrarBufferBackup(plano, this.secret));
    const id = this.documentoRepo.create({
      sociedad_id: sociedad_id ? Number(sociedad_id) : null,
      expediente_id: expediente_id ? Number(expediente_id) : null,
      tipo: tipoDoc,
      titulo: String(titulo || nombre).trim(),
      es_privado: es_privado ? 1 : 0,
      archivo_nombre: nombre,
      archivo_cifrado_path: nombreCifrado,
      sha256,
      firma_id: firma_id ? Number(firma_id) : null,
      creado_en: ahoraIso(),
    }, user);
    return this.getDocumento(id);
  }

  _tieneAccesoPrivado(doc, user) {
    if (!user) return false;
    if (hasPermission(user, 'legal.privado') || hasPermission(user, '*') || user.es_admin) return true;
    const reglas = this.accesoRepo.query().all();
    const uid = Number(user.id || 0);
    const gid = Number(user.grupo_id || 0);
    return reglas.some((r) => {
      const sobreDoc = r.documento_id && Number(r.documento_id) === Number(doc.id);
      const sobreExp = r.expediente_id && doc.expediente_id && Number(r.expediente_id) === Number(doc.expediente_id);
      if (!sobreDoc && !sobreExp) return false;
      return (uid && Number(r.usuario_id || 0) === uid) || (gid && Number(r.grupo_id || 0) === gid);
    });
  }

  /**
   * Descarga un documento: si es privado exige `legal.privado` o acceso
   * explícito en `legal_accesos`; descifra al vuelo y verifica el SHA-256.
   */
  descargarDocumento(id, user = null) {
    const doc = this.documentoRepo.findById(Number(id));
    if (!doc) return null;
    if (Number(doc.es_privado) === 1 && !this._tieneAccesoPrivado(doc, user)) {
      throw err403('Este documento es privado: se requiere permiso legal.privado o un acceso explícito.');
    }
    const ruta = path.join(this.dirPrivadoFn(), doc.archivo_cifrado_path);
    if (!fs.existsSync(ruta)) throw new Error('El archivo cifrado del documento no se encontró en el servidor.');
    let plano;
    try {
      plano = descifrarBufferBackup(fs.readFileSync(ruta), this.secret);
    } catch {
      throw new Error('No se pudo descifrar el documento: clave incorrecta o contenido alterado.');
    }
    const sha = crypto.createHash('sha256').update(plano).digest('hex');
    if (sha !== doc.sha256) throw new Error('El contenido descifrado no coincide con el SHA-256 registrado.');
    return { documento: { ...doc, archivo_cifrado_path: undefined }, contenido: plano };
  }

  deleteDocumento(id) {
    const doc = this.documentoRepo.findById(Number(id));
    if (!doc) return false;
    try { fs.rmSync(path.join(this.dirPrivadoFn(), doc.archivo_cifrado_path), { force: true }); } catch { /* best effort */ }
    return this.documentoRepo.delete(doc.id);
  }

  // ── DFE (Domicilio Fiscal Electrónico) ─────────────────────────────────────

  listDfeRegistros({ estado = null } = {}) {
    const qb = this.dfeRepo.query('d')
      .select('d.*', "COALESCE(s.denominacion, '') as sociedad_nombre")
      .leftJoin('legal_sociedades', 's', 's.id', 'd.sociedad_id')
      .orderBy('d.id', 'DESC');
    if (estado) qb.where('d.estado', String(estado));
    return qb.all();
  }

  createDfeRegistro(b = {}, user = null) {
    const ahora = ahoraIso();
    const id = this.dfeRepo.create({
      sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
      cuit: String(b.cuit || '').trim(),
      organismo: String(b.organismo || 'ARCA'),
      correo_vinculado: String(b.correo_vinculado || '').trim(),
      ultima_revision_en: b.ultima_revision_en ? String(b.ultima_revision_en).slice(0, 10) : '',
      frecuencia_revision_dias: Math.max(1, Math.trunc(Number(b.frecuencia_revision_dias) || 7)),
      estado: ['Activo', 'Revisar', 'Inactivo'].includes(b.estado) ? b.estado : 'Activo',
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.dfeRepo.findById(id);
  }

  updateDfeRegistro(id, b = {}, user = null) {
    const ex = this.dfeRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.cuit !== undefined) patch.cuit = String(b.cuit || '').trim();
    if (b.correo_vinculado !== undefined) patch.correo_vinculado = String(b.correo_vinculado || '').trim();
    if (b.organismo !== undefined) patch.organismo = b.organismo;
    if (b.sociedad_id !== undefined) patch.sociedad_id = b.sociedad_id ? Number(b.sociedad_id) : null;
    if (b.ultima_revision_en !== undefined) patch.ultima_revision_en = b.ultima_revision_en ? String(b.ultima_revision_en).slice(0, 10) : '';
    if (b.frecuencia_revision_dias !== undefined) patch.frecuencia_revision_dias = Math.max(1, Math.trunc(Number(b.frecuencia_revision_dias) || 7));
    if (b.estado !== undefined) patch.estado = b.estado;
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.dfeRepo.update(ex.id, patch, user);
    return this.dfeRepo.findById(ex.id);
  }

  /** Botón rápido «Marcar revisado hoy»: actualiza ultima_revision_en (y vuelve a Activo). */
  marcarDfeRevisado(id, user = null) {
    const ex = this.dfeRepo.findById(Number(id));
    if (!ex) return null;
    this.dfeRepo.update(ex.id, { ultima_revision_en: new Date().toISOString().slice(0, 10), estado: 'Activo', actualizado_en: ahoraIso() }, user);
    return this.dfeRepo.findById(ex.id);
  }

  deleteDfeRegistro(id) {
    return this.dfeRepo.delete(Number(id));
  }

  // ── Intimaciones ───────────────────────────────────────────────────────────

  listIntimaciones({ estado = null } = {}) {
    const qb = this.intimacionRepo.query('i')
      .select('i.*', "COALESCE(s.denominacion, '') as sociedad_nombre")
      .leftJoin('legal_sociedades', 's', 's.id', 'i.sociedad_id')
      .orderBy('i.fecha_notificacion', 'DESC').orderBy('i.id', 'DESC');
    if (estado) qb.where('i.estado', String(estado));
    return qb.all();
  }

  createIntimacion(b = {}, user = null) {
    const fechaNotif = String(b.fecha_notificacion || '').slice(0, 10);
    if (!fechaNotif) throw new Error('La fecha de notificación es obligatoria.');
    const ahora = ahoraIso();
    const id = this.intimacionRepo.create({
      sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
      dfe_id: b.dfe_id ? Number(b.dfe_id) : null,
      organismo: String(b.organismo || 'ARCA'),
      numero_actuacion: String(b.numero_actuacion || '').trim(),
      tipo: ['intimacion', 'requerimiento', 'notificacion_dfe', 'embargo', 'otro'].includes(b.tipo) ? b.tipo : 'intimacion',
      fecha_notificacion: fechaNotif,
      plazo_dias_habiles: b.plazo_dias_habiles ? Math.max(0, Math.trunc(Number(b.plazo_dias_habiles))) : null,
      fecha_vencimiento: b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : '',
      estado: ['Abierta', 'En descargo', 'Respondida', 'Cerrada'].includes(b.estado) ? b.estado : 'Abierta',
      resumen: String(b.resumen || '').trim(),
      documento_id: b.documento_id ? Number(b.documento_id) : null,
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.intimacionRepo.findById(id);
  }

  updateIntimacion(id, b = {}, user = null) {
    const ex = this.intimacionRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.estado !== undefined) patch.estado = b.estado;
    if (b.fecha_vencimiento !== undefined) patch.fecha_vencimiento = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : '';
    if (b.resumen !== undefined) patch.resumen = String(b.resumen || '').trim();
    if (b.documento_id !== undefined) patch.documento_id = b.documento_id ? Number(b.documento_id) : null;
    if (b.sociedad_id !== undefined) patch.sociedad_id = b.sociedad_id ? Number(b.sociedad_id) : null;
    if (b.dfe_id !== undefined) patch.dfe_id = b.dfe_id ? Number(b.dfe_id) : null;
    this.intimacionRepo.update(ex.id, patch, user);
    return this.intimacionRepo.findById(ex.id);
  }

  deleteIntimacion(id) {
    return this.intimacionRepo.delete(Number(id));
  }

  // ── Planes de pago ARCA ────────────────────────────────────────────────────

  listPlanesPago() {
    return this.planRepo.query('p')
      .select('p.*', "COALESCE(s.denominacion, '') as sociedad_nombre")
      .leftJoin('legal_sociedades', 's', 's.id', 'p.sociedad_id')
      .orderBy('p.id', 'DESC')
      .all();
  }

  getPlanPago(id) {
    const plan = this.planRepo.findById(Number(id));
    if (!plan) return null;
    const cuotas = this.cuotaRepo.query().where('plan_id', plan.id).orderBy('numero_cuota', 'ASC').all();
    return { ...plan, cuotas };
  }

  createPlanPago(b = {}, user = null) {
    const cantidad = Math.max(1, Math.trunc(Number(b.cantidad_cuotas) || 1));
    const montoTotal = Math.max(0, Number(b.monto_total) || 0);
    const primera = String(b.fecha_primera_cuota || '').slice(0, 10);
    if (!primera) throw new Error('La fecha de la primera cuota es obligatoria para generar el plan.');
    const ahora = ahoraIso();
    return this.planRepo.transaction(() => {
      const planId = this.planRepo.create({
        sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
        organismo: String(b.organismo || 'ARCA'),
        numero_plan: String(b.numero_plan || '').trim(),
        tributo: String(b.tributo || '').trim(),
        monto_total: montoTotal,
        cantidad_cuotas: cantidad,
        cbu_alias: String(b.cbu_alias || '').trim(),
        estado: 'Activo',
        observaciones: String(b.observaciones || '').trim(),
        creado_en: ahora,
        actualizado_en: ahora,
      }, user);
      const base = Math.round((montoTotal / cantidad) * 100) / 100;
      const [anio0, mes0, dia0] = primera.split('-').map(Number);
      for (let n = 1; n <= cantidad; n++) {
        const fecha = new Date(Date.UTC(anio0, (mes0 - 1) + (n - 1), 1));
        const diasMes = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth() + 1, 0)).getUTCDate();
        fecha.setUTCDate(Math.min(dia0 || 1, diasMes));
        const monto = n === cantidad ? Math.round((montoTotal - base * (cantidad - 1)) * 100) / 100 : base;
        this.cuotaRepo.create({
          plan_id: planId,
          numero_cuota: n,
          fecha_vencimiento: fecha.toISOString().slice(0, 10),
          monto_total: monto,
          estado: ESTADOS_CUOTA_PLAN.PENDIENTE,
          fecha_pago: '',
        }, user);
      }
      return this.getPlanPago(planId);
    });
  }

  updatePlanPago(id, b = {}, user = null) {
    const ex = this.planRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.estado !== undefined) patch.estado = b.estado;
    if (b.numero_plan !== undefined) patch.numero_plan = String(b.numero_plan || '').trim();
    if (b.tributo !== undefined) patch.tributo = String(b.tributo || '').trim();
    if (b.cbu_alias !== undefined) patch.cbu_alias = String(b.cbu_alias || '').trim();
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.planRepo.update(ex.id, patch, user);
    return this.getPlanPago(ex.id);
  }

  deletePlanPago(id) {
    return this.planRepo.delete(Number(id));
  }

  /**
   * Marca una cuota como Pagada; si todas quedan pagadas, el plan pasa a Cancelado.
   */
  pagarCuota(planId, cuotaId, b = {}, user = null) {
    const cuota = this.cuotaRepo.findById(Number(cuotaId));
    if (!cuota || Number(cuota.plan_id) !== Number(planId)) return null;
    return this.cuotaRepo.transaction(() => {
      this.cuotaRepo.update(cuota.id, {
        estado: 'Pagada',
        fecha_pago: String(b.fecha_pago || new Date().toISOString().slice(0, 10)).slice(0, 10),
      }, user);
      const cuotas = this.cuotaRepo.query().where('plan_id', Number(planId)).all();
      if (cuotas.length && cuotas.every((c) => c.estado === 'Pagada')) {
        this.planRepo.update(Number(planId), { estado: ESTADOS_PLAN_PAGO.CANCELADO, actualizado_en: ahoraIso() }, user);
      }
      return this.getPlanPago(Number(planId));
    });
  }

  // ── Accesos ────────────────────────────────────────────────────────────────

  listAccesos() {
    return this.accesoRepo.query().orderBy('id', 'DESC').all();
  }

  createAcceso(b = {}, user = null) {
    const nivel = String(b.nivel || 'ver');
    if (!['ver', 'descargar'].includes(nivel)) throw new Error(`Nivel inválido: ${nivel}.`);
    const id = this.accesoRepo.create({
      documento_id: b.documento_id ? Number(b.documento_id) : null,
      expediente_id: b.expediente_id ? Number(b.expediente_id) : null,
      usuario_id: b.usuario_id ? Number(b.usuario_id) : null,
      grupo_id: b.grupo_id ? Number(b.grupo_id) : null,
      nivel,
      creado_en: ahoraIso(),
    }, user);
    return this.accesoRepo.findById(id);
  }

  deleteAcceso(id) {
    return this.accesoRepo.delete(Number(id));
  }
}

export const defaultLegalService = new LegalService();
