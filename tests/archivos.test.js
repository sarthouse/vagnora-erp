import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as metaSvc from '../src/modules/base/services/metaService.js';
import { createConvenio } from '../src/modules/rrhh/services/cctService.js';
import { defaultArchivoGestionService } from '../src/modules/proyectos/services/archivoService.js';

test('Archivos: cada adjunto resuelve su entidad duena con nombre y enlace de detalle', async () => {
  await withIsolatedDb(() => {
    const contactoId = contactoSvc.createContacto({ nombre: 'Cliente Archivo SA', email: 'a@ejemplo.com', es_cliente: true });
    const adjId = metaSvc.saveAdjunto({
      tipo: 'contacto',
      id: contactoId,
      nombre: 'constancia.pdf',
      mime_type: 'application/pdf',
      data_base64: Buffer.from('%PDF-archivo').toString('base64'),
    });

    const conv = createConvenio({ nombre: 'CCT Archivo Test', codigo: 'ARCHT' });
    const adjCctId = metaSvc.saveAdjunto({
      tipo: 'convenio_cct',
      id: conv.id,
      nombre: 'texto-homologado.pdf',
      mime_type: 'application/pdf',
      data_base64: Buffer.from('%PDF-cct').toString('base64'),
    });

    const rows = defaultArchivoGestionService.listAllAdjuntos({});
    const porContacto = rows.find(r => Number(r.id) === Number(adjId));
    assert.ok(porContacto);
    assert.equal(porContacto.entidad_label, 'Contacto');
    assert.equal(porContacto.entidad_href, `/contactos/${contactoId}`);
    assert.equal(porContacto.entidad_nombre, 'Cliente Archivo SA');

    const porCct = rows.find(r => Number(r.id) === Number(adjCctId));
    assert.ok(porCct);
    assert.equal(porCct.entidad_label, 'Convenio CCT');
    assert.equal(porCct.entidad_href, '/rrhh/convenios');
    assert.equal(porCct.entidad_nombre, 'CCT Archivo Test');

    const filtrados = defaultArchivoGestionService.listAllAdjuntos({ entidad_tipo: 'convenio_cct' });
    assert.equal(filtrados.length, 1);
    assert.equal(filtrados[0].nombre_original, 'texto-homologado.pdf');
  });
});
