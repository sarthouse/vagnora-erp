import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { defaultFlotasService } from '../src/modules/flotas/services/flotasService.js';
import { renderHojaRutaPdf } from '../src/modules/flotas/print/flotasDeclarativo.js';
import { registerCoreManifests } from '../src/modules/manifests.js';
import { ModuleRegistry } from '../src/core/moduleRegistry.js';
import { defaultLabelService } from '../src/modules/etiquetas/services/labelService.js';
import { getMargenConsolidado } from '../src/modules/tesoreria/services/margenConsolidadoService.js';
import { specMargenConsolidado, margenConsolidadoCsv } from '../src/modules/tesoreria/print/reportesAnaliticosDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';
import { getEmpresaConfig } from '../src/modules/base/services/configService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });

test('Hoja de ruta: PDF válido con paradas y gate flotas.ver declarado', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_flotas_pdf', nombre: 'Admin Flotas PDF', password: 'Password123!' });
    const reg = registerCoreManifests(new ModuleRegistry());
    const reglas = reg.getAclRules();
    assert.ok(reglas.some((r) => (r.prefixes || []).includes('/api/print/hoja-ruta/')), 'ACL /api/print/hoja-ruta/ declarada');

    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente Ruta SA', es_cliente: 1, direccion: 'Ruta 8 km 5', localidad: 'Pilar' });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Producto Ruta', codigo: 'RUT-01', tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 500, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion', estado: 'Borrador', fecha: '2026-12-05', contacto_id: clienteId,
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', costo_unitario: 100 }],
    });
    const hoja = defaultFlotasService.createHoja({ fecha: '2026-12-21' }, admin.user);
    defaultFlotasService.agregarParadaDesdeRemito(hoja.id, { operacion_stock_id: opId }, admin.user);

    const detalle = defaultFlotasService.getHoja(hoja.id);
    const emp = getEmpresaConfig() || {};
    const pdf = renderHojaRutaPdf(detalle, emp);
    assert.ok(Buffer.isBuffer(pdf));
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(pdf.length > 1000);
  });
});

test('Etiquetas: PDF por generador declarativo (%PDF) para la ruta GET', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_etq_pdf', nombre: 'Admin Etiq', password: 'Password123!' });
    const res = prodSvc.createPlantilla({
      nombre: 'Producto Etiqueta', codigo: 'ETQ-01', tipo: 'almacenable', se_vende: true, precio: 900, costo: 100, udm: 'unidades',
    });
    const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const generado = defaultLabelService.generarEtiquetas({ entidad: 'producto', ids: [prod.id], lenguaje: 'PDF', copias: 2 });
    assert.equal(generado.lenguaje, 'PDF');
    assert.equal(Buffer.from(generado.output).subarray(0, 5).toString('ascii'), '%PDF-');
  });
});

test('Margen consolidado: permiso tesoreria.ver declarado, PDF válido y CSV con contenido', async () => {
  const reg = registerCoreManifests(new ModuleRegistry());
  const reglas = reg.getAclRules();
  assert.ok(reglas.some((r) => (r.prefixes || []).includes('/api/print/margen-consolidado/')), 'ACL print margen declarada');

  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_margen', nombre: 'Admin Margen', password: 'Password123!' });
    const datos = getMargenConsolidado({ agrupar: 'producto' });
    const emp = getEmpresaConfig() || {};
    const pdf = renderDocument(specMargenConsolidado(datos, emp), emp);
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    const csv = margenConsolidadoCsv(datos);
    assert.ok(csv.startsWith('producto,ingresos,cmv,cargos_canal,margen_neto,margen_pct'));
    assert.ok(csv.includes('TOTAL'));
  });
});
