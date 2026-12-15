import { beforeEach, describe, expect, it } from "vitest";
import type { WixKitConfig } from "#kit/config";
import { createDb } from "#kit/db/client";
import { createStubFetch } from "#kit/testing/fake-wix";
import { resetAppTokenCache } from "#kit/wix/app-token";
import * as ShopGuard from "../../../app/services/stale-guard.server";
import {
  findStaleSales,
  type CompareAtInfo,
} from "../../src/engine/stale-guard";
import {
  autoClearStaleSales,
  collectCompareAtInfos,
} from "../../src/services/stale-guard";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  trackedProductRow,
} from "../helpers/fake-store";

const AS_OF = new Date("2026-11-19T12:00:00.000Z");
const daysAgo = (n: number) =>
  new Date(AS_OF.getTime() - n * 24 * 60 * 60 * 1000);

interface PatchVariant {
  id: string;
  price: { compareAtPrice: null };
}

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

describe("findStaleSales (oracle: stale-guard.test.ts)", () => {
  it("computes age from compareAtSince and classifies", () => {
    const infos: CompareAtInfo[] = [
      { productId: "p1", variantId: "11", compareAtMinor: 2499, compareAtSince: daysAgo(100) },
      { productId: "p2", variantId: "21", compareAtMinor: 2499, compareAtSince: daysAgo(70) },
      { productId: "p3", variantId: "31", compareAtMinor: null, compareAtSince: null },
    ];
    const a = ShopGuard.findStaleSales(infos, AS_OF);
    const b = findStaleSales(infos, AS_OF);
    expect(b).toEqual(a);
    expect(b[0]).toMatchObject({ status: "stale", ageDays: 100 });
    expect(b[1]).toMatchObject({ status: "warn", ageDays: 70 });
    expect(b[2]).toMatchObject({ status: "fresh", ageDays: null });
  });

  it("classifies tiers identically to the Shopify module", () => {
    const cases = [
      [10, "fresh"],
      [59, "fresh"],
      [60, "warn"],
      [74, "warn"],
      [75, "review"],
      [89, "review"],
      [90, "stale"],
      [400, "stale"],
    ] as const;
    for (const [age, status] of cases) {
      const infos: CompareAtInfo[] = [
        { productId: "p", variantId: "v", compareAtMinor: 2499, compareAtSince: daysAgo(age) },
      ];
      expect(findStaleSales(infos, AS_OF)[0]?.status).toBe(
        ShopGuard.findStaleSales(infos, AS_OF)[0]?.status,
      );
      expect(findStaleSales(infos, AS_OF)[0]?.status).toBe(status);
    }
  });

  it("honours custom thresholds identically", () => {
    const t = { warnDays: 30, reviewDays: 45, staleDays: 60 };
    const infos: CompareAtInfo[] = [
      { productId: "p", variantId: "v", compareAtMinor: 2499, compareAtSince: daysAgo(60) },
    ];
    expect(findStaleSales(infos, AS_OF, t)[0]?.status).toBe(
      ShopGuard.findStaleSales(infos, AS_OF, t)[0]?.status,
    );
    expect(findStaleSales(infos, AS_OF, t)[0]?.status).toBe("stale");
  });
});

describe("autoClearStaleSales", () => {
  beforeEach(() => {
    resetAppTokenCache();
  });

  function staleStore(plan: string, settings: Record<string, unknown>) {
    return createFakeStore({
      installs: [
        installRow({
          plan,
          settings_json: JSON.stringify({ priceanchor: settings }),
        }),
      ],
      tracked: [trackedProductRow()],
      snapshots: [
        priceSnapshotRow({
          id: 1,
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(100).toISOString(),
        }),
        priceSnapshotRow({
          id: 2,
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(10).toISOString(),
        }),
      ],
    });
  }

  function upstream(patchStatus = 200) {
    return createStubFetch((url, init) => {
      const { pathname } = new URL(url);
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (pathname === "/oauth2/token") {
        return json({ access_token: "tok", expires_in: 3600 });
      }
      if (
        (init.method ?? "GET").toUpperCase() === "GET" &&
        pathname.startsWith("/stores/v3/products/")
      ) {
        return json({
          product: {
            id: "prod-1",
            revision: "9",
            options: [{ id: "opt-1" }],
            variantsInfo: {
              variants: [
                {
                  id: "var-1",
                  price: {
                    actualPrice: { amount: "14.99" },
                    compareAtPrice: { amount: "24.99" },
                  },
                },
              ],
            },
          },
        });
      }
      if (
        (init.method ?? "GET").toUpperCase() === "PATCH" &&
        pathname.startsWith("/stores/v3/products/")
      ) {
        return json({}, patchStatus);
      }
      return json({ error: "not_found" }, 404);
    });
  }

  it("clears stale anchors only with Unlimited and the setting on", async () => {
    for (const [plan, autoClear, enabled, patches] of [
      ["unlimited", true, true, 1],
      ["standard", true, true, 0],
      ["unlimited", false, true, 0],
      ["unlimited", true, false, 0],
    ] as const) {
      resetAppTokenCache();
      const store = staleStore(plan, { enabled, autoClear });
      const { fetchFn, calls } = upstream();
      const result = await autoClearStaleSales(
        createDb(store.db),
        config(),
        "inst-1",
        plan,
        { fetchFn, now: AS_OF },
      );
      expect(
        calls.filter((c) => c.method === "PATCH"),
        `${plan}/${autoClear}/${enabled}`,
      ).toHaveLength(patches);
      expect(result.cleared).toHaveLength(patches);
      expect(result.failures).toHaveLength(0);
    }
  });

  it("clears only the stale tier and carries the current revision", async () => {
    const store = createFakeStore({
      installs: [
        installRow({
          plan: "unlimited",
          settings_json: JSON.stringify({
            priceanchor: { enabled: true, autoClear: true },
          }),
        }),
      ],
      tracked: [
        trackedProductRow({ product_id: "p-stale" }),
        trackedProductRow({ product_id: "p-warn" }),
      ],
      snapshots: [
        priceSnapshotRow({
          id: 1,
          product_id: "p-stale",
          variant_id: "v-stale",
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(100).toISOString(),
        }),
        priceSnapshotRow({
          id: 2,
          product_id: "p-warn",
          variant_id: "v-warn",
          price_minor: 1499,
          compare_at_minor: 2499,
          captured_at: daysAgo(70).toISOString(),
        }),
      ],
    });
    const infos = await collectCompareAtInfos(createDb(store.db), "inst-1");
    expect(infos).toHaveLength(2);
    const { fetchFn, calls } = createStubFetch((url, init) => {
      const { pathname } = new URL(url);
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (pathname === "/oauth2/token") {
        return json({ access_token: "tok", expires_in: 3600 });
      }
      if ((init.method ?? "GET").toUpperCase() === "GET") {
        const productId = pathname.split("/").pop();
        return json({
          product: {
            id: productId,
            revision: productId === "p-stale" ? "9" : "3",
            options: [{ id: "opt-1" }],
            variantsInfo: {
              variants: [
                {
                  id: productId === "p-stale" ? "v-stale" : "v-warn",
                  price: {
                    actualPrice: { amount: "14.99" },
                    compareAtPrice: { amount: "24.99" },
                  },
                },
              ],
            },
          },
        });
      }
      return json({});
    });
    const result = await autoClearStaleSales(createDb(store.db), config(), "inst-1", "unlimited", {
      fetchFn,
      now: AS_OF,
    });
    expect(result.cleared).toEqual(["v-stale"]);
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0]?.url).toContain("/stores/v3/products/p-stale");
    const body = JSON.parse(patches[0]?.init.body as string) as {
      product: { revision: string; variantsInfo: { variants: PatchVariant[] } };
    };
    expect(body.product.revision).toBe("9");
    expect(body.product.variantsInfo.variants[0]).toMatchObject({
      id: "v-stale",
      price: { compareAtPrice: null },
    });
  });

  it("collects upstream failures instead of throwing", async () => {
    const store = staleStore("unlimited", { enabled: true, autoClear: true });
    const { fetchFn } = upstream(500);
    const result = await autoClearStaleSales(createDb(store.db), config(), "inst-1", "unlimited", {
      fetchFn,
      now: AS_OF,
    });
    expect(result.cleared).toHaveLength(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.variantId).toBe("var-1");
    expect(result.failures[0]?.error).toContain("500");
  });
});
