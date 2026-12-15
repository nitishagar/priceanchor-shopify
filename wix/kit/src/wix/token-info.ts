import type { WixKitConfig } from "../config";
import { sha256Hex } from "../hash";
import { wixRequest, WixApiError, type FetchFn } from "./transport";

export type TokenRejectReason =
  | "inactive"
  | "wrong_app"
  | "unresolvable"
  | "rejected";

export class TokenRejectedError extends Error {
  readonly reason: TokenRejectReason;
  constructor(reason: TokenRejectReason = "rejected") {
    super("token rejected");
    this.name = "TokenRejectedError";
    this.reason = reason;
  }
}

export interface TokenInfo {
  instanceId: string | undefined;
  siteId: string | undefined;
  appId: string;
}

interface TokenCacheEntry {
  value: TokenInfo;
  expiresAt: number;
}

const tokenCache = new Map<string, TokenCacheEntry>();
const TOKEN_CACHE_CAP = 5000;
const TOKEN_CACHE_MAX_TTL_MS = 5 * 60 * 1000;

export function resetTokenCache(): void {
  tokenCache.clear();
}

// Validate a dashboard or storefront token through Wix Token Info. Results
// are cached in isolate memory only, keyed by the token hash: tokens are
// never written to D1 and never logged.
export async function validateToken(
  token: string,
  opts: { config: WixKitConfig; fetchFn?: FetchFn },
): Promise<TokenInfo> {
  const { config, fetchFn } = opts;
  const key = await sha256Hex(token);
  const cached = tokenCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  let data: unknown;
  try {
    data = await wixRequest("/oauth2/token-info", {
      config,
      body: { token },
      fetchFn,
    });
  } catch (err) {
    if (err instanceof WixApiError && err.status >= 400 && err.status < 500) {
      throw new TokenRejectedError("rejected");
    }
    throw err;
  }
  if (
    typeof data !== "object" ||
    data === null ||
    typeof (data as Record<string, unknown>).active !== "boolean"
  ) {
    throw new WixApiError(
      200,
      "bad_response",
      "Wix Token Info returned an unexpected shape",
    );
  }
  const obj = data as Record<string, unknown>;
  if (obj.active !== true) throw new TokenRejectedError("inactive");
  const clientId = obj.clientId;
  if (typeof clientId !== "string" || clientId !== config.appId) {
    throw new TokenRejectedError("wrong_app");
  }
  const instanceId =
    typeof obj.instanceId === "string" ? obj.instanceId : undefined;
  const siteId = typeof obj.siteId === "string" ? obj.siteId : undefined;
  if (instanceId === undefined && siteId === undefined) {
    throw new TokenRejectedError("unresolvable");
  }
  const info: TokenInfo = { instanceId, siteId, appId: clientId };
  const exp = typeof obj.exp === "number" ? obj.exp : undefined;
  const ttlMs =
    exp === undefined
      ? TOKEN_CACHE_MAX_TTL_MS
      : Math.min(exp * 1000 - 60_000 - Date.now(), TOKEN_CACHE_MAX_TTL_MS);
  if (ttlMs > 0) {
    if (tokenCache.size >= TOKEN_CACHE_CAP) {
      const oldest = tokenCache.keys().next();
      if (!oldest.done) tokenCache.delete(oldest.value);
    }
    tokenCache.set(key, { value: info, expiresAt: Date.now() + ttlMs });
  }
  return info;
}
