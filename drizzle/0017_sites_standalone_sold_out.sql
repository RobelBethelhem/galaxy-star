CREATE TABLE `sites` (
	`id` varchar(32) NOT NULL,
	`name` varchar(80) NOT NULL,
	`lat` decimal(9,6) NOT NULL,
	`lng` decimal(9,6) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `sites_id` PRIMARY KEY(`id`),
	CONSTRAINT `sites_name_unique` UNIQUE(`name`)
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `site_id` varchar(32);--> statement-breakpoint
ALTER TABLE `projects` ADD `standalone` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `sold_out_from` enum('under_construction','ready_to_move','coming_soon','sold_out');--> statement-breakpoint
ALTER TABLE `projects` ADD CONSTRAINT `projects_site_id_sites_id_fk` FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- The areas the website already knew by their centre (src/lib/site/geo.ts AREA_CENTRES, from OpenStreetMap) become the
-- first sites, and each project is linked to the site its area names. Staff manage them from then on.
INSERT INTO `sites` (`id`, `name`, `lat`, `lng`, `sort`) VALUES
	('bole', 'Bole', 8.986720, 38.793390, 0),
	('kazanchis', 'Kazanchis', 9.015930, 38.771220, 1),
	('sarbet', 'Sarbet', 8.995410, 38.737710, 2),
	('lebu', 'Lebu', 8.961140, 38.725420, 3),
	('old-airport', 'Old Airport', 8.996360, 38.730020, 4),
	('megenagna', 'Megenagna', 9.019610, 38.801670, 5),
	('ayat', 'Ayat', 9.034570, 38.846050, 6),
	('cmc', 'CMC', 9.019770, 38.847570, 7),
	('summit', 'Summit', 9.010980, 38.839700, 8),
	('gerji', 'Gerji', 8.995380, 38.809480, 9);
--> statement-breakpoint
UPDATE `projects` p JOIN `sites` s ON LOWER(TRIM(p.`area`)) = LOWER(s.`name`) SET p.`site_id` = s.`id`;
