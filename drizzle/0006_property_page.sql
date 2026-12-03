ALTER TABLE `listing_images` ADD `caption` json;--> statement-breakpoint
ALTER TABLE `listing_images` ADD `object_position` varchar(40);--> statement-breakpoint
ALTER TABLE `listings` ADD `overview` json;--> statement-breakpoint
ALTER TABLE `listings` ADD `parking` varchar(40);--> statement-breakpoint
ALTER TABLE `projects` ADD `amenity_details` json;--> statement-breakpoint
ALTER TABLE `projects` ADD `location` json;--> statement-breakpoint
ALTER TABLE `projects` ADD `brochure_title` varchar(120);--> statement-breakpoint
ALTER TABLE `units` ADD `building` varchar(60);