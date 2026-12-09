import { eq } from "drizzle-orm";
import { WixKitConfigError, type WixKitConfig } from "../config";
import type { KitDb } from "../db/client";
import { installs, webhookEvents } from "../db/schema";
import { purgeInstall } from "../purge";
import type { TenantTable } from "../tenant";
import type { AppInstance } from "../wix/app-management";
import type { DecodedWebhookEvent } from "../webhooks/decode";
import type {
  WebhookHandler,
  WebhookHandlers,
} from "../webhooks/dispatch";
import { BILLING_EVENT_TYPES } from "../webhooks/event-types";

export interface PlanConfig {
  plan: string;
  productId: string;
  name: string;
}

// Row-shaped plan state: exactly the installs columns a transition may touch.
// Downgrades can never delete data because settings and counts are not here.
export interface PlanState {
  plan: string;
  renews: number;
  planUpdatedAt: string;
  planFlags: string;
}

// Validates WIX_PLANS entries: non-empty plan key and name, a productId that
// is the Dev Center vendor product id (a slug like "standard", not the plan
// GUID — the checkout API looks plans up by vendorProduct), empty only for
// the free plan, which has nothing to buy; uniqueness on all three so both
// mapping directions are unambiguous.
export function parsePlans(json: unknown): PlanConfig[] {
  if (!Array.isArray(json)) {
    throw new WixKitConfigError("WIX_PLANS", "must be a JSON array");
  }
  const plans = json.map((entry, i) => {
    const label = `WIX_PLANS[${i}]`;
    if (typeof entry !== "object" || entry === null) {
      throw new WixKitConfigError("WIX_PLANS", `${label} must be an object`);
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.plan !== "string" || !record.plan) {
      throw new WixKitConfigError(
        "WIX_PLANS",
        `${label}.plan must be a non-empty string`,
      );
    }
    if (typeof record.name !== "string" || !record.name) {
      throw new WixKitConfigError(
        "WIX_PLANS",
        `${label}.name must be a non-empty string`,
      );
    }
    if (typeof record.productId !== "string") {
      throw new WixKitConfigError(
        "WIX_PLANS",
        `${label}.productId must be a string`,
      );
    }
    if (record.plan === "free") {
      if (record.productId !== "") {
        throw new WixKitConfigError(
          "WIX_PLANS",
          `${label}.productId must be empty for the free plan`,
        );
      }
    } else if (!record.productId) {
      throw new WixKitConfigError(
        "WIX_PLANS",
        `${label}.productId must be a non-empty vendor product id`,
      );
    }
    return {
      plan: record.plan,
      productId: record.productId,
      name: record.name,
    };
  });
  for (const key of ["plan", "productId", "name"] as const) {
    const seen = new Set<string>();
    for (const [i, entry] of plans.entries()) {
      if (key === "productId" && entry.productId === "") continue;
      if (seen.has(entry[key])) {
        throw new WixKitConfigError(
          "WIX_PLANS",
          `WIX_PLANS[${i}].${key} duplicates an earlier entry`,
        );
      }
      seen.add(entry[key]);
    }
  }
  return plans;
}

export function parsePlanFlags(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed)
      ? parsed.filter((f): f is string => typeof f === "string")
      : [];
  } catch {
    return [];
  }
}

export function serializePlanFlags(flags: string[]): string {
  return JSON.stringify([...new Set(flags)]);
}

export type BillingEvent =
  | {
      type: "purchased" | "changed";
      vendorProductId: string;
      operationTimeStamp: string;
    }
  | { type: "cancelled"; vendorProductId?: string }
  | { type: "invoice"; status: string };

function stamped(
  currentPlan: string,
  currentPlanUpdatedAt: string,
  next: Omit<PlanState, "planUpdatedAt">,
  stamp: string,
): PlanState {
  return {
    ...next,
    planUpdatedAt: next.plan === currentPlan ? currentPlanUpdatedAt : stamp,
  };
}

// Pure plan-state transition for one billing event. Webhook purchases map by
// vendor product id; an unknown id fails closed to free plus a flag, never
// a guess. Cancellations stop renewal without touching the plan (a cancel for
// a plan we no longer hold is a stale out-of-order event and is skipped).
// Sync re-reads (mapInstanceToPlan) converge anything missed.
export function applyBillingEvent(
  install: PlanState,
  event: BillingEvent,
  plans: PlanConfig[],
): PlanState {
  switch (event.type) {
    case "purchased":
    case "changed": {
      const match = plans.find((p) => p.productId === event.vendorProductId);
      // planUpdatedAt tracks the event's own timestamp (Wix clock), so late
      // events compare against the same clock that produced them.
      if (!match) {
        return stamped(
          install.plan,
          install.planUpdatedAt,
          {
            plan: "free",
            renews: 0,
            planFlags: serializePlanFlags(["plan_unknown"]),
          },
          event.operationTimeStamp,
        );
      }
      return stamped(
        install.plan,
        install.planUpdatedAt,
        { plan: match.plan, renews: 1, planFlags: serializePlanFlags([]) },
        event.operationTimeStamp,
      );
    }
    case "cancelled": {
      if (install.renews === 0) return { ...install };
      if (event.vendorProductId !== undefined) {
        const current = plans.find((p) => p.plan === install.plan);
        if (current && current.productId !== event.vendorProductId) {
          return { ...install };
        }
      }
      return { ...install, renews: 0 };
    }
    case "invoice": {
      const flags = parsePlanFlags(install.planFlags);
      if (event.status === "PAID") {
        if (!flags.includes("payment_failed")) return { ...install };
        return {
          ...install,
          planFlags: serializePlanFlags(
            flags.filter((f) => f !== "payment_failed"),
          ),
        };
      }
      if (flags.includes("payment_failed")) return { ...install };
      return {
        ...install,
        planFlags: serializePlanFlags([...flags, "payment_failed"]),
      };
    }
    default:
      throw new Error(
        `unknown billing event: ${(event as BillingEvent).type}`,
      );
  }
}

// Maps a Get App Instance response to plan state. Sync truth: free when Wix
// reports free (this is what flips a cancelled plan after expiry); paid plans
// map by package name, Wix's only plan identifier on this response. Dev Center
// shows the slug form ("standard") as the Product ID while the API docs call
// packageName the plan "name", so an exact match wins and a single
// case-insensitive match is the fallback; ambiguous matches fail closed.
function matchSingle<T>(candidates: T[]): T | undefined {
  return candidates.length === 1 ? candidates[0] : undefined;
}

function matchPackageName(plans: PlanConfig[], packageName: string): PlanConfig | undefined {
  return (
    plans.find((p) => p.name === packageName) ??
    matchSingle(plans.filter((p) => p.name.toLowerCase() === packageName.toLowerCase()))
  );
}

export function mapInstanceToPlan(
  instance: AppInstance | null | undefined,
  current: { plan: string; planUpdatedAt: string },
  plans: PlanConfig[],
  now: Date,
): PlanState {
  if (!instance || instance.isFree !== false) {
    return stamped(
      current.plan,
      current.planUpdatedAt,
      { plan: "free", renews: 0, planFlags: serializePlanFlags([]) },
      now.toISOString(),
    );
  }
  const packageName = instance.billing?.packageName;
  const match =
    typeof packageName === "string" ? matchPackageName(plans, packageName) : undefined;
  const stamp =
    typeof instance.billing?.timeStamp === "string"
      ? instance.billing.timeStamp
      : now.toISOString();
  if (!match) {
    return stamped(
      current.plan,
      current.planUpdatedAt,
      {
        plan: "free",
        renews: 0,
        planFlags: serializePlanFlags(["plan_unknown"]),
      },
      stamp,
    );
  }
  return stamped(
    current.plan,
    current.planUpdatedAt,
    {
      plan: match.plan,
      renews: instance.billing?.autoRenewing === false ? 0 : 1,
      planFlags: serializePlanFlags([]),
    },
    stamp,
  );
}

function planUpdate(
  current: { plan: string; renews: number; planUpdatedAt: string; planFlags: string },
  next: PlanState,
  timestamp: string,
): Record<string, unknown> | null {
  if (
    next.plan === current.plan &&
    next.renews === current.renews &&
    next.planFlags === current.planFlags
  ) {
    return null;
  }
  return {
    plan: next.plan,
    renews: next.renews,
    planUpdatedAt: next.planUpdatedAt,
    planFlags: next.planFlags,
    updatedAt: timestamp,
  };
}

function requireString(data: unknown, field: string): string {
  const value = (data as Record<string, unknown> | null)?.[field];
  if (typeof value !== "string" || !value) {
    throw new Error(`billing event is missing ${field}`);
  }
  return value;
}

// Kit billing + lifecycle handlers, shared by every port: install upserts the
// install row (a reinstall reactivates as free, keeping site fields and
// settings), removal purges the instance, and billing events move plan state
// through applyBillingEvent. Events for a vanished install are quiet no-ops:
// there is nothing left to bill.
export function createBillingHandlers(
  portTables: TenantTable[],
): WebhookHandlers {
  const planEvent =
    (type: "purchased" | "changed"): WebhookHandler =>
    async (event, ctx) => {
      const data = event.data as Record<string, unknown> | null;
      const vendorProductId = requireString(data, "vendorProductId");
      const operationTimeStamp = requireString(data, "operationTimeStamp");
      const applied = await applyToInstall(ctx, event, (install) => {
        if (operationTimeStamp <= install.planUpdatedAt) return null;
        return applyBillingEvent(
          install,
          { type, vendorProductId, operationTimeStamp },
          parsePlans(ctx.config.plans),
        );
      });
      if (
        applied &&
        parsePlanFlags(applied.planFlags).includes("plan_unknown")
      ) {
        console.warn(
          `wix-app-kit: unknown vendor product ${vendorProductId}`,
        );
      }
    };

  const handlers: WebhookHandlers = {
    [BILLING_EVENT_TYPES.installed]: async (event, ctx) => {
      if (!event.instanceId) return;
      const data = (event.data ?? {}) as Record<string, unknown>;
      const timestamp = new Date().toISOString();
      const appId =
        typeof data.appId === "string" ? data.appId : ctx.config.appId;
      // planUpdatedAt starts on the event's own clock so later purchases
      // compare without skew; a reinstall reactivates as free.
      const planStamp = event.eventTime ?? timestamp;
      const fresh = {
        status: "active",
        plan: "free",
        renews: 0,
        planUpdatedAt: planStamp,
        planFlags: serializePlanFlags([]),
        updatedAt: timestamp,
      };
      await ctx.db
        .insert(installs)
        .values({
          instanceId: event.instanceId,
          appId,
          ...fresh,
          installedAt: timestamp,
        })
        .onConflictDoUpdate({ target: installs.instanceId, set: fresh })
        .run();
    },

    [BILLING_EVENT_TYPES.removed]: async (event, ctx) => {
      if (!event.instanceId) return;
      await purgeInstall(ctx.db, event.instanceId, [
        webhookEvents,
        ...portTables,
      ]);
    },

    [BILLING_EVENT_TYPES.purchased]: planEvent("purchased"),
    [BILLING_EVENT_TYPES.changed]: planEvent("changed"),

    [BILLING_EVENT_TYPES.cancelled]: async (event, ctx) => {
      const data = (event.data ?? {}) as Record<string, unknown>;
      const vendorProductId =
        typeof data.vendorProductId === "string"
          ? data.vendorProductId
          : undefined;
      await applyToInstall(ctx, event, (install) =>
        applyBillingEvent(
          install,
          { type: "cancelled", vendorProductId },
          parsePlans(ctx.config.plans),
        ),
      );
    },

    [BILLING_EVENT_TYPES.invoice]: async (event, ctx) => {
      const status = requireString(event.data, "status");
      await applyToInstall(ctx, event, (install) =>
        applyBillingEvent(
          install,
          { type: "invoice", status },
          parsePlans(ctx.config.plans),
        ),
      );
    },
  };
  return handlers;
}

async function applyToInstall(
  ctx: { db: KitDb; config: WixKitConfig },
  event: DecodedWebhookEvent,
  transition: (install: PlanState) => PlanState | null,
): Promise<PlanState | null> {
  if (!event.instanceId) return null;
  const rows = await ctx.db
    .select()
    .from(installs)
    .where(eq(installs.instanceId, event.instanceId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const timestamp = new Date().toISOString();
  const next = transition({
    plan: row.plan,
    renews: row.renews,
    planUpdatedAt: row.planUpdatedAt,
    planFlags: row.planFlags,
  });
  if (!next) return null;
  const update = planUpdate(
    {
      plan: row.plan,
      renews: row.renews,
      planUpdatedAt: row.planUpdatedAt,
      planFlags: row.planFlags,
    },
    next,
    timestamp,
  );
  if (!update) return null;
  await ctx.db
    .update(installs)
    .set(update)
    .where(eq(installs.instanceId, event.instanceId))
    .run();
  return next;
}
