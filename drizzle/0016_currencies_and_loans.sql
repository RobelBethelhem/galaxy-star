CREATE TABLE `exchange_rates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`currency` char(3) NOT NULL,
	`day` date NOT NULL,
	`etb_per_unit` decimal(14,4) NOT NULL,
	`entered_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `exchange_rates_id` PRIMARY KEY(`id`),
	CONSTRAINT `exchange_rates_day_uq` UNIQUE(`currency`,`day`),
	CONSTRAINT `exchange_rates_positive` CHECK(`exchange_rates`.`etb_per_unit` > 0)
);
--> statement-breakpoint
ALTER TABLE `listings` ADD `loan_available` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `listings` ADD `loan_min_down_percent` tinyint unsigned;--> statement-breakpoint
ALTER TABLE `listings` ADD `loan_max_years` tinyint unsigned;--> statement-breakpoint
ALTER TABLE `listings` ADD `loan_rate_percent` decimal(5,2);--> statement-breakpoint
ALTER TABLE `exchange_rates` ADD CONSTRAINT `exchange_rates_entered_by_users_id_fk` FOREIGN KEY (`entered_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;