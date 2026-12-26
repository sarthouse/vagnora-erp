import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_BORRADOR_LEGAL, ESTADOS_COMUNICACION_LEGAL, ESTADOS_CREDITO_CONCURSO, ESTADOS_CUOTA_PLAN, ESTADOS_LIBRO_ASIENTO, ESTADOS_PLAN_PAGO } from '../../../core/stateMachine.js';
import { ENV } from '../../../config/env.js';
import { cifrarBufferBackup, descifrarBufferBackup } from '../../../core/backupCrypto.js';
import { hasPermission } from '../../base/services/authService.js';
import { DB_DIR, getCurrentDbName } from '../../../db.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { DocumentAssemblerService } from '../../proyectos/services/contratoService.js';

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
    this.comunicacionRepo = deps.comunicacionRepo || new BaseRepository({ model: MODELS.legal_comunicaciones });
    this.participacionRepo = deps.participacionRepo || new BaseRepository({ model: MODELS.legal_participaciones });
    this.partMovRepo = deps.partMovRepo || new BaseRepository({ model: MODELS.legal_participacion_movimientos });
    this.concursoRepo = deps.concursoRepo || new BaseRepository({ model: MODELS.legal_concursos });
    this.creditoConcursoRepo = deps.creditoConcursoRepo || new BaseRepository({ model: MODELS.legal_creditos_concurso });
    this.actuacionRepo = deps.actuacionRepo || new BaseRepository({ model: MODELS.legal_actuaciones });
    this.borradorRepo = deps.borradorRepo || new BaseRepository({ model: MODELS.legal_borradores });
    this.libroRepo = deps.libroRepo || new BaseRepository({ model: MODELS.legal_libros });
    this.libroAsientoRepo = deps.libroAsientoRepo || new BaseRepository({ model: MODELS.legal_libro_asientos });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.assembler = deps.assembler || new DocumentAssemblerService();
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

  // ── Comunicaciones (§37): a socios / públicas / registrales ───────────────

  _estadoComunicacionDerivado(c, hoy = null) {
    const hoyStr = String(hoy || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (c.estado === ESTADOS_COMUNICACION_LEGAL.PROGRAMADA && c.fecha_limite && String(c.fecha_limite).slice(0, 10) < hoyStr) return 'Vencida';
    return c.estado;
  }

  listComunicaciones({ sociedad_id = null, estado = null, tipo = null, hoy = null } = {}) {
    const qb = this.comunicacionRepo.query('lc')
      .select('lc.*', "COALESCE(s.denominacion, '') as sociedad_nombre")
      .leftJoin('legal_sociedades', 's', 's.id', 'lc.sociedad_id')
      .orderBy('lc.fecha_limite', 'ASC').orderBy('lc.id', 'DESC');
    if (sociedad_id) qb.where('lc.sociedad_id', Number(sociedad_id));
    if (tipo) qb.where('lc.tipo', String(tipo));
    let rows = qb.limit(1000).all();
    rows = rows.map((r) => ({ ...r, estado_derivado: this._estadoComunicacionDerivado(r, hoy) }));
    if (estado) rows = rows.filter((r) => r.estado_derivado === String(estado) || r.estado === String(estado));
    return rows;
  }

  createComunicacion(b = {}, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título de la comunicación es obligatorio.');
    const ahora = ahoraIso();
    const id = this.comunicacionRepo.create({
      sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
      expediente_id: b.expediente_id ? Number(b.expediente_id) : null,
      tipo: ['a_socios', 'publica', 'registral', 'otra'].includes(b.tipo) ? b.tipo : 'a_socios',
      canal: String(b.canal || '').trim(),
      titulo,
      destinatarios: String(b.destinatarios || '').trim(),
      fecha_limite: b.fecha_limite ? String(b.fecha_limite).slice(0, 10) : '',
      fecha_publicacion: b.fecha_publicacion ? String(b.fecha_publicacion).slice(0, 10) : '',
      estado: Object.values(ESTADOS_COMUNICACION_LEGAL).includes(b.estado) ? b.estado : ESTADOS_COMUNICACION_LEGAL.PROGRAMADA,
      documento_id: b.documento_id ? Number(b.documento_id) : null,
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.comunicacionRepo.findById(id);
  }

  updateComunicacion(id, b = {}, user = null) {
    const ex = this.comunicacionRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.tipo !== undefined && ['a_socios', 'publica', 'registral', 'otra'].includes(b.tipo)) patch.tipo = b.tipo;
    if (b.canal !== undefined) patch.canal = String(b.canal || '').trim();
    if (b.titulo !== undefined) patch.titulo = String(b.titulo || '').trim() || ex.titulo;
    if (b.destinatarios !== undefined) patch.destinatarios = String(b.destinatarios || '').trim();
    if (b.fecha_limite !== undefined) patch.fecha_limite = b.fecha_limite ? String(b.fecha_limite).slice(0, 10) : '';
    if (b.fecha_publicacion !== undefined) patch.fecha_publicacion = b.fecha_publicacion ? String(b.fecha_publicacion).slice(0, 10) : '';
    if (b.estado !== undefined && Object.values(ESTADOS_COMUNICACION_LEGAL).includes(b.estado)) patch.estado = b.estado;
    if (b.documento_id !== undefined) patch.documento_id = b.documento_id ? Number(b.documento_id) : null;
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.comunicacionRepo.update(ex.id, patch, user);
    return this.comunicacionRepo.findById(ex.id);
  }

  deleteComunicacion(id) {
    return this.comunicacionRepo.delete(Number(id));
  }

  // ── Participaciones y movimientos (§37) ────────────────────────────────────

  listParticipaciones(sociedadId) {
    const rows = this.participacionRepo.query()
      .where('sociedad_id', Number(sociedadId))
      .orderBy('titular_nombre', 'ASC').orderBy('id', 'ASC')
      .limit(1000).all();
    const total = rows.filter((r) => Number(r.activa) !== 0).reduce((a, r) => a + Number(r.cantidad || 0), 0);
    return rows.map((r) => ({
      ...r,
      porcentaje: total > 0 ? Math.round((Number(r.cantidad || 0) / total) * 10000) / 100 : 0,
    }));
  }

  getParticipacion(id) {
    const row = this.participacionRepo.findById(Number(id));
    if (!row) return null;
    const movimientos = this.partMovRepo.query().where('participacion_id', row.id).orderBy('fecha', 'DESC').orderBy('id', 'DESC').all();
    const total = this.participacionRepo.query().where('sociedad_id', row.sociedad_id).where('activa', 1).limit(10000).all()
      .reduce((a, r) => a + Number(r.cantidad || 0), 0);
    return { ...row, porcentaje: total > 0 ? Math.round((Number(row.cantidad || 0) / total) * 10000) / 100 : 0, movimientos };
  }

  _titularNombre(b) {
    const contactoId = b.titular_contacto_id ? Number(b.titular_contacto_id) : null;
    if (contactoId) {
      const c = this.contactoRepo.findById(contactoId);
      if (!c) throw new Error('El titular indicado no existe.');
      return { titular_contacto_id: contactoId, titular_nombre: String(c.nombre || `Contacto #${contactoId}`) };
    }
    const nombre = String(b.titular_nombre || '').trim();
    if (!nombre) throw new Error('Indicá el titular de la participación.');
    return { titular_contacto_id: null, titular_nombre: nombre };
  }

  createParticipacion(b = {}, user = null) {
    if (!b.sociedad_id || !this.sociedadRepo.findById(Number(b.sociedad_id))) {
      throw new Error('La sociedad de la participación no existe.');
    }
    const titular = this._titularNombre(b);
    const ahora = ahoraIso();
    const id = this.participacionRepo.create({
      sociedad_id: Number(b.sociedad_id),
      ...titular,
      instrumento: ['acciones', 'cuotas', 'otro'].includes(b.instrumento) ? b.instrumento : 'acciones',
      clase: String(b.clase || '').trim(),
      cantidad: Math.max(0, Number(b.cantidad || 0)),
      valor_nominal: Math.max(0, Number(b.valor_nominal || 0)),
      activa: b.activa === undefined ? 1 : (b.activa ? 1 : 0),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.getParticipacion(id);
  }

  _buscarOCrearParticipacionDestino({ sociedad_id, titular_contacto_id, titular_nombre, instrumento, clase, valor_nominal }, user) {
    const existentes = this.participacionRepo.query()
      .where('sociedad_id', Number(sociedad_id))
      .where('titular_nombre', String(titular_nombre || ''))
      .limit(100).all();
    const misma = existentes.find((r) => r.instrumento === instrumento && String(r.clase || '') === String(clase || ''));
    if (misma) return misma;
    const ahora = ahoraIso();
    const id = this.participacionRepo.create({
      sociedad_id: Number(sociedad_id),
      titular_contacto_id: titular_contacto_id || null,
      titular_nombre: String(titular_nombre || ''),
      instrumento,
      clase: String(clase || ''),
      cantidad: 0,
      valor_nominal: Math.max(0, Number(valor_nominal || 0)),
      activa: 1,
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.participacionRepo.findById(id);
  }

  /**
   * Movimiento de participaciones: emisión/aumento suma, reducción/cancelación
   * resta (nunca bajo cero), transferencia mueve entre titulares creando la
   * participación destino si no existe, y prenda/embargo solo anota.
   */
  registrarMovimientoParticipacion(participacionId, b = {}, user = null) {
    const part = this.participacionRepo.findById(Number(participacionId));
    if (!part) return null;
    const tipo = String(b.tipo || 'emision');
    if (!['emision', 'aumento', 'reduccion', 'transferencia', 'recepcion_transferencia', 'prenda', 'embargo', 'cancelacion'].includes(tipo)) {
      throw new Error(`Tipo de movimiento inválido: ${tipo}.`);
    }
    const cantidad = Math.max(0, Number(b.cantidad || 0));
    if (!(cantidad > 0)) throw new Error('La cantidad del movimiento debe ser mayor a cero.');
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const ahora = ahoraIso();
    return this.participacionRepo.transaction(() => {
      const actual = Number(part.cantidad || 0);
      let destino = null;
      if (tipo === 'transferencia') {
        const dest = this._titularNombre({ titular_contacto_id: b.otro_titular_contacto_id, titular_nombre: b.otro_titular_nombre });
        if (cantidad > actual + 1e-9) throw new Error('La cantidad a transferir supera la tenencia del titular origen.');
        destino = this._buscarOCrearParticipacionDestino({
          sociedad_id: part.sociedad_id,
          titular_contacto_id: dest.titular_contacto_id,
          titular_nombre: dest.titular_nombre,
          instrumento: part.instrumento,
          clase: part.clase || '',
          valor_nominal: part.valor_nominal || 0,
        }, user);
        this.participacionRepo.update(destino.id, { cantidad: Number(destino.cantidad || 0) + cantidad, actualizado_en: ahora }, user);
        this.partMovRepo.create({
          participacion_id: destino.id, sociedad_id: part.sociedad_id, tipo: 'recepcion_transferencia',
          fecha, cantidad, otro_titular_contacto_id: part.titular_contacto_id || null,
          otro_titular_nombre: part.titular_nombre, documento_id: b.documento_id ? Number(b.documento_id) : null,
          comunicado_registro_fecha: b.comunicado_registro_fecha ? String(b.comunicado_registro_fecha).slice(0, 10) : '',
          observaciones: String(b.observaciones || '').trim(), creado_en: ahora,
        }, user);
      }
      let nuevaCantidad = actual;
      if (['emision', 'aumento', 'recepcion_transferencia'].includes(tipo)) nuevaCantidad = actual + cantidad;
      else if (['reduccion', 'cancelacion', 'transferencia'].includes(tipo)) {
        if (cantidad > actual + 1e-9) throw new Error('La cantidad del movimiento supera la tenencia actual.');
        nuevaCantidad = actual - cantidad;
      }
      this.participacionRepo.update(part.id, { cantidad: Math.round(nuevaCantidad * 10000) / 10000, actualizado_en: ahora }, user);
      const movId = this.partMovRepo.create({
        participacion_id: part.id, sociedad_id: part.sociedad_id, tipo,
        fecha, cantidad,
        otro_titular_contacto_id: destino?.titular_contacto_id || (b.otro_titular_contacto_id ? Number(b.otro_titular_contacto_id) : null),
        otro_titular_nombre: destino ? destino.titular_nombre : String(b.otro_titular_nombre || '').trim(),
        documento_id: b.documento_id ? Number(b.documento_id) : null,
        comunicado_registro_fecha: b.comunicado_registro_fecha ? String(b.comunicado_registro_fecha).slice(0, 10) : '',
        observaciones: String(b.observaciones || '').trim(), creado_en: ahora,
      }, user);
      return this.partMovRepo.findById(movId);
    });
  }

  // ── Concurso / quiebra (Ley 24.522) ────────────────────────────────────────

  createConcurso(b = {}, user = null) {
    const expediente = b.expediente_id ? this.expedienteRepo.findById(Number(b.expediente_id)) : null;
    if (!expediente) throw new Error('El expediente del concurso no existe.');
    const tipoConcurso = ['concurso', 'quiebra', 'ape'].includes(b.tipo_concurso) ? b.tipo_concurso : null;
    if (!tipoConcurso) throw new Error('Indicá el tipo de concurso (concurso, quiebra o ape).');
    if (tipoConcurso !== 'ape' && !['concurso', 'quiebra'].includes(expediente.tipo)) {
      throw new Error('El expediente debe ser de tipo concurso o quiebra (o el concurso debe ser un APE).');
    }
    if (this.concursoRepo.query().where('expediente_id', expediente.id).get()) {
      throw new Error('Este expediente ya tiene un detalle concursal cargado.');
    }
    const ahora = ahoraIso();
    const id = this.concursoRepo.create({
      expediente_id: expediente.id,
      tipo_concurso: tipoConcurso,
      juzgado: String(b.juzgado || expediente.juzgado || '').trim(),
      sindico_nombre: String(b.sindico_nombre || '').trim(),
      sindico_contacto_id: b.sindico_contacto_id ? Number(b.sindico_contacto_id) : null,
      estado_etapa: ['Apertura', 'Verificacion', 'Informe_sindico', 'Exclusividad', 'Propuesta', 'Acuerdo', 'Homologado', 'Realizacion', 'Cierre', 'otro'].includes(b.estado_etapa) ? b.estado_etapa : 'Apertura',
      fecha_apertura: b.fecha_apertura ? String(b.fecha_apertura).slice(0, 10) : '',
      fecha_edictos_hasta: b.fecha_edictos_hasta ? String(b.fecha_edictos_hasta).slice(0, 10) : '',
      fecha_verificacion_hasta: b.fecha_verificacion_hasta ? String(b.fecha_verificacion_hasta).slice(0, 10) : '',
      fecha_informe_sindico: b.fecha_informe_sindico ? String(b.fecha_informe_sindico).slice(0, 10) : '',
      fecha_exclusividad_hasta: b.fecha_exclusividad_hasta ? String(b.fecha_exclusividad_hasta).slice(0, 10) : '',
      fecha_homologacion: b.fecha_homologacion ? String(b.fecha_homologacion).slice(0, 10) : '',
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.getConcurso(id);
  }

  getConcurso(id) {
    const concurso = this.concursoRepo.findById(Number(id));
    if (!concurso) return null;
    const creditos = this.creditoConcursoRepo.query().where('concurso_id', concurso.id).orderBy('id', 'DESC').all();
    const resumen = { presentado: 0, admitido: 0, observado: 0, rechazado: 0 };
    for (const c of creditos) {
      resumen.presentado += Number(c.monto_presentado || 0);
      const clave = String(c.estado || ESTADOS_CREDITO_CONCURSO.PRESENTADO).toLowerCase();
      if (clave !== 'presentado' && clave in resumen) resumen[clave] += Number(c.monto_presentado || 0);
    }
    resumen.admitido_monto = creditos.reduce((a, c) => a + Number(c.monto_admitido || 0), 0);
    return { ...concurso, creditos, resumen_creditos: resumen };
  }

  listConcursos() {
    return this.concursoRepo.query('lc')
      .select('lc.*', "COALESCE(e.caratula, '') as expediente_caratula")
      .leftJoin('legal_expedientes', 'e', 'e.id', 'lc.expediente_id')
      .orderBy('lc.id', 'DESC').limit(1000).all();
  }

  updateConcurso(id, b = {}, user = null) {
    const ex = this.concursoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.juzgado !== undefined) patch.juzgado = String(b.juzgado || '').trim();
    if (b.sindico_nombre !== undefined) patch.sindico_nombre = String(b.sindico_nombre || '').trim();
    if (b.sindico_contacto_id !== undefined) patch.sindico_contacto_id = b.sindico_contacto_id ? Number(b.sindico_contacto_id) : null;
    if (b.estado_etapa !== undefined && ['Apertura', 'Verificacion', 'Informe_sindico', 'Exclusividad', 'Propuesta', 'Acuerdo', 'Homologado', 'Realizacion', 'Cierre', 'otro'].includes(b.estado_etapa)) patch.estado_etapa = b.estado_etapa;
    for (const campo of ['fecha_apertura', 'fecha_edictos_hasta', 'fecha_verificacion_hasta', 'fecha_informe_sindico', 'fecha_exclusividad_hasta', 'fecha_homologacion']) {
      if (b[campo] !== undefined) patch[campo] = b[campo] ? String(b[campo]).slice(0, 10) : '';
    }
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.concursoRepo.update(ex.id, patch, user);
    return this.getConcurso(ex.id);
  }

  createCreditoConcurso(concursoId, b = {}, user = null) {
    const concurso = this.concursoRepo.findById(Number(concursoId));
    if (!concurso) return null;
    const nombre = String(b.acreedor_nombre || '').trim()
      || (b.acreedor_contacto_id ? String(this.contactoRepo.findById(Number(b.acreedor_contacto_id))?.nombre || '') : '');
    if (!nombre) throw new Error('Indicá el acreedor del crédito concursal.');
    const ahora = ahoraIso();
    const id = this.creditoConcursoRepo.create({
      concurso_id: concurso.id,
      acreedor_contacto_id: b.acreedor_contacto_id ? Number(b.acreedor_contacto_id) : null,
      acreedor_nombre: nombre,
      monto_presentado: Math.max(0, Number(b.monto_presentado || 0)),
      monto_admitido: Math.max(0, Number(b.monto_admitido || 0)),
      estado: Object.values(ESTADOS_CREDITO_CONCURSO).includes(b.estado) ? b.estado : ESTADOS_CREDITO_CONCURSO.PRESENTADO,
      fecha_presentacion: b.fecha_presentacion ? String(b.fecha_presentacion).slice(0, 10) : '',
      fecha_resolucion: b.fecha_resolucion ? String(b.fecha_resolucion).slice(0, 10) : '',
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.creditoConcursoRepo.findById(id);
  }

  updateCreditoConcurso(id, b = {}, user = null) {
    const ex = this.creditoConcursoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.estado !== undefined && Object.values(ESTADOS_CREDITO_CONCURSO).includes(b.estado)) patch.estado = b.estado;
    if (b.monto_admitido !== undefined) patch.monto_admitido = Math.max(0, Number(b.monto_admitido || 0));
    if (b.monto_presentado !== undefined) patch.monto_presentado = Math.max(0, Number(b.monto_presentado || 0));
    if (b.fecha_resolucion !== undefined) patch.fecha_resolucion = b.fecha_resolucion ? String(b.fecha_resolucion).slice(0, 10) : '';
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.creditoConcursoRepo.update(ex.id, patch, user);
    return this.creditoConcursoRepo.findById(ex.id);
  }

  deleteCreditoConcurso(id) {
    return this.creditoConcursoRepo.delete(Number(id));
  }

  // ── Actuaciones: peritos, inspecciones y sindicatura (§37) ────────────────

  listActuaciones({ expediente_id = null, sociedad_id = null, estado = null } = {}) {
    const qb = this.actuacionRepo.query().orderBy('fecha_vencimiento', 'ASC').orderBy('id', 'DESC');
    if (expediente_id) qb.where('expediente_id', Number(expediente_id));
    if (sociedad_id) qb.where('sociedad_id', Number(sociedad_id));
    if (estado) qb.where('estado', String(estado));
    return qb.limit(1000).all();
  }

  createActuacion(b = {}, user = null) {
    const profesional = String(b.profesional_organismo || '').trim();
    if (!profesional) throw new Error('Indicá el profesional u organismo de la actuación.');
    const OTRO_ACTUACION = 'otro';
    const tipoActuacion = ['perito', 'inspeccion_organismo', 'sindicatura', OTRO_ACTUACION].includes(b.tipo) ? b.tipo : OTRO_ACTUACION;
    const plazoDias = Math.max(0, Math.trunc(Number(b.plazo_dias ?? 30) || 0));
    const fechaInicio = b.fecha_inicio ? String(b.fecha_inicio).slice(0, 10) : '';
    let fechaVencimiento = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : '';
    if (!fechaVencimiento && fechaInicio && plazoDias > 0) {
      const f = new Date(`${fechaInicio}T00:00:00Z`);
      if (!Number.isNaN(f.getTime())) {
        f.setUTCDate(f.getUTCDate() + plazoDias);
        fechaVencimiento = f.toISOString().slice(0, 10);
      }
    }
    const ahora = ahoraIso();
    const id = this.actuacionRepo.create({
      expediente_id: b.expediente_id ? Number(b.expediente_id) : null,
      sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
      tipo: tipoActuacion,
      profesional_organismo: profesional,
      contacto_id: b.contacto_id ? Number(b.contacto_id) : null,
      fecha_inicio: fechaInicio,
      plazo_dias: plazoDias,
      fecha_vencimiento: fechaVencimiento,
      fecha_informe: b.fecha_informe ? String(b.fecha_informe).slice(0, 10) : '',
      informe_documento_id: b.informe_documento_id ? Number(b.informe_documento_id) : null,
      resultado: String(b.resultado || '').trim(),
      honorarios: Math.max(0, Number(b.honorarios || 0)),
      estado: ['En curso', 'Presentado', 'Cerrado'].includes(b.estado) ? b.estado : 'En curso',
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.actuacionRepo.findById(id);
  }

  updateActuacion(id, b = {}, user = null) {
    const ex = this.actuacionRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.profesional_organismo !== undefined) patch.profesional_organismo = String(b.profesional_organismo || '').trim() || ex.profesional_organismo;
    if (b.fecha_vencimiento !== undefined) patch.fecha_vencimiento = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : '';
    if (b.fecha_informe !== undefined) patch.fecha_informe = b.fecha_informe ? String(b.fecha_informe).slice(0, 10) : '';
    if (b.informe_documento_id !== undefined) patch.informe_documento_id = b.informe_documento_id ? Number(b.informe_documento_id) : null;
    if (b.resultado !== undefined) patch.resultado = String(b.resultado || '').trim();
    if (b.honorarios !== undefined) patch.honorarios = Math.max(0, Number(b.honorarios || 0));
    if (b.estado !== undefined && ['En curso', 'Presentado', 'Cerrado'].includes(b.estado)) patch.estado = b.estado;
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.actuacionRepo.update(ex.id, patch, user);
    return this.actuacionRepo.findById(ex.id);
  }

  deleteActuacion(id) {
    return this.actuacionRepo.delete(Number(id));
  }

  // ── Borradores legales desde plantilla (§37) ───────────────────────────────

  _variablesSociedad(sociedadId) {
    const sociedad = sociedadId ? this.sociedadRepo.findById(Number(sociedadId)) : null;
    if (!sociedad) return {};
    const partes = this.listParticipaciones(sociedad.id);
    const sociosTxt = partes
      .filter((p) => Number(p.cantidad || 0) > 0)
      .map((p) => `${p.titular_nombre} (${p.porcentaje}%)`)
      .join(', ');
    return {
      'sociedad.denominacion': sociedad.denominacion || '',
      'sociedad.cuit': sociedad.cuit || '',
      'sociedad.tipo': sociedad.tipo || '',
      'sociedad.fecha_constitucion': sociedad.fecha_constitucion || '',
      'sociedad.socios': sociosTxt,
    };
  }

  generarBorradorLegal(b = {}, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título del borrador legal es obligatorio.');
    let contenido = '';
    if (b.plantilla_id) {
      contenido = this.assembler.ensamblarHtml({
        plantilla_id: Number(b.plantilla_id),
        variables: this._variablesSociedad(b.sociedad_id),
      });
    } else {
      contenido = sanitizeRichHtml(String(b.contenido_html || ''));
    }
    const ahora = ahoraIso();
    const id = this.borradorRepo.create({
      sociedad_id: b.sociedad_id ? Number(b.sociedad_id) : null,
      expediente_id: b.expediente_id ? Number(b.expediente_id) : null,
      plantilla_id: b.plantilla_id ? Number(b.plantilla_id) : null,
      titulo,
      tipo_documento: ['acta_asamblea', 'acta_directorio', 'acta_sindicatura', 'cesion_cuotas', 'poder', 'presentacion', 'otro'].includes(b.tipo_documento) ? b.tipo_documento : 'otro',
      contenido_html: contenido,
      estado: ESTADOS_BORRADOR_LEGAL.BORRADOR,
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.borradorRepo.findById(id);
  }

  listBorradores({ sociedad_id = null, estado = null } = {}) {
    const qb = this.borradorRepo.query().orderBy('id', 'DESC');
    if (sociedad_id) qb.where('sociedad_id', Number(sociedad_id));
    if (estado) qb.where('estado', String(estado));
    return qb.limit(1000).all();
  }

  updateBorradorLegal(id, b = {}, user = null) {
    const ex = this.borradorRepo.findById(Number(id));
    if (!ex) return null;
    if (ex.estado !== ESTADOS_BORRADOR_LEGAL.BORRADOR) throw new Error('Solo se puede editar un borrador en estado Borrador.');
    const patch = { actualizado_en: ahoraIso() };
    if (b.titulo !== undefined) patch.titulo = String(b.titulo || '').trim() || ex.titulo;
    if (b.contenido_html !== undefined) patch.contenido_html = sanitizeRichHtml(String(b.contenido_html || ''));
    this.borradorRepo.update(ex.id, patch, user);
    return this.borradorRepo.findById(ex.id);
  }

  aprobarBorradorLegal(id, user = null) {
    const ex = this.borradorRepo.findById(Number(id));
    if (!ex) return null;
    this.borradorRepo.update(ex.id, { estado: ESTADOS_BORRADOR_LEGAL.APROBADO, actualizado_en: ahoraIso() }, user);
    return this.borradorRepo.findById(ex.id);
  }

  descartarBorradorLegal(id, user = null) {
    const ex = this.borradorRepo.findById(Number(id));
    if (!ex) return null;
    this.borradorRepo.update(ex.id, { estado: ESTADOS_BORRADOR_LEGAL.DESCARTADO, actualizado_en: ahoraIso() }, user);
    return this.borradorRepo.findById(ex.id);
  }

  // ── Libros societarios (§37): folio correlativo, sin borrado ──────────────

  createLibro(b = {}, user = null) {
    if (!b.sociedad_id || !this.sociedadRepo.findById(Number(b.sociedad_id))) {
      throw new Error('La sociedad del libro no existe.');
    }
    const tipo = ['actas_asamblea', 'actas_directorio', 'actas_sindicatura', 'registro_acciones'].includes(b.tipo) ? b.tipo : 'actas_asamblea';
    const duplicado = this.libroRepo.query()
      .where('sociedad_id', Number(b.sociedad_id)).where('tipo', tipo).where('activa', 1).get();
    if (duplicado) throw new Error(`La sociedad ya tiene un libro activo de tipo ${tipo}.`);
    const ahora = ahoraIso();
    const id = this.libroRepo.create({
      sociedad_id: Number(b.sociedad_id),
      tipo,
      denominacion: String(b.denominacion || '').trim(),
      rubrica_tomo: String(b.rubrica_tomo || '').trim(),
      rubrica_folio: String(b.rubrica_folio || '').trim(),
      fecha_rubrica: b.fecha_rubrica ? String(b.fecha_rubrica).slice(0, 10) : '',
      activa: b.activa === undefined ? 1 : (b.activa ? 1 : 0),
      observaciones: String(b.observaciones || '').trim(),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.getLibro(id);
  }

  getLibro(id) {
    const libro = this.libroRepo.findById(Number(id));
    if (!libro) return null;
    const asientos = this.libroAsientoRepo.query().where('libro_id', libro.id).orderBy('folio', 'ASC').all();
    return { ...libro, asientos, proximo_folio: asientos.reduce((m, a) => Math.max(m, Number(a.folio || 0)), 0) + 1 };
  }

  listLibros({ sociedad_id = null } = {}) {
    const qb = this.libroRepo.query('lb')
      .select('lb.*', "COALESCE(s.denominacion, '') as sociedad_nombre")
      .leftJoin('legal_sociedades', 's', 's.id', 'lb.sociedad_id')
      .orderBy('lb.sociedad_id', 'ASC').orderBy('lb.tipo', 'ASC');
    if (sociedad_id) qb.where('lb.sociedad_id', Number(sociedad_id));
    return qb.limit(1000).all();
  }

  /**
   * Asienta en el libro con el folio correlativo siguiente (nunca se saltea
   * ni se reusa: la anulación conserva el folio). Si viene de un borrador,
   * este debe estar Aprobado y no asentado antes.
   */
  asentarEnLibro(libroId, b = {}, user = null) {
    const libro = this.libroRepo.findById(Number(libroId));
    if (!libro) return null;
    if (Number(libro.activa) !== 1) throw new Error('El libro no está activo.');
    return this.libroRepo.transaction(() => {
      let borrador = null;
      if (b.borrador_id) {
        borrador = this.borradorRepo.findById(Number(b.borrador_id));
        if (!borrador) throw new Error('El borrador indicado no existe.');
        if (borrador.estado !== ESTADOS_BORRADOR_LEGAL.APROBADO) {
          if (b.aprobar_borrador) {
            this.borradorRepo.update(borrador.id, { estado: ESTADOS_BORRADOR_LEGAL.APROBADO, actualizado_en: ahoraIso() }, user);
          } else {
            throw new Error('El borrador debe estar Aprobado para asentarse en el libro.');
          }
        }
        const previo = this.libroAsientoRepo.query().where('borrador_id', borrador.id).where('estado', ESTADOS_LIBRO_ASIENTO.ASENTADO).get();
        if (previo) throw new Error('Este borrador ya está asentado en un libro.');
      }
      const ultimo = this.libroAsientoRepo.query().where('libro_id', libro.id).orderBy('folio', 'DESC').get();
      const folio = Number(ultimo?.folio || 0) + 1;
      const ahora = ahoraIso();
      const id = this.libroAsientoRepo.create({
        libro_id: libro.id,
        folio,
        fecha: b.fecha ? String(b.fecha).slice(0, 10) : new Date().toISOString().slice(0, 10),
        titulo: String(b.titulo || borrador?.titulo || '').trim(),
        borrador_id: borrador ? borrador.id : null,
        documento_id: b.documento_id ? Number(b.documento_id) : null,
        firmantes_json: JSON.stringify(Array.isArray(b.firmantes) ? b.firmantes : []),
        estado: ESTADOS_LIBRO_ASIENTO.ASENTADO,
        motivo_anulacion: '',
        asentado_en: ahora,
        creado_en: ahora,
      }, user);
      return this.libroAsientoRepo.findById(id);
    });
  }

  /** Anulación fundada: el asiento queda en el libro con su folio (sin borrado). */
  anularAsientoLibro(asientoId, b = {}, user = null) {
    const ex = this.libroAsientoRepo.findById(Number(asientoId));
    if (!ex) return null;
    const motivo = String(b.motivo_anulacion || '').trim();
    if (!motivo) throw new Error('La anulación de un asiento del libro requiere motivo fundado.');
    this.libroAsientoRepo.update(ex.id, { estado: ESTADOS_LIBRO_ASIENTO.ANULADO, motivo_anulacion: motivo }, user);
    return this.libroAsientoRepo.findById(ex.id);
  }

  listAsientosLibro(libroId) {
    return this.libroAsientoRepo.query().where('libro_id', Number(libroId)).orderBy('folio', 'ASC').limit(5000).all();
  }
}

export const defaultLegalService = new LegalService();
