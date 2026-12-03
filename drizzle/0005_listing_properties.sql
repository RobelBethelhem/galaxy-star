ALTER TABLE `listings` ADD `type_label` varchar(40);--> statement-breakpoint
ALTER TABLE `listings` ADD `payment_plan_available` boolean DEFAULT true NOT NULL;