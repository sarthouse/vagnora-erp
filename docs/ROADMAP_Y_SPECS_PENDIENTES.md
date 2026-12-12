# Roadmap y Especificaciones Técnicas Pendientes — Vanguard Production

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> **Nota de auditoría:** Funcionalidades que figuraban como pendientes en documentación anterior —como el **asiento automático de CMV** (`entrega_venta.confirmada:cmv`) y la **sincronización bidireccional WooCommerce / Mercado Libre**— ya se encuentran implementadas y cubiertas en `src/services/domainEvents.js` y `tests/`.


> Lo ya completado se registra en [COMPLETADOS.md](COMPLETADOS.md); este documento conserva solo trabajo pendiente o parcial (las secciones cerradas quedan como puntero para no renumerar referencias).

---

## 1. Reservas Reales de Stock y Cálculo de Disponible / Próximo — [COMPLETADO]

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 2. Asistente de Ajustes de Stock y Carga Inicial

### Alcance técnico
- Canalizar toda carga de stock inicial y ajuste manual mediante `OperacionStockService.createOperacionStock({ tipo: 'ajuste', ... })` + confirmación inmediata opcional.
- Exigir `lote_id` cuando `producto_plantillas.requiere_lote = 1` (o permitir resolución/creación de lote desde el asistente).
- Exigir `motivo` obligatorio para trazabilidad en `operaciones_stock.motivo` y `movimientos_stock`.

### Criterios de aceptación
- Cero escrituras directas sobre `stock_quants` o `productos.stock`.
- Acceso directo desde Existencias (`/inventario`) y Productos (`/productos`).

---

## 3. Paginación Server-Side para Tablas de Alto Volumen — [COMPLETADO]

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 4. Homologación ARCA / AFIP en Producción — [COMPLETADO EN MOCKS / PENDIENTE CERT REAL]

### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 5. Tareas Contextuales (`referencia_tipo` / `referencia_id`) — [COMPLETADO]

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 6. Deuda Técnica Arquitectónica (POO + Frontend SSOT)

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 7. Módulo Opcional de Reclutamiento (RRHH)

### Alcance técnico
- **Puestos / Búsquedas abiertas (`puestos_trabajo`):** cargo, sector/taller, cantidad de vacantes, descripción, requisitos y estado (`Abierta`, `Pausada`, `Cerrada`).
- **Pipeline Kanban de Postulantes (`postulantes`):** etapas configurables (*Postulación Inicial*, *Preselección*, *Entrevista*, *Propuesta*, *Contratado*, *Descartado*), fuente (LinkedIn, referido, portal), puntuación, notas de entrevista, CV adjunto y motivo de rechazo.
- **Conversión 1-clic a Empleado:** acción **"Contratar"** desde postulante en etapa final que crea automáticamente su registro en `empleados` y su contrato inicial en `empleado_contratos`.

---

## 8. ACL de API declarativa por módulo (`ACL_RULES` → manifiesto de cada módulo) — [COMPLETADO]

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

## 9. Módulo de Proyectos, Productividad, Documentos y Contratos — [COMPLETADO]

> Completado — detalle en [COMPLETADOS.md](COMPLETADOS.md).

### Pendiente de decisión
- **Portales para terceros:** hoy solo hay descarga directa de PDF. Un portal público (comprobantes, aprobación de presupuestos) reutilizaría el mecanismo de token de `/firmar/:token`.

---

## 10. Integraciones WooCommerce / Mercado Libre — Multi-tienda y robustez (PENDIENTE / PARCIAL)

> Lo ya aplicado (P0 ítems 3–5, P1, P2, P3 ítems 20–21 y Lotes A/B) está en [COMPLETADOS.md](COMPLETADOS.md). Queda pendiente:

### P0 — Correctitud (pendiente)
2. **Modelo de mapeo producto↔tienda:** definir tabla de vínculos o IDs por tienda; agregar `tienda_id` a export/import/sync (`syncPreciosWoo`, `exportarProductoAWoo`, importar productos/publicaciones, sync stock/precios). Hoy `productos.woo_id`, `producto_plantillas.woo_id`, `productos.meli_item_id/meli_variation_id` son escalares. **Diseño acordado:** tabla `vinculos_producto_tienda` (`empresa_id, canal ('woo'|'meli'), tienda_id, producto_id, item_id, variation_id, sku_override, activo`; `UNIQUE(empresa, canal, tienda, producto)` + `UNIQUE(empresa, canal, tienda, item, variation)`), backfill desde los escalares actuales y espejos vinculados; resolución de sync/import por vínculo de la tienda en curso (fallback legacy escalar), y retiro de escalares al final. Pasos: (1) tabla + backfill, (2) resolver/sync por vínculo con tests multi-tienda, (3) deprecar escalares.


- **Decisiones acordadas 2026-12-12:** diario **interno por defecto** en canales (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (la UI hoy deshabilita el diario al editar; una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

---

## 11. Números Seriales por Unidad — [PENDIENTE DE DISEÑO]

Hoy no existe concepto de serie: un producto serializable se emula con lotes unitarios (sin unicidad ni estados por unidad). Diseño acordado para cuando se implemente:

- **Flag** `requiere_serial` en la plantilla (análogo a `requiere_lote`) y tabla `stock_seriales`: `empresa_id, producto_id, lote_id (nullable), codigo (UNIQUE por empresa+producto), estado ('en_stock' | 'reservado' | 'vendido' | 'devuelto' | 'anulado'), ubicacion_id, costo_unitario, fecha_alta` y referencia al ingreso.
- **Recepción:** captura de series (carga masiva/escaneo, una por unidad); **entrega:** selección obligatoria de series disponibles de esa ubicación/lote (sin serie válida no confirma, igual que `requiere_lote`); **devoluciones (NC):** reingreso de las series de la venta origen.
- El quant sigue llevando cantidad por lote; las series son el detalle por unidad dentro del lote (un serializable puede operar con lotes unitarios o mezclar).
- **Trazabilidad/garantía:** tabla `venta_linea_seriales` (línea de venta ↔ serie vendida) para responder “qué serie se llevó este cliente” y calcular vencimiento de garantía desde la fecha de venta.
- Fuera de alcance inicial: RFID y códigos QR propios (la etiqueta con la serie se puede generar con el módulo de etiquetas existente).

