CREATE TABLE `price_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instance_id` text NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`price_minor` integer NOT NULL,
	`compare_at_minor` integer,
	`captured_at` text NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_snapshots_unique_idx` ON `price_snapshots` (`instance_id`,`product_id`,`variant_id`,`captured_at`,`price_minor`);--> statement-breakpoint
CREATE INDEX `price_snapshots_lookup_idx` ON `price_snapshots` (`instance_id`,`variant_id`,`captured_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`instance_id` text PRIMARY KEY NOT NULL,
	`product_cursor` text,
	`bootstrap_done` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tracked_products` (
	`instance_id` text NOT NULL,
	`product_id` text NOT NULL,
	`title` text,
	`slug` text,
	`currency` text,
	`first_seen_at` text NOT NULL,
	`last_event_at` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`instance_id`, `product_id`)
);
