ALTER TABLE `site_updates` ADD `notify_followers` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `site_updates` ADD `followers_notified` int;