CREATE TABLE `commitments` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`deal_id` text NOT NULL,
	`who` text NOT NULL,
	`text` text NOT NULL,
	`due_on` text,
	`status` text DEFAULT 'open' NOT NULL,
	`source_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`deal_id`) REFERENCES `deals`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "commitments_who" CHECK("commitments"."who" in ('us','them')),
	CONSTRAINT "commitments_status" CHECK("commitments"."status" in ('open','kept','dropped'))
);
--> statement-breakpoint
CREATE INDEX `commitments_org_deal` ON `commitments` (`org_id`,`deal_id`);--> statement-breakpoint
CREATE TABLE `companies` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`domain` text,
	`website` text,
	`tax_id` text,
	`country` text,
	`address` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `companies_org_domain` ON `companies` (`org_id`,`domain`);--> statement-breakpoint
CREATE INDEX `companies_org_name` ON `companies` (`org_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `deals` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`title_key` text NOT NULL,
	`company_id` text,
	`primary_person_id` text,
	`owner_id` text,
	`stage` text NOT NULL,
	`ball` text,
	`next_step` text,
	`next_step_key` text,
	`value_minor` integer,
	`currency` text,
	`source` text,
	`waiting_since` integer NOT NULL,
	`last_contact_at` integer,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`company_id`) REFERENCES `companies`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`primary_person_id`) REFERENCES `people`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "deals_stage" CHECK("deals"."stage" in ('new','talking','proposal','won','lost')),
	CONSTRAINT "deals_ball" CHECK("deals"."ball" is null or "deals"."ball" in ('mine','theirs','done')),
	CONSTRAINT "deals_value" CHECK(("deals"."value_minor" is null) = ("deals"."currency" is null))
);
--> statement-breakpoint
CREATE INDEX `deals_org_owner_ball` ON `deals` (`org_id`,`owner_id`,`ball`);--> statement-breakpoint
CREATE INDEX `deals_org_stage` ON `deals` (`org_id`,`stage`);--> statement-breakpoint
CREATE INDEX `deals_org_company` ON `deals` (`org_id`,`company_id`);--> statement-breakpoint
CREATE INDEX `deals_org_person` ON `deals` (`org_id`,`primary_person_id`);--> statement-breakpoint
CREATE INDEX `deals_org_waiting` ON `deals` (`org_id`,`waiting_since`);--> statement-breakpoint
CREATE TABLE `events` (
	`org_id` text NOT NULL,
	`seq` integer NOT NULL,
	`id` text NOT NULL,
	`command_id` text NOT NULL,
	`actor` text,
	`actor_type` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text,
	`undone_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `seq`),
	CONSTRAINT "events_actor_type" CHECK("events"."actor_type" in ('user','api_key','mcp','system'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_org_id` ON `events` (`org_id`,`id`);--> statement-breakpoint
CREATE INDEX `events_org_command` ON `events` (`org_id`,`command_id`);--> statement-breakpoint
CREATE INDEX `events_org_entity` ON `events` (`org_id`,`entity_id`,`seq`);--> statement-breakpoint
CREATE TABLE `external_ids` (
	`org_id` text NOT NULL,
	`system` text NOT NULL,
	`entity_type` text NOT NULL,
	`external_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `system`, `entity_type`, `external_id`),
	CONSTRAINT "external_ids_entity_type" CHECK("external_ids"."entity_type" in ('company','person','deal'))
);
--> statement-breakpoint
CREATE INDEX `external_ids_org_entity` ON `external_ids` (`org_id`,`entity_id`);--> statement-breakpoint
CREATE TABLE `field_meta` (
	`org_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`field` text NOT NULL,
	`source` text NOT NULL,
	`confidence` real,
	`source_ref` text,
	`reason` text,
	`locked` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `entity_id`, `field`),
	CONSTRAINT "field_meta_source" CHECK("field_meta"."source" in ('user','api','mcp','system'))
);
--> statement-breakpoint
CREATE TABLE `id_redirects` (
	`org_id` text NOT NULL,
	`old_id` text NOT NULL,
	`new_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `old_id`)
);
--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`org_id` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `key`)
);
--> statement-breakpoint
CREATE INDEX `idempotency_keys_org_created` ON `idempotency_keys` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `interactions` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`deal_id` text,
	`user_id` text,
	`type` text NOT NULL,
	`direction` text,
	`occurred_at` integer NOT NULL,
	`summary` text NOT NULL,
	`source_ref` text,
	`shared` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`deal_id`) REFERENCES `deals`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "interactions_type" CHECK("interactions"."type" in ('email','meeting','note','system')),
	CONSTRAINT "interactions_direction" CHECK("interactions"."direction" is null or "interactions"."direction" in ('in','out'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `interactions_org_source_ref` ON `interactions` (`org_id`,`source_ref`);--> statement-breakpoint
CREATE INDEX `interactions_org_deal_time` ON `interactions` (`org_id`,`deal_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`run_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`locked_by` text,
	`locked_until` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	CONSTRAINT "jobs_status" CHECK("jobs"."status" in ('queued','running','done','failed'))
);
--> statement-breakpoint
CREATE INDEX `jobs_org_status_run_at` ON `jobs` (`org_id`,`status`,`run_at`);--> statement-breakpoint
CREATE TABLE `meetings` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`deal_id` text NOT NULL,
	`starts_at` integer NOT NULL,
	`duration_min` integer DEFAULT 30 NOT NULL,
	`calendar_event_ref` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`deal_id`) REFERENCES `deals`(`org_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meetings_org_calendar_ref` ON `meetings` (`org_id`,`calendar_event_ref`);--> statement-breakpoint
CREATE INDEX `meetings_org_deal_time` ON `meetings` (`org_id`,`deal_id`,`starts_at`);--> statement-breakpoint
CREATE TABLE `merge_candidates` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`entity_a` text NOT NULL,
	`entity_b` text NOT NULL,
	`confidence` real NOT NULL,
	`reason` text,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	CONSTRAINT "merge_candidates_status" CHECK("merge_candidates"."status" in ('open','merged','rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merge_candidates_org_pair` ON `merge_candidates` (`org_id`,`entity_a`,`entity_b`);--> statement-breakpoint
CREATE TABLE `people` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`company_id` text,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`email` text,
	`email_key` text,
	`phone` text,
	`role` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`company_id`) REFERENCES `companies`(`org_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `people_org_email` ON `people` (`org_id`,`email_key`);--> statement-breakpoint
CREATE INDEX `people_org_company` ON `people` (`org_id`,`company_id`);--> statement-breakpoint
CREATE TABLE `suggestions` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`deal_id` text,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`evidence` text DEFAULT '[]' NOT NULL,
	`confidence` real NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`edited` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`acted_at` integer,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`,`deal_id`) REFERENCES `deals`(`org_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "suggestions_type" CHECK("suggestions"."type" in ('follow_up','stale_proposal','meeting_brief','question','confirm_deal')),
	CONSTRAINT "suggestions_status" CHECK("suggestions"."status" in ('open','accepted','snoozed','dismissed'))
);
--> statement-breakpoint
CREATE INDEX `suggestions_org_user_status` ON `suggestions` (`org_id`,`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `suggestions_org_deal` ON `suggestions` (`org_id`,`deal_id`);