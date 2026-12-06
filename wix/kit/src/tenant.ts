import { and, eq, type Column, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { KitDb } from "./db/client";

export interface TenantTable extends SQLiteTable {
  instanceId: Column;
}

// Query helpers bound to one app instance: every read and write they build
// carries the instance_id condition, so a port cannot write an unscoped
// query by accident. Raw db access stays available for kit internals (whose
// own tests pin their scoping) but ports should not need it.
export function forInstall<T extends TenantTable>(
  db: KitDb,
  instanceId: string,
  table: T,
) {
  const scoped = (extra?: SQL): SQL => {
    const base = eq(table.instanceId, instanceId);
    return extra ? (and(base, extra) ?? base) : base;
  };
  return {
    all: () => db.select().from(table).where(scoped()),
    where: (extra: SQL) => db.select().from(table).where(scoped(extra)),
    insert: (values: Omit<T["$inferInsert"], "instanceId">) =>
      db
        .insert(table)
        .values({ ...values, instanceId } as T["$inferInsert"]),
    update: (
      set: Omit<Partial<T["$inferInsert"]>, "instanceId">,
      extra?: SQL,
    ) => {
      // The type forbids instanceId here; the runtime drop closes it even
      // under `as any`, so an update can never move a row across tenants.
      const safe: Record<string, unknown> = { ...set };
      delete safe.instanceId;
      return db
        .update(table)
        .set(safe as T["$inferInsert"])
        .where(scoped(extra));
    },
    remove: (extra?: SQL) => db.delete(table).where(scoped(extra)),
  };
}
