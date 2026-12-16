// Cuentas contables por defecto de la empresa (usadas por los asientos
// automáticos cuando un comprobante no trae cuenta propia). La UI vive en
// Contabilidad → Plan de Cuentas; el guardado es en empresa_config (cta_*_id).
export const DEFAULT_CTA_SECTIONS = [
    {
      title: 'Comercial',
      fields: [
        { key: 'cta_clientes_id', label: 'Clientes / Deudores', def: '1.1.03' },
        { key: 'cta_proveedores_id', label: 'Proveedores', def: '2.1.01' },
        { key: 'cta_ventas_id', label: 'Ventas por Defecto', def: '4.1.01' },
        { key: 'cta_ingresos_id', label: 'Otros Ingresos (sin cliente)', def: '4.1.01' },
        { key: 'cta_compras_id', label: 'Compras / Costo', def: '5.1.01' },
      ],
    },
    {
      title: 'Impuestos y ARCA',
      fields: [
        { key: 'cta_iva_credito_id', label: 'IVA Crédito Fiscal', def: '1.1.04' },
        { key: 'cta_iva_debito_id', label: 'IVA Débito Fiscal', def: '2.1.02' },
        { key: 'cta_iva_pagar_id', label: 'IVA a Pagar', def: '2.1.05' },
        { key: 'cta_perc_sufridas_id', label: 'Percepciones/Ret. Sufridas', def: '1.1.05' },
        { key: 'cta_ret_depositar_id', label: 'Percepciones/Ret. a Depositar', def: '2.1.03' },
      ],
    },
    {
      title: 'Inventario, Tesorería, Activos y RRHH',
      fields: [
        { key: 'cta_mercaderias_id', label: 'Bienes de Cambio', def: '1.1.06' },
        { key: 'cta_cmv_id', label: 'Costo Mercadería Vendida', def: '5.1.01' },
        { key: 'cta_mano_obra_id', label: 'Mano de Obra / Talleres', def: '5.1.02' },
        { key: 'cta_valores_depositar_id', label: 'Valores a Depositar', def: '1.1.07' },
        { key: 'cta_cheques_diferidos_id', label: 'Cheques Diferidos a Pagar', def: '2.1.04' },
        { key: 'cta_dif_cambio_pos_id', label: 'Diferencia Cambio (+)', def: '4.2.01' },
        { key: 'cta_dif_cambio_neg_id', label: 'Diferencia Cambio (-)', def: '5.2.08' },
        { key: 'cta_bienes_uso_id', label: 'Bienes de Uso', def: '1.2.01' },
        { key: 'cta_amort_acum_id', label: 'Amortizaciones Acum.', def: '1.2.02' },
        { key: 'cta_amort_gasto_id', label: 'Amortizaciones del Ej.', def: '5.2.09' },
        { key: 'cta_gastos_id', label: 'Otros Gastos / Baja Activos', def: '5.2.07' },
        { key: 'cta_resultado_ejercicio_id', label: 'Resultado del Ejercicio', def: '3.2.01' },
        { key: 'cta_sueldos_admin_id', label: 'Sueldos Admin', def: '5.2.06' },
        { key: 'cta_sueldos_pagar_id', label: 'Sueldos a Pagar', def: '2.1.06' },
        { key: 'cta_cargas_pagar_id', label: 'Cargas Sociales a Pagar', def: '2.1.07' },
        { key: 'cta_sindicato_pagar_id', label: 'Cuota Sindical a Depositar', def: '2.1.08' },
      ],
    },
  ];
