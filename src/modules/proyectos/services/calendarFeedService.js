import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { checkRateLimit } from '../../../middlewares/security.js';
import { defaultProyectoEventoService } from './eventoService.js';

const feedRepo = new BaseRepository({ model: MODELS.calendar_feeds });

function sha256Hex(valor) {
  return crypto.createHash('sha256').update(String(valor || ''), 'utf8').digest('hex');
}

function escIcs(texto) {
  return String(texto ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\n|\r/g, '\\n');
}

function foldIcs(linea) {
  const texto = String(linea);
  if (texto.length <= 75) return texto;
  const partes = [];
  let resto = texto;
  partes.push(resto.slice(0, 75));
  resto = resto.slice(75);
  while (resto.length > 74) {
    partes.push(` ${resto.slice(0, 74)}`);
    resto = resto.slice(74);
  }
  if (resto) partes.push(` ${resto}`);
  return partes.join('\r\n');
}

function formatoFechaIcs(fecha, { todoElDia = false, fin = false } = {}) {
  const texto = String(fecha || '').trim();
  const m = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  if (todoElDia || !texto.includes('T')) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (fin) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10).replace(/-/g, '');
  }
  const t = texto.match(/T(\d{2}):(\d{2})/);
  return `${m[1]}${m[2]}${m[3]}T${t ? t[1] : '00'}${t ? t[2] : '00'}00`;
}

export class CalendarFeedService {
  constructor(deps = {}) {
    this.feedRepo = deps.feedRepo || feedRepo;
    this.eventoService = deps.eventoService || defaultProyectoEventoService;
  }

  _sanitize(row) {
    if (!row) return null;
    const { token_hash: _omit, ...rest } = row;
    return rest;
  }

  listFeeds() {
    return this.feedRepo.query().orderBy('id', 'DESC').all().map((r) => this._sanitize(r));
  }

  createFeed({ nombre = '', usuario_id = null } = {}, user = null) {
    const token = crypto.randomBytes(24).toString('hex');
    const id = this.feedRepo.create({
      usuario_id: usuario_id !== null && usuario_id !== undefined ? Number(usuario_id) : (user?.id || null),
      nombre: String(nombre || 'Mi calendario').trim() || 'Mi calendario',
      token_hash: sha256Hex(token),
      activo: 1,
      creado_en: new Date().toISOString(),
      ultimo_uso_en: '',
    }, user);
    return {
      feed: this._sanitize(this.feedRepo.findById(id)),
      token,
      url: `/api/calendario/feed/${token}.ics`,
    };
  }

  rotateFeed(id, user = null) {
    const row = this.feedRepo.findById(Number(id));
    if (!row) return null;
    const token = crypto.randomBytes(24).toString('hex');
    this.feedRepo.update(row.id, { token_hash: sha256Hex(token), activo: 1 }, user);
    return { feed: this._sanitize(this.feedRepo.findById(row.id)), token, url: `/api/calendario/feed/${token}.ics` };
  }

  revokeFeed(id, user = null) {
    const row = this.feedRepo.findById(Number(id));
    if (!row) return false;
    this.feedRepo.update(row.id, { activo: 0 }, user);
    return true;
  }

  getFeedByToken(token) {
    const limpio = String(token || '').trim();
    if (!limpio) return null;
    const row = this.feedRepo.query().where('token_hash', sha256Hex(limpio)).get();
    if (!row || Number(row.activo) !== 1) return null;
    return row;
  }

  generarIcs(feed) {
    const hoy = new Date();
    const iso = (d) => d.toISOString().slice(0, 10);
    const desde = iso(new Date(hoy.getTime() - 7 * 86400000));
    const hasta = iso(new Date(hoy.getTime() + 90 * 86400000));
    const items = this.eventoService.getCalendarioUnificado({ desde, hasta });
    const dtstamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lineas = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Vagnora ERP//Calendario//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${escIcs(feed?.nombre || 'Vagnora')}`,
    ];
    for (const ev of items) {
      const todoElDia = Boolean(ev.todo_el_dia);
      const inicio = formatoFechaIcs(ev.fecha_inicio || ev.fecha, { todoElDia });
      const fin = formatoFechaIcs(ev.fecha_fin || ev.fecha_inicio || ev.fecha, { todoElDia, fin: true });
      if (!inicio || !fin) continue;
      lineas.push('BEGIN:VEVENT');
      lineas.push(foldIcs(`UID:${escIcs(ev.uid)}@vagnora-erp`));
      lineas.push(`DTSTAMP:${dtstamp}`);
      lineas.push(todoElDia ? `DTSTART;VALUE=DATE:${inicio}` : `DTSTART:${inicio}`);
      lineas.push(todoElDia ? `DTEND;VALUE=DATE:${fin}` : `DTEND:${fin}`);
      lineas.push(foldIcs(`SUMMARY:${escIcs(ev.titulo || 'Evento')}`));
      if (ev.descripcion) lineas.push(foldIcs(`DESCRIPTION:${escIcs(ev.descripcion)}`));
      lineas.push('END:VEVENT');
    }
    lineas.push('END:VCALENDAR');
    return `${lineas.join('\r\n')}\r\n`;
  }
}

export const defaultCalendarFeedService = new CalendarFeedService();

const FEED_PATH_RE = /^\/api\/calendario\/feed\/([^/]+)\.ics$/;

export async function handlePublicCalendarFeedRoutes(req, res, pathname) {
  const m = String(pathname || '').match(FEED_PATH_RE);
  if (!m || req.method !== 'GET') return false;
  const rl = checkRateLimit(req, 'calendar-feed', { max: 30, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.writeHead(429);
    res.end(JSON.stringify({ error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` }));
    return true;
  }
  const feed = defaultCalendarFeedService.getFeedByToken(decodeURIComponent(m[1]));
  if (!feed) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Enlace de calendario no encontrado o revocado' }));
    return true;
  }
  try {
    defaultCalendarFeedService.feedRepo.update(feed.id, { ultimo_uso_en: new Date().toISOString() });
  } catch { /* el uso se registra best-effort */ }
  const ics = defaultCalendarFeedService.generarIcs(feed);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="calendario.ics"');
  res.writeHead(200);
  res.end(ics);
  return true;
}
