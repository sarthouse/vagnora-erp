import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { defaultProyectoHojaService } from './hojaService.js';
import { getValidAccessToken } from '../../base/services/driveBackupService.js';

const SHEETS_API = 'https://sheets.googleapis.com/v4';

export class GoogleSheetsService {
  constructor(deps = {}) {
    this.hojaRepo = deps.hojaRepo || new BaseRepository({ model: MODELS.proyecto_hojas });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.hojaService = deps.hojaService || defaultProyectoHojaService;
    this.fetchFn = deps.fetchFn || ((...args) => globalThis.fetch(...args));
    this.getTokenFn = deps.getTokenFn || (() => getValidAccessToken());
  }

  async _fetchJson(url, { method = 'GET', body = null } = {}) {
    const token = await this.getTokenFn();
    const res = await this.fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Google Sheets respondió ${res.status}`);
    return data;
  }

  _filasParaSheet(solapa) {
    const columnas = solapa.columnas || [];
    const headers = columnas.map((c) => c.nombre || c.key || '');
    const filas = (solapa.filas || []).map((f) => columnas.map((c) => {
      const v = f?.[c.key];
      return v === undefined || v === null ? '' : v;
    }));
    return [headers, ...filas];
  }

  async exportarHojaProyecto(hojaId) {
    const hoja = this.hojaService.getHoja(Number(hojaId));
    if (!hoja) throw new Error('Hoja no encontrada.', );
    const creado = await this._fetchJson(`${SHEETS_API}/spreadsheets`, {
      method: 'POST',
      body: { properties: { title: `Vagnora — ${hoja.nombre}` } },
    });
    const spreadsheetId = creado.spreadsheetId;
    if (!spreadsheetId) throw new Error('Google Sheets no devolvió el ID de la planilla creada.');
    const solapas = (hoja.solapas?.length ? hoja.solapas : [hoja]).slice(0, 20);
    const requests = [];
    solapas.forEach((solapa, idx) => {
      const titulo = String(solapa.nombre || `Hoja ${idx + 1}`).slice(0, 100);
      if (idx === 0) {
        requests.push({ updateSheetProperties: { properties: { sheetId: 0, title: titulo }, fields: 'title' } });
      } else {
        requests.push({ addSheet: { properties: { title: titulo } } });
      }
    });
    if (requests.length) {
      await this._fetchJson(`${SHEETS_API}/spreadsheets/${spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    }
    for (const solapa of solapas) {
      const titulo = String(solapa.nombre || 'Hoja 1').slice(0, 100);
      const rango = `${titulo.replace(/'/g, "''")}!A1`;
      await this._fetchJson(
        `${SHEETS_API}/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(rango)}?valueInputOption=RAW`,
        { method: 'PUT', body: { values: this._filasParaSheet(solapa) } },
      );
    }
    return { spreadsheet_id: spreadsheetId, url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}` };
  }

  async importarHojaProyecto(spreadsheetId, { proyecto_id = null, nombre = null } = {}, user = null) {
    const meta = await this._fetchJson(`${SHEETS_API}/spreadsheets/${spreadsheetId}`);
    const sheetsMeta = meta?.sheets || [];
    if (!sheetsMeta.length) throw new Error('La planilla de Google Sheets no tiene solapas.');
    const solapas = [];
    for (const sheetMeta of sheetsMeta) {
      const titulo = String(sheetMeta.properties?.title || `Hoja ${solapas.length + 1}`);
      const rango = `${titulo.replace(/'/g, "''")}!A1:ZZ1000`;
      const data = await this._fetchJson(`${SHEETS_API}/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(rango)}`);
      const valores = Array.isArray(data?.values) ? data.values : [];
      const headers = (valores[0] || []).map((h, idx) => h && String(h).trim()
        ? { key: `c${idx + 1}`, nombre: String(h).trim(), tipo: 'text', opciones: [] }
        : { key: `c${idx + 1}`, nombre: `Columna ${idx + 1}`, tipo: 'text', opciones: [] });
      const filas = valores.slice(1)
        .filter((row) => row.some((c) => String(c ?? '').trim() !== ''))
        .map((row) => Object.fromEntries(headers.map((h, idx) => [h.key, row[idx] ?? ''])));
      solapas.push({ nombre: titulo, columnas: headers, filas });
    }
    const primera = solapas[0];
    const nombreHoja = String(nombre || meta?.properties?.title || primera.nombre || 'Hoja importada').trim();
    const existente = proyecto_id
      ? this.hojaRepo.query().where('proyecto_id', Number(proyecto_id)).where('nombre', nombreHoja).orderBy('id', 'DESC').get()
      : null;
    const payload = {
      nombre: nombreHoja,
      descripcion: `Importada de Google Sheets ${spreadsheetId}`,
      proyecto_id: proyecto_id ? Number(proyecto_id) : null,
      solapas_json: JSON.stringify(solapas),
      columnas_json: JSON.stringify(primera.columnas),
      filas_json: JSON.stringify(primera.filas),
    };
    if (existente) {
      this.hojaRepo.update(existente.id, payload, user);
      return { hoja: this.hojaService.getHoja(existente.id), creada: false, spreadsheet_id: spreadsheetId };
    }
    const id = this.hojaRepo.create({ ...payload, orden: 0 }, user);
    return { hoja: this.hojaService.getHoja(id), creada: true, spreadsheet_id: spreadsheetId };
  }
}

export const defaultGoogleSheetsService = new GoogleSheetsService();
