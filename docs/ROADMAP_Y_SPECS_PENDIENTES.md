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

## 2. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 3. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 4. Correo — expansión del dominio (`base-correo`)

El correo ya existe como dominio propio de la capa base (**no** como app desactivable: de él dependen el recupero de contraseña, los adjuntos persistidos y los avisos internos; la conexión SMTP sigue en `base-config`). Estado actual: plantillas con variables, firmas (predeterminada por empresa), envío a contactos o email suelto, adjuntos desde Archivos o nuevos, registro `Enviado`/`Fallido` con reintento manual programado (1 h → 6 h → 24 h) y pantalla en *Configuración → Correo* (permiso `sistema.mail`).

Expansiones posibles, por prioridad:

1. **Reintento automático:** worker interno que procese los `mail_envios` pendientes vencidos al arrancar y periódicamente (con `runWithDatabase` por base, como los workers salientes de canales), con tope de intentos antes de marcar el envío como fallido definitivo y avisar. Hoy el reintento es manual desde la pantalla.
2. **Envíos automáticos por evento:** binding plantilla↔evento de dominio (venta confirmada al cliente, etapa terminada al taller, vencimientos AFIP/de stock) con opt-in por plantilla y variables del evento; el registro de envío es el mismo y auditable.
3. **Campañas a segmentos:** envío a una lista de contactos (clientes/proveedores/talleres por categoría/tipo) con variables por destinatario, un registro por persona, respeto a `acepta_marketing` y progreso visible; sin tracking de aperturas.
4. **Adjuntos generados al vuelo:** PDF de venta/compra/orden adjunto sin persistirlo antes como adjunto (buffer directo al MIME), además de los archivos ya guardados en el servidor.
5. **Firma y remitente por usuario:** firma personal del usuario logueado con prioridad sobre la predeterminada de la empresa, y remitente (`from`) elegible por envío cuando el SMTP lo permite.
6. **Bandeja de entrada (IMAP) — solo si se pide:** lectura de respuestas y rebotes con un cliente IMAP propio sin dependencias; esfuerzo mayor y superficie nueva, queda como decisión separada.

---

## 5. Paquetes por proveedor y múltiplo de compra — [PENDIENTE DE IMPLEMENTAR]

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

