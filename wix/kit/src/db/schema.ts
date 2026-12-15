import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const installs = sqliteTable("installs", {
  instanceId: text("instance_id").primaryKey(),
  siteId: text("site_id"),
  appId: text("app_id"),
  status: text("status").notNull().default("active"),
  plan: text("plan").notNull().default("free"),
  renews: integer("renews").notNull().default(0),
  planFlags: text("plan_flags").notNull().default("[]"),
  planUpdatedAt: text("plan_updated_at").notNull(),
  siteUrl: text("site_url"),
  siteLocale: text("site_locale"),
  settingsJson: text("settings_json").notNull().default("{}"),
  installedAt: text("installed_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type InstallRow = typeof installs.$inferSelect;
export type NewInstallRow = typeof installs.$inferInsert;

export const webhookEvents = sqliteTable(
  "webhook_events",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id"),
    eventType: text("event_type"),
    entityId: text("entity_id"),
    eventTime: text("event_time"),
    eventId: text("event_id"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    payloadJson: text("payload_json"),
    receivedAt: text("received_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("webhook_events_event_id_idx").on(table.eventId),
    index("webhook_events_status_idx").on(table.status, table.receivedAt),
  ],
);

export type WebhookEventRow = typeof webhookEvents.$inferSelect;

export const jobs = sqliteTable("jobs", {
  name: text("name").primaryKey(),
  lockedAt: text("locked_at"),
  lastRunAt: text("last_run_at"),
  runCount: integer("run_count").notNull().default(0),
});

export type JobRow = typeof jobs.$inferSelect;
