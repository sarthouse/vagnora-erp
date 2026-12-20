import { ESTADOS_LIQUIDACION } from '../../../core/stateMachine.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { getLiquidacionById, listConceptos } from './nominaService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
const liquidacionRepoLsd = new BaseRepository({ model: MODELS.liquidaciones_sueldos });
const licenciaRepoLsd = new BaseRepository({ model: MODELS.empleado_licencias });

function padLeftZero(val, len) {
  return String(val ?? '').replace(/\D+/g, '').slice(0, len).padStart(len, '0');
}

function padRightSpace(val, len) {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, len)
    .padEnd(len, ' ');
}

function fmtAmountFixed(amount, len = 15) {
  const cents = Math.round(Math.max(0, Number(amount || 0)) * 100);
  return String(cents).slice(0, len).padStart(len, '0');
}

function mapTipoLiqLsd(tipo) {
  const t = String(tipo || '').toLowerCase();
  if (t.includes('quincena')) return 'Q';
  if (t.includes('sac') || t.includes('aguinaldo')) return 'S';
  if (t.includes('final')) return 'F';
  return 'M';
}

function mapFormaPagoLsd(forma) {
  const f = String(forma || '').toLowerCase();
  if (f.includes('efectivo')) return '2';
  if (f.includes('cheque')) return '3';
  return '1';
}

/**
 * Genera el archivo TXT posicional de Parametrización de Conceptos para Libro de Sueldos Digital (ARCA).
 */
export function exportarConceptosLsdTxt() {
  const conceptos = listConceptos({ soloActivos: true });
  const lines = conceptos.map(c => [
    padLeftZero(c.codigo_afip_lsd || '110000', 6),
    padRightSpace(c.codigo_interno, 10),
    padRightSpace(c.descripcion, 150),
    c.aporta_sipa ? '1' : '0',
    c.aporta_inssjp ? '1' : '0',
    c.aporta_os ? '1' : '0',
    c.aporta_fsr ? '1' : '0',
    c.aporta_lrt ? '1' : '0',
    c.base_sac ? '1' : '0',
    '1',
  ].join(''));
  return lines.join('\r\n');
}

/**
 * Genera el archivo TXT posicional de Liquidación (Registros 01, 02, 03 y 04)
 * según especificación Libro de Sueldos Digital ARCA (RG 3669 / RG 5249).
 */
export function exportarLiquidacionLsdTxt(liquidacionId) {
  const det = getLiquidacionById(liquidacionId);
  if (!det) throw new Error('Liquidación no encontrada');
  const { liquidacion: liq, recibos } = det;
  const emp = getEmpresaConfig() || {};
  const cuitEmpleador = padLeftZero(emp.cuit || '00000000000', 11);
  const periodoAAAAMM = String(liq.periodo || '').replace(/\D+/g, '').slice(0, 6).padEnd(6, '0');
  const fechaPagoAAAAMMDD = String(liq.fecha_pago || liq.fecha_liquidacion || '').replace(/\D+/g, '').slice(0, 8).padEnd(8, '0');

  const lines = [];

  // Registro 01: Cabecera de Liquidación
  lines.push([
    '01',
    cuitEmpleador,
    'SJ',
    periodoAAAAMM,
    mapTipoLiqLsd(liq.tipo_liquidacion),
    padLeftZero(liq.id, 5),
    '30',
    padLeftZero(recibos.length, 6),
  ].join(''));

  const periodoDesde = `${String(liq.periodo || '').slice(0, 7)}-01`;
  const periodoHasta = (() => {
    const [y, m] = String(liq.periodo || '').split('-').map(Number);
    if (!y || !m) return periodoDesde;
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  })();
  const situacionPorEmpleado = new Map();
  for (const lic of licenciaRepoLsd.query().where('estado', 'Aprobada').where('paga_art', 1).all()) {
    const desde = String(lic.fecha_desde || '').slice(0, 10);
    const hasta = String(lic.fecha_hasta || lic.fecha_desde || '').slice(0, 10);
    if (desde && hasta && desde <= periodoHasta && hasta >= periodoDesde) {
      situacionPorEmpleado.set(Number(lic.empleado_id), '20');
    }
  }

  for (const r of recibos) {
    const cuilDigits = padLeftZero(r.cuil || '00000000000', 11);
    const situacionRevista = situacionPorEmpleado.get(Number(r.empleado_id)) || padLeftZero(r.situacion_revista_afip || '01', 2);

    // Registro 02: Datos Referenciales del Trabajador
    lines.push([
      '02',
      cuilDigits,
      padRightSpace(r.legajo || String(r.empleado_id), 10),
      padRightSpace(r.sector || 'Producción', 50),
      padLeftZero(r.cbu || '', 22),
      '030',
      fechaPagoAAAAMMDD,
      '        ',
      mapFormaPagoLsd(r.forma_pago),
      situacionRevista,
      padLeftZero(r.condicion_afip || '01', 2),
      padLeftZero(r.actividad_afip || '049', 3),
      padLeftZero(r.obra_social_codigo || '104309', 6),
      padLeftZero(r.obra_social_adherentes || 0, 2),
      padLeftZero(r.modalidad_contrato_afip || '008', 3),
      padLeftZero(r.dias_trabajados ?? 30, 2),
    ].join(''));

    // Registro 03: Detalle de Conceptos Liquidados
    for (const l of (r.lineas || [])) {
      const esHaber = Number(l.importe_haber || 0) > 0;
      const esDesc = Number(l.importe_descuento || 0) > 0;
      const esContrib = Number(l.importe_contribucion || 0) > 0;
      const importe = esHaber ? l.importe_haber : (esDesc ? l.importe_descuento : l.importe_contribucion);
      if (!(Number(importe) > 0)) continue;

      lines.push([
        '03',
        cuilDigits,
        padRightSpace(l.codigo_interno || l.codigo_afip_lsd || '110000', 10),
        fmtAmountFixed(l.cantidad ?? 1, 5),
        ' ',
        fmtAmountFixed(importe, 15),
        esHaber ? 'C' : (esContrib ? 'C' : 'D'),
        '      ',
      ].join(''));
    }

    // Registro 04: Bases Imponibles SICOSS / F.931 (Base 1 a Base 9)
    lines.push([
      '04',
      cuilDigits,
      '0',
      '00',
      r.convenio_cct_id ? '1' : '0',
      '1',
      '0',
      '1',
      '0',
      situacionRevista,
      padLeftZero(r.condicion_afip || '01', 2),
      padLeftZero(r.actividad_afip || '049', 3),
      padLeftZero(r.modalidad_contrato_afip || '008', 3),
      '00',
      '01',
      fmtAmountFixed(r.base_imponible_1, 15),
      fmtAmountFixed(r.base_imponible_2, 15),
      fmtAmountFixed(r.base_imponible_3, 15),
      fmtAmountFixed(r.base_imponible_4, 15),
      fmtAmountFixed(r.base_imponible_5, 15),
      fmtAmountFixed(r.base_imponible_6, 15),
      fmtAmountFixed(r.base_imponible_7, 15),
      fmtAmountFixed(r.base_imponible_8, 15),
      fmtAmountFixed(r.base_imponible_9, 15),
    ].join(''));
  }

  return lines.join('\r\n');
}

/**
 * Papel de Trabajo F.931 consolidado para control previo a la declaración jurada en ARCA.
 */
export function getPapelTrabajoF931(liquidacionId) {
  const det = getLiquidacionById(liquidacionId);
  if (!det) throw new Error('Liquidación no encontrada');
  const { liquidacion: liq, recibos } = det;

  const bases = {
    base_1: 0, base_2: 0, base_3: 0, base_4: 0, base_5: 0,
    base_6: 0, base_7: 0, base_8: 0, base_9: 0,
  };
  const aportes = { jubilacion_sipa: 0, inssjp_pami: 0, obra_social: 0, sindicato: 0, otros: 0, total_aportes: 0 };
  const contribuciones = { sipa_inssjp_fne: 0, obra_social: 0, art_lrt_scvo: 0, total_contribuciones: 0 };

  for (const r of recibos) {
    for (let i = 1; i <= 9; i++) {
      bases[`base_${i}`] = Number((bases[`base_${i}`] + Number(r[`base_imponible_${i}`] || 0)).toFixed(2));
    }
    for (const l of (r.lineas || [])) {
      const cod = l.codigo_interno || '';
      const lsd = l.codigo_afip_lsd || '';
      const desc = Number(l.importe_descuento || 0);
      const cont = Number(l.importe_contribucion || 0);
      if (desc > 0) {
        if (cod === 'JUBILACION' || lsd === '810001') aportes.jubilacion_sipa += desc;
        else if (cod === 'PAMI' || lsd === '810002') aportes.inssjp_pami += desc;
        else if (cod === 'OBRA_SOCIAL' || lsd === '810003') aportes.obra_social += desc;
        else if (cod === 'SINDICATO' || lsd === '810004') aportes.sindicato += desc;
        else aportes.otros += desc;
        aportes.total_aportes += desc;
      }
      if (cont > 0) {
        if (cod === 'CONTRIB_SIPA' || lsd === '820001') contribuciones.sipa_inssjp_fne += cont;
        else if (cod === 'CONTRIB_OS' || lsd === '820002') contribuciones.obra_social += cont;
        else contribuciones.art_lrt_scvo += cont;
        contribuciones.total_contribuciones += cont;
      }
    }
  }

  for (const k of Object.keys(aportes)) aportes[k] = Number(aportes[k].toFixed(2));
  for (const k of Object.keys(contribuciones)) contribuciones[k] = Number(contribuciones[k].toFixed(2));

  const aportesF931 = Number((aportes.jubilacion_sipa + aportes.inssjp_pami + aportes.obra_social + aportes.otros).toFixed(2));
  const totalF931Arca = Number((aportesF931 + contribuciones.total_contribuciones).toFixed(2));

  return {
    liquidacion_id: liq.id,
    numero: liq.numero,
    periodo: liq.periodo,
    tipo_liquidacion: liq.tipo_liquidacion,
    cantidad_empleados: recibos.length,
    total_remunerativo: Number(liq.total_remunerativo || 0),
    total_no_remunerativo: Number(liq.total_no_remunerativo || 0),
    bases_totales: bases,
    aportes_trabajador: aportes,
    contribuciones_empleador: contribuciones,
    total_f931_arca: totalF931Arca,
    total_sindicato: aportes.sindicato,
  };
}

function normalizarPeriodoInput(periodo) {
  const digitos = String(periodo || '').replace(/\D+/g, '').slice(0, 6);
  const mes = Number(digitos.slice(4, 6));
  if (digitos.length !== 6 || !(mes >= 1 && mes <= 12)) {
    const err = new Error('Indicá el período en formato YYYY-MM.');
    err.status = 400;
    throw err;
  }
  return { periodoAAAAMM: digitos, periodoTexto: `${digitos.slice(0, 4)}-${digitos.slice(4, 6)}` };
}

function liquidacionesDelPeriodo(periodo, { soloConfirmadas = true } = {}) {
  const { periodoTexto } = normalizarPeriodoInput(periodo);
  const qb = liquidacionRepoLsd.query().where('periodo', periodoTexto).orderBy('id', 'ASC');
  if (soloConfirmadas) qb.where('estado', ESTADOS_LIQUIDACION.CONFIRMADA);
  return qb.all();
}

function error404(mensaje) {
  const err = new Error(mensaje);
  err.status = 404;
  return err;
}

/**
 * LSD consolidado del período (§11 Fase 1): unifica los registros 02/03/04
 * de todas las liquidaciones confirmadas del período bajo una única
 * cabecera 01, reutilizando el generador por liquidación.
 */
export function exportarPeriodoLsdConsolidadoTxt({ periodo } = {}) {
  const { periodoAAAAMM, periodoTexto } = normalizarPeriodoInput(periodo);
  const liquidaciones = liquidacionesDelPeriodo(periodoTexto);
  if (!liquidaciones.length) {
    throw error404(`No hay liquidaciones confirmadas en el período ${periodoTexto}.`);
  }
  const emp = getEmpresaConfig() || {};
  const cuitEmpleador = padLeftZero(emp.cuit || '00000000000', 11);

  const cuerpo = [];
  let totalRecibos = 0;
  for (const liq of liquidaciones) {
    const det = getLiquidacionById(liq.id);
    totalRecibos += (det?.recibos || []).length;
    const lineas = String(exportarLiquidacionLsdTxt(liq.id)).split('\r\n');
    for (const linea of lineas) {
      if (linea && !linea.startsWith('01')) cuerpo.push(linea);
    }
  }

  const cabecera = [
    '01',
    cuitEmpleador,
    'SJ',
    periodoAAAAMM,
    'M',
    padLeftZero(0, 5),
    '30',
    padLeftZero(totalRecibos, 6),
  ].join('');
  return [cabecera, ...cuerpo].join('\r\n');
}

function nombreEmpleadoRecibo(r) {
  return r.nombre_completo
    || [r.empleado_apellido || r.apellido || '', r.empleado_nombre || r.nombre || ''].filter(Boolean).join(', ')
    || '';
}

function escaparCsv(valor) {
  const texto = String(valor ?? '').replace(/;/g, ',').replace(/["\r\n]+/g, ' ');
  return /[";]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/**
 * Archivo bancario genérico (§11 Fase 1): CSV por punto y coma con los
 * recibos de neto > 0 y CBU válido de 22 dígitos. Los recibos sin CBU
 * válido se reportan como excluidos (nunca se silencian) y la suma de
 * incluidos + excluidos + no positivos cuadra contra el neto total.
 */
export function exportarArchivoBancario({ liquidacion_id = null, periodo = null } = {}) {
  let liquidaciones;
  if (liquidacion_id) {
    const det = getLiquidacionById(Number(liquidacion_id));
    if (!det) throw error404('Liquidación no encontrada');
    if (det.liquidacion?.estado === ESTADOS_LIQUIDACION.ANULADA) throw error404('La liquidación está anulada.');
    liquidaciones = [det.liquidacion];
  } else {
    liquidaciones = liquidacionesDelPeriodo(periodo);
    if (!liquidaciones.length) {
      const { periodoTexto } = normalizarPeriodoInput(periodo);
      throw error404(`No hay liquidaciones confirmadas en el período ${periodoTexto}.`);
    }
  }

  const round2 = (v) => Number((Number(v) || 0).toFixed(2));
  const filas = [];
  const excluidos = [];
  let sumaIncluida = 0;
  let sumaExcluidos = 0;
  let sumaNoPositivos = 0;
  let sumaTotalRecibos = 0;

  for (const liq of liquidaciones) {
    const det = getLiquidacionById(liq.id);
    for (const r of det?.recibos || []) {
      const neto = round2(r.neto_a_pagar ?? r.total_neto ?? r.neto ?? 0);
      sumaTotalRecibos = round2(sumaTotalRecibos + neto);
      const nombre = nombreEmpleadoRecibo(r);
      if (!(neto > 0)) {
        sumaNoPositivos = round2(sumaNoPositivos + neto);
        continue;
      }
      const cbu = String(r.cbu || '').replace(/\D+/g, '');
      if (cbu.length !== 22) {
        excluidos.push({
          recibo_id: r.id,
          empleado: nombre,
          importe_neto: neto,
          motivo: cbu ? 'CBU invalido (debe tener 22 digitos)' : 'Sin CBU cargado',
        });
        sumaExcluidos = round2(sumaExcluidos + neto);
        continue;
      }
      filas.push([
        cbu,
        String(r.cuil || '').replace(/\D+/g, ''),
        escaparCsv(nombre),
        neto.toFixed(2),
        escaparCsv(`${liq.periodo || ''}/L${liq.id}-R${r.id}`),
      ].join(';'));
      sumaIncluida = round2(sumaIncluida + neto);
    }
  }

  const csv = '\uFEFF' + ['cbu;cuil;empleado;importe_neto;referencia', ...filas].join('\r\n');
  const cuadra = Math.abs(round2(sumaIncluida + sumaExcluidos + sumaNoPositivos) - sumaTotalRecibos) < 0.01;
  return {
    csv,
    incluidos_count: filas.length,
    suma_incluida: sumaIncluida,
    excluidos,
    suma_excluidos: sumaExcluidos,
    suma_total_recibos: sumaTotalRecibos,
    cuadra,
  };
}

/** Consolida el papel de trabajo F.931 de una liquidacion o de todo un periodo. */
export function consolidarPapelTrabajoF931({ liquidacion_id = null, periodo = null } = {}) {
  let liquidaciones;
  if (liquidacion_id) {
    liquidaciones = [getPapelTrabajoF931(Number(liquidacion_id))];
  } else {
    const liqs = liquidacionesDelPeriodo(periodo);
    if (!liqs.length) {
      const { periodoTexto } = normalizarPeriodoInput(periodo);
      throw error404(`No hay liquidaciones confirmadas en el período ${periodoTexto}.`);
    }
    liquidaciones = liqs.map((liq) => getPapelTrabajoF931(liq.id));
  }

  const round2 = (v) => Number((Number(v) || 0).toFixed(2));
  const suma = (fn) => round2(liquidaciones.reduce((a, p) => a + Number(fn(p) || 0), 0));
  return {
    periodo: liquidacion_id ? (liquidaciones[0]?.periodo || '') : normalizarPeriodoInput(periodo).periodoTexto,
    liquidacion_ids: liquidaciones.map((p) => p.liquidacion_id),
    cantidad_empleados: liquidaciones.reduce((a, p) => a + Number(p.cantidad_empleados || 0), 0),
    total_remunerativo: suma((p) => p.total_remunerativo),
    total_no_remunerativo: suma((p) => p.total_no_remunerativo),
    bases_totales: Object.fromEntries(
      Object.keys(liquidaciones[0]?.bases_totales || {}).map((k) => [k, suma((p) => p.bases_totales?.[k])]),
    ),
    aportes_trabajador: Object.fromEntries(
      Object.keys(liquidaciones[0]?.aportes_trabajador || {}).map((k) => [k, suma((p) => p.aportes_trabajador?.[k])]),
    ),
    contribuciones_empleador: Object.fromEntries(
      Object.keys(liquidaciones[0]?.contribuciones_empleador || {}).map((k) => [k, suma((p) => p.contribuciones_empleador?.[k])]),
    ),
    total_sindicato: suma((p) => p.total_sindicato),
    total_f931_arca: suma((p) => p.total_f931_arca),
  };
}

export function exportarF931Csv(consolidado) {
  const filas = [
    ['seccion', 'concepto', 'monto'],
    ['Periodo', consolidado.periodo || '', ''],
    ['Liquidaciones', (consolidado.liquidacion_ids || []).join(' '), ''],
    ['Empleados', String(consolidado.cantidad_empleados || 0), ''],
    ['Remunerativo total', '', Number(consolidado.total_remunerativo || 0).toFixed(2)],
    ['No remunerativo total', '', Number(consolidado.total_no_remunerativo || 0).toFixed(2)],
  ];
  for (let i = 1; i <= 9; i++) {
    filas.push([`Base ${i}`, `Base imponible ${i}`, Number(consolidado.bases_totales?.[`base_${i}`] || 0).toFixed(2)]);
  }
  const aportes = consolidado.aportes_trabajador || {};
  filas.push(
    ['Aportes del trabajador', 'Jubilacion SIPA', Number(aportes.jubilacion_sipa || 0).toFixed(2)],
    ['Aportes del trabajador', 'INSSJP / PAMI', Number(aportes.inssjp_pami || 0).toFixed(2)],
    ['Aportes del trabajador', 'Obra social', Number(aportes.obra_social || 0).toFixed(2)],
    ['Aportes del trabajador', 'Sindicato', Number(aportes.sindicato || 0).toFixed(2)],
    ['Aportes del trabajador', 'Otros aportes', Number(aportes.otros || 0).toFixed(2)],
    ['Aportes del trabajador', 'Total aportes', Number(aportes.total_aportes || 0).toFixed(2)],
  );
  const contribuciones = consolidado.contribuciones_empleador || {};
  filas.push(
    ['Contribuciones empleador', 'SIPA / INSSJP / FNE', Number(contribuciones.sipa_inssjp_fne || 0).toFixed(2)],
    ['Contribuciones empleador', 'Obra social', Number(contribuciones.obra_social || 0).toFixed(2)],
    ['Contribuciones empleador', 'ART / LRT / SCVO', Number(contribuciones.art_lrt_scvo || 0).toFixed(2)],
    ['Contribuciones empleador', 'Total contribuciones', Number(contribuciones.total_contribuciones || 0).toFixed(2)],
  );
  filas.push(['TOTAL F.931 ARCA', '', Number(consolidado.total_f931_arca || 0).toFixed(2)]);
  return '\uFEFF' + filas.map((f) => f.map(escaparCsv).join(';')).join('\r\n');
}

export class LibroSueldosDigitalService {
  constructor(deps = {}) {
    this.empresaRepo = deps.empresaRepo || empresaRepo;
    this.getLiquidacionById = deps.getLiquidacionById || ((...args) => getLiquidacionById(...args));
    this.listConceptos = deps.listConceptos || ((...args) => listConceptos(...args));
  }

  exportarConceptosLsdTxt() {
    const conceptos = this.listConceptos({ soloActivos: true });
    return conceptos.map(c => [
      padLeftZero(c.codigo_afip_lsd || '110000', 6),
      padRightSpace(c.codigo_interno, 10),
      padRightSpace(c.descripcion, 150),
      c.aporta_sipa ? '1' : '0',
      c.aporta_inssjp ? '1' : '0',
      c.aporta_os ? '1' : '0',
      c.aporta_fsr ? '1' : '0',
      c.aporta_renatea ? '1' : '0',
      c.aporta_diferencial ? '1' : '0',
      c.contrib_sipa ? '1' : '0',
      c.contrib_inssjp ? '1' : '0',
      c.contrib_os ? '1' : '0',
      c.contrib_fsr ? '1' : '0',
      c.contrib_renatea ? '1' : '0',
      c.contrib_art ? '1' : '0',
      c.tipo_concepto === 'Descuento' ? '1' : '0',
    ].join('')).join('\r\n');
  }

  getPapelTrabajoF931(liquidacionId) {
    return getPapelTrabajoF931(liquidacionId);
  }
}

export const defaultLibroSueldosDigitalService = new LibroSueldosDigitalService();
