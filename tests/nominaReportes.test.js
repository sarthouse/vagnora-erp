import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { renderDocument } from '../src/core/print/declarative.js';
import { specPapelTrabajoF931 } from '../src/modules/rrhh/print/rrhhDeclarativo.js';
import {
  exportarPeriodoLsdConsolidadoTxt,
  exportarArchivoBancario,
  consolidarPapelTrabajoF931,
  exportarF931Csv,
  getPapelTrabajoF931,
} from '../src/modules/rrhh/services/libroSueldosDigitalService.js';

const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
const liquidacionRepo = new BaseRepository({ model: MODELS.liquidaciones_sueldos });
const reciboRepo = new BaseRepository({ model: MODELS.liquidacion_recibos });
const lineaRepo = new BaseRepository({ model: MODELS.liquidacion_recibo_lineas });
const conceptoRepo = new BaseRepository({ model: MODELS.nomina_conceptos });

const CBU_VALIDO = '2850590940090412345678';

function crearEmpleado({ apellido, nombre, legajo, cuil, cbu }) {
  return empleadoRepo.create({
    apellido, nombre, legajo, cuil, cbu,
    sueldo_basico: 500000, activo: 1,
    condicion_afip: '01', actividad_afip: '049', modalidad_contrato_afip: '008',
  });
}

function crearLiquidacionConRecibo({ periodo = '2026-11', tipo = 'Mensual', empleado, neto, haberCodigo = null, descuentoCodigo = null }) {
  const liqId = liquidacionRepo.create({
    periodo, tipo_liquidacion: tipo, estado: 'Confirmada',
    fecha_liquidacion: '2026-11-30', fecha_pago: '2026-12-05',
    total_remunerativo: neto, total_no_remunerativo: 0, total_descuentos: 0, total_contribuciones: 0, total_neto: neto,
  });
  const reciboId = reciboRepo.create({
    liquidacion_id: liqId, empleado_id: empleado, dias_trabajados: 30,
    total_remunerativo: neto, total_no_remunerativo: 0, total_descuentos: 0, total_contribuciones: 0, neto_a_pagar: neto,
  });
  if (haberCodigo) {
    lineaRepo.create({ recibo_id: reciboId, concepto_id: haberCodigo, cantidad: 1, importe_haber: neto, importe_descuento: 0, importe_contribucion: 0 });
  }
  if (descuentoCodigo) {
    lineaRepo.create({ recibo_id: reciboId, concepto_id: descuentoCodigo, cantidad: 1, importe_haber: 0, importe_descuento: 100, importe_contribucion: 0 });
  }
  return { liqId, reciboId };
}

function crearConcepto(codigoInterno, codigoLsd) {
  const existente = conceptoRepo.query().where('codigo_interno', codigoInterno).get();
  if (existente) return existente.id;
  return conceptoRepo.create({
    codigo_interno: codigoInterno, codigo_afip_lsd: codigoLsd,
    descripcion: codigoInterno, tipo: 'Haber',
  });
}

test('Libreta de sueldos digital consolidada: una sola cabecera 01 con los registros 02/03/04 de todas las liquidaciones del periodo', async () => {
  await withIsolatedDb(async () => {
    const conceptoSueldo = crearConcepto('SUELDO', '110000');
    const empA = crearEmpleado({ apellido: 'Paz', nombre: 'Ana', legajo: 'LEG-101', cuil: '27123456789', cbu: CBU_VALIDO });
    const empB = crearEmpleado({ apellido: 'Suarez', nombre: 'Luis', legajo: 'LEG-102', cuil: '20222222229', cbu: CBU_VALIDO });

    crearLiquidacionConRecibo({ empleado: empA, neto: 800000, haberCodigo: conceptoSueldo });
    crearLiquidacionConRecibo({ empleado: empB, neto: 300000, haberCodigo: conceptoSueldo, tipo: 'SAC / Aguinaldo' });
    // Una en Borrador del mismo periodo no debe entrar.
    const liqBorrador = liquidacionRepo.create({
      periodo: '2026-11', tipo_liquidacion: 'Mensual', estado: 'Borrador', fecha_liquidacion: '2026-11-30',
    });
    reciboRepo.create({ liquidacion_id: liqBorrador, empleado_id: empA, neto_a_pagar: 1 });

    const txt = exportarPeriodoLsdConsolidadoTxt({ periodo: '2026-11' });
    const lineas = txt.split('\r\n');
    const cabeceras = lineas.filter((l) => l.startsWith('01'));
    assert.equal(cabeceras.length, 1, 'una unica cabecera 01');
    assert.ok(cabeceras[0].includes('202611'), 'la cabecera lleva el periodo AAAAMM');
    assert.ok(cabeceras[0].endsWith('000002'), 'el contador de empleados suma ambas liquidaciones');
    assert.equal(lineas.filter((l) => l.startsWith('02')).length, 2);
    assert.ok(lineas.filter((l) => l.startsWith('03')).length >= 2);
    assert.equal(lineas.filter((l) => l.startsWith('04')).length, 2);

    assert.throws(() => exportarPeriodoLsdConsolidadoTxt({ periodo: '2027-01' }), /No hay liquidaciones confirmadas/);
    assert.throws(() => exportarPeriodoLsdConsolidadoTxt({ periodo: '2027/13' }), /formato YYYY-MM/);
  });
});

test('Archivo bancario: solo CBU valido de 22 digitos, excluidos reportados y suma que cuadra', async () => {
  await withIsolatedDb(async () => {
    const empOk = crearEmpleado({ apellido: 'Paz', nombre: 'Ana', legajo: 'LEG-201', cuil: '27123456789', cbu: CBU_VALIDO });
    const empSinCbu = crearEmpleado({ apellido: 'Lopez', nombre: 'María', legajo: 'LEG-202', cuil: '27222222229', cbu: '123' });
    const empCero = crearEmpleado({ apellido: 'Diaz', nombre: 'Juan', legajo: 'LEG-203', cuil: '20333333339', cbu: CBU_VALIDO });

    const { liqId } = crearLiquidacionConRecibo({ empleado: empOk, neto: 10000 });
    crearLiquidacionConRecibo({ empleado: empSinCbu, neto: 5000 });
    // Mismo periodo via otra liquidacion para probar el filtro por periodo:
    const resultado = exportarArchivoBancario({ periodo: '2026-11' });

    assert.equal(resultado.incluidos_count, 1);
    assert.equal(resultado.suma_incluida, 10000);
    assert.equal(resultado.excluidos.length, 1);
    assert.equal(resultado.excluidos[0].importe_neto, 5000);
    assert.match(resultado.excluidos[0].empleado, /Lopez/);
    assert.match(resultado.excluidos[0].motivo, /CBU/);
    assert.equal(resultado.suma_total_recibos, 15000);
    assert.equal(resultado.cuadra, true);

    const lineasCsv = resultado.csv.replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(lineasCsv[0], 'cbu;cuil;empleado;importe_neto;referencia');
    assert.equal(lineasCsv.length, 2);
    assert.ok(lineasCsv[1].startsWith(`${CBU_VALIDO};27123456789;`));
    assert.ok(lineasCsv[1].includes('10000.00'));

    const porLiquidacion = exportarArchivoBancario({ liquidacion_id: liqId });
    assert.equal(porLiquidacion.incluidos_count, 1);
    assert.equal(porLiquidacion.excluidos.length, 0);

    // El empleado con neto cero no entra ni como excluido.
    const liqCero = crearLiquidacionConRecibo({ empleado: empCero, neto: 0, periodo: '2026-12' }).liqId;
    const resCero = exportarArchivoBancario({ liquidacion_id: liqCero });
    assert.equal(resCero.incluidos_count, 0);
    assert.equal(resCero.excluidos.length, 0);
  });
});

test('F.931: consolidado CSV y PDF consistentes con el papel de trabajo por liquidacion', async () => {
  await withIsolatedDb(async () => {
    const conceptoSueldo = crearConcepto('SUELDO', '110000');
    const conceptoJub = crearConcepto('JUBILACION', '810001');
    const conceptoContrib = crearConcepto('CONTRIB_SIPA', '820001');
    const emp = crearEmpleado({ apellido: 'Paz', nombre: 'Ana', legajo: 'LEG-301', cuil: '27123456789', cbu: CBU_VALIDO });
    const { liqId, reciboId } = crearLiquidacionConRecibo({ empleado: emp, neto: 900, haberCodigo: conceptoSueldo, descuentoCodigo: conceptoJub });
    lineaRepo.create({ recibo_id: reciboId, concepto_id: conceptoContrib, cantidad: 1, importe_haber: 0, importe_descuento: 0, importe_contribucion: 150 });
    // Bases para el papel de trabajo.
    reciboRepo.update(reciboId, { base_imponible_1: 1000, base_imponible_2: 1000, base_imponible_3: 1000 });

    const individual = getPapelTrabajoF931(liqId);
    const consolidado = consolidarPapelTrabajoF931({ liquidacion_id: liqId });
    assert.equal(consolidado.total_f931_arca, individual.total_f931_arca);
    assert.equal(consolidado.aportes_trabajador.total_aportes, 100);
    assert.equal(consolidado.contribuciones_empleador.total_contribuciones, 150);
    assert.equal(consolidado.bases_totales.base_1, 1000);

    const csv = exportarF931Csv(consolidado);
    assert.ok(csv.includes('TOTAL F.931 ARCA'));
    assert.ok(csv.includes('250.00') || csv.includes('250,00') || csv.includes('250'));
    const csvPorPeriodo = exportarF931Csv(consolidarPapelTrabajoF931({ periodo: '2026-11' }));
    assert.ok(csvPorPeriodo.length > 50);

    const spec = specPapelTrabajoF931(consolidado, {});
    assert.equal(spec.encabezado.titulo, 'PAPEL DE TRABAJO F.931');
    const pdf = renderDocument(spec, {});
    assert.ok(Buffer.isBuffer(pdf) && pdf.length > 200, 'el PDF se genera sin vacios');
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  });
});
