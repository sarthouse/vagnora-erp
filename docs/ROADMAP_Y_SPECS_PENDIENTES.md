# Roadmap y Especificaciones Técnicas Pendientes — Vanguard Production

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente, en orden de prioridad.

---

## 1. Integraciones WooCommerce / Mercado Libre — Modelo de mapeo producto↔tienda (ex §10 P0 #2)

- **Modelo de mapeo producto↔tienda:** definir tabla de vínculos o IDs por tienda; agregar `tienda_id` a export/import/sync (`syncPreciosWoo`, `exportarProductoAWoo`, importar productos/publicaciones, sync stock/precios). Hoy `productos.woo_id`, `producto_plantillas.woo_id`, `productos.meli_item_id/meli_variation_id` son escalares. **Diseño acordado:** tabla `vinculos_producto_tienda` (`empresa_id, canal ('woo'|'meli'), tienda_id, producto_id, item_id, variation_id, sku_override, activo`; `UNIQUE(empresa, canal, tienda, producto)` + `UNIQUE(empresa, canal, tienda, item, variation)`), backfill desde los escalares actuales y espejos vinculados; resolución de sync/import por vínculo de la tienda en curso (fallback legacy escalar), y retiro de escalares al final. Pasos: (1) tabla + backfill, (2) resolver/sync por vínculo con tests multi-tienda, (3) deprecar escalares.
- **Decisiones vigentes (canales):** diario **interno por defecto** (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

### Criterios de aceptación
- Una misma página de catálogo puede estar vinculada a publicaciones distintas por tienda/canal y el sync de stock/precios resuelve por la tienda en curso.
- Backfill sin pérdida: vínculos creados desde los escalares y espejos ya vinculados; tests multi-tienda en verde.
- Al cierre del paso 3 no quedan referencias a los escalares `woo_id`/`meli_item_id`/`meli_variation_id`.

---

## 2. Números Seriales por Unidad — [PENDIENTE DE DISEÑO]

Hoy no existe concepto de serie: un producto serializable se emula con lotes unitarios (sin unicidad ni estados por unidad). Diseño acordado para cuando se implemente:

- **Flag** `requiere_serial` en la plantilla (análogo a `requiere_lote`) y tabla `stock_seriales`: `empresa_id, producto_id, lote_id (nullable), codigo (UNIQUE por empresa+producto), estado ('en_stock' | 'reservado' | 'vendido' | 'devuelto' | 'anulado'), ubicacion_id, costo_unitario, fecha_alta` y referencia al ingreso.
- **Recepción:** captura de series (carga masiva/escaneo, una por unidad); **entrega:** selección obligatoria de series disponibles de esa ubicación/lote (sin serie válida no confirma, igual que `requiere_lote`); **devoluciones (NC):** reingreso de las series de la venta origen.
- El quant sigue llevando cantidad por lote; las series son el detalle por unidad dentro del lote (un serializable puede operar con lotes unitarios o mezclar).
- **Trazabilidad/garantía:** tabla `venta_linea_seriales` (línea de venta ↔ serie vendida) para responder “qué serie se llevó este cliente” y calcular vencimiento de garantía desde la fecha de venta.
- Fuera de alcance inicial: RFID y códigos QR propios (la etiqueta con la serie se puede generar con el módulo de etiquetas existente).

### Criterios de aceptación
- Confirmar una entrega sin series válidas para un producto serializable falla con mensaje claro (igual que un lote requerido faltante).
- La misma serie no puede ingresar dos veces (UNIQUE por empresa+producto) ni venderse dos veces (estado).
- Desde la venta se listan las series entregadas por línea; la NC de esa venta las reingresa con su estado anterior.

---

## 3. Extender la vista por entidad (`mountEntityView`) a todos los módulos

El piloto (Contactos: modos Lista/Ficha, datasource común, filtros declarativos y estado en la URL) se generaliza para que **toda pantalla use una definición única por entidad** montada con los motores, sin HTML de página armado a mano.

### Características por módulo
| Módulo | Modos de la definición | Datasource | Particularidades |
| :--- | :--- | :--- | :--- |
| Contactos | Lista + Ficha | Cliente (paginado) + campos personalizados | ✅ Referencia ya migrada |
| Inventario | Lista + Ficha + Existencias (hoja) + Flujo (matriz/gráfico) | Servidor en listados grandes | Campos dinámicos por plantilla |
| Ventas / Compras | Lista server-side + Ficha documento (hoja de líneas) | Servidor con KPIs | Maestro–detalle; solapas Cobros/Tareas/Auditoría |
| Producción | Lista + Ficha orden + Kanban/Gantt de cronograma | Cliente + filtros de estado | Etapas y talleres externos |
| Tesorería | Lista (cuentas/cobros/pagos/cheques) + Ficha + Flujo de caja (matriz) | Servidor en movimientos | Scopes finos cobrar/pagar por acción |
| Contabilidad | Lista de asientos server-side + Ficha + Mayor/Balance | Servidor | Gráficos de flujo, sin KPI decorativo |
| RRHH | Lista + Ficha legajo + Liquidaciones (hoja) + Calendario | Servidor en liquidaciones | Categorías CCT como relación (ver §4) |
| Proyectos | Lista + Ficha + Kanban/Gantt/Calendario/Hojas/Tableros | Servidor por proyecto | Ya multimodo: consolidar en una definición |
| CRM | Kanban (pipeline) + Ficha oportunidad + Analíticas | Cliente + analítica | Lista de espera por reposición |
| Canales (Woo/MeLi/MP) | Lista de espejos/órdenes + Analítica (gráficos) + Ficha config | Servidor por tienda/cuenta | Selector de tienda en el estado de vista |
| AFIP | Lista de comprobantes recibidos + Ficha config + Libros IVA | Servidor | Alertas de vencimiento como KPI |
| Base/Sistema | Lista + Ficha (modal) | Cliente | Usuarios, grupos, apps e integraciones |
| POS | Pantalla operativa propia | — | Excepción explícita: no usa ficha |

### Transversal (toda definición)
- Estado en la URL: modo, búsqueda, filtros y orden (compartible y recargable).
- KPIs derivados del datasource; error de carga visible con reintento.
- Permisos por ruta ya existentes (`addRoute` con permiso) + acciones por scope fino.
- Fases de migración: (a) datos maestros simples, (b) documentos con líneas (maestro–detalle), (c) multimodo kanban/calendario/gráficos, (d) unificar los tres sistemas de formulario en el render de campos del motor (con condicionales `showIf/requiredIf/readonlyIf`) y regla en `auditRules` que exija motor de página en toda vista nueva (excepto login/firma pública).

### Criterios de aceptación
- Ninguna vista `*View.js` arma su `<div class="page-header">` a mano: monta con `mountEntityView`/`mountPageView`/`mountDetailView`.
- Cambiar modo/filtros no pierde el estado (URL) ni rompe atrás/adelante del navegador.
- `auditRules.mjs` con 0 errores y suite completa en verde por cada fase.

---

## 4. CCT como modelo definido, integrado con Proyectos, Contratos y Archivos

Hoy el convenio es un **campo de texto libre** (`empleados.convenio_cct` y `empleado_contratos.convenio_cct`, default «CCT Calzado (UTICRA)») junto a `categoria_laboral` (también texto) y `sueldo_basico` duplicado en legajo y contrato.

### Alcance técnico
- **Modelo:** `convenios_cct` (`empresa_id, codigo, nombre, sindicato, norma/resolución homologatoria, vigencia_desde, vigencia_hasta, activo`) y `cct_categorias` (`convenio_id, codigo, nombre, sueldo_basico, adicionales_pct, vigencia_desde/hasta`) con escalas **por período** (una liquidación histórica se recalcula con la escala de su período, nunca con la vigente).
- **Migración:** backfill desde los textos actuales (un convenio y sus categorías por valor distinto) → FK `convenio_cct_id` + `categoria_cct_id` en `empleados` y `empleado_contratos`; retiro del texto libre en el paso final (mismo patrón que el mapeo de canales §1).
- **Integración Contratos (RRHH):** el contrato hereda convenio/categoría del legajo; al asignar o modificar el básico se valida contra la escala vigente de la categoría (alerta o bloqueo configurable); la liquidación sugiere el básico de la escala del período en vez de copiar el del legajo.
- **Integración Proyectos:** el presupuesto de un proyecto puede costear sus horas de trabajo con la tarifa de la categoría CCT (costo laboral por hora según convenio/categoría), y el expediente del proyecto referencia el convenio aplicable.
- **Integración Archivos:** el texto homologado de cada convenio se guarda como **archivo** (módulo de Archivos, ver §5) vinculado al convenio y versionado por vigencia; desde la ficha del convenio se abre en el visor.
- **UI:** CRUD de convenios dentro de RRHH (lista + ficha con categorías y archivo adjunto); legajo y contrato eligen convenio/categoría con el widget relacional del motor de vistas (sin texto libre).

### Criterios de aceptación
- No quedan campos de texto `convenio_cct`/`categoria_laboral` en empleados ni contratos (solo FK).
- Liquidar un período pasado usa la escala CCT de ese período aunque el convenio haya cambiado después.
- Todo convenio tiene su texto homologado accesible desde Archivos; tests de backfill, validación de escala y liquidación histórica en verde.

---

## 5. Vistas de Archivos: Lista, Mosaicos y Detalle

Hoy `/proyectos/archivos` ofrece únicamente una tabla (con filtros por categoría/entidad/búsqueda y visor modal). Se suman los modos de visualización como parte de la definición de vista por entidad (§3), con selector de modo y estado en la URL (`?view=lista|mosaico|detalle`):

- **Lista:** la tabla actual (nombre, categoría, entidad, fecha, tamaño, acciones) — se conserva como modo por defecto en pantallas densas.
- **Mosaicos:** grilla de tarjetas con miniatura o ícono por tipo (imagen, PDF, resto), nombre, categoría, fecha y entidad; selección múltiple para fusionar PDFs y acciones masivas; densidad de grilla configurable.
- **Detalle:** ficha del archivo con metadatos completos, visor integrado a pantalla completa, entidades vinculadas, historial/versiones si aplica y acciones (descargar, renombrar, mover de carpeta, convertir/fusionar PDF, enviar a firma).
- **Persistencia:** modo elegido recordado por usuario (localStorage + URL) y reutilización de estos tres modos en cualquier solapa de adjuntos de una ficha (contacto, proyecto, convenio CCT §4).

### Criterios de aceptación
- El selector Lista/Mosaicos/Detalle funciona con el mismo datasource y filtros (sin recargar ni perder la búsqueda).
- El Detalle abre el visor actual sin salir de Archivos y vuelve conservando modo y filtros.
- `auditRules` y suite en verde; sin librerías nuevas (miniaturas desde el visor/PDF ya existentes).

---

## 6. Asistente de Ajustes de Stock y Carga Inicial

### Alcance técnico
- Canalizar toda carga de stock inicial y ajuste manual mediante `OperacionStockService.createOperacionStock({ tipo: 'ajuste', ... })` + confirmación inmediata opcional.
- Exigir `lote_id` cuando `producto_plantillas.requiere_lote = 1` (o permitir resolución/creación de lote desde el asistente).
- Exigir `motivo` obligatorio para trazabilidad en `operaciones_stock.motivo` y `movimientos_stock`.

### Criterios de aceptación
- Cero escrituras directas sobre `stock_quants` o `productos.stock`.
- Acceso directo desde Existencias (`/inventario`) y Productos (`/productos`).

---

## 7. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 8. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 9. Portal de terceros (decisión de producto)

Hoy solo hay descarga directa de PDF. Un portal público (comprobantes, aprobación de presupuestos) reutilizaría el mecanismo de token de `/firmar/:token`. Pendiente de decisión de alcance y permisos antes de implementar.
