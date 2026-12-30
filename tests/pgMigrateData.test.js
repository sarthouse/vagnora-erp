import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { MODELS } from '../src/db/models.js';
import { buildCreateTableSql, quitarReferenciasSql } from '../src/core/schemaBuilder.js';
import { ENV } from '../src/config/env.js';

/**
 * Solo corre con DB_DRIVER=pg (cluster con CREATEDB): crea un SQLite en
 * temporal con empresas/plantillas/productos y verifica la migración de
 * datos a PG (conteos, sumas REAL y secuencias IDENTITY resincronizadas).
 */
test('pgMigrateData: migra empresas/plantillas/productos SQLite->PG con validación limpia', async (t) => {
  if (ENV.DB_DRIVER !== 'pg') {
    t.skip('Requiere DB_DRIVER=pg (suite dual, ver npm run test:pg)');
    return;
  }
  const { migrarSqliteAPg } = await import('../src/db/pgMigrateData.js');
  const { PgConnection, sincronizarSecuenciasPg } = await import('../src/db/pgFacade.js');
  const { pgConnectionString, pgDatabaseName, borrarBasePg } = await import('../src/db/connection.js');

  const tmp = path.join(os.tmpdir(), `vgn-mig-${process.pid}.sqlite`);
  const destino = `migtest${process.pid}`;
  const src = new DatabaseSync(tmp);
  try {
    for (const clave of ['empresas', 'producto_plantillas', 'productos']) {
      src.exec(quitarReferenciasSql(buildCreateTableSql(MODELS[clave], 'sqlite')));
    }
    src.exec("INSERT INTO empresas (id, razon_social, monotributo_limite_anual) VALUES (1, 'Migracion SA', 123.5)");
    src.exec("INSERT INTO producto_plantillas (id, nombre, codigo) VALUES (1, 'Planta Mig', 'PL-MIG')");
    src.exec("INSERT INTO productos (id, plantilla_id, nombre, precio, costo) VALUES (1, 1, 'Prod Uno', 10.1, 5.5)");
    src.exec("INSERT INTO productos (id, plantilla_id, nombre, precio, costo) VALUES (2, 1, 'Prod Dos', 20.2, 7.25)");
  } finally {
    src.close();
  }

  try {
    const informe = migrarSqliteAPg({ origenSqlite: tmp, destinoApp: destino });
    assert.deepEqual(informe.conteosDiff, [], 'conteos sin diferencias');
    assert.deepEqual(informe.sumasDiff, [], 'sumas sin diferencias');
    assert.equal(informe.filasTotales, 4);

    const conn = new PgConnection(pgConnectionString(pgDatabaseName(destino)));
    try {
      const suma = conn.exec('SELECT COALESCE(SUM(precio), 0) AS s FROM productos').rows[0];
      assert.ok(Math.abs(Number(suma.s) - 30.3) < 1e-9, `suma precios ${suma.s}`);
      // La secuencia quedó en el máximo: el próximo alta no choca con el PK.
      const idNuevo = conn.exec("INSERT INTO empresas (razon_social) VALUES ('Post Migracion') RETURNING id").rows[0];
      assert.equal(Number(idNuevo.id), 2);
      sincronizarSecuenciasPg(conn);
    } finally {
      conn.close();
    }
  } finally {
    try { borrarBasePg(destino); } catch { /* ignore */ }
    fs.rmSync(tmp, { force: true });
  }
});
