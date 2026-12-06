import { getAppToken } from "./app-token";
import { wixRequest, WixApiError, type FetchFn } from "./transport";
import type { WixKitConfig } from "../config";

export interface AppInstanceBilling {
  packageName?: string;
  billingCycle?: string;
  timeStamp?: string;
  expirationDate?: string;
  autoRenewing?: boolean;
  invoiceId?: string;
  [key: string]: unknown;
}

export interface AppInstance {
  instanceId?: string;
  appName?: string;
  appVersion?: string;
  isFree?: boolean;
  billing?: AppInstanceBilling;
  permissions?: string[];
  [key: string]: unknown;
}

export interface AppInstanceSite {
  siteDisplayName?: string;
  locale?: string;
  paymentCurrency?: string;
  url?: string;
  siteId?: string;
  premium?: boolean;
  [key: string]: unknown;
}

export interface AppInstanceResponse {
  instance: AppInstance;
  site?: AppInstanceSite;
}

interface ManagementCall {
  config: WixKitConfig;
  instanceId: string;
  fetchFn?: FetchFn;
}

export async function getAppInstance(
  opts: ManagementCall,
): Promise<AppInstanceResponse> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = await wixRequest("/apps/v1/instance", {
    config: opts.config,
    fetchFn: opts.fetchFn,
    method: "GET",
    authToken: token,
  });
  const obj =
    typeof data === "object" && data !== null
      ? (data as Partial<AppInstanceResponse>)
      : null;
  if (!obj || typeof obj.instance !== "object" || obj.instance === null) {
    throw new WixApiError(
      200,
      "bad_response",
      "Get App Instance returned no instance",
    );
  }
  return obj as AppInstanceResponse;
}

// Opens a Wix checkout for one of our paid plans. Plans are monthly only;
// the free plan has no product and never reaches this call.
export async function getCheckoutUrl(
  opts: ManagementCall & { productId: string },
): Promise<string> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = await wixRequest("/apps/v1/checkout", {
    config: opts.config,
    fetchFn: opts.fetchFn,
    authToken: token,
    body: { productId: opts.productId, billingCycle: "MONTHLY" },
  });
  const url = (data as { checkoutUrl?: unknown } | null)?.checkoutUrl;
  if (typeof url !== "string" || !url) {
    throw new WixApiError(
      200,
      "bad_response",
      "Checkout returned no checkoutUrl",
    );
  }
  return url;
}
