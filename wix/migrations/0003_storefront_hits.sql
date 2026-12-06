CREATE TABLE `storefront_hits` (
	`instance_id` text NOT NULL,
	`day` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`instance_id`, `day`)
);
