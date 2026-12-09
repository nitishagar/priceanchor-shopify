import { and, asc, eq } from "drizzle-orm";
import type { KitDb } from "#kit/db/client";
import {
  caFormerPriceHeuristic,
  euPriorPrice,
  lastObservedAt,
  type PricePoint,
} from "../engine/pricing";
import { priceSnapshots, trackedProducts } from "../schema";

export interface PriorLine {
  lowestMinor: number;
  currency: string;
  capturedAt: string;
  windowDays: 30;
}

export interface FormerLine {
  lowestMinor: number;
  currency: string;
  lastOfferedAt: string;
  windowDays: 90;
}

export interface VariantPrior {
  priceMinor: number;
  compareAtMinor: number | null;
  prior: PriorLine | null;
  former: FormerLine | null;
}

export interface PriorResult {
  currency: string;
  firstSeenAt: string;
  variants: Record<string, VariantPrior>;
}

// Pure per-product core over already-loaded snapshots (ascending
// capturedAt): the dashboard reuses it for bulk loads without N+1 queries.
// The single newest row per variant is the current state and is EXCLUDED
// from the lines: folding it into the minimum would hide the storefront line
// forever after every drop (oracle warning, price-webhook.test.ts), and
// S2-P2-E1 pins "10.00 then 8.00 → prior 10.00". lastObservedAt likewise
// runs over the included set only. Single-observation variants therefore
// report null lines with a current price. (Parity note, same as Shopify's
// change-only rows: a price stable for 40 days then dropped shows no line,
// because no observation falls inside the window.)
export function priorForSnapshots(
  snapshots: Array<{
    variantId: string;
    priceMinor: number;
    compareAtMinor: number | null;
    capturedAt: string;
  }>,
  currency: string,
  firstSeenAt: string,
  asOf: Date,
): PriorResult {
  const byVariant = new Map<string, typeof snapshots>();
  for (const snapshot of snapshots) {
    const list = byVariant.get(snapshot.variantId) ?? [];
    list.push(snapshot);
    byVariant.set(snapshot.variantId, list);
  }
  const variants: Record<string, VariantPrior> = {};
  for (const [variantId, list] of byVariant) {
    const current = list[list.length - 1];
    if (!current) continue;
    const points: PricePoint[] = list.slice(0, -1).map((s) => ({
      priceMinor: s.priceMinor,
      capturedAt: new Date(s.capturedAt),
      currency,
    }));
    const prior = euPriorPrice(points, asOf);
    const former = caFormerPriceHeuristic(points, asOf);
    const priorObserved =
      prior.lowestMinor === null
        ? null
        : lastObservedAt(points, prior.lowestMinor);
    const formerObserved =
      former.lowestMinor === null
        ? null
        : lastObservedAt(points, former.lowestMinor);
    variants[variantId] = {
      priceMinor: current.priceMinor,
      compareAtMinor: current.compareAtMinor,
      prior:
        prior.lowestMinor === null || !priorObserved
          ? null
          : {
              lowestMinor: prior.lowestMinor,
              currency,
              capturedAt: priorObserved.toISOString(),
              windowDays: 30,
            },
      former:
        former.lowestMinor === null || !formerObserved
          ? null
          : {
              lowestMinor: former.lowestMinor,
              currency,
              lastOfferedAt: formerObserved.toISOString(),
              windowDays: 90,
            },
    };
  }
  return { currency, firstSeenAt, variants };
}

// Prior prices for one product: per variant the current price/compare-at plus
// the EU 30-day lowest (prior) and the 90-day former price (former), with
// lastObservedAt supplying the ISO date each line was last seen at (the
// capturedAt/lastOfferedAt the storefront engine parses). Both lines are
// always computed; the storefront serves former to US visitors and prior to
// everyone else (Shopify parity: Canada included). Null when untracked.
export async function priorFor(
  db: KitDb,
  instanceId: string,
  productId: string,
  asOf: Date,
): Promise<PriorResult | null> {
  const tracked = await db
    .select()
    .from(trackedProducts)
    .where(
      and(
        eq(trackedProducts.instanceId, instanceId),
        eq(trackedProducts.productId, productId),
      ),
    )
    .limit(1);
  const row = tracked[0];
  if (!row) return null;
  const snapshots = await db
    .select()
    .from(priceSnapshots)
    .where(
      and(
        eq(priceSnapshots.instanceId, instanceId),
        eq(priceSnapshots.productId, productId),
      ),
    )
    .orderBy(asc(priceSnapshots.capturedAt), asc(priceSnapshots.id));
  return priorForSnapshots(
    snapshots,
    row.currency ?? "USD",
    row.firstSeenAt,
    asOf,
  );
}
