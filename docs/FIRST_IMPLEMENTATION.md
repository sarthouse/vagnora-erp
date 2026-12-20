# First implementation — Getting started guide

> Versión en español: [PRIMERA_IMPLEMENTACION.md](PRIMERA_IMPLEMENTACION.md)
>
> This guide takes a freshly cloned install to the first complete operation (a paid sale and a paid purchase), with the suggested order and the useful daily shortcuts. Normative development rules live in [`DEVELOPMENT_RULES.md`](DEVELOPMENT_RULES.md); functional detail, in [`FLUJOS_FUNCIONALES.md`](FLUJOS_FUNCIONALES.md).

## 1. Requirements and installation

- **Node.js 22.5+ or 24 LTS** (uses native `node:sqlite`). No npm dependencies: there is no `npm install` step.
- Clone the repo and prepare the environment:

```bash
npm start              # http://localhost:3000
```

- On first run the `.env` file is generated for you: it contains an active generated `SECRET_TOKEN` and every other variable **commented out with its description**. Uncomment and fill what you need —especially `DB_MASTER_KEY` (a long random value)—. Optional: `PORT`, `ALLOWED_HOSTS`, `COOKIE_SECURE=true` behind HTTPS, `DEMO_MODE=true` for the per-visitor isolated demo mode.
- **First run:** with no users yet, the login screen shows the **setup wizard**: you create the administrator user (username, full name, email, password). That account becomes a full administrator.
- **Demo mode:** `npm run demo` brings up a sample database (`admin` / `admin123`) to explore without loading real data.

## 2. Suggested initial loading order

1. **Company and fiscal setup:** in *Company Settings* fill legal name, CUIT and tax condition. In *Receipts and Sequences*, the points of sale and sequences (internal and fiscal) you will use, and the initial chart of accounts (RI / Monotributo / Exempt templates).
2. **Industry preset and apps:** in *Settings → Industry presets* pick your trade (general, footwear, print/graphic, textile, woodworking or technical service): it adds units, categories, attributes/variants, MRP stages and recommended apps without deleting anything, and is idempotent. Then enable only the apps you will use (*Applications and Modules*): disabled apps disappear from the menu and their routes answer 404.
3. **Users and permissions:** create groups by role before adding people. Useful presets already exist — *Seller* (collects but cannot annul or settle), *Treasury* (collects and pays), *Warehouse*, *Accountant*, *HR*, etc. Remember that annulling sales/purchases, settling commissions/payroll, stock adjustments and year-end closing have **fine-grained permissions**: plain `edit` no longer covers them.
3. **Inventory structure:** categories, units, variants and locations (with their code, e.g. `DEP-CENTRAL`) — everything is loaded in grids, with no intermediate forms.
4. **Catalog:** product templates (with default supplier and rates), variants with SKU and barcode (the EAN-13 can be generated right from the sheet), prices and minimum stock.
5. **Initial stock:** with the *Adjust / Load Stock* button in Stock levels (reason required; channelled through stock operations, never by editing balances by hand). If the product requires lot, loading already asks for it. **Do it with integrations off or stock publishing disabled** (see §4): if the channel is already syncing, every load publishes the available stock to the store.
6. **Contacts:** customers, suppliers and workshops in a single master file; each customer can have an assigned seller and external commission agent (that is where automatic commissions come from).
7. **Commercial terms:** price lists, payment terms and methods.

### Bulk import (CSV / JSON)

If you are coming from another system, do not load everything by hand: *Configuration → Import and Export* has CSV and JSON exchange templates per entity. Recommended order: **categories → contacts → products → recipes**. The chart of accounts comes from the fiscal template (step 1); if you import your own, use JSON.

- **Contacts (CSV or JSON):** download the template and fill one row per customer/supplier/workshop (`nombre` is required; `contacto_padre` + `tipo_contacto` create sub-contacts such as billing/delivery). In JSON the entity is `contactos` and supports *dry-run* and *upsert*.
- **Products (CSV or JSON):** templates with variants, SKU, cost, price, initial stock, supplier/supplier code and lead time. Suppliers are resolved by name, so import contacts **before** products.
- **Production recipes (CSV or JSON):** each row is an input line with its stage; rows with the same `plantilla_codigo` + `receta_nombre` group into one recipe. Inputs are looked up by SKU or name, so products go first.
- **Chart of accounts (JSON):** the `cuentas_contables` entity of the JSON exchange (categories, variants and the other entities are there too). With *dry-run* you preview the result before applying.

## 3. First complete circuit

**POS at the counter:** each cashier opens **their own session** (a drawer is never inherited from another user; supervisors see all open sessions). Tickets sold without a fiscal invoice stay in the **pending-CAE queue** shown in the header, with per-receipt retry. Payment-method surcharges/discounts and the change-rounding step are configurable in *Settings*; selling out of stock resolves product (record: Inherit/Allow/Block) > channel > company. With no connection, the sale goes to the local **offline queue** (provisional "Pending sync" ticket) and syncs automatically when the network returns, deduplicated by `client_tx_id`.

**Fleet and logistics:** register vehicles with ITV/insurance/route expirations (they appear in the Calendar), build the day's route sheet by adding stops from delivery notes (customer address/coordinates are copied automatically) and navigate each stop via Google Maps/Waze. Contacts can be geocoded manually (Nominatim) from their record. For postal tracking, the "Track shipment" button resolves the carrier link from the tracking code; Correo Argentino/Andreani credentials live encrypted under *Settings → Logistics*.

**HR end to end:** Recruitment (vacancies and candidates by stage, one-click conversion to employee) → employee record and leave → monthly payroll → at exit: explicit termination with date and cause, telegrams/registered letters filed under "Communications", final settlement (proportional SAC, accrued vacation, dismissal-month integration, notice pay, Art. 245 severance with cap/Vizzoti when configured) and the exit checklist (ARCA deregistration, payment within 4 business days and Art. 80 certificate within 30 calendar days, both alerted in the Calendar).


**Projects (planning and tracking):** tasks live on a drag-and-drop Kanban with subtasks, dependencies, filterable **tags** and a lightweight **checklist** inside each task. Each project admits **members with roles** (owner, contributor, observer) plus a "My projects" filter; milestones can be **sprints** with a start date and their own progress. The live **timer** on a task records minutes into `tarea_tiempos` when stopped, and workspace documents support **Markdown import/export** (.md) while HTML stays the internal format.

**Credit tools (Treasury):** cheques on hand and issued (including eCheqs) due dates appear in the **Calendar** and the projected cash flow. In *Treasury → Loans* you create a taken loan (lender, principal, total interest, number of installments and first due date): the system generates the **monthly installments** automatically (the last one absorbs rounding), projects them in the calendar and cash flow as outflows, and paying the last one closes the loan. For a bank application, create a **file** in Projects → Files, generate its **credit folder checklist** (balance sheet, income statement, VAT ledger, cash flow, by-laws and certificates) and print the cover + checklist as PDF from *Treasury → Loans → Credit folders*.

**Time clock (kiosk):** on the employee record you set a **PIN** (stored hashed, never shown), the **expected entry time** and the **grace minutes**. On a plant tablet or PC open `/fichaje` (full screen, no session): the worker enters badge number or CUIT/CUIL + PIN and records entry, exit or break; terminated employees cannot clock in. The **time control** report (PDF or CSV) exports from the employee record's Time clock tab: first entry, last exit, breaks, worked hours and **late arrivals** against the expected time plus grace.

1. **Purchase:** purchase order → receipt (stock operation) → supplier invoice → payment in Treasury. Receiving updates stock, costs and entries by itself.
2. **Sale:** quote or direct sale → lines (search by name, SKU or **scanning the barcode**) → confirm (automatic reservation/entry/COGS) → delivery → collection (multi-method, with withholdings and extra charges if applicable).
3. **Printing:** receipts, delivery notes, tickets and labels come from each sheet/list buttons. PDFs open in a **new tab** (no blob, no in-app viewer, per the single print engine); **thermal printers** go through the spool with honest status (no printer configured means an explicit Error job, never a fake completion), **CP850** encoding for accents/ñ and dynamic **58/80 mm** width from the configured printer.
4. **End of day:** cash/bank reconciled in *Treasury → Reconciliation* (import statement and reconcile; the amount/date auto-match helps).

## 4. Integrations: how to implement them

- **AFIP/ARCA (electronic invoicing):** always work in two rounds —**homologation first, production afterwards**— because each environment has its own certificate. Services to enable at the ARCA portal (*Fiscal Key Relationship Administration*, as an intermediary of your CUIT): **WSAA** (authentication), **WSFEv1** (electronic receipts); optional: **WSCDC** (acknowledge received receipts), **Padron A5** (CUIT registry lookup) and **FCE** (MiPyME credit invoices only).
  - **Homologation:** in *Electronic Invoicing → X.509 Certificates* pick the **Homologation** environment, generate the CSR (Common Name = your CUIT), submit the request at the ARCA portal (homologation environment), download the certificate and upload it (.crt/.pem) on the same screen —the private key is generated and stored in the database when you create the CSR—. Test the WSAA/WSFEv1 connection, configure points of sale/CAI and issue a test invoice: in homologation the CAE has no fiscal validity.
  - **Production:** repeat the whole process with the **Production** environment: **new CSR** (the homologation one does not work), new request at the ARCA portal with your real CUIT, new certificate and a fresh WSAA/WSFEv1 intermediary association. Upload the production certificate, configure the production points of sale/CAI and verify by issuing a real low-amount invoice; confirm it in ARCA's *My Receipts*.
  - **Typical errors:** mixing environments (homologation certificate against production, or vice versa), not associating the service at the portal, expired certificate (the screen warns when it expires within 30 days and shows red once expired: renew the CSR/certificate) and CUIT without the service enabled. Useful: *My Receipts* imports the ARCA CSV/XLSX for received purchases, and the CUIT padron completes customer data.
- **WooCommerce — first-time setup, in this order:**
  1. **Structure and catalog first:** categories, units and locations (§2), and the products —native via CSV **or** imported from WooCommerce, not both for the same product (they resolve by link/SKU and you can duplicate).
  2. **Store:** in *Online Channels → WooCommerce* create the store (URL + Consumer Key/Secret of the REST API with read/write permissions), pick the sales journal, stock location and price lists, which order statuses import as sales, and the **historical cutoff date** (below). Test the connection before continuing.
  3. **Import mirrors:** customers, products, coupons and methods (shipping/payment). Importing brings mirrors and creates local products with no stock; it does not move inventory.
  4. **Link:** each WooCommerce listing/variation links to an ERP product (in the store's *Products*, link button; the link is per store + item + variation and survives re-imports). Without a link, the order still creates the sale but stays flagged “requires product linking” and does not deduct stock from a real product.
  5. **Coupons, shipping and payments:** importing coupons/methods creates **WooCommerce mirrors**, not commercial records: local coupons (*Sales → Shipping, Coupons and Surcharges*) are created separately if you will use them outside WooCommerce —the imported sale still carries the discount as a line—, shipping methods are mapped there (*Shipping and Payments*) to an optional local product/service, and each gateway maps to a payment method + account for automatic collection. Surcharges are not imported as masters either: the order's `fee_lines` enter the sale as a surcharge line.
  6. **Only then:** load the initial stock (§2 step 5, with stock sync off or the store inactive), review it, and only afterwards enable polling and stock/price publishing. Stock publishes automatically post-commit, with no open ports.
- **Mercado Libre — first-time setup, in this order:**
  1. Create the app in Mercado Libre, enter App ID/Secret, and connect the account via OAuth from *Online Channels → Mercado Libre*. Pick journal, location, price list and collection account/method.
  2. Enable **test mode** and the **historical cutoff date** first: orders before the cutoff stay as query-only mirrors (no sale, collection or stock).
  3. Import listings and **link** them to ERP products (by store item/variation; the link wins over SKU). Without a link, a paid order still creates the sale but stays flagged for linking and does not reserve against a real product.
  4. With the initial stock already loaded and reviewed (§2 step 5), turn off test mode and enable polling. The published available quantity is always the real one (physical − reserved).
- **Mercado Pago:** credentials live in the database (never in `.env`), per account, in *Online Channels → Mercado Pago*. Link the treasury account (MP wallet) and the payment method: from there come the statement, mirror payments classified by category and the **online checkout link** (Checkout Pro) generated from the Collections tab of each sale with a balance.
- **Historical cutoff and initial stock (WooCommerce and Mercado Libre):** the cutoff is a date: every earlier order stays as a historical mirror —useful for analytics and customers— but **creates no sale, collection, reservation or stock movements**. That is why the safe order is: ① structure and catalog, ② link listings, ③ load the initial stock with polling and stock publishing **off**, ④ only then enable the integration. If you load stock with the channel live, every adjustment publishes the available quantity to the store instantly: correct if the ERP will be the source of truth, but it overwrites whatever stock the channel has today. And two prohibitions: never load initial stock while importing history, and never import the same SKU natively and from the channel.
- **Mail, API and Webhooks:** in *Configuration → REST API and Webhooks* create API keys with per-operation scopes and signed event subscriptions (HMAC). SMTP is configured in *Company Settings* (credentials stored in the DB, masked).
- **Barcode readers and printers:** any USB/Bluetooth HID reader works with nothing to install. **Scan** button in the top bar (resolves product/location/ticket on any screen) plus ambient scanning in POS, Operations and documents. Thermal printers: ZPL/TSPL over network (port 9100) or PDF from *Print settings*; labels use the product barcode or, if missing, its SKU/internal code.
- **Multi-store / multi-account:** WooCommerce, Mercado Libre and Mercado Pago support multiple stores/accounts per company, with one default per company; each sync respects the chosen store.

## 5. Day-to-day tips

- **Ctrl+K** opens the global search: screens, modules and **products by barcode/SKU/name**.
- **Density is single compact mode** (there is no toggle anymore): controls and rows are designed for data density.
- In tables, drag a header border to adjust width: **it saves automatically** (restore from the column picker).
- Filters, search and view mode live in the **URL**: reloading or sharing the link restores exactly what was on screen.
- **Backups:** the database is a SQLite file in `db/` — back it up by copying it with the server stopped (or from *Databases*, with the master key). Multi-company within one database ≠ multi-database: the latter is for separating full instances.
- **After updating code:** restart the server (the backend caches modules) and hard-refresh (`Ctrl+Shift+R`).
- **Project health:** `npm run check` runs architecture/security audits and the full test suite before closing a change. This guide tracks **v0.7.1** onward (including the Projects improvements, credit tools and time clock described in §3).

## 6. Common problems

| Symptom | Likely cause / fix |
|---|---|
| Login screen keeps appearing | Blocked cookie: check `ALLOWED_HOSTS` and try on `localhost` |
| “No connection to the server” | Server stopped or port busy (`PORT` in `.env`) |
| Backend changes are not reflected | Restart `npm start` (modules are cached at boot) |
| Frontend changes are not reflected | Hard refresh; if it persists, clear the browser cache for `localhost:3000` |
| PDF button opens nothing | The browser blocked the popup: the internal viewer no longer depends on new windows; if it persists, allow popups for the site |
| “Module disabled” | The app is turned off in *Applications and Modules* for this database: enable it there |
| `database is locked` error | Another instance writing: a single server instance per database |
