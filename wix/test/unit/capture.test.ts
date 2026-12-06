import { describe, expect, it } from "vitest";
import { createDb } from "#kit/db/client";
import type { DecodedWebhookEvent } from "#kit/webhooks/decode";
import {
  captureProductEvent,
  normalizeWebhookProduct,
  type CaptureProduct,
} from "../../src/services/capture";
import { productWebhookHandlers } from "../../src/webhooks";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  trackedProductRow,
} from "../helpers/fake-store";

const INST = "inst-1";
const T0 = "2026-11-01T00:00:00.000Z";
const T1 = "2026-11-10T00:00:00.000Z";
const T2 = "2026-11-19T00:00:00.000Z";

function product(
  productId: string,
  variants: Array<{
    variantId: string;
    price: string | null;
    compareAt?: string | null;
    visible?: boolean;
  }>,
): CaptureProduct {
  return {
    productId,
    title: `Product ${productId}`,
    slug: productId,
    currency: "USD",
    variants: variants.map((v) => ({
      variantId: v.variantId,
      visible: v.visible ?? true,
      priceMinor:
        v.price === null ? null : Math.round(Number(v.price) * 100),
      compareAtMinor:
        v.compareAt === undefined || v.compareAt === null
          ? null
          : Math.round(Number(v.compareAt) * 100),
    })),
  };
}

function capture(
  store: ReturnType<typeof createFakeStore>,
  prod: CaptureProduct,
  eventTime: string,
) {
  return captureProductEvent(createDb(store.db), {
    instanceId: INST,
    product: prod,
    eventTime,
    seenAt: eventTime,
    source: "webhook",
    now: () => new Date(T2),
  });
}

describe("captureProductEvent", () => {
  it("writes one row for a change in one of three variants", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T0 })],
      snapshots: [
        priceSnapshotRow({ id: 1, variant_id: "v1", price_minor: 1000 }),
        priceSnapshotRow({ id: 2, variant_id: "v2", price_minor: 2000 }),
        priceSnapshotRow({ id: 3, variant_id: "v3", price_minor: 3000 }),
      ],
    });
    const result = await capture(
      store,
      product("prod-1", [
        { variantId: "v1", price: "10.00" },
        { variantId: "v2", price: "18.00" },
        { variantId: "v3", price: "30.00" },
      ]),
      T1,
    );
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(1);
    expect(store.snapshots.size).toBe(4);
    const added = [...store.snapshots.values()].find(
      (r) => r.variant_id === "v2" && r.price_minor === 1800,
    );
    expect(added?.captured_at).toBe(T1);
  });

  it("writes nothing for the same event twice", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const prod = product("prod-1", [{ variantId: "v1", price: "10.00" }]);
    const first = await capture(store, prod, T1);
    expect(first.outcome).toBe("tracked");
    expect(first.snapshots).toBe(1);
    const second = await capture(store, prod, T1);
    expect(second.outcome).toBe("stale");
    expect(second.snapshots).toBe(0);
    expect(store.snapshots.size).toBe(1);
  });

  it("skips an event older than the stored one", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T2 })],
      snapshots: [priceSnapshotRow({ captured_at: T2 })],
    });
    const result = await capture(
      store,
      product("prod-1", [{ variantId: "var-1", price: "5.00" }]),
      T1,
    );
    expect(result.outcome).toBe("stale");
    expect(store.snapshots.size).toBe(1);
    expect(store.tracked.get(`${INST} prod-1`)?.last_event_at).toBe(T2);
  });

  it("does not track product 26 on the free plan", async () => {
    const tracked = Array.from({ length: 25 }, (_, i) =>
      trackedProductRow({ product_id: `prod-${i + 1}` }),
    );
    const store = createFakeStore({ installs: [installRow()], tracked });
    const result = await capture(
      store,
      product("prod-26", [{ variantId: "v1", price: "10.00" }]),
      T1,
    );
    expect(result.outcome).toBe("blocked_by_plan");
    expect(result.snapshots).toBe(0);
    expect(store.tracked.size).toBe(25);
    expect(store.snapshots.size).toBe(0);
  });

  it("reads history before inserting (oracle order)", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T0 })],
      snapshots: [
        priceSnapshotRow({
          id: 1,
          variant_id: "11",
          price_minor: 1999,
          compare_at_minor: null,
          captured_at: T0,
        }),
      ],
    });
    const result = await capture(
      store,
      product("prod-1", [
        { variantId: "11", price: "17.99", compareAt: "24.99" },
      ]),
      T1,
    );
    expect(result.snapshots).toBe(1);
    // The diff ran against pre-insert history: the new 1799 row exists now,
    // but the SELECT that decided the insert ran before the INSERT.
    const selectIdx = store.queries.findIndex(
      (q) =>
        q.sql.includes('from "price_snapshots"') &&
        q.sql.startsWith("select"),
    );
    const insertIdx = store.queries.findIndex((q) =>
      q.sql.startsWith('insert into "price_snapshots"'),
    );
    expect(selectIdx).toBeGreaterThanOrEqual(0);
    expect(insertIdx).toBeGreaterThanOrEqual(0);
    expect(selectIdx).toBeLessThan(insertIdx);
    expect(store.snapshots.size).toBe(2);
  });

  it("sets coverage start and ordering guard on first sight", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    await capture(
      store,
      product("prod-9", [{ variantId: "v1", price: "10.00" }]),
      T1,
    );
    const row = store.tracked.get(`${INST} prod-9`);
    expect(row?.first_seen_at).toBe(T1);
    expect(row?.last_event_at).toBe(T1);
    expect(row?.title).toBe("Product prod-9");
    expect(row?.currency).toBe("USD");
  });

  it("advances the guard without writing when nothing changed", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T0 })],
      snapshots: [priceSnapshotRow({ price_minor: 1999 })],
    });
    const result = await capture(
      store,
      product("prod-1", [{ variantId: "var-1", price: "19.99" }]),
      T1,
    );
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(0);
    expect(store.snapshots.size).toBe(1);
    expect(store.tracked.get(`${INST} prod-1`)?.last_event_at).toBe(T1);
  });

  it("skips variants with no parseable price", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const result = await capture(
      store,
      product("prod-1", [
        { variantId: "v1", price: null },
        { variantId: "v2", price: "10.00" },
      ]),
      T1,
    );
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(1);
    expect(result.skipped).toBe(1);
  });

  it("tracks a product whose event omits variants", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const result = await captureProductEvent(createDb(store.db), {
      instanceId: INST,
      product: { productId: "prod-1", variants: [] },
      eventTime: T1,
      seenAt: T1,
      source: "webhook",
      now: () => new Date(T2),
    });
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(0);
    expect(store.tracked.size).toBe(1);
  });

  it("leaves the ordering guard alone when no variants were recorded", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T0 })],
      snapshots: [priceSnapshotRow({ captured_at: T0 })],
    });
    // A variant-less partial event records nothing, so the guard must not
    // advance: a later sync with an equal updatedDate still backfills.
    const result = await captureProductEvent(createDb(store.db), {
      instanceId: INST,
      product: { productId: "prod-1", variants: [] },
      eventTime: T1,
      seenAt: T1,
      source: "webhook",
      now: () => new Date(T2),
    });
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(0);
    expect(store.tracked.get(`${INST} prod-1`)?.last_event_at).toBe(T0);
    // Same for first sight: the row exists (coverage + plan count) with a
    // null guard, so nothing is ever skipped as stale.
    const fresh = await captureProductEvent(createDb(store.db), {
      instanceId: INST,
      product: { productId: "prod-partial", variants: [] },
      eventTime: T1,
      seenAt: T1,
      source: "webhook",
      now: () => new Date(T2),
    });
    expect(fresh.outcome).toBe("tracked");
    const row = store.tracked.get(`${INST} prod-partial`);
    expect(row?.first_seen_at).toBe(T1);
    expect(row?.last_event_at).toBeNull();
  });

  it("processes an event with no event time (cannot prove stale)", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow({ last_event_at: T1 })],
      snapshots: [priceSnapshotRow({ price_minor: 1999 })],
    });
    const result = await captureProductEvent(createDb(store.db), {
      instanceId: INST,
      product: product("prod-1", [{ variantId: "var-1", price: "15.00" }]),
      eventTime: undefined,
      seenAt: T2,
      source: "webhook",
      now: () => new Date(T2),
    });
    expect(result.outcome).toBe("tracked");
    expect(result.snapshots).toBe(1);
    expect(store.tracked.get(`${INST} prod-1`)?.last_event_at).toBe(T1);
  });
});

describe("normalizeWebhookProduct", () => {
  it("reads the Products-API entity shape", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const entity = {
      id: "prod-1",
      name: "Example T-Shirt",
      slug: "example-t-shirt",
      currency: "USD",
      variantsInfo: {
        variants: [
          {
            id: "v1",
            visible: true,
            price: {
              actualPrice: { amount: "8.99" },
              compareAtPrice: { amount: "12.99" },
            },
          },
          { id: "v2", visible: false, price: { actualPrice: { amount: "1.00" } } },
        ],
      },
    };
    const prod = normalizeWebhookProduct(entity);
    expect(prod?.variants).toHaveLength(1);
    const result = await captureProductEvent(createDb(store.db), {
      instanceId: INST,
      product: prod!,
      eventTime: T1,
      seenAt: T1,
      source: "webhook",
    });
    expect(result.snapshots).toBe(1);
    const row = [...store.snapshots.values()][0];
    expect(row).toMatchObject({ price_minor: 899, compare_at_minor: 1299 });
  });

  it("returns null without a product id", () => {
    expect(normalizeWebhookProduct(null)).toBeNull();
    expect(normalizeWebhookProduct({ name: "nameless" })).toBeNull();
  });
});

describe("product webhook handlers", () => {
  const ctx = (store: ReturnType<typeof createFakeStore>) =>
    ({
      db: createDb(store.db),
      config: {},
      attempts: 0,
    }) as never;

  it("delete keeps history and count (parity no-op)", async () => {
    const store = createFakeStore({
      installs: [installRow()],
      tracked: [trackedProductRow()],
      snapshots: [priceSnapshotRow()],
    });
    const handler = productWebhookHandlers[
      "wix.stores.catalog.v3.product_deleted"
    ]!;
    const event = {
      eventType: "wix.stores.catalog.v3.product_deleted",
      instanceId: INST,
      entityId: "prod-1",
      eventTime: T2,
      eventId: "evt-1",
      data: {},
    } satisfies DecodedWebhookEvent;
    await handler(event, ctx(store));
    expect(store.tracked.size).toBe(1);
    expect(store.snapshots.size).toBe(1);
  });

  it("created tracks through createdEvent.entityAsJson (object form)", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const handler = productWebhookHandlers[
      "wix.stores.catalog.v3.product_created"
    ]!;
    const event = {
      eventType: "wix.stores.catalog.v3.product_created",
      instanceId: INST,
      entityId: "prod-1",
      eventTime: T1,
      eventId: "evt-1",
      data: {
        id: "evt-1",
        entityId: "prod-1",
        eventTime: T1,
        createdEvent: {
          entityAsJson: {
            id: "prod-1",
            name: "Product prod-1",
            slug: "prod-1",
            currency: "USD",
            variantsInfo: {
              variants: [
                {
                  id: "v1",
                  visible: true,
                  price: { actualPrice: { amount: "10.00" } },
                },
              ],
            },
          },
        },
      },
    } satisfies DecodedWebhookEvent;
    await handler(event, ctx(store));
    expect(store.tracked.size).toBe(1);
    expect(store.snapshots.size).toBe(1);
    expect([...store.snapshots.values()][0]).toMatchObject({
      price_minor: 1000,
      captured_at: T1,
    });
  });

  it("created tracks through stringified entityAsJson", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const handler = productWebhookHandlers[
      "wix.stores.catalog.v3.product_created"
    ]!;
    const event = {
      eventType: "wix.stores.catalog.v3.product_created",
      instanceId: INST,
      entityId: "prod-1",
      eventTime: T1,
      eventId: "evt-1",
      data: {
        id: "evt-1",
        createdEvent: {
          entityAsJson: JSON.stringify({
            id: "prod-1",
            currency: "USD",
            variantsInfo: {
              variants: [
                {
                  id: "v1",
                  visible: true,
                  price: { actualPrice: { amount: "10.00" } },
                },
              ],
            },
          }),
        },
      },
    } satisfies DecodedWebhookEvent;
    await handler(event, ctx(store));
    expect(store.tracked.size).toBe(1);
    expect(store.snapshots.size).toBe(1);
  });

  it("update without an entity throws (failed/dead accounting)", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    const handler = productWebhookHandlers[
      "wix.stores.catalog.v3.product_updated"
    ]!;
    const event = {
      eventType: "wix.stores.catalog.v3.product_updated",
      instanceId: INST,
      entityId: "prod-1",
      eventTime: T2,
      eventId: "evt-1",
      data: {},
    } satisfies DecodedWebhookEvent;
    await expect(handler(event, ctx(store))).rejects.toThrow(
      "carries no product entity",
    );
  });
});
