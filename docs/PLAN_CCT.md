# Plan de implementación — CCT integrado con Nómina, Archivos y Proyectos

> Desarrollo del ítem 4 de [`ROADMAP_Y_SPECS_PENDIENTES.md`](ROADMAP_Y_SPECS_PENDIENTES.md). Este plan aterriza el alcance acordado contra el estado real del código.

> **Estado:** fases 1–5 implementadas (modelo + backfill, servicio CCT, integración en legajo/contrato/liquidación/LSU, adjunto del texto homologado y presupuestos/facturación de horas de proyecto con tarifa CCT). Pendiente: fase 6 (retiro del texto libre).

## 0. Estado actual (punto de partida)

- El convenio es **texto libre**: `empleados.convenio_cct` y `empleado_contratos.convenio_cct` (default «CCT Calzado (UTICRA)»), `categoria_laboral` también texto, y `sueldo_basico` duplicado en legajo y contrato (`src/modules/rrhh/models.js`, `nominaService.js`).
- La liquidación usa el `sueldo_basico` copiado en el legajo/contrato (`emp.sueldo_basico`, prorrateo días/30) y el costo hora se deriva como básico/200.
- El Libro de Sueldos Digital marca “fuera de convenio” buscando texto (`libroSueldosDigitalService.js`).
- **Archivos** ya existe como sistema genérico: tabla `adjuntos` (`entidad_tipo` + `entidad_id`, en `base/models.js`) con visor, listado `/proyectos/archivos`, merge/split/annotate de PDFs (`archivoService.js`). No hace falta un módulo nuevo: el convenio se cuelga como una entidad más.
- **Proyectos** tiene expedientes, presupuestos y hojas de cálculo; el costo de mano de obra hoy no se tarifaría desde una escala.

## 1. Modelo de datos

Tablas nuevas (scopeadas por empresa, SSOT en `src/modules/rrhh/models.js`):

- `convenios_cct`: `empresa_id, codigo, nombre, sindicato, norma_homologatoria, codigo_afip` (para Libro de Sueldos/SICOSS), `vigencia_desde, vigencia_hasta, activo`.
- `cct_categorias`: `convenio_id, codigo, nombre, sueldo_basico, adicionales_pct, vigencia_desde, vigencia_hasta, activo`. La escala es **por período**: una liquidación histórica debe recalcularse con la escala vigente en su período, nunca con la actual. Sin solape de vigencias por categoría (validación en servicio).

FKs nuevas:

- `empleados.convenio_cct_id`, `empleados.categoria_cct_id`
- `empleado_contratos.convenio_cct_id`, `empleado_contratos.categoria_cct_id`

Backfill idempotente en `runPostSchemaMigrations` (mismo patrón que el mapeo de canales §1): un convenio y sus categorías por cada valor de texto distinto, enlace de legajos/contratos. Los textos `convenio_cct`/`categoria_laboral` quedan **deprecated una release** y se retiran en la fase 5.

## 2. Servicio de convenios (`CctService` en `src/modules/rrhh/services/`)

- CRUD de convenios y categorías (POO + DI, repo `MODELS.convenios_cct` / `cct_categorias`).
- `resolverEscala({ convenio_id, categoria_id, periodo })`: la categoría vigente en ese período (`vigencia_desde <= periodo <= vigencia_hasta` o hasta null; si hay varias, la de `vigencia_desde` más reciente).
- `validarBasicoContraEscala({ categoria_id, sueldo_basico, periodo })`: el básico pactado no puede quedar por debajo del básico de la escala del período. **Decisión a confirmar:** bloqueo duro (recomendado: es un piso legal) vs. alerta con justificación.
- `costoHoraCategoria(categoria_id, periodo)`: básico de escala vigente / 200 (misma base que hoy usa el costo hora de nómina), para presupuestos de proyecto.

## 3. Integración Nómina

- **Legajo y contrato:** convenio + categoría con el widget relacional del motor de vistas (sin texto libre); la categoría depende del convenio elegido. El contrato hereda convenio/categoría del legajo.
- **Liquidación:** al crear una liquidación, el básico sugerido sale de `resolverEscala` para el período liquidado; si el legajo tiene un básico mayor (antigüedad/adicionales ya pactados), se respeta el mayor y se muestra la fuente («escala CCT» vs «pactado»).
- **Libro de Sueldos Digital:** el flag “fuera de convenio” y el código de convenio salen de `convenios_cct.codigo_afip` / ausencia de vínculo, no de buscar texto.
- **Adicionales:** `adicionales_pct` de la categoría alimenta los conceptos de liquidación como porcentaje sobre el básico (ej. antigüedad según años), en vez de tipear el monto a mano.

## 4. Integración Archivos

- Adjuntos con `entidad_tipo = 'convenio_cct'` e `entidad_id = convenio.id` (el sistema genérico actual, sin tabla nueva).
- Desde la ficha del convenio: subir/ver el **texto homologado** (PDF) en el visor de Archivos; cada nueva vigencia sube su archivo y queda versionado por la vigencia del convenio.
- Los modos Lista/Mosaicos/Detalle de Archivos (§5 del roadmap) son **opcionales** para esta fase: con la lista y el visor actuales alcanza.

## 5. Integración Proyectos

- El presupuesto de un proyecto puede costear sus horas con `costoHoraCategoria` de la categoría elegida (vigente a la fecha del presupuesto), en vez de un precio por hora tipeado.
- El expediente del proyecto referencia el convenio aplicable (`convenio_cct_id` en el presupuesto o en el proyecto, a definir en la fase).

## 6. Retiro del texto libre (paso final)

- Quitar el uso de `convenio_cct`/`categoria_laboral` como texto en modelos, servicios y UI (queda solo la FK), igual que el paso 3 del mapeo de canales. Las columnas de texto se dejan de escribir; el drop de columnas queda para una migración posterior si se quiere.

## 7. UI

- **RRHH:** CRUD de convenios dentro de Nómina (lista + ficha con categorías por vigencia y adjunto del texto homologado), siguiendo el estándar de vistas por metadata (§3 del roadmap): una sola definición de campos alimenta lista, ficha y buscador.
- **Legajo/contrato:** selects relacionales convenio → categoría (cascada), con el básico sugerido desde la escala al elegir categoría.
- Permisos: las rutas nuevas cuelgan del manifiesto de RRHH (`rrhh.ver` lectura, `rrhh.editar` escritura), sin scopes nuevos.

## 8. Tests y criterios de aceptación (por fase)

- Backfill idempotente: correr dos veces no duplica convenios/categorías ni pisa vínculos.
- `resolverEscala` devuelve la escala del período aunque el convenio tenga vigencias posteriores cargadas.
- Liquidación de un período pasado usa la escala de ese período (test con dos escalas del mismo convenio).
- Contrato con básico por debajo de la escala: bloqueado (o alerta guardada, según la decisión de la fase 2).
- Todo convenio con su texto homologado accesible desde Archivos (adjunto `convenio_cct` visible en el visor).
- Presupuesto de proyecto con costo hora tomado de la categoría.
- `auditRules` + suite completa en verde en cada fase.
