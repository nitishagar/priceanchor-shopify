import { requireInstall } from "#kit/auth/guard";
import { createWixApp } from "#kit/app";
import { dashboardApi } from "./routes/api";
import { cronJobs } from "./routes/cron";
import { handlePriorGet, handlePriorOptions } from "./routes/storefront";
import {
  priceSnapshots,
  storefrontHits,
  syncState,
  trackedProducts,
} from "./schema";
import { productWebhookHandlers } from "./webhooks";

const app = createWixApp({
  routes: (api) => {
    api.get("/__health", (c) => c.json({ ok: true }));
    api.options("/storefront/prior", handlePriorOptions);
    api.get("/storefront/prior", requireInstall("storefront"), handlePriorGet);
    api.route("/api", dashboardApi());
  },
  webhookHandlers: productWebhookHandlers,
  cronJobs,
  tables: [trackedProducts, priceSnapshots, syncState, storefrontHits],
});

export default app;
