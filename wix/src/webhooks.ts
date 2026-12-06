import type { DecodedWebhookEvent } from "#kit/webhooks/decode";
import type {
  HandlerContext,
  WebhookHandlers,
} from "#kit/webhooks/dispatch";
import { STORES_EVENT_TYPES } from "#kit/webhooks/event-types";
import {
  captureProductEvent,
  normalizeWebhookProduct,
} from "./services/capture";

// Product event handlers. Identifiers are data: Wix assigns the event types
// when webhooks are registered in the Dev Center; anything unlisted lands as
// ignored and shows in the dashboard's unhandled list, so a wrong identifier
// is visible on the dev site instead of silent. Created/updated capture
// prices; deleted keeps history and count (Shopify parity: no-op).
async function capture(
  event: DecodedWebhookEvent,
  ctx: HandlerContext,
): Promise<void> {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const updated = data.updatedEvent as Record<string, unknown> | undefined;
  const product = normalizeWebhookProduct(updated?.currentEntity);
  if (!event.instanceId) throw new Error("product event is missing instanceId");
  if (!product) throw new Error("product event carries no product entity");
  const timestamp = event.eventTime ?? new Date().toISOString();
  await captureProductEvent(ctx.db, {
    instanceId: event.instanceId,
    product,
    eventTime: event.eventTime,
    capturedAt: timestamp,
    seenAt: timestamp,
    source: "webhook",
  });
}

export const productWebhookHandlers: WebhookHandlers = {
  [STORES_EVENT_TYPES.productCreated]: capture,
  [STORES_EVENT_TYPES.productUpdated]: capture,
  [STORES_EVENT_TYPES.productDeleted]: async () => {},
};
