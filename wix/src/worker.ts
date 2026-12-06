import { requireInstall } from "#kit/auth/guard";
import { createWixApp } from "#kit/app";
import { cronJobs } from "./routes/cron";
import { handlePriorGet, handlePriorOptions } from "./routes/storefront";
import { priceSnapshots, syncState, trackedProducts } from "./schema";
import { productWebhookHandlers } from "./webhooks";

const app = createWixApp({
  routes: (api) => {
    api.get("/__health", (c) => c.json({ ok: true }));
    api.options("/storefront/prior", handlePriorOptions);
    api.get("/storefront/prior", requireInstall("storefront"), handlePriorGet);
  },
  webhookHandlers: productWebhookHandlers,
  cronJobs,
  tables: [trackedProducts, priceSnapshots, syncState],
});

export default app;
