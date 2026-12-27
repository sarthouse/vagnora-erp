import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerContabilidadTours() {
  registerTour({
    id: 'contabilidad-guia',
    category: '4. Cobros, Pagos, Cheques y Contabilidad',
    order: 42,
    moduleId: 'contabilidad',
    perm: 'contabilidad.ver',
    title: 'Plan de Cuentas, Asientos, Balances y Activos Fijos',
    description: 'Cómo funciona la contabilidad en partida doble, cierres de ejercicio, multimoneda y amortizaciones.',
    steps: [
      {
        id: 'cntb-plan',
        route: '/contabilidad/plan-cuentas',
        target: '[data-tour="page-header"]',
        title: 'Plan de Cuentas y Plantillas',
        whatIsIt: 'Es el listado ordenado de todas las cuentas contables (Caja, Bancos, Ventas, Mercaderías, Gastos).',
        body: 'Podés usar una plantilla base (Responsable Inscripto o Monotributo) o crear/editar cuentas específicas para tus productos y gastos.',
        tip: 'Solo las cuentas marcadas como "imputables" reciben movimientos en los asientos.',
      },
      {
        id: 'cntb-diario',
        route: '/contabilidad',
        target: '[data-tour="data-table"]',
        title: 'Libro Diario y Asientos (Partida Doble)',
        whatIsIt: 'Registra cada movimiento contable automático (de ventas/compras/cobros) o manual.',
        body: 'Si cargás un asiento manual, la suma del Debe siempre tiene que ser exactamente igual a la suma del Haber; si no, el sistema no te deja guardarlo.',
        tip: 'También podés consultar el Libro Mayor (/contabilidad/mayor) y el Balance / Estado de Resultados (/contabilidad/balance).',
      },
      {
        id: 'cntb-activos',
        route: '/contabilidad/activos-fijos',
        target: '[data-tour="page-header"]',
        title: 'Activos Fijos y Amortizaciones',
        whatIsIt: 'Lleva el control de bienes de uso (máquinas, computadoras, vehículos) y su desgaste mensual/anual.',
        body: 'Cargá el bien con su valor de origen, vida útil y cuentas contables. La amortización corre sola cada mes (y al cerrar el mes), pero también podés ejecutarla a mano con su asiento automático. Para vender un bien, cargá el precio y el cliente en la baja: se genera el comprobante asociado y el resultado contra el valor neto.',
        tip: 'El sistema evita que amortices dos veces el mismo período. Con el botón de revalúo ajustás el valor neto con un asiento nuevo (a la Reserva por Revalúo si sube), sin tocar la historia.',
      },
      {
        id: 'cntb-planificacion',
        route: '/contabilidad/planificacion',
        target: '[data-tour="page-header"]',
        title: 'Recurrentes y Presupuestos',
        whatIsIt: 'Asientos que se generan solos cada mes (alquiler, servicios, sueldos) y el presupuesto por centro de costo comparado contra lo real.',
        body: 'Creá una plantilla con su día del mes y sus líneas; cada mes vencido aparece un borrador en el Libro Diario para revisar y confirmar, y la misma plantilla alimenta sola la proyección del flujo de caja en Tesorería. En Presupuestos cargás el monto esperado por centro de costo y ves la desviación contra lo real; la solapa de retenciones muestra las sufridas computables por impuesto.',
        tip: 'El borrador nunca se confirma solo: vos lo revisás antes de que impacte en el balance (se confirma con el botón ✓ del Libro Diario; si la plantilla tiene pago automático, al confirmar se crea el pago solo). Si sos monotributista y comprás como consumidor final, todo el ticket va al gasto: no hay crédito fiscal que computar.',
      },
      {
        id: 'cntb-cierres',
        route: '/contabilidad/cierres',
        target: '[data-tour="page-header"]',
        title: 'Cierres de Ejercicio y Cotizaciones (Multimoneda)',
        whatIsIt: 'Cierra períodos contables para que nadie modifique fechas pasadas y gestiona monedas extranjeras (USD).',
        body: 'Registrá cotizaciones de dólar para facturas en moneda extranjera y ejecutá el cierre de ejercicio al finalizar el período fiscal. Abajo, Estados Contables arma el Flujo de Efectivo y los Cambios en el Patrimonio del período, conciliados contra el mayor.',
        tip: 'Si necesitás corregir algo en un mes cerrado, primero tenés que reabrir el cierre.',
      },
    ],
  });
}
