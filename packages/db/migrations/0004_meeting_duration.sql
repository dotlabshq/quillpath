ALTER TABLE `interactions` ADD `duration_min` integer;--> statement-breakpoint
CREATE INDEX `interactions_org_type_time` ON `interactions` (`org_id`,`type`,`occurred_at`);