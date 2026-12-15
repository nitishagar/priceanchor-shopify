import { getAppToken } from "./app-token";
import { wixRequest, WixApiError, type FetchFn } from "./transport";
import type { WixKitConfig } from "../config";

export interface WixInventoryItem {
  id: string;
  productId: string;
  variantId: string;
  inStock?: boolean;
  trackQuantity?: boolean;
  quantity?: number;
  availabilityStatus?: string;
  [key: string]: unknown;
}

export async function getInventoryItem(opts: {
  config: WixKitConfig;
  instanceId: string;
  itemId: string;
  fetchFn?: FetchFn;
}): Promise<WixInventoryItem> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = await wixRequest(
    `/stores/v3/inventory-items/${opts.itemId}`,
    {
      config: opts.config,
      fetchFn: opts.fetchFn,
      method: "GET",
      authToken: token,
    },
  );
  const obj =
    typeof data === "object" && data !== null
      ? (data as { inventoryItem?: unknown })
      : null;
  const item = obj && "inventoryItem" in obj ? obj.inventoryItem : data;
  if (
    typeof item !== "object" ||
    item === null ||
    typeof (item as WixInventoryItem).productId !== "string" ||
    typeof (item as WixInventoryItem).variantId !== "string"
  ) {
    throw new WixApiError(
      200,
      "bad_response",
      "Get Inventory Item returned no usable item",
    );
  }
  return item as WixInventoryItem;
}
