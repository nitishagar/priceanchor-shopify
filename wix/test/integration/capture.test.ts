import { describe, expect, it } from "vitest";
import { TEST_CRON_SECRET } from "#kit/testing/fake-wix";
import { signWebhookEvent } from "#kit/testing/sign-webhook";
import {
  d1Execute,
  kitBase,
} from "#kit/testing/wrangler-dev";
import { BILLING_EVENT_TYPES } from "#kit/webhooks/event-types";
import { STORES_EVENT_TYPES } from "#kit/webhooks/event-types";

// End-to-end price capture (S2-P2-E1): install → webhooks record price
// history with replay/plan-limit enforcement → /cron records what webhooks
// missed and reconciles plans. One D1 read for the whole file; everything
// else asserts through HTTP statuses and the /cron summary.
//
// NOTE on the /storefront/prior clause of S2-P2-E1: the endpoint lands in
// Phase 3, so this file asserts its input (the recorded rows: p1rows = 2 at
// 800/1000) instead of the HTTP call. S2-P3-E1 replays this same scenario
// through the endpoint ("after a webhook lowers a price the endpoint returns
// the new prior on the next request").

const WEB = "e2e-web";
const CRON = "e2e-cron";
const T1 = "2026-11-19T12:00:00.000Z";
const T2 = "2026-11-19T13:00:00.000Z";
const INSTALL_T = "2026-12-01T00:00:00.000Z";

function privateKey(): string {
  const key = process.env.KIT_TEST_PRIVATE_KEY;
  if (!key) throw new Error("KIT_TEST_PRIVATE_KEY is not set");
  return key;
}

async function postWebhook(envelope: {
  eventType: string;
  instanceId?: string;
  data: unknown;
}): Promise<{ status: number; body: string }> {
  const body = await signWebhookEvent(envelope, privateKey());
  const res = await fetch(`${kitBase()}/webhook`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body,
  });
  await res.text();
  return { status: res.status, body };
}

async function postRawWebhook(body: string): Promise<number> {
  const res = await fetch(`${kitBase()}/webhook`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body,
  });
  await res.text();
  return res.status;
}

const drain = (ms = 700) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function installEnvelope(instanceId: string, eventId: string) {
  return {
    eventType: BILLING_EVENT_TYPES.installed,
    instanceId,
    data: { id: eventId, eventTime: INSTALL_T, appId: "test-app-id" },
  };
}

function productEnvelope(
  instanceId: string,
  eventId: string,
  productId: string,
  price: string,
  eventTime: string,
) {
  return {
    eventType: STORES_EVENT_TYPES.productUpdated,
    instanceId,
    data: {
      id: eventId,
      entityId: productId,
      eventTime,
      updatedEvent: {
        currentEntity: {
          id: productId,
          name: `Product ${productId}`,
          slug: productId,
          currency: "USD",
          updatedDate: eventTime,
          variantsInfo: {
            variants: [
              {
                id: "v1",
                visible: true,
                price: { actualPrice: { amount: price } },
              },
            ],
          },
        },
      },
    },
  };
}

describe("price capture end to end", () => {
  it("installs and records a price drop with its replay ignored", async () => {
    const install = await postWebhook(installEnvelope(WEB, "evt-install-web"));
    expect(install.status).toBe(200);
    await drain();
    const first = await postWebhook(
      productEnvelope(WEB, "evt-p1-t1", "e2e-p1", "10.00", T1),
    );
    expect(first.status).toBe(200);
    await drain();
    const second = await postWebhook(
      productEnvelope(WEB, "evt-p1-t2", "e2e-p1", "8.00", T2),
    );
    expect(second.status).toBe(200);
    await drain();
    // True replay: the identical signed body goes through again.
    const replayStatus = await postRawWebhook(first.body);
    expect(replayStatus).toBe(200);
    await drain();
  });

  it("tracks products up to the free limit (part 1)", async () => {
    for (let i = 2; i <= 13; i += 1) {
      const res = await postWebhook(
        productEnvelope(WEB, `evt-p${i}`, `e2e-p${i}`, "10.00", T1),
      );
      expect(res.status).toBe(200);
      await drain(600);
    }
  });

  it("tracks products up to the free limit (part 2) and blocks product 26", async () => {
    for (let i = 14; i <= 25; i += 1) {
      const res = await postWebhook(
        productEnvelope(WEB, `evt-p${i}`, `e2e-p${i}`, "10.00", T1),
      );
      expect(res.status).toBe(200);
      await drain(600);
    }
    // 25 tracked (e2e-p1..e2e-p25); the 26th is answered 200 but not tracked.
    // This passing proves the install was still on the free plan: /cron has
    // not run yet, and no purchase event was ever sent.
    const blocked = await postWebhook(
      productEnvelope(WEB, "evt-blocked", "e2e-blocked", "10.00", T1),
    );
    expect(blocked.status).toBe(200);
    await drain();
  });

  it("cron reconciles plans and records the missed catalog prices", async () => {
    const install = await postWebhook(installEnvelope(CRON, "evt-install-cron"));
    expect(install.status).toBe(200);
    await drain();
    const res = await fetch(`${kitBase()}/cron`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    });
    expect(res.status).toBe(200);
    const summary = (await res.json()) as {
      jobs: {
        "plan-reconcile": { checked: number; changed: number; errors: unknown[] };
        "product-sync": {
          installs: number;
          productsWalked: number;
          tracked: number;
          snapshots: number;
          blockedByPlan: number;
          bootstrapsCompleted: number;
          errors: unknown[];
        };
      };
    };
    // Reconcile runs before the sync and flips installs to the fake's paid
    // Standard plan. Counts are lower bounds, not exact: every integration
    // file shares one D1, and file order differs between local runs and CI,
    // so other files' installs may already be present. The scoped D1 read
    // below proves this file's own two installs flipped.
    expect(summary.jobs["plan-reconcile"].errors).toEqual([]);
    expect(summary.jobs["plan-reconcile"].checked).toBeGreaterThanOrEqual(2);
    expect(summary.jobs["plan-reconcile"].changed).toBeGreaterThanOrEqual(2);
    // Each install bootstraps the two fake catalog products (3 variants);
    // the web install's own 25 webhook products are untouched by the walk.
    expect(summary.jobs["product-sync"].errors).toEqual([]);
    expect(summary.jobs["product-sync"].installs).toBeGreaterThanOrEqual(2);
    expect(summary.jobs["product-sync"].tracked).toBeGreaterThanOrEqual(4);
    expect(summary.jobs["product-sync"].snapshots).toBeGreaterThanOrEqual(6);
    expect(summary.jobs["product-sync"].blockedByPlan).toBe(0);
    expect(
      summary.jobs["product-sync"].bootstrapsCompleted,
    ).toBeGreaterThanOrEqual(2);

    // The single D1 read for this file: installs, tracked counts, the P-1
    // price history (2 rows: the replay added nothing), the blocked product
    // absent, sync rows present, both bootstraps complete. One row of scalar
    // subqueries, not a UNION: D1 rejects long compound SELECTs ("too many
    // terms in compound SELECT" at 13 arms).
    const rows = await d1Execute<Record<string, string | number | null>>(
      `SELECT
         (SELECT plan FROM installs WHERE instance_id = '${WEB}') AS install_web,
         (SELECT plan_updated_at FROM installs WHERE instance_id = '${WEB}') AS install_web_stamp,
         (SELECT plan FROM installs WHERE instance_id = '${CRON}') AS install_cron,
         (SELECT COUNT(*) FROM tracked_products WHERE instance_id = '${WEB}') AS tracked_web,
         (SELECT COUNT(*) FROM tracked_products WHERE instance_id = '${CRON}') AS tracked_cron,
         (SELECT COUNT(*) FROM price_snapshots WHERE instance_id = '${WEB}' AND product_id = 'e2e-p1') AS p1rows,
         (SELECT MIN(price_minor) FROM price_snapshots WHERE instance_id = '${WEB}' AND product_id = 'e2e-p1') AS p1min,
         (SELECT MAX(price_minor) FROM price_snapshots WHERE instance_id = '${WEB}' AND product_id = 'e2e-p1') AS p1max,
         (SELECT COUNT(*) FROM tracked_products WHERE instance_id = '${WEB}' AND product_id = 'e2e-blocked') AS blocked,
         (SELECT COUNT(*) FROM price_snapshots WHERE instance_id = '${WEB}' AND source = 'sync') AS syncrows_web,
         (SELECT COUNT(*) FROM price_snapshots WHERE instance_id = '${CRON}' AND source = 'sync') AS syncrows_cron,
         (SELECT bootstrap_done FROM sync_state WHERE instance_id = '${WEB}') AS boot_web,
         (SELECT bootstrap_done FROM sync_state WHERE instance_id = '${CRON}') AS boot_cron`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      install_web: "standard",
      install_web_stamp: "2026-11-01T00:00:00.000Z",
      install_cron: "standard",
      tracked_web: 27,
      tracked_cron: 2,
      p1rows: 2,
      p1min: 800,
      p1max: 1000,
      blocked: 0,
      syncrows_web: 3,
      syncrows_cron: 3,
      boot_web: 1,
      boot_cron: 1,
    });
  });
});
