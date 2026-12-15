import { eq } from "drizzle-orm";
import type { KitDb } from "#kit/db/client";
import { installs } from "#kit/db/schema";
import {
  DEFAULT_GUARD_SETTINGS,
  parseGuardSettings,
  type GuardSettings,
} from "../engine/guard-settings";
import { getPlanLimits } from "./plan";

export interface DashboardSettings extends GuardSettings {
  enabled: boolean;
}

export const DEFAULT_DASHBOARD_SETTINGS: DashboardSettings = {
  ...DEFAULT_GUARD_SETTINGS,
  enabled: true,
};

// Guard settings live in installs.settings_json under the "priceanchor" key
// (the kit never interprets that column). The flagging guard defaults on;
// auto-clear defaults off via the engine defaults.
export async function readGuardSettings(
  db: KitDb,
  instanceId: string,
): Promise<DashboardSettings> {
  const rows = await db
    .select({ settingsJson: installs.settingsJson })
    .from(installs)
    .where(eq(installs.instanceId, instanceId))
    .limit(1);
  const raw = rows[0]?.settingsJson;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const scoped = (parsed.priceanchor ?? {}) as Record<string, unknown>;
  return {
    ...parseGuardSettings(scoped),
    enabled: scoped.enabled !== false,
  };
}

export type WriteSettingsResult =
  | { ok: true; settings: DashboardSettings }
  | { ok: false; reason: string };

// Merges a settings patch with plan gates: `enabled` is free, thresholds
// need Standard or higher, autoClear needs Unlimited. Unknown plans fall
// back to free (fail closed on capabilities).
export async function writeGuardSettings(
  db: KitDb,
  instanceId: string,
  plan: string,
  patch: Record<string, unknown>,
): Promise<WriteSettingsResult> {
  const limits = getPlanLimits(plan);
  const current = await readGuardSettings(db, instanceId);
  // Gates apply to effective escalations, so full-object saves and
  // downgraded installs echoing stored values never 403 spuriously.
  if (patch.autoClear === true && !current.autoClear && !limits.autoClear) {
    return { ok: false, reason: "auto-clear needs Unlimited" };
  }
  const candidate = parseGuardSettings({ ...current, ...patch });
  const movesThresholds =
    candidate.warnDays !== current.warnDays ||
    candidate.reviewDays !== current.reviewDays ||
    candidate.staleDays !== current.staleDays;
  if (movesThresholds && !limits.staleGuard) {
    return { ok: false, reason: "stale guard thresholds need Standard or higher" };
  }
  const merged: DashboardSettings = {
    enabled:
      typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    ...candidate,
    autoClear:
      typeof patch.autoClear === "boolean"
        ? patch.autoClear
        : current.autoClear,
  };
  const rows = await db
    .select({ settingsJson: installs.settingsJson })
    .from(installs)
    .where(eq(installs.instanceId, instanceId))
    .limit(1);
  let parsed: Record<string, unknown> = {};
  try {
    parsed = (
      rows[0]?.settingsJson ? JSON.parse(rows[0].settingsJson) : {}
    ) as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  parsed.priceanchor = merged;
  await db
    .update(installs)
    .set({ settingsJson: JSON.stringify(parsed), updatedAt: new Date().toISOString() })
    .where(eq(installs.instanceId, instanceId))
    .run();
  return { ok: true, settings: merged };
}
