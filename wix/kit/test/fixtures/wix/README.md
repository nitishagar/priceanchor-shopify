# Wix fixture provenance

Verbatim copies of Wix's documented examples (never hand-edited):

- `product-created.example.json`, `product-deleted.example.json`,
  `product-updated.rest-body.example.json` — from
  `research/2026-12-06-wix-app-market-port/primary-docs/examples/`
- `example-inventory-item-{created,updated,deleted}-data.json` — verbatim V3
  inner examples from `research_notes/Wix token webhook verification/`
- `token-info-request.json`, `token-info-response.json`,
  `create-access-token-request.json`, `create-access-token-response.json` —
  wire shapes from the same notes (SDK wire code)

Constructed from the documented schemas (no Wix example exists for these
endpoint shapes; field names follow the reference pages):

- `product-query-page.json` — Query Products page (note: no variant data,
  per the docs) + cursor paging metadata
- `product-get.json` — Get Product with variants, prices, media, URL
- `product-query-variants.json` — Query Variants page for the two example
  products (prices match `product-get.json` so mixed reads agree; the L
  variant keeps `inventoryStatus: null`, as the live API can return)
- `inventory-item-get.json` — Get Inventory Item
- `redirect-create-response.json` — Create Redirect response
- `app-instance-paid.json`, `app-instance-free.json` — Get App Instance
- `checkout-response.json` — Get Checkout URL response
- `billing-purchased.json`, `billing-changed.json`, `billing-cancelled.json`,
  `invoice-status.json` — billing webhook payloads (values from the docs'
  own examples)
- `install-installed.json`, `install-removed.json` — install webhook payloads

The old `inventory-item-stock-status-updated.example.txt` V1 example is
deliberately not copied; the V3 inventory examples above supersede it.
