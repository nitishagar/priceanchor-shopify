import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createStubFetch,
  TEST_PUBLIC_KEY_PEM,
} from "#kit/testing/fake-wix";
import { resetAppTokenCache } from "#kit/wix/app-token";
import { resetTokenCache } from "#kit/wix/token-info";
import app from "../../src/worker";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  storefrontHitRow,
  trackedProductRow,
  webhookEventRow,
} from "../helpers/fake-store";

const INST = "inst-1";
const DAY = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) =>
  new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

function env(db: Env["DB"]): Env {
  return {
    DB: db,
    ASSETS: {} as Env["ASSETS"],
    WIX_APP_ID: "test-app-id",
    WIX_APP_SECRET: "test-app-secret",
    WIX_PUBLIC_KEY: TEST_PUBLIC_KEY_PEM,
    CRON_SECRET: null,
    WIX_PLANS: JSON.stringify([
      { plan: "free", productId: "", name: "Free" },
      {
        plan: "standard",
        productId: "e8f429d5-0a6a-468f-8044-87f519a53202",
        name: "Standard",
      },
      {
        plan: "unlimited",
        productId: "f9b430e6-1b7b-5790-9155-98f62a643313",
        name: "Unlimited",
      },
    ]),
    WIX_API_BASE_URL: "https://fake.test",
  } as unknown as Env;
}

// Upstream stub behind global fetch: Token Info resolves tok-<instance>,
// catalog serves one live product, product PATCH captures compare-at clears.
interface BiPost {
  body: unknown;
  auth: string | null;
}

function installUpstream(opts: { patchStatus?: number; biStatus?: number } = {}) {
  const biPosts: BiPost[] = [];
  const { fetchFn, calls } = createStubFetch((url, init) => {
    const { pathname } = new URL(url);
    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json" },
      });
    const method = (init.method ?? "GET").toUpperCase();
    if (pathname === "/oauth2/token") {
      return json({ access_token: "tok", expires_in: 3600 });
    }
    if (method === "POST" && pathname === "/oauth2/token-info") {
      const body = JSON.parse((init.body as string) ?? "{}") as {
        token?: string;
      };
      const instanceId = (body.token ?? "").startsWith("tok-")
        ? (body.token as string).slice(4)
        : undefined;
      if (!instanceId) return json({ active: false });
      return json({
        active: true,
        clientId: "test-app-id",
        instanceId,
        siteId: "site-1",
        exp: Math.floor(Date.now() / 1000) + 300,
        iat: Math.floor(Date.now() / 1000),
      });
    }
    if (method === "GET" && pathname.startsWith("/stores/v3/products/")) {
      return json({
        product: {
          id: "prod-1",
          revision: "9",
          options: [{ id: "opt-1" }],
          variantsInfo: {
            variants: [
              {
                id: "var-1",
                visible: true,
                price: {
                  actualPrice: { amount: "8.99" },
                  compareAtPrice: { amount: "12.99" },
                },
              },
            ],
          },
        },
      });
    }
    if (method === "PATCH" && pathname.startsWith("/stores/v3/products/")) {
      return json({}, opts.patchStatus ?? 200);
    }
    if (method === "POST" && pathname === "/apps/v1/bi-event") {
      const headers = new Headers(init.headers);
      biPosts.push({
        body: JSON.parse((init.body as string) ?? "{}"),
        auth: headers.get("authorization"),
      });
      return json({ ok: true }, opts.biStatus ?? 200);
    }
    return json({ error: "not_found" }, 404);
  });
  globalThis.fetch = fetchFn as typeof fetch;
  return { calls, biPosts };
}

let realFetch: typeof fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
  resetAppTokenCache();
  resetTokenCache();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function authed(instanceId = INST): Record<string, string> {
  return { authorization: `Bearer tok-${instanceId}` };
}

describe("dashboard API", () => {
  it("serves the overview and refuses anonymous callers", async () => {
    const seenOld = daysAgo(40);
    const seenNew = daysAgo(2);
    const store = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      tracked: [
        trackedProductRow({ product_id: "p-old", first_seen_at: seenOld }),
        trackedProductRow({ product_id: "p-new", first_seen_at: seenNew }),
      ],
      hits: [
        storefrontHitRow({ day: DAY, count: 5 }),
        storefrontHitRow({ day: "2020-01-01", count: 100 }),
      ],
      events: [
        webhookEventRow({
          id: "e1",
          event_type: "wix.unknown.thing",
          status: "ignored",
        }),
      ],
    });
    installUpstream();
    const denied = await app.request("/api/overview", {}, env(store.db));
    expect(denied.status).toBe(401);
    const res = await app.request(
      "/api/overview",
      { headers: authed() },
      env(store.db),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      plan: "standard",
      trackedCount: 2,
      limit: 250,
      coverageStart: seenOld,
      storefrontRequests7d: 5,
      unhandledEventTypes: ["wix.unknown.thing"],
    });
  });

  it("reports a null limit for unlimited plans", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "unlimited" })],
    });
    installUpstream();
    const res = await app.request(
      "/api/overview",
      { headers: authed() },
      env(store.db),
    );
    expect(((await res.json()) as { limit: unknown }).limit).toBeNull();
  });

  it("lists products with priors and stale flags by plan", async () => {
    const seenAt = daysAgo(100);
    const capAt = daysAgo(10);
    const midAt = daysAgo(20);
    const seeds = {
      tracked: [trackedProductRow({ first_seen_at: seenAt })],
      snapshots: [
        priceSnapshotRow({
          id: 1,
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: seenAt,
        }),
        priceSnapshotRow({
          id: 2,
          price_minor: 1599,
          compare_at_minor: 2499,
          captured_at: midAt,
        }),
        priceSnapshotRow({
          id: 3,
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: capAt,
        }),
      ],
    };
    const standard = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      ...seeds,
    });
    installUpstream();
    const res = await app.request(
      "/api/products",
      { headers: authed() },
      env(standard.db),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      products: Array<{
        productId: string;
        firstSeenAt: string;
        variants: Array<{
          priceMinor: number;
          prior: { lowestMinor: number } | null;
          stale: { status: string; ageDays: number } | null;
        }>;
      }>;
    };
    expect(body.products).toHaveLength(1);
    expect(body.products[0]?.firstSeenAt).toBe(seenAt);
    expect(body.products[0]?.variants[0]?.priceMinor).toBe(1499);
    // Prior excludes the newest (current) row: min over the older two.
    expect(body.products[0]?.variants[0]?.prior?.lowestMinor).toBe(1599);
    expect(body.products[0]?.variants[0]?.stale).toMatchObject({
      status: "stale",
      ageDays: 100,
    });
    const free = createFakeStore({
      installs: [installRow({ plan: "free" })],
      ...seeds,
    });
    const freeRes = await app.request(
      "/api/products",
      { headers: authed() },
      env(free.db),
    );
    const freeBody = (await freeRes.json()) as {
      products: Array<{ variants: Array<{ stale: unknown }> }>;
    };
    expect(freeBody.products[0]?.variants[0]?.stale).toBeNull();
  });

  it("reads and writes settings behind plan gates", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "free" })],
    });
    installUpstream();
    const e = env(store.db);
    const get = await app.request("/api/settings", { headers: authed() }, e);
    expect(await get.json()).toMatchObject({
      enabled: true,
      warnDays: 60,
      autoClear: false,
    });
    const escalate = await app.request(
      "/api/settings",
      {
        method: "POST",
        headers: { ...authed(), "content-type": "application/json" },
        body: JSON.stringify({ warnDays: 30 }),
      },
      e,
    );
    expect(escalate.status).toBe(403);
    const enable = await app.request(
      "/api/settings",
      {
        method: "POST",
        headers: { ...authed(), "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      e,
    );
    expect(enable.status).toBe(200);
    expect(await enable.json()).toMatchObject({ enabled: false });
  });

  it("gates auto-clear settings to Unlimited", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "standard" })],
    });
    installUpstream();
    const res = await app.request(
      "/api/settings",
      {
        method: "POST",
        headers: { ...authed(), "content-type": "application/json" },
        body: JSON.stringify({ autoClear: true }),
      },
      env(store.db),
    );
    expect(res.status).toBe(403);
  });

  it("exports CSV for Standard and refuses Free", async () => {
    const seeds = {
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({
          price_minor: 1999,
          compare_at_minor: 2499,
          captured_at: daysAgo(1),
        }),
      ],
    };
    const paid = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      ...seeds,
    });
    installUpstream();
    const res = await app.request(
      "/api/export.csv",
      { headers: authed() },
      env(paid.db),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      "priceanchor-history-",
    );
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe(
      "product_id,variant_id,market,currency,price,compare_at_price,captured_at,source",
    );
    expect(text).toContain("19.99 USD");
    const free = createFakeStore({
      installs: [installRow({ plan: "free" })],
      ...seeds,
    });
    const denied = await app.request(
      "/api/export.csv",
      { headers: authed() },
      env(free.db),
    );
    expect(denied.status).toBe(403);
  });

  it("runs dashboard-triggered auto-clear on Unlimited", async () => {
    const seeds = {
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(100),
        }),
      ],
    };
    const unlimited = createFakeStore({
      installs: [
        installRow({
          plan: "unlimited",
          settings_json: JSON.stringify({
            priceanchor: { enabled: true, autoClear: true },
          }),
        }),
      ],
      ...seeds,
    });
    const { calls } = installUpstream();
    const res = await app.request(
      "/api/stale-guard/clear",
      { method: "POST", headers: authed() },
      env(unlimited.db),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ cleared: ["var-1"], failures: [] });
    expect(calls.some((c) => c.method === "PATCH")).toBe(true);
    const standard = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      ...seeds,
    });
    const denied = await app.request(
      "/api/stale-guard/clear",
      { method: "POST", headers: authed() },
      env(standard.db),
    );
    expect(denied.status).toBe(403);
  });

  it("logs storefront hits the overview counts", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ product_id: "prod-1" })],
    });
    installUpstream();
    const e = env(store.db);
    const first = await app.request(
      "/storefront/prior?productId=prod-1",
      { headers: authed() },
      e,
    );
    expect(first.status).toBe(200);
    const second = await app.request(
      "/storefront/prior?productId=prod-1",
      { headers: authed() },
      e,
    );
    expect(second.status).toBe(200);
    const overview = await app.request("/api/overview", { headers: authed() }, e);
    expect(
      ((await overview.json()) as { storefrontRequests7d: number })
        .storefrontRequests7d,
    ).toBe(2);
  });
});

describe("BI events", () => {
  it("emits APP_DASHBOARD_LOADED only for boot pings", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const { biPosts } = installUpstream();
    const e = env(store.db);
    const boot = await app.request(
      "/api/overview?boot=1",
      { headers: authed() },
      e,
    );
    expect(boot.status).toBe(200);
    expect(biPosts).toHaveLength(1);
    expect(biPosts[0]?.body).toEqual({ eventName: "APP_DASHBOARD_LOADED" });
    expect(biPosts[0]?.auth).toBe("tok");
    const refresh = await app.request("/api/overview", { headers: authed() }, e);
    expect(refresh.status).toBe(200);
    expect(biPosts).toHaveLength(1);
  });

  it("emits GUARD_SETTINGS_SAVED with stringified flags on settings save", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "standard" })],
    });
    const { biPosts } = installUpstream();
    const res = await app.request(
      "/api/settings",
      {
        method: "POST",
        headers: { ...authed(), "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      },
      env(store.db),
    );
    expect(res.status).toBe(200);
    expect(biPosts).toHaveLength(1);
    expect(biPosts[0]?.body).toEqual({
      eventName: "CUSTOM",
      customEventName: "GUARD_SETTINGS_SAVED",
      eventData: { plan: "standard", enabled: "true", auto_clear: "false" },
    });
  });

  it("emits nothing when settings save is rejected", async () => {
    const store = createFakeStore({ installs: [installRow({ plan: "free" })] });
    const { biPosts } = installUpstream();
    const res = await app.request(
      "/api/settings",
      {
        method: "POST",
        headers: { ...authed(), "content-type": "application/json" },
        body: JSON.stringify({ warnDays: 10 }),
      },
      env(store.db),
    );
    expect(res.status).toBe(403);
    expect(biPosts).toHaveLength(0);
  });

  it("emits PRIMARY_ACTION_PERFORMED on CSV export", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      tracked: [trackedProductRow()],
      snapshots: [priceSnapshotRow({ captured_at: daysAgo(1) })],
    });
    const { biPosts } = installUpstream();
    const res = await app.request(
      "/api/export.csv",
      { headers: authed() },
      env(store.db),
    );
    expect(res.status).toBe(200);
    expect(biPosts).toHaveLength(1);
    expect(biPosts[0]?.body).toEqual({
      eventName: "PRIMARY_ACTION_PERFORMED",
      eventData: { reason: "evidence_export", format: "csv" },
    });
    const free = createFakeStore({
      installs: [installRow({ plan: "free" })],
      tracked: [trackedProductRow()],
      snapshots: [priceSnapshotRow({ captured_at: daysAgo(1) })],
    });
    const denied = await app.request(
      "/api/export.csv",
      { headers: authed() },
      env(free.db),
    );
    expect(denied.status).toBe(403);
    expect(biPosts).toHaveLength(1);
  });

  it("emits STALE_CLEAR_RUN with counts after auto-clear", async () => {
    const store = createFakeStore({
      installs: [
        installRow({
          plan: "unlimited",
          settings_json: JSON.stringify({
            priceanchor: { enabled: true, autoClear: true },
          }),
        }),
      ],
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(100),
        }),
      ],
    });
    const { biPosts } = installUpstream();
    const res = await app.request(
      "/api/stale-guard/clear",
      { method: "POST", headers: authed() },
      env(store.db),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ cleared: ["var-1"], failures: [] });
    expect(biPosts).toHaveLength(1);
    expect(biPosts[0]?.body).toEqual({
      eventName: "CUSTOM",
      customEventName: "STALE_CLEAR_RUN",
      eventData: { cleared: "1", failed: "0" },
    });
  });

  it("schedules the send on waitUntil when an execution context exists", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const { biPosts } = installUpstream();
    const scheduled: Array<Promise<unknown>> = [];
    const ctx = { waitUntil: (task: Promise<unknown>) => void scheduled.push(task) };
    const res = await app.request(
      "/api/overview?boot=1",
      { headers: authed() },
      env(store.db),
      ctx as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(scheduled).toHaveLength(1);
    await scheduled[0];
    expect(biPosts).toHaveLength(1);
    expect(biPosts[0]?.body).toEqual({ eventName: "APP_DASHBOARD_LOADED" });
  });

  it("keeps responses unchanged when the BI endpoint fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const store = createFakeStore({ installs: [installRow()] });
      const { biPosts } = installUpstream({ biStatus: 500 });
      const res = await app.request(
        "/api/overview?boot=1",
        { headers: authed() },
        env(store.db),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ plan: "free" });
      expect(biPosts).toHaveLength(1);
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
});
