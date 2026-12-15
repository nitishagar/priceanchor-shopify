// Worker variables, validated once per request. CRON_SECRET is the only
// optional variable: requireCron answers 503 when it is unset. WIX_PLANS is
// checked for well-formed JSON here; entry validation is parsePlans (billing).
export class WixKitConfigError extends Error {
  readonly variable: string;
  constructor(variable: string, message: string) {
    super(`${variable}: ${message}`);
    this.name = "WixKitConfigError";
    this.variable = variable;
  }
}

declare global {
  interface Env {
    WIX_APP_ID?: string;
    WIX_APP_SECRET?: string;
    WIX_PUBLIC_KEY?: string;
    CRON_SECRET?: string;
    WIX_PLANS?: string;
    WIX_API_BASE_URL?: string;
  }
}

export interface WixKitConfig {
  appId: string;
  appSecret: string;
  publicKeyPem: string;
  cronSecret: string | null;
  plans: unknown[];
  apiBaseUrl: string;
}

export const DEFAULT_WIX_API_BASE_URL = "https://www.wixapis.com";

function need(value: string | undefined, name: string): string {
  if (value === undefined || value === "") {
    throw new WixKitConfigError(name, "is not set");
  }
  return value;
}

function isPemPublicKey(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith("-----BEGIN ") &&
    trimmed.includes("PUBLIC KEY-----") &&
    trimmed.includes("-----END ")
  );
}

export function loadConfig(env: Env): WixKitConfig {
  const appId = need(env.WIX_APP_ID, "WIX_APP_ID");
  const appSecret = need(env.WIX_APP_SECRET, "WIX_APP_SECRET");
  const publicKeyPem = need(env.WIX_PUBLIC_KEY, "WIX_PUBLIC_KEY");
  if (!isPemPublicKey(publicKeyPem)) {
    throw new WixKitConfigError("WIX_PUBLIC_KEY", "is not a PEM public key");
  }
  const plansRaw = need(env.WIX_PLANS, "WIX_PLANS");
  let plans: unknown;
  try {
    plans = JSON.parse(plansRaw);
  } catch {
    throw new WixKitConfigError("WIX_PLANS", "is not valid JSON");
  }
  if (!Array.isArray(plans)) {
    throw new WixKitConfigError("WIX_PLANS", "must be a JSON array");
  }
  const cronRaw = env.CRON_SECRET;
  const cronSecret = cronRaw === undefined || cronRaw === "" ? null : cronRaw;
  const apiBaseUrl = env.WIX_API_BASE_URL ?? DEFAULT_WIX_API_BASE_URL;
  return { appId, appSecret, publicKeyPem, cronSecret, plans, apiBaseUrl };
}
