import { beforeEach, describe, expect, it } from "vitest";
import type { WixKitConfig } from "#kit/config";
import { createDb } from "#kit/db/client";
import { createStubFetch } from "#kit/testing/fake-wix";
import { resetAppTokenCache } from "#kit/wix/app-token";
import {
  clearStorefrontCaches,
  corsOrigin,
  getPriorResponse,
  visitorCountry,
} from "../../src/routes/storefront";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  trackedProductRow,
} from "../helpers/fake-store";
import de from "../../plugin/src/locales/de.json";
import enDefault from "../../plugin/src/locales/en.default.json";

const INST = "inst-1";
const daysAgo = (n: number) =>
  new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

function config(): WixKitConfig {
  return {
    appId: "test-app-id",
    appSecret: "test-app-secret",
    publicKeyPem: "",
    cronSecret: null,
    plans: [{ plan: "free", productId: "", name: "Free" }],
    apiBaseUrl: "https://fake.test",
  };
}

function productFetch(
  variants: Array<{
    id: string;
    price: string | null;
    compareAt?: string | null;
  }>,
  status = 200,
) {
  return createStubFetch((url, init) => {
    const { pathname } = new URL(url);
    const json = (payload: unknown, code = 200) =>
      new Response(JSON.stringify(payload), {
        status: code,
        headers: { "content-type": "application/json" },
      });
    if (pathname === "/oauth2/token") {
      return json({ access_token: "tok", expires_in: 3600 });
    }
    if (
      (init.method ?? "GET").toUpperCase() === "GET" &&
      pathname.startsWith("/stores/v3/products/")
    ) {
      if (status !== 200) return json({ message: "boom" }, status);
      return json({
        product: {
          id: "prod-1",
          currency: "USD",
          variantsInfo: {
            variants: variants.map((v) => ({
              id: v.id,
              visible: true,
              price: {
                actualPrice: { amount: v.price },
                ...(v.compareAt === undefined
                  ? {}
                  : { compareAtPrice: { amount: v.compareAt } }),
              },
            })),
          },
        },
      });
    }
    return json({ error: "not_found" }, 404);
  });
}

describe("getPriorResponse", () => {
  beforeEach(() => {
    resetAppTokenCache();
    clearStorefrontCaches();
  });

  it("merges live prices with history lines", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({ id: 1, price_minor: 1000, captured_at: daysAgo(5) }),
        priceSnapshotRow({ id: 2, price_minor: 800, captured_at: daysAgo(2) }),
      ],
    });
    const { fetchFn, calls } = productFetch([
      { id: "var-1", price: "8.99", compareAt: "12.99" },
    ]);
    const response = await getPriorResponse(createDb(store.db), config(), {
      instanceId: INST,
    }, "prod-1", { country: "DE", fetchFn });
    expect(response?.currency).toBe("USD");
    expect(response?.country).toBe("DE");
    expect(response?.l10n).toEqual({
      prefix: enDefault.priceanchor.sentence_prefix,
      infix: enDefault.priceanchor.sentence_infix,
    });
    // Current price is live (899); the prior comes from pre-current
    // history (1000 — the 800 row is the current state, excluded).
    expect(response?.variants["var-1"]).toMatchObject({
      priceMinor: 899,
      compareAtMinor: 1299,
    });
    expect(response?.variants["var-1"]?.prior?.lowestMinor).toBe(1000);
    expect(response?.variants["var-1"]?.prior?.windowDays).toBe(30);
    expect(
      calls.filter((c) => c.url.includes("/stores/v3/products/")),
    ).toHaveLength(1);
  });

  it("returns null for an untracked product", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const { calls } = productFetch([{ id: "var-1", price: "8.99" }]);
    const response = await getPriorResponse(createDb(store.db), config(), {
      instanceId: INST,
    }, "prod-9", {});
    expect(response).toBeNull();
    // No upstream call: the tracked-row check comes first.
    expect(calls).toHaveLength(0);
  });

  it("returns null when the catalog is unreachable (I18)", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
    });
    const { fetchFn } = productFetch([], 500);
    const response = await getPriorResponse(createDb(store.db), config(), {
      instanceId: INST,
    }, "prod-1", { fetchFn });
    expect(response).toBeNull();
  });

  it("falls back to snapshot prices, skipping only the hopeless", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({
          id: 1,
          variant_id: "v-live-broken",
          price_minor: 700,
          captured_at: daysAgo(2),
        }),
      ],
    });
    const { fetchFn } = productFetch([
      { id: "v-live-broken", price: "not-a-price" },
      { id: "v-hopeless", price: "also-broken" },
    ]);
    const response = await getPriorResponse(createDb(store.db), config(), {
      instanceId: INST,
    }, "prod-1", { fetchFn });
    expect(response?.variants["v-live-broken"]?.priceMinor).toBe(700);
    expect(response?.variants["v-hopeless"]).toBeUndefined();
  });

  it("serves the cached response within the TTL", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
    });
    const { fetchFn, calls } = productFetch([
      { id: "var-1", price: "8.99" },
    ]);
    const db = createDb(store.db);
    const first = await getPriorResponse(db, config(), { instanceId: INST }, "prod-1", { fetchFn });
    const second = await getPriorResponse(db, config(), { instanceId: INST }, "prod-1", { fetchFn });
    expect(second).toEqual(first);
    expect(
      calls.filter((c) => c.url.includes("/stores/v3/products/")),
    ).toHaveLength(1);
    clearStorefrontCaches();
    await getPriorResponse(db, config(), { instanceId: INST }, "prod-1", { fetchFn });
    expect(
      calls.filter((c) => c.url.includes("/stores/v3/products/")),
    ).toHaveLength(2);
  });

  it("resolves locales with English fallback", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
    });
    const { fetchFn } = productFetch([{ id: "var-1", price: "8.99" }]);
    const db = createDb(store.db);
    const german = await getPriorResponse(db, config(), { instanceId: INST }, "prod-1", {
      locale: "de-DE", fetchFn,
    });
    expect(german?.l10n).toEqual({
      prefix: de.priceanchor.sentence_prefix,
      infix: de.priceanchor.sentence_infix,
    });
    const fallback = await getPriorResponse(db, config(), { instanceId: INST }, "prod-1", {
      locale: "xx", fetchFn,
    });
    expect(fallback?.l10n).toEqual({
      prefix: enDefault.priceanchor.sentence_prefix,
      infix: enDefault.priceanchor.sentence_infix,
    });
  });

  it("leaves lines null for variants without history", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
    });
    const { fetchFn } = productFetch([{ id: "var-9", price: "8.99" }]);
    const response = await getPriorResponse(createDb(store.db), config(), {
      instanceId: INST,
    }, "prod-1", { fetchFn });
    expect(response?.variants["var-9"]).toMatchObject({
      priceMinor: 899,
      prior: null,
      former: null,
    });
  });
});

describe("visitorCountry", () => {
  it("passes Cloudflare's country through, defaulting to empty", () => {
    expect(visitorCountry({ country: "DE" })).toBe("DE");
    expect(visitorCountry({})).toBe("");
    expect(visitorCountry(null)).toBe("");
    expect(visitorCountry(undefined)).toBe("");
    expect(visitorCountry({ country: 42 })).toBe("");
  });
});

describe("corsOrigin", () => {
  it("allows Wix origins, the site host, and nothing else", () => {
    expect(corsOrigin("https://example.wixsite.com", null)).toBe(
      "https://example.wixsite.com",
    );
    expect(corsOrigin("https://example.wixstudio.com", null)).toBe(
      "https://example.wixstudio.com",
    );
    expect(corsOrigin("https://wix.com", null)).toBe("https://wix.com");
    expect(corsOrigin("https://evil.com", null)).toBeNull();
    expect(corsOrigin("not-a-url", null)).toBeNull();
    expect(corsOrigin(null, null)).toBeNull();
    expect(
      corsOrigin("https://shop.example.com", "https://shop.example.com/"),
    ).toBe("https://shop.example.com");
    expect(corsOrigin("https://shop.example.com", null)).toBeNull();
  });
});
