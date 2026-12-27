## Qué cambia

<!-- Una funcionalidad, arreglo o tema por PR. Título del PR en formato
     `tipo(alcance): título` (feat, fix, docs, chore, refactor, test, perf). -->

## Tipo

- [ ] feat — funcionalidad nueva
- [ ] fix — arreglo de bug
- [ ] refactor — sin cambio de comportamiento
- [ ] docs — solo documentación
- [ ] chore / test / perf

## Verificación

- [ ] Suite del alcance en verde (`node --test tests/<alcance>*.test.js` con `DEMO_MODE=false`).
- [ ] `npm run audit` sin errores (0 errores; warnings solo los del baseline aceptado).
- [ ] `npm run check` en verde si el cambio es grande o toca núcleo/migraciones.
- [ ] Sin secretos ni credenciales en el diff (tokens solo en la base o en `.env`).
- [ ] Tests sobre servicios/repos/QueryBuilder; nada de `prepare` crudo en tests de negocio.

## Documentación en el mismo PR

- [ ] Pantalla nueva/cambiada → `docs/MANUAL.md` + paso en el tour del módulo (`data-tour` estable) + captura si aplica.
- [ ] Endpoint o contrato → `docs/SPECS_TECNICAS.md` (+ `docs/API_PUBLICA.md` si es público).
- [ ] Flujo o máquina de estados → `docs/FLUJOS_FUNCIONALES.md`.
- [ ] Ítem del roadmap cerrado → línea en `docs/COMPLETADOS.md` y baja del roadmap.
- [ ] Cero referencias `§N` en la documentación que toco (se nombra la funcionalidad).

## Migraciones y compatibilidad

- [ ] Sin cambios de esquema, o cambio aditivo expand (nunca destructivo en el mismo release).
- [ ] Probado sobre base vieja (`migrationsOldDb`) si toco `src/db/`.
- [ ] Cambio incompatible rotulado «**Cambio incompatible:**» (acá y en el cuerpo del commit).

## Deploy

- [ ] Si mergea a `main`: Hostinger redespliega solo. Verificar post-merge: arranque sin errores en `logs/`, login y una operación de humo (crear venta/cobro).
- [ ] Gate de respaldo: drill verificado reciente o `VAGNORA_SKIP_BACKUP_GATE=1` transitorio con constancia en el PR.

## Notas para quien revisa

<!-- Riesgos, archivos sensibles, decisiones que conviene mirar con lupa. -->
