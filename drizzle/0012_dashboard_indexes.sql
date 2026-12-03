CREATE INDEX `lead_activities_at_idx` ON `lead_activities` (`at`);--> statement-breakpoint
CREATE INDEX `leads_user_created_idx` ON `leads` (`assigned_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `tasks_open_due_idx` ON `tasks` (`completed_at`,`due_at`);