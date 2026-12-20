import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { readXlsxSheetsStyledFromBuffer, writeXlsxBuffer } from '../../../core/xlsxEngine.js';

const TIPOS_COL = new Set(['text', 'number', 'currency', 'date', 'select', 'checkbox']);
const toId = (v) => (v ? Number(v) : null);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function safeParseArray(raw) {
  try {
    const val = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return Array.isArray(val) ? val : [];
  } catch {
    return [];
  }
}

function normalizeColumnas(cols) {
  return safeParseArray(cols).map((c, idx) => ({
    key: String(c?.key || `c${idx + 1}`).trim() || `c${idx + 1}`,
    nombre: String(c?.nombre || `Columna ${idx + 1}`).trim(),
    tipo: TIPOS_COL.has(c?.tipo) ? c.tipo : 'text',
    opciones: Array.isArray(c?.opciones) ? c.opciones.map(String) : [],
  }));
}

function defaultColumnas() {
  return [
    { key: 'c1', nombre: 'Concepto', tipo: 'text', opciones: [] },
    { key: 'c2', nombre: 'Cantidad', tipo: 'number', opciones: [] },
    { key: 'c3', nombre: 'Importe', tipo: 'currency', opciones: [] },
  ];
}

function escapeCsvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Tablas tipadas y hojas de cálculo (`proyecto_hojas`).
 * Servicio stateless: solo conserva repositorios inyectados.
 */
function safeParseObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export class ProyectoHojaService {
  constructor(deps = {}) {
    this.hojaRepo = deps.hojaRepo || new BaseRepository({ model: MODELS.proyecto_hojas });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
  }

  _normalizarSolapas(input, fallback = null) {
    const arr = safeParseArray(input);
    const solapas = arr.slice(0, 20).map((t, idx) => ({
      nombre: String(t?.nombre || `Hoja ${idx + 1}`).trim() || `Hoja ${idx + 1}`,
      columnas: normalizeColumnas(t?.columnas_json !== undefined ? t.columnas_json : t?.columnas),
      filas: safeParseArray(t?.filas_json !== undefined ? t.filas_json : t?.filas).slice(0, 5000),
      estilos: safeParseObject(t?.estilos_json !== undefined ? t.estilos_json : t?.estilos),
      freezeRows: Math.max(0, Math.min(10, Number(t?.freezeRows) || 0)),
      freezeCols: Math.max(0, Math.min(6, Number(t?.freezeCols) || 0)),
    }));
    if (solapas.length) return solapas;
    return fallback ? [fallback] : [];
  }

  _hydrate(row) {
    if (!row) return null;
    const columnas = normalizeColumnas(row.columnas_json);
    const filas = safeParseArray(row.filas_json);
    const estilos = safeParseObject(row.estilos_json);
    const solapas = this._normalizarSolapas(row.solapas_json, {
      nombre: row.nombre || 'Hoja 1',
      columnas,
      filas,
      estilos,
    });
    const primera = solapas[0] || { columnas, filas, estilos };
    return {
      ...row,
      columnas: primera.columnas,
      filas: primera.filas,
      estilos: primera.estilos,
      solapas,
    };
  }

  listHojas({ proyecto_id } = {}) {
    const qb = this.hojaRepo.query('h')
      .select('h.*', "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(p.codigo, '') as proyecto_codigo")
      .leftJoin('proyectos', 'p', 'p.id', 'h.proyecto_id')
      .orderBy('h.orden', 'ASC')
      .orderBy('h.id', 'DESC');
    if (proyecto_id === 'general') qb.whereNull('h.proyecto_id');
    else if (proyecto_id) qb.where('h.proyecto_id', Number(proyecto_id));
    return qb.all().map((r) => this._hydrate(r));
  }

  getHoja(id) {
    const row = this.hojaRepo.query('h')
      .select('h.*', "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(p.codigo, '') as proyecto_codigo")
      .leftJoin('proyectos', 'p', 'p.id', 'h.proyecto_id')
      .where('h.id', Number(id))
      .get();
    return this._hydrate(row);
  }

  createHoja(b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la hoja es obligatorio.');
    const proyectoId = toId(b.proyecto_id);
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

    const solapas = b.solapas !== undefined || b.solapas_json !== undefined
      ? this._normalizarSolapas(b.solapas !== undefined ? b.solapas : b.solapas_json)
      : [{
        nombre,
        columnas: b.columnas !== undefined
          ? normalizeColumnas(b.columnas)
          : (b.columnas_json !== undefined ? normalizeColumnas(b.columnas_json) : defaultColumnas()),
        filas: b.filas !== undefined ? safeParseArray(b.filas) : safeParseArray(b.filas_json),
        estilos: b.estilos !== undefined ? safeParseObject(b.estilos) : safeParseObject(b.estilos_json),
      }];
    const primera = solapas[0];

    const payload = {
      proyecto_id: proyectoId,
      nombre,
      descripcion: String(b.descripcion || ''),
      columnas_json: JSON.stringify(primera.columnas),
      solapas_json: JSON.stringify(solapas),
      filas_json: JSON.stringify(primera.filas),
      estilos_json: JSON.stringify(primera.estilos),
      orden: Number(b.orden) || 0,
    };
    this.hojaRepo.validate(payload);
    return this.hojaRepo.create(payload, user);
  }

  updateHoja(id, b, user = null) {
    const ex = this.hojaRepo.findById(Number(id));
    if (!ex) return false;
    const proyectoId = b.proyecto_id !== undefined ? toId(b.proyecto_id) : ex.proyecto_id;
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

    const solapasNuevas = b.solapas !== undefined || b.solapas_json !== undefined
      ? this._normalizarSolapas(b.solapas !== undefined ? b.solapas : b.solapas_json)
      : null;
    const baseActual = this._hydrate(ex);
    const primeraBase = baseActual.solapas[0] || { columnas: [], filas: [], estilos: {} };
    const cols = solapasNuevas
      ? solapasNuevas[0].columnas
      : (b.columnas !== undefined
        ? normalizeColumnas(b.columnas)
        : (b.columnas_json !== undefined ? normalizeColumnas(b.columnas_json) : primeraBase.columnas));
    const filas = solapasNuevas
      ? solapasNuevas[0].filas
      : (b.filas !== undefined ? safeParseArray(b.filas) : (b.filas_json !== undefined ? safeParseArray(b.filas_json) : primeraBase.filas));
    const estilos = solapasNuevas
      ? solapasNuevas[0].estilos
      : (b.estilos !== undefined ? safeParseObject(b.estilos) : (b.estilos_json !== undefined ? safeParseObject(b.estilos_json) : primeraBase.estilos));
    let solapasFinales = solapasNuevas;
    if (!solapasFinales && (b.columnas !== undefined || b.columnas_json !== undefined || b.filas !== undefined || b.filas_json !== undefined || b.estilos !== undefined || b.estilos_json !== undefined)) {
      solapasFinales = baseActual.solapas.map((t, idx) => (idx === 0 ? { ...t, columnas: cols, filas, estilos } : t));
    }

    const payload = {
      proyecto_id: proyectoId,
      nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
      descripcion: b.descripcion !== undefined ? String(b.descripcion || '') : ex.descripcion,
      columnas_json: JSON.stringify(cols),
      filas_json: JSON.stringify(filas),
      estilos_json: JSON.stringify(estilos),
      ...(solapasFinales ? { solapas_json: JSON.stringify(solapasFinales) } : {}),
      orden: b.orden !== undefined ? (Number(b.orden) || 0) : ex.orden,
    };
    this.hojaRepo.validate(payload, { partial: true });
    this.hojaRepo.update(ex.id, payload, user);
    return true;
  }

  deleteHoja(id) {
    return this.hojaRepo.delete(Number(id));
  }

  /** Convierte un .xlsx en solapas (primera fila no vacía = encabezados, resto = filas tipadas). */
  _solapasDesdeBuffer(buffer) {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw badRequest('No se recibió el archivo Excel.');
    }
    let sheets;
    try {
      sheets = readXlsxSheetsStyledFromBuffer(buffer);
    } catch (err) {
      throw badRequest(`No se pudo leer el Excel: ${err.message}`);
    }
    const entries = Object.entries(sheets).slice(0, 20);
    if (!entries.length) throw badRequest('El Excel no contiene hojas legibles.');
    const colLetters = (idx) => {
      let n = idx + 1;
      let s = '';
      while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
      return s;
    };
    const solapas = [];
    for (const [sheetName, { rows, styles }] of entries) {
      const nonEmpty = rows.map((r, idx) => ({ r, idx })).filter(({ r }) => (r || []).some(c => String(c ?? '').trim() !== ''));
      if (!nonEmpty.length) continue;
      const headerIdx = nonEmpty[0].idx;
      const header = rows[headerIdx] || [];
      const width = Math.max(header.length, ...nonEmpty.map(({ r }) => r.length));
      const columnas = Array.from({ length: width }, (_, i) => ({
        key: `c${i + 1}`,
        nombre: String(header[i] ?? '').trim() || `Columna ${i + 1}`,
        tipo: 'text',
        opciones: [],
      }));
      const filas = nonEmpty.slice(1, 5001).map(({ r }) => Array.from({ length: width }, (_, i) => {
        const raw = String(r[i] ?? '').trim();
        return /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
      }));
      const estilos = {};
      nonEmpty.slice(1, 5001).forEach(({ idx }, di) => {
        const styleRow = styles?.[idx] || [];
        styleRow.forEach((st, ci) => {
          if (st && ci < width) estilos[`${colLetters(ci)}${di + 1}`] = st;
        });
      });
      solapas.push({ nombre: sheetName, columnas, filas, estilos });
    }
    if (!solapas.length) throw badRequest('El Excel no tiene hojas con datos.');
    return solapas;
  }

  /** Parsea un .xlsx sin escribir: devuelve las solapas para sumarlas a la hoja abierta. */
  parseXlsxSolapas({ buffer = null } = {}) {
    return { solapas: this._solapasDesdeBuffer(buffer) };
  }

  /**
   * Importa un .xlsx con varias hojas: crea una hoja de cálculo por hoja del libro.
   */
  importarXlsx({ proyecto_id = null, buffer = null } = {}, user = null) {
    const proyectoId = toId(proyecto_id);
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);
    const solapas = this._solapasDesdeBuffer(buffer);
    const creadas = [];
    for (const solapa of solapas) {
      const id = this.createHoja({ nombre: solapa.nombre, proyecto_id: proyectoId, columnas: solapa.columnas, filas: solapa.filas, estilos: solapa.estilos }, user);
      creadas.push({ id, nombre: solapa.nombre, filas: solapa.filas.length });
    }
    return { created: creadas };
  }

  exportXlsx(id, empresaId = null, cachedValues = null) {
    const hoja = this.getHoja(id);
    if (!hoja) return null;
    if (empresaId !== null && empresaId !== undefined && hoja.empresa_id !== null && hoja.empresa_id !== undefined
      && Number(hoja.empresa_id) !== Number(empresaId)) return null;
    const cachePorSolapa = (idx) => {
      if (!cachedValues || typeof cachedValues !== 'object') return null;
      const mapa = cachedValues[idx] ?? cachedValues[String(idx)];
      return mapa && typeof mapa === 'object' ? mapa : null;
    };
    const sheets = (hoja.solapas || []).map((t, idx) => ({
      nombre: t.nombre,
      columnas: t.columnas,
      filas: t.filas,
      estilos: t.estilos,
      freezeRows: t.freezeRows || 0,
      freezeCols: t.freezeCols || 0,
      cachedValues: cachePorSolapa(idx),
    }));
    const buffer = writeXlsxBuffer([], { sheets });
    const base = String(hoja.nombre || `hoja-${id}`).replace(/[^a-zA-Z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || `hoja-${id}`;
    return { buffer, filename: `${base}.xlsx` };
  }

  exportCsv(id) {
    const hoja = this.getHoja(id);
    if (!hoja) return null;
    const header = hoja.columnas.map((c) => escapeCsvCell(c.nombre)).join(',');
    const lines = hoja.filas.map((row) => hoja.columnas.map((_, idx) => escapeCsvCell(Array.isArray(row) ? row[idx] : '')).join(','));
    return [header, ...lines].join('\r\n');
  }
}

export const defaultProyectoHojaService = new ProyectoHojaService();
