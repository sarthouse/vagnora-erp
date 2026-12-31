export const id = '01-orm';
export const titulo = 'ORM obligatoria y tests sobre la capa ORM';
export const reglas = ['1', '1b', '1c'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 1. ORM: Prohibido db.prepare / db.exec fuera de src/core/, src/db/ y src/db.js
  for (const file of [...srcServiceFiles, ...srcRouteFiles]) {
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\bdb\.(prepare|exec)\s*\(/.test(code)) {
        errors.push(`[Regla 1 - ORM] Uso prohibido de db.prepare/exec en ${rel(file)}:${i + 1}`);
      }
    });
  }

  // 1c. Motor único PostgreSQL: prohibido reintroducir node:sqlite /
  // DatabaseSync en src/ (única excepción: el lector de archivos de
  // origen legado en src/db/pgMigrateData.js).
  const SQLITE_PERMITIDO = new Set(['src/db/pgMigrateData.js']);
  for (const file of srcAllFiles) {
    const r = rel(file);
    if (!r.startsWith('src/') || SQLITE_PERMITIDO.has(r)) continue;
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/node:sqlite|DatabaseSync/.test(code)) {
        errors.push(`[Regla 1c - Motor PG] SQLite fuera del runtime en ${r}:${i + 1} (única excepción: src/db/pgMigrateData.js)`);
      }
    });
  }

  // 1b. Tests sobre la capa ORM (§20/§28): prohibido .prepare( contra la
  // conexión en tests (la lectura de negocio va por repos/QueryBuilder).
  // El DDL de fixtures (.exec CREATE/ALTER) sigue permitido; el único
  // .prepare( tolerado es el nombre del propio test de arquitectura.
  for (const file of testFiles) {
    const r = rel(file);
    if (r === 'tests/ormArchitecture.test.js') continue;
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (/\.prepare\s*\(/.test(code)) {
        errors.push(`[Regla 1 - ORM Tests] SQL crudo con prepare() en test ${r}:${i + 1} (usar repos/QueryBuilder; excepciones en roadmap §28)`);
      }
    });
  }
}
