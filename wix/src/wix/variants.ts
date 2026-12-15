import type { WixKitConfig } from "#kit/config";
import { getAppToken } from "#kit/wix/app-token";
import { wixRequest, type FetchFn } from "#kit/wix/transport";

export interface ReadOnlyVariantMoney {
  amount?: string;
  [key: string]: unknown;
}

export interface ReadOnlyVariantPrice {
  actualPrice?: ReadOnlyVariantMoney;
  compareAtPrice?: ReadOnlyVariantMoney | null;
  [key: string]: unknown;
}

export interface ReadOnlyVariantProductData {
  productId: string;
  name?: string;
  slug?: string;
  visible?: boolean;
  currency?: string;
  revision?: string;
  [key: string]: unknown;
}

export interface ReadOnlyVariant {
  variantId: string;
  visible?: boolean;
  sku?: string;
  price?: ReadOnlyVariantPrice;
  inventoryStatus?: { inStock?: boolean } | null;
  productData?: ReadOnlyVariantProductData;
  [key: string]: unknown;
}

export interface QueryVariantsPage {
  variants: ReadOnlyVariant[];
  nextCursor?: string;
}

// One page of POST /stores/v3/products/query-variants (up to 1,000
// variants): the bulk price source Query Products cannot provide. Unique key
// is (productData.productId, variantId); variantId alone is not unique.
export async function queryVariantsPage(opts: {
  config: WixKitConfig;
  instanceId: string;
  productIds?: string[];
  cursor?: string;
  limit?: number;
  fields?: string[];
  fetchFn?: FetchFn;
}): Promise<QueryVariantsPage> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = (await wixRequest("/stores/v3/products/query-variants", {
    config: opts.config,
    fetchFn: opts.fetchFn,
    authToken: token,
    body: {
      fields: opts.fields ?? ["CURRENCY"],
      query: {
        cursorPaging: {
          limit: opts.limit ?? 1000,
          ...(opts.cursor ? { cursor: opts.cursor } : {}),
        },
        ...(opts.productIds
          ? { filter: { "productData.productId": { $in: opts.productIds } } }
          : {}),
      },
    },
  })) as {
    variants?: ReadOnlyVariant[];
    pagingMetadata?: { cursors?: { next?: string } };
  };
  return {
    variants: data.variants ?? [],
    nextCursor: data.pagingMetadata?.cursors?.next ?? undefined,
  };
}
