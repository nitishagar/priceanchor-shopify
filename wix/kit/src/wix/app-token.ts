import type { WixKitConfig } from "../config";
import { wixRequest, WixApiError, type FetchFn } from "./transport";

// Per-instance app tokens, cached in isolate memory only (never D1) until
// expiry minus 60 s. Concurrent minters share one request (single-flight).
const appTokenCache = new Map<string, { token: string; expiresAt: number }>();
const appTokenInflight = new Map<string, Promise<string>>();

export function resetAppTokenCache(): void {
  appTokenCache.clear();
  appTokenInflight.clear();
}

export async function getAppToken(
  instanceId: string,
  opts: { config: WixKitConfig; fetchFn?: FetchFn },
): Promise<string> {
  const { config, fetchFn } = opts;
  const cached = appTokenCache.get(instanceId);
  if (cached && Date.now() < cached.expiresAt) return cached.token;
  const running = appTokenInflight.get(instanceId);
  if (running) return running;
  const mint = (async () => {
    try {
      const data = await wixRequest("/oauth2/token", {
        config,
        body: {
          grant_type: "client_credentials",
          client_id: config.appId,
          client_secret: config.appSecret,
          instance_id: instanceId,
        },
        fetchFn,
      });
      const obj =
        typeof data === "object" && data !== null
          ? (data as Record<string, unknown>)
          : {};
      if (
        typeof obj.access_token !== "string" ||
        typeof obj.expires_in !== "number"
      ) {
        throw new WixApiError(
          200,
          "bad_response",
          "Wix token endpoint returned an unexpected shape",
        );
      }
      const token = obj.access_token;
      const expiresAt = Date.now() + obj.expires_in * 1000 - 60_000;
      if (expiresAt > Date.now()) {
        appTokenCache.set(instanceId, { token, expiresAt });
      }
      return token;
    } finally {
      appTokenInflight.delete(instanceId);
    }
  })();
  appTokenInflight.set(instanceId, mint);
  return mint;
}
