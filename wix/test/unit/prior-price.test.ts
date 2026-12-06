import { describe, expect, it } from "vitest";
import { createDb } from "#kit/db/client";
import { priorFor } from "../../src/services/prior-price";
import {
  createFakeStore,
  installRow,
  priceSnapshotRow,
  trackedProductRow,
} from "../helpers/fake-store";

const INST = "inst-1";
const AS_OF = new Date("2026-11-19T12:00:00.000Z");
const daysAgo = (n: number) =>
  new Date(AS_OF.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

function storeWith(
  snapshots: Array<Parameters<typeof priceSnapshotRow>[0]>,
  firstSeenAt = daysAgo(60),
) {
  return createFakeStore({
    installs: [installRow()],
    tracked: [trackedProductRow({ first_seen_at: firstSeenAt })],
    snapshots: snapshots.map((s, i) => priceSnapshotRow({ id: i + 1, ...s })),
  });
}

// priorFor always computes BOTH lines; the storefront serves former to US
// visitors and prior to everyone else (Shopify parity: Canada included).

describe("priorFor", () => {
  it("computes the 30-day lowest from recorded observations", async () => {
    const store = storeWith([
      { price_minor: 1999, captured_at: daysAgo(5) },
      { price_minor: 999, captured_at: daysAgo(10) },
      { price_minor: 1799, captured_at: daysAgo(2) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    const variant = result?.variants["var-1"];
    expect(variant?.prior?.lowestMinor).toBe(999);
    expect(variant?.prior?.windowDays).toBe(30);
    expect(variant?.prior?.currency).toBe("USD");
    expect(variant?.priceMinor).toBe(1799);
  });

  it("returns no prior when the window holds no observations", async () => {
    const store = storeWith([
      { price_minor: 999, captured_at: daysAgo(45) },
      { price_minor: 1799, captured_at: daysAgo(2) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    const variant = result?.variants["var-1"];
    // Only the 2-day-old observation is inside the 30-day window.
    expect(variant?.prior?.lowestMinor).toBe(1799);
    const empty = storeWith([
      { price_minor: 999, captured_at: daysAgo(100) },
    ]);
    const noPrior = await priorFor(createDb(empty.db), INST, "prod-1", AS_OF);
    expect(noPrior?.variants["var-1"]?.prior).toBeNull();
    expect(noPrior?.variants["var-1"]?.former).toBeNull();
    expect(noPrior?.variants["var-1"]?.priceMinor).toBe(999);
  });

  it("returns null for an untracked product", async () => {
    const store = createFakeStore({ installs: [installRow()] });
    await expect(
      priorFor(createDb(store.db), INST, "prod-9", AS_OF),
    ).resolves.toBeNull();
  });

  it("reports partial coverage from first_seen_at", async () => {
    const store = storeWith(
      [{ price_minor: 1999, captured_at: daysAgo(2) }],
      daysAgo(10),
    );
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.firstSeenAt).toBe(daysAgo(10));
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(1999);
  });

  it("gives a US visitor the 90-day former price", async () => {
    const store = storeWith([
      { price_minor: 1999, captured_at: daysAgo(5) },
      { price_minor: 999, captured_at: daysAgo(60) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    const variant = result?.variants["var-1"];
    expect(variant?.former?.lowestMinor).toBe(999);
    expect(variant?.former?.windowDays).toBe(90);
    expect(variant?.former?.lastOfferedAt).toBe(daysAgo(60));
    // The 60-day-old low is outside the EU window.
    expect(variant?.prior?.lowestMinor).toBe(1999);
  });

  it("gives a Canadian visitor the EU 30-day line", async () => {
    const store = storeWith([
      { price_minor: 1999, captured_at: daysAgo(5) },
      { price_minor: 999, captured_at: daysAgo(60) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    // Canada renders prior, not former: the 60-day-old 999 stays out.
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(1999);
    expect(result?.variants["var-1"]?.prior?.windowDays).toBe(30);
  });

  it("ignores snapshots outside the window", async () => {
    const store = storeWith([
      { price_minor: 1, captured_at: daysAgo(95) },
      { price_minor: 1999, captured_at: daysAgo(5) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(1999);
    expect(result?.variants["var-1"]?.former?.lowestMinor).toBe(1999);
  });

  it("keeps variants independent", async () => {
    const store = storeWith([
      { variant_id: "v1", price_minor: 999, captured_at: daysAgo(5) },
      { variant_id: "v2", price_minor: 2999, captured_at: daysAgo(5) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["v1"]?.prior?.lowestMinor).toBe(999);
    expect(result?.variants["v2"]?.prior?.lowestMinor).toBe(2999);
  });

  it("dates the line at the lowest price's most recent observation", async () => {
    const store = storeWith([
      { price_minor: 999, captured_at: daysAgo(20) },
      { price_minor: 1999, captured_at: daysAgo(10) },
      { price_minor: 999, captured_at: daysAgo(3) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["var-1"]?.prior?.capturedAt).toBe(daysAgo(3));
  });

  it("returns current compare-at alongside the lines", async () => {
    const store = storeWith([
      {
        price_minor: 1499,
        compare_at_minor: 2499,
        captured_at: daysAgo(2),
      },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["var-1"]?.compareAtMinor).toBe(2499);
    expect(result?.variants["var-1"]?.priceMinor).toBe(1499);
  });
});
