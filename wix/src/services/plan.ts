import { count, eq } from "drizzle-orm";
import type { WixKitConfig } from "#kit/config";
import type { KitDb } from "#kit/db/client";
import { installs } from "#kit/db/schema";
import { mapInstanceToPlan, parsePlans } from "#kit/billing/plans";
import { getAppInstance } from "#kit/wix/app-management";
import type { FetchFn } from "#kit/wix/transport";
import { trackedProducts } from "../schema";

export type Plan = "free" | "standard" | "unlimited";

export interface PlanCapabilities {
  productLimit: number;
  exportCsv: boolean;
  staleGuard: boolean;
  autoClear: boolean;
}

// Tier map, mirroring app/services/plan-enforcer.server.ts: Free 25 products;
// Standard $3.99: 250 + CSV export + stale-sale flagging; Unlimited $5.99:
// unlimited + auto-clear. PDF export and priority support are not ported.
export const PLAN_LIMITS: Record<Plan, PlanCapabilities> = {
  free: {
    productLimit: 25,
    exportCsv: false,
    staleGuard: false,
    autoClear: false,
  },
  standard: {
    productLimit: 250,
    exportCsv: true,
    staleGuard: true,
    autoClear: false,
  },
  unlimited: {
    productLimit: Infinity,
    exportCsv: true,
    staleGuard: true,
    autoClear: true,
  },
};

export function getPlanLimits(plan: string): PlanCapabilities {
  return (PLAN_LIMITS as Record<string, PlanCapabilities>)[plan] ??
    PLAN_LIMITS.free;
}

export interface PlanCheckResult {
  allowed: boolean;
  reason?: string;
  currentCount: number;
  limit: number;
  exportCsv: boolean;
  staleGuard: boolean;
  autoClear: boolean;
}

function denied(
  reason: string,
  currentCount: number,
  limits: PlanCapabilities,
): PlanCheckResult {
  return {
    allowed: false,
    reason,
    currentCount,
    limit: limits.productLimit,
    exportCsv: limits.exportCsv,
    staleGuard: limits.staleGuard,
    autoClear: limits.autoClear,
  };
}

// Shopify rule (plan-enforcer.server.ts:78-116): limits count tracked
// PRODUCTS, not variants. Unknown installs fail closed; unknown plan strings
// fall back to free. A downgrade never deletes data — it only blocks new
// products, which this check enforces by counting what is already tracked.
export async function checkPlanAllowsProduct(
  db: KitDb,
  instanceId: string,
  additional = 1,
): Promise<PlanCheckResult> {
  const rows = await db
    .select()
    .from(installs)
    .where(eq(installs.instanceId, instanceId))
    .limit(1);
  const install = rows[0];
  if (!install) {
    return denied("Install not found", 0, PLAN_LIMITS.free);
  }
  const limits = getPlanLimits(install.plan);
  const counted = await db
    .select({ n: count() })
    .from(trackedProducts)
    .where(eq(trackedProducts.instanceId, instanceId));
  const currentCount = counted[0]?.n ?? 0;
  if (
    limits.productLimit !== Infinity &&
    currentCount + additional > limits.productLimit
  ) {
    return denied(
      `Plan limit reached: ${currentCount}/${limits.productLimit} tracked products in use`,
      currentCount,
      limits,
    );
  }
  return {
    allowed: true,
    currentCount,
    limit: limits.productLimit,
    exportCsv: limits.exportCsv,
    staleGuard: limits.staleGuard,
    autoClear: limits.autoClear,
  };
}

export interface ReconcileSummary {
  checked: number;
  changed: number;
  errors: Array<{ instanceId: string; error: string }>;
}

// Plan reconcile (the /cron step between the base sweep and the product
// sync): re-reads every active install's plan from Get App Instance and
// converges rows the webhooks missed. One bad install must not starve the
// others, so failures are collected into the summary, never thrown.
export async function reconcilePlans(
  db: KitDb,
  config: WixKitConfig,
  opts: { fetchFn?: FetchFn; now?: () => Date } = {},
): Promise<ReconcileSummary> {
  const now = opts.now?.() ?? new Date();
  const plans = parsePlans(config.plans);
  const actives = await db
    .select()
    .from(installs)
    .where(eq(installs.status, "active"));
  const summary: ReconcileSummary = {
    checked: actives.length,
    changed: 0,
    errors: [],
  };
  for (const install of actives) {
    try {
      const response = await getAppInstance({
        config,
        instanceId: install.instanceId,
        fetchFn: opts.fetchFn,
      });
      const next = mapInstanceToPlan(
        response.instance,
        { plan: install.plan, planUpdatedAt: install.planUpdatedAt },
        plans,
        now,
      );
      if (
        next.plan !== install.plan ||
        next.renews !== install.renews ||
        next.planFlags !== install.planFlags
      ) {
        await db
          .update(installs)
          .set({
            plan: next.plan,
            renews: next.renews,
            planUpdatedAt: next.planUpdatedAt,
            planFlags: next.planFlags,
            updatedAt: now.toISOString(),
          })
          .where(eq(installs.instanceId, install.instanceId))
          .run();
        summary.changed += 1;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `priceanchor-wix: plan reconcile failed for ${install.instanceId}: ${message}`,
      );
      summary.errors.push({ instanceId: install.instanceId, error: message });
    }
  }
  return summary;
}
