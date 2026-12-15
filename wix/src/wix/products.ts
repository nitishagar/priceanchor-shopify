import type { WixKitConfig } from "#kit/config";
import { getAppToken } from "#kit/wix/app-token";
import type { WixProduct } from "#kit/wix/catalog";
import { wixRequest, type FetchFn } from "#kit/wix/transport";

export interface QueryProductsPage {
  products: WixProduct[];
  nextCursor?: string;
}

// One page of POST /stores/v3/products/query (up to 100 products). The kit's
// queryProducts follows cursors to the end, but the resumable sync walk
// needs page control: start from the saved cursor, stop at the per-run cap.
export async function queryProductsPage(opts: {
  config: WixKitConfig;
  instanceId: string;
  cursor?: string;
  limit?: number;
  fields?: string[];
  fetchFn?: FetchFn;
}): Promise<QueryProductsPage> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = (await wixRequest("/stores/v3/products/query", {
    config: opts.config,
    fetchFn: opts.fetchFn,
    authToken: token,
    body: {
      fields: opts.fields ?? [],
      query: {
        cursorPaging: {
          limit: opts.limit ?? 100,
          ...(opts.cursor ? { cursor: opts.cursor } : {}),
        },
      },
    },
  })) as {
    products?: WixProduct[];
    pagingMetadata?: { cursors?: { next?: string } };
  };
  return {
    products: data.products ?? [],
    nextCursor: data.pagingMetadata?.cursors?.next ?? undefined,
  };
}
