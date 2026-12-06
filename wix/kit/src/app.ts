import { Hono } from "hono";
import type { WixAppVariables } from "./auth/guard";
import { loadConfig, type WixKitConfig } from "./config";
import { requireCron, withJobLock } from "./cron";
import { createDb, type KitDb } from "./db/client";
import { createBillingHandlers } from "./billing/plans";
import { billingRoutes } from "./routes/billing";
import type { TenantTable } from "./tenant";
import { handleWebhook, type WebhookHandlers } from "./webhooks/dispatch";
import { runSweep } from "./webhooks/sweep";

export type WixHonoApp = Hono<{ Bindings: Env; Variables: WixAppVariables }>;

export interface CronJobContext {
  db: KitDb;
  config: WixKitConfig;
}

export interface CronJob {
  name: string;
  run: (ctx: CronJobContext) => Promise<unknown>;
}

export interface WixAppOptions {
  routes?: (app: WixHonoApp) => void;
  webhookHandlers?: WebhookHandlers;
  cronJobs?: CronJob[];
  tables?: TenantTable[];
}

// Composes one Wix app: the webhook entry (kit billing handlers under port
// handlers — kit wins name collisions so billing can never be shadowed),
// the guarded cron entry (sweep, then each port job under its own lock),
// the billing routes, the port's routes, and a deny-by-default JSON 404.
export function createWixApp(opts: WixAppOptions = {}): WixHonoApp {
  const app: WixHonoApp = new Hono();
  const billing = createBillingHandlers(opts.tables ?? []);
  const handlers: WebhookHandlers = { ...opts.webhookHandlers, ...billing };

  app.post("/webhook", async (c) => {
    const body = await c.req.text();
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    const result = await handleWebhook(body, {
      config,
      db: createDb(c.env.DB),
      handlers,
    });
    if (result.task) c.executionCtx.waitUntil(result.task());
    if (result.outcome === "rejected") {
      return c.json({ error: "bad_request" }, 400);
    }
    if (result.outcome === "error") return c.json({ error: "internal" }, 500);
    return c.json({ ok: true }, 200);
  });

  app.post("/cron", requireCron(), async (c) => {
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    const db = createDb(c.env.DB);
    const summary = await runSweep(db, { config, handlers });
    const jobs: Record<string, unknown> = {};
    for (const job of opts.cronJobs ?? []) {
      jobs[job.name] = await withJobLock(db, `cron:${job.name}`, () =>
        job.run({ db, config }),
      );
    }
    return c.json({ ok: true, sweep: summary, jobs });
  });

  app.route("/api/billing", billingRoutes());
  opts.routes?.(app);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  return app;
}
