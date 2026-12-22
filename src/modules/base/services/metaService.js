import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getCurrentDbName } from '../../../db.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getAdjuntoMaxBytes } from './configService.js';
import { ENV } from '../../../config/env.js';

const notaRepo = new BaseRepository({ model: MODELS.notas_internas });
const adjuntoRepo = new BaseRepository({ model: MODELS.adjuntos });
const cambioRepo = new BaseRepository({ model: MODELS.entidad_cambios });
const usuarioRepoMeta = new BaseRepository({ model: MODELS.usuarios });
const mensajeEntidadRepo = new BaseRepository({ model: MODELS.mensajes_internos });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = ENV.UPLOADS_DIR || path.join(__dirname, '..', '..', '..', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function getDbUploadsDir() {
  const dir = path.join(UPLOADS_DIR, getCurrentDbName());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const VALID_ENTIDADES = new Set([
  'compra', 'venta', 'movimiento', 'pago', 'cobro', 'orden', 'orden_compra', 'operacion_stock',
  'receta', 'pedido', 'presupuesto', 'contacto', 'plantilla', 'tarea',
  'proyecto', 'proyecto_documento', 'contrato', 'carpeta', 'convenio_cct', 'mail_envio', 'suscripcion', 'caso',
]);

// tipo_entidad del metaPanel (singular) -> tabla registrada en entidad_cambios.
const TABLA_POR_TIPO_META = {
  venta: 'ventas', compra: 'compras', pedido: 'pedidos',
  proyecto: 'proyectos', tarea: 'tareas', suscripcion: 'suscripciones', caso: 'casos',
};

function assertTipo(tipo) {
  if (!VALID_ENTIDADES.has(tipo)) throw new Error('Tipo de entidad inválido');
}

export function listNotas(tipo, id) {
  assertTipo(tipo);
  return notaRepo.findWhere({ entidad_tipo: tipo, entidad_id: Number(id) }, { orderBy: 'id DESC' });
}

export function addNota({ tipo, id, contenido, user }) {
  assertTipo(tipo);
  const text = String(contenido || '').trim();
  if (!text) throw new Error('La nota no puede estar vacía');
  return notaRepo.create({
    entidad_tipo: tipo,
    entidad_id: Number(id),
    contenido: text,
    autor_id: user?.id || null,
    autor_nombre: user?.nombre || 'Sistema',
  });
}

export function deleteNota(notaId) {
  notaRepo.delete(Number(notaId));
}

export function listAdjuntos(tipo, id) {
  assertTipo(tipo);
  return adjuntoRepo.query()
    .select('id', 'entidad_tipo', 'entidad_id', 'nombre_original', 'mime_type', 'tamano', 'autor_id', 'autor_nombre', 'created_at')
    .where('entidad_tipo', tipo)
    .where('entidad_id', Number(id))
    .orderBy('id', 'DESC')
    .all();
}

export function saveAdjunto({ tipo, id, nombre, mime_type, data_base64, user }) {
  assertTipo(tipo);
  const safeOriginal = path.basename(String(nombre || 'archivo')).replace(/[^\w.\- ()]/g, '_') || 'archivo';
  const b64 = String(data_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) throw new Error('El archivo está vacío');
  const buf = Buffer.from(b64, 'base64');
  const maxBytesAdjunto = getAdjuntoMaxBytes(user?.empresa_id || null);
  if (buf.length > maxBytesAdjunto) throw new Error(`El archivo supera el máximo de ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB`);

  const storedName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeOriginal}`;
  fs.writeFileSync(path.join(getDbUploadsDir(), storedName), buf);

  return adjuntoRepo.create({
    entidad_tipo: tipo,
    entidad_id: Number(id),
    nombre_original: safeOriginal,
    mime_type: String(mime_type || 'application/octet-stream'),
    tamano: buf.length,
    ruta_relativa: storedName,
    autor_id: user?.id || null,
    autor_nombre: user?.nombre || 'Sistema',
  });
}

export function getAdjunto(adjuntoId) {
  const row = adjuntoRepo.findById(Number(adjuntoId));
  if (!row) return null;
  const perDbPath = path.join(getDbUploadsDir(), path.basename(row.ruta_relativa));
  const sharedUploadPath = path.join(UPLOADS_DIR, path.basename(row.ruta_relativa));
  const fullPath = fs.existsSync(perDbPath) ? perDbPath : sharedUploadPath;
  return { ...row, fullPath };
}

export function renameAdjunto(adjuntoId, nombre) {
  const row = adjuntoRepo.findById(Number(adjuntoId));
  if (!row) return null;
  const safe = path.basename(String(nombre || '')).replace(/[^\w.\- ()]/g, '_').trim();
  if (!safe) throw new Error('Indicá el nuevo nombre del archivo');
  adjuntoRepo.update(row.id, { nombre_original: safe });
  return adjuntoRepo.findById(row.id);
}

export function deleteAdjunto(adjuntoId) {
  const row = getAdjunto(adjuntoId);
  if (!row) return;
  adjuntoRepo.delete(row.id);
  try {
    if (fs.existsSync(row.fullPath)) fs.unlinkSync(row.fullPath);
  } catch (_) { /* ignore */ }
}

export function getMetaBundle(tipo, id) {
  return defaultMetaService.getMetaBundle(tipo, id);
}

export class MetaService {
  constructor(deps = {}) {
    this.notaRepo = deps.notaRepo || notaRepo;
    this.adjuntoRepo = deps.adjuntoRepo || adjuntoRepo;
    this.cambioRepo = deps.cambioRepo || cambioRepo;
    this.usuarioRepo = deps.usuarioRepo || usuarioRepoMeta;
  }

  listCambios(tipo, id) {
    assertTipo(tipo);
    const tabla = TABLA_POR_TIPO_META[tipo] || tipo;
    const rows = this.cambioRepo.query()
      .where('tipo_entidad', tabla)
      .where('entidad_id', Number(id))
      .orderBy('id', 'DESC')
      .limit(100)
      .all();
    if (!rows.length) return rows;
    const uids = [...new Set(rows.map((r) => Number(r.usuario_id)).filter(Boolean))];
    const nombrePorId = new Map(
      (uids.length ? this.usuarioRepo.query().select('id', 'nombre', 'username').whereIn('id', uids).all() : [])
        .map((u) => [Number(u.id), u.nombre || u.username || '']),
    );
    return rows.map((r) => ({
      ...r,
      usuario_nombre: r.usuario_id ? (nombrePorId.get(Number(r.usuario_id)) || 'Sistema') : 'Sistema',
    }));
  }

  listNotas(tipo, id) {
    assertTipo(tipo);
    return this.notaRepo.findWhere({ entidad_tipo: tipo, entidad_id: Number(id) }, { orderBy: 'id DESC' });
  }

  addNota({ tipo, id, contenido, user }) {
    assertTipo(tipo);
    const text = String(contenido || '').trim();
    if (!text) throw new Error('La nota no puede estar vacía');
    return this.notaRepo.create({
      entidad_tipo: tipo,
      entidad_id: Number(id),
      contenido: text,
    }, user);
  }

  deleteNota(notaId) {
    this.notaRepo.delete(Number(notaId));
  }

  listAdjuntos(tipo, id) {
    assertTipo(tipo);
    return this.adjuntoRepo.findWhere({ entidad_tipo: tipo, entidad_id: Number(id) }, { orderBy: 'id DESC' });
  }

  listMensajesEntidad(tipo, id) {
    assertTipo(tipo);
    return mensajeEntidadRepo.query('m')
      .select('m.*', "COALESCE(u.nombre, u.username, '') as autor_nombre")
      .leftJoin('usuarios', 'u', 'u.id', 'm.remitente_usuario_id')
      .where('m.entidad_tipo', tipo)
      .where('m.entidad_id', Number(id))
      .orderBy('m.id', 'DESC')
      .limit(200)
      .all();
  }

  getMetaBundle(tipo, id) {
    return {
      notas: this.listNotas(tipo, id),
      adjuntos: this.listAdjuntos(tipo, id),
      cambios: this.listCambios(tipo, id),
      mensajes: this.listMensajesEntidad(tipo, id),
    };
  }
}

export const defaultMetaService = new MetaService();
