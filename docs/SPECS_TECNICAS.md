# Especificaciones Técnicas — Vagnora ERP

> Especificación de modelos de datos (agregador `src/db/models.js` desde los `models.js` de cada módulo), endpoints REST (`src/routes/` + rutas por módulo), localización fiscal Argentina (`src/modules/afip/services/fiscalRules.js`) y contratos de los motores UI (`public/lib/engine/`).

---

## 1. Modelo de Datos (`MODELS` y `VIEWS` en `src/db/models.js`)

### Diagrama Entidad-Relación (Núcleo ERP / MES)

```mermaid
erDiagram
    PRODUCTO_PLANTILLAS ||--o{ PRODUCTOS : "variantes/SKU"
    PRODUCTO_PLANTILLAS ||--o{ RECETAS : "formula"
    RECETAS ||--o{ RECETA_LINEAS : "insumos"
    RECETAS ||--o{ RECETA_ETAPAS : "etapas"
    PEDIDOS ||--o{ PEDIDO_LINEAS : "detalle"
    PEDIDOS ||--o{ ORDENES_PRODUCCION : "lanza"
    ORDENES_PRODUCCION ||--o{ ORDEN_LINEAS : "items"
    ORDENES_PRODUCCION ||--o{ ORDEN_ETAPAS : "avance"

    PRODUCTOS ||--o{ STOCK_QUANTS : "saldo"
    UBICACIONES ||--o{ STOCK_QUANTS : "almacena"
    LOTES ||--o{ STOCK_QUANTS : "traza"
    OPERACIONES_STOCK ||--o{ OPERACION_STOCK_LINEAS : "items"
    OPERACIONES_STOCK ||--o{ MOVIMIENTOS_STOCK : "ledger"

    CONTACTOS ||--o{ VENTAS : "cliente"
    VENTAS ||--o{ VENTA_LINEAS : "items"
    CONTACTOS ||--o{ ORDENES_COMPRA : "proveedor"
    ORDENES_COMPRA ||--o{ COMPRAS : "factura"
    COMPRAS ||--o{ COMPRA_LINEAS : "items"

    COBROS ||--o{ COBRO_LINEAS : "medios"
    PAGOS ||--o{ PAGO_LINEAS : "medios"
    ASIENTOS ||--o{ ASIENTO_LINEAS : "partida doble"
    PLAN_CUENTAS ||--o{ ASIENTO_LINEAS : "imputa"
```

### Mapa completo de Tablas por Dominio (`MODELS`)

| Dominio | Tablas |
|---|---|
| **Sistema / Auth / Meta** | `usuarios`, `grupos`, `sesiones`, `password_resets`, `notas_internas`, `adjuntos` (con `texto_extraido`, `carpeta_id`, `etiquetas_json`, `favorito`), `adjunto_versiones`, `empresa_config`, `empresas`, `usuario_empresas`, `usuarios_accesos`, `dispositivos_confiables`, `usuario_credenciales_webauthn` (passkeys WebAuthn: clave pública SPKI, contador de firma, revocables), `puntos_venta`, `secuencias`, `tipos_comprobante`, `jurisdicciones`, `afip_xml_logs`, `afip_comprobantes_recibidos`, `caea_periodos`, `custom_field_defs`, `api_keys`, `webhooks`, `webhook_deliveries`, `backup_registros`, `restore_drills`, `google_drive_config`, `s3_config`, `calendar_feeds`, `export_jobs`, `reportes_guardados`, `tableros_guardados`, `mail_plantillas`, `mail_firmas`, `mail_envios`, `mail_event_bindings`, `mail_campanas`, `mail_entrantes`, `sms_envios`, `notificaciones_salientes`, `slack_reglas`, `slack_webhooks` |
| **Catálogo y Precios** | `categorias`, `unidades_medida`, `variantes`, `producto_plantillas`, `productos`, `producto_variantes`, `plantilla_impuestos`, `producto_historial_precios`, `producto_proveedores`, `producto_proveedor_presentaciones`, `terminos_pago`, `metodos_pago`, `listas_precios`, `lista_precio_items` |
| **Contactos y Reglas** | `contactos`, `categorias_contactos`, `metodos_envio`, `cupones`, `recargos_pago`, `impuestos_config`, `padron_alicuotas` |
| **Inventario** | `ubicaciones`, `lotes`, `stock_quants`, `movimientos_stock`, `operaciones_stock`, `operacion_stock_lineas`, `conteos_ciclicos`, `conteo_ciclico_lineas`, `stock_disponibilidad_diaria`, `stock_seriales`, `venta_linea_seriales`, `vinculos_producto_tienda`, `stock_rutas`, `stock_ruta_reglas` |
| **Producción** | `etapas_config`, `recetas`, `receta_etapas`, `receta_lineas`, `receta_linea_variantes`, `pedidos`, `pedido_lineas`, `pedido_insumos`, `entregas`, `entrega_lineas`, `presupuestos`, `presupuesto_lineas`, `presupuesto_items`, `ordenes_produccion`, `orden_lineas`, `orden_etapas`, `requerimientos`, `requerimiento_lineas`, `requerimiento_insumos`, `centros_trabajo`, `etapa_desvios`, `sellos_documento`, `firmante_claves`, `taller_tarifas`, `canal_costos_config`, `canal_costos_producto_config` |
| **Comercial** | `compras`, `compra_lineas`, `compra_impuestos`, `ventas`, `venta_lineas`, `venta_impuestos`, `ordenes_compra`, `orden_compra_lineas`, `pedidos_venta`, `pedido_venta_items`, `comision_planes`, `comision_reglas`, `comision_movimientos`, `punto_venta_cais`, `suscripciones`, `suscripciones_items`, `suscripciones_ciclos` |
| **Tesorería, Contabilidad y Activos** | `cuentas`, `bancos`, `chequeras`, `diarios`, `plan_cuentas`, `cobros`, `cobro_lineas`, `cobro_retenciones`, `pagos`, `pago_lineas`, `pago_retenciones`, `cheques`, `imputaciones`, `flujo_proyecciones`, `asientos`, `asiento_lineas`, `cotizaciones_moneda`, `indices_economia`, `extracto_movimientos`, `cierres_ejercicio`, `cierres_mensuales`, `presupuestos_cc`, `asientos_recurrentes`, `cobranza_gestiones`, `cartera_promesas`, `vencimientos_fiscales`, `prestamos`, `prestamo_cuotas`, `carpeta_credito_items`, `activos_fijos`, `activo_amortizaciones` |
| **Proyectos y Documentos** | `proyectos` (con `centro_costo`), `proyecto_plantillas`, `proyecto_hitos`, `proyecto_miembros`, `proyecto_documentos`, `documento_versiones`, `proyecto_hojas`, `proyecto_tableros`, `proyecto_eventos`, `carpetas`, `carpeta_accesos`, `documento_clausulas`, `documento_plantillas`, `contratos`, `documento_firmas`, `documento_firma_tokens` |
| **Legal** | `legal_sociedades`, `legal_expedientes`, `legal_documentos`, `legal_movimientos`, `legal_accesos`, `legal_dfe_registros`, `legal_intimaciones`, `legal_planes_pago`, `legal_plan_cuotas`, `legal_comunicaciones`, `legal_participaciones`, `legal_participacion_movimientos`, `legal_concursos`, `legal_creditos_concurso`, `legal_actuaciones`, `legal_borradores`, `legal_libros`, `legal_libro_asientos` |
| **RRHH y Tareas** | `empleados`, `empleado_licencias`, `empleado_comunicaciones`, `empleado_fichajes`, `empleado_siniestros`, `art_polizas`, `nomina_conceptos`, `liquidaciones_sueldos`, `liquidacion_recibos`, `liquidacion_recibo_lineas`, `convenios_cct`, `cct_categorias`, `rrhh_anticipos`, `rrhh_postulantes`, `rrhh_vacantes`, `tareas`, `tarea_tiempos`, `tarea_seguidores` |
| **CRM y Mensajería** | `crm_oportunidades`, `crm_etapas`, `crm_conversaciones`, `crm_mensajes`, `crm_canales_config`, `crm_segmentos`, `crm_plantillas_envio`, `mensajes_internos`, `mensajes_canales`, `mensajes_canal_miembros`, `mensajes_ediciones`, `mensajes_fijados`, `mensajes_vistos`, `mensajes_reacciones`, `mensajes_archivadas`, `mensajes_programados`, `mensajes_recordatorios`, `mensajes_notificaciones`, `mensajes_stickers`, `mensajes_topicos`, `mensajes_llamadas`, `mensajes_encuestas`, `mensajes_encuesta_votos`, `ia_config`, `push_suscriptores` |
| **Casos, EOP y Flotas** | `casos`, `comunicaciones_oficiales`, `op_hitos_escrow`, `taller_declaraciones`, `taller_diligencias`, `taller_diligencia_items`, `flotas_vehiculos`, `hojas_ruta`, `hoja_ruta_paradas`, `logistica_config` |
| **POS y Etiquetas** | `caja_sesiones`, `caja_movimientos`, `etiqueta_plantillas`, `impresoras_config` |
| **E-Commerce (Woo & MeLi)** | `woo_config` (perfil por empresa; `tienda_global_id`, `publica_stock`, `publica_precio`, `reservar_al_ingresar`), `woo_tiendas_globales` (conexión única compartida), `woo_pedidos_globales` (crudo único por tienda física), `woo_pedido_empresas` (puente por empresa), `woo_clientes`, `woo_productos` (con `categorias_json` normalizado), `woo_pedidos`, `woo_cupones`, `woo_categorias` (espejo de `/products/categories` con `erp_categoria_id` mapeable), `woo_descuentos`, `woo_metodos_envio`, `woo_metodos_pago`, `woo_sync_logs`, `woo_preventa_asignaciones`, `meli_config` (con `reservar_al_ingresar`), `meli_publicaciones`, `meli_ordenes`, `meli_sync_logs` |
| **Mercado Pago (extracto y pagos espejo)** | `mp_config` (**multi-cuenta**: una fila por cuenta/tokens con `nombre_cuenta` y `es_default`, token enmascarado, cuenta de tesorería vinculada, `fecha_corte_historico`), `mp_movimientos` (espejo del `settlement_report`: `cuenta_id`, `source_id`, bruto/comisión/impuestos/neto, rubro, sentido; único por `(empresa_id, cuenta_id, source_id, transaction_type, fecha, monto_neto)`), `mp_pagos` (espejo de pagos: `cuenta_id`, `payment_id`, `external_reference`, estado, medio/cuotas, comisión/costo de cuotas/impuestos/neto; único por `(empresa_id, cuenta_id, payment_id)`), `mp_sync_logs`, `mp_resumenes_mensuales` (cierres mensuales de cuenta con saldo contable) |

`contactos` incluye `es_proveedor_a_definir`: contacto sistema «Proveedor a definir» para las OCs borrador que se generan por faltantes de insumos sin proveedor asignado. Esos borradores no se pueden enviar ni convertir a compra hasta asignarles el proveedor real, y el contacto no se puede eliminar. `requerimientos` lleva `codigo` por la secuencia `requerimiento` (prefijo `REQ-`, correlativa por empresa; el entero `requerimiento` se conserva como clave interna de lote/entregas).

**Vistas SQL (`VIEWS`):**
- `v_producto_stock`: suma `stock_quants.cantidad` en ubicaciones `interna` y `dedicada`.
- `v_plantillas`: `producto_plantillas` con categoría y unidad de medida resueltas.
- `v_productos`: variantes (`productos`) con stock físico agregado.

---

## 2. Catálogo de Endpoints REST (`/api/*`)

La autorización RBAC por prefijo se resuelve de forma declarativa por módulo en `ModuleRegistry` (y núcleo en `src/routes/api.js`, donde `GET` exige `*.ver` y `POST/PUT/DELETE` exigen `*.editar`, salvo excepciones explícitas), y los routers de dominio se despachan vía `src/modules/routeRegistry.js`. Las integraciones externas pueden consumir cualquier recurso bajo `/api/v1/*` con API Key, ACL por permiso, paginación server-side, filtros `cf_*`, booleanos nativos (`true`/`false`), documentación OpenAPI (`/api/v1/docs`) y Webhooks firmados con `HMAC-SHA256`. El OpenAPI servido (`/api/docs/openapi.json` y la solapa de documentación en Integraciones) se **genera desde el registro de rutas en runtime** (`ROUTE_DEFS` en `src/routes/http.js`): cada ruta declarada con `createRouter`/`mountCrud` aparece con su módulo y permiso derivados de los manifiestos, así que no hay catálogo manual que mantener al día (el catálogo curado `/api/v1/*` solo aporta resúmenes y schemas de modelo para los endpoints principales).

### Auth, Bases de Datos y Meta

| Método | Ruta | Permiso | Servicio / Descripción |
|---|---|---|---|
| `GET/POST` | `/api/auth/status`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/setup`, `/api/auth/register`, `/api/auth/forgot-password`, `/api/auth/reset-password` | Público / Sesión | `authService` — Ciclo de sesión HMAC (`calc_sid`) y setup inicial |
| `GET/POST/PUT/DELETE` | `/api/permisos`, `/api/grupos`, `/api/grupos/:id`, `/api/usuarios`, `/api/usuarios/:id` | `sistema.usuarios` | `authService` — Administración RBAC |
| `GET/POST/DELETE` | `/api/databases/*` (`/current`, `/unlock`, `/select`, etc.) | `DB_MASTER_KEY` | `dbManagerService` — Multi-base por nombre lógico (`calc_db`): archivo `.sqlite` en SQLite, o base `PG_DB_PREFIX+nombre` en Postgres (`DB_DRIVER=pg`); la descarga de una base baja `.sqlite` o dump `.sql` según el motor; `/current` y el listado exponen `driver` para rotular la instancia |
| `GET/POST/DELETE` | `/api/notas`, `/api/adjuntos`, `/api/auditoria` | Sesión | `metaService` — Notas internas, adjuntos y auditoría |
| `POST/GET/PUT` | `/api/adjuntos/:id/reemplazar`, `/api/adjuntos/:id/versiones`, `/api/adjuntos/versiones/:versionId/download`, `/api/adjuntos/:id/versiones/:versionId/restaurar`, `/api/adjuntos/:id/metadatos`, `POST /api/adjuntos/:id/link` | Sesión | `metaService`, `ArchivoGestionService`, `PortalService` — Versionado de adjuntos con snapshot del archivo anterior (append-only), metadatos de Mis archivos (carpeta, etiquetas, favorito) y link compartido con vencimiento vía `portal_enlaces` (entidad `adjunto`, descarga pública con conteo de accesos); búsqueda por contenido sobre `texto_extraido` (job `adjuntos_texto` en el worker, extracción liviana sin OCR) |

### Configuración, Catálogo, Intercambio JSON y AFIP

| Método | Ruta | Permiso | Servicio / Descripción |
|---|---|---|---|
| `GET/PUT/POST/DELETE` | `/api/config`, `/api/empresa`, `/api/categorias`, `/api/unidades`, `/api/variantes`, `/api/puntos-venta`, `/api/secuencias`, `/api/secuencias/siguiente?code=`, `/api/config/tipos-comprobante`, `/api/impuestos`, `/api/etapas`, `/api/custom-fields` | Lectura sesión / Escritura `sistema.config` | `configService`, `customFieldService` — Incluye `tipos_comprobante` y secuencias independientes por `code` |
| `POST` | `/api/importar/{contactos,proveedores,productos,clientes}` | `sistema.config` | `importService` — Importación atómica CSV o XLSX (base64), con `dryRun` y errores por fila/columna; `GET /api/importar/plantilla/:entity` descarga la plantilla XLSX |
| `GET/POST` | `/api/json/entidades`, `/api/json/plantilla/:entidad`, `/api/json/exportar/:entidad` (+`?formato=xlsx`), `/api/json/importar/:entidad` (+`archivo_base64` XLSX plano) | `sistema.config` | `jsonExchangeService` — Intercambio JSON round-trip y respaldo XLSX plano por entidad (motor `src/core/xlsxEngine.js`) |
| `GET/POST/PUT` | `/api/afip/{config,generar-keys,csr/download,subir-crt,entorno,estado,padron/:cuit,xml,xml/:id/download}` | `sistema.config` | `afipService` — Certificados, Padrón A5 y logs XML |
| `GET/POST/PUT/DELETE` | `/api/config/bi/{fuentes,ejecutar,exportar-pdf,definiciones,tableros,envios}` (+`definiciones/:id/ejecutar`, `tableros/panel-dueno`, `envios/:id/enviar`) | `sistema.config` | `reportesBiService`, `enviosProgramadosService` — BI a medida: fuentes ventas/compras/stock por allowlist, pivote `agrupar2`, PDF declarativo; envíos programados (resumen del dueño/tablero/reporte/proyecto) por correo vía `mailService` con cola `envios_programados`; activos: depreciación automática y revalúo en `/api/activos/*` |
| `GET/POST` | `/api/mensajes/ia/config` | `sistema.config` | `iaService` — IA del bot: proveedor/modelo por empresa con clave cifrada, feature `mensajes-internos.ia` y rate-limit; Bot v2 con herramientas de solo lectura permisionadas (`preguntarConHerramientas`, catálogo en `conversacionesService`), comandos gateados por permiso de pantalla, y resumir/sugerir hilo con contexto acotado (`POST /api/mensajes/ia/{resumir-hilo,sugerir-respuesta}`) |

### Inventario, Producción y Tareas

| Método | Ruta | Permiso | Servicio / Descripción |
|---|---|---|---|
| `GET/POST/PUT/DELETE` | `/api/plantillas/*`, `/api/productos/*`, `/api/productos/:id/historial-precios` | `inventario.ver` / `inventario.editar` | `ProductoService` |
| `GET/POST/PUT/DELETE` | `/api/ubicaciones/*`, `/api/lotes/*`, `/api/stock-quants`, `/api/movimientos-stock`, `/api/inventario/*`, `/api/inventario/conteos-ciclicos{,/:id{,/lineas,/aprobar,/cancelar}}` | `inventario.ver` / `inventario.editar` | `InventarioBaseService`, `conteoCiclicoService` (snapshot→carga→ajuste aprobado) |
| `GET/POST/PUT/DELETE` | `/api/operaciones-stock`, `/api/operaciones-stock/:id/{confirmar,anular,archivar}`, `/api/remitos` | `inventario.ver` / `inventario.editar` | `OperacionStockService` |
| `GET/POST/PUT/DELETE` | `/api/recetas/*`, `/api/curva/*`, `/api/presupuestos/*`, `/api/requerimientos/*` (incl. `POST /api/requerimientos/:id/ordenes`: reparto del pendiente en órdenes chicas con lote por tarea), `/api/pedidos/*`, `/api/ordenes/*`, `/api/orden-etapas/*`, `/api/cronograma-compras`, `/api/pendientes` | `produccion.ver` / `produccion.editar` | `recetaService`, `curvaService`, `PresupuestoService`, `PedidoService`, `ProduccionService` (`POST/PUT/DELETE /api/entregas` → `410 Gone`) |
| `GET/POST/PUT/DELETE` | `/api/tareas`, `/api/tareas/responsables`, `/api/tareas/:id` | Sesión | `tareaService` — incluye recurrencia simple (`diaria`/`semanal`/`mensual`): al completarse se crea la siguiente de la serie (`tarea_origen_id`, idempotente); limpiar el campo pausa |
| `GET/POST/PUT/DELETE` | `/api/proyecto-plantillas/*`, `POST /api/proyectos/desde-plantilla`, `GET /api/proyectos/:id/presupuesto-resumen` | `proyectos.ver` / `proyectos.editar` | `ProyectoService` — plantillas instanciables (hitos+tareas+documentos en fechas relativas) y presupuesto vs. real por centro de costo del proyecto |
| `GET/POST/PUT/DELETE` | `/api/carpetas/*` (incl. `/:id/contenido`, `/:id/accesos`), `/api/contratos/*`, `POST /api/contratos/alertas-vencimiento` | `proyectos.ver` / `proyectos.editar` | `CarpetaExpedienteService`, `ContratoService` — ACL por carpeta heredable (`carpeta_accesos`, aplicada en listados, detalle directo y contenido), aprobación multinivel de contratos (responsable gatea Pendiente Firma; Vigente exige aprobador distinto) y job diario `contratos_vencimientos` (Vigente→Por Vencer→Vencido) |

### Comercial, Finanzas, Fiscal, RRHH e Integraciones

| Método | Ruta | Permiso | Servicio / Descripción |
|---|---|---|---|
| `GET/POST/PUT/DELETE` | `/api/contactos/*` | `comercial.ver` / `comercial.editar` | `ContactoService` |
| `GET/POST/PUT/DELETE` | `/api/ventas/*` (`?clase=`), `/api/ventas/:id/{cae,cae-recuperar,caea,archivar,nota-credito,facturar,facturar-ticket,fce-estado,fce-sincronizar}`, `/api/ventas/{envios,cupones,recargos}` | `comercial.ver` / `comercial.editar` | `VentaService`, `comercialReglasService`, `ticketFacturacionService` (facturación diferida de ventas internas y tickets POS: fiscal solo documental con CAE; body `{modo_fecha: hoy|original|elegida, fecha}` — `original` usa la fecha de la venta interna, `elegida` exige fecha válida no futura y dentro de la ventana ARCA), `fceService` (seguimiento y sincronización de estado FCE en WSFECred), `afipService` (CAE por WSFEv1 con recuperación `FECompConsultar`, exportación por WSFEX tipos 19/20/21 y contingencia CAEA `FECAEASolicitar`/`RegInformativo` tras flag `afip.caea_contingencia`) |
| `GET/POST` | `/api/fiscal/caea/{periodos,solicitar}`, `/api/fiscal/caea/:id/informar` | `fiscal.config` | `afipService` (períodos CAEA: solicitar código anticipado e informar comprobantes emitidos en contingencia o sin movimiento) |
| `GET/POST/PUT/DELETE` | `/api/terminos-pago/*`, `/api/metodos-pago/*`, `/api/listas-precios/*`, `/api/producto-proveedores/*` | `comercial.ver` / `comercial.editar` | `condicionesComercialesService` |
| `GET/POST/PUT/DELETE` | `/api/compras/*` (`?clase=`), `/api/compras/constatar`, `/api/compras/:id/{confirmar,anular,archivar,nota-credito,constatar}` | `comercial.ver` / `comercial.editar` | `CompraService` |
| `GET/POST/PUT/DELETE` | `/api/ordenes-compra/*`, `/api/ordenes-compra/:id/{lineas,enviar,cancelar,convertir-compra}` | `comercial.ver` / `comercial.editar` | `OrdenCompraService` |
| `GET/POST/PUT/DELETE` | `/api/tesoreria/{cuentas,cobros,pagos,cheques,imputaciones,transferencias,proyecciones}/*`, `GET /api/tesoreria/indicadores` (DSO/DPO/DIO/CCC + rotaciones), `POST /api/tesoreria/asientos-recurrentes/generar`, `/api/tesoreria/presupuestos-cc/*` (comparar incluido) | `tesoreria.ver` / `tesoreria.editar` | `CuentasService`, `CobrosService`, `PagosService`, `ChequeService`, `ImputacionService`, `IndicadoresService` |
| `GET/POST/PUT/DELETE` | `/api/tesoreria/{asientos,balance,libro-mayor,estado-resultados,plan-cuentas,diarios}/*` | `contabilidad.ver` / `contabilidad.editar` | `AsientoService`, `CuentasService` |
| `GET/POST/PUT/DELETE` | `/api/fiscal/*` (`jurisdicciones`, `padron`, `retenciones-sufridas`, `libro-iva`, `sicore`, `sifere`, `posicion-iva`, `conciliacion`, `cotizaciones`, `cierres`), `/api/activos/*`, `/api/contabilidad/eecc/{flujo-efectivo,cambios-patrimonio}`, `/api/fiscal/vencimientos{,/proximos,:id}`, `/api/tesoreria/cobranza/{cartera,gestiones,procesar}` | `contabilidad.ver` / `contabilidad.editar` (escritura fiscal: `fiscal.config`) | `libroIvaService`, `contabilidadAvanzadaService` (EECC: EFE directo que concilia caja/bancos + cambios en el patrimonio), `ActivoFijoService`, `calendarioFiscalService` (vencimientos por terminación de CUIT), `cobranzaService` (recordatorios escalonados sobre `getCartera`) |
| `GET` | `/api/config/backups/drills`, `/api/config/auditoria/{verificar,exportar}`; `POST /api/config/backups/drill` (con step-up) | `sistema.config` | `backupRestoreService`, `auditoriaService` — drills de recuperación con evidencia y cadena de hash de `entidad_cambios` verificable/exportable; en Postgres el respaldo lleva dump SQL (`pg_dump`) en el mismo ZIP y el drill restaura en una base efímera PG |
| `GET/POST/PUT/DELETE` | `/api/nomina/{parametros,conceptos,empleados,licencias,liquidaciones,recibos,recibo-lineas}/*` | `rrhh.ver` / `rrhh.editar` | `NominaService`, `libroSueldosDigitalService` |
| `GET/POST/PUT` | `/api/woo/*`, `/api/meli/*` | `sistema.config` (`/config`, `/oauth`) / `comercial.*` | `wooService`, `meliService` — listados con estados derivados de facturación/entrega y filtro `?facturacion=pendiente|facturada`; generación revisable (`crear-venta` con opciones de entrega/cobro/depósito) y masiva por selección (`POST /api/woo/pedidos/crear-ventas-masivo`, reporte por ítem); `POST /api/woo/pedidos/:id/{desvincular-venta,liberar-reserva}` y `POST /api/meli/ordenes/:id/{desvincular-venta,liberar-reserva}`; reserva al ingresar (`reservar_al_ingresar`) como operación de entrega en borrador idempotente por referencia, liberada al facturar/cancelar; analítica (`GET /api/woo/analytics`) con filtros de Top por `q` (SKU/nombre) y `categoria` WooCommerce (desde `raw_json.categories` del espejo, sin tocar los KPIs) y asistente de curva de producción de solo lectura (`GET /api/woo/analytics/curva?ventana_dias=30|60|90|180&objetivo_dias=N`: unidades por variante mapeada en ventanas acumuladas, velocidad diaria y sugerido = velocidad × (cobertura + lead) − disponible (`v_productos`) − en camino); categorías WooCommerce (`POST /api/woo/sync/categorias`, `GET /api/woo/categorias`, `PUT /api/woo/categorias/:id/mapear`): espejo de `/products/categories` con jerarquía y conteo, mapeo opcional a `categorias` ERP (`erp_categoria_id`) que alimenta el filtro `categoria_erp_id` de la analítica y el asistente, la búsqueda de productos Woo y la categoría inicial de la plantilla al importar desde Woo |
| `GET/POST/PUT` | `/api/woo/tiendas-globales{,/:id}`, `POST /api/woo/tiendas-globales/migrar` | `sistema.config` (escritura de la global) / sesión (lectura enmascarada) | `wooService` — tienda global multi-empresa: conexión única por tienda física, ingesta única con despacho por perfil (gateway+estado) bajo la empresa destino, puente `woo_pedido_empresas`, polling/webhook globales con cursor único, validación de solapes de gateway y de publicación stock/precio por tienda física, y migración agrupada desde los perfiles actuales |
| `GET/POST` | `/api/pedidos-venta`, `/api/pedidos-venta/:id/{remito,facturar,duplicar,cerrar,reabrir,anular,mail}` | `comercial.ver` / `comercial.editar` | `pedidoVentaService` — pedido de venta interno: reserva por pendiente de remito, remito parcial confirmado, facturación parcial sin duplicar stock (la operación de la venta se neutraliza o se confirma según entrega inmediata), cierre automático al completar y mail armado |
| `GET/POST/PUT/DELETE` | `/api/legal/{sociedades,expedientes,documentos,dfe,intimaciones,planes-pago,comunicaciones,participaciones,concursos,actuaciones,borradores,libros,accesos}/*` | `legal.ver` / `legal.editar` | `LegalService` — comunicaciones (a socios/públicas/registrales con vencimiento derivado y constancia), participaciones con movimientos (% derivado, transferencia entre titulares), concurso/quiebra Ley 24.522 con etapas y créditos verificados propios, actuaciones (peritos/inspecciones/sindicatura), borradores legales desde plantilla con variables societarias y libros societarios con folio correlativo inalterable (anulación fundada, sin borrado) |
| `GET/POST/PUT` | `/api/mercadopago/cuentas` (+`DELETE /:id`), `/api/mercadopago/config` (+`test`), `/api/mercadopago/{movimientos,pagos,resumen,logs}`, `POST /api/mercadopago/sync/{extracto,pagos}`, `POST /api/mercadopago/{extracto,pagos}/importar-csv`, `POST /api/mercadopago/extracto-mensual/importar-csv` (a `extracto_movimientos` de la cuenta vinculada, para conciliación), `GET /api/mercadopago/pagos/:id/sugerencias`, `PUT /api/mercadopago/pagos/:id/vincular-venta`, `POST /api/mercadopago/pagos/:id/crear-cobro` (cobro nativo con retenciones sufridas + transitoria de comisiones 1.1.09, link bidireccional con la orden MeLi), `POST /api/mercadopago/pagos/:id/crear-gasto` (Pago de gasto desde un egreso MP), `POST /api/mercadopago/transacciones/importar-{csv,xlsx}`, `POST /api/mercadopago/facturas/cargar` (compra de servicio mensual + cancelación de transitoria), `POST /api/mercadopago/constancias/sirtac`, `GET /api/mercadopago/resumenes` (cierres mensuales con saldo contable), `GET /api/mercadopago/resumen/pyl` (resultado del canal por período), `GET /api/mercadopago/flujo-liberaciones` (liberaciones futuras por fecha), `GET /api/mercadopago/analytics`, `GET /api/meli/analytics` (facturación/comisiones/envíos/top productos/provincias/alertas), `POST /api/mercadopago/conciliacion/agrupada`, `POST /api/woo/pedidos/:id/crear-venta`, `POST /api/meli/ordenes/:id/crear-venta` | `sistema.config` (`config`) / `tesoreria.*` (resto) | `MercadoPagoService` — multi-cuenta por empresa (`cuenta_id` + `es_default`, tokens enmascarados en `mp_config`, nunca en `.env`); descarga `settlement_report` y `payments/search` a espejos `mp_movimientos`/`mp_pagos` idempotentes por cuenta (sin crear ventas/cobros/asientos), resumen por rubro y logs |

### Impresión PDF (constructor declarativo sobre `core/print/declarative.js`, respuesta `application/pdf` inline)

Regla única: todo documento persistido se imprime con `GET /api/print/{recurso}/:id/pdf` leído de la DB (o de su `snapshot_json` si está confirmado); los reportes de período responden en `GET /api/print/{reporte}/pdf` con filtros por query. Formatos del constructor declarativo: A4, A5, **oficio (216×343 mm**, para presentaciones legales en papel) y ticket80/58 donde aplica. El frontend abre la ruta en pestaña nueva, sin blob ni visor. Los POST `/api/print/*-pdf` anteriores fueron retirados con sus generadores al cerrar la migración (del roadmap); el spool de etiquetas conserva su endpoint de cola de impresión, que no es un documento.

| Método | Ruta | Servicio / Clase | Documento |
|---|---|---|---|
| `GET` | `/api/print/venta/:id/pdf?formato=` | `ventaDeclarativo` (declarativo) | Factura / NC / ND / nota de pedido / presupuesto (A4/A5, ticket80/58 con `?formato=`, QR AFIP, RG 5003) |
| `GET` | `/api/print/compra/:id/pdf` | `compraDeclarativo` (declarativo) | Comprobante de compra registrado |
| `GET` | `/api/print/orden-compra/:id/pdf` | `compraDeclarativo` (declarativo) | Orden de compra al proveedor |
| `GET` | `/api/print/cobro/:id/pdf`, `/api/print/pago/:id/pdf` | `cobroPagoDeclarativo` (declarativo) | Recibo de cobro / Orden de pago |
| `GET` | `/api/print/presupuesto/:id/pdf`, `/api/print/pedido/:id/pdf`, `/api/print/orden-produccion/:id/pdf`, `/api/print/receta/:id/pdf?con_costos=` | `produccionDeclarativo` (declarativo) | Presupuesto de producción, pedido a taller, orden de producción con hoja de ruta, ficha técnica de receta |
| `GET` | `/api/print/remito/:id/pdf` | `remitoDeclarativo` (declarativo) | Remito/comprobante de ajuste desde la operación de stock, con sección de transporte |
| `GET` | `/api/print/certificado-retencion/:retId/pdf` (alias legado anidado) | `certificadoDeclarativo` (declarativo) | Certificado de retención fiscal |
| `GET` | `/api/print/contrato/:id/pdf`, `/api/print/documento/:id/pdf` (aliases legados `/api/contratos/:id/pdf`, `/api/proyecto-documentos/:id/pdf`) | `documentoDeclarativo` (declarativo) | Contrato y documento de proyecto con contenido almacenado y firmas electrónicas |
| `GET` | `/api/print/balance/pdf?periodo=`, `/api/print/estado-resultados/pdf?periodo=` | `reportesDeclarativo` (contabilidad) | Balance de sumas y saldos y estado de resultados por período |
| `GET` | `/api/print/libro-mayor/:cuentaId/pdf?desde=&hasta=`, `/api/print/cuenta-corriente/:contactoId/pdf` | `reportesDeclarativo` / `cuentaCorrienteDeclarativo` | Libro mayor de una cuenta y extracto de cuenta corriente por contacto |
| `GET` | `/api/print/existencias/pdf` (filtros por query, `detalle_lote=1` para el detalle), `/api/print/codigos-interno/pdf?ids=` | `reportesDeclarativo` (inventario) | Existencias valorizadas y hoja interna de códigos |
| `GET` | `/api/print/liquidacion/:id/pdf` (alias legado `/api/nomina/liquidaciones/:id/pdf`) | `rrhhDeclarativo` (declarativo) | Planilla / resumen de liquidación de nómina |
| `GET` | `/api/print/recibo/:liquidacionId/pdf?recibo_id=` (alias legado `recibos-pdf`) | `rrhhDeclarativo` (declarativo) | Recibos de sueldo LCT Art. 140 (ORIGINAL y DUPLICADO) |


---

## 3. Especificación Fiscal Argentina (`fiscalRules.js` + `jurisdicciones.js`)

### Matriz Emisor × Receptor (`resolveLetraFiscal`)

| Emisor (`condicion_iva`) | Receptor | Letra obligatoria | Notas normativas |
|---|---|---|---|
| **Responsable Inscripto (`RI`)** | `RI` o `MONO` | **`A`** (o `M`) | Si receptor es `MONO`, `isFacturaAMonotributo()` activa leyenda obligatoria **RG 5003/21** |
| **Responsable Inscripto (`RI`)** | `CF`, `EXENTO`, `NO_ALCANZADO`, `OTRO` | **`B`** | RG 1415 |
| **Monotributista / Exento / No Alcanzado** | Cualquiera | **`C`** | RG 1415 |
| Comprobantes internos (`caracter = 'interno'`) | Cualquiera | **`X`** | `FX`, `NCX`, `NDX`, `INT` (sin validez fiscal ARCA) |

- **Jurisdicciones SSOT (`public/lib/jurisdicciones.js`):** 24 jurisdicciones argentinas con `codigo` SIFERE (`901`–`924`), `letra` ISO 3166-2:AR (`C`, `B`, `K`, etc. usada por WooCommerce/MeLi) y `nombre`.
- **Retenciones / Percepciones:** calculadas desde `impuestos_config` y `padron_alicuotas`, registradas en `pago_retenciones` y exportables para **Libro IVA Digital**, **SICORE** y **SIFERE**.

---

## 4. Contratos de Motores UI (`public/lib/engine/`)

### `renderDataTable(container, opts)` (`tableEngine.js`)

| Opción | Tipo / Default | Descripción |
|---|---|---|
| `columns` | `Array<{ key, label, render?, sortValue?, align?, hidden?, lock?, resizable? }>` | Definición de columnas (`lock: true` impide ocultarla; ocultar/mostrar y anchos se persisten en `localStorage` por `tableKey`) |
| `rows` | `Array<object>` | Filas a renderizar |
| `selectable`, `getRowId`, `bulkActions` | `true`, `fn`, `Array<{ label, onClick(ids) }>` | Selección múltiple (Shift+Click) y acciones masivas |
| `sortable`, `resizable`, `paginate`, `pageSize`, `pageSizeOptions` | `true`, `true`, `true`, `25`, `[25, 50, 100, 0]` | Ordenamiento, redimensionamiento manual de ancho (`min-width: 60px`) con botón **"Restaurar columnas y anchos"**, y paginación client-side |
| `groupBy`, `groupByOptions`, `defaultCollapsed`, `renderGroupRow` | `null`, `[]`, `false`, `null` | Agrupamiento jerárquico desplegable |
| `exportFilename` | `'seleccion.csv'` | Nombre del CSV exportable |

### `renderHierarchyTree(container, opts)` (`viewsEngine.js`)

| Opción | Tipo / Default | Descripción |
|---|---|---|
| `items`, `idKey`, `parentKey` | `Array`, `'id'`, `'parent_id'` | Armado de árbol `O(N)` en memoria con `Map` |
| `searchable`, `searchPlaceholder`, `getSearchText` | `false`, `'Buscar...'`, `fn` | Búsqueda en vivo que expande automáticamente los nodos padre coincidentes |
| `onAddChild`, `addChildLabel` | `fn \| null`, `'+ Sub-elemento'` | Acción inline por rama para crear nodos hijos directamente |
| `renderNode`, `emptyText` | `(item, depth) => html`, `string` | Renderizado de cada nodo (todo texto dinámico escapado con `esc()`) |

### `mountDetailView(container, opts)` (`detailEngine.js`)

| Opción | Tipo / Default | Descripción |
|---|---|---|
| `breadcrumb`, `title`, `subtitle`, `badge` | `Array \| null`, `string`, `string`, `string \| null` | Encabezado de la ficha ERP |
| `actions`, `steps`, `currentStep` | `Array<{ label, primary?, href?, className?, onClick? }>`, `Array`, `string` | Barra de estado (`.ve-detail-statusbar`) con acciones y stepper |
| `smartButtons`, `kpis` | `Array<{ label, count, icon?, href?, onClick? }>`, `[]` | En fichas documentales usar `kpis: []` (regla) |
| `mainHtml`, `tabs`, `defaultTab` | `string`, `Array<{ id, label, html?, render? }>`, `string \| null` | Cuerpo `.ve-doc-sheet` y pestañas con memoria por ruta |
| `meta` | `{ entidadTipo, entidadId, titulo, record?, render? } \| null` | Monta el lateral derecho «Actividad y tareas» (auditoría siempre visible, tareas vinculadas integradas, compositor único Nota/Mensaje, línea de tiempo filtrable) en su propio contenedor junto a la ficha; con `metaLateral: false` vuelve a inyectar las pestañas automáticas Tareas/Auditoría y Notas |
| `sidebarHtml`, `sidebarPosition`, `onMountSidebar`, `onAfterMount` | `string`, `'right' \| 'bottom'`, `fn`, `fn` | Panel lateral/inferior (ej. `renderMetaPanel`) |

### `mountViewSchema(container, schema)` (`viewEngine.js`)

Motor declarativo basado en esquema (`ViewSchema`) sobre `detailEngine.js` y `tableEngine.js` para fichas y listados sin HTML artesanal ni XML:

| Propiedad de `ViewSchema` | Tipo / Default | Descripción |
|---|---|---|
| `title`, `subtitle`, `breadcrumb`, `badge`, `readonly` | `string`, `string`, `object`, `object`, `boolean` | Cabecera de documento y modo lectura/edición |
| `statusbar`, `kpis`, `smartButtons` | `{ actions, steps, currentStep }`, `Array`, `Array` | Barra de estado con acciones y stepper |
| `state` | `Object` | Estado reactivo compartido con los campos de `sheet.groups` |
| `sheet.groups`, `sheet.tabs` | `Array<{ title, columns?, fields: ViewFieldSchema[] }>`, `Array` | Grupos de 2 columnas (`.ve-doc-fields-grid`) y pestañas estilo notebook |
| `meta` | `{ entidadTipo, entidadId, titulo, record?, render? }` | Monta el lateral «Actividad y tareas» de `mountDetailView` (ver arriba) |
| Widgets en `ViewFieldSchema` | `many2one` \| `tags` \| `stock-indicator` | `many2one` (link en lectura / `mountCombobox` con `detailRoute` en edición), `tags` (`.ve-pill-tag` / `mountMultiSelect`), `stock-indicator` (indicador semáforo en `sheetEngine.js`) |
| `avatarField`, `hero`, `statusbar.actions[].visible` | `string`, `{ render }`, `fn(state, record)` | Encabezado protagonista con avatar `88x88px` y visibilidad condicional de acciones |
| `totalsSlot`, `sheet.footerHtml`, `sheet.renderFooter` | `string`, `string`, `fn(host, state)` | Bloque de líneas, totales fiscales o trazabilidad acoplado al pie de la hoja |

**Estándar visual y responsive de `.ve-doc-sheet`:**
- Todos los controles dentro de `.ve-doc-sheet` y `.form-grid` (`<input>`, `<select>`, `<textarea>`, `.combo-input`, `.ve-ms-control`) usan estilo **subrayado limpio** (`background: transparent; border: none; border-bottom: 1px solid var(--color-border); border-radius: 0; height: var(--control-height)`), reservando las cajas con borde para `renderFilterBar`.
- En `sheetEngine.js`, las celdas en edición (`td.is-editing`) eliminan el borde de sus inputs internos y marcan el foco únicamente con `box-shadow: inset 0 0 0 2px var(--color-primary)`.
- Las grillas `.ve-doc-fields-grid` usan `repeat(2, minmax(0, 1fr))` con `min-width: 0` en hijos y colapsan automáticamente a 1 columna en `@media (max-width: 1100px)`.
- **Vistas migradas a `mountViewSchema`**: `plantillaFormView.js`, `contactosView.js`, `ventasView.js`, `comprasView.js`, `notaAjusteView.js`, `operacionesStockView.js`, `recetaDetalleView.js`, `ordenDetalleView.js`, `pedidoDetalleView.js`, `empleadoDetalleView.js`, `liquidacionDetalleView.js` y las vistas modulares de `public/views/config/`.

### Rutas SPA Modulares (Comercial NC/ND y Sistema)

| Sección | Ruta | Vista / Propósito |
|---|---|---|
| **Comercial — Ventas** | `/ventas/notas-credito`, `/ventas/notas-debito` | `notaAjusteView.js` (Notas de Crédito y Débito de Ventas con `comprobante_origen_id` y `revierte_stock`) |
| **Comercial — Compras** | `/compras/notas-credito`, `/compras/notas-debito` | `notaAjusteView.js` (Notas de Crédito y Débito de Compras) |
| **Sistema** | `/configuracion` | `configView.js` (Ajustes de Empresa: Empresa e Impresión, Cuentas Contables, Campos Personalizados) |
| **Sistema** | `/config/afip` | `afipConfigView.js` (Facturación Electrónica ARCA: Puntos de Venta con depósito default `ubicacion_id`, Certificados X.509 / CSR / WSFEv1) |
| **Sistema** | `/config/comprobantes` | `tiposComprobanteView.js` (Tipos de Comprobante y Secuencias Generales) |
| **Sistema** | `/sistema/usuarios` | `usuariosPermisosView.js` (Usuarios y Grupos RBAC) |
| **Sistema** | `/sistema/importacion` | `importacionView.js` (Importación y Exportación CSV / Motor JSON) |
| **Sistema** | `/bases-datos` | `databasesView.js` (Gestión multi-tenant de bases de datos) |

### `renderSpreadsheetTable(container, opts)` (`sheetEngine.js`)

| Opción | Tipo / Default | Descripción |
|---|---|---|
| `columns`, `rows`, `getRowId` | `Array`, `Array`, `(r, i) => r?.id ?? i` | Grilla editable inline con navegación por teclado y pegado TSV (`pasteEnabled: true`) |
| `onCellChange`, `onDeleteRow`, `canDeleteRow`, `onAddRow`, `onCreateRow` | callbacks | Callbacks de mutación inline y fila de alta (`defaultNewRow`) |
| `tfootHtml`, `tfootId`, `footerHtml`, `extraActions` | `string`, `string`, `string`, `Array` | Totales y acciones al pie |
| `groupBy`, `renderGroupRow`, `defaultCollapsed` | `string \| fn \| null`, `fn`, `false` | Agrupamiento plegable de líneas |

### `modalEngine.js`
- `createModal({ title, bodyHtml, footerHtml, size = 'sm', onMount, onCancel })`
- `showAlertModal(message, { title, okText })`
- `showConfirmModal(message, opts)` → `Promise<boolean>`
- `showPromptModal(message, opts)` → `Promise<string | null>`
- `showFormModal({ title, fields,... })` → `Promise<object | null>`

---


## Catálogo de eventos de dominio (`domainBus`)

Eventos emitidos por los servicios de negocio y suscriptos en `src/modules/domainEvents.js` (los listeners corren síncronos dentro de la transacción del emisor; los efectos post-commit usan `setImmediate` + `runWithDatabase`). Los flujos que los originan se describen en [`FLUJOS_FUNCIONALES.md`](FLUJOS_FUNCIONALES.md).

| Evento | Emisor | Listener ID (Prioridad) | Efecto síncrono dentro del `SAVEPOINT` |
|---|---|---|---|
| `venta.confirmada` | `VentaService` | `venta.confirmada:stock_y_abastecimiento` (20) | Crea `entrega` (o `recepcion` en NC) y dispara OC retail si falta stock |
| `venta.confirmada` | `VentaService` | `venta.confirmada:asiento` (10) | Genera y guarda asiento contable de venta |
| `venta.entregada` | `VentaService` | `venta.entregada:stock` (20) | Crea operación confirmada o confirma entregas pendientes |
| `venta.entregada` | `VentaService` | `venta.entregada:asiento` (10) | Genera asiento de venta si no existía |
| `venta.anulada` | `VentaService` | `venta.anulada:reversion` (10) | Revierte asiento, anula operaciones confirmadas y elimina borradores |
| `compra.confirmada` | `CompraService` | `compra.confirmada:historial_costo` (30) | Actualiza último costo y `producto_historial_precios` |
| `compra.confirmada` | `CompraService` | `compra.confirmada:stock` (20) | Crea `recepcion` (o `entrega` en NC) |
| `compra.confirmada` | `CompraService` | `compra.confirmada:asiento` (10) | Genera asiento contable de compra |
| `compra.anulada` | `CompraService` | `compra.anulada:reversion` (10) | Revierte asiento y operaciones de stock de compra |
| `entrega_venta.confirmada` | `OperacionStockService` / `ventaEfectosHelper` | `entrega_venta.confirmada:cmv` (10) | Calcula costo y genera asiento automático de CMV |
| `entrega_venta.anulada` | `OperacionStockService` | `entrega_venta.anulada:reversion_cmv` (10) | Revierte asiento de CMV si existía |
| `nomina.confirmada` | `NominaService` | `nomina.confirmada:asiento` (10) | Genera asiento contable de liquidación de sueldos |
| `nomina.anulada` | `NominaService` | `nomina.anulada:reversion` (10) | Revierte asiento de nómina |
| `operacion_stock.confirmada` | `OperacionStockService` | `operacion_stock.confirmada:crm_waitlist` (30) | Notifica lista de espera de stock (`crm_lista_espera_stock` → `crm_interacciones` + `crm_outbox`) |
| `operacion_stock.confirmada` | `OperacionStockService` | `operacion_stock.confirmada:woo_stock_sync` (90) | Post-commit (`setImmediate` + `runWithDatabase`): sincroniza stock saliente a WooCommerce y Mercado Libre |

## Rutas y APIs de POS, Etiquetas y Spool

| Módulo | Ruta / Endpoints | Descripción |
|---|---|---|
| **POS (`/pos`)** | `GET /api/pos/contexto`, `GET /api/pos/productos`, `GET/POST /api/pos/sesiones/*`, `POST /api/pos/ventas` | Apertura/cierre/arqueo de caja, movimientos manuales, escaneo SKU/barras (`barcodeScanner.js`) y venta + cobro atómico |
| **Etiquetas** | `GET/POST/PUT/DELETE /api/etiquetas/plantillas*`, `POST /api/etiquetas/generar` | Plantillas JSON tipo `btw`, presets con/sin precio, `lista_precio_id`, exportación ZPL, TSPL y PDF por `producto`, `lote`, `operacion_stock`, `ubicacion`, `stock_quant`, `venta` y `activo_fijo` |
| **Spool e Impresoras** | `GET/POST/PUT/DELETE /api/spool/impresoras*`, `GET /api/spool/jobs*`, `POST /api/spool/imprimir-etiquetas`, `POST /api/spool/imprimir-ticket/:ventaId` | Administración de impresoras y monitor en `/config` (`impresionConfigTabs.js`), cola `print_jobs` (`PRINT_JOB_SM`), reintentos y tickets `ESC_POS`/`ticket80` |
| **CRM y Comisiones** | `GET/POST /api/crm/oportunidades*`, `GET/POST /api/crm/interacciones`, `GET /api/crm/lista-espera`, `GET/PUT /api/crm/canales`, `GET/POST /api/crm/outbox*`, `GET/POST /api/crm/analytics*`, `GET/POST /api/crm/comisiones/*`, `POST /api/crm/vincular-contacto` | Pipeline (`/crm/pipeline`), Outbox + Canales (`FluentCRM`, `WhatsApp`, `Telegram`; Mailchimp retirado), Analíticas RFM (`/crm/analiticas`), Comisiones (`/crm/comisiones`), historial omnicanal en `/contactos/:id` y tablas `crm_*` / `comision_*` |
| **RRHH Avanzado** | `GET/POST /api/nomina/contratos*`, `GET/POST/DELETE /api/nomina/feriados*`, `GET/POST /api/nomina/asignaciones-licencia*`, `GET /api/nomina/calendario-ausencias`, `GET/POST/DELETE /api/nomina/entradas-trabajo*` | Contratos laborales (`empleado_contratos`), feriados (`feriados`), saldos LCT (`empleado_asignaciones_licencia`), calendario mensual de ausencias y entradas de trabajo (`nomina_entradas_trabajo`) |
| **Tareas Contextuales** | `GET /api/tareas?referencia_tipo=...&referencia_id=...` | Pestaña automática **Tareas** en `mountDetailView` (`contextTasksTab.js`) para fichas con `meta` |
| **Atajos (`shortcuts.js`)** | `initShortcuts()`, `registerViewShortcuts()`, `openShortcutsHelpModal()` | Atajos globales (`/`, `Ctrl+Enter`/`Ctrl+S`, `Alt+N`, `?`, `Ctrl+K`) y de vista (`F2`, `F3`, `F4`, `F6`, `F7`, `F8`, `F9`, `F10`, `F12`, `Alt+R`, `Alt+Backspace`, `Alt+X`, `Esc` en POS) |
| **Proyectos y Productividad** | `/api/proyectos*`, `/api/tareas*`, `/api/proyecto-tiempos*`, `/api/proyecto-eventos*`, `/api/proyecto-documentos*`, `/api/proyecto-hojas*`, `/api/proyecto-tableros*` | Proyectos (`PROYECTO_SM`), hitos, subtareas/dependencias, partes de horas, Mi Día, calendario unificado (`calendarEngine.js`), wiki e informes PDF (`ProyectoInformePdfService`), hojas con `formulaEngine.js` y tableros personalizados |
