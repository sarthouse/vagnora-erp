# Contribuir a Vagnora ERP

Gracias por el interés. Este documento resume el flujo de trabajo obligatorio del proyecto; el detalle normativo completo vive en [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md).

## Puesta en marcha

- **Requisitos:** Node.js 22.5+ o 24 LTS y PostgreSQL 17+. Única dependencia runtime: `pg` (ejecutar `npm install`).
- `npm start` — levanta el servidor en `http://localhost:3000` (al primer arranque genera el `.env`).
- `npm run demo` — base local de ejemplo (`admin` / `admin123`) para explorar sin tocar datos reales.
- `npm test` — suite `node:test`; `npm run audit` — reglas de arquitectura; `npm run check` — auditoría + seguridad + tests encadenados.

## Flujo de trabajo

1. **Rama de trabajo: `dev`.** `main` es solo integración/releases: nunca se desarrolla directo ahí.
2. **Commits por tema**: un commit = un cambio determinado y revisable (una funcionalidad, un arreglo o un tema de documentación con sus tests). No mezclar módulos sin relación; si un archivo compartido cruza dos temas, se stagea por hunks.
3. **Formato**: `tipo(alcance): título` en español y sin acentos (`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`). Ej.: `feat(tesoreria): VEPs impositivos en pagos`. El hook `commit-msg` lo valida (requiere `core.hooksPath` activo; se setea solo con `prepare`).
4. **Cada commit queda verde**: antes de commitear, la suite del alcance tocado más `npm run audit` (y `npm run check` al cerrar una tanda grande). Los tests ejercitan servicios/repos/`QueryBuilder`, no SQL crudo contra la conexión.
5. **Documentación en el mismo commit**: pantalla nueva/cambiada → manual + tour in-app del módulo; endpoint o contrato → `docs/SPECS_TECNICAS.md` (+ `docs/API_PUBLICA.md` si es público); flujo → `docs/FLUJOS_FUNCIONALES.md`; estándar nuevo → `docs/DEVELOPMENT_RULES.md`; ítem cerrado → una línea en `docs/COMPLETADOS.md` y baja del roadmap. Los criterios completos (4 pilares, mínimos obligatorios y calidad documental) están en la regla de calidad documental de las reglas de desarrollo.

## Automatización de documentación y release notes

- `npm run check:docs` — compara el cambio (staged + sin stagear vs HEAD; `--staged` solo lo staged; `--base <ref>` un rango) y lista qué documentación falta por módulo tocado (rutas/modelos → SPECS, vistas → manual/tour). Sale con error si hay huecos.
- Hook `pre-commit` versionado en `.githooks/`: activarlo una vez con `git config core.hooksPath .githooks`. Corre `check:docs --staged` y bloquea el commit si falta documentación. Bypass de emergencia: `CHECK_DOCS_SYNC=0 git commit ...` (dejar el porqué en el mensaje).
- `npm run release:notes` — genera el borrador de notas desde los commits conventional desde el último tag (agrupado por tipo, con los «Cambio incompatible:» del cuerpo destacados). Opciones: `--version X.Y.Z` (encabezado de release), `--completados` (suma líneas borrador para `COMPLETADOS.md`), `--out archivo.md`. Nunca commitea ni publica nada solo: se revisa y se pega en `CAMBIOS.md` (sección *Sin publicar* en `dev`). Al pushear un tag `vX.Y.Z`, el workflow `Release` publica esas notas como GitHub Release automáticamente; lanzado manual, genera solo una vista previa como artefacto.

## Antes de abrir el cambio

- La suite del alcance + `npm run audit` en verde.
- Sin secretos ni credenciales en el diff (los tokens viven en la base, nunca en archivos).
- Si el cambio toca UI: sin `<table>` manuales, sin `fetch` directo fuera de `public/lib/api.js`, y con anclas `data-tour` estables si suma un paso de tutorial.

## Reportar errores

Abrí un issue con: pasos para reproducir, comportamiento esperado vs. actual, versión/commit (`git log -1`), y —si aplica— el mensaje de error de pantalla o el registro en `logs/`. No incluyas tokens, claves ni datos personales reales en el reporte.
