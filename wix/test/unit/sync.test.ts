import { beforeEach, describe, expect, it } from "vitest";
import type { WixKitConfig } from "#kit/config";
import { createDb } from "#kit/db/client";
import { createStubFetch } from "#kit/testing/fake-wix";
import { resetAppTokenCache } from "#kit/wix/app-token";
import { syncProducts } from "../../src/services/sync";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  syncStateRow,
  trackedProductRow,
} from "../helpers/fake-store";

const RUN = "2026-12-06T12:00:00.000Z";
const INSTALLED = "2026-12-05T00:00:00.000Z";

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

interface FakeCatalog {
  products: Array<{ id: string; updatedDate?: string; name?: string }>;
  variants: Array<{
    variantId: string;
    productId: string;
    price: string;
    compareAt?: string;
  }>;
}

// Paged catalog stub: products split into pages of pageSize, variants
// filtered by the requested $in ids like the live endpoint.
function catalogFetch(catalog: FakeCatalog, pageSize = 100) {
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
    const body = JSON.parse((init.body as string) ?? "{}") as {
      query?: { cursorPaging?: { cursor?: string } };
    };
    const cursor = body.query?.cursorPaging?.cursor;
    if (pathname === "/stores/v3/products/query") {
      const start = cursor ? Number(cursor) : 0;
      const slice = catalog.products.slice(start, start + pageSize);
      const next = start + pageSize;
      return json({
        products: slice.map((p) => ({
          id: p.id,
          name: p.name ?? `Product ${p.id}`,
          slug: p.id,
          currency: "USD",
          ...(p.updatedDate ? { updatedDate: p.updatedDate } : {}),
        })),
        pagingMetadata: {
          count: slice.length,
          ...(next < catalog.products.length
            ? { cursors: { next: String(next) } }
            : {}),
        },
      });
    }
    if (pathname === "/stores/v3/products/query-variants") {
      const filter = (body as { query?: { filter?: unknown } }).query?.filter as
        | { "productData.productId"?: { $in?: string[] } }
        | undefined;
      const ids = filter?.["productData.productId"]?.$in;
      const matching = catalog.variants.filter(
        (v) => !ids || ids.includes(v.productId),
      );
      return json({
        variants: matching.map((v) => ({
          variantId: v.variantId,
          visible: true,
          price: {
            actualPrice: { amount: v.price },
            ...(v.compareAt
              ? { compareAtPrice: { amount: v.compareAt } }
              : {}),
          },
          productData: { productId: v.productId },
        })),
        pagingMetadata: { count: matching.length },
      });
    }
    return json({ error: "not_found" }, 404);
  });
}

describe("syncProducts", () => {
  beforeEach(() => {
    resetAppTokenCache();
  });

  it("bootstraps unseen products at install time, then completes", async () => {
    const store = createFakeStore({
      installs: [installRow({ installed_at: INSTALLED })],
    });
    const { fetchFn } = catalogFetch({
      products: [{ id: "p1", updatedDate: "2026-11-01T00:00:00.000Z" }],
      variants: [{ variantId: "v1", productId: "p1", price: "10.00" }],
    });
    const summary = await syncProducts(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date(RUN),
    });
    expect(summary).toMatchObject({
      installs: 1,
      productsWalked: 1,
      tracked: 1,
      snapshots: 1,
      bootstrapsCompleted: 1,
      errors: [],
    });
    const row = [...store.snapshots.values()][0];
    expect(row).toMatchObject({
      price_minor: 1000,
      captured_at: INSTALLED,
      source: "sync",
    });
    expect(store.sync.get("inst-1")).toMatchObject({
      product_cursor: null,
      bootstrap_done: 1,
    });
  });

  it("records a price the webhooks missed at the product's updatedDate", async () => {
    const store = createFakeStore({
      installs: [installRow({ installed_at: INSTALLED })],
      tracked: [
        trackedProductRow({ last_event_at: "2026-11-01T00:00:00.000Z" }),
      ],
      snapshots: [
        priceSnapshotRow({
          price_minor: 1000,
          captured_at: "2026-11-01T00:00:00.000Z",
        }),
      ],
      sync: [syncStateRow({ bootstrap_done: 1 })],
    });
    const { fetchFn } = catalogFetch({
      products: [{ id: "prod-1", updatedDate: "2026-11-20T00:00:00.000Z" }],
      variants: [{ variantId: "var-1", productId: "prod-1", price: "8.00" }],
    });
    const summary = await syncProducts(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date(RUN),
    });
    expect(summary.snapshots).toBe(1);
    const rows = [...store.snapshots.values()];
    expect(rows).toHaveLength(2);
    expect(
      rows.find((r) => r.price_minor === 800)?.captured_at,
    ).toBe("2026-11-20T00:00:00.000Z");
  });

  it("skips unchanged products without writing", async () => {
    const store = createFakeStore({
      installs: [installRow({ installed_at: INSTALLED })],
      tracked: [
        trackedProductRow({ last_event_at: "2026-11-20T00:00:00.000Z" }),
      ],
      snapshots: [
        priceSnapshotRow({
          price_minor: 800,
          captured_at: "2026-11-20T00:00:00.000Z",
        }),
      ],
      sync: [syncStateRow({ bootstrap_done: 1 })],
    });
    const { fetchFn } = catalogFetch({
      products: [{ id: "prod-1", updatedDate: "2026-11-20T00:00:00.000Z" }],
      variants: [{ variantId: "var-1", productId: "prod-1", price: "8.00" }],
    });
    const summary = await syncProducts(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date(RUN),
    });
    expect(summary).toMatchObject({
      productsWalked: 1,
      snapshots: 0,
      errors: [],
    });
    expect(store.snapshots.size).toBe(1);
  });

  it("continues a capped walk on the next run", async () => {
    const store = createFakeStore({
      installs: [installRow({ installed_at: INSTALLED })],
    });
    const catalog = {
      products: [
        { id: "p1", updatedDate: "2026-11-01T00:00:00.000Z" },
        { id: "p2", updatedDate: "2026-11-01T00:00:00.000Z" },
        { id: "p3", updatedDate: "2026-11-01T00:00:00.000Z" },
      ],
      variants: [
        { variantId: "v1", productId: "p1", price: "10.00" },
        { variantId: "v2", productId: "p2", price: "20.00" },
        { variantId: "v3", productId: "p3", price: "30.00" },
      ],
    };
    const first = await syncProducts(createDb(store.db), config(), {
      fetchFn: catalogFetch(catalog, 2).fetchFn,
      now: () => new Date(RUN),
      bootstrapCap: 2,
    });
    expect(first).toMatchObject({
      productsWalked: 2,
      snapshots: 2,
      bootstrapsCompleted: 0,
    });
    expect(store.sync.get("inst-1")?.product_cursor).toBe("2");
    expect(store.sync.get("inst-1")?.bootstrap_done).toBe(0);
    const second = await syncProducts(createDb(store.db), config(), {
      fetchFn: catalogFetch(catalog, 2).fetchFn,
      now: () => new Date(RUN),
      bootstrapCap: 2,
    });
    expect(second).toMatchObject({
      productsWalked: 1,
      snapshots: 1,
      bootstrapsCompleted: 1,
    });
    expect(store.sync.get("inst-1")).toMatchObject({
      product_cursor: null,
      bootstrap_done: 1,
    });
    expect(store.snapshots.size).toBe(3);
  });

  it("skips over-limit products and counts them", async () => {
    const store = createFakeStore({
      installs: [installRow({ installed_at: INSTALLED })],
      tracked: Array.from({ length: 25 }, (_, i) =>
        trackedProductRow({ product_id: `old-${i}` }),
      ),
    });
    const { fetchFn } = catalogFetch({
      products: [{ id: "p-new", updatedDate: "2026-11-01T00:00:00.000Z" }],
      variants: [{ variantId: "v1", productId: "p-new", price: "10.00" }],
    });
    const summary = await syncProducts(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date(RUN),
    });
    expect(summary).toMatchObject({
      tracked: 0,
      snapshots: 0,
      blockedByPlan: 1,
      errors: [],
    });
    expect(store.tracked.size).toBe(25);
  });

  it("collects a broken install's failure and syncs the rest", async () => {
    const store = createFakeStore({
      installs: [
        installRow({ instance_id: "inst-1", installed_at: INSTALLED }),
        installRow({ instance_id: "inst-2", installed_at: INSTALLED }),
      ],
    });
    const { fetchFn } = createStubFetch((url, init) => {
      const { pathname } = new URL(url);
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (pathname === "/oauth2/token") {
        const body = JSON.parse((init.body as string) ?? "{}") as {
          instance_id?: string;
        };
        if (body.instance_id === "inst-1") {
          return json({ message: "revoked" }, 401);
        }
        return json({ access_token: "tok", expires_in: 3600 });
      }
      if (pathname === "/stores/v3/products/query") {
        return json({ products: [], pagingMetadata: { count: 0 } });
      }
      return json({ error: "not_found" }, 404);
    });
    const summary = await syncProducts(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date(RUN),
    });
    expect(summary.installs).toBe(2);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.instanceId).toBe("inst-1");
    // The healthy install still bootstrapped (empty catalog, walk done).
    expect(summary.bootstrapsCompleted).toBe(1);
    expect(store.sync.get("inst-2")?.bootstrap_done).toBe(1);
    // The broken install keeps an unfinished walk row for the next run.
    expect(store.sync.get("inst-1")).toMatchObject({
      bootstrap_done: 0,
      product_cursor: null,
    });
  });
});
