// Webhook eventType literals, the exact strings Wix puts on the envelope.
// Provenance is per literal: SDK-confirmed literals come from the services'
// own wire code, third-party-confirmed from integration guides, and inferred
// literals follow the documented dotted form and MUST be confirmed on the dev
// site (S5-P2-M4). Anything unlisted lands as ignored and shows up in the
// dashboard's unhandled list, so a wrong guess is visible, never silent.
export const STORES_EVENT_TYPES = {
  productCreated: "wix.stores.catalog.v3.product_created",
  productUpdated: "wix.stores.catalog.v3.product_updated",
  productDeleted: "wix.stores.catalog.v3.product_deleted",
  inventoryCreated: "wix.stores.catalog.v3.inventory_item_created",
  inventoryUpdated: "wix.stores.catalog.v3.inventory_item_updated",
  inventoryDeleted: "wix.stores.catalog.v3.inventory_item_deleted",
  inventoryStockStatusUpdated:
    "wix.stores.catalog.v3.inventory_item_stock_status_updated",
} as const;

export const BILLING_EVENT_TYPES = {
  // Confirmed: @wix/sdk webhooks registry + integration guides (legacy short forms).
  installed: "AppInstalled",
  removed: "AppRemoved",
  // Inferred: dotted modern form by analogy with confirmed siblings; M4 confirms.
  purchased: "wix.app_management.v1.paid_plan_purchased",
  changed: "wix.app_management.v1.paid_plan_changed",
  cancelled: "wix.app_management.v1.paid_plan_auto_renewal_cancelled",
  invoice: "wix.app_management.v1.purchased_item_invoice_status_updated",
} as const;
