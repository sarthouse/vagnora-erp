import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import {
  CalendarioFiscalService,
  terminacionCuit,
} from '../src/modules/afip/services/calendarioFiscalService.js';
import { evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';

/**
 * Calendario fiscal (§32): la próxima fecha se calcula por terminación de
 * CUIT contra la tabla anual cargada; el estado operativo la alerta.
 */

test('Calendario fiscal §32: próximos por terminación, upsert anual y alerta operativa', async () => {
  await withIsolatedDb(async () => {
    assert.equal(terminacionCuit('20-12345678-9'), 9);
    assert.equal(terminacionCuit(''), null);

    const svc = new CalendarioFiscalService({ empresaConfigFn: () => ({ cuit: '20-12345678-9' }) });

    // Sin CUIT configurado no hay vencimientos que anunciar.
    const sinCuit = new CalendarioFiscalService({ empresaConfigFn: () => ({}) });
    assert.deepEqual(sinCuit.proximosVencimientos({ hoy: new Date(2026, 10, 10) }), []);

    svc.guardarVencimiento({ anio: 2026, impuesto: 'IVA', terminacion_cuit: 9, dia_vencimiento: 15, descripcion: 'F.2002' });
    svc.guardarVencimiento({ anio: 2026, impuesto: 'IVA', terminacion_cuit: 8, dia_vencimiento: 14 });
    svc.guardarVencimiento({ anio: 2026, impuesto: 'Ganancias', terminacion_cuit: 9, dia_vencimiento: 28 });

    // Upsert: misma clave pisa el día.
    svc.guardarVencimiento({ anio: 2026, impuesto: 'IVA', terminacion_cuit: 9, dia_vencimiento: 16, descripcion: 'F.2002 actualizado' });
    const filas = svc.listarVencimientos({ anio: 2026 });
    assert.equal(filas.filter((f) => f.impuesto === 'IVA' && Number(f.terminacion_cuit) === 9).length, 1);
    assert.equal(filas.find((f) => f.impuesto === 'IVA' && Number(f.terminacion_cuit) === 9).dia_vencimiento, 16);

    // Al 10/11: IVA (16/11, en 6 días) entra en la ventana de 7; Ganancias (28/11) no.
    const prox = svc.proximosVencimientos({ hoy: new Date(2026, 10, 10), dias: 7 });
    assert.equal(prox.length, 1);
    assert.equal(prox[0].impuesto, 'IVA');
    assert.equal(prox[0].fecha, '2026-11-16');
    assert.equal(prox[0].dias, 6);

    const alertas = svc.detectarVencimientosProximos({ hoy: new Date(2026, 10, 10), dias: 7 });
    assert.equal(alertas[0].codigo, 'vencimiento_fiscal');
    assert.match(alertas[0].mensaje, /IVA.*2026-11-16/);

    const ops = evaluarUmbralesOperativos({ vencimientosFiscalesCantidad: alertas.length, vencimientosFiscalesDetalle: alertas[0].mensaje }, {});
    assert.ok(ops.some((a) => a.codigo === 'vencimiento_fiscal_proximo'));

    // Validaciones legibles.
    assert.throws(() => svc.guardarVencimiento({ anio: 2026, impuesto: 'IVA', terminacion_cuit: 12, dia_vencimiento: 15 }), /terminación/i);
    assert.throws(() => svc.guardarVencimiento({ anio: 2026, impuesto: '', terminacion_cuit: 9, dia_vencimiento: 15 }), /impuesto/i);
  });
});
