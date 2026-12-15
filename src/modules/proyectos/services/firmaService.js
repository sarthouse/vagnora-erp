import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { TIPOS_FIRMA_ELECTRONICA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { ENV } from '../../../config/env.js';
import { verifyPassword } from '../../base/services/authService.js';

const ENTIDADES_FIRMABLES = new Set([
  'proyecto_documento', 'venta', 'operacion_stock', 'liquidacion_recibo', 'contrato',
]);
const TIPOS_FIRMA = new Set(Object.values(TIPOS_FIRMA_ELECTRONICA));

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function sanitizeSvgPath(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length > 32000) throw badRequest('El trazo de firma excede el tamaño máximo.');
  // Solo permite comandos path SVG válidos (M/L/Q/C/Z y números/espacios/comas/puntos)
  if (!/^[MLQCZmlqcz0-9.,\s-]+$/.test(s)) throw badRequest('Formato de trazo de firma inválido.');
  return s;
}

/**
 * Firma Electrónica Nativa (Ley 25.506 Art. 5) con node:crypto (SHA-256 + HMAC-SHA256).
 * Guarda snapshot identificatorio del firmante (nombre, tipo_doc, DNI/CUIT, dirección, email)
 * y verifica integridad contra modificaciones posteriores del documento.
 * Servicio stateless: solo almacena repositorios inyectados.
 */
export class FirmaElectronicaService {
  constructor(deps = {}) {
    this.firmaRepo = deps.firmaRepo || new BaseRepository({ model: MODELS.documento_firmas });
    this.tokenRepo = deps.tokenRepo || new BaseRepository({ model: MODELS.documento_firma_tokens });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ table: 'usuarios' });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ table: 'contactos' });
    this.docRepo = deps.docRepo || new BaseRepository({ model: MODELS.proyecto_documentos });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ table: 'ventas' });
    this.opStockRepo = deps.opStockRepo || new BaseRepository({ table: 'operaciones_stock' });
    this.liqRepo = deps.liqRepo || new BaseRepository({ table: 'liquidaciones_sueldos' });
    this.secret = deps.secret || ENV.SECRET_TOKEN;
  }

  _getEntidadSnapshot(entidadTipo, entidadId) {
    if (!ENTIDADES_FIRMABLES.has(entidadTipo)) throw badRequest('Tipo de entidad no habilitado para firma.');
    const id = Number(entidadId);
    if (!id) throw badRequest('ID de entidad inválido.');

    if (entidadTipo === 'proyecto_documento') {
      const d = this.docRepo.findById(id);
      if (!d) throw badRequest('Documento no encontrado.', 404);
      return {
        label: d.titulo,
        resumen: { tipo: d.tipo, titulo: d.titulo, contenido_html: d.contenido_html, metricas_json: d.metricas_json, periodo_desde: d.periodo_desde, periodo_hasta: d.periodo_hasta },
      };
    }
    if (entidadTipo === 'venta') {
      const v = this.ventaRepo.findById(id);
      if (!v) throw badRequest('Comprobante de venta no encontrado.', 404);
      if (v.snapshot_json) {
        try { return { label: `${v.tipo_comprobante || 'Venta'} #${v.numero || v.id}`, resumen: JSON.parse(v.snapshot_json) }; } catch { /* cae al resumen */ }
      }
      return { label: `${v.tipo_comprobante || 'Venta'} #${v.numero || v.id}`, resumen: { id: v.id, numero: v.numero, total: v.total, fecha: v.fecha, contacto_id: v.contacto_id } };
    }
    if (entidadTipo === 'operacion_stock') {
      const op = this.opStockRepo.findById(id);
      if (!op) throw badRequest('Operación de stock no encontrada.', 404);
      if (op.snapshot_json) {
        try { return { label: `Remito / Op. Stock #${op.codigo || op.id}`, resumen: JSON.parse(op.snapshot_json) }; } catch { /* cae al resumen */ }
      }
      return { label: `Remito / Op. Stock #${op.codigo || op.id}`, resumen: { id: op.id, codigo: op.codigo, tipo: op.tipo, estado: op.estado } };
    }
    if (entidadTipo === 'liquidacion_recibo') {
      const l = this.liqRepo.findById(id);
      if (!l) throw badRequest('Liquidación no encontrada.', 404);
      if (l.snapshot_json) {
        try { return { label: `Recibo #${l.id} (${l.periodo || ''})`, resumen: JSON.parse(l.snapshot_json) }; } catch { /* cae al resumen */ }
      }
      return { label: `Recibo #${l.id} (${l.periodo || ''})`, resumen: { id: l.id, periodo: l.periodo, total_neto: l.total_neto } };
    }
    const contratoRepo = new BaseRepository({ table: 'contratos' });
    const ct = contratoRepo.findById(id);
    if (!ct) throw badRequest('Contrato no encontrado.', 404);
    return { label: ct.titulo || `Contrato #${ct.id}`, resumen: { id: ct.id, numero: ct.numero, titulo: ct.titulo, monto_total: ct.monto_total, documento_html: ct.documento_html } };
  }

  calcularHashEntidad(entidadTipo, entidadId) {
    const snap = this._getEntidadSnapshot(entidadTipo, entidadId);
    const jsonStr = JSON.stringify(snap.resumen);
    return {
      label: snap.label,
      hash: crypto.createHash('sha256').update(jsonStr).digest('hex'),
    };
  }

  _selloHmac({ entidad_tipo, entidad_id, documento_hash_sha256, firmante_nombre, firmante_dni, firmado_at }) {
    const msg = [entidad_tipo, entidad_id, documento_hash_sha256, firmante_nombre, firmante_dni, firmado_at].join('|');
    return crypto.createHmac('sha256', this.secret).update(msg).digest('hex');
  }

  _resolveDatosFirmanteInterno(user, body = {}) {
    const usr = user?.id ? this.usuarioRepo.findById(Number(user.id)) : null;
    const cto = usr?.contacto_id ? this.contactoRepo.findById(usr.contacto_id) : null;
    const nombre = String(body.firmante_nombre || cto?.nombre || usr?.nombre || user?.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre completo del firmante es obligatorio.');
    return {
      firmante_usuario_id: usr?.id || user?.id || null,
      contacto_id: cto?.id || null,
      firmante_nombre: nombre,
      firmante_tipo_doc: String(body.firmante_tipo_doc || cto?.tipo_documento || 'DNI').trim(),
      firmante_dni: String(body.firmante_dni || cto?.cuit || '').trim(),
      firmante_direccion: String(body.firmante_direccion || cto?.direccion || '').trim(),
      firmante_email: String(body.firmante_email || cto?.email || usr?.email || user?.email || '').trim(),
    };
  }

  firmarInterno(b, user, { ip = '', user_agent = '' } = {}) {
    if (!user?.id) throw badRequest('Se requiere usuario autenticado para firma interna.', 401);
    const tipoFirma = TIPOS_FIRMA.has(b.tipo_firma) ? b.tipo_firma : TIPOS_FIRMA_ELECTRONICA.INTERNA_REAUTH;
    if (tipoFirma === TIPOS_FIRMA_ELECTRONICA.INTERNA_REAUTH) {
      const usrRow = this.usuarioRepo.findById(Number(user.id));
      if (!usrRow || !verifyPassword(String(b.password || ''), usrRow.password_hash)) {
        throw badRequest('Contraseña incorrecta para confirmar la firma electrónica.', 403);
      }
    }
    const trazo = b.trazo_svg_data ? sanitizeSvgPath(b.trazo_svg_data) : '';
    if (tipoFirma === TIPOS_FIRMA_ELECTRONICA.TRAZO_CANVAS && !trazo) {
      throw badRequest('Dibujá tu firma en el recuadro antes de confirmar.');
    }

    return this.firmaRepo.transaction(() => {
      const { hash } = this.calcularHashEntidad(b.entidad_tipo, b.entidad_id);
      const datos = this._resolveDatosFirmanteInterno(user, b);
      const firmadoAt = new Date().toISOString();
      const sello = this._selloHmac({
        entidad_tipo: b.entidad_tipo,
        entidad_id: Number(b.entidad_id),
        documento_hash_sha256: hash,
        firmante_nombre: datos.firmante_nombre,
        firmante_dni: datos.firmante_dni,
        firmado_at: firmadoAt,
      });
      const id = this.firmaRepo.create({
        entidad_tipo: b.entidad_tipo,
        entidad_id: Number(b.entidad_id),
        ...datos,
        tipo_firma: tipoFirma,
        trazo_svg_data: trazo,
        documento_hash_sha256: hash,
        sello_hmac: sello,
        ip: String(ip || '').slice(0, 64),
        user_agent: String(user_agent || '').slice(0, 240),
        firmado_at: firmadoAt,
      }, user);
      return this.firmaRepo.findById(id);
    });
  }

  crearEnlaceExterno(b, user = null) {
    this._getEntidadSnapshot(b.entidad_tipo, b.entidad_id);
    const cto = b.contacto_id ? this.contactoRepo.findById(Number(b.contacto_id)) : null;
    const dias = Math.min(Math.max(Number(b.dias_validez) || 7, 1), 30);
    const expiraAt = new Date(Date.now() + dias * 86400000).toISOString();
    const token = crypto.randomBytes(24).toString('hex');

    this.tokenRepo.create({
      token,
      entidad_tipo: b.entidad_tipo,
      entidad_id: Number(b.entidad_id),
      contacto_id: cto?.id || null,
      firmante_nombre: String(b.firmante_nombre || cto?.nombre || '').trim(),
      firmante_tipo_doc: String(b.firmante_tipo_doc || cto?.tipo_documento || 'CUIT').trim(),
      firmante_dni: String(b.firmante_dni || cto?.cuit || '').trim(),
      firmante_direccion: String(b.firmante_direccion || cto?.direccion || '').trim(),
      firmante_email: String(b.firmante_email || cto?.email || '').trim(),
      expira_at: expiraAt,
      usado_at: '',
    }, user);

    return { token, url: `/firmar/${token}`, expira_at: expiraAt };
  }

  getResumenPorToken(token) {
    const tk = this.tokenRepo.query().where('token', String(token || '').trim()).get();
    if (!tk) throw badRequest('Enlace de firma inválido.', 404);
    if (tk.usado_at) throw badRequest('Este enlace de firma ya fue utilizado.', 410);
    if (tk.expira_at < new Date().toISOString()) throw badRequest('El enlace de firma expiró.', 410);
    const { label, hash } = this.calcularHashEntidad(tk.entidad_tipo, tk.entidad_id);
    return {
      entidad_tipo: tk.entidad_tipo,
      entidad_id: tk.entidad_id,
      documento_titulo: label,
      documento_hash_sha256: hash,
      firmante_nombre: tk.firmante_nombre,
      firmante_tipo_doc: tk.firmante_tipo_doc,
      firmante_dni: tk.firmante_dni,
      firmante_direccion: tk.firmante_direccion,
      firmante_email: tk.firmante_email,
      expira_at: tk.expira_at,
    };
  }

  firmarConToken(token, b, { ip = '', user_agent = '' } = {}) {
    return this.firmaRepo.transaction(() => {
      const tk = this.tokenRepo.query().where('token', String(token || '').trim()).get();
      if (!tk) throw badRequest('Enlace de firma inválido.', 404);
      if (tk.usado_at) throw badRequest('Este enlace de firma ya fue utilizado.', 410);
      if (tk.expira_at < new Date().toISOString()) throw badRequest('El enlace de firma expiró.', 410);

      const nombre = String(b.firmante_nombre || tk.firmante_nombre || '').trim();
      const dni = String(b.firmante_dni || tk.firmante_dni || '').trim();
      if (!nombre || !dni) throw badRequest('Nombre completo y DNI/CUIT son obligatorios para firmar.');
      const trazo = b.trazo_svg_data ? sanitizeSvgPath(b.trazo_svg_data) : '';

      const { hash } = this.calcularHashEntidad(tk.entidad_tipo, tk.entidad_id);
      const firmadoAt = new Date().toISOString();
      const sello = this._selloHmac({
        entidad_tipo: tk.entidad_tipo,
        entidad_id: tk.entidad_id,
        documento_hash_sha256: hash,
        firmante_nombre: nombre,
        firmante_dni: dni,
        firmado_at: firmadoAt,
      });

      const firmaId = this.firmaRepo.create({
        entidad_tipo: tk.entidad_tipo,
        entidad_id: tk.entidad_id,
        contacto_id: tk.contacto_id || null,
        firmante_nombre: nombre,
        firmante_tipo_doc: String(b.firmante_tipo_doc || tk.firmante_tipo_doc || 'DNI').trim(),
        firmante_dni: dni,
        firmante_direccion: String(b.firmante_direccion || tk.firmante_direccion || '').trim(),
        firmante_email: String(b.firmante_email || tk.firmante_email || '').trim(),
        tipo_firma: TIPOS_FIRMA_ELECTRONICA.ENLACE_EXTERNO,
        trazo_svg_data: trazo,
        documento_hash_sha256: hash,
        sello_hmac: sello,
        ip: String(ip || '').slice(0, 64),
        user_agent: String(user_agent || '').slice(0, 240),
        firmado_at: firmadoAt,
      });

      this.tokenRepo.update(tk.id, { usado_at: firmadoAt, firma_id: firmaId });
      return this.firmaRepo.findById(firmaId);
    });
  }

  listarFirmas(entidadTipo, entidadId) {
    const { hash } = this.calcularHashEntidad(entidadTipo, entidadId);
    const firmas = this.firmaRepo.query()
      .where('entidad_tipo', entidadTipo)
      .where('entidad_id', Number(entidadId))
      .orderBy('id', 'ASC')
      .all();

    return firmas.map((f) => {
      const expectedHmac = this._selloHmac({
        entidad_tipo: f.entidad_tipo,
        entidad_id: f.entidad_id,
        documento_hash_sha256: f.documento_hash_sha256,
        firmante_nombre: f.firmante_nombre,
        firmante_dni: f.firmante_dni,
        firmado_at: f.firmado_at,
      });
      return {
        ...f,
        integridad_valida: f.documento_hash_sha256 === hash && f.sello_hmac === expectedHmac,
      };
    });
  }
}

export const defaultFirmaElectronicaService = new FirmaElectronicaService();
