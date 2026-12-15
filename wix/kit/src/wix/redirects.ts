import { getAppToken } from "./app-token";
import { wixRequest, WixApiError, type FetchFn } from "./transport";
import type { WixKitConfig } from "../config";

export interface WixRedirect {
  id: string;
  from: string;
  to: string;
  [key: string]: unknown;
}

interface RedirectCall {
  config: WixKitConfig;
  instanceId: string;
  fetchFn?: FetchFn;
}

// Creates a real 301. forceReplace makes repeats idempotent: re-creating the
// same redirect replaces the identical row Wix-side instead of failing.
export async function ensureRedirect(
  opts: RedirectCall & { redirect: { id: string; from: string; to: string } },
): Promise<WixRedirect> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  const data = await wixRequest("/seo-redirects-service/v1/create-redirect", {
    config: opts.config,
    fetchFn: opts.fetchFn,
    authToken: token,
    body: {
      redirect: opts.redirect,
      options: { forceReplace: true },
    },
  });
  const obj =
    typeof data === "object" && data !== null
      ? (data as { redirect?: unknown })
      : null;
  if (!obj || typeof obj.redirect !== "object" || obj.redirect === null) {
    throw new WixApiError(
      200,
      "bad_response",
      "Create Redirect returned no redirect",
    );
  }
  return obj.redirect as WixRedirect;
}

// Deletes a redirect by id. A 404 means it is already gone, which counts
// as done so the ensure pass converges.
export async function deleteRedirect(
  opts: RedirectCall & { redirectId: string },
): Promise<void> {
  const token = await getAppToken(opts.instanceId, {
    config: opts.config,
    fetchFn: opts.fetchFn,
  });
  try {
    await wixRequest(
      `/seo-redirects-service/v1/redirects/${opts.redirectId}`,
      {
        config: opts.config,
        fetchFn: opts.fetchFn,
        method: "DELETE",
        authToken: token,
      },
    );
  } catch (err) {
    if (err instanceof WixApiError && err.status === 404) return;
    throw err;
  }
}
