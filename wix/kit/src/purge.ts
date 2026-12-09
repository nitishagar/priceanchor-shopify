import { eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { KitDb } from "./db/client";
import { installs } from "./db/schema";
import type { TenantTable } from "./tenant";

// Removes every row of one app instance atomically and marks the install
// uninstalled (the row stays as the uninstall record). Ports pass their own
// tables alongside the kit's. Atomicity comes from D1 batch: D1 rejects
// explicit BEGIN/COMMIT, so drizzle's db.transaction cannot run here.
export async function purgeInstall(
  db: KitDb,
  instanceId: string,
  tables: TenantTable[],
): Promise<void> {
  // The builders are batch-capable at runtime; the cast bridges the generic
  // table type the static BatchItem check cannot express.
  await db.batch([
    ...tables.map((table) =>
      db.delete(table).where(eq(table.instanceId, instanceId)),
    ),
    db
      .update(installs)
      .set({ status: "uninstalled", updatedAt: new Date().toISOString() })
      .where(eq(installs.instanceId, instanceId)),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
}
