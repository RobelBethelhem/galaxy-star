CREATE TABLE `campaign_spend` (
	`id` int AUTO_INCREMENT NOT NULL,
	`campaign_id` int NOT NULL,
	`month` date NOT NULL,
	`amount_etb` bigint unsigned NOT NULL,
	`entered_by` char(36),
	`origin` enum('manual','import') NOT NULL DEFAULT 'manual',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `campaign_spend_id` PRIMARY KEY(`id`),
	CONSTRAINT `campaign_spend_month_uq` UNIQUE(`campaign_id`,`month`,`origin`)
);
--> statement-breakpoint
CREATE TABLE `conversion_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`platform` varchar(24) NOT NULL,
	`event` enum('lead','qualified_lead','site_visit_booked','reservation','sale') NOT NULL,
	`status` enum('pending','sent','failed','skipped') NOT NULL DEFAULT 'pending',
	`attempts` int unsigned NOT NULL DEFAULT 0,
	`next_attempt_at` datetime(3),
	`sent_at` datetime(3),
	`error` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `conversion_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `conversion_events_once_uq` UNIQUE(`lead_id`,`platform`,`event`)
);
--> statement-breakpoint
CREATE TABLE `integration_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`platform` varchar(24) NOT NULL,
	`external_id` varchar(191) NOT NULL,
	`payload` json NOT NULL,
	`status` enum('received','processed','ignored','failed') NOT NULL DEFAULT 'received',
	`error` text,
	`lead_id` varchar(16),
	`received_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`processed_at` datetime(3),
	CONSTRAINT `integration_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `integration_events_external_uq` UNIQUE(`platform`,`external_id`)
);
--> statement-breakpoint
CREATE TABLE `link_clicks_daily` (
	`link_id` int NOT NULL,
	`day` date NOT NULL,
	`clicks` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `link_clicks_daily_link_id_day_pk` PRIMARY KEY(`link_id`,`day`)
);
--> statement-breakpoint
CREATE TABLE `touchpoints` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`visitor_id` varchar(32) NOT NULL,
	`session_id` varchar(32) NOT NULL,
	`lead_id` varchar(16),
	`occurred_at` datetime(3) NOT NULL,
	`source` enum('website','facebook','instagram','tiktok','google','youtube','linkedin','whatsapp','referral','walk_in','phone','exhibition','other','telegram','x','email','sms','radio_tv','print_outdoor','partner') NOT NULL,
	`channel` enum('direct','organic_search','paid_search','organic_social','paid_social','lead_ads','messaging','email','sms','referral','ai_referral','offline','other') NOT NULL,
	`campaign` varchar(120),
	`content` varchar(120),
	`term` varchar(120),
	`source_detail` varchar(160),
	`medium_raw` varchar(64),
	`utm_raw` json,
	`click_id_type` varchar(16),
	`click_id` varchar(255),
	`referrer_host` varchar(255),
	`in_app` varchar(16),
	`landing_page` varchar(512),
	`device` varchar(16),
	`tracked_link_id` int,
	`classifier_version` smallint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `touchpoints_id` PRIMARY KEY(`id`),
	CONSTRAINT `touchpoints_session_uq` UNIQUE(`visitor_id`,`session_id`)
);
--> statement-breakpoint
CREATE TABLE `visitor_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`visitor_id` varchar(32) NOT NULL,
	`lead_id` varchar(16),
	`occurred_at` datetime(3) NOT NULL,
	`type` varchar(24) NOT NULL,
	`path` varchar(255) NOT NULL,
	`listing_id` varchar(16),
	`project_id` varchar(32),
	`article_id` varchar(16),
	`data` json,
	CONSTRAINT `visitor_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `visitors` (
	`id` varchar(32) NOT NULL,
	`first_seen_at` datetime(3) NOT NULL,
	`last_seen_at` datetime(3) NOT NULL,
	`lead_id` varchar(16),
	CONSTRAINT `visitors_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `campaign_links` DROP FOREIGN KEY `campaign_links_campaign_id_campaigns_id_fk`;
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `source` enum('website','facebook','instagram','tiktok','google','youtube','linkedin','whatsapp','referral','walk_in','phone','exhibition','other','telegram','x','email','sms','radio_tv','print_outdoor','partner') NOT NULL DEFAULT 'website';--> statement-breakpoint
ALTER TABLE `campaign_links` MODIFY COLUMN `campaign_id` int;--> statement-breakpoint
ALTER TABLE `campaigns` MODIFY COLUMN `channel` enum('direct','organic_search','paid_search','organic_social','paid_social','lead_ads','messaging','email','sms','referral','ai_referral','offline','other');--> statement-breakpoint
ALTER TABLE `leads` ADD `channel` enum('direct','organic_search','paid_search','organic_social','paid_social','lead_ads','messaging','email','sms','referral','ai_referral','offline','other') DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE `leads` ADD `source_detail` varchar(160);--> statement-breakpoint
ALTER TABLE `leads` ADD `latest_source` enum('website','facebook','instagram','tiktok','google','youtube','linkedin','whatsapp','referral','walk_in','phone','exhibition','other','telegram','x','email','sms','radio_tv','print_outdoor','partner');--> statement-breakpoint
ALTER TABLE `leads` ADD `latest_channel` enum('direct','organic_search','paid_search','organic_social','paid_social','lead_ads','messaging','email','sms','referral','ai_referral','offline','other');--> statement-breakpoint
ALTER TABLE `leads` ADD `latest_campaign` varchar(120);--> statement-breakpoint
ALTER TABLE `leads` ADD `visitor_id` varchar(32);--> statement-breakpoint
ALTER TABLE `leads` ADD `first_touchpoint_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `leads` ADD `conversion_touchpoint_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD `code` varchar(48) NOT NULL;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD `placement` varchar(160);--> statement-breakpoint
ALTER TABLE `campaign_links` ADD `destination` varchar(255) NOT NULL;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD `archived_at` datetime(3);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `platform` enum('website','facebook','instagram','tiktok','google','youtube','linkedin','whatsapp','referral','walk_in','phone','exhibition','other','telegram','x','email','sms','radio_tv','print_outdoor','partner');--> statement-breakpoint
ALTER TABLE `campaigns` ADD `channel_label` varchar(80);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `project_id` varchar(32);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `objective` varchar(32);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `budget_etb` bigint unsigned;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD CONSTRAINT `campaign_links_code_unique` UNIQUE(`code`);--> statement-breakpoint
ALTER TABLE `campaign_spend` ADD CONSTRAINT `campaign_spend_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_spend` ADD CONSTRAINT `campaign_spend_entered_by_users_id_fk` FOREIGN KEY (`entered_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `conversion_events` ADD CONSTRAINT `conversion_events_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `integration_events` ADD CONSTRAINT `integration_events_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `link_clicks_daily` ADD CONSTRAINT `link_clicks_daily_link_id_campaign_links_id_fk` FOREIGN KEY (`link_id`) REFERENCES `campaign_links`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `touchpoints` ADD CONSTRAINT `touchpoints_visitor_id_visitors_id_fk` FOREIGN KEY (`visitor_id`) REFERENCES `visitors`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `touchpoints` ADD CONSTRAINT `touchpoints_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `touchpoints` ADD CONSTRAINT `touchpoints_tracked_link_id_campaign_links_id_fk` FOREIGN KEY (`tracked_link_id`) REFERENCES `campaign_links`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visitor_events` ADD CONSTRAINT `visitor_events_visitor_id_visitors_id_fk` FOREIGN KEY (`visitor_id`) REFERENCES `visitors`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visitor_events` ADD CONSTRAINT `visitor_events_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visitors` ADD CONSTRAINT `visitors_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `conversion_events_status_idx` ON `conversion_events` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `integration_events_status_idx` ON `integration_events` (`status`,`received_at`);--> statement-breakpoint
CREATE INDEX `link_clicks_day_idx` ON `link_clicks_daily` (`day`);--> statement-breakpoint
CREATE INDEX `touchpoints_visitor_idx` ON `touchpoints` (`visitor_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `touchpoints_lead_idx` ON `touchpoints` (`lead_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `touchpoints_occurred_idx` ON `touchpoints` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `touchpoints_source_idx` ON `touchpoints` (`source`,`channel`);--> statement-breakpoint
CREATE INDEX `touchpoints_link_idx` ON `touchpoints` (`tracked_link_id`);--> statement-breakpoint
CREATE INDEX `visitor_events_visitor_idx` ON `visitor_events` (`visitor_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `visitor_events_lead_idx` ON `visitor_events` (`lead_id`);--> statement-breakpoint
CREATE INDEX `visitor_events_occurred_idx` ON `visitor_events` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `visitors_lead_idx` ON `visitors` (`lead_id`);--> statement-breakpoint
CREATE INDEX `visitors_last_seen_idx` ON `visitors` (`last_seen_at`);--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_visitor_id_visitors_id_fk` FOREIGN KEY (`visitor_id`) REFERENCES `visitors`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_first_touchpoint_id_touchpoints_id_fk` FOREIGN KEY (`first_touchpoint_id`) REFERENCES `touchpoints`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_conversion_touchpoint_id_touchpoints_id_fk` FOREIGN KEY (`conversion_touchpoint_id`) REFERENCES `touchpoints`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD CONSTRAINT `campaign_links_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `leads_channel_idx` ON `leads` (`channel`);--> statement-breakpoint
CREATE INDEX `leads_campaign_idx` ON `leads` (`campaign`);--> statement-breakpoint
CREATE INDEX `leads_visitor_idx` ON `leads` (`visitor_id`);--> statement-breakpoint
CREATE INDEX `campaign_links_campaign_idx` ON `campaign_links` (`campaign_id`);