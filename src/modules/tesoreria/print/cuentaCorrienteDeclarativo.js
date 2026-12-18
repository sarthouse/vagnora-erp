import { fmtMoneyAr } from '../../../core/print/printLayout.js';

/**
 * Fase 7 (§12): extracto de cuenta corriente como spec declarativo.
 * El movimiento se arma en el servidor desde ventas/compras y cobros/pagos
 * confirmados del contacto (antes lo armaba el frontend para el POST).
 */

function fechaHoraMov(fecha, creado) {
  const fechaTxt = String(fecha || '').slice(0, 10);
  const hora = String(creado || '').match(/(\d{2}):(\d{2})/);
  if (fechaTxt && hora) return `${fechaTxt} ${hora[1]}:${hora[2]}`;
  return fechaTxt || String(creado || '').slice(0, 16);
}

export function buildCuentaCorrienteMovimientos({ compras = [], pagos = [], ventas = [], cobros = [] } = {}) {
  const movsCliente = [];
  for (const v of ventas) {
    if (!['Confirmada', 'Entregada'].includes(v.estado)) continue;
    const isNC = v.clase_documento === 'nota_credito';
    const total = Number(v.total || 0);
    movsCliente.push({
      fecha: v.fecha || '',
      fechaHora: fechaHoraMov(v.fecha, v.created_at),
      id: v.id,
      tipo: isNC ? 'Nota de Crédito Venta' : v.clase_documento === 'nota_debito' ? 'Nota de Débito Venta' : 'Factura / Venta',
      numero: v.numero || `#${v.id}`,
      debe: isNC ? 0 : total,
      haber: isNC ? total : 0,
    });
  }
  for (const cb of cobros) {
    if (cb.estado !== 'Confirmado') continue;
    movsCliente.push({
      fecha: cb.fecha || '',
      fechaHora: fechaHoraMov(cb.fecha, cb.created_at),
      id: cb.id,
      tipo: 'Recibo de Cobro',
      numero: cb.numero || `#${cb.id}`,
      debe: 0,
      haber: Number(cb.monto || 0),
    });
  }
  movsCliente.sort((a, b) => String(a.fechaHora || a.fecha).localeCompare(String(b.fechaHora || b.fecha)) || ((a.debe > 0 ? 0 : 1) - (b.debe > 0 ? 0 : 1)) || a.id - b.id);
  let saldoCli = 0;
  for (const m of movsCliente) {
    saldoCli += m.debe - m.haber;
    m.saldo = Number(saldoCli.toFixed(2));
  }

  const movsProveedor = [];
  for (const cmp of compras) {
    if (cmp.estado !== 'Confirmado') continue;
    const isNC = cmp.clase_documento === 'nota_credito';
    const total = Number(cmp.total || 0);
    movsProveedor.push({
      fecha: cmp.fecha || '',
      fechaHora: fechaHoraMov(cmp.fecha, cmp.created_at),
      id: cmp.id,
      tipo: isNC ? 'Nota de Crédito Compra' : cmp.clase_documento === 'nota_debito' ? 'Nota de Débito Compra' : 'Factura / Compra',
      numero: cmp.numero || `#${cmp.id}`,
      debe: isNC ? total : 0,
      haber: isNC ? 0 : total,
    });
  }
  for (const p of pagos) {
    if (p.estado !== 'Confirmado') continue;
    movsProveedor.push({
      fecha: p.fecha || '',
      fechaHora: fechaHoraMov(p.fecha, p.created_at),
      id: p.id,
      tipo: 'Orden de Pago',
      numero: p.numero || `#${p.id}`,
      debe: Number(p.monto || 0),
      haber: 0,
    });
  }
  movsProveedor.sort((a, b) => String(a.fechaHora || a.fecha).localeCompare(String(b.fechaHora || b.fecha)) || ((a.debe > 0 ? 1 : 0) - (b.debe > 0 ? 1 : 0)) || a.id - b.id);
  let saldoProv = 0;
  for (const m of movsProveedor) {
    saldoProv += m.haber - m.debe;
    m.saldo = Number(saldoProv.toFixed(2));
  }

  return { movsCliente, movsProveedor };
}

function seccionMovimientos(titulo, subtitulo, movs, saldoLabel, saldoVal) {
  return [
    { tipo: 'texto', texto: `${titulo} — ${saldoLabel}: ${fmtMoneyAr(saldoVal || 0)}`, bold: true },
    ...(subtitulo ? [{ tipo: 'texto', texto: subtitulo }] : []),
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'fecha', label: 'Fecha y hora', ancho: 26 },
        { clave: 'tipo', label: 'Comprobante', ancho: 44 },
        { clave: 'numero', label: 'Número', ancho: 34 },
        { clave: '_debe', label: 'Debe', ancho: 26, align: 'right' },
        { clave: '_haber', label: 'Haber', ancho: 26, align: 'right' },
        { clave: 'saldo', label: 'Saldo', ancho: 26, align: 'right', formato: 'money' },
      ],
      filas: movs.map(m => ({
        ...m,
        fecha: m.fechaHora || m.fecha || '-',
        _debe: Number(m.debe) > 0 ? fmtMoneyAr(m.debe) : '-',
        _haber: Number(m.haber) > 0 ? fmtMoneyAr(m.haber) : '-',
      })),
    },
    { tipo: 'texto', texto: movs.length ? '' : 'Sin movimientos confirmados.' },
  ].filter(b => b.texto !== '');
}

export function specCuentaCorriente({ contacto = {}, movsCliente = [], movsProveedor = [], saldoCliente = 0, saldoProveedor = 0 } = {}, emp = {}) {
  const bloques = [];
  const mostrarCli = Boolean(contacto.es_cliente) || movsCliente.length > 0;
  const mostrarProv = Boolean(contacto.es_proveedor) || Boolean(contacto.es_taller) || movsProveedor.length > 0;
  if (mostrarCli) {
    bloques.push(...seccionMovimientos('Cuenta Corriente Cliente', 'Ventas confirmadas (+) vs. Cobros y Notas de Crédito (−)', movsCliente, 'Saldo a Cobrar', saldoCliente));
  }
  if (mostrarProv) {
    bloques.push(...seccionMovimientos('Cuenta Corriente Proveedor', 'Compras confirmadas (+) vs. Pagos y Notas de Crédito (−)', movsProveedor, 'Saldo a Pagar', saldoProveedor));
  }
  if (!mostrarCli && !mostrarProv) {
    bloques.push({ tipo: 'texto', texto: 'Este contacto no registra movimientos de cuenta corriente.' });
  }

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'EXTRACTO DE CUENTA CORRIENTE' },
    contraparte: {
      rotulo: 'Contacto:',
      nombre: contacto.razon_social || contacto.nombre || '-',
      datos: [
        contacto.cuit ? `${contacto.tipo_documento || 'CUIT'}: ${contacto.cuit}` : '',
        contacto.condicion_iva || '',
        [contacto.direccion || contacto.direccion_fiscal || '', contacto.localidad || '', contacto.provincia || ''].filter(Boolean).join(', '),
        contacto.telefono ? `Teléfono: ${contacto.telefono}` : '',
        contacto.email || '',
      ].filter(Boolean).join('\n'),
    },
    bloques,
    codigoBarras: null,
    anulado: false,
  };
}
