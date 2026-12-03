CREATE TABLE `cron_runs` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`job` varchar(48) NOT NULL,
	`started_at` datetime(3) NOT NULL,
	`finished_at` datetime(3),
	`ok` boolean NOT NULL DEFAULT false,
	`result` json,
	CONSTRAINT `cron_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `visit_reminders` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`visit_id` varchar(16) NOT NULL,
	`kind` enum('24h','2h') NOT NULL,
	`visit_at` datetime(3) NOT NULL,
	`agent_id` char(36),
	`sent_at` datetime(3) NOT NULL,
	CONSTRAINT `visit_reminders_id` PRIMARY KEY(`id`),
	CONSTRAINT `visit_reminders_once_uq` UNIQUE(`visit_id`,`kind`,`visit_at`)
);
--> statement-breakpoint
ALTER TABLE `site_visits` DROP CONSTRAINT `site_visits_has_property`;--> statement-breakpoint
ALTER TABLE `meetings` ADD `visit_id` varchar(16);--> statement-breakpoint
ALTER TABLE `site_visits` ADD `time_zone` varchar(64);--> statement-breakpoint
ALTER TABLE `site_visits` ADD `created_by` char(36);--> statement-breakpoint
ALTER TABLE `visit_reminders` ADD CONSTRAINT `visit_reminders_visit_id_site_visits_id_fk` FOREIGN KEY (`visit_id`) REFERENCES `site_visits`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visit_reminders` ADD CONSTRAINT `visit_reminders_agent_id_users_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cron_runs_job_idx` ON `cron_runs` (`job`,`started_at`);--> statement-breakpoint
ALTER TABLE `meetings` ADD CONSTRAINT `meetings_visit_id_site_visits_id_fk` FOREIGN KEY (`visit_id`) REFERENCES `site_visits`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `site_visits_lead_idx` ON `site_visits` (`lead_id`,`at`);