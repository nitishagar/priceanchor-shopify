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

Copy `.dev.vars.example` to `.dev.vars` (git-ignored). Paid-plan product ids
come from the Dev Center listing; the free plan has none.

## Phase status

- Phase 1: skeleton, engine parity, vendored base.
- Phase 2: price capture — webhook handlers, plan limits + reconcile,
  prior-price computation, resumable product sync (queryProducts walk +
  query-variants prices), Worker entry, daily cron workflow.
- Phase 3: storefront — `GET /storefront/prior` (guarded, live prices +
  history lines, locale strings, Wix-only CORS, 60 s caches),
  `priceanchor-wix` custom element (cheapest/selected variant, unchanged
  engine render), settings page, dashboard build shell.
- Phase 4 (this commit): dashboard — Overview / Products / Settings / Plan
  pages, dashboard API (overview, products, settings, CSV export,
  dashboard-triggered auto-clear), stale-guard service, hit counters.
  `npm run validate` is fully green.
