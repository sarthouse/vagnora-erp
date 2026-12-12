import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CARACTERES_DOCUMENTO, CLASES_DOCUMENTO, ESTADOS_COMPRA, TIPOS_IMPUESTO } from '../../../core/stateMachine.js';
import { readXlsxRowsFromBuffer, parseCsvRows } from '../../../core/xlsxEngine.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { constatarComprobanteAfip } from './afipService.js';

const comprobanteRepo = new BaseRepository({ model: MODELS.afip_comprobantes_recibidos });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const compraRepo = new BaseRepository({ model: MODELS.compras });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });

const MAX_FILAS = 5000;

const round2 = v => Number((Number(v) || 0).toFixed(2));

function parseNum(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val ?? '').trim().replace(/\$/g, '').replace(/\s+/g, '');
  if (!s) return 0;
  const normalizado = /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)
    ? s.replace(/\./g, '').replace(',', '.')
    : s.replace(',', '.');
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : 0;
}

function normHeader(h) {
  return String(h || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function indiceColumna(headers, predicados) {
  for (const pred of predicados) {
    const idx = headers.findIndex(h => pred(normHeader(h)));
    if (idx >= 0) return idx;
  }
  return -1;
}

const TIPO_NOMBRE_A_CODIGO = {
  'factura a': 'FA-A', 'factura b': 'FA-B', 'factura c': 'FA-C', 'factura e': 'FA-E', 'factura m': 'FA-M',
  'nota de credito a': 'NC-A', 'nota de credito b': 'NC-B', 'nota de credito c': 'NC-C',
  'nota de debito a': 'ND-A', 'nota de debito b': 'ND-B', 'nota de debito c': 'ND-C',
};

const TIPO_CODIGO_AFIP_A_ERP = {
  1: 'FA-A', 2: 'ND-A', 3: 'NC-A', 6: 'FA-B', 7: 'ND-B', 8: 'NC-B',
  11: 'FA-C', 12: 'ND-C', 13: 'NC-C', 51: 'FA-M', 52: 'ND-M', 53: 'NC-M',
  201: 'FCE-A', 202: 'NDE-A', 203: 'NCE-A', 206: 'FCE-B', 207: 'NDE-B', 208: 'NCE-B',
  211: 'FCE-C', 212: 'NDE-C', 213: 'NCE-C',
};

function normalizarTipo(val) {
  const s = String(val ?? '').trim();
  if (/^\d+$/.test(s)) return TIPO_CODIGO_AFIP_A_ERP[Number(s)] || `TIPO-${s}`;
  const clave = normHeader(s);
  if (TIPO_NOMBRE_A_CODIGO[clave]) return TIPO_NOMBRE_A_CODIGO[clave];
  const crudo = s.toUpperCase().replace(/\s+/g, '');
  return crudo.slice(0, 12) || '';
}

function normalizarFecha(val) {
  const s = String(val ?? '').trim();
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000) return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
  }
  return '';
}

/**
 * Normaliza filas del export de ARCA «Mis Comprobantes» (CSV o XLSX del
 * portal, o Portal IVA) a comprobantes recibidos. Tolerante a variantes de
 * encabezado: busca columnas por nombre normalizado.
 * @param {Array<Array<string>>} filas Filas crudas (primera = encabezados)
 * @returns {Array<object>}
 */
export function parseComprobantesRecibidos(filas = []) {
  if (!Array.isArray(filas) || filas.length < 2) return [];
  const headers = (filas[0] || []).map(h => String(h || ''));
  const idx = {
    fecha: indiceColumna(headers, [h => h.includes('fecha')]),
    tipo: indiceColumna(headers, [h => h.includes('tipo')]),
    punto: indiceColumna(headers, [h => h.includes('punto')]),
    numero: indiceColumna(headers, [h => h.includes('numero')]),
    cuit: indiceColumna(headers, [h => h.includes('cuit')]),
    razon: indiceColumna(headers, [
      h => h.includes('denominacion'), h => h.includes('razon'),
      h => h.includes('emisor') && !h.includes('cuit'), h => h === 'nombre',
    ]),
    total: indiceColumna(headers, [h => h.includes('total'), h => h.includes('importe total')]),
    neto: indiceColumna(headers, [h => h.includes('neto'), h => h.includes('gravad'), h => h.includes('base imponible')]),
    cae: indiceColumna(headers, [h => h.includes('cae')]),
  };
  const idxIva = headers.map((h, i) => ({ h: normHeader(h), i })).filter(x => x.h.includes('iva')).map(x => x.i);
  const idxOtros = headers.map((h, i) => ({ h: normHeader(h), i }))
    .filter(x => x.h.includes('otros') || x.h.includes('percep') || x.h.includes('tributo'))
    .map(x => x.i);

  const salida = [];
  for (const row of filas.slice(1)) {
    if (!Array.isArray(row) || !row.some(c => String(c ?? '').trim() !== '')) continue;
    const txt = (i) => (i >= 0 ? String(row[i] ?? '').trim() : '');
    const total = round2(parseNum(idx.total >= 0 ? row[idx.total] : ''));
    const ivaTotal = round2(idxIva.reduce((s, i) => s + parseNum(row[i]), 0));
    const otros = round2(idxOtros.reduce((s, i) => s + parseNum(row[i]), 0));
    const neto = idx.neto >= 0 ? round2(parseNum(row[idx.neto])) : round2(total - ivaTotal - otros);
    salida.push({
      fecha_emision: normalizarFecha(txt(idx.fecha)),
      tipo_codigo: normalizarTipo(txt(idx.tipo)),
      tipo_nombre: txt(idx.tipo),
      punto_venta: Math.trunc(parseNum(txt(idx.punto))) || 0,
      numero: Math.trunc(parseNum(txt(idx.numero))) || 0,
      cuit_emisor: txt(idx.cuit).replace(/\D/g, ''),
      razon_social: sanitizeRichHtml(txt(idx.razon)).slice(0, 200),
      total,
      neto,
      iva_total: ivaTotal,
      otros_tributos: otros,
      cae: txt(idx.cae),
      raw_json: JSON.stringify(Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']))),
    });
  }
  return salida;
}

function buscarCompraCoincidente(fila) {
  if (!fila.cuit_emisor || !fila.numero) return null;
  const numeroFormateado = `${fila.tipo_codigo} ${String(fila.punto_venta || 0).padStart(4, '0')}-${String(fila.numero).padStart(8, '0')}`;
  const candidatas = compraRepo.query('c')
    .select('c.id, c.numero, c.total, c.contacto_id')
    .where('c.numero', numeroFormateado)
    .all();
  return candidatas.find(c => Math.abs(Number(c.total || 0) - fila.total) <= 0.05) || null;
}

function resolverProveedorPorCuit(cuitDigits, razonSocial) {
  if (!cuitDigits) return null;
  return contactoRepo.query().all()
    .find(c => String(c.cuit || '').replace(/\D/g, '') === cuitDigits) || null;
}

export function importarComprobantesRecibidos({ csvText = '', archivo_base64 = '' } = {}, user = null) {
  let filas;
  if (archivo_base64) {
    filas = readXlsxRowsFromBuffer(Buffer.from(String(archivo_base64), 'base64'));
  } else if (csvText) {
    filas = parseCsvRows(csvText);
  } else {
    throw new Error('Falta el archivo CSV o XLSX exportado desde Mis Comprobantes de ARCA.');
  }
  const normalizados = parseComprobantesRecibidos(filas)
    .filter(f => f.cuit_emisor && f.tipo_codigo && (f.punto_venta > 0 || f.numero > 0));
  if (normalizados.length > MAX_FILAS) {
    throw new Error(`Límite máximo de ${MAX_FILAS} comprobantes por lote excedido.`);
  }

  let creados = 0;
  let duplicados = 0;
  let vinculados = 0;
  comprobanteRepo.transaction(() => {
    const existentes = new Set(
      comprobanteRepo.query().all().map(c => `${c.cuit_emisor}|${c.tipo_codigo}|${c.punto_venta}|${c.numero}`),
    );
    for (const fila of normalizados) {
      const clave = `${fila.cuit_emisor}|${fila.tipo_codigo}|${fila.punto_venta}|${fila.numero}`;
      if (existentes.has(clave)) {
        duplicados++;
        continue;
      }
      const compra = buscarCompraCoincidente(fila);
      comprobanteRepo.create({
        ...fila,
        estado: compra ? 'vinculado' : 'pendiente',
        compra_id: compra?.id || null,
      }, user);
      existentes.add(clave);
      creados++;
      if (compra) vinculados++;
    }
  });
  return { total: normalizados.length, creados, duplicados, vinculados };
}

export function listComprobantesRecibidos({ estado = '', desde = '', hasta = '' } = {}) {
  const q = comprobanteRepo.query('cr')
    .select('cr.*', 'c.numero AS compra_numero')
    .leftJoin('compras', 'c', 'c.id', 'cr.compra_id');
  if (estado) q.where('cr.estado', String(estado));
  if (desde) q.where('cr.fecha_emision', '>=', String(desde).slice(0, 10));
  if (hasta) q.where('cr.fecha_emision', '<=', String(hasta).slice(0, 10));
  return q.orderBy('cr.fecha_emision', 'DESC').orderBy('cr.id', 'DESC').limit(500).all();
}

export function ignorarComprobanteRecibido(id, user = null) {
  const fila = comprobanteRepo.findById(Number(id));
  if (!fila) throw new Error('Comprobante recibido no encontrado.');
  if (fila.estado !== 'pendiente') throw new Error('Solo se puede ignorar un comprobante pendiente.');
  comprobanteRepo.update(fila.id, { estado: 'ignorado' }, user);
  return comprobanteRepo.findById(fila.id);
}

export function vincularComprobanteRecibido(id, { compra_id } = {}, user = null) {
  const fila = comprobanteRepo.findById(Number(id));
  if (!fila) throw new Error('Comprobante recibido no encontrado.');
  const compra = compraRepo.findById(Number(compra_id));
  if (!compra) throw new Error('Compra no encontrada.');
  comprobanteRepo.update(fila.id, { estado: 'vinculado', compra_id: compra.id }, user);
  return comprobanteRepo.findById(fila.id);
}

/**
 * Crea la compra fiscal desde un comprobante recibido pendiente y lo vincula.
 * Importa compras/contactos dinámicamente: esos módulos ya dependen de AFIP
 * (fiscalRules) y un import estático crearía un ciclo afip <-> compras/contactos.
 */
export async function crearCompraDesdeComprobanteRecibido(id, { plan_cuenta_codigo = '' } = {}, user = null) {
  const fila = comprobanteRepo.findById(Number(id));
  if (!fila) throw new Error('Comprobante recibido no encontrado.');
  if (fila.estado === 'vinculado' && fila.compra_id) {
    return { compra_id: fila.compra_id, creado: false };
  }
  if (fila.estado === 'ignorado') throw new Error('El comprobante está ignorado: no se puede crear la compra.');

  let proveedor = resolverProveedorPorCuit(fila.cuit_emisor, fila.razon_social);
  if (!proveedor) {
    const existentePorNombre = fila.razon_social
      ? contactoRepo.query().all().find(c => String(c.nombre || '').trim().toLowerCase() === fila.razon_social.trim().toLowerCase())
      : null;
    if (existentePorNombre) {
      proveedor = existentePorNombre;
    } else {
      const cuitFormateado = fila.cuit_emisor.length === 11
        ? `${fila.cuit_emisor.slice(0, 2)}-${fila.cuit_emisor.slice(2, 10)}-${fila.cuit_emisor.slice(10)}`
        : fila.cuit_emisor;
      const { createContacto } = await import('../../contactos/services/contactoService.js');
      const nuevoId = createContacto({
        nombre: fila.razon_social || `Proveedor ${fila.cuit_emisor}`,
        cuit: cuitFormateado,
        es_proveedor: 1,
      });
      proveedor = contactoRepo.findById(nuevoId);
    }
  }

  const neto = round2(fila.neto || (fila.total - fila.iva_total - fila.otros_tributos));
  const alicuotaIva = neto > 0 ? Number(((fila.iva_total / neto) * 100).toFixed(2)) : 0;
  const plan = plan_cuenta_codigo
    ? planCuentaRepo.query().select('id').where('codigo', String(plan_cuenta_codigo)).limit(1).get()
    : null;
  const numero = `${fila.tipo_codigo} ${String(fila.punto_venta || 0).padStart(4, '0')}-${String(fila.numero || 0).padStart(8, '0')}`;
  const { createCompra } = await import('../../compras/services/compraService.js');
  const compraId = createCompra({
    contacto_id: proveedor.id,
    fecha: fila.fecha_emision || undefined,
    numero,
    tipo_comprobante: fila.tipo_codigo,
    caracter: CARACTERES_DOCUMENTO.FISCAL,
    clase_documento: fila.tipo_codigo.startsWith('NC') ? CLASES_DOCUMENTO.NOTA_CREDITO : fila.tipo_codigo.startsWith('ND') ? CLASES_DOCUMENTO.NOTA_DEBITO : CLASES_DOCUMENTO.FACTURA,
    estado: ESTADOS_COMPRA.CONFIRMADO,
    cae: fila.cae || '',
    observaciones: 'Compra creada desde comprobante recibido de ARCA',
    lineas: [{
      descripcion: `Comprobante ${fila.tipo_codigo} ${numero}`,
      cantidad: 1,
      precio_unitario: neto,
      alicuota_iva: alicuotaIva,
      ...(plan?.id ? { plan_cuenta_id: plan.id } : {}),
    }],
    impuestos: fila.otros_tributos > 0
      ? [{ nombre: 'Otros tributos', tipo: TIPOS_IMPUESTO.PERCEPCION, alicuota: 0, monto: fila.otros_tributos, base: neto }]
      : [],
  }, user);

  comprobanteRepo.update(fila.id, { estado: 'vinculado', compra_id: compraId }, user);
  return { compra_id: compraId, creado: true };
}

/**
 * Constata un comprobante recibido ante ARCA (WSCDC): verifica que el CAE
 * exista y coincida (emisor, tipo, punto de venta, número, fecha y total).
 * Es la consulta oficial por comprobante; ARCA no expone un servicio para
 * listar comprobantes recibidos (eso se resuelve importando Mis Comprobantes).
 */
export async function constatarComprobanteRecibido(id) {
  const fila = comprobanteRepo.findById(Number(id));
  if (!fila) throw new Error('Comprobante recibido no encontrado.');
  if (!String(fila.cae || '').trim()) {
    throw new Error('El comprobante no tiene CAE cargado para constatar en ARCA.');
  }
  return constatarComprobanteAfip({
    cuitEmisor: fila.cuit_emisor,
    tipoComprobante: fila.tipo_codigo,
    numero: `${fila.punto_venta || 0}-${fila.numero || 0}`,
    fecha: fila.fecha_emision,
    total: fila.total,
    cae: fila.cae,
    entidadTipo: 'comprobante_recibido',
    entidadId: fila.id,
  });
}

export class ComprobantesRecibidosService {
  constructor(deps = {}) {
    this.comprobanteRepo = deps.comprobanteRepo || comprobanteRepo;
    this.contactoRepo = deps.contactoRepo || contactoRepo;
    this.compraRepo = deps.compraRepo || compraRepo;
    this.planCuentaRepo = deps.planCuentaRepo || planCuentaRepo;
  }

  parseComprobantesRecibidos(filas = []) {
    return parseComprobantesRecibidos(filas);
  }

  importarComprobantesRecibidos(opts = {}, user = null) {
    return importarComprobantesRecibidos(opts, user);
  }

  listComprobantesRecibidos(opts = {}) {
    return listComprobantesRecibidos(opts);
  }

  ignorarComprobanteRecibido(id, user = null) {
    return ignorarComprobanteRecibido(id, user);
  }

  vincularComprobanteRecibido(id, opts = {}, user = null) {
    return vincularComprobanteRecibido(id, opts, user);
  }

  async crearCompraDesdeComprobanteRecibido(id, opts = {}, user = null) {
    return crearCompraDesdeComprobanteRecibido(id, opts, user);
  }

  async constatarComprobanteRecibido(id) {
    return constatarComprobanteRecibido(id);
  }
}

export const defaultComprobantesRecibidosService = new ComprobantesRecibidosService();
