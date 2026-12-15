CREATE TABLE `installs` (
	`instance_id` text PRIMARY KEY NOT NULL,
	`site_id` text,
	`app_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`plan` text DEFAULT 'free' NOT NULL,
	`renews` integer DEFAULT 0 NOT NULL,
	`plan_flags` text DEFAULT '[]' NOT NULL,
	`plan_updated_at` text NOT NULL,
	`site_url` text,
	`site_locale` text,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`installed_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`name` text PRIMARY KEY NOT NULL,
	`locked_at` text,
	`last_run_at` text,
	`run_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text,
	`event_type` text,
	`entity_id` text,
	`event_time` text,
	`event_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`payload_json` text,
	`received_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_events_event_id_idx` ON `webhook_events` (`event_id`);--> statement-breakpoint
CREATE INDEX `webhook_events_status_idx` ON `webhook_events` (`status`,`received_at`);