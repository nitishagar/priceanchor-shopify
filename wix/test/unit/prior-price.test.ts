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

// priorFor always computes BOTH lines from pre-current history (the newest
// row per variant is the current state and is excluded, or the line would
// hide forever after every drop). Visitor→line selection (US → former,
// everyone else including Canada → prior) is a storefront concern, pinned
// per country in test/unit/plugin/priceanchor-element.test.ts.

describe("priorFor", () => {
  it("computes the 30-day lowest from pre-current observations", async () => {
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

  it("returns no prior when the window holds no pre-current observations", async () => {
    const store = storeWith([
      { price_minor: 999, captured_at: daysAgo(45) },
      { price_minor: 1799, captured_at: daysAgo(2) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    const variant = result?.variants["var-1"];
    // The 2-day-old row is the current state (excluded); the 45-day-old row
    // is outside the window: nothing to compare against.
    expect(variant?.prior).toBeNull();
    expect(variant?.priceMinor).toBe(1799);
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
    // A single observation is the current state: no prior yet.
    expect(result?.variants["var-1"]?.prior).toBeNull();
  });

  it("computes the 90-day former line", async () => {
    const store = storeWith([
      { price_minor: 500, captured_at: daysAgo(100) },
      { price_minor: 999, captured_at: daysAgo(60) },
      { price_minor: 1999, captured_at: daysAgo(5) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    const variant = result?.variants["var-1"];
    expect(variant?.former?.lowestMinor).toBe(999);
    expect(variant?.former?.windowDays).toBe(90);
    expect(variant?.former?.lastOfferedAt).toBe(daysAgo(60));
    // Nothing pre-current inside the 30-day window.
    expect(variant?.prior).toBeNull();
  });

  it("computes the 30-day prior line", async () => {
    const store = storeWith([
      { price_minor: 500, captured_at: daysAgo(60) },
      { price_minor: 999, captured_at: daysAgo(10) },
      { price_minor: 1999, captured_at: daysAgo(5) },
      { price_minor: 1799, captured_at: daysAgo(2) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    // The 60-day-old 500 stays out of the EU window.
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(999);
    expect(result?.variants["var-1"]?.prior?.windowDays).toBe(30);
  });

  it("ignores snapshots outside the window", async () => {
    const store = storeWith([
      { price_minor: 1, captured_at: daysAgo(95) },
      { price_minor: 2500, captured_at: daysAgo(10) },
      { price_minor: 1999, captured_at: daysAgo(5) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(2500);
    expect(result?.variants["var-1"]?.former?.lowestMinor).toBe(2500);
  });

  it("keeps variants independent", async () => {
    const store = storeWith([
      { variant_id: "v1", price_minor: 1200, captured_at: daysAgo(10) },
      { variant_id: "v1", price_minor: 999, captured_at: daysAgo(5) },
      { variant_id: "v2", price_minor: 3200, captured_at: daysAgo(10) },
      { variant_id: "v2", price_minor: 2999, captured_at: daysAgo(5) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["v1"]?.prior?.lowestMinor).toBe(1200);
    expect(result?.variants["v2"]?.prior?.lowestMinor).toBe(3200);
  });

  it("dates the line at the lowest price's most recent included observation", async () => {
    const store = storeWith([
      { price_minor: 999, captured_at: daysAgo(20) },
      { price_minor: 1999, captured_at: daysAgo(15) },
      { price_minor: 999, captured_at: daysAgo(10) },
      { price_minor: 1799, captured_at: daysAgo(3) },
    ]);
    const result = await priorFor(createDb(store.db), INST, "prod-1", AS_OF);
    expect(result?.variants["var-1"]?.prior?.lowestMinor).toBe(999);
    expect(result?.variants["var-1"]?.prior?.capturedAt).toBe(daysAgo(10));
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
