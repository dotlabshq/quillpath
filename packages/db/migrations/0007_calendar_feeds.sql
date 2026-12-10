CREATE TABLE `calendar_feeds` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `user_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_feeds_org_token` ON `calendar_feeds` (`org_id`,`token_hash`);