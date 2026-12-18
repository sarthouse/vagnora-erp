<div align="center">
  <img src=".github/assets/logo.svg" alt="Vagnora — ERP & MES Industrial" width="560" />

  <p><strong>Idioma / Language:</strong> 🇪🇸 Español | <a href="README.en.md">🇺🇸 English</a></p>

  <h3>Vagnora ERP: sistema open source con MRP, MES, contabilidad y facturación ARCA para PyMEs argentinas</h3>

  <p>
    <img src="https://img.shields.io/badge/Estado-En%20desarrollo%20(v0.3.0)-orange?style=flat-square" alt="En desarrollo" />
    <img src="https://img.shields.io/badge/Licencia-GPL--3.0-blue?style=flat-square" alt="GPL-3.0" />
    <img src="https://img.shields.io/badge/Node.js-22.5%2B%20%7C%2024-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/SQLite-Nativo%20(node%3Asqlite)-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite Nativo" />
    <img src="https://img.shields.io/badge/Dependencias-Cero%20externas-2B6CB0?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Fiscal-ARCA%20(ex%20AFIP)-FFC241?style=flat-square&labelColor=0F1F2A" alt="ARCA / AFIP" />
    <img src="https://img.shields.io/badge/Despliegue-Local%20%2F%20Cero%20Exposici%C3%B3n-0F1F2A?style=flat-square" alt="Cero Exposición" />
  </p>

  <blockquote>
    <strong>Nota:</strong> El proyecto se encuentra actualmente en <strong>desarrollo activo (v0.3.0)</strong>. Las funcionalidades y esquemas pueden evolucionar antes de alcanzar la versión <code>1.0</code>.
  </blockquote>

  <p>
    <a href="#-qu%C3%A9-es-vanguard">¿Qué es Vagnora?</a> •
    <a href="#-m%C3%B3dulos-principales">Módulos</a> •
    <a href="#-stack-t%C3%A9cnico">Stack Técnico</a> •
    <a href="#-inicio-r%C3%A1pido-y-comandos">Inicio Rápido</a> •
    <a href="#-mapa-de-documentaci%C3%B3n">Documentación</a>
  </p>
</div>

---

## 💡 ¿Qué es Vagnora?

**Vagnora ERP (`vagnora-erp`)** es un sistema **ERP con MRP y MES** para PyMEs de Argentina que unifica en una sola plataforma la **planificación y producción por etapas (MRP/MES)**, el **stock por partida doble**, el **POS de mostrador**, las **ventas y compras**, la **contabilidad automática**, los **sueldos LCT** y la **facturación electrónica ante ARCA (ex AFIP)**.

Está pensado para PyMEs industriales y comerciales de Argentina que necesitan un sistema rápido en red local, sin depender de la nube ni pagar licencias por usuario.

| Pilar | Qué significa en la práctica |
| :--- | :--- |
| ⚡ **Sin dependencias pesadas** | Funciona con **Node.js puro** y **SQLite nativo** (`node:sqlite`), sin frameworks externos ni motores de base de datos aparte. |
| 🔒 **Cero Exposición** | Corre en un servidor de oficina o red local. Incluso la sincronización con **WooCommerce** y **Mercado Libre** se hace de forma saliente, sin abrir puertos a internet. |
| 🇦🇷 **100% Adaptado a Argentina** | Facturación electrónica (CAE), códigos QR fiscales, retenciones/percepciones, Libro IVA Digital, Libro de Sueldos Digital y recibos LCT. |
| 📒 **Contabilidad Automática** | Cada venta, compra, cobro, pago o entrega de mercadería genera sus asientos de partida doble y trazabilidad de stock sin carga manual doble. |

---

## 🧩 Módulos Principales

### 1. 🏭 Manufactura y Producción (MES)
- **Recetas y Fichas Técnicas:** Estructuras multinivel con insumos, mano de obra, etapas productivas, mermas e historial de costos.
- **Curvas de Talles y Variantes:** Gestión matricial de combinaciones (talle, color, material) sobre plantillas de producto.
- **Órdenes de Producción por Etapas:** Seguimiento en taller externo/interno con consumo de materiales, avances parciales, mermas y generación automática de Órdenes de Compra ante faltantes.

### 2. 📦 Inventario y Trazabilidad Física
- **Stock Inmutable (`stock_quants`):** Las existencias se calculan únicamente a partir de movimientos registrados (`movimientos_stock`), sin edición directa de saldos.
- **Multi-Depósito:** Depósitos físicos (`DEP-CENTRAL`, `TALLER-EXT`, `PROD-TERM`) y ubicaciones virtuales para trazabilidad completa.
- **Lotes y Backorders:** Trazabilidad por lote, recepciones parciales con generación automática de backorders y proyección de flujo de stock.

### 3. 🛒 Circuito Comercial, POS, CRM y E-Commerce
- **Punto de Venta (`/pos`) y Código de Barras:** Sesiones de caja, arqueo, lectura HID/input de códigos de barras (`barcodeScanner.js`), atajos de teclado (`F2–F12`), cobros multipago y tickets `ESC/POS` o `PDF`.
- **Ventas y Compras:** Presupuestos, Órdenes de Compra, Facturas, Remitos (`R` con CAI y `X`) y Notas de Crédito vinculadas con devolución automática de stock e imputación en cuenta corriente.
- **CRM Omnicanal, Comunicaciones y Comisiones:** Embudo de oportunidades (`/crm/pipeline`) con vista detalle por etapas y múltiples productos de interés, motivos de pérdida con lista de espera automática por reposición de stock, historial omnicanal en contactos, Outbox con adaptadores (`FluentCRM`, `WhatsApp`, `Telegram`, `Mailchimp`), analíticas RFM (`/crm/analiticas`) y comisiones por venta (`/crm/comisiones`) liquidables a Nómina o Proveedores.
- **Proyectos, Productividad, Documentos, BlockEditor y Contratos:** Gestión unificada de proyectos (`/proyectos`), hitos, subtareas, dependencias, vista Gantt, partes de horas y alcance personal **Hoy/Mías** dentro de Tareas (`/tareas?scope=hoy`), calendario unificado (`/proyectos/calendario`), **BlockEditor** con comandos `/` (`/texto`, `/tabla`, `/checklist`, etc.), base de conocimiento wiki, expedientes, contratos con cláusulas y firma electrónica nativa (`/firmar/:token`), hojas de cálculo tipadas con fórmulas seguras (`/proyectos/hojas`) y tableros personalizados (`/proyectos/tableros`).
- **Costo de Mercadería Vendida (CMV):** Asientos automáticos de CMV al confirmar o anular entregas de venta.
- **Listas de Precios y Condiciones:** Tarifas por cliente/proveedor, términos de pago, descuentos, recargos, cupones y fletes.
- **Integración WooCommerce y Mercado Libre:** Sincronización saliente bidireccional (sin exponer el servidor) de catálogo, órdenes, clientes, precios y actualización automática de stock post-commit.
- **Integración Mercado Pago:** extracto de cuenta (`settlement_report`) y pagos espejo con comisiones, costo de cuotas e impuestos clasificados por rubro, sin crear ventas ni cobros automáticamente.

### 4. 💰 Contabilidad, Tesorería, Activos Fijos y Nómina
- **Contabilidad de Partida Doble:** Plan de cuentas configurable (RI, Monotributo, Exento), asientos desacoplados por eventos de dominio, imputaciones N-a-N, diferencia de cambio multimoneda, conciliación bancaria y cierre de ejercicio.
- **Tesorería y Cartera de Cheques:** Cajas, bancos, billeteras, transferencias, cobros/pagos multimétodo y ciclo completo de cheques físicos/eCheqs (en cartera, depositados, endosados, rechazados y propios diferidos) con flujo de caja proyectado.
- **Activos Fijos (Bienes de Uso):** Alta patrimonial, cálculo y asiento consolidado de amortizaciones mensuales y baja de bienes.
- **Nómina y Sueldos (Argentina):** Padrón de empleados, contratos laborales, feriados nacionales, saldos de vacaciones LCT, flujo de aprobación y calendario mensual de ausencias, entradas de trabajo (horas extras 50%/100%, feriados trabajados, premios), liquidación con topes previsionales, devengamiento contable por sector, recibos legales (Art. 140 LCT) y exportación TXT para **Libro de Sueldos Digital (ARCA)** y **F.931**.

### 5. 🧾 Localización Fiscal Argentina (ARCA / AFIP)
- **Facturación Electrónica (`WSAA` / `WSFEv1` / `WSCDC`):** Firma criptográfica CMS/PKCS#7, caché de tickets de acceso, solicitud de CAE, validación Emisor × Receptor (`fiscalRules.js`), leyendas RG 5003/21 y código QR fiscal.
- **Impuestos y Libros Digitales:** Cálculo de retenciones y percepciones (IIBB / Ganancias / IVA), certificados de retención en PDF y exportación para **Libro IVA Digital**, **SICORE** y **SIFERE**.

### 6. 📄 Motor PDF Nativo, Etiquetas, Spool e Intercambio de Datos
- **Generación PDF sin librerías externas:** Motor propio (`PdfDocument` + arquitectura POO sobre `BasePrintDocument` y `PdfTheme`) con soporte `A4`/`A5`/`ticket80`/`ticket58`, paginación multipágina, códigos QR y encabezados institucionales unificados.
- **Etiquetas y Spool de Impresión:** Exportación `ZPL`, `TSPL` y `PDF` multi-columna (presets con/sin precio, listas de precios, lotes, ubicaciones y quants), generación de EAN-13 y gestión de impresoras y cola `print_jobs` en `/config`.
- **Importación, Exportación y REST API v1 / Webhooks:** Carga masiva atómica desde CSV, intercambio JSON round-trip entre bases (`jsonExchangeService`), exportación CSV desde grillas, API REST pública `/api/v1/*` con API Keys, ACL por permiso, booleanos nativos (`true`/`false`), paginación server-side, filtros `cf_*`, documentación OpenAPI y Webhooks firmados con `HMAC-SHA256` configurables en Configuración.

---

## 🛠️ Stack Técnico

| Capa / Aspecto | Tecnología / Criterio |
|---|---|
| **Runtime** | Node.js ESM (`22.5+` / `24 LTS`), **cero dependencias externas** (`package.json` sin `dependencies`) |
| **Tipado estático** | JS puro con JSDoc; `tsconfig.json` se usa solo para chequeo estático en desarrollo, **sin paso de compilación** ni TypeScript emitido |
| **Base de datos** | SQLite nativo (`node:sqlite`, modo `WAL`), multiempresa por CUIT (`empresa_id`) y gestor de archivos `.sqlite` por sesión |
| **Backend** | `node:http` nativo + Monolito Modular Vertical (`ModuleRegistry` DAG de 18 módulos, `src/modules/<mod>/`, ACL declarativa por módulo), `AsyncLocalStorage` multi-base/multiempresa, servicios POO con DI y REST API v1 + Webhooks |
| **Frontend** | SPA Vanilla ESM modular (`public/modules/<mod>/`, micro-router declarativo, motores UI en `public/lib/engine/`, `BlockEditor` y `tourEngine.js`) |
| **Impresión PDF** | Generador PDF 1.4 nativo (`src/core/print/pdfBuilder.js`) + QR fiscal, sin librerías externas |
| **Integraciones** | ARCA/AFIP (`WSAA`/`WSFEv1`/`Padrón A5`/`WSCDC`), WooCommerce y Mercado Libre (workers salientes), Mercado Pago (extracto y pagos espejo) |

---

## 🚀 Inicio Rápido y Comandos

```powershell
# 1. Configurar entorno: al primer arranque se genera el .env solo (SECRET_TOKEN activo + resto comentado)

# 2. Iniciar servidor (default http://localhost:3000) o doble clic en iniciar.bat (Windows)
npm start

# 3. Suite completa de tests (node:test)
node --test tests/*.test.js

# 4. Auditorías de arquitectura y seguridad
node scripts/auditRules.mjs
node scripts/securityAudit.mjs
```

> **Nota Windows / PowerShell:** si `npm test` está bloqueado por política de ejecución, usar `node --test`.

<details>
<summary>⚙️ Variables de entorno principales (generadas en <code>.env</code> al primer arranque)</summary>

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto HTTP del servidor | `3000` |
| `ALLOWED_HOSTS` | Hosts permitidos separados por coma (`*` en dev) | `localhost,127.0.0.1` |
| `SECRET_TOKEN` | Secreto HMAC para firma de cookies (`calc_sid`, `calc_db`) | *(obligatorio cambiar)* |
| `DB_MASTER_KEY` | Clave maestra para gestión de bases de datos (`/bases-datos`) | *(obligatorio cambiar)* |
| `DEFAULT_DB` | Base SQLite por defecto en `DB_DIR/<nombre>.sqlite` | `database` |
| `DB_DIR` | Directorio de bases SQLite y XML AFIP (en tests se aísla en `os.tmpdir()`) | `./db` |
| `COOKIE_SECURE` | Activar `true` detrás de HTTPS | `false` |
| `LOG_LEVEL` | Nivel de log (`info`, `warn`, `error`, `debug`) | `info` |
| `LOG_CONSOLE` | Salida de logs a consola | `true` |
| `LOG_TO_FILE` | Persistencia de logs en archivos (`app-*.log`, `error-*.log`) | `true` |
| `LOG_DIR` | Carpeta de logs | `./logs` |

</details>

---

## 📊 Estado actual y límites

- **Cobertura verificada:** la lógica de negocio, máquinas de estado, partida doble, stock por ubicaciones/quants, multiempresa, nómina, PDF nativo, REST API v1, Webhooks, SMTP nativo y seguridad cuentan con **254 tests automáticos** (`node --test tests/*.test.js`), más auditorías estáticas continuas (`auditRules.mjs` y `securityAudit.mjs`).
- **Integraciones externas en tests:** los clientes de **ARCA/AFIP** (`WSAA`/`WSFEv1`/`Padrón`/`WSCDC`), **WooCommerce**, **Mercado Libre** y **SMTP** están validados localmente con mocks de red; antes de habilitar producción fiscal real en una empresa es necesario realizar una emisión de prueba con certificado real contra homologación de ARCA.
- **Concurrencia:** SQLite en modo `WAL` con `busy_timeout` está pensado para instalaciones de oficina/taller de baja a mediana concurrencia simultánea de escritura (1 a 5 puestos).

---

## ❓ Preguntas frecuentes (FAQ)

**¿Existe un ERP open source para Argentina con facturación electrónica ARCA (ex AFIP)?**
Sí. Vagnora ERP implementa en Node.js puro el flujo de autenticación `WSAA`, solicitud de CAE en `WSFEv1` (incluyendo `CondicionIVAReceptorId`, percepciones/tributos, moneda extranjera `CanMisMonExt`, servicios, FCE MiPyME y comprobantes asociados), consulta de Padrón A5 y constatación `WSCDC`, además de Libro IVA Digital, SICORE, SIFERE y Libro de Sueldos Digital.

**¿Cómo firma CMS/PKCS#7 para WSAA usando solo `node:crypto`?**
El módulo `src/modules/afip/services/afipCrypto.js` construye las estructuras ASN.1/DER del `SignedData` PKCS#7 y firma el `TRA` XML con la clave privada RSA 2048 mediante `crypto.createSign('RSA-SHA256')`, evitando depender de binarios externos o librerías como `node-forge`.

**¿Se puede usar sin internet o sin abrir puertos en el router?**
Sí. Toda la operación diaria (POS, stock, MRP/MES, contabilidad, PDFs e impresoras térmicas) corre local-first en la oficina. Las integraciones externas (WooCommerce, Mercado Libre y SMTP) funcionan de manera saliente por polling/outbox, sin exponer puertos entrantes.

**¿Cómo maneja múltiples CUITs o razones sociales?**
Tiene dos niveles independientes: dentro de una misma base SQLite soporta múltiples empresas/CUITs (`empresa_id` aislado por contexto `AsyncLocalStorage`) y, además, incluye un gestor multi-base por sesión para separar o duplicar archivos `.sqlite` completos.

**¿Por qué hay un `tsconfig.json` si el proyecto no usa TypeScript?**
El código se ejecuta directo en Node.js y en el navegador sin transpilación ni build step. `tsconfig.json` se utiliza únicamente para habilitar validación estática de tipos (`checkJs`) sobre anotaciones JSDoc en desarrollo.

---

## 📚 Mapa de Documentación

> **Principio rector:** [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md) es la **única fuente de verdad (SSOT)** para las reglas de código, POO, ORM, ACID y frontend. Los documentos en `docs/` cubren arquitectura visual, flujos funcionales, especificaciones técnicas y roadmap sin duplicar reglas.

| Documento | Contenido |
|---|---|
| [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md) | Reglas estrictas de desarrollo: SSOT, ORM, ACID, SOLID/POO, Seed, Verificación, Frontend y flujo git (rama `dev`, commits por tema, integración a `main`) |
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | Arquitectura en capas, ciclo de vida transaccional (`SAVEPOINT` + `domainBus`), SPA y CSS modular |
| [`docs/FLUJOS_FUNCIONALES.md`](docs/FLUJOS_FUNCIONALES.md) | Diagramas end-to-end (`stateDiagram-v2` / `flowchart`), Matriz de Impacto y catálogo `domainBus` |
| [`docs/SPECS_TECNICAS.md`](docs/SPECS_TECNICAS.md) | `erDiagram` por dominios (`MODELS`), catálogo de endpoints `/api/*`, Fiscal AR y contratos de motores UI |
| [`docs/ROADMAP_Y_SPECS_PENDIENTES.md`](docs/ROADMAP_Y_SPECS_PENDIENTES.md) | Especificaciones técnicas accionables para próximas implementaciones |
| [`docs/COMPLETADOS.md`](docs/COMPLETADOS.md) | Changelog de especificaciones cerradas (una línea por ítem) |
| [`docs/COMPONENTES.md`](docs/COMPONENTES.md) | Biblioteca de componentes UI: catálogo, capas y convenciones de uso |
| [`docs/PRIMERA_IMPLEMENTACION.md`](docs/PRIMERA_IMPLEMENTACION.md) | Guía de primera implementación: pasos sugeridos, tips e integraciones |
| [`docs/PRODUCCION.md`](docs/PRODUCCION.md) | Checklist de salida a producción, operación, backup/restore y pentesting (interno y externo) |

---

## 📄 Licencia

Distribuido bajo licencia **GNU General Public License v3.0 (GPL-3.0)**. Ver [LICENSE](LICENSE).
