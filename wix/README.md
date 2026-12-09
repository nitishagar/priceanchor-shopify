# PriceAnchor on Wix (branch `wix-port`)

Wix App Market port of PriceAnchor: records price history from Wix's event
stream and shows the correct prior price on the storefront (EU 30-day lowest
price, US 90-day former price). One Cloudflare Worker + one D1 database.

This directory is a self-contained project: own `package.json` and lockfile,
own tsconfigs, own CI job (`wix-validate`). The Shopify app at the repo root
is untouched except the four isolation edits (`tsconfig.json`, `vitest.config.ts`,
`.eslintrc.cjs`, `.gitignore`) that exclude `wix/` from the root tooling.

## Layout

- `src/worker.ts` — Worker entry (Phase 2)
- `src/schema.ts` — app tables (Phase 2)
- `src/engine/` — byte-identical copies of `app/lib/pricing.ts` and
  `app/lib/guard-settings.ts` (pinned by `test/unit/engine-parity.test.ts`)
- `src/services/`, `src/routes/`, `src/webhooks.ts` — capture, sync,
  storefront, dashboard API (Phases 2–4)
- `dashboard/` — merchant dashboard SPA sources (Phase 4)
- `plugin/` — `priceanchor-wix` custom element + the copied
  `priceanchor.js` engine and locales (Phase 3)
- `kit/` — vendored `nitishagar/wix-app-kit` base; never hand-edit
  (pinned by the generated `test/kit-integrity.test.ts`)
- `migrations/` — `0001_kit.sql` (vendored) + `0002_priceanchor.sql` (Phase 2)
- `test/unit/`, `test/integration/` — port tests
- `scripts/check-shopify-baseline.mjs` — guards the root suite (125 tests)

## Commands (run from `wix/`)

- `npm run validate` — typecheck (3 configs) → lint → unit →
  integration (real local Worker + D1) → build (dashboard, plugin, Worker)
- `npm test` / `npm run test:integration` — unit / integration suites

## Variables

Copy `.dev.vars.example` to `.dev.vars` (git-ignored):

- `WIX_APP_ID`, `WIX_APP_SECRET` — from the Wix Dev Center app.
- `WIX_PUBLIC_KEY` — the app's public key (PEM) for webhook verification.
- `CRON_SECRET` — shared secret for `POST /cron` (also in GitHub secrets
  for `wix-cron.yml`).
- `WIX_PLANS` — JSON array of `{plan, productId, name}` for `free`
  (empty productId), `standard`, and `unlimited` (GUID product ids from
  the Dev Center listing).
- `WIX_API_BASE_URL` — defaults to `https://www.wixapis.com`.

## Running locally

```sh
cd wix
npm ci
npm run validate   # typecheck (3 configs) → lint → unit → integration → build
npx wrangler dev   # serves the Worker + dashboard + plugin locally
```

## Deploying (manual)

Deploy and merge are manual steps, never automated:

1. Create the D1 database (`npx wrangler d1 create priceanchor-wix`) and
   replace the placeholder `database_id` in `wrangler.jsonc`; set the
   production secrets (`npx wrangler secret put ...`).
2. `npm run build && npx wrangler deploy` (applies `migrations/`).
3. Set `WIX_APP_URL` in GitHub secrets so `wix-cron.yml` triggers `/cron`.
4. Build the plugin with the production base URL and app id:
   `PRICEANCHOR_API_BASE=https://<worker> PRICEANCHOR_APP_ID=<app-id>
   npm run build`.

## Wix app setup (manual, Dev Center)

- Permissions: `SCOPE.STORES.PRODUCT_READ` always;
  `SCOPE.STORES.PRODUCT_WRITE` only when merchants use auto-clear.
- Webhooks to register: Product Created, Product Updated, Product Deleted,
  App Instance Installed, App Instance Removed, Paid Plan Purchased,
  Paid Plan Changed, Paid Plan Auto Renewal Cancelled, Purchased Item
  Invoice Status Updated — all delivered to `POST /webhook`.
- Site Plugin: tag `priceanchor-wix`, script URL
  `https://<worker>/plugin/priceanchor-wix.js`, on the Stores product
  page price slots; settings panel URL
  `https://<worker>/plugin/settings.html`.
- Dashboard page URL: `https://<worker>/dashboard/`.

## Dev Center values (prepared for submission)

Domain proposal (user confirms): `priceanchor-app.applair.in`.

| Field | Value |
|---|---|
| Webhook callback | `https://priceanchor-app.applair.in/webhook` |
| Dashboard URL | `https://priceanchor-app.applair.in/dashboard/` |
| Plugin tag | `priceanchor-wix` |
| Plugin script URL | `https://priceanchor-app.applair.in/plugin/priceanchor-wix.js` |
| Settings panel URL | `https://priceanchor-app.applair.in/plugin/settings.html` |
| Product-page slots | `product-page-details-1` … `-9`, then `product-page-top`, `product-page-media-1`, `product-page-bottom` |
| Plans | Free $0; Standard $3.99/mo; Unlimited $5.99/mo |
| Permissions | `SCOPE.STORES.PRODUCT_READ` (+ `SCOPE.STORES.PRODUCT_WRITE` for auto-clear) |

Webhooks (display name → `eventType` literal):

| Register | Literal |
|---|---|
| Product Created | `wix.stores.catalog.v3.product_created` |
| Product Updated | `wix.stores.catalog.v3.product_updated` |
| Product Deleted | `wix.stores.catalog.v3.product_deleted` |
| App Instance Installed | `AppInstalled` |
| App Instance Removed | `AppRemoved` |
| Paid Plan Purchased | `wix.app_management.v1.paid_plan_purchased` (inferred; M4 confirms) |
| Paid Plan Changed | `wix.app_management.v1.paid_plan_changed` (inferred; M4 confirms) |
| Paid Plan Auto Renewal Cancelled | `wix.app_management.v1.paid_plan_auto_renewal_cancelled` (inferred; M4 confirms) |
| Purchased Item Invoice Status Updated | `wix.app_management.v1.purchased_item_invoice_status_updated` (inferred; M4 confirms) |

## Phase status

- Phase 1: skeleton, engine parity, vendored base.
- Phase 2: price capture — webhook handlers, plan limits + reconcile,
  prior-price computation, resumable product sync (queryProducts walk +
  query-variants prices), Worker entry, daily cron workflow.
- Phase 3: storefront — `GET /storefront/prior` (guarded, live prices +
  history lines, locale strings, Wix-only CORS, 60 s caches),
  `priceanchor-wix` custom element (cheapest/selected variant, unchanged
  engine render), settings page, dashboard build shell.
- Phase 4: dashboard — Overview / Products / Settings / Plan
  pages, dashboard API (overview, products, settings, CSV export,
  dashboard-triggered auto-clear), stale-guard service, hit counters.
  `npm run validate` is fully green.
