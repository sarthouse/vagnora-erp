import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { htmlToText } from '../../base/services/mailService.js';
import { getValidAccessToken } from '../../base/services/driveBackupService.js';
import { defaultProyectoDocumentoService } from './documentoService.js';

const DOCS_API = 'https://docs.googleapis.com/v1';

function textoDeElementos(elementos = []) {
  let out = '';
  for (const el of elementos || []) {
    if (el?.paragraph?.elements) {
      for (const run of el.paragraph.elements) {
        if (run?.textRun?.content) out += run.textRun.content;
      }
    }
  }
  return out;
}

function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class GoogleDocsService {
  constructor(deps = {}) {
    this.docRepo = deps.docRepo || new BaseRepository({ model: MODELS.proyecto_documentos });
    this.documentoService = deps.documentoService || defaultProyectoDocumentoService;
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
    if (!res.ok) throw new Error(data?.error?.message || `Google Docs respondió ${res.status}`);
    return data;
  }

  async exportarDocumentoProyecto(docId, user = null) {
    const doc = this.documentoService.getDocumento(Number(docId));
    if (!doc) throw new Error('Documento no encontrado.');
    const creado = await this._fetchJson(DOCS_API + '/documents', {
      method: 'POST',
      body: { title: doc.titulo || `Documento #${doc.id}` },
    });
    const documentId = creado.documentId;
    if (!documentId) throw new Error('Google Docs no devolvió el ID del documento creado.');
    const texto = htmlToText(doc.contenido_html || '');
    if (texto) {
      const requests = [];
      const CHUNK = 50000;
      for (let i = 0; i < texto.length; i += CHUNK) {
        requests.push({
          insertText: {
            location: { index: 1 },
            text: texto.slice(i, i + CHUNK),
          },
        });
      }
      // Insertar en orden inverso para que los chunks queden en secuencia.
      requests.reverse();
      await this._fetchJson(`${DOCS_API}/documents/${documentId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    }
    return { google_doc_id: documentId, url: `https://docs.google.com/document/d/${documentId}` };
  }

  async importarDocumentoProyecto(googleDocId, { proyecto_id = null, titulo = null } = {}, user = null) {
    const data = await this._fetchJson(`${DOCS_API}/documents/${googleDocId}`);
    const bloques = [];
    for (const el of data?.body?.content || []) {
      if (el?.paragraph) {
        const texto = textoDeElementos([el]).replace(/\n$/, '').trim();
        if (texto) bloques.push(`<p>${escaparHtml(texto)}</p>`);
      } else if (el?.table) {
        const filas = (el.table.tableRows || []).map((row) => {
          const celdas = (row.tableCells || []).map((cell) => {
            const texto = textoDeElementos(cell.content).replace(/\n$/, '').trim();
            return `<td>${escaparHtml(texto)}</td>`;
          }).join('');
          return `<tr>${celdas}</tr>`;
        }).join('');
        if (filas) bloques.push(`<table>${filas}</table>`);
      }
    }
    if (!bloques.length) throw new Error('El documento de Google no contiene texto importable.');
    const creado = this.documentoService.createDocumento({
      proyecto_id: proyecto_id ? Number(proyecto_id) : null,
      titulo: String(titulo || data?.title || 'Documento importado de Google Docs').trim(),
      tipo: 'articulo',
      contenido_html: sanitizeRichHtml(bloques.join('\n')),
    }, user);
    const documento = typeof creado === 'object' && creado !== null ? creado : this.documentoService.getDocumento(creado);
    return { documento, google_doc_id: googleDocId };
  }
}

export const defaultGoogleDocsService = new GoogleDocsService();
