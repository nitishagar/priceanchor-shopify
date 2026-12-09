import { eq } from "drizzle-orm";
import type { WixKitConfig } from "#kit/config";
import type { KitDb } from "#kit/db/client";
import { installs } from "#kit/db/schema";
import type { WixProduct } from "#kit/wix/catalog";
import type { FetchFn } from "#kit/wix/transport";
import { parsePriceToMinor } from "../engine/pricing";
import { syncState } from "../schema";
import {
  captureProductEvent,
  type CaptureProduct,
} from "./capture";
import { queryProductsPage } from "../wix/products";
import {
  queryVariantsPage,
  type ReadOnlyVariant,
} from "../wix/variants";

export interface SyncOptions {
  fetchFn?: FetchFn;
  now?: () => Date;
  bootstrapCap?: number;
  syncCap?: number;
}

export interface SyncSummary {
  installs: number;
  productsWalked: number;
  tracked: number;
  snapshots: number;
  blockedByPlan: number;
  bootstrapsCompleted: number;
  errors: Array<{ instanceId: string; error: string }>;
}

function toCaptureProduct(
  product: WixProduct,
  variants: ReadOnlyVariant[],
): CaptureProduct {
  return {
    productId: product.id,
    title: product.name,
    slug: product.slug,
    currency: product.currency,
    variants: variants
      .filter((v) => v.visible !== false)
      .map((v) => ({
        variantId: v.variantId,
        visible: true,
        priceMinor: parsePriceToMinor(v.price?.actualPrice?.amount),
        compareAtMinor:
          v.price?.compareAtPrice === undefined ||
          v.price?.compareAtPrice === null
            ? null
            : parsePriceToMinor(v.price.compareAtPrice.amount),
      })),
  };
}

async function variantsForProducts(
  config: WixKitConfig,
  instanceId: string,
  productIds: string[],
  fetchFn: FetchFn | undefined,
): Promise<Map<string, ReadOnlyVariant[]>> {
  const byProduct = new Map<string, ReadOnlyVariant[]>();
  let cursor: string | undefined;
  do {
    const page = await queryVariantsPage({
      config,
      instanceId,
      productIds,
      cursor,
      fetchFn,
    });
    for (const variant of page.variants) {
      const productId = variant.productData?.productId;
      if (!productId || !productIds.includes(productId)) continue;
      const list = byProduct.get(productId) ?? [];
      list.push(variant);
      byProduct.set(productId, list);
    }
    cursor = page.nextCursor;
  } while (cursor);
  return byProduct;
}

interface InstallWalk {
  productsWalked: number;
  tracked: number;
  snapshots: number;
  blockedByPlan: number;
  bootstrapCompleted: boolean;
}

// One install's reconciliation walk: products via queryProducts (100 per
// call, cursor saved in sync_state so a large catalog continues on the next
// run), prices via query-variants. First walk is the bootstrap (snapshot
// captured_at = install time for first-seen products, the product's
// updatedDate for already-seen ones, 1,000 products per run); steady walks
// record at the product's updatedDate and cover 2,000. New products go
// through the same plan check as webhooks; over the limit they are skipped.
async function syncOneInstall(
  db: KitDb,
  config: WixKitConfig,
  install: { instanceId: string; installedAt: string },
  opts: {
    runTime: string;
    now: () => Date;
    fetchFn?: FetchFn;
    bootstrapCap: number;
    syncCap: number;
  },
): Promise<InstallWalk> {
  const walk: InstallWalk = {
    productsWalked: 0,
    tracked: 0,
    snapshots: 0,
    blockedByPlan: 0,
    bootstrapCompleted: false,
  };
  const stateRows = await db
    .select()
    .from(syncState)
    .where(eq(syncState.instanceId, install.instanceId))
    .limit(1);
  let state = stateRows[0];
  if (!state) {
    await db
      .insert(syncState)
      .values({
        instanceId: install.instanceId,
        productCursor: null,
        bootstrapDone: 0,
        updatedAt: opts.runTime,
      })
      .run();
    state = {
      instanceId: install.instanceId,
      productCursor: null,
      bootstrapDone: 0,
      updatedAt: opts.runTime,
    };
  }
  const bootstrap = state.bootstrapDone === 0;
  const cap = bootstrap ? opts.bootstrapCap : opts.syncCap;
  let cursor = state.productCursor ?? undefined;
  for (;;) {
    const page = await queryProductsPage({
      config,
      instanceId: install.instanceId,
      cursor,
      fetchFn: opts.fetchFn,
    });
    if (page.products.length === 0) {
      cursor = undefined;
      break;
    }
    const byProduct = await variantsForProducts(
      config,
      install.instanceId,
      page.products.map((p) => p.id),
      opts.fetchFn,
    );
    for (const product of page.products) {
      const result = await captureProductEvent(db, {
        instanceId: install.instanceId,
        product: toCaptureProduct(product, byProduct.get(product.id) ?? []),
        eventTime: product.updatedDate,
        seenAt: opts.runTime,
        source: "sync",
        bootstrapInstalledAt: bootstrap ? install.installedAt : undefined,
        now: opts.now,
      });
      if (result.outcome === "tracked") walk.tracked += 1;
      if (result.outcome === "blocked_by_plan") walk.blockedByPlan += 1;
      walk.snapshots += result.snapshots;
    }
    walk.productsWalked += page.products.length;
    cursor = page.nextCursor;
    await db
      .update(syncState)
      .set({ productCursor: cursor ?? null, updatedAt: opts.runTime })
      .where(eq(syncState.instanceId, install.instanceId))
      .run();
    if (walk.productsWalked >= cap) break;
    if (!cursor) break;
  }
  if (!cursor) {
    await db
      .update(syncState)
      .set({
        productCursor: null,
        bootstrapDone: 1,
        updatedAt: opts.runTime,
      })
      .where(eq(syncState.instanceId, install.instanceId))
      .run();
    if (bootstrap) walk.bootstrapCompleted = true;
  }
  return walk;
}

// Daily reconciliation over every active install: the gap-filler behind the
// webhooks. Per-install failures are collected into the summary (and logged),
// never thrown, so one broken install cannot starve the rest.
export async function syncProducts(
  db: KitDb,
  config: WixKitConfig,
  opts: SyncOptions = {},
): Promise<SyncSummary> {
  const now = opts.now ?? (() => new Date());
  const runTime = now().toISOString();
  const actives = await db
    .select({ instanceId: installs.instanceId, installedAt: installs.installedAt })
    .from(installs)
    .where(eq(installs.status, "active"));
  const summary: SyncSummary = {
    installs: actives.length,
    productsWalked: 0,
    tracked: 0,
    snapshots: 0,
    blockedByPlan: 0,
    bootstrapsCompleted: 0,
    errors: [],
  };
  for (const install of actives) {
    try {
      const walk = await syncOneInstall(db, config, install, {
        runTime,
        now,
        fetchFn: opts.fetchFn,
        bootstrapCap: opts.bootstrapCap ?? 1000,
        syncCap: opts.syncCap ?? 2000,
      });
      summary.productsWalked += walk.productsWalked;
      summary.tracked += walk.tracked;
      summary.snapshots += walk.snapshots;
      summary.blockedByPlan += walk.blockedByPlan;
      if (walk.bootstrapCompleted) summary.bootstrapsCompleted += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `priceanchor-wix: product sync failed for ${install.instanceId}: ${message}`,
      );
      summary.errors.push({ instanceId: install.instanceId, error: message });
    }
  }
  return summary;
}
