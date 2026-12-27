import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerTesoreriaTours() {
  registerTour({
    id: 'tesoreria-cobros-pagos',
    category: '4. Cobros, Pagos, Cheques y Contabilidad',
    order: 40,
    perm: 'tesoreria.ver',
    title: 'Cajas, Bancos, Cobros a Clientes y Pagos a Proveedores',
    description: 'Cómo manejar efectivo y cuentas bancarias, cobrar facturas, pagar con retenciones e imputar anticipos.',
    steps: [
      {
        id: 'tes-cuentas',
        route: '/tesoreria/cuentas',
        target: '[data-tour="btn-primary-action"]',
        title: 'Cajas (Efectivo) y Cuentas Bancarias',
        whatIsIt: 'Son las "billeteras" donde entra y sale el dinero real del negocio.',
        body: 'Creá tus cajas de efectivo y cuentas bancarias indicando su saldo inicial. Si necesitás corregir un arqueo, usá "Ajustar saldo" o hacé transferencias entre cuentas.',
        tip: 'Una Caja de Efectivo solo acepta cobros/pagos en efectivo; para transferencias o cheques usá una cuenta tipo Banco.',
      },
      {
        id: 'tes-cobros',
        route: '/tesoreria/cobros',
        target: '[data-tour="btn-primary-action"]',
        title: 'Registrar Cobros de Clientes',
        whatIsIt: 'Registra la plata que te entra y cancela facturas pendientes.',
        body: 'Elegí el cliente, tildá una o varias facturas pendientes (o dejalo como anticipo a cuenta) y cargá los medios de cobro (Efectivo, Transferencia, Cheque). Confirmá para emitir el Recibo.',
        tip: 'Si el cliente te paga de más o deja un anticipo, podés imputarlo después contra futuras facturas.',
      },
      {
        id: 'tes-pagos',
        route: '/tesoreria/pagos',
        target: '[data-tour="btn-primary-action"]',
        title: 'Registrar Pagos a Proveedores (y Retenciones)',
        whatIsIt: 'Registra los pagos que hacés por compras o gastos operativos.',
        body: 'Seleccioná el proveedor y las facturas a cancelar, o dejá el proveedor vacío para un gasto operativo. Si sos agente de retención, agregá las retenciones de Ganancias o IIBB para generar su Certificado PDF. El centro de costo alimenta el presupuesto por centro.',
        tip: '¿Pagás un impuesto con VEP (IIBB, monotributo, tasas)? Cargá el número de volante, el período y la jurisdicción en la sección VEP, y elegí la cuenta pasiva a cancelar cuando estés depositando una obligación ya devengada. Un cobro o pago en Borrador todavía no mueve el saldo.',
      },
    ],
  });

  registerTour({
    id: 'tesoreria-cheques-flujo',
    category: '4. Cobros, Pagos, Cheques y Contabilidad',
    order: 41,
    perm: 'tesoreria.ver',
    title: 'Cartera de Cheques, Flujo de Caja y Conciliación',
    description: 'Diferencia entre cheques de terceros y propios diferidos, proyección financiera y conciliación bancaria.',
    steps: [
      {
        id: 'tes-cheques',
        route: '/tesoreria/cheques',
        target: '[data-tour="data-table"]',
        title: 'Cartera de Cheques (Terceros vs Propios)',
        whatIsIt: 'Controla los cheques que recibiste y los que emitiste con fecha futura.',
        body: 'Un cheque de terceros entra "En Cartera" y luego podés "Depositarlo" en un banco, "Endosarlo" para pagar a un proveedor o marcarlo "Rechazado". Un cheque propio diferido no descuenta tu banco hasta que se debita.',
        tip: 'Usá los filtros por estado y fecha de vencimiento para saber qué cheques podés depositar hoy.',
      },
      {
        id: 'tes-flujo',
        route: '/tesoreria/flujo-caja',
        target: '[data-tour="page-header"]',
        title: 'Flujo de Caja Proyectado',
        whatIsIt: 'Te muestra cuánto dinero vas a tener disponible en las próximas semanas.',
        body: 'Combina tu saldo actual en cajas/bancos con facturas por cobrar, facturas por pagar, cheques a vencer y gastos fijos proyectados (ej. alquileres). Las plantillas recurrentes de Contabilidad alimentan solas esta proyección.',
        tip: 'Los indicadores de arriba (Ciclo de caja, Cobranza, Pago y Stock, últimos 90 días) resumen en días cuánto queda tu plata inmovilizada entre pagar y cobrar; si el ciclo se alarga, revisá plazos de cobro y stock parado.',
      },
      {
        id: 'tes-concil',
        route: '/tesoreria/conciliacion',
        target: '[data-tour="page-header"]',
        title: 'Conciliación Bancaria',
        whatIsIt: 'Compara los movimientos cargados en Vagnora contra el resumen real de tu banco.',
        body: 'Importá o cargá los movimientos del extracto bancario y tildá las coincidencias para confirmar que no falte registrar ningún gasto, comisión o transferencia.',
        tip: 'Hacer esto una vez por semana mantiene tus saldos bancarios exactos.',
      },
      {
        id: 'tes-concil-csv',
        route: '/tesoreria/conciliacion',
        target: '[data-tour="btn-primary-action"]',
        title: 'Importar extracto CSV del banco',
        whatIsIt: 'El extracto se sube como archivo CSV y el sistema propone los movimientos coincidentes.',
        body: 'Subí el CSV del resumen bancario y revisá las coincidencias sugeridas antes de confirmar la conciliación; lo que no coincida queda marcado para revisar.',
        tip: 'Si un movimiento no coincide, puede ser una comisión o un gasto todavía no registrado: revisalo contra cobros y pagos.',
      },
    ],
  });
}
