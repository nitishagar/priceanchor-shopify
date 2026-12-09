import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { requireInstall, type WixAppVariables } from "../auth/guard";
import { loadConfig, WixKitConfigError } from "../config";
import { createDb } from "../db/client";
import { installs } from "../db/schema";
import {
  getAppInstance,
  getCheckoutUrl,
} from "../wix/app-management";
import { WixApiError } from "../wix/transport";
import {
  mapInstanceToPlan,
  parsePlanFlags,
  parsePlans,
} from "../billing/plans";

// Merchant billing routes, always behind the dashboard guard: open a Wix
// checkout for a configured plan, or re-read plan truth from Wix (which also
// backfills the site fields the install webhook cannot know).
export function billingRoutes(): Hono<{
  Bindings: Env;
  Variables: WixAppVariables;
}> {
  const app = new Hono<{ Bindings: Env; Variables: WixAppVariables }>();
  app.use(requireInstall("dashboard"));

  app.post("/checkout", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      plan?: unknown;
    } | null;
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    let plans;
    try {
      plans = parsePlans(config.plans);
    } catch (err) {
      if (err instanceof WixKitConfigError) {
        console.error(`wix-app-kit: invalid WIX_PLANS (${err.message})`);
        return c.json({ error: "internal" }, 500);
      }
      throw err;
    }
    const match =
      typeof body?.plan === "string"
        ? plans.find((p) => p.plan === body.plan)
        : undefined;
    if (!match || !match.productId) {
      return c.json({ error: "unknown_plan" }, 400);
    }
    try {
      const checkoutUrl = await getCheckoutUrl({
        config,
        instanceId: c.var.install.instanceId,
        productId: match.productId,
      });
      return c.json({ checkoutUrl });
    } catch (err) {
      if (err instanceof WixApiError) {
        console.error(
          `wix-app-kit: checkout upstream failure (${err.message})`,
        );
        return c.json({ error: "unavailable" }, 503);
      }
      throw err;
    }
  });

  app.post("/sync", async (c) => {
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    let plans;
    try {
      plans = parsePlans(config.plans);
    } catch (err) {
      if (err instanceof WixKitConfigError) {
        console.error(`wix-app-kit: invalid WIX_PLANS (${err.message})`);
        return c.json({ error: "internal" }, 500);
      }
      throw err;
    }
    let remote;
    try {
      remote = await getAppInstance({
        config,
        instanceId: c.var.install.instanceId,
      });
    } catch (err) {
      if (err instanceof WixApiError) {
        console.error("wix-app-kit: instance upstream failure");
        return c.json({ error: "unavailable" }, 503);
      }
      throw err;
    }
    const current = c.var.install;
    const target = mapInstanceToPlan(
      remote.instance,
      { plan: current.plan, planUpdatedAt: current.planUpdatedAt },
      plans,
      new Date(),
    );
    if (parsePlanFlags(target.planFlags).includes("plan_unknown")) {
      console.warn(
        `wix-app-kit: unknown package name ${remote.instance?.billing?.packageName ?? "(no package)"}`,
      );
    }
    const site = remote.site ?? {};
    const update = {
      plan: target.plan,
      renews: target.renews,
      planUpdatedAt: target.planUpdatedAt,
      planFlags: target.planFlags,
      siteId:
        typeof site.siteId === "string" ? site.siteId : current.siteId,
      siteUrl: typeof site.url === "string" ? site.url : current.siteUrl,
      siteLocale:
        typeof site.locale === "string" ? site.locale : current.siteLocale,
      updatedAt: new Date().toISOString(),
    };
    const changed =
      update.plan !== current.plan ||
      update.renews !== current.renews ||
      update.planFlags !== current.planFlags ||
      update.siteId !== current.siteId ||
      update.siteUrl !== current.siteUrl ||
      update.siteLocale !== current.siteLocale;
    if (changed) {
      await createDb(c.env.DB)
        .update(installs)
        .set(update)
        .where(eq(installs.instanceId, current.instanceId))
        .run();
    }
    return c.json({
      plan: update.plan,
      renews: update.renews,
      planFlags: JSON.parse(update.planFlags) as string[],
    });
  });

  return app;
}
