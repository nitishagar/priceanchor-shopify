import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetAppTokenCache } from "#kit/wix/app-token";
import type { WixKitConfig } from "#kit/config";
import type { FetchFn } from "#kit/wix/transport";
import {
  deliverBiEvent,
  safeSendBiEvent,
  sendBiEvent,
} from "../../src/services/bi";

function testConfig(): WixKitConfig {
  return {
    appId: "test-app-id",
    appSecret: "test-app-secret",
    publicKeyPem: "",
    cronSecret: null,
    plans: [{ plan: "free", productId: "", name: "Free" }],
    apiBaseUrl: "https://fake.test",
  };
}

interface SeenCall {
  url: string;
  auth: string | null;
  body: string;
}

function stubFetch(
  seen: SeenCall[],
  opts: { biStatus?: number; down?: boolean } = {},
): FetchFn {
  return (async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(String(url));
    if (pathname === "/oauth2/token") {
      return new Response(
        JSON.stringify({ access_token: "test-app-token", expires_in: 3600 }),
        { headers: { "content-type": "application/json" } },
      );
    }
    if (opts.down) throw new Error("socket hangup");
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(url),
      auth: headers.get("authorization"),
      body: String(init?.body ?? ""),
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: opts.biStatus ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as FetchFn;
}

beforeEach(() => {
  resetAppTokenCache();
});

describe("sendBiEvent", () => {
  it("posts the built-in dashboard event with the verbatim app token", async () => {
    const seen: SeenCall[] = [];
    await sendBiEvent(testConfig(), "inst-1", "APP_DASHBOARD_LOADED", {
      fetchFn: stubFetch(seen),
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://fake.test/apps/v1/bi-event");
    expect(seen[0]?.auth).toBe("test-app-token");
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({
      eventName: "APP_DASHBOARD_LOADED",
    });
  });

  it("posts the primary-action event with string eventData", async () => {
    const seen: SeenCall[] = [];
    await sendBiEvent(testConfig(), "inst-1", "PRIMARY_ACTION_PERFORMED", {
      eventData: { reason: "evidence_export", format: "csv" },
      fetchFn: stubFetch(seen),
    });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({
      eventName: "PRIMARY_ACTION_PERFORMED",
      eventData: { reason: "evidence_export", format: "csv" },
    });
  });

  it("posts the guard-settings custom event with stringified flags", async () => {
    const seen: SeenCall[] = [];
    await sendBiEvent(testConfig(), "inst-1", "CUSTOM", {
      customEventName: "GUARD_SETTINGS_SAVED",
      eventData: { plan: "standard", enabled: "true", auto_clear: "false" },
      fetchFn: stubFetch(seen),
    });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({
      eventName: "CUSTOM",
      customEventName: "GUARD_SETTINGS_SAVED",
      eventData: { plan: "standard", enabled: "true", auto_clear: "false" },
    });
  });

  it("posts the stale-clear custom event with stringified counts", async () => {
    const seen: SeenCall[] = [];
    await sendBiEvent(testConfig(), "inst-1", "CUSTOM", {
      customEventName: "STALE_CLEAR_RUN",
      eventData: { cleared: "3", failed: "0" },
      fetchFn: stubFetch(seen),
    });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({
      eventName: "CUSTOM",
      customEventName: "STALE_CLEAR_RUN",
      eventData: { cleared: "3", failed: "0" },
    });
  });

  it("rejects CUSTOM without an allowlisted name", async () => {
    const seen: SeenCall[] = [];
    await expect(
      sendBiEvent(testConfig(), "inst-1", "CUSTOM", {
        fetchFn: stubFetch(seen),
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      sendBiEvent(testConfig(), "inst-1", "CUSTOM", {
        // @ts-expect-error non-allowlisted custom name
        customEventName: "SOMETHING_ELSE",
        fetchFn: stubFetch(seen),
      }),
    ).rejects.toThrow(TypeError);
    expect(seen).toHaveLength(0);
  });

  it("rejects non-string eventData values without sending", async () => {
    const seen: SeenCall[] = [];
    await expect(
      sendBiEvent(testConfig(), "inst-1", "PRIMARY_ACTION_PERFORMED", {
        // @ts-expect-error non-string value
        eventData: { count: 3 },
        fetchFn: stubFetch(seen),
      }),
    ).rejects.toThrow(TypeError);
    expect(seen).toHaveLength(0);
  });
});

describe("safeSendBiEvent", () => {
  it("swallows HTTP, network, and envelope failures and logs the name", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const http: SeenCall[] = [];
      await expect(
        safeSendBiEvent(testConfig(), "inst-1", "APP_DASHBOARD_LOADED", {
          fetchFn: stubFetch(http, { biStatus: 500 }),
        }),
      ).resolves.toBeUndefined();
      const net: SeenCall[] = [];
      await expect(
        safeSendBiEvent(testConfig(), "inst-1", "APP_DASHBOARD_LOADED", {
          fetchFn: stubFetch(net, { down: true }),
        }),
      ).resolves.toBeUndefined();
      await expect(
        safeSendBiEvent(testConfig(), "inst-1", "CUSTOM"),
      ).resolves.toBeUndefined();
      expect(err).toHaveBeenCalledTimes(3);
      expect(err.mock.calls[0]?.[0]).toContain("APP_DASHBOARD_LOADED");
    } finally {
      err.mockRestore();
    }
  });
});

describe("deliverBiEvent", () => {
  it("uses waitUntil when the runtime offers it", async () => {
    const scheduled: Array<Promise<unknown>> = [];
    const task = Promise.resolve();
    await deliverBiEvent(
      { executionCtx: { waitUntil: (t) => void scheduled.push(t) } },
      task,
    );
    expect(scheduled).toEqual([task]);
  });

  it("awaits the task when no execution context exists", async () => {
    let settled = false;
    await deliverBiEvent({}, Promise.resolve().then(() => void (settled = true)));
    expect(settled).toBe(true);
  });

  it("awaits the task when accessing executionCtx throws", async () => {
    let settled = false;
    const ctx = {
      get executionCtx(): { waitUntil: (task: Promise<unknown>) => void } {
        throw new Error("no ExecutionContext");
      },
    };
    await deliverBiEvent(ctx, Promise.resolve().then(() => void (settled = true)));
    expect(settled).toBe(true);
  });
});
