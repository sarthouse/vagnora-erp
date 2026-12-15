# Plan: secuencias y numeración unificadas

Estado: **pendiente de aprobación**. Hoy el próximo número de un comprobante sale de tres fuentes a la vez y conviven dos sistemas de códigos por el mismo documento. Este plan deja un solo sistema, atómico y auditable, sin cambiar la numeración visible de los documentos.

## Diagnóstico (evidencia en el código y en la DB)

### Las tres capas históricas

1. **Códigos legados por letra** (semilla original en `src/db/seed.js`): `venta` (FA), `venta_b` (FB), `venta_c` (FC), `venta_x` (FX) y sus NC/ND, más `compra`, `nc_compra`, `remito`, `operacion_stock`, `cobro`, `pago`, `orden`, `asiento`, `legajo`.
2. **Códigos por tipo AFIP** (`cbte:{CODIGO}`): al modelar el catálogo de tipos de comprobante, los flujos fiscales pasaron a pedir código de tipo (`FA-A`, `NC-B`…) y el sistema les creó secuencias espejo `cbte:FA-A`, etc. Los flujos viejos siguieron con los códigos de la capa 1. Conviven dos contadores para el mismo documento conceptual.
3. **Clonación por punto de venta:** la primera emisión con un PV crea una fila de secuencia por PV y deja la global como plantilla congelada. Resultado visible en la DB real: `cbte:FX` global en 23 y `cbte:FX` del PV 1 en 22, `cbte:FA-B` repetida en global y PV. En configuración parecen duplicados porque lo son visualmente.

A eso se suman dos series para el mismo remito (`remito` para traslado y remito de taller, `operacion_stock` para el resto, según el tipo de operación) y dos campos legados en la configuración de la empresa (`prefijo_{tipo}` y `prox_num_{tipo}`) todavía leídos como fallback.

### El próximo número hoy es un máximo de tres fuentes

`getNextNumeroDocumento` (`src/modules/base/services/configService.js`) calcula:

```
siguiente = max( máximo número ya usado en la tabla destino + 1,
                 siguiente_numero de la secuencia,
                 prox_num_{tipo} de la configuración de empresa )
```

El escaneo de máximos es lo que hoy evita colisiones entre las capas, pero hace el comportamiento opaco: nadie puede responder «¿cuál es el próximo número de las facturas B del PV 0001?» sin correr el algoritmo.

### Problemas concretos

- **Vista previa sin reserva:** los formularios muestran el próximo número con `advance: false`. Dos usuarios (o dos pestañas) ven el mismo número; al guardar se resuelve de nuevo y puede diferir. Es correcto que no reserve, pero la pantalla lo presenta como el número asignado.
- **Avance no atómico:** se lee `siguiente`, se calcula, y se escribe `siguiente + 1`. Dos guardados simultáneos pueden leer el mismo valor; la unicidad la salva el índice único de numeración, no la secuencia.
- **Número manual empuja la secuencia equivocada:** la rama de número cargado a mano busca la primera secuencia del código **sin filtrar por punto de venta**, así que puede avanzar la fila de otro PV.
- **Duplicación remito/operación:** la misma operación impresa como remito consume una de dos series según su tipo.

## Diseño objetivo

### Un código de secuencia por documento

| Documento | Código canónico | Alcance |
|---|---|---|
| Facturas y notas fiscales (venta y compra) | `cbte:{CODIGO_AFIP}` (FA-A, NC-B, ND-C…) | Por PV, como manda AFIP |
| Remito / operación de stock | `operacion` (se retira `remito` como serie separada; el número visible sigue siendo el de la operación) | Global por empresa |
| Cobro / Pago | `cobro` / `pago` (se mantienen) | Por PV si la secuencia lo declara |
| Orden de compra | `orden_compra` | Global |
| Orden de producción | `orden` → se renombra el código visible a `orden_produccion` en la migración de datos | Global |
| Pedido | `pedido` | Global |
| Presupuesto | `presupuesto` | Global |
| Asiento | `asiento` (se mantiene) | Global |
| Legajo | `legajo` (se mantiene) | Global |

Los códigos legados `venta`, `venta_b`, `venta_c`, `venta_x`, `nc_*`, `nd_*`, `compra`, `nc_compra`, `nd_compra` y `remito` dejan de ser secuencias propias: quedan como alias de resolución hacia el código canónico durante una release (ver migración) y después se retiran.

### Una sola fuente de verdad, con avance atómico

- El próximo número lo da **solo** `secuencias.siguiente_numero` de la fila (empresa, código canónico, punto de venta), incrementado atómicamente dentro de la transacción que crea el documento (`UPDATE … SET siguiente_numero = siguiente_numero + 1 RETURNING` o equivalente). El número devuelto es el valor previo leído dentro de la misma operación.
- Se retira el escaneo de máximos por tabla y los fallback `prefijo_*`/`prox_num_*` de la empresa. Como red de seguridad queda una aserción de auditoría (script o test) que compara `siguiente_numero` contra el máximo usado y reporta desvíos, sin corregirlos en silencio.
- La vista previa sigue existiendo (`advance: false`) pero se lee como sugerencia: el formulario muestra el número probable, y el asignado es el del guardado.

### Clonación por PV transparente

- La fila global por código deja de ser una plantilla visible: al migrar, cada PV activo recibe su fila propia y las globales se desactivan (no se borran en la primera release, quedan como respaldo de rollback).
- En configuración de secuencias solo se listan filas con PV asignado o series globales de verdad (usan_punto_venta = 0).

### Número manual

- Cargar un número a mano empuja **la misma fila** que habría resuelto el automático (mismo código canónico y mismo PV), dentro de la misma transacción de guardado. Nada de buscar «la primera secuencia del código».

## Migración de datos

Por cada (empresa, código canónico, PV): `siguiente_final = max( siguiente de todas las filas legadas que mapean a ese código/PV, máximo número ya emitido para ese tipo/PV, 1 )`. Así ningún número ya usado se repite y los contadores espejo no pierden la delantera que hubieran tomado. Las filas legadas quedan `activo = 0`.

## Fases

1. **Resolución única y avance atómico:** se reescribe `getNextNumeroDocumento` para resolver el código canónico (con tabla de alias legados) y avanzar con UPDATE atómico dentro de la transacción del llamador. Sin tocar datos. Tests: dos avances seguidos no repiten; la vista previa no consume; la letra/tipo AFIP correcto por PV.
2. **Callers:** cada flujo pasa el código canónico explícito (`code` de tipo AFIP en fiscales, código interno en el resto). Se auditan los callers de `resolveNumeroDocumento` en ventas, compras, tesorería, stock y producción.
3. **Consolidación de datos:** script idempotente (en las migraciones post-schema) que crea las filas canónicas por PV con el `siguiente_final` calculado, desactiva las legadas y deja las globales como inactivas. Verificación: por empresa/PV/tipo, el próximo asignado es mayor que todo lo emitido.
4. **Retiro de fallbacks:** se eliminan el escaneo de máximos, los `prox_num_*`/`prefijo_*` de empresa y los alias legados. La aserción de auditoría queda como control permanente.
5. **Pantallas:** configuración de secuencias muestra solo filas vivas; los formularios rotulan el número como sugerido hasta guardar.

## Tests

- Avance atómico: dos reservas consecutivas dan correlativos distintos y crecientes; la vista previa repetida no consume.
- Independencia AFIP: FA-A y FA-B del mismo PV numeran en paralelo sin pisarse; NC-A igual.
- Número manual: cargar un número alto en un PV empuja solo la secuencia de ese PV.
- Remito/operación: una sola serie para todos los tipos de operación.
- Migración: base con filas legadas desfasadas (global en 23, PV en 22, máximo real en 22) consolida en 23 y el siguiente asignado es 24.

## Riesgos y rollback

- El riesgo es de datos: una consolidación mal calculada podría repetir un número ya emitido. Por eso la Fase 3 corre con verificación previa (máximo real por tipo/PV) y las filas legadas quedan inactivas, no borradas, hasta una release posterior.
- Todo el cambio es aditivo en la Fase 1 (el algoritmo nuevo convive con las filas viejas hasta la Fase 3), así que el rollback es volver al cálculo anterior sin tocar datos.
