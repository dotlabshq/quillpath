ALTER TABLE `deals` ADD `company_ref` text;--> statement-breakpoint
ALTER TABLE `deals` ADD `person_ref` text;--> statement-breakpoint
CREATE INDEX `deals_org_company_ref` ON `deals` (`org_id`,`company_ref`);--> statement-breakpoint
CREATE INDEX `deals_org_person_ref` ON `deals` (`org_id`,`person_ref`);