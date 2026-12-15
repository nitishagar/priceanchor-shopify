import type { WixKitConfig } from "#kit/config";
import { getAppToken } from "#kit/wix/app-token";
import { wixRequest, type FetchFn } from "#kit/wix/transport";

// BI events this port reports: two built-ins plus two allowlisted custom
// events. Billing-side events (APP_UPGRADED/CHARGE/FUNDS_RETURNED) are owned
// by Wix checkout and the vendored kit billing webhooks, never sent here.
export type BiEventName =
  | "APP_DASHBOARD_LOADED"
  | "PRIMARY_ACTION_PERFORMED"
  | "CUSTOM";

export type CustomBiEventName = "GUARD_SETTINGS_SAVED" | "STALE_CLEAR_RUN";

const CUSTOM_ALLOWLIST: ReadonlySet<string> = new Set([
  "GUARD_SETTINGS_SAVED",
  "STALE_CLEAR_RUN",
]);

export interface BiEventOptions {
  customEventName?: CustomBiEventName;
  eventData?: Record<string, string>;
  fetchFn?: FetchFn;
}

// One BI event over POST /apps/v1/bi-event with the per-instance app token.
// Built-ins send exactly {eventName[, eventData]}; CUSTOM requires an
// allowlisted customEventName. eventData values must be strings (no PII,
// tokens, or raw IDs — callers pass counts/flags only).
export async function sendBiEvent(
  config: WixKitConfig,
  instanceId: string,
  eventName: BiEventName,
  opts?: BiEventOptions,
): Promise<void> {
  const eventData = opts?.eventData;
  if (eventData !== undefined) {
    for (const [key, value] of Object.entries(eventData)) {
      if (typeof value !== "string") {
        throw new TypeError(`BI eventData value for ${key} must be a string`);
      }
    }
  }
  let body: Record<string, unknown>;
  if (eventName === "CUSTOM") {
    const customEventName = opts?.customEventName;
    if (!customEventName || !CUSTOM_ALLOWLIST.has(customEventName)) {
      throw new TypeError("CUSTOM BI events need an allowlisted customEventName");
    }
    body = { eventName, customEventName };
  } else {
    body = { eventName };
  }
  if (eventData !== undefined) {
    body = { ...body, eventData };
  }
  const authToken = await getAppToken(instanceId, {
    config,
    fetchFn: opts?.fetchFn,
  });
  await wixRequest("/apps/v1/bi-event", {
    config,
    method: "POST",
    authToken,
    body,
    fetchFn: opts?.fetchFn,
  });
}

// Best-effort wrapper: BI failures are logged and never thrown, so
// telemetry can never break a user flow. The log carries the event name
// only — never tokens, PII, or raw IDs.
export async function safeSendBiEvent(
  config: WixKitConfig,
  instanceId: string,
  eventName: BiEventName,
  opts?: BiEventOptions,
): Promise<void> {
  try {
    await sendBiEvent(config, instanceId, eventName, opts);
  } catch (err) {
    console.error(`priceanchor-wix: BI event ${eventName} failed`, err);
  }
}

// Delivers a BI send without cancelling it after the response:
// executionCtx.waitUntil when the runtime offers it (production Workers),
// awaiting the already-caught promise otherwise (unit tests, where the
// promise never rejects). Never throws.
export async function deliverBiEvent(
  c: {
    executionCtx?: { waitUntil?: (task: Promise<unknown>) => void };
  },
  task: Promise<void>,
): Promise<void> {
  try {
    const waitUntil = c.executionCtx?.waitUntil;
    if (typeof waitUntil === "function") {
      waitUntil.call(c.executionCtx, task);
      return;
    }
  } catch {
    // fall through to the awaited fallback below
  }
  await task;
}
