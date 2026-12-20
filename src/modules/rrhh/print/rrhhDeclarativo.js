import { fmtDateAr } from '../../../core/print/pdfBuilder.js';
import { fmtMoneyAr } from '../../../core/print/printLayout.js';

/**
 * Fase 6 (§12): liquidación y recibos de sueldo como spec declarativo.
 * La fuente es el snapshot congelado al confirmar la liquidación; sin
 * snapshot (borrador o histórica previa) se usa el detalle vivo.
 */

function numeroALetrasEntero(n) {
  const num = Math.floor(Math.abs(Number(n) || 0));
  if (num === 0) return 'cero';
  const unidades = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiún', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
  const decenas = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
  const centenas = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

  function menorMil(x) {
    if (x === 0) return '';
    if (x === 100) return 'cien';
    const c = Math.floor(x / 100);
    const resto = x % 100;
    const cTxt = c > 0 ? centenas[c] : '';
    let rTxt = '';
    if (resto > 0 && resto < 30) {
      rTxt = unidades[resto];
    } else if (resto >= 30) {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      rTxt = u > 0 ? `${decenas[d]} y ${unidades[u]}` : decenas[d];
    }
    return [cTxt, rTxt].filter(Boolean).join(' ');
  }

  const millones = Math.floor(num / 1000000);
  const miles = Math.floor((num % 1000000) / 1000);
  const resto = num % 1000;
  const parts = [];
  if (millones > 0) parts.push(millones === 1 ? 'un millón' : `${menorMil(millones)} millones`);
  if (miles > 0) parts.push(miles === 1 ? 'mil' : `${menorMil(miles)} mil`);
  if (resto > 0) parts.push(menorMil(resto));
  return parts.join(' ');
}

export function numeroALetrasPesos(monto) {
  const val = Math.max(0, Number(monto || 0));
  const ent = Math.floor(val);
  const dec = Math.round((val - ent) * 100);
  const decStr = String(dec).padStart(2, '0');
  return `Son pesos ${numeroALetrasEntero(ent)} con ${decStr}/100`;
}

export function snapshotLiquidacionDesdeDetalle(detalle = {}, params = {}, empCfg = {}) {
  const doc = { ...(detalle.liquidacion || {}) };
  delete doc.snapshot_json;
  return {
    liquidacion: doc,
    recibos: detalle.recibos || [],
    params: params || {},
    emp: {
      razon_social: empCfg.razon_social || '',
      nombre_fantasia: empCfg.nombre_fantasia || '',
      cuit: empCfg.cuit || '',
      condicion_iva: empCfg.condicion_iva || '',
      direccion: empCfg.direccion || '',
      localidad: empCfg.localidad || '',
      provincia: empCfg.provincia || '',
      telefono: empCfg.telefono || '',
      email: empCfg.email || '',
      lct_ultimo_deposito_periodo: empCfg.lct_ultimo_deposito_periodo || '',
      lct_ultimo_deposito_fecha: empCfg.lct_ultimo_deposito_fecha || '',
      lct_ultimo_deposito_banco: empCfg.lct_ultimo_deposito_banco || '',
    },
  };
}

export function detalleDesdeSnapshotLiquidacion(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.liquidacion) return { ...parsed, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}

export function specLiquidacion(detalle = {}, emp = {}) {
  const liq = detalle.liquidacion || {};
  const recibos = detalle.recibos || detalle.items || [];
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'LIQUIDACIÓN DE SUELDOS' },
    contraparte: null,
    bloques: [
      {
        tipo: 'seccion',
        titulo: 'Liquidación',
        lineas: [
          { label: 'Período', valor: liq.periodo || '-' },
          { label: 'Tipo', valor: liq.tipo_liquidacion || '-' },
          { label: 'Fecha de liquidación', valor: liq.fecha_liquidacion || '-' },
          { label: 'Fecha de pago', valor: liq.fecha_pago || '-' },
          { label: 'Estado', valor: liq.estado || '-' },
          ...(liq.asiento_id ? [{ label: 'Asiento', valor: `#${liq.asiento_id}` }] : []),
        ],
      },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'legajo', label: 'Legajo', ancho: 18 },
          { clave: '_empleado', label: 'Empleado', ancho: 52 },
          { clave: 'sector', label: 'Sector', ancho: 26 },
          { clave: 'total_remunerativo', label: 'Remun.', ancho: 24, align: 'right', formato: 'money', total: true },
          { clave: 'total_no_remunerativo', label: 'No Rem.', ancho: 24, align: 'right', formato: 'money', total: true },
          { clave: 'total_descuentos', label: 'Retenc.', ancho: 24, align: 'right', formato: 'money', total: true },
          { clave: 'total_contribuciones', label: 'Contrib.', ancho: 24, align: 'right', formato: 'money', total: true },
          { clave: '_neto', label: 'Neto', ancho: 26, align: 'right', formato: 'money', total: true },
        ],
        filas: recibos.map(r => ({
          ...r,
          _empleado: r.nombre_completo || r.empleado_nombre || '-',
          _neto: Number(r.neto_a_pagar ?? r.neto ?? 0),
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Remun.:', monto: Number(liq.total_remunerativo || 0) },
          { label: 'No Rem.:', monto: Number(liq.total_no_remunerativo || 0) },
          { label: 'Retenc.:', monto: Number(liq.total_retenciones ?? liq.total_descuentos ?? 0) },
          { label: 'Contrib.:', monto: Number(liq.total_contribuciones || 0) },
        ],
        total: { label: 'TOTAL NETO A PAGAR:', monto: Number(liq.total_neto || 0) },
      },
    ],
    codigoBarras: null,
    anulado: String(detalle.estadoActual || liq.estado || '') === 'Anulada',
  };
}

function antiguedadAnios(fechaIngreso, fechaRef) {
  if (!fechaIngreso || !fechaRef) return 0;
  const a = new Date(fechaIngreso);
  const b = new Date(fechaRef);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  let anios = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) anios--;
  return Math.max(0, anios);
}

function bloquesRecibo(rec, liq, empSnap, params) {
  const emp = empSnap || {};
  const allLineas = Array.isArray(rec.lineas) ? rec.lineas : [];
  const contribLineas = allLineas.filter(l => Number(l.importe_contribucion || 0) > 0);
  const trabLineas = allLineas.filter(l => Number(l.importe_haber || 0) > 0 || Number(l.importe_descuento || 0) > 0);
  const sueldoBruto = Number((Number(rec.total_remunerativo || 0) + Number(rec.total_no_remunerativo || 0)).toFixed(2));
  const costoTotal = Number((sueldoBruto + Number(rec.total_contribuciones || 0)).toFixed(2));
  const antig = antiguedadAnios(rec.fecha_ingreso, liq.fecha_liquidacion);
  const [anioStr, mesStr] = String(liq.periodo || '').split('-');
  const quincenaStr = liq.tipo_liquidacion === 'Primera Quincena' ? '1°' : liq.tipo_liquidacion === 'Segunda Quincena' ? '2°' : '-';
  const depPeriodo = emp.lct_ultimo_deposito_periodo || params?.nomina_ultimo_dep_periodo || '';
  const depFecha = emp.lct_ultimo_deposito_fecha || params?.nomina_ultimo_dep_fecha || liq.fecha_pago || '';
  const depBanco = emp.lct_ultimo_deposito_banco || params?.nomina_ultimo_dep_banco || liq.banco_deposito_aportes || '';
  const ultDepTxt = [depPeriodo ? `Per. ${depPeriodo}` : '', depFecha ? fmtDateAr(depFecha) : '', depBanco].filter(Boolean).join(' · ');

  return [
    {
      tipo: 'seccion',
      titulo: 'Empleador',
      lineas: [
        { label: 'Razón social', valor: emp.razon_social || emp.nombre_fantasia || '-' },
        ...(emp.cuit ? [{ label: 'CUIT', valor: emp.cuit }] : []),
        ...(emp.direccion ? [{ label: 'Dirección', valor: [emp.direccion, emp.localidad, emp.provincia].filter(Boolean).join(', ') }] : []),
      ],
    },
    {
      tipo: 'seccion',
      titulo: 'Recibo de haberes Ley 20.744 y 27.802',
      lineas: [
        { label: 'Apellido y nombre', valor: rec.nombre_completo || rec.empleado_nombre || '-' },
        { label: 'Nº legajo', valor: rec.legajo || '-' },
        { label: 'CUIL', valor: rec.cuil || '-' },
        { label: 'Categoría laboral', valor: `${rec.categoria_laboral || '-'} (${rec.puesto || rec.sector || '-'})` },
        { label: 'Fecha de ingreso', valor: fmtDateAr(rec.fecha_ingreso) || '-' },
        { label: 'Antigüedad reconocida', valor: `${antig} año(s)` },
        { label: 'Período de pago', valor: liq.periodo || '-' },
        { label: 'Quincena / Mes / Año', valor: `${quincenaStr} / ${mesStr || '-'} / ${anioStr || '-'}` },
        { label: 'Últ. depósito aportes', valor: ultDepTxt || 'Sin informar' },
      ],
    },
    {
      tipo: 'tabla',
      titulo: 'COSTO TOTAL EMPLEADOR',
      columnas: [
        { clave: '_concepto', label: 'Concepto', ancho: 84 },
        { clave: '_unidad', label: 'Unidad', ancho: 24, align: 'right' },
        { clave: 'base_calculo', label: 'Base', ancho: 34, align: 'right', formato: 'money' },
        { clave: 'importe_contribucion', label: 'Monto', ancho: 36, align: 'right', formato: 'money', total: true },
      ],
      filas: contribLineas.map(l => ({
        ...l,
        _concepto: `${l.codigo_afip_lsd || ''} · ${l.descripcion || '-'}`.trim(),
        _unidad: l.cantidad ? `${l.cantidad}%` : '-',
      })),
    },
    {
      tipo: 'tabla',
      titulo: 'REMUNERACIONES / SUELDO BRUTO',
      columnas: [
        { clave: '_concepto', label: 'Concepto', ancho: 62 },
        { clave: 'cantidad', label: 'Unidad', ancho: 20, align: 'right' },
        { clave: 'base_calculo', label: 'Base', ancho: 28, align: 'right', formato: 'money' },
        { clave: '_noRem', label: 'No Rem.', ancho: 30, align: 'right' },
        { clave: '_monto', label: 'Monto Rem / Ded', ancho: 34, align: 'right' },
      ],
      filas: trabLineas.map(l => {
        const isNoRem = l.concepto_tipo === 'no_remunerativo';
        const desc = Number(l.importe_descuento || 0);
        const haber = Number(l.importe_haber || 0);
        return {
          ...l,
          _concepto: `${l.codigo_afip_lsd || ''} · ${l.descripcion || '-'}`.trim(),
          _noRem: isNoRem && haber > 0 ? fmtMoneyAr(haber) : '',
          _monto: desc > 0 ? `-${fmtMoneyAr(desc)}` : (!isNoRem && haber > 0 ? fmtMoneyAr(haber) : ''),
        };
      }),
    },
    {
      tipo: 'totales',
      lineas: [
        { label: 'Subtotal contribuciones empleador:', monto: Number(rec.total_contribuciones || 0) },
        { label: 'Costo total empleador:', monto: costoTotal },
        { label: 'Sueldo bruto:', monto: sueldoBruto },
      ],
      total: { label: 'NETO A PERCIBIR:', monto: Number(rec.neto_a_pagar || 0) },
    },
    { tipo: 'texto', texto: `Son pesos: ${numeroALetrasPesos(rec.neto_a_pagar || 0)}` },
    {
      tipo: 'seccion',
      titulo: 'Pago',
      lineas: [
        { label: 'Lugar y fecha de pago', valor: `${emp.localidad || emp.provincia || '-'}, ${fmtDateAr(liq.fecha_pago || liq.fecha_liquidacion) || '-'}` },
        { label: 'Acreditado en', valor: rec.cbu ? `CBU ${rec.cbu}` : (rec.forma_pago || 'Efectivo') },
      ],
    },
    { tipo: 'firmas', izquierda: 'Firma del empleado', derecha: 'Firma del empleador' },
  ];
}

export function specRecibos(detalle = {}, emp = {}, { reciboId = null, params = {} } = {}) {
  const liq = detalle.liquidacion || {};
  const empSnap = detalle.emp && Object.keys(detalle.emp).length ? detalle.emp : emp;
  const paramsEff = detalle.params && Object.keys(detalle.params).length ? detalle.params : params;
  let recibos = detalle.recibos || [];
  if (reciboId) recibos = recibos.filter(r => Number(r.id) === Number(reciboId));
  return {
    formato: 'A4',
    copias: ['ORIGINAL', 'DUPLICADO'],
    encabezado: { tipo: 'empresa', titulo: 'RECIBO DE HABERES' },
    contraparte: null,
    bloques: recibos.flatMap(rec => {
      const propios = bloquesRecibo(rec, liq, empSnap, paramsEff);
      const firmas = detalle.firmas || [];
      if (firmas.length) propios.push({ tipo: 'firmasElectronicas', firmas });
      return propios;
    }),
    codigoBarras: null,
    anulado: String(detalle.estadoActual || liq.estado || '') === 'Anulada',
  };
}


export function specPapelTrabajoF931(consolidado = {}, emp = {}) {
  const filas = [
    { concepto: 'Base imponible 1', monto: Number(consolidado.bases_totales?.base_1 || 0) },
    { concepto: 'Base imponible 2', monto: Number(consolidado.bases_totales?.base_2 || 0) },
    { concepto: 'Base imponible 3', monto: Number(consolidado.bases_totales?.base_3 || 0) },
    { concepto: 'Base imponible 4', monto: Number(consolidado.bases_totales?.base_4 || 0) },
    { concepto: 'Base imponible 5', monto: Number(consolidado.bases_totales?.base_5 || 0) },
    { concepto: 'Base imponible 6', monto: Number(consolidado.bases_totales?.base_6 || 0) },
    { concepto: 'Base imponible 7', monto: Number(consolidado.bases_totales?.base_7 || 0) },
    { concepto: 'Base imponible 8', monto: Number(consolidado.bases_totales?.base_8 || 0) },
    { concepto: 'Base imponible 9', monto: Number(consolidado.bases_totales?.base_9 || 0) },
  ];
  const aportes = consolidado.aportes_trabajador || {};
  const contribuciones = consolidado.contribuciones_empleador || {};
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'PAPEL DE TRABAJO F.931' },
    contraparte: null,
    bloques: [
      {
        tipo: 'seccion',
        titulo: 'Período',
        lineas: [
          { label: 'Período', valor: consolidado.periodo || '-' },
          { label: 'Liquidaciones', valor: String((consolidado.liquidacion_ids || []).length) },
          { label: 'Empleados', valor: String(consolidado.cantidad_empleados || 0) },
          { label: 'Total remunerativo', valor: Number(consolidado.total_remunerativo || 0) },
          { label: 'Total no remunerativo', valor: Number(consolidado.total_no_remunerativo || 0) },
        ],
      },
      {
        tipo: 'tabla',
        titulo: 'Bases imponibles',
        columnas: [
          { clave: 'concepto', label: 'Concepto', ancho: 70 },
          { clave: 'monto', label: 'Monto', ancho: 40, align: 'right', formato: 'money' },
        ],
        filas,
      },
      {
        tipo: 'seccion',
        titulo: 'Aportes del trabajador',
        lineas: [
          { label: 'Jubilación SIPA', valor: Number(aportes.jubilacion_sipa || 0) },
          { label: 'INSSJP / PAMI', valor: Number(aportes.inssjp_pami || 0) },
          { label: 'Obra social', valor: Number(aportes.obra_social || 0) },
          { label: 'Sindicato', valor: Number(aportes.sindicato || 0) },
          { label: 'Otros aportes', valor: Number(aportes.otros || 0) },
          { label: 'Total aportes', valor: Number(aportes.total_aportes || 0) },
        ],
      },
      {
        tipo: 'seccion',
        titulo: 'Contribuciones del empleador',
        lineas: [
          { label: 'SIPA / INSSJP / FNE', valor: Number(contribuciones.sipa_inssjp_fne || 0) },
          { label: 'Obra social', valor: Number(contribuciones.obra_social || 0) },
          { label: 'ART / LRT / SCVO', valor: Number(contribuciones.art_lrt_scvo || 0) },
          { label: 'Total contribuciones', valor: Number(contribuciones.total_contribuciones || 0) },
        ],
      },
      {
        tipo: 'totales',
        lineas: [],
        total: { label: 'TOTAL F.931 ARCA:', monto: Number(consolidado.total_f931_arca || 0) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

/** Costo laboral del período como spec declarativo. */
export function specCostoLaboral(datos = {}, emp = {}) {
  void emp;
  const filas = Array.isArray(datos.por_empleado) ? datos.por_empleado : [];
  const t = datos.totales || {};
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'COSTO LABORAL' },
    contraparte: null,
    bloques: [
      { tipo: 'texto', texto: `Período ${datos.periodo || ''} · Contribuciones patronales ${numeroTxt(datos.contrib_pct ?? 24)}%` },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'legajo', label: 'Legajo', ancho: 18 },
          { clave: 'empleado_nombre', label: 'Empleado', ancho: 52 },
          { clave: 'bruto', label: 'Bruto', ancho: 26, align: 'right', formato: 'money' },
          { clave: 'contribuciones_patronales', label: 'Contribuciones', ancho: 28, align: 'right', formato: 'money' },
          { clave: 'provision_sac', label: 'Prov. SAC', ancho: 24, align: 'right', formato: 'money' },
          { clave: 'provision_vacaciones', label: 'Prov. vacaciones', ancho: 28, align: 'right', formato: 'money' },
          { clave: 'costo_laboral_total', label: 'Costo total', ancho: 28, align: 'right', formato: 'money', total: true },
        ],
        filas: filas.map((f) => ({
          ...f,
          empleado_nombre: f.empleado_nombre || `${f.apellido || ''} ${f.nombre || ''}`.trim(),
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Bruto:', monto: numeroTxt(t.bruto) },
          { label: 'Contribuciones:', monto: numeroTxt(t.contribuciones_patronales) },
          { label: 'Provisión SAC:', monto: numeroTxt(t.provision_sac) },
          { label: 'Provisión vacaciones:', monto: numeroTxt(t.provision_vacaciones) },
        ],
        total: { label: 'COSTO LABORAL TOTAL:', monto: numeroTxt(t.costo_laboral_total) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

/** Ausentismo del período como spec declarativo. */
export function specAusentismo(datos = {}, emp = {}) {
  void emp;
  const filas = Array.isArray(datos.por_empleado) ? datos.por_empleado : [];
  const t = datos.totales || {};
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'AUSENTISMO' },
    contraparte: null,
    bloques: [
      { tipo: 'texto', texto: `Período ${datos.periodo || ''} · Días hábiles: ${numeroTxt(datos.dias_habiles ?? 0)} · Ausentismo ${numeroTxt(t.pct_ausentismo)}%` },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'legajo', label: 'Legajo', ancho: 18 },
          { clave: 'empleado_nombre', label: 'Empleado', ancho: 62 },
          { clave: 'dias_justificados', label: 'Justificados', ancho: 28, align: 'right' },
          { clave: 'dias_sin_goce', label: 'Sin goce', ancho: 28, align: 'right' },
          { clave: 'dias_injustificados', label: 'Injustificados', ancho: 28, align: 'right' },
          { clave: 'total_dias', label: 'Total días', ancho: 28, align: 'right', total: true },
        ],
        filas: filas.map((f) => ({
          ...f,
          empleado_nombre: f.empleado_nombre || `${f.apellido || ''} ${f.nombre || ''}`.trim(),
          total_dias: numeroTxt(f.total_dias ?? (Number(f.dias_justificados || 0) + Number(f.dias_sin_goce || 0) + Number(f.dias_injustificados || 0))),
        })),
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

/** Control horario: entradas, salidas, pausas, horas y llegada tarde por día. */
export function specControlHorario(datos = {}, emp = {}) {
  void emp;
  const filas = Array.isArray(datos.filas) ? datos.filas : [];
  const t = datos.totales || {};
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'CONTROL HORARIO' },
    contraparte: null,
    bloques: [
      {
        tipo: 'texto',
        texto: `Período ${datos.desde || ''} al ${datos.hasta || ''} · Días registrados: ${numeroTxt(t.dias)} · Llegadas tarde: ${numeroTxt(t.llegadas_tarde)} (${numeroTxt(t.minutos_tardanza)} min)`,
      },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'legajo', label: 'Legajo', ancho: 16 },
          { clave: 'empleado_nombre', label: 'Empleado', ancho: 44 },
          { clave: 'fecha', label: 'Fecha', ancho: 22 },
          { clave: 'primera_entrada', label: 'Entrada', ancho: 18 },
          { clave: 'ultima_salida', label: 'Salida', ancho: 18 },
          { clave: 'minutos_pausa', label: 'Pausa min', ancho: 20, align: 'right' },
          { clave: 'horas_trabajadas', label: 'Horas', ancho: 18, align: 'right' },
          { clave: '_tarde', label: 'Tardanza', ancho: 22, align: 'right' },
        ],
        filas: filas.map((f) => ({
          ...f,
          minutos_pausa: numeroTxt(f.minutos_pausa),
          horas_trabajadas: numeroTxt(f.horas_trabajadas),
          _tarde: f.minutos_tarde ? `${numeroTxt(f.minutos_tarde)} min` : '-',
        })),
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

function numeroTxt(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? n : 0;
}

function celdaCsvRrhh(valor) {
  const s = String(valor ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function costoLaboralCsv(datos = {}) {
  const filas = Array.isArray(datos.por_empleado) ? datos.por_empleado : [];
  const lineas = [['legajo', 'empleado', 'bruto', 'contribuciones_patronales', 'provision_sac', 'provision_vacaciones', 'costo_laboral_total'].join(',')];
  for (const f of filas) {
    lineas.push([
      celdaCsvRrhh(f.legajo || ''), celdaCsvRrhh(f.empleado_nombre || `${f.apellido || ''} ${f.nombre || ''}`.trim()),
      numeroTxt(f.bruto).toFixed(2), numeroTxt(f.contribuciones_patronales).toFixed(2),
      numeroTxt(f.provision_sac).toFixed(2), numeroTxt(f.provision_vacaciones).toFixed(2), numeroTxt(f.costo_laboral_total).toFixed(2),
    ].join(','));
  }
  return `${lineas.join('\r\n')}\r\n`;
}

export function controlHorarioCsv(datos = {}) {
  const filas = Array.isArray(datos.filas) ? datos.filas : [];
  const lineas = [['legajo', 'empleado', 'fecha', 'primera_entrada', 'ultima_salida', 'minutos_pausa', 'minutos_trabajados', 'horas_trabajadas', 'minutos_tarde', 'llegada_tarde'].join(',')];
  for (const f of filas) {
    lineas.push([
      celdaCsvRrhh(f.legajo || ''), celdaCsvRrhh(f.empleado_nombre || ''),
      celdaCsvRrhh(f.fecha || ''), celdaCsvRrhh(f.primera_entrada || ''), celdaCsvRrhh(f.ultima_salida || ''),
      numeroTxt(f.minutos_pausa), numeroTxt(f.minutos_trabajados), numeroTxt(f.horas_trabajadas).toFixed(2),
      numeroTxt(f.minutos_tarde), f.llegada_tarde ? 'si' : 'no',
    ].join(','));
  }
  return `${lineas.join('\r\n')}\r\n`;
}

export function ausentismoCsv(datos = {}) {
  const filas = Array.isArray(datos.por_empleado) ? datos.por_empleado : [];
  const lineas = [['legajo', 'empleado', 'dias_justificados', 'dias_sin_goce', 'dias_injustificados', 'total_dias'].join(',')];
  for (const f of filas) {
    lineas.push([
      celdaCsvRrhh(f.legajo || ''), celdaCsvRrhh(f.empleado_nombre || `${f.apellido || ''} ${f.nombre || ''}`.trim()),
      numeroTxt(f.dias_justificados), numeroTxt(f.dias_sin_goce), numeroTxt(f.dias_injustificados),
      numeroTxt(f.total_dias ?? (Number(f.dias_justificados || 0) + Number(f.dias_sin_goce || 0) + Number(f.dias_injustificados || 0))),
    ].join(','));
  }
  return `${lineas.join('\r\n')}\r\n`;
}
