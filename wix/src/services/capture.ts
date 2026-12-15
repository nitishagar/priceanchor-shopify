import { and, desc, eq } from "drizzle-orm";
import type { KitDb } from "#kit/db/client";
import { parsePriceToMinor } from "../engine/pricing";
import { priceSnapshots, trackedProducts } from "../schema";
import { checkPlanAllowsProduct } from "./plan";

export interface CaptureVariant {
  variantId: string;
  visible: boolean;
  priceMinor: number | null;
  compareAtMinor: number | null;
}

export interface CaptureProduct {
  productId: string;
  title?: string;
  slug?: string;
  currency?: string;
  variants: CaptureVariant[];
}

export type CaptureOutcome = "tracked" | "stale" | "blocked_by_plan";

export interface CaptureResult {
  outcome: CaptureOutcome;
  productId: string;
  snapshots: number;
  skipped: number;
}

function optString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// Pulls the product entity out of a catalog event envelope: updated
// deliveries carry updatedEvent.currentEntity (normalized by the kit's
// decode), created deliveries carry createdEvent.entityAsJson in
// string-or-object form (parsed here — the kit normalizes updated only).
export function extractProductEntity(data: unknown): unknown {
  const obj = (data ?? {}) as Record<string, unknown>;
  const updated = obj.updatedEvent as Record<string, unknown> | undefined;
  if (updated?.currentEntity !== undefined) return updated.currentEntity;
  const created = obj.createdEvent as Record<string, unknown> | undefined;
  const asJson = created?.entityAsJson;
  if (typeof asJson === "string") {
    try {
      return JSON.parse(asJson) as unknown;
    } catch {
      return undefined;
    }
  }
  return asJson;
}

function variantPrices(price: unknown): {
  priceMinor: number | null;
  compareAtMinor: number | null;
} {
  const obj = (price ?? {}) as Record<string, unknown>;
  const amount = (node: unknown): unknown =>
    (node as Record<string, unknown> | null)?.amount;
  return {
    priceMinor: parsePriceToMinor(amount(obj.actualPrice)),
    compareAtMinor:
      obj.compareAtPrice === undefined || obj.compareAtPrice === null
        ? null
        : parsePriceToMinor(amount(obj.compareAtPrice)),
  };
}

// Normalizes the Products-API product shape (webhook currentEntity): id,
// name, slug, ISO currency, variantsInfo.variants[] with id/visible/price.
// A missing variants list is NOT an error (legacy partial events omit it) —
// the product is tracked with zero diffs and the daily sync fills the gap.
// Returns null only when the entity has no product id (unprocessable).
export function normalizeWebhookProduct(
  entity: unknown,
): CaptureProduct | null {
  const obj = (entity ?? {}) as Record<string, unknown>;
  const productId = optString(obj.id);
  if (!productId) return null;
  const rawVariants =
    (obj.variantsInfo as Record<string, unknown> | null)?.variants ??
    (obj as Record<string, unknown>).variants;
  const variants: CaptureVariant[] = [];
  if (Array.isArray(rawVariants)) {
    for (const item of rawVariants) {
      const v = (item ?? {}) as Record<string, unknown>;
      const variantId = optString(v.id);
      if (!variantId) continue;
      if (v.visible === false) continue;
      const { priceMinor, compareAtMinor } = variantPrices(v.price);
      variants.push({ variantId, visible: true, priceMinor, compareAtMinor });
    }
  }
  return {
    productId,
    title: optString(obj.name),
    slug: optString(obj.slug),
    currency: optString(obj.currency),
    variants,
  };
}

export async function newestSnapshot(
  db: KitDb,
  instanceId: string,
  productId: string,
  variantId: string,
): Promise<{ priceMinor: number; compareAtMinor: number | null } | null> {
  const rows = await db
    .select({
      priceMinor: priceSnapshots.priceMinor,
      compareAtMinor: priceSnapshots.compareAtMinor,
    })
    .from(priceSnapshots)
    .where(
      and(
        eq(priceSnapshots.instanceId, instanceId),
        eq(priceSnapshots.productId, productId),
        eq(priceSnapshots.variantId, variantId),
      ),
    )
    .orderBy(desc(priceSnapshots.capturedAt), desc(priceSnapshots.id))
    .limit(1);
  return rows[0] ?? null;
}

// Price-diffed recording, shared by webhooks and the sync: the newest
// snapshot is read BEFORE the insert (oracle order — price-webhook.test.ts),
// and a row is written only when price or compare-at differs. Variants with
// no parseable price are skipped, never recorded as null.
export async function diffAndRecordVariants(
  db: KitDb,
  input: {
    instanceId: string;
    productId: string;
    variants: CaptureVariant[];
    capturedAt: string;
    source: "webhook" | "sync";
  },
): Promise<{ snapshots: number; skipped: number }> {
  let snapshots = 0;
  let skipped = 0;
  for (const variant of input.variants) {
    if (variant.priceMinor === null) {
      skipped += 1;
      continue;
    }
    const newest = await newestSnapshot(
      db,
      input.instanceId,
      input.productId,
      variant.variantId,
    );
    if (
      newest &&
      newest.priceMinor === variant.priceMinor &&
      (newest.compareAtMinor ?? null) === (variant.compareAtMinor ?? null)
    ) {
      continue;
    }
    const inserted = await db
      .insert(priceSnapshots)
      .values({
        instanceId: input.instanceId,
        productId: input.productId,
        variantId: variant.variantId,
        priceMinor: variant.priceMinor,
        compareAtMinor: variant.compareAtMinor,
        capturedAt: input.capturedAt,
        source: input.source,
      })
      .onConflictDoNothing()
      .run();
    if ((inserted.meta?.changes ?? 0) > 0) snapshots += 1;
  }
  return { snapshots, skipped };
}

// Records one product event: skips events at or before last_event_at (the
// ordering guard), plan-checks first-seen products (over the limit → not
// tracked, counted as blocked_by_plan), refreshes the tracked row, and
// diff-records every visible variant. eventTime/seenAt are ISO strings;
// comparisons are lexicographic, which orders ISO-8601 chronologically.
// Two ordering rules keep capturedAt truthful: (1) a variant-less partial
// event never advances last_event_at (nothing was recorded, so a later sync
// with an equal updatedDate still backfills the gap instead of skipping as
// stale); (2) bootstrap snapshots take install time only for first-seen
// products — for already-seen ones the product's updatedDate keeps rows in
// true chronological order (installedAt could predate recorded webhooks).
export async function captureProductEvent(
  db: KitDb,
  input: {
    instanceId: string;
    product: CaptureProduct;
    eventTime?: string;
    seenAt: string;
    source: "webhook" | "sync";
    bootstrapInstalledAt?: string;
    now?: () => Date;
  },
): Promise<CaptureResult> {
  const now = input.now?.() ?? new Date();
  const hasVariants = input.product.variants.length > 0;
  const rows = await db
    .select()
    .from(trackedProducts)
    .where(
      and(
        eq(trackedProducts.instanceId, input.instanceId),
        eq(trackedProducts.productId, input.product.productId),
      ),
    )
    .limit(1);
  const existing = rows[0];
  if (
    existing &&
    input.eventTime &&
    existing.lastEventAt &&
    input.eventTime <= existing.lastEventAt
  ) {
    return {
      outcome: "stale",
      productId: input.product.productId,
      snapshots: 0,
      skipped: 0,
    };
  }
  if (!existing) {
    const check = await checkPlanAllowsProduct(db, input.instanceId);
    if (!check.allowed) {
      return {
        outcome: "blocked_by_plan",
        productId: input.product.productId,
        snapshots: 0,
        skipped: 0,
      };
    }
    await db
      .insert(trackedProducts)
      .values({
        instanceId: input.instanceId,
        productId: input.product.productId,
        title: input.product.title ?? null,
        slug: input.product.slug ?? null,
        currency: input.product.currency ?? null,
        firstSeenAt: input.seenAt,
        lastEventAt: hasVariants ? (input.eventTime ?? null) : null,
        updatedAt: now.toISOString(),
      })
      .run();
  } else {
    const set: Record<string, string | null> = {
      updatedAt: now.toISOString(),
    };
    if (input.eventTime && hasVariants) set.lastEventAt = input.eventTime;
    if (input.product.title !== undefined) set.title = input.product.title;
    if (input.product.slug !== undefined) set.slug = input.product.slug;
    if (input.product.currency !== undefined) {
      set.currency = input.product.currency;
    }
    await db
      .update(trackedProducts)
      .set(set)
      .where(
        and(
          eq(trackedProducts.instanceId, input.instanceId),
          eq(trackedProducts.productId, input.product.productId),
        ),
      )
      .run();
  }
  const capturedAt =
    !existing && input.bootstrapInstalledAt
      ? input.bootstrapInstalledAt
      : (input.eventTime ?? input.seenAt);
  const { snapshots, skipped } = await diffAndRecordVariants(db, {
    instanceId: input.instanceId,
    productId: input.product.productId,
    variants: input.product.variants,
    capturedAt,
    source: input.source,
  });
  return {
    outcome: "tracked",
    productId: input.product.productId,
    snapshots,
    skipped,
  };
}
