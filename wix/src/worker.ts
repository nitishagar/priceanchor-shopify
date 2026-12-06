import { createWixApp } from "#kit/app";
import { cronJobs } from "./routes/cron";
import { priceSnapshots, syncState, trackedProducts } from "./schema";
import { productWebhookHandlers } from "./webhooks";

const app = createWixApp({
  routes: (api) => {
    api.get("/__health", (c) => c.json({ ok: true }));
  },
  webhookHandlers: productWebhookHandlers,
  cronJobs,
  tables: [trackedProducts, priceSnapshots, syncState],
});

export default app;
