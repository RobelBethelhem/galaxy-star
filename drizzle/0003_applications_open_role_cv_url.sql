ALTER TABLE `applications` MODIFY COLUMN `role_id` int;--> statement-breakpoint
ALTER TABLE `applications` ADD `cv_url` varchar(512);