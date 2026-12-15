# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente, en orden de prioridad.



## 1. Integraciones WooCommerce / Mercado Libre — Modelo de mapeo producto↔tienda (ex §10 P0 #2) — [PASOS 1–2 HECHOS, PENDIENTE PASO 3]

- **Modelo de mapeo producto↔tienda:** definir tabla de vínculos o IDs por tienda; agregar `tienda_id` a export/import/sync (`syncPreciosWoo`, `exportarProductoAWoo`, importar productos/publicaciones, sync stock/precios). Hoy `productos.woo_id`, `producto_plantillas.woo_id`, `productos.meli_item_id/meli_variation_id` son escalares. **Diseño acordado:** tabla `vinculos_producto_tienda` (`empresa_id, canal ('woo'|'meli'), tienda_id, producto_id, item_id, variation_id, sku_override, activo`; `UNIQUE(empresa, canal, tienda, producto)` + `UNIQUE(empresa, canal, tienda, item, variation)`), backfill desde los escalares actuales y espejos vinculados; resolución de sync/import por vínculo de la tienda en curso (fallback legacy escalar), y retiro de escalares al final. Pasos: (1) tabla + backfill, (2) resolver/sync por vínculo con tests multi-tienda, (3) deprecar escalares.
- **Decisiones vigentes (canales):** diario **interno por defecto** (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

### Criterios de aceptación
- Una misma página de catálogo puede estar vinculada a publicaciones distintas por tienda/canal y el sync de stock/precios resuelve por la tienda en curso. ✅ Paso 2: `resolverVinculoPorItem/PorProducto` en `ProductoService`; Woo y MeLi resuelven por vínculo de la tienda en curso (fallback escalar) y lo escriben al importar/publicar/vincular (`tests/mapeoProductos.test.js`).
- Backfill sin pérdida: vínculos creados desde los escalares y espejos ya vinculados; tests multi-tienda en verde. ✅ Paso 1 (`backfillVinculosProductoTienda`).
- Al cierre del paso 3 no quedan referencias a los escalares `woo_id`/`meli_item_id`/`meli_variation_id`. ⏳ Pendiente: retirar escalares de modelos/servicios/UI una vez que el sync ya no los necesite como fallback.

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

## 3. Estándar único de vistas declarativas por metadata en todos los módulos

**Estándar:** toda vista se define por **metadata declarativa** (campos, dominios de búsqueda, modos, agrupamientos y acciones) que consume un único motor (`mountEntityView` sobre los motores de tabla/ficha/hoja). La vista aporta solo metadata + datasource + callbacks de dominio; nunca HTML de página. Ya está implementado parcialmente (esquema de ficha con widgets relacionales, piloto Contactos con modos/datasource/URL) y pasa a ser **la norma para toda pantalla nueva y la meta de migración de las existentes** (regla en `DEVELOPMENT_RULES.md` §16).

- **Metadata única de campos:** una sola lista de campos por entidad alimenta columnas de lista, campos de ficha, filtros y buscador (hoy lista y formulario redeclaran campos en varias vistas: esa duplicación es lo que esta migración elimina). Los campos personalizados se integran a esa misma lista.
- **Dominios declarativos:** búsqueda y filtros salen de la metadata (campos buscables/filtrables + opciones), no de código por vista.
- **Modos declarados:** cada entidad lista qué modos ofrece (lista, kanban, calendario, gráfico, hoja, mosaicos) y el motor los monta con el selector de modo y estado en la URL. Alta y edición no son modos: son la ruta de detalle (`/<entidad>/nuevo`, `/<entidad>/:id`), como en todo el ERP.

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
- Fases de migración: (0) metadata única de campos por entidad (lista=ficha=filtros desde una sola fuente), (a) datos maestros simples, (b) documentos con líneas (maestro–detalle), (c) multimodo kanban/calendario/gráficos, (d) unificar los tres sistemas de formulario en el render de campos del motor (con condicionales `showIf/requiredIf/readonlyIf`) y regla en `auditRules` que exija metadata declarativa + motor único en toda vista nueva (excepto login/firma pública/POS).

### Criterios de aceptación
- Ninguna vista `*View.js` arma su `<div class="page-header">` a mano ni redeclara campos fuera de la metadata de su entidad: monta con `mountEntityView` (ficha interna vía `mountViewSchema`).
- Lista, ficha, filtros y buscador de una misma entidad comparten la misma definición de campos (etiquetas y tipos idénticos en los tres lugares).
- Cambiar modo/filtros no pierde el estado (URL) ni rompe atrás/adelante del navegador.
- `auditRules.mjs` con 0 errores y suite completa en verde por cada fase.

---

## 4. CCT como modelo definido, integrado con Proyectos, Contratos y Archivos

> **Avance:** fases 1–5 implementadas según [`PLAN_CCT.md`](PLAN_CCT.md) (modelo, backfill, servicio, Nómina/LSD, Archivos y presupuestos/facturación de horas de Proyectos con tarifa CCT). Solo queda abierto el retiro del texto libre (fase 6).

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

> **Avance:** Lista y Mosaicos implementados en `/proyectos/archivos` (selector con persistencia en URL `?view=mosaico` + localStorage, título descargable y columna “Adjunto a” con enlace a la entidad dueña). Queda abierto el modo Detalle como pantalla propia y reutilizar los modos en las solapas de adjuntos de cada ficha.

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

## 6. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 7. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 8. Portal de terceros (decisión de producto)

Hoy solo hay descarga directa de PDF. Un portal público (comprobantes, aprobación de presupuestos) reutilizaría el mecanismo de token de `/firmar/:token`. Pendiente de decisión de alcance y permisos antes de implementar.

---

## 9. Tesorería y Contabilidad — profundización de flujos existentes

Los flujos centrales están correctos y completos en estructura: cobros/pagos con máquina de estados y contra-asiento al anular, líneas mixtas, retenciones/cargos, cheques con ciclo completo (incluido rechazo con gastos), imputaciones con anticipos y NC disponibles, estado de cuenta por contacto con aging y cuadre contable vs. operativo, flujo histórico en base caja y proyectado (ventas/compras pendientes, cheques, liberaciones MP, proyecciones manuales), conciliación de extractos con match automático básico y cierres de ejercicio que bloquean asientos predatados. Faltantes de profundidad, por prioridad:

1. **Auto-imputación de anticipos:** al confirmar una venta/compra, imputar automáticamente anticipos (cobros/pagos sin aplicar) y NC disponibles del contacto, FIFO por fecha — hoy es manual desde el estado de cuenta. Al anular la factura, la imputación se revierte sola.
2. **Conciliación bancaria con scoring:** el auto-match actual es monto ±0.01 y fecha ≤3 días. Sumar referencia/número y concepto del extracto como factores, tolerancia por cuenta, y sugerencias rankeadas (sin conciliar) para los pendientes sin match exacto; permitir conciliación parcial.
3. **Pantalla de cartera/cobranza:** el aging ya se calcula en el cuadre de cuentas corrientes; falta la vista accionable por contacto (vencidas, días de mora, promesa de pago) con acceso directo a registrar el cobro/pago desde cada deuda.
4. **Proyecciones recurrentes:** generación automática periódica de eventos del flujo proyectado (sueldos, impuestos, servicios) en vez de carga manual; hoy solo entran por proyección manual.
5. **Cortes mensuales y centros de costo:** bloqueo de asientos por período mensual (hoy solo cierre de ejercicio) y análisis por centro de costo/segmento en el plan de cuentas (campo + reportes), con presupuesto contable anual como fase siguiente.
6. **Cuenta de tesorería por cuenta de Mercado Pago, cerrada desde la integración:** `mp_config.cuenta_tesoreria_id` ya existe y se usa en cobro, gasto, extracto y factura mensual. Falta: alta de la billetera desde la configuración de MP con nombre, tipo `billetera` y cuenta contable elegida; validación al guardar (cuenta activa, tipo billetera, misma empresa) y filtro del selector; subcuenta transitoria de comisiones por cada cuenta MP bajo `1.1.09` para que la factura de una cuenta no cancele comisiones de otra; desambiguar el uso de `5.2.10` entre comisiones de canales y publicidad.
7. **Mayor por cuenta de tesorería:** `asiento_lineas.cuenta_id` ya registra la cuenta de tesorería de cada línea, así que el mayor por cuenta se puede filtrar y exportar sin PDFs separados de cobros, pagos y movimientos.
8. **Cheques: tipos y chequera propia:** hoy cubiertos tercero/propio, común/diferido y e-cheq con ciclo completo. Falta registrar cruzado y no a la orden como atributos del valor, y el talonario propio por cuenta (rango de números, correlatividad, anulación de números y alerta de cheques por vencer ya emitidos).

### Criterios de aceptación
- Cada ítem con test de regresión del flujo (imputación automática reversible, scoring sin falsos positivos sobre el match exacto actual, aging cuadrado contra el cuadre existente).
- Ítems 6 y 7 con tests de regresión: cobro MP exige billetera vinculada válida y cancela solo su propia subcuenta transitoria; mayor por cuenta de tesorería cuadrado contra el saldo de la cuenta.
- Ningún cambio altera los saldos históricos: los ajustes son aditivos y reversibles vía anulación.

---

---

## 10. Correo — expansión del dominio (`base-correo`)

El correo ya existe como dominio propio de la capa base (**no** como app desactivable: de él dependen el recupero de contraseña, los adjuntos persistidos y los avisos internos; la conexión SMTP sigue en `base-config`). Estado actual: plantillas con variables, firmas (predeterminada por empresa), envío a contactos o email suelto, adjuntos desde Archivos o nuevos, registro `Enviado`/`Fallido` con reintento manual programado (1 h → 6 h → 24 h) y pantalla en *Configuración → Correo* (permiso `sistema.mail`).

Expansiones posibles, por prioridad:

1. **Reintento automático:** worker interno que procese los `mail_envios` pendientes vencidos al arrancar y periódicamente (con `runWithDatabase` por base, como los workers salientes de canales), con tope de intentos antes de marcar el envío como fallido definitivo y avisar. Hoy el reintento es manual desde la pantalla.
2. **Envíos automáticos por evento:** binding plantilla↔evento de dominio (venta confirmada al cliente, etapa terminada al taller, vencimientos AFIP/de stock) con opt-in por plantilla y variables del evento; el registro de envío es el mismo y auditable.
3. **Campañas a segmentos:** envío a una lista de contactos (clientes/proveedores/talleres por categoría/tipo) con variables por destinatario, un registro por persona, respeto a `acepta_marketing` y progreso visible; sin tracking de aperturas.
4. **Adjuntos generados al vuelo:** PDF de venta/compra/orden adjunto sin persistirlo antes como adjunto (buffer directo al MIME), además de los archivos ya guardados en el servidor.
5. **Firma y remitente por usuario:** firma personal del usuario logueado con prioridad sobre la predeterminada de la empresa, y remitente (`from`) elegible por envío cuando el SMTP lo permite.
6. **Bandeja de entrada (IMAP) — solo si se pide:** lectura de respuestas y rebotes con un cliente IMAP propio sin dependencias; esfuerzo mayor y superficie nueva, queda como decisión separada.

---

## 11. Paquetes por proveedor y múltiplo de compra — [PENDIENTE DE IMPLEMENTAR]

Hoy `producto_proveedores` ya resuelve precio por escalas de `cantidad_minima` y guarda `multiplo_compra`, y las pantallas de Compras y Órdenes de Compra normalizan la cantidad al elegir el producto. El backend no valida nada, no hay presentación en paquetes y la ficha de plantilla no expone la columna de múltiplo.

Alcance decidido:

1. **Paquete por proveedor, con varias presentaciones:** tabla hija de la tarifa de proveedor con denominación (caja, rollo, pack), cantidad de unidades base por paquete y precio cargado **por paquete**. La tarifa sigue resolviendo por escalas; el precio por unidad de la línea se deriva del precio por paquete.
2. **Snapshot en la línea:** cantidad por paquete, factor aplicado, precio de tarifa y referencia a la presentación quedan guardados en `compra_lineas` y `orden_compra_lineas`.
3. **Normalización silenciosa en backend:** al crear, editar y confirmar compras y órdenes de compra, la cantidad se ajusta al mínimo y al múltiplo de la tarifa aplicable sin error, igual que hoy hace la pantalla. Quedan exentas las notas de crédito, las compras internas de taller/facón y los comprobantes recibidos de AFIP, que no cargan productos.
4. **Recepción y costo:** al recibir, el stock ingresa en unidades base usando el factor del snapshot de la línea, y el último costo del producto se calcula por unidad base.
5. **Generadores automáticos:** MRP y venta con faltante dejan de mirar solo `productos.minimo_compra` y pasan a resolver mínimo, múltiplo y presentación contra la tarifa del proveedor.
6. **Pantallas:** columna de múltiplo y presentaciones en la ficha de plantilla; re-resolución de precio, mínimo y múltiplo al cambiar el proveedor o la cantidad en Compras y Órdenes de Compra, con hidratación en borradores guardados.
7. **Extensión a ventas y operaciones, desactivable:** la misma presentación puede usarse al vender y al mover stock, pero como opción de configuración apagable por empresa. Apagada, el sistema se comporta como hoy.

### Criterios de aceptación
- Tarifa con dos presentaciones (por ejemplo caja de 12 y caja de 24) resuelve precio por unidad correcto para cada una y la línea guarda su snapshot.
- Compra y orden de compra creadas por API con cantidad fuera de múltiplo quedan normalizadas en silencio; la nota de crédito conserva la cantidad original.
- Recepción de paquetes ingresa stock en unidades base y el costo unitario en el producto no se contamina con el precio por paquete.
- Con la opción de ventas apagada, vender y operar stock no cambia ningún comportamiento actual.

---

## 12. Motor PDF declarativo y rutas `/pdf` unificadas — [PENDIENTE DE IMPLEMENTAR]

### Diagnóstico

Hoy imprimir funciona por tres caminos incompatibles según el documento: rutas GET por id bajo `/api/print` (venta y compra), endpoints POST que reciben el documento armado en pantalla (`venta-pdf`, `tesoreria-pdf`, `orden-compra-pdf`, `presupuesto-pdf`, `orden-pdf`, `remito-pdf`, reportes), y rutas GET sueltas fuera de `/api/print` (recetas, liquidación, contratos, documentos, certificado de retención). Encima, cada generador dibuja con coordenadas absolutas y cursores propios, con los errores repetidos de solapamiento, pisos desparejos entre documentos y pies que invaden el contenido. La solución tiene dos patas inseparables: una sola regla de rutas y un solo constructor declarativo de documentos sobre el renderer actual, sin dependencias nuevas.

### Principio 1 — Toda ruta lleva la identidad del objeto en el path

Todo lo que se imprime es un objeto del sistema con id, o un reporte sobre un objeto con id, o un reporte de período. No hay cuarta categoría:

- **Documentos-entidad:** el PDF es el documento guardado. Ruta: `GET /api/print/{recurso}/:id/pdf`. El servidor lee la fila de la DB y arma el documento; el frontend solo abre la ruta en pestaña nueva.
- **Reportes sobre una entidad:** el PDF es la vista imprimible de un objeto. Ruta: `GET /api/print/{reporte}/:{entidadId}/pdf` más la query de filtros secundarios. El libro mayor es de una cuenta, la cuenta corriente es de un contacto, los códigos internos son de una hoja: en los tres casos el id de la entidad va en el path y las fechas quedan en la query.
- **Reportes de período o de conjunto:** no existe una fila que los represente, porque no son objetos guardados sino el resultado de una consulta sobre un rango o sobre todo el stock. Inventarles un id de fila por generación no les da identidad: el mismo balance de diciembre pedido dos veces es el mismo reporte. Su identidad canónica es el período, y la ruta es `GET /api/print/{reporte}/pdf?periodo=AAAA-MM`. La URL con la query es reproducible y compartible: dos aperturas de la misma URL son el mismo documento. Si en el futuro se quiere auditar cada emisión (quién imprimió qué balance y cuándo), eso es una función separada —un registro de emisiones— y no se acopla a la generación del PDF.

El borrador sin guardar no se imprime hasta guardar: venta, compra y orden ya persisten borrador con id, así que la ruta por id sirve para borrador y confirmado por igual y la pantalla pide guardar primero si todavía no hay id.

### Mapa completo de rutas

| Hoy | Destino |
|---|---|
| `POST /api/print/venta-pdf` | `GET /api/print/venta/:id/pdf` (ya existe; migrar el servicio) |
| `POST /api/print/compra-pdf` | `GET /api/print/compra/:id/pdf` (ya existe; migrar el servicio) |
| `POST /api/print/orden-compra-pdf` | `GET /api/print/orden-compra/:id/pdf` |
| `POST /api/print/tesoreria-pdf` | `GET /api/print/cobro/:id/pdf` y `/api/print/pago/:id/pdf` |
| `POST /api/print/remito-pdf` | `GET /api/print/remito/:operacionId/pdf` (el remito nace de la operación de stock) |
| `POST /api/print/presupuesto-pdf` | `GET /api/print/presupuesto/:id/pdf` |
| `POST /api/print/orden-pdf` | `GET /api/print/orden-produccion/:id/pdf` |
| sin PDF | `GET /api/print/pedido/:id/pdf` (nuevo) |
| `GET /api/recetas/:id/pdf` | `GET /api/print/receta/:id/pdf` |
| `GET /api/nomina/liquidaciones/:id/pdf` y `recibos-pdf` | `GET /api/print/liquidacion/:id/pdf` con `?recibo_id=` opcional |
| `GET /api/contratos/:id/pdf` | `GET /api/print/contrato/:id/pdf` |
| `GET /api/proyecto-documentos/:id/pdf` | `GET /api/print/documento/:id/pdf` |
| `GET /api/tesoreria/pagos/:pagoId/retencion/:retId/pdf` | `GET /api/print/certificado-retencion/:retId/pdf` |
| `POST /api/print/libro-mayor-pdf` | `GET /api/print/libro-mayor/:cuentaId/pdf?desde=&hasta=` |
| `POST /api/print/cuenta-corriente-pdf` | `GET /api/print/cuenta-corriente/:contactoId/pdf?desde=&hasta=` |
| `POST /api/print/codigos-interno` | `GET /api/print/codigos-interno/:hojaId/pdf` |
| `POST /api/print/balance-pdf` | `GET /api/print/balance/pdf?periodo=AAAA-MM` |
| `POST /api/print/estado-resultados-pdf` | `GET /api/print/estado-resultados/pdf?periodo=AAAA-MM` |
| `POST /api/print/existencias-pdf` | `GET /api/print/existencias/pdf` con los filtros actuales por query |

El spool de etiquetas térmicas queda fuera de la regla: no es un documento, es una cola de impresión inmediata.

### Principio 2 — Un solo constructor declarativo

Cada servicio deja de dibujar y pasa a devolver el documento como datos puros:

```js
{
  formato: 'A4' | 'A5' | 'ticket80' | 'ticket58',
  copias: ['ORIGINAL'],
  encabezado: { tipo: 'fiscal', titulo, numero, fecha, extraLineas } // letra/código/leyenda resueltos por el helper único: oficial con CAE o X/099
             | { tipo: 'empresa' } | null,
  contraparte: { rotulo, nombre, datos: [...] },
  bloques: [
    { tipo: 'tabla', columnas: [{ clave, label, ancho, align, formato, total }], filas },
    { tipo: 'texto', texto, size, bold, color },
    { tipo: 'seccion', titulo, lineas: [{ label, valor }] },
    { tipo: 'totales', lineas: [{ label, monto }], total: { label, monto } },
    { tipo: 'notaFiscal', cae, vencimiento, qr, cai },
    { tipo: 'firmas', izquierda, derecha },
  ],
  codigoBarras: 'V2038449379587-0001-00000022-20261215', // payload único buscable, o formato AFIP cuando hay CAE
  anulado: false, // el renderer lo estampa al final del documento según el estado actual del registro
}
```

El renderer (`core/print/declarativo.js`) aplica la plantilla de página: banda de copias, encabezado compartido, **zona de contenido con piso reservado** para totales, firmas y código de barras, y pie sellado centrado fuera de esa zona. Cada bloque devuelve la nueva `y` según su alto real y la paginación corta entre renglones repitiendo el encabezado de tabla: pisar el bloque siguiente o el pie es imposible por construcción, y todos los documentos cierran en la misma zona inferior. El constructor de bajo nivel (`pdfBuilder.js`, milímetros) queda como renderer de primitivas; no se suma ninguna dependencia.

### Código de barras declarativo

El código de barras es un campo más del documento (`codigoBarras`), declarado por el servicio y renderizado por el motor siempre en la zona reservada del pie, con el payload legible debajo. Ningún servicio dibuja barras a mano ni puede invadir el bloque siguiente.

- **Documentos numerados que circulan o se escanean** (venta, ticket, nota de pedido, presupuesto de venta, compra, cobro, pago y pedido): payload único y buscable compuesto por el motor desde el encabezado —prefijo de tipo (`V`, `C`, `K`, `P`, `D`), CUIT emisor (en la compra, el CUIT del proveedor emisor del comprobante), punto de venta, número y fecha— en Code128. El texto legible bajo las barras es el payload completo, no solo el número: lo que se lee es lo que se escanea.
- **Venta fiscal con CAE:** el payload es el formato AFIP de código de barras (CUIT, fecha, punto de venta, tipo, número, importe, moneda, CAE y vencimiento, con dígito verificador), que convive con el QR fiscal del bloque `notaFiscal`. Sin CAE, la venta usa el payload único interno.
- **Sin código de barras:** orden de compra, remito (sus códigos escaneables son los de las líneas, para recepción ítem por ítem), presupuesto MRP, orden de producción, receta, liquidación y recibo de haberes, contrato, documento de proyecto, certificado de retención y todos los reportes de consulta. Las etiquetas de códigos internos son el contenido en sí, no un campo del documento.
- **Escaneo:** el watcher global reconoce los tres formatos —payload único `V/C/K/P/D`, formato AFIP de comprobantes y el EAN legado `779/780`— y resuelve al documento por número y fecha. Los códigos viejos impresos siguen funcionando.

### Nomenclatura única de tablas de ítems

En toda tabla de ítems o movimientos de stock, las columnas son siempre estas, en este orden, con estos rótulos exactos:

1. **Código** — el código del artículo o producto (SKU / código interno). Reemplaza al correlativo «Ítem» que hoy ocupa la primera columna del remito (01, 02, 03…), que no identifica nada. Nunca se deriva del lote.
2. **Descripción** — nombre del producto más variante o detalle libre de la línea.
3. **Lote** — exclusivamente el código de lote. Reemplaza al actual «Lote / Código», que mezcla dos conceptos en una celda. Si la línea no lleva lote, la celda va vacía con guion.
4. **Cantidad** y **U.M.** — siempre separadas.
5. **Precio u.** y **Subtotal** — solo en documentos con valuación (venta, compra, orden de compra, presupuesto, ticket). Los documentos logísticos internos (remito, orden de producción, pedido) no llevan precios.

El título comercial de la venta interna confirmada sin fiscalizar es solo **NOTA DE PEDIDO** (hoy «NOTA DE PEDIDO / VENTA»): una identidad propia, separada de la factura y del comprobante de venta fiscal. El presupuesto de venta conserva su título PRESUPUESTO.

### Matriz de documentos: encabezado, bloques y firmas

El encabezado es siempre el fiscal compartido (o el de empresa cuando el documento no es comprobante numerado). `firmas` indica si el documento prueba recepción, conformidad o un acto legal y por lo tanto lleva el bloque de firmas.

| Documento | Encabezado | Contraparte | Bloques principales | Firmas | Código de barras |
|---|---|---|---|---|---|
| Venta (A4/A5) | Fiscal según reglas de abajo | Cliente: nombre, documento, condición IVA, domicilio | Tabla Código, Descripción, Lote si aplica, Cantidad, U.M., Precio u., Subtotal; totales con discriminación según letra; nota fiscal | No | Sí, payload único |
| Ticket de venta 80/58 | Ticket según letra resuelta | Cliente simple | Cantidad x Descripción x Precio, totales, nota fiscal corta | No | Sí, payload corto |
| Nota de pedido | Fiscal X/099 | Cliente | Igual tabla y totales que la venta, sin discriminar IVA | No | Sí |
| Presupuesto de venta | Fiscal X/099, título PRESUPUESTO | Cliente | Igual que nota de pedido, con validez de la oferta si se carga | No | Sí |
| Compra | Fiscal según reglas de abajo | Proveedor: nombre, CUIT, condición IVA, domicilio | Tabla igual a venta; totales neto, IVA discriminado solo si la letra lo permite; sección con número de remito del proveedor y condición o plazo de pago | No | Sí, con CUIT del proveedor |
| Orden de compra | Fiscal X/099 | Proveedor: nombre, CUIT, teléfono y email | Tabla Código, Descripción, Cantidad, U.M., Precio u., Subtotal; total estimado; entrega estimada y estado en la sección del proveedor | Sí: proveedor y recepción | No |
| Remito | Fiscal: R con CAI vigente o X/099 | Cliente o proveedor según sentido, con origen y destino (nombre y dirección si la ubicación la tiene) | Tabla Código, Descripción, Lote, Cantidad, U.M.; sección de comprobante, motivo, origen y destino; sección de transporte cuando hay datos: transportista, patente, bultos y código de seguimiento | Sí: recibí conforme (firma, aclaración, DNI, fecha) | Sí: payload unificado `S<CUIT>-<número>-<fecha>` para escanear el remito al recibir |
| Cobro | Fiscal X/099 | Cliente / pagador | Tabla Cuenta, Medio, Referencia, Importe; con medio cheque se discriminan banco emisor, número y vencimiento; sección de retenciones sufridas si hay; total bruto | Sí: recibí conforme y firma autorizada | Sí |
| Pago | Fiscal X/099 | Proveedor / beneficiario | Igual que el cobro, espejado, con detalle de cheque si aplica; compra asociada si aplica | Sí: recibí conforme y firma autorizada | Sí |
| Presupuesto MRP (insumos) | Fiscal X/099, título PRESUPUESTO TÉCNICO | Proveedor por fila, no contraparte única | Tabla Código, Insumo, Categoría, Proveedor, Precio unit., A comprar, Subtotal; totales | No | No |
| Pedido a taller o depósito | Fiscal X/099 | Taller o depósito destino | Encabezado con número de pedido, solicitante, fecha necesaria y destino; tabla Código, Producto, Lote sugerido, Cantidad requerida, U.M., Cantidad entregada, Estado | Sí: solicitante y entrega | Sí |
| Orden de producción | Fiscal X/099 | Cliente de la orden si aplica | Encabezado con cliente y fecha prometida; curva de variantes a producir con tela por variante; hoja de ruta (etapa, taller, fechas estimadas, avance, estado); insumos requeridos (código, insumo, categoría, cantidad requerida, stock actual); control de taller | Sí: responsable y conformidad de taller | No |
| Receta / ficha técnica | Empresa (sin letra fiscal: es una ficha técnica interna, no un comprobante numerado) | Producto y variante | Especificaciones y notas técnicas; secuencia de etapas y procesos (orden, etapa, taller, plazo, costo si se expone); lista de insumos (código, insumo, etapa, variantes, cantidad, UDM, costo, subtotal); desglose de costos por variante | No | No |
| Liquidación de sueldos | Empresa | Empleados en tabla | Resumen por empleado ordenado por legajo y nombre (agrupable por sector o categoría): legajo, nombre, bruto, descuentos, neto, costo empleador | No (reporte de consulta) | No |
| Recibo de haberes | Recibo de haberes Ley 20.744 (formato propio, no fiscal) | Empleador y empleado | Composición salarial detallada, neto a percibir, costo total empleador | Sí: empleado y empleador | No |
| Contrato | Empresa | Partes | Contenido redactado del contrato | Sí: partes | No |
| Documento de proyecto | Empresa | Proyecto y responsable | Contenido redactado | No, salvo que la plantilla del documento incluya firmas | No |
| Certificado de retención | Certificado impositivo (formato propio, no fiscal) | Agente de retención y sujeto retenido (con domicilio) | Datos del certificado (número en formato de constancia, fecha, régimen); tabla Impuesto, Jurisdicción, Cód. régimen, Base imponible, Alícuota, Importe retenido | No: es constancia emitida por el sistema | No |
| Balance de sumas y saldos | Empresa, título del reporte | — | Tabla Código, Cuenta, Debe, Haber, Saldo deudor, Saldo acreedor; totales por columna | No | No |
| Libro mayor | Empresa, título del reporte y cuenta | Cuenta contable del reporte | Fecha, Asiento (con enlace interno en pantalla), Concepto, Debe, Haber, Saldo acumulado | No | No |
| Estado de resultados | Empresa, título del reporte | — | Código, Cuenta, Monto agrupado en ingresos y egresos; resultado neto del período destacado | No | No |
| Cuenta corriente | Empresa, título del reporte | Contacto: nombre, documento, domicilio y contacto | Fecha, Comprobante, Concepto, Debe, Haber, Saldo acumulado | No | No |
| Existencias | Empresa, título del reporte | — | Código, Producto, Lote, Ubicación, Stock, U.M., Costo unitario, Valorizado | No | No |
| Códigos internos | Sin encabezado de comprobante: hoja de etiquetas | — | Grilla de etiquetas con código de barras EAN, SKU y nombre por producto | No | El propio contenido |

Regla general de firmas: llevan firma los documentos que prueban una recepción o un acto entre partes (remito, cobro, pago, orden de compra, orden de producción en su control de taller, pedido en su entrega, recibo de haberes y contrato). No llevan los comprobantes fiscales ni comerciales unilaterales (venta, compra, nota de pedido, presupuestos), las fichas técnicas (receta) ni ningún reporte de consulta.

### Reglas fiscales y tipos de comprobantes

La letra, el código y la leyenda se resuelven en un solo helper compartido por venta, compra, remito y ticket. Nunca por servicio.

- **Comprobante fiscal electrónico (con CAE vigente):** letra oficial según el tipo —A, B, C, M o E—, código AFIP por clase (factura, nota de débito, nota de crédito: A 001/002/003, B 006/007/008, C 011/012/013, M 051/052/053, E 019/020/021), leyenda «COMPROBANTE FISCAL». El bloque `notaFiscal` renderiza CAE, vencimiento y QR AFIP (solo en ventas emitidas por el sistema; en compras recibidas se muestran CAE y vencimiento del proveedor, sin regenerar QR).
- **Discriminación de IVA:** solo con letra A o M (responsable inscripto emisor o receptor facturando a responsable). Con B, C o E, los totales no discriminan neto e IVA: el total las incluye y la leyenda de régimen que ya existe se mantiene. En compras recibidas rige la misma regla según la letra del comprobante del proveedor.
- **CAI (resguardo manual):** solo ventas con CAI vigente cargado. La letra sigue la regla de mapeo de tipos, pero el bloque muestra CAI y vencimiento en lugar de CAE, con la constancia de resguardo manual, y no lleva QR.
- **No fiscal (todo lo demás):** sin CAE ni CAI vigente, o tipo interno (INT), borrador, presupuesto, nota de pedido, remito interno, orden de compra, cobro, pago y todo documento de producción. Siempre letra **X**, código **099** y leyenda **«DOCUMENTO NO VÁLIDO COMO FACTURA»**, sin QR, sin CAE y sin discriminación de IVA en los totales (los impuestos de una nota de pedido se muestran como detalle informativo, no como crédito o débito fiscal).
- **Remito:** letra **R** con CAI vigente y código de remito; sin CAI, X/099. Nunca una letra de factura.
- **Presupuesto y nota de pedido de venta:** nunca llevan letra oficial. La nota de pedido es la venta interna confirmada sin emitir factura; el presupuesto es la propuesta comercial previa, con su validez si se cargó. Ambos X/099.
- **Ticket:** aplica exactamente la misma resolución de letra que la hoja de venta de esa venta (fiscal con CAE, o X interno); solo cambia el formato y el payload corto del código de barras.

### Impacto en reportes y trazabilidad

- **Existencias:** la separación Código/Lote se refleja tal cual: Código es el SKU del producto y Lote es el lote del quant valorizado. Ningún reporte vuelve a mezclarlos en una celda. La valorización por costo de lote no cambia.
- **Libro mayor:** no usa códigos de producto. El impacto ya quedó resuelto del lado contable: cada cuenta de tesorería lleva su subcuenta propia y el mayor filtra por cuenta del plan, así que el dinero de cada banco o billetera se lee en su subcuenta sin mezclar.
- **Cuenta corriente:** sin impacto. Es por contacto y sus columnas no llevan artículos.
- **Trazabilidad de stock:** el remito y la orden de producción son las dos caras del mismo movimiento y deben leerse en espejo: el remito muestra Código y Lote efectivos de cada línea de la operación (origen y destino), y la orden muestra el Código del insumo con la cantidad requerida contra el stock actual como plan. El lote realmente consumido o recibido en un taller no está en la orden: está en el remito de envío y recepción de esa etapa. Por eso el pedido lleva Lote sugerido y el remito lleva el lote efectivo: el plan sugiere por FEFO, el movimiento concrete es el que queda en el remito y en los quants.
- **Datos:** las líneas de operación, remito y orden ya guardan producto y lote por separado; el código de producto se resuelve por el SKU vigente al imprimir. En líneas históricas sin producto, la columna Código va con guion y nunca se completa desde el lote.

### Decisiones cerradas en la revisión

**Fuente de datos del PDF: snapshot congelado al confirmar**

- El PDF se genera siempre on the fly desde la DB, pero los documentos confirmados leen sus datos históricos congelados, nunca los maestros vivos: si el cliente cambia de domicilio o el precio se actualiza, la reimpresión de una venta confirmada muestra lo que se emitió.
- Cada documento que se confirma guarda un `snapshot_json` con todos los campos que imprime: emisor (razón social, fantasía, CUIT, IIBB, inicio de actividades, domicilio, condición frente al IVA, teléfono, email), contraparte (nombre, documento, condición, domicilio, teléfono, email), líneas completas (código, descripción, lote, cantidad, UDM, precio, subtotal e impuestos por línea), totales ya calculados, datos fiscales (letra, código, punto de venta, número, CAE o CAI con vencimientos) y condiciones propias (plazo de pago, transporte, detalle de cheque).
- El snapshot se escribe una sola vez en la transición a confirmado (venta, compra, cobro, pago, operación de stock del remito, pedido al entregar, orden al cerrar, liquidación al cerrar) y nunca se actualiza. El borrador sin confirmar imprime desde los datos vivos, por eso se guarda antes de imprimir.
- Documentos históricos confirmados sin snapshot: la migración de cada fase puebla el `snapshot_json` desde los datos actuales al momento del deploy; en adelante queda congelado.
- **ANULADO es dinámico:** no forma parte del snapshot. Si el estado actual del registro es anulado o revertido, el renderer estampa ANULADO al final del documento, después de todos los bloques. Una reversión posterior se refleja en la próxima impresión sin tocar el snapshot.

**Información adoptada por documento**

- Remito: datos de transporte en la operación de stock (transportista, patente, bultos y código de seguimiento del transportista), impresos en su sección cuando existen. Origen y destino muestran nombre y dirección cuando la ubicación la tiene.
- Orden de compra: teléfono y email del proveedor en la contraparte.
- Compra: número de remito del proveedor y condición o plazo de pago como sección propia.
- Cobro y pago con cheque: discriminación del cheque (banco emisor, número, vencimiento) en la tabla.
- Pedido: se modela como objeto con número, solicitante, fecha necesaria y destino antes de su PDF.
- Orden de producción: cliente y fecha prometida en el encabezado, tela por variante en la curva.
- Receta: rendimiento o cantidad base, merma y marca de versión vigente en especificaciones.
- Liquidación: orden por legajo y nombre, agrupación opcional por sector o categoría.
- Certificado de retención: número con formato de constancia y domicilio del sujeto.
- Reportes: moneda ARS en esta unificación (la venta en moneda extranjera y la letra E se resuelven en el borde técnico de abajo); órdenes por defecto: existencias por producto y lote, libro mayor cronológico, balance por código de cuenta.

**Reglas transversales adoptadas**

- Copias: ORIGINAL/DUPLICADO/TRIPLICADO solo en documentos papel de intercambio (remito y recibos); el resto siempre ORIGINAL.
- Bordes técnicos según lo propuesto: la nota de crédito y débito referencia al comprobante original desde el bloque fiscal; la moneda extranjera se refleja en totales y en el código AFIP; los bloques no partibles y el encabezado repetido son comportamiento del renderer; guion uniforme para toda celda sin dato; el ticket conserva su plantilla propia de ancho fijo dentro del mismo constructor.
- Con CAE, el código de barras de la venta es el formato AFIP; el QR fiscal convive en el bloque de nota fiscal.

### Firmas electrónicas operativas (decidido e implementado: sí, selectivo)

La infraestructura ya existe y quedó diseñada para esto: tabla `documento_firmas` con tipos firmables `operacion_stock`, `venta` y `liquidacion_recibo`, firma interna con reautenticación, trazo en canvas para firma presencial y enlace externo por token para terceros, con hash SHA-256 del documento y sello HMAC (Ley 25.506 art. 5).

- **Alcance v1:** remitos de recepción y entrega (operaciones de stock) y recibos de sueldo. Esos son los documentos donde una contraparte o el propio receptor firma conformidad sobre algo que ya quedó congelado.
- **Fuera de alcance:** operaciones internas entre depósitos propios (ajustes y traslados: ya alcanza la auditoría con usuario), reportes de consulta, orden de compra (su aceptación por el proveedor llega con el portal de terceros) y producción interna.
- **Captura:** interna con reautenticación para el encargado que recibe en depósito; trazo en pantalla para el receptor presente (cliente o transportista en el mostrador); enlace externo cuando el receptor no está presente. La firma no bloquea la confirmación de la operación: se estampa después, y el PDF impreso antes de firmar sale con el bloque de firma manuscrita, y después de firmar con la constancia electrónica en su lugar.
- **Hash sobre el snapshot:** para `operacion_stock`, `venta` y `liquidacion_recibo` el hash se calcula sobre el `snapshot_json` congelado (no sobre un resumen de cabecera), de modo que la firma queda atada a líneas, cantidades, lote y totales exactos. Si el snapshot cambia, el hash no verifica: esa es la propiedad que se busca.
- **Valor legal:** es firma electrónica simple en los términos del art. 5 de la Ley 25.506 (valor probatorio apreciado por el juez), no firma digital certificada del art. 2. No requiere certificados de los firmantes, que en recepciones de terceros no existen en la práctica.

### Decisiones menores abiertas (no bloquean la Fase 1)

- Homologación: propuesta por defecto, extender la marca de entorno de pruebas a todo comprobante fiscal electrónico, no solo a la venta.
- Nombre de archivo: convención única `{Recurso}_{numero}.pdf` derivada del documento, sin depender de la letra que mande la pantalla (hoy cobro y pago componen el nombre desde el payload).
- Permisos y base activa: cada ruta nueva se declara en los manifiestos con el permiso de lectura del módulo dueño, y la URL de pestaña nueva propaga el parámetro de base cuando la sesión lo usa.
- Correo: mantener los generadores como funciones puras de datos a PDF, reutilizables para adjuntar el documento a un envío sin pasar por la ruta HTTP.

### Fases de migración

1. **Primitivas y plantilla (hecha):** renderer declarativo en `core/print/declarative.js` (encabezados fiscal y de empresa, contraparte, tabla con encabezado repetido y totales, texto, sección, totales, nota fiscal con QR, firmas, ANULADO dinámico al final y código de barras en zona reservada), helper único de letra fiscal, y tests de no solapamiento y paginación en `tests/pdfDeclarativo.test.js`. Ningún servicio migrado todavía.
2. **Piloto Tesorería (hecho):** cobro y pago imprimen desde `GET /api/print/cobro/:id/pdf` y `/api/print/pago/:id/pdf` con el servicio convertido a spec declarativo (`tesoreria/print/cobroPagoDeclarativo.js`), snapshot congelado al confirmar y relleno perezoso en la primera impresión de históricos. El endpoint POST anterior queda en dual-run sin uso en frontend hasta su retiro en la Fase 8.
3. **Compras:** orden de compra con ruta nueva; compra migrada al declarativo.
4. **Ventas (hecha):** hoja A4/A5 y ticket80/58 migrados al declarativo sobre `GET /api/print/venta/:id/pdf` (con `?formato=`), snapshot congelado al confirmar/entregar con relleno perezoso, títulos NOTA DE PEDIDO y PRESUPUESTO con X/099, letra oficial solo con CAE/CAI y QR fiscal en la nota fiscal. El POST `venta-pdf` queda en dual-run sin uso en frontend hasta la Fase 8.
5. **Producción (hecha):** presupuesto, pedido (PDF nuevo), orden de producción y receta migrados al declarativo por sus rutas GET `/api/print/{presupuesto,pedido,orden-produccion,receta}/:id/pdf`; la orden congela snapshot al pasar a En Proceso (relleno perezoso al imprimir); presupuesto, pedido y receta imprimen desde sus datos vivos. Los POST duales quedan sin uso en frontend hasta la Fase 8.
6. **Resto de documentos (hecha):** remito por operación (`/api/print/remito/:id/pdf`, snapshot al confirmar la operación y sección de transporte con patente, bultos y seguimiento), liquidación y recibos de sueldo (snapshot al confirmar la liquidación), contrato y documento de proyecto (contenido almacenado y firmas electrónicas) y certificado de retención por sus rutas `/api/print/...`. El movimiento suelto de kardex conserva el POST legado hasta la Fase 8.
7. **Reportes (hecha):** libro mayor (`/api/print/libro-mayor/:cuentaId/pdf`) y cuenta corriente (`/api/print/cuenta-corriente/:contactoId/pdf`) con id de entidad en el path; balance, estado de resultados, existencias y códigos internos por período o filtros en la query, todos generados en el servidor desde los servicios de datos.
8. **Retiro (hecho):** eliminados los endpoints POST `*-pdf`, las rutas GET duplicadas fuera de `/api/print`, el motor de formulario POST del frontend (`openPdfFromEndpoint`/`downloadPdfFromEndpoint`) y los 16 servicios imperativos migrados, con sus exports en los barrels de módulo. El frontend queda con una sola función que abre rutas en pestaña nueva. `BasePrintDocument` y `PdfTheme` quedan porque el spool de etiquetas todavía los usa; `reportLayout` se retiró por huérfano.

### Criterios de aceptación

- Ningún PDF se genera desde un payload armado en pantalla: toda ruta lee de la DB por id, o de filtros canónicos por query en los reportes de período.
- Ningún bloque se pisa con el siguiente, con el código de barras ni con el pie, en documentos con datos límite de cada generador migrado (tests por servicio sobre el stream generado).
- Misma salida fiscal y comercial que hoy: letra, código, leyenda, QR/CAE, totales y códigos buscables, con paridad de contenido verificada por extracción de texto del PDF.
- Todos los documentos cierran en la misma zona inferior de la hoja, con el pie centrado visible y sin recortes.

### Decisiones tomadas y abiertas

- Tomadas: una regla de rutas con el id siempre en el path salvo reportes de período; borrador guardado antes de imprimir; remito por operación de stock origen; certificado por id de retención.
- Abierta: si alguna vez se quiere auditar cada emisión de reportes (quién imprimió qué balance), se suma un registro de emisiones como función separada, sin acoplar un id artificial a la generación.

---

## 13. Secuencias y numeración unificadas — [FASES 1 Y 2 HECHAS, FALTAN FASES 3 A 5]

Plan completo en [`docs/PLAN_SECUENCIAS.md`](PLAN_SECUENCIAS.md). Hoy el próximo número sale de un máximo de tres fuentes (escaneo de máximos en la tabla, `siguiente_numero` de la fila y campos legados de la empresa) y conviven códigos legados por letra (`venta_b`, `nc_compra`…) con los códigos por tipo AFIP (`cbte:FA-B`…), más filas globales congeladas que se ven duplicadas en configuración. El objetivo: un código canónico por documento, una sola fila por (empresa, código, punto de venta) como única fuente, avance atómico dentro de la transacción de guardado, remito y operación de stock en una sola serie, y retiro de los alias legados con migración que nunca repite un número ya emitido. Las Fases 1 y 2 ya resuelven el código canónico con alias legados, avanzan con UPDATE atómico sin tocar datos y pasan el código explícito en cada flujo; quedan la Fase 3 de consolidación de datos, la Fase 4 de retiro de fallbacks y la Fase 5 de pantallas.
