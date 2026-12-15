import { and, desc, eq } from "drizzle-orm";
import type { WixKitConfig } from "../config";
import { sha256Hex } from "../hash";
import type { KitDb } from "../db/client";
import { loadActiveInstall } from "../db/installs";
import { webhookEvents } from "../db/schema";
import {
  decodeWebhookEvent,
  WebhookDecodeError,
  type DecodedWebhookEvent,
} from "./decode";
import { BILLING_EVENT_TYPES } from "./event-types";
import { decideWebhookAction, FAILED_ATTEMPT_CAP } from "./retry-policy";
import {
  verifyWebhookToken,
  WebhookTooLargeError,
  WebhookVerifyError,
} from "./verify";

export type WebhookOutcome =
  | "processed"
  | "duplicate"
  | "ignored"
  | "rejected"
  | "error";

export interface HandlerContext {
  db: KitDb;
  config: WixKitConfig;
  attempts: number;
}

export type WebhookHandler = (
  event: DecodedWebhookEvent,
  ctx: HandlerContext,
) => Promise<void>;

export type WebhookHandlers = Record<string, WebhookHandler | undefined>;

export type LastEventTimeLoader = (
  instanceId: string,
  entityId: string | undefined,
) => Promise<string | null>;

export interface HandleWebhookDeps {
  config: WixKitConfig;
  db: KitDb;
  handlers: WebhookHandlers;
  getLastEventTime?: LastEventTimeLoader;
  now?: () => Date;
}

export interface HandleWebhookResult {
  outcome: WebhookOutcome;
  status: number;
  task: (() => Promise<void>) | null;
}

// Latest done event time for one entity, from our own event rows. Ports may
// pass their own loader (their last_event_at column) instead.
export async function defaultLastEventTime(
  db: KitDb,
  instanceId: string,
  entityId: string | undefined,
): Promise<string | null> {
  if (!entityId) return null;
  const rows = await db
    .select({ eventTime: webhookEvents.eventTime })
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.instanceId, instanceId),
        eq(webhookEvents.entityId, entityId),
        eq(webhookEvents.status, "done"),
      ),
    )
    .orderBy(desc(webhookEvents.eventTime))
    .limit(1);
  return rows[0]?.eventTime ?? null;
}

export async function markDone(
  db: KitDb,
  id: string,
  timestamp: string,
): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ status: "done", payloadJson: null, updatedAt: timestamp })
    .where(eq(webhookEvents.id, id))
    .run();
}

export async function markIgnored(
  db: KitDb,
  id: string,
  timestamp: string,
): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ status: "ignored", updatedAt: timestamp })
    .where(eq(webhookEvents.id, id))
    .run();
}

export async function markDead(
  db: KitDb,
  id: string,
  timestamp: string,
  error: string,
  attempts: number,
): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ status: "dead", lastError: error, attempts, updatedAt: timestamp })
    .where(eq(webhookEvents.id, id))
    .run();
}

// Records one failed run: attempts+1, dead at the cap. Unprocessable rows go
// through this same path so every event dies by the same accounting.
export async function recordFailure(
  db: KitDb,
  row: { id: string; attempts: number },
  message: string,
  timestamp: string,
): Promise<"failed" | "dead"> {
  const attempts = row.attempts + 1;
  if (attempts >= FAILED_ATTEMPT_CAP) {
    await markDead(db, row.id, timestamp, message, attempts);
    return "dead";
  }
  await db
    .update(webhookEvents)
    .set({ status: "failed", attempts, lastError: message, updatedAt: timestamp })
    .where(eq(webhookEvents.id, row.id))
    .run();
  return "failed";
}

export async function runOneEvent(
  db: KitDb,
  row: { id: string; attempts: number },
  handler: WebhookHandler,
  ctx: { event: DecodedWebhookEvent; config: WixKitConfig; now: Date },
): Promise<"done" | "failed" | "dead"> {
  try {
    await handler(ctx.event, {
      db,
      config: ctx.config,
      attempts: row.attempts,
    });
  } catch (err) {
    const message = (
      err instanceof Error ? err.message : String(err)
    ).slice(0, 500);
    return recordFailure(db, row, message, ctx.now.toISOString());
  }
  await markDone(db, row.id, ctx.now.toISOString());
  return "done";
}

// Webhook entry point: reject oversize/unverifiable bodies with 400 before
// writing anything; insert the event row (body hash PK plus event-id unique
// index, so exact and re-signed retries are no-ops); unknown installs and
// unhandled types persist as ignored; anything else is processed by the
// returned task, which the route runs in waitUntil. Insert and bookkeeping
// failures answer 500 so Wix retries.
export async function handleWebhook(
  body: string,
  deps: HandleWebhookDeps,
): Promise<HandleWebhookResult> {
  const { config, db, handlers } = deps;
  const now = deps.now?.() ?? new Date();
  let decoded: DecodedWebhookEvent;
  try {
    const payload = await verifyWebhookToken(body, config.publicKeyPem);
    decoded = decodeWebhookEvent(payload);
  } catch (err) {
    if (
      err instanceof WebhookTooLargeError ||
      err instanceof WebhookVerifyError ||
      err instanceof WebhookDecodeError
    ) {
      return { outcome: "rejected", status: 400, task: null };
    }
    console.error("wix-app-kit: webhook verify/decode crashed");
    return { outcome: "error", status: 500, task: null };
  }

  // Install events bootstrap the install row itself, so they bypass the
  // known-install check every other event goes through.
  const isInstall = decoded.eventType === BILLING_EVENT_TYPES.installed;
  let installKnown = isInstall;
  if (!isInstall && decoded.instanceId !== undefined) {
    try {
      installKnown =
        (await loadActiveInstall(db, {
          instanceId: decoded.instanceId,
          siteId: undefined,
        })) !== null;
    } catch {
      return { outcome: "error", status: 500, task: null };
    }
  }
  const handler = handlers[decoded.eventType];
  const timestamp = now.toISOString();
  const id = await sha256Hex(body);
  const initialStatus = installKnown && handler ? "pending" : "ignored";
  try {
    const inserted = await db
      .insert(webhookEvents)
      .values({
        id,
        instanceId: decoded.instanceId ?? null,
        eventType: decoded.eventType,
        entityId: decoded.entityId ?? null,
        eventTime: decoded.eventTime ?? null,
        eventId: decoded.eventId ?? null,
        status: initialStatus,
        attempts: 0,
        lastError: null,
        payloadJson: JSON.stringify(decoded.data),
        receivedAt: timestamp,
        updatedAt: timestamp,
      })
      .onConflictDoNothing()
      .run();
    if ((inserted.meta?.changes ?? 0) === 0) {
      return { outcome: "duplicate", status: 200, task: null };
    }
  } catch {
    return { outcome: "error", status: 500, task: null };
  }
  if (initialStatus === "ignored" || !handler) {
    return { outcome: "ignored", status: 200, task: null };
  }
  const loader =
    deps.getLastEventTime ??
    ((iid: string, eid: string | undefined) =>
      defaultLastEventTime(db, iid, eid));
  let lastTime: string | null;
  try {
    lastTime = await loader(decoded.instanceId ?? "", decoded.entityId);
  } catch {
    return { outcome: "error", status: 500, task: null };
  }
  const action = decideWebhookAction(
    {
      status: "pending",
      attempts: 0,
      eventTime: decoded.eventTime,
      receivedAt: timestamp,
      installKnown: true,
    },
    lastTime,
  );
  if (action === "skipStale") {
    try {
      await markDone(db, id, timestamp);
    } catch {
      return { outcome: "error", status: 500, task: null };
    }
    return { outcome: "processed", status: 200, task: null };
  }
  const event = decoded;
  return {
    outcome: "processed",
    status: 200,
    task: () =>
      runOneEvent(db, { id, attempts: 0 }, handler, { event, config, now }).then(
        () => undefined,
      ),
  };
}
