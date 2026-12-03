ALTER TABLE `listings` ADD `project_label` varchar(160);--> statement-breakpoint
ALTER TABLE `listings` ADD `handover_label` varchar(40);--> statement-breakpoint
ALTER TABLE `listings` ADD `home_sort` smallint DEFAULT 0 NOT NULL;