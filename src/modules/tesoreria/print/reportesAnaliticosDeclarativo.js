/**
 * Reportes analíticos de Tesorería como specs declarativos:
 * margen consolidado y estado de conciliación bancaria.
 */

function numero(v) {
  return Number(v || 0);
}

export function specMargenConsolidado(datos = {}, emp = {}) {
  void emp;
  const filas = Array.isArray(datos.filas) ? datos.filas : [];
  const t = datos.totales || {};
  const modoMargen = String(datos.agrupar || 'producto');
  const porCanal = modoMargen === 'canal';
  const porVendedor = modoMargen === 'vendedor';
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'MARGEN CONSOLIDADO' },
    contraparte: null,
    bloques: [
      {
        tipo: 'tabla',
        columnas: [
          porVendedor
            ? { clave: 'vendedor_nombre', label: 'Vendedor', ancho: 46 }
            : porCanal
              ? { clave: 'canal', label: 'Canal', ancho: 46 }
              : { clave: 'producto_nombre', label: 'Producto', ancho: 46 },
          { clave: 'ingresos', label: 'Ingresos', ancho: 32, align: 'right', formato: 'money' },
          { clave: 'cmv', label: 'CMV', ancho: 32, align: 'right', formato: 'money' },
          { clave: 'cargos_canal', label: 'Cargos de canal', ancho: 32, align: 'right', formato: 'money' },
          { clave: 'margen_neto', label: 'Margen neto', ancho: 32, align: 'right', formato: 'money', total: true },
          { clave: 'margen_pct', label: '% margen', ancho: 18, align: 'right' },
        ],
        filas: filas.map((f) => ({
          ...f,
          ingresos: numero(f.ingresos),
          cmv: numero(f.cmv),
          cargos_canal: numero(f.cargos_canal),
          margen_neto: numero(f.margen_neto),
          margen_pct: `${numero(f.margen_pct).toFixed(2)}%`,
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Ingresos:', monto: numero(t.ingresos) },
          { label: 'CMV:', monto: numero(t.cmv) },
          { label: 'Cargos de canal:', monto: numero(t.cargos_canal) },
        ],
        total: { label: 'MARGEN NETO:', monto: numero(t.margen_neto) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

export function specConciliacionBancaria(datos = {}, emp = {}) {
  void emp;
  const lineas = Array.isArray(datos.lineas) ? datos.lineas : [];
  const r = datos.resumen || {};
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'CONCILIACIÓN BANCARIA' },
    contraparte: null,
    bloques: [
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'fecha', label: 'Fecha', ancho: 24 },
          { clave: 'concepto', label: 'Concepto', ancho: 62 },
          { clave: 'referencia', label: 'Referencia', ancho: 34 },
          { clave: 'monto', label: 'Monto', ancho: 30, align: 'right', formato: 'money' },
          { clave: 'estado', label: 'Estado', ancho: 28 },
        ],
        filas: lineas.map((l) => ({
          fecha: String(l.fecha || '').slice(0, 10),
          concepto: l.concepto || l.descripcion || '',
          referencia: l.referencia || '',
          monto: numero(l.monto),
          estado: l.estado || '',
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Pendientes:', monto: numero(r.pendientes) },
          { label: 'Conciliados:', monto: numero(r.conciliados) },
          { label: 'Ignorados:', monto: numero(r.ignorados) },
        ],
        total: { label: 'MONTO PENDIENTE:', monto: numero(r.monto_pendiente) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

function celdaCsv(valor) {
  const s = String(valor ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function margenConsolidadoCsv(datos = {}) {
  const filas = Array.isArray(datos.filas) ? datos.filas : [];
  const modoCsv = String(datos.agrupar || 'producto');
  const esCanal = modoCsv === 'canal';
  const esVendedor = modoCsv === 'vendedor';
  const encabezado = [esVendedor ? 'vendedor' : esCanal ? 'canal' : 'producto', 'ingresos', 'cmv', 'cargos_canal', 'margen_neto', 'margen_pct'];
  const lineas = [encabezado.join(',')];
  for (const f of filas) {
    lineas.push([
      celdaCsv(esVendedor ? (f.vendedor_nombre || '') : esCanal ? f.canal : (f.nombre || f.producto_nombre || '')),
      numero(f.ingresos).toFixed(2), numero(f.cmv).toFixed(2), numero(f.cargos_canal).toFixed(2),
      numero(f.margen_neto).toFixed(2), numero(f.margen_pct).toFixed(2),
    ].join(','));
  }
  const t = datos.totales || {};
  lineas.push(['TOTAL', numero(t.ingresos).toFixed(2), numero(t.cmv).toFixed(2), numero(t.cargos_canal).toFixed(2), numero(t.margen_neto).toFixed(2), numero(t.margen_pct).toFixed(2)].join(','));
  return `${lineas.join('\r\n')}\r\n`;
}

export function conciliacionCsv(datos = {}) {
  const lineasArr = Array.isArray(datos.lineas) ? datos.lineas : [];
  const lineas = [['fecha', 'concepto', 'referencia', 'monto', 'estado'].join(',')];
  for (const l of lineasArr) {
    lineas.push([
      celdaCsv(String(l.fecha || '').slice(0, 10)), celdaCsv(l.concepto || l.descripcion || ''),
      celdaCsv(l.referencia || ''), numero(l.monto).toFixed(2), celdaCsv(l.estado || ''),
    ].join(','));
  }
  return `${lineas.join('\r\n')}\r\n`;
}
