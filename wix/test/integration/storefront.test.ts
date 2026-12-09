import { describe, expect, it } from "vitest";
import {
  TEST_INSTANCE_ID,
  TEST_VISITOR_TOKEN,
} from "#kit/testing/fake-wix";
import { signWebhookEvent } from "#kit/testing/sign-webhook";
import { d1Execute, kitBase } from "#kit/testing/wrangler-dev";
import { BILLING_EVENT_TYPES } from "#kit/webhooks/event-types";
import { STORES_EVENT_TYPES } from "#kit/webhooks/event-types";
import de from "../../plugin/src/locales/de.json";

// Storefront endpoint end to end (S2-P3-E1): auth, cross-tenant isolation,
// CORS, and the recorded-history merge behind GET /storefront/prior. All
// assertions go through HTTP; this file needs no D1 read. The Token Info
// fake always answers TEST_INSTANCE_ID, so that install carries this file's
// flows. No /cron here: the capture file already covers it, and skipping it
// keeps the two files' installs independent.
//
// NOTE: "catalog upstream failing → 204" is not reachable over HTTP (the
// fake never fails), so it is pinned in test/unit/storefront.test.ts
// ("returns null when the catalog is unreachable") instead.

const TSHIRT = "dd093852-35c6-4e09-a22c-4a5f175b2b1c";
const V_M = "ac00ed6f-1077-4672-b8ec-ace4ec283ff4";
const V_L = "b100ed6f-1077-4672-b8ec-ace4ec283ff5";
// Event times stay inside the 30-day window whenever the suite runs.
const NOW = Date.now();
const T1 = new Date(NOW - 2 * 24 * 60 * 60 * 1000).toISOString();
const T2 = new Date(NOW - 1 * 24 * 60 * 60 * 1000).toISOString();

function privateKey(): string {
  const key = process.env.KIT_TEST_PRIVATE_KEY;
  if (!key) throw new Error("KIT_TEST_PRIVATE_KEY is not set");
  return key;
}

async function postWebhook(envelope: {
  eventType: string;
  instanceId?: string;
  data: unknown;
}): Promise<number> {
  const body = await signWebhookEvent(envelope, privateKey());
  const res = await fetch(`${kitBase()}/webhook`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body,
  });
  await res.text();
  return res.status;
}

async function getPrior(
  params: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${kitBase()}/storefront/prior${params}`, { headers });
}

function authed(headers: Record<string, string> = {}): Record<string, string> {
  return { ...headers, authorization: `Bearer ${TEST_VISITOR_TOKEN}` };
}

const drain = (ms = 700) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("storefront endpoint end to end", () => {
  it("installs and refuses unauthenticated callers", async () => {
    const install = await postWebhook({
      eventType: BILLING_EVENT_TYPES.installed,
      instanceId: TEST_INSTANCE_ID,
      data: { id: "evt-sf-install", eventTime: T1, appId: "test-app-id" },
    });
    expect(install).toBe(200);
    await drain();
    expect((await getPrior(`?productId=${TSHIRT}`)).status).toBe(401);
    expect(
      (await getPrior(`?productId=${TSHIRT}`, { authorization: "Bearer nope" }))
        .status,
    ).toBe(401);
  });

  it("returns the new prior after a webhook lowers a price", async () => {
    for (const [eventId, price, eventTime] of [
      ["evt-sf-t1", "10.00", T1],
      ["evt-sf-t2", "8.00", T2],
    ] as const) {
      const status = await postWebhook({
        eventType: STORES_EVENT_TYPES.productUpdated,
        instanceId: TEST_INSTANCE_ID,
        data: {
          id: eventId,
          entityId: TSHIRT,
          eventTime,
          updatedEvent: {
            currentEntity: {
              id: TSHIRT,
              name: "Example T-Shirt",
              slug: "example-t-shirt",
              currency: "USD",
              updatedDate: eventTime,
              variantsInfo: {
                variants: [
                  {
                    id: V_M,
                    visible: true,
                    price: { actualPrice: { amount: price } },
                  },
                ],
              },
            },
          },
        },
      });
      expect(status).toBe(200);
      await drain();
    }
    const res = await getPrior(`?productId=${TSHIRT}`, authed());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      currency: string;
      country: string;
      l10n: { prefix: string; infix: string };
      variants: Record<
        string,
        {
          priceMinor: number;
          prior: { lowestMinor: number; windowDays: number; capturedAt: string } | null;
          former: { lowestMinor: number; windowDays: number; lastOfferedAt: string } | null;
        }
      >;
    };
    expect(body.currency).toBe("USD");
    // wrangler dev --local reports cf.country "US"; the endpoint passes it
    // through (missing → "" is pinned in test/unit/storefront.test.ts).
    expect(body.country).toBe("US");
    // Current price is live from Get Product (8.99); the prior comes from
    // pre-current history (10.00 — the 8.00 row is the current state).
    // This is the S2-P2-E1 clause: 10.00 then 8.00 → prior 10.00.
    expect(body.variants[V_M]?.priceMinor).toBe(899);
    expect(body.variants[V_M]?.prior).toMatchObject({
      lowestMinor: 1000,
      windowDays: 30,
      capturedAt: T1,
    });
    expect(body.variants[V_M]?.former).toMatchObject({
      lowestMinor: 1000,
      windowDays: 90,
      lastOfferedAt: T1,
    });
    // The L variant has no history: live price, null lines.
    expect(body.variants[V_L]?.priceMinor).toBe(999);
    expect(body.variants[V_L]?.prior).toBeNull();
  });

  it("answers 204 for unknown and cross-instance products", async () => {
    const unknown = await getPrior("?productId=prod-unknown", authed());
    expect(unknown.status).toBe(204);
    // Another install's product, asked through this install's token.
    const install = await postWebhook({
      eventType: BILLING_EVENT_TYPES.installed,
      instanceId: "e2e-sf-other",
      data: { id: "evt-sf-install-other", eventTime: T1, appId: "test-app-id" },
    });
    expect(install).toBe(200);
    await drain();
    // Delivered as productCreated: created events carry
    // createdEvent.entityAsJson rather than updatedEvent.currentEntity.
    const tracked = await postWebhook({
      eventType: STORES_EVENT_TYPES.productCreated,
      instanceId: "e2e-sf-other",
      data: {
        id: "evt-sf-other-p",
        entityId: "e2e-sf-other-product",
        eventTime: T1,
        createdEvent: {
          entityAsJson: {
            id: "e2e-sf-other-product",
            name: "Other product",
            slug: "other",
            currency: "USD",
            updatedDate: T1,
            variantsInfo: {
              variants: [
                { id: "v1", visible: true, price: { actualPrice: { amount: "5.00" } } },
              ],
            },
          },
        },
      },
    });
    expect(tracked).toBe(200);
    await drain();
    const cross = await getPrior("?productId=e2e-sf-other-product", authed());
    expect(cross.status).toBe(204);
  });

  it("sends CORS headers only to Wix origins", async () => {
    const allowed = await getPrior(
      `?productId=${TSHIRT}`,
      authed({ origin: "https://example.wixsite.com" }),
    );
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "https://example.wixsite.com",
    );
    const foreign = await getPrior(
      `?productId=${TSHIRT}`,
      authed({ origin: "https://evil.example.com" }),
    );
    expect(foreign.status).toBe(200);
    expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
    const preflight = await fetch(`${kitBase()}/storefront/prior`, {
      method: "OPTIONS",
      headers: { origin: "https://example.wixstudio.com" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "https://example.wixstudio.com",
    );
  });

  it("serves locale strings from the locale param", async () => {
    const res = await getPrior(`?productId=${TSHIRT}&locale=de`, authed());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { l10n: { prefix: string; infix: string } };
    expect(body.l10n).toEqual({
      prefix: de.priceanchor.sentence_prefix,
      infix: de.priceanchor.sentence_infix,
    });
  });

  it("recorded the created event's product and snapshot", async () => {
    // The single D1 read for this file: proves the productCreated delivery
    // above tracked the product (the cross-instance 204 alone cannot show
    // that — an untracked product 204s the same way).
    const rows = await d1Execute<{ tracked: number; rows: number }>(
      `SELECT
         (SELECT COUNT(*) FROM tracked_products WHERE instance_id = 'e2e-sf-other') AS tracked,
         (SELECT COUNT(*) FROM price_snapshots WHERE instance_id = 'e2e-sf-other') AS rows`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tracked: 1, rows: 1 });
  });
});
