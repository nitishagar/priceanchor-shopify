import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Products this install watches. firstSeenAt is the coverage start (when we
// started watching); lastEventAt is the ordering guard (max event time whose
// state we recorded). All three tables carry instanceId, so they drop
// straight into the kit's forInstall scoping and uninstall purge.
export const trackedProducts = sqliteTable(
  "tracked_products",
  {
    instanceId: text("instance_id").notNull(),
    productId: text("product_id").notNull(),
    title: text("title"),
    slug: text("slug"),
    currency: text("currency"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastEventAt: text("last_event_at"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.instanceId, table.productId] }),
  ],
);

export type TrackedProductRow = typeof trackedProducts.$inferSelect;

// Append-only price observations. The uniqueness key includes productId:
// Wix variant ids are only unique within their product, so without it two
// products' variants could collide and silently drop a snapshot.
export const priceSnapshots = sqliteTable(
  "price_snapshots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instanceId: text("instance_id").notNull(),
    productId: text("product_id").notNull(),
    variantId: text("variant_id").notNull(),
    priceMinor: integer("price_minor").notNull(),
    compareAtMinor: integer("compare_at_minor"),
    capturedAt: text("captured_at").notNull(),
    source: text("source").notNull(),
  },
  (table) => [
    uniqueIndex("price_snapshots_unique_idx").on(
      table.instanceId,
      table.productId,
      table.variantId,
      table.capturedAt,
      table.priceMinor,
    ),
    index("price_snapshots_lookup_idx").on(
      table.instanceId,
      table.variantId,
      table.capturedAt,
    ),
  ],
);

export type PriceSnapshotRow = typeof priceSnapshots.$inferSelect;

// Per-install sync walk state: the queryProducts cursor for continuation
// across runs, and whether the install-time bootstrap walk finished.
export const syncState = sqliteTable("sync_state", {
  instanceId: text("instance_id").primaryKey(),
  productCursor: text("product_cursor"),
  bootstrapDone: integer("bootstrap_done").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export type SyncStateRow = typeof syncState.$inferSelect;

// Day-bucketed storefront hit counters (one row per install per UTC day),
// backing the overview's "requests in the last 7 days". Written on every
// guarded storefront GET, including cache hits and 204s.
export const storefrontHits = sqliteTable(
  "storefront_hits",
  {
    instanceId: text("instance_id").notNull(),
    day: text("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.instanceId, table.day] }),
  ],
);

export type StorefrontHitRow = typeof storefrontHits.$inferSelect;
