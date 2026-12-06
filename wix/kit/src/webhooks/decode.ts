import type { JWTPayload } from "jose";

export class WebhookDecodeError extends Error {
  constructor(message: string) {
    super(`webhook decode: ${message}`);
    this.name = "WebhookDecodeError";
  }
}

export interface DecodedWebhookEvent {
  eventType: string;
  instanceId: string | undefined;
  entityId: string | undefined;
  eventTime: string | undefined;
  eventId: string | undefined;
  data: unknown;
}

function parseObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "string") {
    throw new WebhookDecodeError(`${what} is not a string`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new WebhookDecodeError(`${what} is not valid JSON`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new WebhookDecodeError(`${what} is not an object`);
  }
  return parsed as Record<string, unknown>;
}

function optString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// Decodes the double-JSON envelope Wix signs: payload.data is the envelope
// { eventType, instanceId, data, identity }, and the envelope's data is the
// event object. Entity events carry the entity either parsed
// (updatedEvent.currentEntity, per the schema) or stringified
// (updatedEvent.currentEntityAsJson, per Wix's example); both are normalized
// to currentEntity so handlers read one shape.
export function decodeWebhookEvent(payload: JWTPayload): DecodedWebhookEvent {
  const envelope = parseObject(payload.data, "payload.data");
  const eventType = optString(envelope.eventType);
  if (!eventType) throw new WebhookDecodeError("missing eventType");
  const inner = parseObject(envelope.data, "envelope.data");
  const updated =
    typeof inner.updatedEvent === "object" && inner.updatedEvent !== null
      ? (inner.updatedEvent as Record<string, unknown>)
      : null;
  if (updated && updated.currentEntity === undefined) {
    const asJson = updated.currentEntityAsJson;
    if (typeof asJson === "string") {
      updated.currentEntity = parseObject(asJson, "currentEntityAsJson");
    } else if (
      typeof asJson === "object" &&
      asJson !== null &&
      !Array.isArray(asJson)
    ) {
      updated.currentEntity = asJson;
    }
  }
  return {
    eventType,
    instanceId: optString(envelope.instanceId),
    entityId: optString(inner.entityId),
    eventTime: optString(inner.eventTime),
    eventId: optString(inner.id),
    data: inner,
  };
}
