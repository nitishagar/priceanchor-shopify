// Stale-sale guard core, copied as functions from
// app/services/stale-guard.server.ts:34-53 (byte-identity does not hold: the
// import path differs, so parity is pinned function-by-function in
// test/unit/stale-guard.test.ts against the Shopify module).
import {
  classifyStale,
  DEFAULT_STALE_THRESHOLDS,
  type StaleStatus,
  type StaleThresholds,
} from "./pricing";

export interface CompareAtInfo {
  productId: string;
  variantId: string;
  compareAtMinor: number | null;
  // When this compare-at value was first observed (oldest unchanged snapshot).
  compareAtSince: Date | null;
}

export interface StaleFinding extends CompareAtInfo {
  status: StaleStatus;
  ageDays: number | null;
}

export function findStaleSales(
  infos: CompareAtInfo[],
  asOf: Date = new Date(),
  thresholds: StaleThresholds = DEFAULT_STALE_THRESHOLDS,
): StaleFinding[] {
  return infos.map((info) => {
    const ageDays =
      info.compareAtMinor === null || info.compareAtSince === null
        ? null
        : Math.floor(
            (asOf.getTime() - info.compareAtSince.getTime()) /
              (24 * 60 * 60 * 1000),
          );
    return {
      ...info,
      ageDays,
      status: classifyStale(ageDays, info.compareAtMinor, thresholds),
    };
  });
}
