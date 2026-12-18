<div align="center">
  <img src=".github/assets/logo.svg" alt="Vagnora — ERP & Industrial MES" width="560" />

  <p><strong>Idioma / Language:</strong> 🇪🇸 <a href="README.md">Español</a> | 🇺🇸 English</p>

  <h3>Vagnora ERP: open-source system with MRP, MES, accounting and ARCA electronic invoicing for Argentine SMEs</h3>

  <p>
    <img src="https://img.shields.io/badge/Status-In%20development%20(v0.3.0)-orange?style=flat-square" alt="In development" />
    <img src="https://img.shields.io/badge/Licence-GPL--3.0-blue?style=flat-square" alt="GPL-3.0" />
    <img src="https://img.shields.io/badge/Node.js-22.5%2B%20%7C%2024-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/SQLite-Native%20(node%3Asqlite)-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="Native SQLite" />
    <img src="https://img.shields.io/badge/Dependencies-Zero%20external-2B6CB0?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Fiscal-ARCA%20(ex%20AFIP)-FFC241?style=flat-square&labelColor=0F1F2A" alt="ARCA / AFIP" />
    <img src="https://img.shields.io/badge/Deployment-Local%20%2F%20Zero%20Exposure-0F1F2A?style=flat-square" alt="Zero Exposure" />
  </p>

  <blockquote>
    <strong>Note:</strong> The project is currently in <strong>active development (v0.3.0)</strong>. Features and schemas may evolve before version <code>1.0</code>.
  </blockquote>

  <p>
    <a href="#-what-is-vanguard">What is Vagnora?</a> •
    <a href="#-main-modules">Modules</a> •
    <a href="#-tech-stack">Tech Stack</a> •
    <a href="#-quick-start-and-commands">Quick Start</a> •
    <a href="#-documentation-map">Documentation</a>
  </p>
</div>

---

## 💡 What is Vagnora?

**Vagnora ERP (`vagnora-erp`)** is an **ERP with MRP and MES** for SMEs in Argentina that unifies, in a single platform, **stage-based production planning (MRP/MES)**, **double-entry stock**, the **counter POS**, **sales and purchases**, **automatic accounting**, **LCT payroll** and **electronic invoicing at ARCA (ex AFIP)**.

It is designed for Argentine industrial and commercial SMEs that need a fast system on their local network, without depending on the cloud or paying per-user licences.

| Pillar | What it means in practice |
| :--- | :--- |
| ⚡ **No heavy dependencies** | Runs on **pure Node.js** and **native SQLite** (`node:sqlite`), with no external frameworks or separate database engines. |
| 🔒 **Zero Exposure** | It runs on an office server or LAN. Even **WooCommerce** and **Mercado Libre** sync is outbound-only, without opening ports to the internet. |
| 🇦🇷 **100% adapted to Argentina** | Electronic invoicing (CAE), fiscal QR codes, withholdings/perceptions, Digital VAT Book, Digital Payroll Book and LCT payslips. |
| 📒 **Automatic accounting** | Every sale, purchase, receipt, payment or delivery generates its double-entry journal entries and stock traceability without duplicate manual entry. |

---

## 🧩 Main Modules

### 1. 🏭 Manufacturing and Production (MES)
- **Recipes and Technical Sheets:** multilevel structures with inputs, labour, production stages, waste and cost history.
- **Size Curves and Variants:** matrix management of combinations (size, colour, material) over product templates.
- **Stage-based Production Orders:** follow-up in external/internal workshops with material consumption, partial progress, waste and automatic Purchase Order generation on shortages.

### 2. 📦 Inventory and Physical Traceability
- **Immutable Stock (`stock_quants`):** stock is computed only from recorded movements (`movimientos_stock`), with no direct balance editing.
- **Multi-warehouse:** physical warehouses (`DEP-CENTRAL`, `TALLER-EXT`, `PROD-TERM`) and virtual locations for full traceability.
- **Lots and Backorders:** lot traceability, partial receipts with automatic backorders and stock-flow projection.

### 3. 🛒 Commercial Circuit, POS, CRM and E-Commerce
- **Point of Sale (`/pos`) and Barcodes:** cash sessions, cash count, HID/input barcode reading (`barcodeScanner.js`), keyboard shortcuts (`F2–F12`), multi-payment receipts and `ESC/POS` or `PDF` tickets.
- **Sales and Purchases:** quotes, Purchase Orders, Invoices, Delivery Notes (`R` with CAI and `X`) and linked Credit Notes with automatic stock returns and current-account allocation.
- **Omnichannel CRM, Communications and Commissions:** opportunity funnel (`/crm/pipeline`) with stage detail view and multiple products of interest, loss reasons with automatic restock waitlist, omnichannel history on contacts, Outbox with adapters (`FluentCRM`, `WhatsApp`, `Telegram`, `Mailchimp`), RFM analytics (`/crm/analiticas`) and per-sale commissions (`/crm/comisiones`) settleable to Payroll or Suppliers.
- **Projects, Productivity, Documents, BlockEditor and Contracts:** unified project management (`/proyectos`), milestones, subtasks, dependencies, Gantt view, timesheets and the **Today/My scope** inside Tasks (`/tareas?scope=hoy`), unified calendar (`/proyectos/calendario`), **BlockEditor** with `/` commands (`/text`, `/table`, `/checklist`, etc.), wiki knowledge base, files, contracts with clauses and native electronic signature (`/firmar/:token`), typed spreadsheets with safe formulas (`/proyectos/hojas`) and custom boards (`/proyectos/tableros`).
- **Cost of Goods Sold (CMV):** automatic CMV entries on confirming or annulling sale deliveries.
- **Price Lists and Terms:** per-customer/supplier rates, payment terms, discounts, surcharges, coupons and freight.
- **WooCommerce and Mercado Libre Integration:** outbound bidirectional sync (without exposing the server) of catalog, orders, customers, prices and automatic post-commit stock updates.
- **Mercado Pago Integration:** account statement (`settlement_report`) and mirror payments with fees, instalment costs and taxes classified by category, without automatically creating sales or receipts.

### 4. 💰 Accounting, Treasury, Fixed Assets and Payroll
- **Double-Entry Accounting:** configurable chart of accounts (RI, Monotributo, Exempt), decoupled entries via domain events, N-to-N allocations, multi-currency exchange differences, bank reconciliation and year-end closing.
- **Treasury and Cheque Portfolio:** cash, banks, wallets, transfers, multi-method receipts/payments and a full physical/eCheq cheque cycle (in portfolio, deposited, endorsed, rejected and own deferred) with projected cash flow.
- **Fixed Assets:** asset registration, monthly depreciation calculation and consolidated entry, and disposal.
- **Payroll (Argentina):** employee master data, labour contracts, national holidays, LCT vacation balances, approval flow and monthly absence calendar, work entries (50%/100% overtime, worked holidays, bonuses), settlement with contribution caps, accounting accrual by sector, legal payslips (Art. 140 LCT) and TXT export for the **Digital Payroll Book (ARCA)** and **F.931**.

### 5. 🧾 Argentine Fiscal Localisation (ARCA / AFIP)
- **Electronic Invoicing (`WSAA` / `WSFEv1` / `WSCDC`):** CMS/PKCS#7 cryptographic signature, access-ticket cache, CAE request, Issuer × Receiver validation (`fiscalRules.js`), RG 5003/21 legends and fiscal QR code.
- **Taxes and Digital Books:** withholding/perception calculation (IIBB / Income Tax / VAT), PDF withholding certificates and export for the **Digital VAT Book**, **SICORE** and **SIFERE**.

### 6. 📄 Native PDF Engine, Labels, Spool and Data Exchange
- **PDF generation with no external libraries:** own engine (`PdfDocument` + OOP architecture over `BasePrintDocument` and `PdfTheme`) with `A4`/`A5`/`ticket80`/`ticket58` support, multi-page pagination, QR codes and unified institutional headers.
- **Labels and Print Spool:** `ZPL`, `TSPL` and multi-column `PDF` export (presets with/without price, price lists, lots, locations and quants), EAN-13 generation and printer/`print_jobs` queue management in `/config`.
- **Import, Export and REST API v1 / Webhooks:** atomic CSV bulk loading, JSON round-trip exchange between databases (`jsonExchangeService`), CSV export from grids, public REST `/api/v1/*` API with API Keys, per-permission ACL, native booleans (`true`/`false`), server-side pagination, `cf_*` filters, OpenAPI documentation and `HMAC-SHA256`-signed configurable Webhooks.

---

## 🛠️ Tech Stack

| Layer / Aspect | Technology / Criterion |
|---|---|
| **Runtime** | Node.js ESM (`22.5+` / `24 LTS`), **zero external dependencies** (`package.json` with no `dependencies`) |
| **Static typing** | Pure JS with JSDoc; `tsconfig.json` is used only for static checking in development, **with no build step** and no emitted TypeScript |
| **Database** | Native SQLite (`node:sqlite`, `WAL` mode), multi-company by CUIT (`empresa_id`) and per-session `.sqlite` file manager |
| **Backend** | Native `node:http` + Vertical Modular Monolith (`ModuleRegistry` DAG of 18 modules, `src/modules/<mod>/`, declarative per-module ACL), multi-database/multi-company `AsyncLocalStorage`, OOP services with DI and REST API v1 + Webhooks |
| **Frontend** | Modular Vanilla ESM SPA (`public/modules/<mod>/`, declarative micro-router, UI engines in `public/lib/engine/`, `BlockEditor` and `tourEngine.js`) |
| **PDF printing** | Native PDF 1.4 generator (`src/core/print/pdfBuilder.js`) + fiscal QR, no external libraries |
| **Integrations** | ARCA/AFIP (`WSAA`/`WSFEv1`/`Padrón A5`/`WSCDC`), WooCommerce and Mercado Libre (outbound workers), Mercado Pago (statement and mirror payments) |

---

## 🚀 Quick Start and Commands

```powershell
# 1. Configure the environment: on first run the .env file is generated for you (active SECRET_TOKEN + the rest commented out)

# 2. Start the server (default http://localhost:3000) or double-click iniciar.bat (Windows)
npm start

# 3. Full test suite (node:test)
node --test tests/*.test.js

# 4. Architecture and security audits
node scripts/auditRules.mjs
node scripts/securityAudit.mjs
```

> **Windows / PowerShell note:** if `npm test` is blocked by execution policy, use `node --test`.

<details>
<summary>⚙️ Main environment variables (generated into <code>.env</code> on first run)</summary>

| Variable | Description | Default |
|---|---|---|
| `PORT` | HTTP server port | `3000` |
| `ALLOWED_HOSTS` | Comma-separated allowed hosts (`*` in dev) | `localhost,127.0.0.1` |
| `SECRET_TOKEN` | HMAC secret for signing session cookies (`calc_sid`, `calc_db`) | *(must change)* |
| `DB_MASTER_KEY` | Master key to administer and switch database instances | *(must change)* |
| `DEFAULT_DB` | Default SQLite database name in `DB_DIR/<name>.sqlite` | `database` |
| `DB_DIR` | Directory for SQLite databases and AFIP XML files (isolated to `os.tmpdir()` in tests) | `./db` |
| `COOKIE_SECURE` | Set `true` behind HTTPS | `false` |
| `LOG_LEVEL` | Log level (`info`, `warn`, `error`, `debug`) | `info` |
| `LOG_CONSOLE` | Console output | `true` |
| `LOG_TO_FILE` | Persist logs to files (`app-*.log`, `error-*.log`) | `true` |
| `LOG_DIR` | Log folder | `./logs` |

</details>

---

## 📊 Current Status and Limits

- **Verified coverage:** business logic, state machines, double-entry accounting, location/quant stock, multi-company, payroll, native PDF, REST API v1, Webhooks, native SMTP and security are covered by **254 automated tests** (`node --test tests/*.test.js`), plus continuous static audits (`auditRules.mjs` and `securityAudit.mjs`).
- **External integrations in tests:** **ARCA/AFIP** (`WSAA`/`WSFEv1`/`Padrón`/`WSCDC`), **WooCommerce**, **Mercado Libre** and **SMTP** clients are validated locally with network mocks; before enabling real fiscal production in a company, a test issuance with a real certificate against ARCA homologation is required.
- **Concurrency:** SQLite in `WAL` mode with `busy_timeout` is designed for office/workshop installs with low-to-medium write concurrency (1 to 5 seats).

---

## ❓ Frequently Asked Questions (FAQ)

**Is there an open-source ERP for Argentina with ARCA (ex AFIP) electronic invoicing?**
Yes. Vagnora ERP implements in pure Node.js the `WSAA` authentication flow, `WSFEv1` CAE requests (including `CondicionIVAReceptorId`, perceptions/taxes, foreign currency `CanMisMonExt`, services, FCE MiPyME and associated receipts), A5 Padron queries and `WSCDC` constalation, plus the Digital VAT Book, SICORE, SIFERE and the Digital Payroll Book.

**How does it sign CMS/PKCS#7 for WSAA using only `node:crypto`?**
The `src/modules/afip/services/afipCrypto.js` module builds the ASN.1/DER structures of the PKCS#7 `SignedData` and signs the XML `TRA` with the RSA 2048 private key via `crypto.createSign('RSA-SHA256')`, avoiding dependencies on external binaries such as `node-forge`.

**Can it be used without internet or opening router ports?**
Yes. All daily operation (POS, stock, MRP/MES, accounting, PDFs and thermal printers) runs local-first in the office. External integrations (WooCommerce, Mercado Libre and SMTP) work outbound via polling/outbox, without exposing incoming ports.

**How does it handle multiple CUITs or legal names?**
It has two independent levels: within a single SQLite database it supports multiple companies/CUITs (`empresa_id` isolated by `AsyncLocalStorage` context) and, additionally, includes a per-session multi-database manager to separate or duplicate full `.sqlite` files.

**Why is there a `tsconfig.json` if the project does not use TypeScript?**
Code runs directly in Node.js and in the browser with no transpilation or build step. `tsconfig.json` is used only to enable static type checking (`checkJs`) over JSDoc annotations in development.

---

## 📚 Documentation Map

> **Guiding principle:** [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md) is the **single source of truth (SSOT)** for code, OOP, ORM, ACID and frontend rules. The documents in `docs/` cover visual architecture, functional flows, technical specifications and roadmap without duplicating rules.

| Document | Contents |
|---|---|
| [`docs/DEVELOPMENT_RULES.md`](docs/DEVELOPMENT_RULES.md) | Strict development rules: SSOT, ORM, ACID, SOLID/OOP, Seed, Verification, Frontend and git flow (`dev` branch, topic commits, merge to `main`) |
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | Layered architecture, transactional lifecycle (`SAVEPOINT` + `domainBus`), SPA and modular CSS |
| [`docs/FLUJOS_FUNCIONALES.md`](docs/FLUJOS_FUNCIONALES.md) | End-to-end diagrams (`stateDiagram-v2` / `flowchart`), Impact Matrix and `domainBus` catalogue |
| [`docs/SPECS_TECNICAS.md`](docs/SPECS_TECNICAS.md) | `erDiagram` by domain (`MODELS`), `/api/*` endpoint catalogue, AR Fiscal and UI engine contracts |
| [`docs/ROADMAP_Y_SPECS_PENDIENTES.md`](docs/ROADMAP_Y_SPECS_PENDIENTES.md) | Actionable technical specifications for upcoming implementations |
| [`docs/COMPLETADOS.md`](docs/COMPLETADOS.md) | Changelog of closed specifications (one line per item) |
| [`docs/COMPONENTES.md`](docs/COMPONENTES.md) | UI component library: catalogue, layers and usage conventions |
| [`docs/PRIMERA_IMPLEMENTACION.md`](docs/PRIMERA_IMPLEMENTACION.md) | First-implementation guide: suggested steps, tips and integrations (Spanish) |
| [`docs/PRODUCCION.md`](docs/PRODUCCION.md) | Production go-live checklist, operations, backup/restore and pentesting (internal and external) |

---

## 📄 Licence

Distributed under the **GNU General Public Licence v3.0 (GPL-3.0)**. See [LICENSE](LICENSE).
