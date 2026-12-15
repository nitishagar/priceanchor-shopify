// Engine parity (I3, I16): every oracle input from the Shopify suite must give
// identical results from the vendored copy and the Shopify source, and every
// copied file must be byte-identical to its source. A miss localizes to the
// engine copy.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as Shop from "../../../app/lib/pricing";
import * as ShopGuard from "../../../app/lib/guard-settings";
import * as Wix from "../../src/engine/pricing";
import * as WixGuard from "../../src/engine/guard-settings";
import type { PricePoint } from "../../src/engine/pricing";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIXROOT = join(HERE, "..", "..");
const SHOPROOT = join(HERE, "..", "..", "..");

const AS_OF = new Date("2026-11-19T12:00:00.000Z");
const daysAgo = (n: number) => new Date(AS_OF.getTime() - n * 24 * 60 * 60 * 1000);
const pt = (priceMinor: number, days: number, market = "default"): PricePoint => ({
  priceMinor,
  capturedAt: daysAgo(days),
  market,
  currency: "EUR",
});

// Each mirror below asserts BOTH parity (copy toEqual source on the same
// input) and the oracle's own expected value (guards copying the wrong file
// version, which parity alone cannot see).

describe("lowestInWindow (oracle: lowest-price.test.ts)", () => {
  it("returns the minimum inside the window", () => {
    const input = [pt(1999, 1), pt(1499, 10), pt(1799, 20)];
    const a = Shop.lowestInWindow(input, 30, AS_OF);
    const b = Wix.lowestInWindow(input, 30, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1499);
    expect(b.snapshotCount).toBe(3);
    expect(b.windowDays).toBe(30);
  });

  it("ignores snapshots older than the window", () => {
    const input = [pt(999, 45), pt(1499, 10)];
    const a = Shop.lowestInWindow(input, 30, AS_OF);
    const b = Wix.lowestInWindow(input, 30, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1499);
    expect(b.snapshotCount).toBe(1);
  });

  it("ignores future snapshots", () => {
    const future: PricePoint = {
      priceMinor: 1,
      capturedAt: new Date(AS_OF.getTime() + 60 * 1000),
    };
    const input = [future, pt(1499, 2)];
    const a = Shop.lowestInWindow(input, 30, AS_OF);
    const b = Wix.lowestInWindow(input, 30, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1499);
    expect(b.snapshotCount).toBe(1);
  });

  it("returns null when the window is empty", () => {
    const input = [pt(999, 45)];
    const a = Shop.lowestInWindow(input, 30, AS_OF);
    const b = Wix.lowestInWindow(input, 30, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBeNull();
    expect(b.snapshotCount).toBe(0);
  });

  it("includes snapshots exactly on the window boundary", () => {
    const input = [pt(1299, 30)];
    const a = Shop.lowestInWindow(input, 30, AS_OF);
    const b = Wix.lowestInWindow(input, 30, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1299);
    expect(b.snapshotCount).toBe(1);
  });
});

describe("euPriorPrice (oracle: lowest-price.test.ts)", () => {
  it("uses the 30-day Omnibus window", () => {
    expect(Wix.EU_LOOKBACK_DAYS).toBe(Shop.EU_LOOKBACK_DAYS);
    expect(Wix.EU_LOOKBACK_DAYS).toBe(30);
    const input = [pt(1999, 5), pt(999, 31)];
    const a = Shop.euPriorPrice(input, AS_OF);
    const b = Wix.euPriorPrice(input, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1999);
    expect(b.windowDays).toBe(30);
  });
});

describe("euPriorPricePerMarket (oracle: lowest-price.test.ts)", () => {
  it("keeps a separate history per market", () => {
    const input = [pt(1999, 5, "DE"), pt(999, 5, "FR"), pt(1799, 2, "DE")];
    const a = Shop.euPriorPricePerMarket(input, AS_OF);
    const b = Wix.euPriorPricePerMarket(input, AS_OF);
    expect(b).toEqual(a);
    expect(b["DE"]!.lowestMinor).toBe(1799);
    expect(b["FR"]!.lowestMinor).toBe(999);
  });
});

describe("caFormerPriceHeuristic (oracle: lowest-price.test.ts)", () => {
  it("uses a 90-day window over merchant history", () => {
    expect(Wix.CA_LOOKBACK_DAYS).toBe(Shop.CA_LOOKBACK_DAYS);
    expect(Wix.CA_LOOKBACK_DAYS).toBe(90);
    const input = [pt(1999, 5), pt(999, 60)];
    const a = Shop.caFormerPriceHeuristic(input, AS_OF);
    const b = Wix.caFormerPriceHeuristic(input, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(999);
    expect(b.windowDays).toBe(90);
  });

  it("excludes history older than 90 days", () => {
    const input = [pt(999, 95), pt(1999, 5)];
    const a = Shop.caFormerPriceHeuristic(input, AS_OF);
    const b = Wix.caFormerPriceHeuristic(input, AS_OF);
    expect(b).toEqual(a);
    expect(b.lowestMinor).toBe(1999);
  });
});

describe("discountFromPrior (oracle: lowest-price.test.ts)", () => {
  it("computes % off from the prior price", () => {
    const a = Shop.discountFromPrior(1499, 1999);
    const b = Wix.discountFromPrior(1499, 1999);
    expect(b).toEqual(a);
    expect(b.percentOff).toBeCloseTo(25, 1);
  });

  it("returns null when there is no reduction", () => {
    for (const [current, prior] of [
      [1999, 1999],
      [2199, 1999],
    ] as const) {
      expect(Wix.discountFromPrior(current, prior)).toEqual(
        Shop.discountFromPrior(current, prior),
      );
      expect(Wix.discountFromPrior(current, prior).percentOff).toBeNull();
    }
  });

  it("returns null without a prior price", () => {
    for (const prior of [null, 0] as const) {
      expect(Wix.discountFromPrior(1499, prior)).toEqual(
        Shop.discountFromPrior(1499, prior),
      );
      expect(Wix.discountFromPrior(1499, prior).percentOff).toBeNull();
    }
  });
});

describe("parsePriceToMinor (oracle: lowest-price.test.ts)", () => {
  it("parses price strings to minor units", () => {
    for (const raw of ["19.99", "19.9", 19.99] as const) {
      expect(Wix.parsePriceToMinor(raw)).toBe(Shop.parsePriceToMinor(raw));
    }
    expect(Wix.parsePriceToMinor("19.99")).toBe(1999);
    expect(Wix.parsePriceToMinor("19.9")).toBe(1990);
    expect(Wix.parsePriceToMinor(19.99)).toBe(1999);
  });

  it("returns null for missing or invalid prices", () => {
    for (const raw of [null, undefined, "", "abc", "-5"] as const) {
      expect(Wix.parsePriceToMinor(raw)).toBe(Shop.parsePriceToMinor(raw));
      expect(Wix.parsePriceToMinor(raw)).toBeNull();
    }
  });
});

describe("compareAtSince (oracle: lowest-price.test.ts)", () => {
  const withCompareAt = (
    priceMinor: number,
    days: number,
    compareAtMinor: number | null,
  ): PricePoint => ({ ...pt(priceMinor, days), compareAtMinor });

  it("returns the oldest observation of the trailing compare-at run", () => {
    const history = [
      withCompareAt(1499, 1, 2499),
      withCompareAt(1599, 40, 2499),
      withCompareAt(1699, 80, 2499),
      withCompareAt(1699, 100, 1999),
    ];
    const a = Shop.compareAtSince(history, 2499);
    const b = Wix.compareAtSince(history, 2499);
    expect(b).toEqual(a);
    expect(b).toEqual(daysAgo(80));
  });

  it("is order-agnostic", () => {
    const history = [
      withCompareAt(1699, 100, 1999),
      withCompareAt(1499, 1, 2499),
      withCompareAt(1599, 40, 2499),
    ];
    const a = Shop.compareAtSince(history, 2499);
    const b = Wix.compareAtSince(history, 2499);
    expect(b).toEqual(a);
    expect(b).toEqual(daysAgo(40));
  });

  it("returns null for null compare-at or a missing value", () => {
    const history = [withCompareAt(1499, 1, 2499)];
    for (const current of [null, 9999] as const) {
      expect(Wix.compareAtSince(history, current)).toEqual(
        Shop.compareAtSince(history, current),
      );
      expect(Wix.compareAtSince(history, current)).toBeNull();
    }
    expect(Wix.compareAtSince([], 2499)).toEqual(
      Shop.compareAtSince([], 2499),
    );
    expect(Wix.compareAtSince([], 2499)).toBeNull();
  });
});

describe("lastObservedAt (oracle: lowest-price.test.ts)", () => {
  it("returns the most recent observation of the price", () => {
    const history = [pt(1999, 20), pt(1499, 10), pt(1999, 5)];
    for (const price of [1999, 1499]) {
      expect(Wix.lastObservedAt(history, price)).toEqual(
        Shop.lastObservedAt(history, price),
      );
    }
    expect(Wix.lastObservedAt(history, 1999)).toEqual(daysAgo(5));
    expect(Wix.lastObservedAt(history, 1499)).toEqual(daysAgo(10));
  });

  it("returns null when the price was never observed", () => {
    const histories: PricePoint[][] = [[pt(1499, 1)], []];
    for (const history of histories) {
      expect(Wix.lastObservedAt(history, 1999)).toEqual(
        Shop.lastObservedAt(history, 1999),
      );
      expect(Wix.lastObservedAt(history, 1999)).toBeNull();
    }
  });
});

describe("stale thresholds (oracle: stale-guard.test.ts)", () => {
  it("warns at 60d, reviews at 75d, goes stale at 90d", () => {
    expect(Wix.DEFAULT_STALE_THRESHOLDS).toEqual(
      Shop.DEFAULT_STALE_THRESHOLDS,
    );
    expect(Wix.DEFAULT_STALE_THRESHOLDS).toEqual({
      warnDays: 60,
      reviewDays: 75,
      staleDays: 90,
    });
  });

  it("treats missing compare-at as fresh", () => {
    for (const [age, compareAt] of [
      [120, null],
      [null, 2499],
    ] as const) {
      expect(Wix.classifyStale(age, compareAt)).toBe(
        Shop.classifyStale(age, compareAt),
      );
      expect(Wix.classifyStale(age, compareAt)).toBe("fresh");
    }
  });

  it("classifies by age tier", () => {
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
      expect(Wix.classifyStale(age, 2499)).toBe(Shop.classifyStale(age, 2499));
      expect(Wix.classifyStale(age, 2499)).toBe(status);
    }
  });

  it("honours custom per-shop thresholds", () => {
    const t = { warnDays: 30, reviewDays: 45, staleDays: 60 };
    expect(Wix.classifyStale(30, 2499, t)).toBe(
      Shop.classifyStale(30, 2499, t),
    );
    expect(Wix.classifyStale(30, 2499, t)).toBe("warn");
    expect(Wix.classifyStale(60, 2499, t)).toBe("stale");
  });
});

describe("guard settings parity", () => {
  it("shares the default settings", () => {
    expect(WixGuard.DEFAULT_GUARD_SETTINGS).toEqual(
      ShopGuard.DEFAULT_GUARD_SETTINGS,
    );
    expect(WixGuard.DEFAULT_GUARD_SETTINGS).toEqual({
      warnDays: 60,
      reviewDays: 75,
      staleDays: 90,
      autoClear: false,
    });
  });

  it("parses settings identically, including invalid input", () => {
    const inputs: unknown[] = [
      null,
      undefined,
      42,
      {},
      { warnDays: 30, reviewDays: 45, staleDays: 60, autoClear: true },
      { warnDays: -1, reviewDays: Number.NaN, autoClear: "yes" },
    ];
    for (const raw of inputs) {
      expect(WixGuard.parseGuardSettings(raw)).toEqual(
        ShopGuard.parseGuardSettings(raw),
      );
    }
  });
});

describe("engine copies are byte-identical", () => {
  const sha256File = (path: string) =>
    createHash("sha256").update(readFileSync(path)).digest("hex");
  const cases: Array<[string, string]> = [
    ["src/engine/pricing.ts", "app/lib/pricing.ts"],
    ["src/engine/guard-settings.ts", "app/lib/guard-settings.ts"],
    [
      "plugin/src/engine/priceanchor.js",
      "extensions/priceanchor/assets/priceanchor.js",
    ],
    ...["de", "en.default", "es", "fr", "it", "nl", "pl", "sv"].map(
      (locale): [string, string] => [
        `plugin/src/locales/${locale}.json`,
        `extensions/priceanchor/locales/${locale}.json`,
      ],
    ),
  ];
  for (const [copy, source] of cases) {
    it(`${copy} matches ${source}`, () => {
      expect(sha256File(join(WIXROOT, copy))).toBe(
        sha256File(join(SHOPROOT, source)),
      );
    });
  }
});
