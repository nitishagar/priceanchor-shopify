import { eq } from "drizzle-orm";
import type { KitDb } from "./client";
import { installs, type InstallRow } from "./schema";

// Loads the install by instance id, else by site id. Returns null unless the
// install exists and is active; callers answer 401.
export async function loadActiveInstall(
  db: KitDb,
  by: { instanceId: string | undefined; siteId: string | undefined },
): Promise<InstallRow | null> {
  let rows: InstallRow[];
  if (by.instanceId !== undefined) {
    rows = await db
      .select()
      .from(installs)
      .where(eq(installs.instanceId, by.instanceId))
      .limit(1);
  } else if (by.siteId !== undefined) {
    rows = await db
      .select()
      .from(installs)
      .where(eq(installs.siteId, by.siteId))
      .limit(1);
  } else {
    return null;
  }
  const row = rows[0] ?? null;
  if (!row || row.status !== "active") return null;
  return row;
}
