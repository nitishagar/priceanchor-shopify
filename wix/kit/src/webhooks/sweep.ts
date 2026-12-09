import { and, eq, inArray, lt, or } from "drizzle-orm";
import type { WixKitConfig } from "../config";
import { withJobLock } from "../cron";
import type { KitDb } from "../db/client";
import { loadActiveInstall } from "../db/installs";
import { webhookEvents } from "../db/schema";
import type { DecodedWebhookEvent } from "./decode";
import { BILLING_EVENT_TYPES } from "./event-types";
import {
  defaultLastEventTime,
  markDead,
  markDone,
  markIgnored,
  recordFailure,
  runOneEvent,
  type LastEventTimeLoader,
  type WebhookHandlers,
} from "./dispatch";
import { decideWebhookAction, isSweepCandidate } from "./retry-policy";

export interface SweepSummary {
  scanned: number;
  processed: number;
  retried: number;
  skippedStale: number;
  dead: number;
  ignored: number;
  pruned: number;
  errors: number;
}

export interface SweepOptions {
  config: WixKitConfig;
  handlers: WebhookHandlers;
  getLastEventTime?: LastEventTimeLoader;
  now?: Date;
}

function rebuildEvent(row: {
  eventType: string | null;
  instanceId: string | null;
  entityId: string | null;
  eventTime: string | null;
  eventId: string | null;
  payloadJson: string | null;
}): DecodedWebhookEvent | null {
  if (!row.eventType || !row.payloadJson) return null;
  let data: unknown;
  try {
    data = JSON.parse(row.payloadJson);
  } catch {
    return null;
  }
  return {
    eventType: row.eventType,
    instanceId: row.instanceId ?? undefined,
    entityId: row.entityId ?? undefined,
    eventTime: row.eventTime ?? undefined,
    eventId: row.eventId ?? undefined,
    data,
  };
}

// Retries events left pending or failed, under the sweep job lock (a second
// concurrent sweep skips by returning null). Every row is settled on its own:
// an unexpected error on one row counts and continues, never aborts the pass.
// Rows done or ignored for over 7 days are pruned.
export async function runSweep(
  db: KitDb,
  opts: SweepOptions,
): Promise<SweepSummary | null> {
  const now = opts.now ?? new Date();
  return withJobLock(db, "webhook-sweep", async () => {
    const summary: SweepSummary = {
      scanned: 0,
      processed: 0,
      retried: 0,
      skippedStale: 0,
      dead: 0,
      ignored: 0,
      pruned: 0,
      errors: 0,
    };
    const pendingCutoff = new Date(now.getTime() - 60_000).toISOString();
    const candidates = await db
      .select()
      .from(webhookEvents)
      .where(
        or(
          eq(webhookEvents.status, "failed"),
          and(
            eq(webhookEvents.status, "pending"),
            lt(webhookEvents.receivedAt, pendingCutoff),
          ),
        ),
      );
    const loader =
      opts.getLastEventTime ??
      ((iid: string, eid: string | undefined) =>
        defaultLastEventTime(db, iid, eid));
    for (const row of candidates) {
      summary.scanned += 1;
      try {
        if (
          !isSweepCandidate(
            { status: row.status, receivedAt: row.receivedAt },
            now,
          )
        ) {
          continue;
        }
        const install = row.instanceId
          ? await loadActiveInstall(db, {
              instanceId: row.instanceId,
              siteId: undefined,
            })
          : null;
        if (!install && row.eventType !== BILLING_EVENT_TYPES.installed) {
          await markIgnored(db, row.id, now.toISOString());
          summary.ignored += 1;
          continue;
        }
        const lastTime = await loader(
          row.instanceId as string,
          row.entityId ?? undefined,
        );
        const action = decideWebhookAction(
          {
            status: row.status,
            attempts: row.attempts,
            eventTime: row.eventTime ?? undefined,
            receivedAt: row.receivedAt,
            installKnown: true,
          },
          lastTime,
        );
        if (action === "skipDuplicate") continue;
        if (action === "skipStale") {
          await markDone(db, row.id, now.toISOString());
          summary.skippedStale += 1;
          continue;
        }
        if (action === "dead") {
          await markDead(
            db,
            row.id,
            now.toISOString(),
            "attempts exhausted",
            row.attempts,
          );
          summary.dead += 1;
          continue;
        }
        const handler = opts.handlers[row.eventType ?? ""];
        if (!handler) {
          await markIgnored(db, row.id, now.toISOString());
          summary.ignored += 1;
          continue;
        }
        const event = rebuildEvent(row);
        if (!event) {
          const outcome = await recordFailure(
            db,
            { id: row.id, attempts: row.attempts },
            "unprocessable payload",
            now.toISOString(),
          );
          if (outcome === "dead") summary.dead += 1;
          else summary.retried += 1;
          continue;
        }
        const outcome = await runOneEvent(
          db,
          { id: row.id, attempts: row.attempts },
          handler,
          { event, config: opts.config, now },
        );
        if (outcome === "done") summary.processed += 1;
        else if (outcome === "dead") summary.dead += 1;
        else summary.retried += 1;
      } catch {
        summary.errors += 1;
      }
    }
    const pruneCutoff = new Date(
      now.getTime() - 7 * 24 * 3600 * 1000,
    ).toISOString();
    const pruned = await db
      .delete(webhookEvents)
      .where(
        and(
          inArray(webhookEvents.status, ["done", "ignored"]),
          lt(webhookEvents.updatedAt, pruneCutoff),
        ),
      )
      .run();
    summary.pruned = pruned.meta?.changes ?? 0;
    return summary;
  });
}
