CREATE TABLE `webhook_deliveries` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`webhook_id` text NOT NULL,
	`event_id` text,
	`event_seq` integer,
	`action` text NOT NULL,
	`attempt` integer NOT NULL,
	`status` text NOT NULL,
	`http_status` integer,
	`error` text,
	`duration_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`webhook_id`) REFERENCES `webhooks`(`org_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "webhook_deliveries_status" CHECK("webhook_deliveries"."status" in ('ok','failed'))
);
--> statement-breakpoint
CREATE INDEX `webhook_deliveries_org_webhook` ON `webhook_deliveries` (`org_id`,`webhook_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `webhooks` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`events` text DEFAULT '[]' NOT NULL,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`disabled_reason` text,
	`failure_count` integer DEFAULT 0 NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`last_delivery_at` integer,
	`last_status` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	CONSTRAINT "webhooks_status" CHECK("webhooks"."status" in ('active','disabled')),
	CONSTRAINT "webhooks_disabled_reason" CHECK("webhooks"."disabled_reason" is null or "webhooks"."disabled_reason" in ('manual','failures'))
);
--> statement-breakpoint
CREATE INDEX `webhooks_org_status` ON `webhooks` (`org_id`,`status`);