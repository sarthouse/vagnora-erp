import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  importarExtractoMovimientos,
  sugerirConciliacionesExtracto,
  conciliarExtractoItem,
  ignorarExtractoItem,
  desconciliarExtractoItem,
} from '../../contabilidad/services/contabilidadAvanzadaService.js';

const extractoRepo = new BaseRepository({ model: MODELS.extracto_movimientos });

function normalizarNombreColumna(nombre) {
  return String(nombre || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function dividirLineaCsv(linea, delimitador) {
  const celdas = [];
  let actual = '';
  let enComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (enComillas) {
      if (ch === '"') {
        if (linea[i + 1] === '"') { actual += '"'; i++; }
        else enComillas = false;
      } else actual += ch;
    } else if (ch === '"') {
      enComillas = true;
    } else if (ch === delimitador) {
      celdas.push(actual);
      actual = '';
    } else {
      actual += ch;
    }
  }
  celdas.push(actual);
  return celdas.map((c) => String(c).trim());
}

function detectarDelimitador(texto) {
  const primera = String(texto || '').split(/\r?\n/).find((l) => l.trim()) || '';
  const comas = (primera.match(/,/g) || []).length;
  const puntosComa = (primera.match(/;/g) || []).length;
  return puntosComa > comas ? ';' : ',';
}

function parseMontoCsv(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  let t = String(raw).replace(/[$\s]/g, '');
  if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');
  else if (t.includes(',')) t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

function parseFechaCsv(raw) {
  const t = String(raw || '').trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

const ALIAS_COLUMNA = {
  fecha: ['fecha', 'date', 'dia'],
  concepto: ['concepto', 'descripcion', 'detalle', 'description', 'glosa'],
  referencia: ['referencia', 'reference', 'nro', 'numero', 'comprobante'],
  monto: ['monto', 'importe', 'amount', 'valor'],
  debe: ['debe', 'debito', 'egreso', 'salida'],
  haber: ['haber', 'credito', 'ingreso', 'entrada'],
  saldo: ['saldo', 'balance', 'saldo_parcial'],
};

/**
 * Parser CSV de extracto (sin dependencias): soporta `,` o `;`, campos
 * entrecomillados, encabezado opcional y mapeo de columnas por nombre
 * (header) o índice. Debe/haber se combinan en monto = haber − debe.
 */
export function parseCsvExtracto(csvText, mapping = {}) {
  const texto = String(csvText || '');
  if (!texto.trim()) return [];
  const delimitador = detectarDelimitador(texto);
  const filas = texto.split(/\r?\n/).filter((l) => l.trim()).map((l) => dividirLineaCsv(l, delimitador));
  if (!filas.length) return [];

  const resolverIndice = (campo, filaHeader) => {
    const mapVal = mapping?.[campo];
    if (typeof mapVal === 'number' && Number.isInteger(mapVal)) return mapVal;
    if (typeof mapVal === 'string' && mapVal.trim()) {
      if (filaHeader) {
        const buscado = normalizarNombreColumna(mapVal);
        const idx = filaHeader.findIndex((h) => normalizarNombreColumna(h) === buscado);
        if (idx >= 0) return idx;
      }
      const n = Number(mapVal);
      if (Number.isInteger(n)) return n;
    }
    if (filaHeader) {
      const aliases = ALIAS_COLUMNA[campo] || [];
      const idx = filaHeader.findIndex((h) => aliases.includes(normalizarNombreColumna(h)));
      if (idx >= 0) return idx;
    }
    return null;
  };

  const primeraEsHeader = filas[0].some((c) => ALIAS_COLUMNA.fecha.includes(normalizarNombreColumna(c)) || ALIAS_COLUMNA.concepto.includes(normalizarNombreColumna(c)));
  const header = primeraEsHeader ? filas[0] : null;
  const datos = primeraEsHeader ? filas.slice(1) : filas;
  const idxFecha = resolverIndice('fecha', header) ?? 0;
  const idxConcepto = resolverIndice('concepto', header) ?? 1;
  const idxReferencia = resolverIndice('referencia', header);
  const idxMonto = resolverIndice('monto', header);
  const idxDebe = resolverIndice('debe', header);
  const idxHaber = resolverIndice('haber', header);
  const idxSaldo = resolverIndice('saldo', header);

  const movimientos = [];
  for (const cols of datos) {
    const fecha = parseFechaCsv(cols[idxFecha]);
    if (!fecha) continue;
    let monto = 0;
    if (idxDebe !== null && idxHaber !== null && idxDebe !== undefined && idxHaber !== undefined) {
      monto = parseMontoCsv(cols[idxHaber]) - parseMontoCsv(cols[idxDebe]);
    } else if (idxMonto !== null && idxMonto !== undefined) {
      monto = parseMontoCsv(cols[idxMonto]);
    } else if (cols.length >= 4) {
      const deb = parseMontoCsv(cols[2]);
      const hab = parseMontoCsv(cols[3]);
      monto = hab - deb;
    } else {
      monto = parseMontoCsv(cols[cols.length - 1]);
    }
    monto = Number(monto.toFixed(2));
    if (!Number.isFinite(monto) || monto === 0) continue;
    const referencia = idxReferencia !== null && idxReferencia !== undefined
      ? String(cols[idxReferencia] || '').trim()
      : (cols.length >= 4 && idxMonto === 2 ? '' : String(cols[2] || '').trim());
    movimientos.push({
      fecha,
      descripcion: String(cols[idxConcepto] || 'Movimiento bancario').trim() || 'Movimiento bancario',
      referencia,
      monto,
      saldo_parcial: idxSaldo !== null && idxSaldo !== undefined ? parseMontoCsv(cols[idxSaldo]) : 0,
      periodo: fecha.slice(0, 7),
    });
  }
  return movimientos;
}

export class ConciliacionBancariaService {
  constructor(deps = {}) {
    this.extractoRepo = deps.extractoRepo || extractoRepo;
  }

  importarDesdeCsv(cuentaId, csvText, mapping = {}) {
    const movimientos = parseCsvExtracto(csvText, mapping);
    return importarExtractoMovimientos({ cuenta_id: cuentaId, movimientos });
  }

  listConciliacion(cuentaId) {
    const lineas = this.extractoRepo.query()
      .where('cuenta_id', Number(cuentaId))
      .orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .limit(500)
      .all();
    const resumen = {
      total: lineas.length,
      pendientes: lineas.filter((l) => l.estado === 'pendiente').length,
      conciliados: lineas.filter((l) => ['conciliado', 'conciliado_parcial'].includes(l.estado)).length,
      ignorados: lineas.filter((l) => l.estado === 'ignorado').length,
      monto_pendiente: Number(lineas.filter((l) => l.estado === 'pendiente').reduce((s, l) => s + Number(l.monto || 0), 0).toFixed(2)),
    };
    return { cuenta_id: Number(cuentaId), resumen, lineas };
  }

  /**
   * Sugerencias por línea pendiente: monto exacto (dif ≤ 0,01) y fecha
   * dentro de ±5 días, priorizando coincidencia de referencia.
   */
  sugerirMatches(cuentaId) {
    const pendientes = this.extractoRepo.query()
      .where('cuenta_id', Number(cuentaId))
      .where('estado', 'pendiente')
      .orderBy('fecha', 'ASC').orderBy('id', 'ASC')
      .all();
    return pendientes.map((linea) => {
      const todas = sugerirConciliacionesExtracto(linea.id) || [];
      const sugerencias = todas
        .filter((s) => s.diferencia_monto <= 0.01 && s.dias_diferencia <= 5)
        .sort((a, b) => {
          const refA = linea.referencia && String(a.movimiento?.numero || '') === String(linea.referencia) ? 0 : 1;
          const refB = linea.referencia && String(b.movimiento?.numero || '') === String(linea.referencia) ? 0 : 1;
          return (refA - refB) || (b.score - a.score);
        })
        .map((s) => ({
          entidad_tipo: s.movimiento.entidad_tipo,
          entidad_id: s.movimiento.entidad_id,
          fecha: s.movimiento.fecha,
          numero: s.movimiento.numero || '',
          concepto: s.movimiento.concepto || '',
          monto: s.movimiento.monto,
          score: s.score,
          dias_diferencia: s.dias_diferencia,
          referencia_coincide: Boolean(linea.referencia && String(s.movimiento?.numero || '') === String(linea.referencia)),
        }));
      return { linea, sugerencias };
    });
  }

  conciliarLinea(lineaId, { movimiento_tipo = null, movimiento_id = null, entidad_tipo = null, entidad_id = null, monto_parcial = undefined } = {}) {
    let tipo = entidad_tipo || movimiento_tipo;
    if (tipo === 'movimiento') tipo = 'asiento_linea';
    const id = entidad_id ?? movimiento_id;
    return conciliarExtractoItem(Number(lineaId), { entidad_tipo: tipo || 'manual', entidad_id: id, monto_parcial });
  }

  ignorarLinea(lineaId) {
    return ignorarExtractoItem(Number(lineaId));
  }

  desconciliarLinea(lineaId) {
    return desconciliarExtractoItem(Number(lineaId));
  }
}

export const defaultConciliacionBancariaService = new ConciliacionBancariaService();
