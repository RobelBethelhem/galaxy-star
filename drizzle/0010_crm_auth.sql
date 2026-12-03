ALTER TABLE `sessions` ADD `view_as_role` enum('super_admin','sales_manager','sales_agent','marketing','content_editor','viewer');--> statement-breakpoint
ALTER TABLE `sessions` ADD `view_as_user_id` char(36);--> statement-breakpoint
ALTER TABLE `two_factors` ADD `verified` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `two_factors` ADD `failed_verification_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `two_factors` ADD `locked_until` datetime(3);--> statement-breakpoint
ALTER TABLE `users` ADD `invite_token_hash` char(64);--> statement-breakpoint
ALTER TABLE `users` ADD `invite_expires_at` datetime(3);--> statement-breakpoint
ALTER TABLE `users` ADD `invited_by` char(36);--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_invite_token_hash_unique` UNIQUE(`invite_token_hash`);