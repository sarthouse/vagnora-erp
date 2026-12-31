<div align="center">
  <img src=".github/assets/logo.svg" alt="Vagnora — ERP & MES Industrial" width="560" />

  <h3>Vagnora ERP: sistema open source con MRP, MES, contabilidad y facturación ARCA para PyMEs argentinas</h3>

  <p>
    <img src="https://img.shields.io/badge/Estado-Beta%20(v0.10.1)-orange?style=flat-square" alt="Beta" />
    <img src="https://img.shields.io/badge/Licencia-GPL--3.0-blue?style=flat-square" alt="GPL-3.0" />
    <img src="https://img.shields.io/badge/Node.js-22.5%2B%20%7C%2024-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/PostgreSQL-17%2B%20(%C3%BAnico%20motor)-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 17+" />
    <img src="https://img.shields.io/badge/Dependencias-Solo%20pg%20(runtime)-2B6CB0?style=flat-square" alt="Solo pg como dependencia runtime" />
    <img src="https://img.shields.io/badge/Fiscal-ARCA%20(ex%20AFIP)-FFC241?style=flat-square&labelColor=0F1F2A" alt="ARCA / AFIP" />
  </p>

  <blockquote>
    <strong>Nota:</strong> El proyecto se encuentra en <strong>Beta activa (v0.10.1)</strong>: el núcleo productivo (ventas, compras, stock, producción, tesorería, contabilidad y facturación) es estable y usable en PyMEs locales, pero los esquemas pueden evolucionar —con cambios incompatibles rotulados en el changelog— antes de alcanzar la versión <code>1.0</code>. Los criterios de salida a la 1.0 viven en <code>docs/DEVELOPMENT_RULES.md</code>.
  </blockquote>
</div>

## ¿Qué es Vagnora ERP?

ERP/MES para PyMEs argentinas, pensado para correr **en tu oficina, red local o VPS** (sin nube obligatoria ni licencias por usuario): producción por etapas (MRP/MES), stock por movimientos con partida doble, POS, ventas/compras, contabilidad automática, sueldos LCT y facturación electrónica ante ARCA (ex AFIP), con **multi-empresa** (aislamiento por `empresa_id` dentro de una base y múltiples instancias por sesión: bases o schemas en PostgreSQL).

- **Node.js nativo con una sola dependencia runtime (`pg`)**: backend `node:http` + PostgreSQL 17+ (`DB_DRIVER=pg`, único motor soportado); frontend SPA en JS modular sin paso de compilación. Las bases SQLite legadas se convierten con `npm run pg:migrate-data`.
- **Credenciales cifradas en reposo** (`cryptoVault`): correo, canales CRM, Slack, WooCommerce, Mercado Libre, Mercado Pago y clave privada AFIP. Todo se muestra enmascarado y los valores legados en claro se re-cifran al guardar.

## Arquitectura en un vistazo

| Capa | Cómo está resuelta |
|---|---|
| **Persistencia** | Modelos declarativos por módulo (`src/modules/<módulo>/models.js`) → `BaseRepository` empresa-scoped, auditoría y timestamps automáticos. |
| **Eventos** | `src/modules/domainEvents.js`: los hechos del negocio (venta confirmada, nómina liquidada, baja de caja…) disparan efectos (stock, asientos, comisiones, tareas) y avisos. |
| **Trabajo en segundo plano** | Worker compartido `dispatchWorkerService` (.1): colas `mail`, `crm_outbox`, `telegram_polling`, `meli_preguntas`, `notificaciones_salientes`, `webhooks_reintentos`, `woo_polling`, `meli_polling`, `suscripciones_billing`, `asientos_recurrentes` (con pago automático opcional al confirmar), `sms_salientes`, `mensajes_programados`, `mensajes_recordatorios`, `envios_programados`, `cobranza_recordatorios`, `amortizacion_mensual`, `restore_drills` y `backups`, una corrida por base con guard anti-solape. Estado en `GET /api/sistema/worker-status` y en Configuración → Slack → «Cola y salud». |
| **Frontend** | Motores compartidos sobre metadata: `mountPageView`/`mountDetailView`/`mountViewSchema` (carcasa única), `renderDataTable`, `renderSpreadsheetTable`, `chartEngine`. Vistas declarativas como estándar (de DEVELOPMENT_RULES). |
| **Tema visual** | Tokens semánticos en `public/styles/tokens.css` (modo claro y `[data-theme="dark"]`); prohibido hex/rgba fuera de ese archivo (lo fuerza `npm run ui:audit`). |

## Módulos e integraciones

- **Producción (MRP/MES)**: recetas multinivel, órdenes por etapas con facón a taller (remitos, QC, consumo por lotes), capacidad de centros de trabajo y rendimiento.
- **Inventario**: movimientos inmutables y quants por lote (FEFO/FIFO), ubicaciones jerárquicas, series, ajuste de stock asistido, conteo cíclico guiado (foto → diferencias → ajuste aprobado) y existencias.
- **Etiquetas y spool**: diseñador de etiquetas (ZPL/TSPL/PDF) e impresoras térmicas con cola honesta (sin impresora = error visible, recupero de huérfanos), ticket ESC/POS con CP850 y ancho 58/80 mm.
- **Flotas y logística**: vehículos con vencimientos al calendario, hojas de ruta con paradas desde remitos (Google Maps/Waze, tracking postal) y credenciales logísticas cifradas por proveedor. En el menú, Flotas vive en **Inventario** y el **Margen consolidado** en **Tesorería**.
- **Legal**: sociedades/estatutos, expedientes judiciales y documentos privados cifrados (AES-256-GCM) con acceso por permiso.
- **Comercial**: ventas/compras con líneas reordenables, presupuestos, remitos, POS completo (sesión propia por cajero, escaneo, cobro mixto con recargos por medio de pago, redondeo de vuelto, cola offline con idempotencia, arqueo, ticket térmico), costos consolidados por canal y series propias por punto de venta.
- **CRM omnicanal**: pipeline de oportunidades, conversaciones bidireccionales, **Bandeja de consultas sin responder** (`/crm/bandeja`) con métricas de primera respuesta (FRT) en Analíticas, outbox multicanal y comisiones.
- **Contabilidad y tesorería**: partida doble automática (ventas, compras, stock, CMV, sueldos) con integridad en base de datos (Debe=Haber por trigger, cadena de hash de asientos, candado de períodos), Libro IVA, estados contables (flujo de efectivo y cambios en el patrimonio), cheques y eCheqs (con vencimiento en el Calendario), préstamos tomados con cronograma de cuotas que alimenta el flujo proyectado, carpetas de crédito bancarias con checklist, flujo de caja, conciliación, calendario fiscal por terminación de CUIT y cobranza automática escalonada.
- **Informes y bot**: BI a medida (ventas/compras/stock) con tableros, gráficos, pivote y exportación CSV/PDF; envíos programados por correo (resumen del dueño, tableros y reportes); pronóstico de ventas que sugiere compras y producción; alertas de desvío de presupuesto; y bot de Conversaciones/Slack con comandos gateados por permiso y consultas en lenguaje natural (`ia`) sobre herramientas de solo lectura.
- **Proyectos**: tablero Kanban con arrastrar y soltar, subtareas, dependencias, etiquetas, checklist liviano y timer en vivo por tarea; miembros con roles, hitos y sprints, Gantt, documentos con import/export Markdown y planillas integradas.
- **RRHH**: legajos, reclutamiento con conversión a empleado, CCT versionados, licencias (LCT + tipos por convenio, días corridos/hábiles), liquidación, LSD y F.931, reloj de fichaje por kiosco con PIN por empleado y reporte de control horario (PDF/CSV con llegadas tarde), bajas explícitas con telegramas/cartas documento, liquidación final con indemnizaciones y checklist de egreso.
- **Portal**: portal autenticado por contacto (`/mi-portal`) y enlaces públicos por token para consultar documentos y decidir presupuestos.
- **Integraciones vigentes** (detalle operativo en la [guía de Integraciones](https://sarthouse.github.io/vagnora-erp/#/INTEGRACIONES.md)):
  - **WooCommerce** y **Mercado Libre**: catálogo, precios, stock y pedidos con polling saliente; en MeLi además **preguntas y respuestas en la Bandeja del CRM** (cola `meli_preguntas`).
  - **Mercado Pago**: extracto y pagos espejo (comisiones e impuestos por rubro), sin crear cobros automáticos.
  - **WhatsApp/Meta**: webhook público opt-in con verificación de firma y atribución Click-to-WhatsApp (`ctwa_clid`); **Telegram**: envío saliente + polling `getUpdates` de respuestas.
  - **Slack**: avisos salientes por evento (incluidos caso cerrado, pago MP en revisión y error de backup) con reglas, umbrales y plantillas editables, más comandos entrantes firmados HMAC `/vagnora stock|caja|pendientes` (Configuración → Slack).
  - **Correo**: SMTP propio con plantillas, firmas y reintentos; **ARCA/AFIP**: WSAA/WSFE con CAE, QR fiscal y libros digitales.
  - **REST API v1 + webhooks genéricos** firmados (Configuración → Integraciones y su documentación OpenAPI in-app).
  - **Backups**: programados en cola (ZIP comprimido; frecuencia manual/diaria/semanal por destino y retención remota), con copia a Drive o **S3 compatible cifrada** (`VGNBKP1\0`), respaldo manual y descarga desde el historial, restauración verificada a una base nueva (registro o archivo) y tarjeta de salud/umbrales operativos.

## Inicio rápido y comandos

**Requisitos:** Node.js 22.5+ o 24 LTS y PostgreSQL 17+ alcanzable con baja latencia (co-ubicado o administrado cercano; es el motor por defecto). **Dependencias npm:** solo `pg` (driver PostgreSQL, se instala con `npm install`).

**Primeros 5 minutos (demo local):**

```bash
npm run demo         # levanta una base de ejemplo local
```

1. Abrí [http://localhost:3000](http://localhost:3000) e ingresá con `admin` / `admin123`.
2. Recorré el tutorial **“Tu primer día en Vagnora”** desde el botón de tutoriales (arriba a la derecha): empresa → contactos → productos → primera venta y primer cobro, todo con datos de ejemplo.
3. Para producción usá `npm start` (abajo): sin usuarios, el asistente de configuración crea la empresa y el primer administrador. El paso a paso completo está en [Primera implementación](docs/PRIMERA_IMPLEMENTACION.md).

```bash
npm start          # http://localhost:3000 (PORT configurable; al primer arranque se crea .env si falta)
npm test           # suite node:test (tests/*.test.js)
npm run audit      # reglas de arquitectura (scripts/auditRules.mjs)
npm run ui:audit   # baseline visual: 0 hex y 0 rgb/rgba fuera de tokens.css
npm run ui:screens # inventario de pantallas sobre motores (public/)
npm run audit:security   # auditoría de seguridad
npm run audit:code       # auditoría de código
npm run check      # audit + security + tests encadenados
npm run demo       # datos demo (scripts/demoSetup.mjs)
```

Al entrar por primera vez, el setup crea la empresa y el primer usuario administrador; el registro público nace inactivo pendiente de activación. La selección de base de datos es por cookie firmada `calc_db` o parámetro `?db=` (el servidor debe reiniciarse para tomar cambios de backend; el frontend puede requerir Ctrl+Shift+R por caché de módulos).

<details>
<summary>⚙️ Variables de entorno principales</summary>

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto HTTP | `3000` |
| `ALLOWED_HOSTS` | Hosts permitidos separados por coma (`*` en dev) | `localhost,127.0.0.1` |
| `SECRET_TOKEN` | Secreto HMAC para firma de cookies | *(cambiar en producción)* |
| `DB_MASTER_KEY` | Clave maestra del gestor de bases (`/bases-datos`) | *(cambiar en producción)* |
| `DATABASE_URL` | Conexión PostgreSQL (o `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`) | *(requerida)* |
| `PG_DB_MODE` | `database` (una base por instancia) o `schema` (un schema por instancia, p. ej. Supabase) | `database` |
| `DEFAULT_DB` | Nombre lógico de la base/instancia por defecto | `database` |
| `DB_DIR` | Directorio local de respaldos y certificados auxiliares AFIP | `./db` |
| `DISPATCH_INTERVAL_MS` | Intervalo del worker compartido de despacho | `60000` |
| `COOKIE_SECURE` | `true` detrás de HTTPS | `false` |
| `LOG_LEVEL` / `LOG_CONSOLE` / `LOG_TO_FILE` / `LOG_DIR` | Nivel y destinos de log | `info` / `true` / `true` / `./logs` |

</details>

## Documentación

**Sitio publicado: [https://sarthouse.github.io/vagnora-erp](https://sarthouse.github.io/vagnora-erp)** — documentación Docsify con buscador, modo claro/oscuro y manual ilustrado (`https://sarthouse.github.io/vagnora-erp/#/MANUAL.md`).

| Documento | Qué cubre / cuándo leerlo |
|---|---|
| [Integraciones](https://sarthouse.github.io/vagnora-erp/#/INTEGRACIONES.md) | **Empezar acá para configurar canales**: Telegram, WhatsApp/Meta, Mercado Libre, Slack, Woo/MP/AFIP y el worker compartido. |
| [`docs/COMPLETADOS.md`](docs/COMPLETADOS.md) | Changelog de lo ya entregado (una línea por ítem, con commits). |
| [`docs/ROADMAP_Y_SPECS_PENDIENTES.md`](docs/ROADMAP_Y_SPECS_PENDIENTES.md) | Trabajo pendiente y especificaciones accionables. |
| [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md) | Fuente de verdad normativa: SSOT, ORM, ACID, POO, frontend, flujo git (`dev` → `main`). |
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | Arquitectura estructural, ciclo transaccional y SPA. |
| [`docs/FLUJOS_FUNCIONALES.md`](docs/FLUJOS_FUNCIONALES.md) | Diagramas end-to-end, máquinas de estado y catálogo de eventos de dominio. |
| [`docs/SPECS_TECNICAS.md`](docs/SPECS_TECNICAS.md) | Modelos, endpoints y contratos de motores UI. |
| [`docs/COMPONENTES.md`](docs/COMPONENTES.md) | Catálogo de componentes UI reutilizables. |
| [Tokens de diseño](https://sarthouse.github.io/vagnora-erp/#/ui-tokens.md) | Tokens semánticos, modo oscuro y auditores visuales. |
| [Primera implementación](https://sarthouse.github.io/vagnora-erp/#/PRIMERA_IMPLEMENTACION.md) | Puesta en marcha: primera venta cobrada y primera compra pagada. |
| [Producción](https://sarthouse.github.io/vagnora-erp/#/PRODUCCION.md) | Checklist de salida a producción, operación y backup/restore. |
| [Manual de usuario](https://sarthouse.github.io/vagnora-erp/#/MANUAL.md) | Guía ilustrada por módulo, con pasos y capturas reales. |
| [Recorrido por módulos](https://sarthouse.github.io/vagnora-erp/#/MODULOS.md) | Capacidades por área: ventas/POS, MRP y rutas de stock, tesorería y crédito, RRHH y kiosco, proyectos y legal. |
| [Vagnora para tu industria](https://sarthouse.github.io/vagnora-erp/#/PRESENTACIONES.md) | Propuestas por rubro: gráficas, calzado, servicios, textil y carpintería. |
| [Resumen de versiones](https://sarthouse.github.io/vagnora-erp/#/CAMBIOS.md) | Qué trae cada release, de la 0.1 a la actual. |

## Licencia y contribución

Distribuido bajo licencia **GNU General Public License v3.0 (GPL-3.0)**. Ver [LICENSE](LICENSE). Para proponer cambios, ver [CONTRIBUTING.md](CONTRIBUTING.md) (rama `dev`, commits por tema, tests + auditoría y documentación en el mismo cambio).
