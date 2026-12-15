# PriceAnchor — App Market Listing Draft

Source of truth for the Dev Center listing. Domains under applair.in are
proposed; the user confirms or changes them at submission.

## Identity

- **Name:** PriceAnchor
- **Tagline:** EU Omnibus lowest-price tracking from automatic price history.
- **Category:** Stores
- **Prerequisites:** Wix Stores

## Description

PriceAnchor records every price change automatically, per variant, via
webhooks plus a nightly sync. When a price drops, shoppers see the lowest
price of the last 30 days next to the reduction, as the EU Omnibus
directive requires.

- Omnibus lowest-price history per variant
- Prior-price line on reductions
- Percent-off computed from the prior
- Stale-sale guard with auto-clear
- CSV evidence export
- Configurable stale thresholds

This app is a tool, not legal or tax advice.

## Pricing (Wix Billing — names must match exactly)

- Free $0: 25 tracked products
- Standard $3.99/mo: 250 tracked products
- Unlimited $5.99/mo: unlimited tracking

## URLs

- Dashboard: `https://priceanchor-app.applair.in/dashboard`
- Privacy: `https://priceanchor-app.applair.in/privacy`
- Support: `https://priceanchor-app.applair.in/support` + `hello@applair.in`
- Terms: `https://priceanchor-app.applair.in/terms`
- Pricing: `https://priceanchor-app.applair.in/pricing` (external pricing page URL)

## Screenshots (1200×900, five to six files in `screenshots/`)

`NN-name.png`: dashboard overview, products table, storefront line,
settings, stale guard, plan.

## Contact (Dev Center Contact Info)

- Support: `hello@applair.in`
- Billing: `hello@applair.in`
- Urgent: `hello@applair.in` + phone `+91-9821200201`
- Rationale: `support@` is not routed (Cloudflare check 2026-12-15); the
  same `hello@`×3 mapping passed AI review on RestockRoute, so no new
  aliases are needed.

## Pricing benefits (Dev Center, max 4 per plan, paste exact)

- Free: (1) Track up to 25 products with automatic price history;
  (2) Show the 30-day lowest price on every price reduction;
  (3) Per-variant price snapshots from webhooks and nightly sync.
- Standard: (1) Track up to 250 products with automatic price history;
  (2) Export full price history as CSV evidence;
  (3) Flag stale compare-at anchors with configurable thresholds;
  (4) Show the 30-day lowest price on every price reduction.
- Unlimited: (1) Track unlimited products with automatic price history;
  (2) Export full price history as CSV evidence;
  (3) Flag stale compare-at anchors and auto-clear stale sales;
  (4) Configurable stale-sale thresholds.

## Media

- Screenshots: `screenshots/01-main.png` … `screenshots/06-plan.png`
  (1200×900 PNG, brand theme navy/cream/saffron, populated data).
- Promotional banner: `banner.jpg` (540×360 JPG, no text/logo).
- Video (YouTube): <pending owner upload; paste URL here + Dev Center>
- Plugin icon: `plugin-icon.png` (1000×1000 PNG, brand mark) → Dev Center
  Extensions > Site Plugin > Market listing > Icon.
- Plugin teaser: "Show the 30-day lowest price next to every price
  reduction on Wix Stores product pages."
