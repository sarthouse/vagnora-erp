<div align="center">
  <img src=".github/assets/logo.svg" alt="Vagnora — ERP & MES" width="560" />

  <p><strong>Idioma / Language:</strong> 🇪🇸 <a href="README.md">Español</a> | 🇺🇸 English</p>
</div>

> **Executive summary.** The full, up-to-date documentation is published in Spanish at **[https://sarthouse.github.io/vagnora-erp](https://sarthouse.github.io/vagnora-erp)** (landing) and its [guides](https://sarthouse.github.io/vagnora-erp/guias.html#/FIRST_IMPLEMENTATION.md). Start with the [Spanish README](README.md), then the [getting-started guide](https://sarthouse.github.io/vagnora-erp/guias.html#/FIRST_IMPLEMENTATION.md) and the [integrations guide](https://sarthouse.github.io/vagnora-erp/guias.html#/INTEGRACIONES.md). This file is a short orientation only, to avoid the two versions diverging.

## What is Vagnora ERP?

A local-first, open-source ERP/MES for Argentine SMEs: production planning by stages (MRP/MES), stock by immutable movements with double-entry accounting, POS, sales/purchases, payroll (LCT), and electronic invoicing before ARCA (ex AFIP). It runs on a single Node.js server with native SQLite — **zero npm dependencies** — and supports multi-company isolation (`empresa_id`) plus multiple `.sqlite` database files per session.

## Architecture at a glance

- **Backend**: declarative models per module (`src/modules/<module>/models.js`) over an empresa-scoped `BaseRepository`; `cryptoVault` for credentials at rest; a domain event bus (`src/modules/domainEvents.js`); and one shared background worker (`dispatchWorkerService`) for mail, CRM outbox, Telegram polling, Mercado Libre questions and Slack notifications.
- **Frontend**: a no-build ES-module SPA on shared engines (`mountPageView`, `renderDataTable`, `chartEngine`, …) with semantic design tokens (`public/styles/tokens.css`, light + `[data-theme="dark"]`).

## Modules & integrations today

Production (recipes, work orders, outsourced stages/facón), inventory by lot, sales/purchases, full POS, omnichannel CRM with an unanswered-inquiries inbox (`/crm/bandeja`) and first-response metrics, double-entry accounting, HR/payroll with versioned CCT agreements, and a contact portal. Integrations: WooCommerce and Mercado Libre (catalog, orders, stock; MeLi questions answered from the CRM inbox), Mercado Pago (statement mirror), WhatsApp/Meta opt-in webhook and Telegram polling, Slack notifications with editable templates, native SMTP mail, and ARCA/AFIP invoicing.

## Key commands

```bash
npm start          # http://localhost:3000
npm test           # node:test suite
npm run audit      # architecture rules
npm run ui:audit   # visual baseline (0 hex / 0 rgba outside tokens.css)
npm run ui:screens # screen inventory over shared engines
npm run check      # audit + security audit + tests
```

## Documentation

- [Spanish README](README.md) — full overview, environment variables and document map.
- [Getting started (EN)](https://sarthouse.github.io/vagnora-erp/guias.html#/FIRST_IMPLEMENTATION.md) — first complete operation, step by step.
- [Integrations guide (ES)](https://sarthouse.github.io/vagnora-erp/guias.html#/INTEGRACIONES.md) — how to configure each channel and where to check failures.
- Changelog and roadmap (ES): [`docs/COMPLETADOS.md`](docs/COMPLETADOS.md) · [`docs/ROADMAP_Y_SPECS_PENDIENTES.md`](docs/ROADMAP_Y_SPECS_PENDIENTES.md) · [Design tokens](https://sarthouse.github.io/vagnora-erp/guias.html#/ui-tokens.md).

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE).
