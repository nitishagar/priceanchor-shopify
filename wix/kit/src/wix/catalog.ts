import type { WixKitConfig } from "../config";
import { getAppToken } from "./app-token";
import { wixRequest, WixApiError, type FetchFn } from "./transport";

export interface WixMoney {
  amount: string;
  currency?: string;
  formattedAmount?: string;
  [key: string]: unknown;
}

export interface WixVariantPrice {
  actualPrice?: WixMoney;
  compareAtPrice?: WixMoney | null;
  priceAfterDiscount?: WixMoney;
  [key: string]: unknown;
}

export interface WixVariantChoice {
  optionChoiceIds?: unknown;
  optionChoiceNames?: {
    optionName?: string;
    choiceName?: string;
    renderType?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface WixVariant {
  id: string;
  visible?: boolean;
  choices?: WixVariantChoice[];
  price?: WixVariantPrice;
  inventoryStatus?: { inStock?: boolean } | null;
  [key: string]: unknown;
}

export interface WixProduct {
  id: string;
  revision?: string;
  name?: string;
  slug?: string;
  visible?: boolean;
  currency?: string;
  createdDate?: string;
  updatedDate?: string;
  url?: { relativePath?: string; url?: string };
  media?: { items?: Array<{ image?: { url?: string } }> };
  directCategoriesInfo?: Array<{ id?: string }>;
  inventory?: { availabilityStatus?: string };
  variantsInfo?: { variants?: WixVariant[] };
  options?: unknown[];
  [key: string]: unknown;
}

export interface ClientCall {
  config: WixKitConfig;
  instanceId: string;
  fetchFn?: FetchFn;
}

async function authed(opts: ClientCall): Promise<{
  config: WixKitConfig;
  token: string;
  fetchFn: FetchFn | undefined;
}> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  return { config: opts.config, token, fetchFn: opts.fetchFn };
}

// Queries every product, following cursors to the end at 100 per call.
// NOTE: query responses carry no variant data (per the docs); per-variant
// prices come from Get Product or the Read-Only Variants API.
export async function queryProducts(
  opts: ClientCall & {
    fields?: string[];
    filter?: unknown;
    sort?: unknown;
  },
): Promise<WixProduct[]> {
  const { config, token, fetchFn } = await authed(opts);
  const out: WixProduct[] = [];
  let cursor: string | undefined;
  do {
    const data = (await wixRequest("/stores/v3/products/query", {
      config,
      fetchFn,
      authToken: token,
      body: {
        fields: opts.fields ?? [],
        query: {
          cursorPaging: {
            limit: 100,
            ...(cursor ? { cursor } : {}),
          },
          ...(opts.filter ? { filter: opts.filter } : {}),
          ...(opts.sort ? { sort: opts.sort } : {}),
        },
      },
    })) as {
      products?: WixProduct[];
      pagingMetadata?: { cursors?: { next?: string } };
    };
    out.push(...(data.products ?? []));
    cursor = data.pagingMetadata?.cursors?.next ?? undefined;
  } while (cursor);
  return out;
}

export async function getProduct(
  opts: ClientCall & { productId: string; fields?: string[] },
): Promise<WixProduct> {
  const { config, token, fetchFn } = await authed(opts);
  const fields = opts.fields ?? [];
  const query = fields.length === 0 ? "" : `?fields=${fields.join(",")}`;
  const data = await wixRequest(
    `/stores/v3/products/${opts.productId}${query}`,
    { config, fetchFn, method: "GET", authToken: token },
  );
  const obj =
    typeof data === "object" && data !== null
      ? (data as { product?: unknown })
      : null;
  const product = obj && "product" in obj ? obj.product : data;
  if (typeof product !== "object" || product === null) {
    throw new WixApiError(200, "bad_response", "Get Product returned no product");
  }
  return product as WixProduct;
}
