import { Hono } from "hono";
import { and, asc, count, eq } from "drizzle-orm";
import { requireInstall, type WixAppVariables } from "#kit/auth/guard";
import { loadConfig } from "#kit/config";
import { createDb, type KitDb } from "#kit/db/client";
import type { InstallRow } from "#kit/db/schema";
import { webhookEvents } from "#kit/db/schema";
import { classifyStale, compareAtSince } from "../engine/pricing";
import { loadExportRows, rowsToCsv } from "../services/export";
import { getPlanLimits } from "../services/plan";
import { priorForSnapshots } from "../services/prior-price";
import { readGuardSettings, writeGuardSettings } from "../services/settings";
import { autoClearStaleSales } from "../services/stale-guard";
import { priceSnapshots, storefrontHits, trackedProducts } from "../schema";

type ApiBindings = { Bindings: Env; Variables: WixAppVariables };

async function overview(db: KitDb, install: InstallRow) {
  const limits = getPlanLimits(install.plan);
  const counted = await db
    .select({ n: count() })
    .from(trackedProducts)
    .where(eq(trackedProducts.instanceId, install.instanceId));
  const oldest = await db
    .select({ firstSeenAt: trackedProducts.firstSeenAt })
    .from(trackedProducts)
    .where(eq(trackedProducts.instanceId, install.instanceId))
    .orderBy(asc(trackedProducts.firstSeenAt))
    .limit(1);
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const hits = await db
    .select({ day: storefrontHits.day, count: storefrontHits.count })
    .from(storefrontHits)
    .where(eq(storefrontHits.instanceId, install.instanceId));
  const ignored = await db
    .selectDistinct({ eventType: webhookEvents.eventType })
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.instanceId, install.instanceId),
        eq(webhookEvents.status, "ignored"),
      ),
    );
  return {
    plan: install.plan,
    trackedCount: counted[0]?.n ?? 0,
    limit: limits.productLimit === Infinity ? null : limits.productLimit,
    coverageStart: oldest[0]?.firstSeenAt ?? null,
    storefrontRequests7d: hits
      .filter((h) => h.day >= cutoff)
      .reduce((sum, h) => sum + h.count, 0),
    unhandledEventTypes: [
      ...new Set(
        ignored
          .map((r) => r.eventType)
          .filter((t): t is string => typeof t === "string"),
      ),
    ].sort(),
  };
}

// Merchant dashboard API, every route behind the dashboard guard:
// overview, products (recorded state + priors + stale flags), settings
// (plan-gated), CSV export (Standard+), and the dashboard-triggered
// auto-clear run (Unlimited).
export function dashboardApi(): Hono<ApiBindings> {
  const api = new Hono<ApiBindings>();
  api.use(requireInstall("dashboard"));

  api.get("/overview", async (c) => {
    return c.json(await overview(createDb(c.env.DB), c.var.install));
  });

  api.get("/products", async (c) => {
    const db = createDb(c.env.DB);
    const install = c.var.install;
    const asOf = new Date();
    const staleGuard = getPlanLimits(install.plan).staleGuard;
    const tracked = await db
      .select()
      .from(trackedProducts)
      .where(eq(trackedProducts.instanceId, install.instanceId))
      .orderBy(asc(trackedProducts.firstSeenAt));
    const snapshots = await db
      .select()
      .from(priceSnapshots)
      .where(eq(priceSnapshots.instanceId, install.instanceId))
      .orderBy(asc(priceSnapshots.capturedAt), asc(priceSnapshots.id));
    const byProduct = new Map<string, typeof snapshots>();
    for (const snapshot of snapshots) {
      const list = byProduct.get(snapshot.productId) ?? [];
      list.push(snapshot);
      byProduct.set(snapshot.productId, list);
    }
    const products = tracked.map((row) => {
      const list = byProduct.get(row.productId) ?? [];
      const computed = priorForSnapshots(
        list,
        row.currency ?? "USD",
        row.firstSeenAt,
        asOf,
      );
      const byVariant = new Map<string, typeof list>();
      for (const snapshot of list) {
        const group = byVariant.get(snapshot.variantId) ?? [];
        group.push(snapshot);
        byVariant.set(snapshot.variantId, group);
      }
      const variants = [...byVariant.entries()].map(([variantId, group]) => {
        const current = group[group.length - 1]!;
        const points = group.map((s) => ({
          priceMinor: s.priceMinor,
          capturedAt: new Date(s.capturedAt),
          compareAtMinor: s.compareAtMinor,
        }));
        const since = compareAtSince(points, current.compareAtMinor);
        const ageDays =
          current.compareAtMinor === null || since === null
            ? null
            : Math.floor((asOf.getTime() - since.getTime()) / 86_400_000);
        return {
          variantId,
          priceMinor: current.priceMinor,
          compareAtMinor: current.compareAtMinor,
          prior: computed.variants[variantId]?.prior ?? null,
          stale: staleGuard
            ? {
                status: classifyStale(ageDays, current.compareAtMinor),
                ageDays,
              }
            : null,
        };
      });
      return {
        productId: row.productId,
        title: row.title,
        slug: row.slug,
        currency: row.currency ?? "USD",
        firstSeenAt: row.firstSeenAt,
        variants,
      };
    });
    return c.json({ products });
  });

  api.get("/settings", async (c) => {
    const db = createDb(c.env.DB);
    return c.json(await readGuardSettings(db, c.var.install.instanceId));
  });

  api.post("/settings", async (c) => {
    const db = createDb(c.env.DB);
    const install = c.var.install;
    const patch = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      return c.json({ error: "bad_request" }, 400);
    }
    const result = await writeGuardSettings(
      db,
      install.instanceId,
      install.plan,
      patch,
    );
    if (!result.ok) {
      return c.json({ error: "plan_required", reason: result.reason }, 403);
    }
    return c.json(result.settings);
  });

  api.get("/export.csv", async (c) => {
    const db = createDb(c.env.DB);
    const install = c.var.install;
    if (!getPlanLimits(install.plan).exportCsv) {
      return c.json({ error: "plan_required" }, 403);
    }
    const csv = rowsToCsv(await loadExportRows(db, install.instanceId));
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="priceanchor-history-${stamp}.csv"`,
      },
    });
  });

  api.post("/stale-guard/clear", async (c) => {
    const install = c.var.install;
    if (!getPlanLimits(install.plan).autoClear) {
      return c.json({ error: "plan_required" }, 403);
    }
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    return c.json(
      await autoClearStaleSales(
        createDb(c.env.DB),
        config,
        install.instanceId,
        install.plan,
      ),
    );
  });

  return api;
}
