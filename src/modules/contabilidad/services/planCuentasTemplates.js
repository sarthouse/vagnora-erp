/**
 * Plantillas de Plan de Cuentas para Argentina
 * separadas según la condición fiscal y operatoria de la empresa.
 */
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_PLAN_CUENTA, NATURALEZAS_CUENTA } from '../../../core/stateMachine.js';

export const PLAN_CUENTAS_TEMPLATES = {
  monotributo: {
    id: 'monotributo',
    nombre: 'Monotributista',
    descripcion: 'Sin cuentas de IVA Crédito/Débito Fiscal ni Percepciones IVA. Ideal para monotributistas y pequeños emprendimientos.',
    cuentas: [
      { codigo: '1.1.01', nombre: 'Caja Efectivo', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.02', nombre: 'Bancos Cuenta Corriente', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.03', nombre: 'Deudores por Ventas', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.06', nombre: 'Bienes de Cambio', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.07', nombre: 'Valores a Depositar', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.09', nombre: 'Mercado Pago a Rendir', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '2.1.01', nombre: 'Proveedores', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.04', nombre: 'Cheques Diferidos a Pagar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '3.1.01', nombre: 'Capital Social', tipo: TIPOS_PLAN_CUENTA.PATRIMONIO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '4.1.01', nombre: 'Ventas de Productos y Servicios', tipo: TIPOS_PLAN_CUENTA.INGRESO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '5.1.01', nombre: 'Compras y Costo de Mercadería', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.01', nombre: 'Servicios Públicos', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.02', nombre: 'Alquileres y Expensas', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.04', nombre: 'Gastos Bancarios y Comisiones', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.05', nombre: 'Monotributo / IIBB / Tasas', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.07', nombre: 'Otros Gastos Operativos', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.10', nombre: 'Comisiones y costos de canales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.11', nombre: 'Servicios digitales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
    ],
  },
  ri_pyme: {
    id: 'ri_pyme',
    nombre: 'Responsable Inscripto',
    descripcion: 'Plan completo con IVA Crédito/Débito Fiscal, Percepciones/Retenciones, Cheques, Bienes de Cambio y Costos de Producción.',
    cuentas: [
      { codigo: '1.1.01', nombre: 'Caja Efectivo', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.02', nombre: 'Bancos Cuenta Corriente', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.03', nombre: 'Deudores por Ventas', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.04', nombre: 'IVA Crédito Fiscal', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.05', nombre: 'Percepciones y Retenciones Sufridas', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.06', nombre: 'Bienes de Cambio', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.07', nombre: 'Valores a Depositar', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.08', nombre: 'IVA Saldo a Favor', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.09', nombre: 'Mercado Pago a Rendir', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.2.01', nombre: 'Bienes de Uso', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.2.02', nombre: 'Amortizaciones Acumuladas Bienes de Uso', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.01', nombre: 'Proveedores', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.02', nombre: 'IVA Débito Fiscal', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.03', nombre: 'Retenciones y Percepciones a Depositar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.04', nombre: 'Cheques Diferidos a Pagar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.05', nombre: 'IVA a Pagar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.06', nombre: 'Sueldos y Jornales a Pagar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.07', nombre: 'Cargas Sociales y Retenciones a Depositar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '2.1.08', nombre: 'Cuota Sindical a Depositar', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '3.1.01', nombre: 'Capital Social', tipo: TIPOS_PLAN_CUENTA.PATRIMONIO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '3.2.01', nombre: 'Resultado del Ejercicio', tipo: TIPOS_PLAN_CUENTA.PATRIMONIO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '4.1.01', nombre: 'Ventas de Productos', tipo: TIPOS_PLAN_CUENTA.INGRESO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '4.2.01', nombre: 'Diferencia de Cambio Positiva', tipo: TIPOS_PLAN_CUENTA.INGRESO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '5.1.01', nombre: 'Compras y Costo de Mercadería', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.1.02', nombre: 'Gastos de Producción y Taller', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.01', nombre: 'Servicios Públicos', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.02', nombre: 'Alquileres y Expensas', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.03', nombre: 'Honorarios y Servicios Profesionales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.04', nombre: 'Gastos Bancarios y Comisiones', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.05', nombre: 'Impuestos, Tasas y Contribuciones', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.06', nombre: 'Sueldos y Cargas Sociales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.07', nombre: 'Otros Gastos Operativos', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.08', nombre: 'Diferencia de Cambio Negativa', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.09', nombre: 'Amortizaciones del Ejercicio', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.10', nombre: 'Comisiones y costos de canales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.11', nombre: 'Servicios digitales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
    ],
  },
  exento_servicios: {
    id: 'exento_servicios',
    nombre: 'Exento',
    descripcion: 'Orientado a prestadores de servicios o sujetos exentos en IVA, sin discriminación de crédito/débito fiscal.',
    cuentas: [
      { codigo: '1.1.01', nombre: 'Caja Efectivo', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.02', nombre: 'Bancos Cuenta Corriente', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.03', nombre: 'Deudores por Servicios', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.05', nombre: 'Retenciones Sufridas', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '1.1.09', nombre: 'Mercado Pago a Rendir', tipo: TIPOS_PLAN_CUENTA.ACTIVO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '2.1.01', nombre: 'Proveedores', tipo: TIPOS_PLAN_CUENTA.PASIVO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '3.1.01', nombre: 'Capital Social / Patrimonio', tipo: TIPOS_PLAN_CUENTA.PATRIMONIO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '4.1.01', nombre: 'Ingresos por Servicios', tipo: TIPOS_PLAN_CUENTA.INGRESO, naturaleza: NATURALEZAS_CUENTA.ACREEDORA, imputable: 1 },
      { codigo: '5.1.01', nombre: 'Costo de Servicios Contratados', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.01', nombre: 'Servicios Públicos e Internet', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.02', nombre: 'Alquileres y Expensas', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.03', nombre: 'Honorarios Profesionales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.04', nombre: 'Gastos Bancarios y Comisiones', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.07', nombre: 'Otros Gastos Operativos', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.10', nombre: 'Comisiones y costos de canales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
      { codigo: '5.2.11', nombre: 'Servicios digitales', tipo: TIPOS_PLAN_CUENTA.EGRESO, naturaleza: NATURALEZAS_CUENTA.DEUDORA, imputable: 1 },
    ],
  },
};

export function listPlanCuentasTemplates() {
  return Object.values(PLAN_CUENTAS_TEMPLATES).map(({ id, nombre, descripcion, cuentas }) => ({
    id,
    nombre,
    descripcion,
    cantidad_cuentas: cuentas.length,
  }));
}

export function applyPlanCuentasTemplate(db, templateId) {
  const tpl = PLAN_CUENTAS_TEMPLATES[templateId];
  if (!tpl) throw new Error('Plantilla de plan de cuentas no encontrada');

  const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas, db });
  const tplCodes = new Set(tpl.cuentas.map(c => c.codigo));
  let creadas = 0;
  let actualizadas = 0;
  let desactivadas = 0;

  return planCuentaRepo.transaction(() => {
    for (const c of tpl.cuentas) {
      const ex = planCuentaRepo.query().select('id').where('codigo', c.codigo).get();
      if (ex) {
        planCuentaRepo.update(ex.id, {
          nombre: c.nombre,
          tipo: c.tipo,
          naturaleza: c.naturaleza,
          imputable: c.imputable ?? 1,
          activo: 1,
        });
        actualizadas += 1;
      } else {
        planCuentaRepo.create({
          codigo: c.codigo,
          nombre: c.nombre,
          tipo: c.tipo,
          naturaleza: c.naturaleza,
          imputable: c.imputable ?? 1,
          activo: 1,
        });
        creadas += 1;
      }
    }

    // Desactivar cuentas que no pertenecen a la plantilla (sin borrar para no romper asientos históricos)
    const all = planCuentaRepo.query().select('id', 'codigo', 'activo').all();
    for (const row of all) {
      if (!tplCodes.has(row.codigo) && row.activo !== 0) {
        planCuentaRepo.update(row.id, { activo: 0 });
        desactivadas += 1;
      }
    }

    return { plantilla: tpl.id, creadas, actualizadas, desactivadas };
  });
}
