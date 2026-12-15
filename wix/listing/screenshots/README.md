# Screenshots

Six PNG files at 1200×900, named `NN-name.png`, in upload order
(`01-main` first as the main image):

- `01-main.png` — main promotional hero (brand background, tagline,
  product UI + storefront line + dashboard stats)
- `02-overview.png` — populated dashboard Overview (Standard, 3/250,
  coverage start, 280 storefront requests, no unhandled types)
- `03-products.png` — populated Products table (priors, fresh/warn/stale
  flags, Export CSV)
- `04-line.png` — storefront product page with the plugin prior-price line
  (exact engine output for the seeded Everyday Tote data)
- `05-settings.png` — Settings page (guard ON, 60/75/90 thresholds,
  auto-clear note, Save)
- `06-plan.png` — Plan page (Current Standard, Unlimited upgrade)

Composed from live dev-install data plus exact engine output (the raw
dashboard grid concatenates stat text, so raw captures are not
submission-quality). All numbers match the seeded dev install; the
storefront line is the verbatim `priceanchor.js` render.
