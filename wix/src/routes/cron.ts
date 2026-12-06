import type { CronJob } from "#kit/app";
import { reconcilePlans } from "../services/plan";
import { syncProducts } from "../services/sync";

// POST /cron runs (after the base sweep): plan reconcile, then product sync.
export const cronJobs: CronJob[] = [
  {
    name: "plan-reconcile",
    run: async ({ db, config }) => reconcilePlans(db, config),
  },
  {
    name: "product-sync",
    run: async ({ db, config }) => syncProducts(db, config),
  },
];
