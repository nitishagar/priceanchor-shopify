import { getAppToken } from "./app-token";
import { getProduct, type ClientCall } from "./catalog";
import { wixRequest, type FetchFn } from "./transport";
import type { WixKitConfig } from "../config";

// Clears one variant's compare-at price: reads the product, nulls that
// variant's compareAtPrice, and PATCHes the full variants array plus options
// with the current revision (Wix overwrites variant arrays wholesale and
// requires options alongside variants). A variant with no compare-at price
// is a no-op success.
export async function clearVariantCompareAt(opts: {
  config: WixKitConfig;
  instanceId: string;
  productId: string;
  variantId: string;
  fetchFn?: FetchFn;
}): Promise<void> {
  const call: ClientCall = {
    config: opts.config,
    instanceId: opts.instanceId,
    fetchFn: opts.fetchFn,
  };
  const product = await getProduct({ ...call, productId: opts.productId });
  const variants = product.variantsInfo?.variants;
  if (!product.revision || !product.options || !variants) {
    throw new Error(
      "clearVariantCompareAt: product lacks revision, options, or variants",
    );
  }
  const target = variants.find((v) => v.id === opts.variantId);
  if (!target) {
    throw new Error(
      `clearVariantCompareAt: variant ${opts.variantId} not found`,
    );
  }
  if (!target.price || target.price.compareAtPrice == null) return;
  const next = variants.map((v) =>
    v.id === opts.variantId
      ? { ...v, price: { ...v.price, compareAtPrice: null } }
      : v,
  );
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  await wixRequest(`/stores/v3/products/${opts.productId}`, {
    config: opts.config,
    fetchFn: opts.fetchFn,
    method: "PATCH",
    authToken: token,
    body: {
      product: {
        id: opts.productId,
        revision: product.revision,
        options: product.options,
        variantsInfo: { variants: next },
      },
    },
  });
}
