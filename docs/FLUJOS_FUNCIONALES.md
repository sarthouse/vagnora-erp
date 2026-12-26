# Flujos Funcionales y Máquinas de Estado — Vagnora ERP

> Referencia funcional de los circuitos operativos end-to-end, transiciones declarativas (`src/core/stateMachine.js`) y eventos de dominio (`src/modules/domainEvents.js`).

---

## 1. Ciclo de Producción (MES)

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef proceso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef salida fill:#d9efe1,stroke:#2e7d4f,color:#123524
    REC["Receta<br/>insumos + etapas"]:::entrada --> PED["Pedido<br/>demanda + insumos"]:::entrada
    PED -->|"Lanzar OP"| OP["Orden de producción"]:::proceso
    OP -->|"Stock por etapa"| RT["Remito al taller<br/>DEP-CENTRAL → TALLER"]:::proceso
    OP -->|"Faltante"| OC["OC borrador<br/>por proveedor"]:::proceso
    OP --> ET["Etapa completada<br/>stock consumido"]:::proceso
    ET -->|"Consumo"| CONS["Entrega confirmada<br/>a VIRT-PROD"]:::salida
    ET -->|"Merma"| MERM["Ajuste confirmado<br/>a VIRT-AJUSTE"]:::salida
    ET -->|"Taller"| CINT["Compra interna<br/>+ asiento"]:::salida
    ET -->|"Todas listas"| CIERRE["Ingreso a PROD-TERM<br/>neto de mermas"]:::salida
```

### Máquinas de Estado (`ORDEN_SM` y `ETAPA_SM`)

```mermaid
stateDiagram-v2
    direction TB
    state "Borrador" as Borrador
    state "Planificada" as Planificada
    state "En Proceso" as EnProceso
    state "Completada" as Completada
    state "Cancelada" as Cancelada
    [*] --> Borrador
    Borrador --> Planificada
    Borrador --> EnProceso
    Borrador --> Completada
    Borrador --> Cancelada
    Planificada --> EnProceso
    Planificada --> Completada
    Planificada --> Cancelada
    EnProceso --> Completada
    EnProceso --> Cancelada
    Completada --> [*]
    Cancelada --> [*]
```

```mermaid
stateDiagram-v2
    direction TB
    state "Pendiente" as Pendiente
    state "En Proceso" as EnProceso
    state "Terminada" as Terminada
    state "Completada" as Completada
    [*] --> Pendiente
    Pendiente --> EnProceso
    Pendiente --> Terminada : aviso del taller
    Pendiente --> Completada
    EnProceso --> Terminada : aviso del taller
    EnProceso --> Completada
    EnProceso --> Pendiente
    Terminada --> Completada : recepción conforme
    Terminada --> EnProceso : vuelve al taller
    Completada --> [*] : inmutable si stock consumido
```

### Producción a facón (etapas tercerizadas)

- **Ubicación automática por taller:** cada contacto taller tiene su ubicación interna `TALLER-<contacto_id>` (se crea sola al asignarlo a una etapa). El stock en taller sigue siendo stock de la empresa, segregado por ubicación. `TALLER-EXT` queda como genérica legacy para etapas sin taller.
- **Envío de insumos por Operaciones:** al crear la orden se planifica un remito `remito_taller` en Borrador **por etapa con taller** (`DEP-CENTRAL → TALLER-<id>`, vinculado con `orden_etapa_id`); el botón “Enviar insumos” de la etapa lo confirma y mueve el stock. Los insumos de etapas sin taller conservan el remito genérico legacy.
- **Tarifa del taller:** `taller_tarifas` (taller × etapa/receta-etapa o genérica, con vigencia). Al crear la orden, la tarifa vigente se guarda como snapshot en `orden_etapas.tarifa_unidad`; al completar, el costo real por defecto es `tarifa × cantidad producida` y se imputa como compra interna. Sin acuerdo, se usa el `costo_unidad` de la etapa de origen.
- **Aviso y recepción:** el taller (portal `/produccion/taller`, permiso `produccion.taller`, solo sus etapas) avisa `Terminada` con cantidad presentada/merma; eso emite `orden.etapa_terminada` y crea la tarea de recepción. La recepción interna (`Terminada → Completada`) fija aceptada/rechazada, consume el stock (primero desde la ubicación del taller, respetando los lotes enviados) e imputa el costo.
- **Devolución de remanente:** traslado confirmado `TALLER-<id> → DEP-CENTRAL` vinculado a la etapa, con validación de saldo físico en la ubicación del taller. El saldo en taller por etapa es: enviado − consumido − devuelto.
- **Eventos:** `orden.etapa_terminada`, `orden.etapa_completada` (crea la tarea de la etapa siguiente) y `orden.completada`, también como webhooks salientes.

---

## 2. Ciclo de Inventario y Trazabilidad Física

Principio rector: **el stock no se edita; se mueve**. Toda variación pasa por `operaciones_stock` y deja registro inmutable en `movimientos_stock`, actualizando `stock_quants` por ubicación y lote.

### Ubicaciones, Lotes y Reservas
- **Físicas (`interna` / `dedicada`):** `DEP-CENTRAL`, `TALLER-EXT` (genérica legacy), `TALLER-<contacto_id>` (una por taller), `PROD-TERM` (suman en `v_producto_stock.stock_fisico`).
- **Virtuales (`virtual`):** `VIRT-PROV` (origen compras), `VIRT-CLI` (destino ventas), `VIRT-PROD` (consumo en producción), `VIRT-AJUSTE` (ajustes y mermas).
- **Unicidad de quants y lotes:** `stock_quants` garantiza unicidad por `(producto_id, ubicacion_id, COALESCE(lote_id, 0), lote)` (`idx_quants_prod_ubic_lote_uniq`). Los lotes registran `fecha_vencimiento` y, cuando `requiere_lote = 1`, `confirmarOperacionStock` exige lote válido y verifica saldo suficiente (`cantidad >= reqQty`) por lote y ubicación de origen antes de confirmar salidas (`entrega`, `remito_taller`, `traslado`).
- **Reservas reales (`cantidad_reservada`):** las salidas en `Borrador` y consumos pendientes de OP actualizan `stock_quants.cantidad_reservada` (`reconciliarReservasStock`), exponiendo **Físico**, **Reservado**, **Disponible** (`Físico - Reservado`) y **Próximo** en `/inventario` y `/inventario/flujo-stock`.

### Tipos y Máquina de Estados (`OP_STOCK_SM`)

Tipos de operación (`operaciones_stock.tipo`): `recepcion`, `entrega`, `remito_taller`, `traslado`, `ajuste` (las rutas legacy `/entregas`, `/remitos` y `/traslados` redirigen a `/operaciones-stock?tipo=...`). Si la confirmación es parcial, genera automáticamente un **backorder** en `Borrador` por el remanente.

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Borrador : no mueve quants
    Borrador --> Confirmado : mueve stock + CMV
    Confirmado --> Anulado : contra-movimiento
    Anulado --> [*]
```

---

## 3. Ciclo Comercial y Fiscal (Compras, Órdenes de Compra y Ventas)

### Compras (`COMPRA_SM`) y Órdenes de Compra (`OC_SM`)

```mermaid
stateDiagram-v2
    direction TB
    state "Borrador" as Borrador
    state "Enviada" as Enviada
    state "Recibida parcial" as RecibidaParcial
    state "Facturada" as Facturada
    state "Cancelada" as Cancelada
    [*] --> Borrador
    Borrador --> Enviada
    Borrador --> Facturada : convertir a compra
    Borrador --> Cancelada
    Enviada --> RecibidaParcial
    Enviada --> Facturada
    Enviada --> Cancelada
    RecibidaParcial --> Facturada
    RecibidaParcial --> Cancelada
    Facturada --> [*]
    Cancelada --> [*]
```

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Borrador
    Borrador --> Confirmado : recepción + asiento + costo
    Confirmado --> Anulada : revierte asiento y stock
    Anulada --> [*]
```

### Ventas (`VENTA_SM`) e Integración ARCA / AFIP

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Presupuesto
    Presupuesto --> Borrador
    Presupuesto --> Confirmada : entrega borrador + abastecimiento + asiento
    Presupuesto --> Entregada : entrega confirmada + asiento + CMV
    Presupuesto --> Anulada
    Borrador --> Presupuesto
    Borrador --> Confirmada
    Borrador --> Entregada
    Borrador --> Anulada
    Confirmada --> Entregada : confirma entregas pendientes + CMV
    Confirmada --> Anulada : revierte asiento y operaciones
    Entregada --> Anulada
    Anulada --> [*]
```

- **Prohibición de borrado físico:** una venta `Confirmada`/`Entregada`/`Anulada` o compra `Confirmado`/`Anulada` no puede eliminarse (`DELETE`); debe anularse o emitirse una **Nota de Crédito** vinculada.
- **Presupuestos comerciales:** una Venta en estado `Borrador` / `Presupuesto` actúa como presupuesto comercial (con PDF propio en `ventaPdfService.js`) y puede generarse directamente desde un Pedido de Producción (`+ Crear Venta`).
- **Notas de Crédito y Débito dedicadas (`/ventas/notas-credito`, `/ventas/notas-debito`, `/compras/notas-credito`, `/compras/notas-debito`):**
  - El alta manual de Ventas y Compras se restringe a `clase_documento = 'factura'` filtrado por responsabilidad fiscal Emisor × Receptor (`resolveLetraFiscalClient`), con secuencias independientes por `code` (`tipos_comprobante` en `/config/comprobantes`).
  - Las Notas de Crédito y Débito exigen `comprobante_origen_id` (factura confirmada del mismo contacto), heredan la letra fiscal (`NC-A/B/C`, `NCE-A/B/C`, `ND-A/B/C`, `NCX/NDX`) y registran `cbte_asoc`.
  - El flag explícito `revierte_stock` (activado por defecto en `devolucion_mercaderia` y desactivado en `bonificacion_descuento` / `error_facturacion` / Notas de Débito) define si al confirmar se genera operación inversa de inventario y CMV; en toda NC confirmada se imputa automáticamente contra el saldo pendiente de la factura origen.
- **ARCA / AFIP:** `fiscalRules.js` valida la letra Emisor × Receptor; `afipService.js` gestiona certificados, tokens WSAA en caché, solicitud de CAE (`WSFEv1`), Padrón A5 y constatación (`WSCDC`), archivando XML en `afip_xml_logs`.

---

## 4. Ciclo Financiero y Contable

### Cobros (`COBRO_SM`), Pagos (`PAGO_SM`), Nómina (`NOMINA_SM`) y Activos Fijos (`ACTIVO_SM`)

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Borrador
    Borrador --> Confirmado : asiento + imputaciones + saldo
    Confirmado --> Anulado : contra-asiento e imputaciones
    Anulado --> [*]
```

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Borrador
    Borrador --> Confirmada : asiento por sector
    Confirmada --> Anulada : contra-asiento
    Anulada --> [*]
```

```mermaid
stateDiagram-v2
    direction TB
    state "Activo" as Activo
    state "Amortizado" as Amortizado
    state "Dado de baja" as DadoDeBaja
    [*] --> Activo
    Activo --> Amortizado : vida útil completa
    Activo --> Activo : revalúo
    Activo --> DadoDeBaja : baja o baja por venta
    Amortizado --> Activo : revalúo positivo
    Amortizado --> DadoDeBaja : baja
    DadoDeBaja --> [*]
```

### Cartera de Cheques (`ChequeService`)

Cheques de terceros:

```mermaid
stateDiagram-v2
    direction TB
    state "En cartera" as EnCartera
    state "Depositado" as Depositado
    state "Endosado" as Endosado
    state "Acreditado" as Acreditado
    state "Rechazado" as Rechazado
    [*] --> EnCartera : cobro con cheque de tercero
    EnCartera --> Depositado : depósito en banco
    EnCartera --> Endosado : pago por endoso
    Depositado --> Acreditado : acreditación bancaria
    Depositado --> Rechazado : rechazo bancario
    Endosado --> Rechazado : rechazo en proveedor
```

Cheques propios diferidos:

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Emitido : pago con cheque propio
    Emitido --> Debitado : débito en cuenta
    Emitido --> Rechazado : anulación o rechazo
```

- **Pagos impositivos (VEP):** un VEP se carga como **Pago** de Tesorería (con o sin proveedor) guardando `numero_vep`, `periodo_impuesto` (AAAA-MM), `jurisdiccion_codigo` (01…24 del registro SSOT; en convenio multilateral y tributos provinciales/municipales va un pago por jurisdicción) y, para monotributo, el desglose `impuesto integrado + jubilación + obra social` validado contra el total. El asiento cancela la cuenta elegida: gasto si es el tributo propio del período, o la pasiva a depositar (ej. `2.1.03`) si deposita retenciones ya devengadas. El sistema registra el volante generado en ARCA/banco; no lo genera.
- **Centro de costo en pagos directos:** el pago sin compra guarda `centro_costo` y su línea de contrapartida lo lleva al asiento, así el gasto operativo directo entra al **real del presupuesto por centro de costo** igual que el devengado por documento. La categoría del pago se autocompleta desde la cuenta elegida para no divergir del plan.
- **Recurrentes → flujo:** la plantilla recurrente devenga (borrador mensual revisable) y espeja una proyección de flujo de caja vinculada (`flujo_proyecciones.plantilla_recurrente_id`): mismo monto y frecuencia mensual; editar/desactivar la plantilla sincroniza el espejo sin duplicarlo.
- **Monotributista como consumidor final:** si la cuenta de IVA destino está inactiva (plantilla monotributo), el generador de asientos absorbe el IVA no computable en el gasto (compra) o en el ingreso (venta) en vez de fallar; la retención sufrida no computable reduce la CxC. Con cuentas activas (Responsable Inscripto) el circuito es el clásico discriminado.
- **Indicadores de ciclo:** `IndicadoresService` calcula DSO/DPO/DIO y rotaciones sobre saldos promedio del mayor e inventario valorizado del subdiario (mismo criterio de signo/costo que el chequeo stock-vs-mayor), y el ciclo de conversión de caja (= DIO + DSO − DPO); se exponen en Flujo de Caja para la ventana de 90 días.
- **Contabilidad:** `AsientoService` exige partida doble (`SUM(debe) === SUM(haber)`), respeta cierres de ejercicio (`cierres_ejercicio`) y soporta diferencia de cambio en `imputaciones` N-a-N y conciliación bancaria (`extracto_movimientos`). Cada asiento se consulta en su pantalla de detalle `/contabilidad/asientos/:id`, montada con el motor de detalle estándar (solapa de Líneas y lateral Actividad y tareas, modelo auditado), enlazada desde el Libro Diario y desde el cobro o pago en Tesorería.
- **Tipos de cuenta de tesorería canónicos:** `cuentas.tipo` acepta solo los siete valores del SSOT (`efectivo`, `caja`, `banco`, `billetera`, `cheque`, `digital`, `otro`) con enum en el modelo y validación en alta y edición; una migración idempotente normaliza históricos fuera del set al arrancar. El tipo define métodos de pago permitidos por cuenta y el fallback de diario y plan. El diario se resuelve por tipo de operación (ventas, compras, caja, banco, general), no por cuenta: la cuenta concreta se distingue por su subcuenta del plan. Al crear una cuenta de tesorería sin plan elegido se crea su subcuenta imputable bajo `1.1.01` o `1.1.02` según el tipo, y los asientos de cobros, pagos y cancelación de la factura mensual de Mercado Pago propagan ese plan en la línea de tesorería. Todos los PDF salen del constructor declarativo (`core/print/declarative.js`) por rutas GET `/api/print/{recurso}/:id/pdf` que abren en pestaña nueva, sin blob ni visor; los reportes de período usan la misma terminación `/pdf` con filtros por query. Los documentos confirmados (venta, compra, cobro, pago, orden de compra al enviarse y orden de producción al entrar en proceso) se imprimen desde el `snapshot_json` congelado al confirmar, y la marca ANULADO se evalúa con el estado actual del registro. Los endpoints POST anteriores quedan en dual-run sin uso en el frontend hasta su retiro por fases.

### Cobranza sistemática (`CobranzaService`, §34)

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef aviso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef registro fill:#d9efe1,stroke:#2e7d4f,color:#123524
    classDef espera fill:#efdef9,stroke:#7c3fa0,color:#33104d
    CAR["Cartera vencida<br/>getCartera por antigüedad"]:::entrada --> ESC{"Escalón por mora máxima"}
    ESC -->|1 a 6 días| R1["Primer aviso"]:::aviso
    ESC -->|7 a 29 días| R2["Segundo aviso"]:::aviso
    ESC -->|30+ días| R3["Aviso final"]:::aviso
    R1 --> CAN{"Canal<br/>SMS opt-in y/o email"}
    R2 --> CAN
    R3 --> CAN
    CAN -->|sin canal configurado| LOG["Registro de gestión<br/>sin envío (degrada legible)"]:::registro
    CAN -->|con canal| ENV["Envío al cliente"]:::aviso
    ENV --> PRO{"¿Promesa de pago vigente?"}
    PRO -->|sí| PAUSA["Pausa hasta la fecha prometida"]:::espera
    PRO -->|no| LOG["cobranza_gestiones<br/>canal, fecha, resultado y escalón"]:::registro
    LOG --> PAGO{"¿Pagó o hubo promesa?"}
    PAGO -->|paga| FIN["Sin aviso nuevo<br/>en este escalón"]:::registro
    PAGO -->|promete| PAUSA
    PAGO -->|nada| ESC2["Sigue la mora:<br/>el escalón siguiente avisa una vez"]
```

- **Deduplicación por escalón:** una vez por escalón mientras dure la mora (si paga y vuelve a atrasarse, el contador de escalón se resetea). Sin canal configurado, la gestión queda registrada igual con resultado legible; nunca bloquea la operación.

---

## 5. Matriz de Impacto Documental y Catálogo de Eventos (`domainBus`)

### Matriz de Impacto

| Documento / Transición | Operación de Stock | Asiento Contable | Reversión / Borrado |
|---|---|---|---|
| **Orden de Producción (`createOrden`)** | `remito_taller` en Borrador (stock disp.) + OC Borrador (faltante) | Ninguno | `cancelarOrden` anula ops; `DELETE` solo si no tiene ops/compras confirmadas |
| **Etapa de OP (`→ Completada`)** | `entrega` confirmada (`DEP/TALLER → VIRT-PROD`) + `ajuste` merma | Compra `INT` (`Confirmado`) si tiene taller + costo real | Reapertura bloqueada si `stock_consumido = 1` |
| **OP (Cierre)** | `recepcion` confirmada (`PROD-TERM`) neta de mermas | Ninguno | Anulable vía operación de stock |
| **Compra (`Confirmado`)** | `recepcion` (`entrega` en NC) en Borrador o Confirmado | Asiento automático (`compra.confirmada:asiento`) | `anularCompra` revierte asiento y stock; `DELETE` prohibido en `Confirmado` |
| **Venta (`Confirmada` / `Entregada`)** | `entrega` (`recepcion` en NC) en Borrador (`Confirmada`) o Confirmado (`Entregada`) | Asiento automático + CMV al confirmar entrega | `Anulada` revierte asientos/stock; `DELETE` prohibido |
| **Operación de Stock (`Confirmado`)** | Actualiza `stock_quants` y escribe `movimientos_stock` | Asiento CMV si es `entrega` de `venta` | `anularOperacionStock` genera contra-movimiento + revierte CMV |
| **Cobro / Pago (`Confirmado`)** | Ninguna | Asiento automático + imputaciones + saldo cuenta | `anularCobro`/`anularPago` genera contra-asiento |
| **Cheques (transiciones)** | Ninguna | Asiento automático por transición + saldo cuenta | Rechazo / anulación |
| **Nómina (`Confirmada`)** | Ninguna | Asiento de devengamiento por sector | `anularLiquidacion` genera contra-asiento; `nomina_entradas_trabajo` liquidadas automáticamente |
| **RRHH (`CONTRATO_SM` / `LICENCIA_SM`)** | Sincroniza básico/puesto al activar `Vigente` | Ninguno | Valida no solapamiento de fechas y saldo LCT disponible al aprobar |
| **CRM (`OPORTUNIDAD_SM`)** | Alta en `crm_lista_espera_stock` si pierde por `Stock / Talle` | Encola aviso en `crm_outbox` al ingresar stock | Motivo de pérdida obligatorio; `Ganado` bloquea retrocesos |
| **Comisiones (`COMISION_SM`)** | Crea `nomina_entradas_trabajo` o `compras` al liquidar | Reversión negativa ante `nota_credito` | Idempotente por venta/plan/cobro; `Liquidada` inmutable |

### Catálogo de eventos

El catálogo completo de eventos de dominio (emisor, listener y efecto síncrono dentro del `SAVEPOINT`) es referencia única en [`SPECS_TECNICAS.md`](SPECS_TECNICAS.md#catálogo-de-eventos-de-dominio-domainbus). Acá queda solo la matriz de impacto operativo de la sección anterior.

## 6. Mercado Pago (extracto y pagos espejo)

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef proceso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef espejo fill:#d9efe1,stroke:#2e7d4f,color:#123524
    classDef salida fill:#efdef9,stroke:#7c3fa0,color:#33104d
    CFG["Configuración<br/>cuenta + corte histórico"]:::entrada --> EXT["Extracto del período<br/>CSV de liquidación"]:::proceso
    PAG["Pagos del período<br/>payments/search"]:::proceso --> MIR
    EXT --> CLAS["Clasificación por rubro"]:::proceso --> MIR["Espejos MP<br/>movimientos y pagos"]:::espejo
    MIR --> RES["Resumen por rubro<br/>ingresos · egresos · neto"]:::salida
```

- **Descarga del extracto:** `MercadoPagoService.importarExtracto({ dias | fecha_inicio, fecha_fin, dryRun })` replica el prototipo de `utils/mp-reportes`: solicita el `settlement_report`, espera la generación consultando el listado (con `sleepImpl` inyectable para tests sin red) y baja el CSV. El parseo autodetecta delimitador, limpia BOM, normaliza números argentinos y protege textos libres contra CSV Formula Injection (Regla 9).
- **Pagos espejo:** `importarPagos` pagina `/v1/payments/search` y desglosa los cargos reales (`charges_details`: comisión `%`/`flat`/`cards_spread`, costo de financiación, envío `shp_*` y retenciones `tax_withholding_*`/`digital_services`; `fee_details` legacy como respaldo) en `comision_mp`, `costo_cuotas`, `impuestos` y `costo_envio`, con neto recibido de `transaction_details.net_received_amount`. También se pueden importar los CSV ya generados (`extracto_crudo_*.csv` y `ordenes_mp_*.csv`) por `POST /importar-csv`.
- **Idempotencia, multi-cuenta y corte histórico (Regla 10):** cada empresa puede tener varias cuentas de Mercado Pago (`mp_config` con `es_default`, igual que las multi-tiendas de Woo/MeLi); los movimientos deduplican por `(cuenta_id, source_id, transaction_type, fecha, monto_neto)` y los pagos por `(cuenta_id, payment_id)`, de modo que el mismo pago en dos cuentas no colisiona. Los registros anteriores a `mp_config.fecha_corte_historico` de la cuenta quedan `es_historico = 1` y el modo `dryRun` valida sin escribir. Los tokens viven solo en `mp_config` (enmascarados en API/UI), nunca en `.env`.
- **Extracto mensual → conciliación (Fase 1):** el resumen de cuenta mensual descargado de la web (`YYYYMM.csv`, formato de `utils/resumen-cuenta`) se importa desde el módulo MP a `extracto_movimientos` de la cuenta de tesorería vinculada (`mp_config.cuenta_tesoreria_id`), reutilizando la conciliación bancaria de Contabilidad. El parser valida totales del encabezado, cadena de saldo parcial y continuidad de saldos entre meses, y deduplica por `(fecha, descripcion, referencia, monto, saldo_parcial)` para que reimportar el mismo mes no duplique líneas. Los espejos `mp_movimientos`/`mp_pagos` conservan el detalle bruto/comisiones; el extracto mensual aporta el neto liquidado y el saldo de la cuenta. Los espejos alimentan el resumen por rubro (`/api/mercadopago/resumen`); la creación de cobros desde pagos aprobados se describe en el punto siguiente.
- **Cobro desde el pago (matching + Tesorería):** cada pago aprobado sugiere venta por orden de Mercado Libre (`meli_ordenes.venta_id`), por `external_reference` = número de venta, o por monto/fecha; se vincula a mano o desde el modal *Cobrar*. Si la venta ya tiene cobro confirmado por el total (típico ML), el pago solo se vincula a ese cobro. Si es tienda propia, `crearCobroDesdePago` delega en `createCobro()` (Regla 10) con: neto a la cuenta de tesorería vinculada, percepciones `tax_withholding_*` como **retenciones sufridas** (`cobro_retenciones`, cuenta 1.1.05), comisiones+cuotas+envío a la **transitoria 1.1.09 «Comisiones MP a Rendir»** (se cancela contra la factura mensual de MP, cargada como compra de servicio) y servicios digitales como gasto 5.2.10 «Comisiones y costos de canales». La imputación a la venta es por el bruto (`total_bruto`). Con `mp_config.auto_crear_cobros`, la importación crea el cobro solo ante coincidencia exacta única. Los cobros con retenciones/cargos ahora son soportados por `CobrosService` (espejo de `PagosService`), con `total_bruto = neto + retenciones + cargos`. Las operaciones se clasifican por **sentido** (`mp_pagos.sentido`): se compara `collector`/`payer` contra el usuario MP de la cuenta (`usuario_mp_id`, capturado al importar vía `/users/me`) con respaldo por cargos de venta; los egresos (ej. Facebk/publicidad) quedan como gasto y **no** se cobran, no suman al PyL del canal ni a las liberaciones proyectadas.
- **Analítica por canal (Woo/MeLi/MP):** las tres integraciones exponen `GET /analytics` con la misma forma visual (KPI strip + alertas operativas + tablas): WooCommerce (facturación, ticket, top productos, provincias/cupones), Mercado Libre (`getMeliAnalytics`: facturación, comisiones `sale_fee`, envíos, top productos, provincias/logística, alertas sin cobro/sin venta/sin vincular) y Mercado Pago (`getMpAnalytics`: bruto/deducciones/neto de ingresos aprobados, gastos egresos aparte, por medio de pago, por rubro del extracto y serie diaria). El Dashboard global conserva la evolución y composición general; el detalle por canal vive en cada módulo. El cobro MP se vincula bidireccionalmente con la orden de MeLi (`meli_ordenes.cobro_id`) cuando la orden coincide por `order_id`/`external_reference`, y ambas configuraciones advierten si el cobro automático está activo en los dos canales a la vez. Los egresos MP (ej. Facebk) se registran como gasto con un Pago directo desde la billetera (`crearGastoDesdeOperacionMp`, plan según rubro — publicidad `5.2.10` se crea si falta) que luego concilia contra el extracto mensual como cualquier pago de la cuenta.
- **Detalle XLSX/CSV y enriquecimiento (Fase 2):** el reporte detallado de transacciones (`settlement_v2`/transacciones, headers en español o de API) se importa con un lector XLSX cero-dependencias (`mpXlsxReader.js`, ZIP+XML con `zlib`) y deduplica por `source|operación|origen|neto` prefiriendo el registro más rico; enriquece `mp_movimientos` con emisor, pagador, marca/tipo de medio, canal/plataforma y tipo de operación (crea el movimiento si no existe), sirviendo además de backfill histórico.
- **Factura mensual de servicios:** `cargarFacturaMensualServicio` carga la factura de Mercado Pago/Mercado Libre/envíos/publicidad/software como **Compra** confirmada al proveedor del servicio (gasto neto según concepto + IVA discriminado como crédito fiscal + percepciones opcionales) y la cancela con asiento manual: Debe Proveedores, Haber transitoria 1.1.09 por la porción de comisiones ya reconocida en los cobros y Haber cuenta MP por el resto (IVA/percepciones). Las constancias SIRTAC/IIBB se aplican después sobre `cobro_retenciones` con `cargarConstanciasSirtac` por jurisdicción y período.
- **Cierre mensual y matching agrupado (Fase 3):** cada extracto mensual importado persiste su resumen en `mp_resumenes_mensuales` (saldo inicial/créditos/débitos/final por cuenta y período); la vista Cierres mensuales lo compara contra el saldo contable de la cuenta vinculada al último día del período. `conciliarLiquidacionesAgrupadas` concilia líneas de liquidación del extracto contra la **suma de netos de pagos aprobados ya cobrados** liberados ese día.
- **PyL del canal y liberaciones en el flujo proyectado:** `resumenPylMp` resume el canal por período (bruto − comisión − financiación − envío − impuestos, con percepciones recuperables separadas de servicios digitales; se ve en la pestaña Pagos). `getFlujoProyectado` suma las liberaciones MP aprobadas **sin cobro** como eventos `Comprometido` por el neto en su fecha de liberación (reemplazando el evento genérico de la venta vinculada para no duplicar), y el Flujo de Caja muestra el detalle en «Liberaciones Mercado Pago próximas».

## Costos consolidados por canal (rentabilidad por producto)

- **Parámetros por canal** (`canal_costos_config`, pantalla *Producción → Costos consolidados*): IIBB %, comisión %, financiación (% por defecto + mapa por cuotas), costo de adquisición (% + fijo), envío fijo neto, gestión % e IVA sobre deducciones (21 %). Defaults de fábrica desde la planilla de costos: Web (IIBB 3 %, MP 5,79 %, financiación 10,3 % a 6 cuotas / 17,8 % a 12, adquisición 8 %), Mercado Libre (comisión 14,49 %, financiación 5 %, envío $10.890 netos, gestión 6 %) y Afiliados (adquisición fija $10.000).
- **Cálculo por producto** (`CostoConsolidadoService.calcularConsolidado`): precio final (de la lista de precios elegida o del producto) − IIBB − comisión y financiación con gross-up de IVA sobre el precio − adquisición − envío (gross-up) − gestión − costo productivo con IVA (costo neto ERP × (1 + alícuota)). El costo productivo sale del costo del producto (receta aplicada o última compra) y el precio, de `lista_precio_items.precio_fijo` o `productos.precio`. Margen $ y % sobre el precio final; los negativos encabezan el reporte.
- **Hojas de cálculo:** el botón *Importar Excel* en *Tablas y Hojas* acepta `.xlsx` multi-hoja y crea una hoja por solapa (primera fila = encabezados, valores numéricos tipados), opcionalmente asociada al proyecto filtrado. Dentro de cada hoja, el motor de grilla soporta **solapas** (pestañas crear/renombrar/duplicar/borrar, hasta 20) persistidas en `solapas_json` —la primera solapa puebla los campos clásicos `columnas/filas/estilos_json` por compatibilidad— y el botón *Importar Excel* de la ficha **agrega las solapas del archivo a la hoja abierta** (parseo sin escribir registros, vía `/api/proyecto-hojas/parse-xlsx`); se aplican al Guardar. Los estilos por celda incluyen **borde completo (color + ancho 1px/2px/3px)**, fondo y texto hexadecimales, negrita/cursiva: la grilla los pinta en vivo y el importador los reconoce desde `styles.xml` (fuentes/rellenos/bordes/el `xf` de cada celda).

## Correo saliente (plantillas, firmas y registro)

- **Plantillas** (`mail_plantillas`): nombre, categoría, asunto y cuerpo con variables `{{contacto.nombre}}`, `{{empresa.nombre}}`, `{{usuario.nombre}}`, `{{fecha}}`, etc. Al guardar se sanitiza el HTML y se detectan las variables usadas.
- **Firmas** (`mail_firmas`): contenido que se agrega al final de cada correo; solo una puede ser la predeterminada por empresa. La firma de una plantilla tiene prioridad sobre la predeterminada.
- **Envío** (`/api/mail/enviar`): destinatario por contacto (usa su email cargado) o email suelto, con plantilla opcional editable antes de enviar. Sin SMTP configurado, el intento se rechaza con el mensaje visible en pantalla.
- **Registro** (`mail_envios`): cada intento guarda destinatario, asunto y cuerpo ya renderizados (con firma), estado `Enviado`/`Fallido`, respuesta/error SMTP, plantilla, firma, usuario y fecha. La pantalla **Configuración → Correo** (`/configuracion/correo`, permiso `sistema.mail`) concentra plantillas, firmas y el registro; la ficha del contacto tiene el botón **Enviar correo**.
- **Adjuntos:** desde el servidor (se buscan en Archivos y se referencian por `adjunto_id`) o nuevos desde el dispositivo (se guardan como adjuntos del envío, entidad `mail_envio`, para poder reenviarlos). Límite: 10 MB por archivo y 15 MB en total.
- **Reintentos:** si el envío falla, el registro queda `Fallido` con `pendiente_reintento=1`, contador de intentos y próximo reintento programado (1 h, luego 6 h, luego 24 h). El botón de reintento en la pantalla de Correo reenvía el contenido y los adjuntos guardados sin volver a armar el correo.

## Módulo Proyectos y Productividad
- **Ciclo de proyecto:** `Planificado` -> `En Curso` -> `Completado` (o `En Pausa` / `Cancelado`) vía `PROYECTO_SM`.
- **Tareas y horas:** subtareas heredan proyecto, dependencias bloquean avance hasta completar la tarea bloqueante, y `TiempoService` recalcula `horas_reales` transaccionalmente.
- **Informes y hojas:** `ProyectoDocumentoService` genera snapshots de métricas y PDFs en A4; `ProyectoHojaService` + `formulaEngine.js` evalúan fórmulas sin `eval()`.

## 7. Canales online: pedido, reserva y venta (§40/§41)

### Tienda global WooCommerce e ingesta única

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef proceso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef espejo fill:#d9efe1,stroke:#2e7d4f,color:#123524
    classDef espera fill:#efdef9,stroke:#7c3fa0,color:#33104d
    ING["Polling global o webhook<br/>una ingesta por tienda física"]:::entrada --> ESP["Espejo global<br/>woo_pedidos_globales (único)"]:::entrada
    ESP --> DESP{"Despacho por perfil<br/>empresa + método de pago + estado"}
    DESP -->|método de otra empresa| OTRA["Espejo de la otra empresa<br/>pendiente con motivo legible"]:::espera
    DESP -->|sin perfil que matchee| SIN["Queda espejado sin venta<br/>con motivo visible"]:::espera
    DESP -->|matchea| EMP["Empresa destino<br/>contexto ALS propio"]:::proceso
    EMP --> PROC["procesarPedidoWoo<br/>contacto único, líneas, venta y cobro"]:::proceso
    PROC --> PUENTE["Puente woo_pedido_empresas<br/>venta y cobro por empresa"]:::espejo
```

- **Publicación outbound** (stock/precio): sigue por perfil; en una tienda global solo el perfil marcado `publica_stock`/`publica_precio` publica cada eje (validado al guardar, sin solapes de gateway entre perfiles activos).

### Circuito pedido → reserva → venta

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef proceso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef salida fill:#d9efe1,stroke:#2e7d4f,color:#123524
    classDef espera fill:#efdef9,stroke:#7c3fa0,color:#33104d
    PED["Pedido ingresado<br/>espejo Woo o Melí"]:::entrada --> ELEG{"¿Facturable?<br/>estado + método de pago de esta empresa"}
    ELEG -->|todavía no, reserva activa| RES["Reserva al ingresar<br/>operación de entrega en borrador"]:::proceso
    ELEG -->|sí| GEN["Generación revisable, masiva<br/>o automática por regla"]:::proceso
    RES --> GEN
    RES -->|cancelado en la tienda| LIB["Se libera la reserva<br/>una sola vez"]:::espera
    GEN --> VTA["Venta creada<br/>la reserva del pedido se libera<br/>y la venta asume el stock"]:::salida
    VTA --> COBRO["Cobro automático<br/>si está pago y hay cuenta mapeada"]:::salida
    GEN -->|con reserva previa| LIB2["Traspaso: sin doble descuento<br/>ni doble reserva"]:::espera
```

- **Estados separados**: cada espejo deriva su estado de facturación (Pendiente/Facturada) y de entrega (Sin entrega / Pendiente / En camino / Entregada) de la venta vinculada y su operación de entrega —el filtro «Sin facturar» no depende más del estado de sincronización—.
- **Marcar no facturado**: con la venta anulada, el espejo se desvincula y se puede re-facturar; la deduplicación por clave externa no reutiliza ventas anuladas.

## 8. Legal societario y concursal (§37)

```mermaid
flowchart TB
    classDef entrada fill:#dce8f5,stroke:#2f6fb2,color:#16283c
    classDef proceso fill:#fbeecd,stroke:#b07d1e,color:#3a2a08
    classDef salida fill:#d9efe1,stroke:#2e7d4f,color:#123524
    classDef espera fill:#efdef9,stroke:#7c3fa0,color:#33104d
    SOC["Sociedad<br/>legal_sociedades"]:::entrada --> PART["Libro de participaciones<br/>acciones / cuotas por titular"]:::proceso
    PART --> MOV{"Movimiento"}
    MOV -->|emisión o aumento| SUMA["Suma tenencia<br/>% del capital recalculado"]:::salida
    MOV -->|transferencia| TRASP["Baja en origen<br/>alta en destino con su movimiento"]:::salida
    MOV -->|prenda o embargo| ANOTA["Solo anotación<br/>la tenencia no se mueve"]:::espera
    SOC --> COM["Comunicaciones<br/>a socios / públicas / registrales<br/>con fecha límite y constancia"]:::proceso
    SOC --> LIB["Libros societarios<br/>actas y registro con folio correlativo"]:::proceso
    LIB --> ASIENTA["Borrador aprobado<br/>se asienta con firmantes"]:::salida
    ASIENTA -->|anulación fundada| ANUL["Queda anulado<br/>el folio se conserva"]:::espera
    EXP["Expediente judicial"]:::entrada --> CON{"¿Concurso o quiebra?"}
    CON -->|sí| CONC["Detalle concursal Ley 24.522<br/>edictos, verificación, exclusividad"]:::proceso
    CONC --> CRED["Créditos verificados propios<br/>presentado, admitido u observado"]:::salida
    CONC --> PLAN["Propuesta y plan de pagos esperado<br/>con impacto contable (previsión)"]:::salida
    EXP --> ACT["Actuaciones de terceros<br/>peritos, inspecciones, sindicatura<br/>con plazo, informe y honorarios"]:::proceso
```

- **Libros inalterables**: cada asiento toma el folio siguiente sin saltear ni reusar; la anulación es fundada y conserva el folio (mismo criterio que el libro diario de §25). La rubricación ante el registro se registra como dato; el sistema no la tramita.
