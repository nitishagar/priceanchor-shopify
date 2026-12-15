import { and, asc, eq } from "drizzle-orm";
import type { WixKitConfig } from "#kit/config";
import type { KitDb } from "#kit/db/client";
import type { FetchFn } from "#kit/wix/transport";
import { clearVariantCompareAt } from "#kit/wix/products-write";
import { compareAtSince } from "../engine/pricing";
import {
  findStaleSales,
  type CompareAtInfo,
  type StaleFinding,
} from "../engine/stale-guard";
import { priceSnapshots, trackedProducts } from "../schema";
import { getPlanLimits } from "./plan";
import { readGuardSettings } from "./settings";

export interface AutoClearResult {
  cleared: string[];
  failures: Array<{ variantId: string; error: string }>;
}

// Current compare-at state per variant, from recorded snapshots: the newest
// compare-at value plus when it was first observed (compareAtSince over the
// variant's full history).
export async function collectCompareAtInfos(
  db: KitDb,
  instanceId: string,
): Promise<CompareAtInfo[]> {
  const tracked = await db
    .select({ productId: trackedProducts.productId })
    .from(trackedProducts)
    .where(eq(trackedProducts.instanceId, instanceId));
  const infos: CompareAtInfo[] = [];
  for (const { productId } of tracked) {
    const snapshots = await db
      .select()
      .from(priceSnapshots)
      .where(
        and(
          eq(priceSnapshots.instanceId, instanceId),
          eq(priceSnapshots.productId, productId),
        ),
      )
      .orderBy(asc(priceSnapshots.capturedAt));
    const byVariant = new Map<string, typeof snapshots>();
    for (const snapshot of snapshots) {
      const list = byVariant.get(snapshot.variantId) ?? [];
      list.push(snapshot);
      byVariant.set(snapshot.variantId, list);
    }
    for (const [variantId, list] of byVariant) {
      const current = list[list.length - 1];
      if (!current) continue;
      const points = list.map((s) => ({
        priceMinor: s.priceMinor,
        capturedAt: new Date(s.capturedAt),
        compareAtMinor: s.compareAtMinor,
      }));
      infos.push({
        productId,
        variantId,
        compareAtMinor: current.compareAtMinor,
        compareAtSince: compareAtSince(points, current.compareAtMinor),
      });
    }
  }
  return infos;
}

// Dashboard-triggered auto-clear (Shopify parity on the rule, merchant
// action on the trigger so failures can be shown): with the guard enabled,
// autoClear on, and the Unlimited plan, clears every compare-at anchor at
// the "stale" tier through the base client. Failures are collected, never
// thrown.
export async function autoClearStaleSales(
  db: KitDb,
  config: WixKitConfig,
  instanceId: string,
  plan: string,
  opts: { fetchFn?: FetchFn; now?: Date } = {},
): Promise<AutoClearResult> {
  const result: AutoClearResult = { cleared: [], failures: [] };
  const settings = await readGuardSettings(db, instanceId);
  if (!settings.enabled || !settings.autoClear) return result;
  if (!getPlanLimits(plan).autoClear) return result;
  const asOf = opts.now ?? new Date();
  const findings: StaleFinding[] = findStaleSales(
    await collectCompareAtInfos(db, instanceId),
    asOf,
    settings,
  );
  for (const finding of findings) {
    if (finding.status !== "stale") continue;
    try {
      await clearVariantCompareAt({
        config,
        instanceId,
        productId: finding.productId,
        variantId: finding.variantId,
        fetchFn: opts.fetchFn,
      });
      result.cleared.push(finding.variantId);
    } catch (err) {
      result.failures.push({
        variantId: finding.variantId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return result;
}
