CREATE TABLE `accounts` (
	`id` char(36) NOT NULL,
	`account_id` varchar(255) NOT NULL,
	`provider_id` varchar(64) NOT NULL,
	`user_id` char(36) NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` datetime(3),
	`refresh_token_expires_at` datetime(3),
	`scope` varchar(512),
	`password` varchar(255),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `accounts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`user_id` char(36),
	`action` varchar(64) NOT NULL,
	`entity` varchar(32) NOT NULL,
	`entity_id` varchar(64) NOT NULL,
	`before` json,
	`after` json,
	`ip` varchar(45),
	CONSTRAINT `audit_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `id_counters` (
	`name` varchar(32) NOT NULL,
	`value` bigint unsigned NOT NULL,
	CONSTRAINT `id_counters_name` PRIMARY KEY(`name`)
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` char(36) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`title` varchar(255) NOT NULL,
	`href` varchar(512),
	`read_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` varchar(191) NOT NULL,
	`count` int NOT NULL DEFAULT 0,
	`reset_at` datetime(3) NOT NULL,
	CONSTRAINT `rate_limits_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` char(36) NOT NULL,
	`token` varchar(255) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`ip_address` varchar(45),
	`user_agent` varchar(512),
	`user_id` char(36) NOT NULL,
	`impersonated_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `team_members` (
	`team_id` varchar(32) NOT NULL,
	`user_id` char(36) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	CONSTRAINT `team_members_team_id_user_id_pk` PRIMARY KEY(`team_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `teams` (
	`id` varchar(32) NOT NULL,
	`name` varchar(80) NOT NULL,
	`kind` enum('project_sales','diaspora','nurture','communications','hr') NOT NULL,
	`rr_cursor` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `teams_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `two_factors` (
	`id` char(36) NOT NULL,
	`secret` varchar(255) NOT NULL,
	`backup_codes` text NOT NULL,
	`user_id` char(36) NOT NULL,
	CONSTRAINT `two_factors_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` char(36) NOT NULL,
	`name` varchar(160) NOT NULL,
	`email` varchar(254) NOT NULL,
	`email_verified` boolean NOT NULL DEFAULT false,
	`image` varchar(512),
	`role` enum('super_admin','sales_manager','sales_agent','marketing','content_editor','viewer') NOT NULL DEFAULT 'viewer',
	`banned` boolean NOT NULL DEFAULT false,
	`ban_reason` varchar(255),
	`ban_expires` datetime(3),
	`two_factor_enabled` boolean NOT NULL DEFAULT false,
	`phone` varchar(40),
	`active` boolean NOT NULL DEFAULT true,
	`last_active_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` char(36) NOT NULL,
	`identifier` varchar(255) NOT NULL,
	`value` varchar(1024) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `verifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `floor_plans` (
	`id` varchar(16) NOT NULL,
	`name` varchar(80) NOT NULL,
	`rooms` json NOT NULL,
	`image_media_id` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `floor_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `listing_images` (
	`listing_id` varchar(16) NOT NULL,
	`media_id` char(36) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	CONSTRAINT `listing_images_listing_id_media_id_pk` PRIMARY KEY(`listing_id`,`media_id`)
);
--> statement-breakpoint
CREATE TABLE `listings` (
	`id` varchar(16) NOT NULL,
	`unit_id` char(36) NOT NULL,
	`title` json NOT NULL,
	`description` json,
	`amenities` json,
	`cover_media_id` char(36),
	`cover_object_position` varchar(40),
	`map_position` json,
	`published` boolean NOT NULL DEFAULT false,
	`featured_on_home` boolean NOT NULL DEFAULT false,
	`show_price` boolean NOT NULL DEFAULT true,
	`show_on_map` boolean NOT NULL DEFAULT true,
	`allow_compare` boolean NOT NULL DEFAULT true,
	`seo_slug` varchar(160) NOT NULL,
	`seo_title` json,
	`seo_description` json,
	`sort_order` int NOT NULL DEFAULT 0,
	`last_edited_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `listings_id` PRIMARY KEY(`id`),
	CONSTRAINT `listings_unit_id_unique` UNIQUE(`unit_id`),
	CONSTRAINT `listings_seo_slug_unique` UNIQUE(`seo_slug`)
);
--> statement-breakpoint
CREATE TABLE `media` (
	`id` char(36) NOT NULL,
	`url` varchar(512) NOT NULL,
	`pathname` varchar(512) NOT NULL,
	`kind` enum('image','pdf','video','document') NOT NULL,
	`mime` varchar(100) NOT NULL,
	`width` int,
	`height` int,
	`bytes` int NOT NULL,
	`alt` json,
	`credit` varchar(255),
	`folder` varchar(100),
	`tags` json,
	`project_id` varchar(32),
	`listing_id` varchar(16),
	`campaign` varchar(120),
	`approved_for_web` boolean NOT NULL DEFAULT false,
	`private` boolean NOT NULL DEFAULT false,
	`uploaded_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_pathname_unique` UNIQUE(`pathname`)
);
--> statement-breakpoint
CREATE TABLE `payment_plans` (
	`project_id` varchar(32) NOT NULL,
	`down_payment_percent` tinyint unsigned NOT NULL,
	`during_construction_percent` tinyint unsigned NOT NULL,
	`on_handover_percent` tinyint unsigned NOT NULL,
	`installments` smallint unsigned NOT NULL,
	`frequency` enum('monthly','quarterly') NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `payment_plans_project_id` PRIMARY KEY(`project_id`),
	CONSTRAINT `payment_plans_total_100` CHECK(`payment_plans`.`down_payment_percent` + `payment_plans`.`during_construction_percent` + `payment_plans`.`on_handover_percent` = 100)
);
--> statement-breakpoint
CREATE TABLE `project_images` (
	`project_id` varchar(32) NOT NULL,
	`media_id` char(36) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	CONSTRAINT `project_images_project_id_media_id_pk` PRIMARY KEY(`project_id`,`media_id`)
);
--> statement-breakpoint
CREATE TABLE `project_milestones` (
	`id` int AUTO_INCREMENT NOT NULL,
	`project_id` varchar(32) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	`label` json NOT NULL,
	`status` enum('done','in_progress','planned') NOT NULL,
	`date_label` varchar(40),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `project_milestones_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` varchar(32) NOT NULL,
	`slug` varchar(128) NOT NULL,
	`name` varchar(160) NOT NULL,
	`area` varchar(80) NOT NULL,
	`type` enum('apartments','villas','townhouses','mixed','commercial') NOT NULL,
	`status` enum('under_construction','ready_to_move','coming_soon','sold_out') NOT NULL,
	`progress_percent` tinyint unsigned NOT NULL DEFAULT 0,
	`floors` smallint unsigned,
	`floors_structurally_complete` smallint unsigned NOT NULL DEFAULT 0,
	`handover_label` varchar(40),
	`handover_sort` decimal(6,1),
	`tagline` json,
	`headline` json,
	`description` json,
	`highlights` json,
	`amenities` json,
	`parking` varchar(80),
	`cover_media_id` char(36),
	`lat` decimal(9,6),
	`lng` decimal(9,6),
	`map_position` json,
	`nearby_drive_minutes` json,
	`delivery_record` json,
	`brochure_media_id` char(36),
	`launch_at` datetime(3),
	`sales_team_id` varchar(32),
	`published` boolean NOT NULL DEFAULT false,
	`spotlight` boolean NOT NULL DEFAULT false,
	`featured_in_menu` boolean NOT NULL DEFAULT false,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `projects_id` PRIMARY KEY(`id`),
	CONSTRAINT `projects_slug_unique` UNIQUE(`slug`),
	CONSTRAINT `projects_progress_range` CHECK(`projects`.`progress_percent` between 0 and 100),
	CONSTRAINT `projects_floors_complete` CHECK(`projects`.`floors` is null or `projects`.`floors_structurally_complete` <= `projects`.`floors`)
);
--> statement-breakpoint
CREATE TABLE `site_updates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`project_id` varchar(32) NOT NULL,
	`published_on` date NOT NULL,
	`text` json NOT NULL,
	`photo_media_ids` json,
	`posted_by` char(36),
	`followers_notified_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `site_updates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `unit_type_floor_plans` (
	`unit_type_id` int NOT NULL,
	`floor_plan_id` varchar(16) NOT NULL,
	`label` varchar(60) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	CONSTRAINT `unit_type_floor_plans_unit_type_id_sort_pk` PRIMARY KEY(`unit_type_id`,`sort`)
);
--> statement-breakpoint
CREATE TABLE `unit_types` (
	`id` int AUTO_INCREMENT NOT NULL,
	`project_id` varchar(32) NOT NULL,
	`label` varchar(60) NOT NULL,
	`category` enum('apartment','villa','townhouse','penthouse','studio','office','retail') NOT NULL,
	`bedrooms` tinyint unsigned,
	`bathrooms` tinyint unsigned,
	`size_m2` decimal(7,1),
	`base_price_etb` bigint unsigned,
	`sort` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `unit_types_id` PRIMARY KEY(`id`),
	CONSTRAINT `unit_types_project_label_uq` UNIQUE(`project_id`,`label`)
);
--> statement-breakpoint
CREATE TABLE `units` (
	`id` char(36) NOT NULL,
	`project_id` varchar(32) NOT NULL,
	`unit_type_id` int NOT NULL,
	`code` varchar(32) NOT NULL,
	`floor` smallint,
	`size_m2` decimal(7,1),
	`price_etb` bigint unsigned,
	`status` enum('available','reserved','sold') NOT NULL DEFAULT 'available',
	`status_changed_at` datetime(3),
	`on_website` boolean NOT NULL DEFAULT true,
	`notes` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `units_id` PRIMARY KEY(`id`),
	CONSTRAINT `units_project_code_uq` UNIQUE(`project_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `lead_activities` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`kind` varchar(24) NOT NULL,
	`body` text,
	`meta` json,
	`by_user_id` char(36),
	`at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `lead_activities_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `leads` (
	`id` varchar(16) NOT NULL,
	`name` varchar(160) NOT NULL,
	`phone` varchar(40),
	`phone_e164` varchar(20),
	`email` varchar(254),
	`company` varchar(160),
	`country` varchar(80),
	`location` varchar(120),
	`time_zone` varchar(64),
	`language` enum('en','am'),
	`contact_prefs` json,
	`source` enum('website','facebook','instagram','tiktok','google','youtube','linkedin','whatsapp','referral','walk_in','phone','exhibition','other') NOT NULL DEFAULT 'website',
	`campaign` varchar(120),
	`utm_first` json,
	`utm_last` json,
	`landing_page` varchar(512),
	`referrer` varchar(512),
	`device` varchar(32),
	`capture_form` varchar(48) NOT NULL,
	`page` varchar(255),
	`form_data` json,
	`listing_id` varchar(16),
	`project_id` varchar(32),
	`unit_type_id` int,
	`floor_plan_id` varchar(16),
	`filters_at_submit` json,
	`compared_listing_ids` json,
	`journey` json,
	`budget_min_etb` bigint unsigned,
	`budget_max_etb` bigint unsigned,
	`purpose` enum('residence','investment','commercial','other'),
	`stage` enum('new','contacted','qualified','site_visit','negotiation','reserved','sold','lost') NOT NULL DEFAULT 'new',
	`lost_reason` varchar(48),
	`lost_reason_detail` text,
	`priority` enum('low','medium','high') NOT NULL DEFAULT 'medium',
	`assigned_user_id` char(36),
	`assigned_team_id` varchar(32),
	`first_response_at` datetime(3),
	`escalated_at` datetime(3),
	`consent_whatsapp` boolean NOT NULL DEFAULT false,
	`consent_phone` boolean NOT NULL DEFAULT false,
	`consent_email` boolean NOT NULL DEFAULT false,
	`consent_at` datetime(3),
	`duplicate_of` varchar(16),
	`merged_into` varchar(16),
	`deleted_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `leads_id` PRIMARY KEY(`id`),
	CONSTRAINT `leads_lost_needs_reason` CHECK(`leads`.`stage` <> 'lost' or `leads`.`lost_reason` is not null)
);
--> statement-breakpoint
CREATE TABLE `meetings` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`topic` varchar(120) NOT NULL,
	`type` enum('sales_gallery','video') NOT NULL,
	`at` datetime(3),
	`time_zone` varchar(64),
	`advisor_user_id` char(36),
	`advisor_team_id` varchar(32),
	`status` enum('requested','confirmed','completed','cancelled') NOT NULL DEFAULT 'requested',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `meetings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` varchar(16) NOT NULL,
	`unit_id` char(36) NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`agent_id` char(36),
	`starts_at` datetime(3) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`status` enum('active','expired','completed','released') NOT NULL DEFAULT 'active',
	`notes` text,
	`expiry_notified_at` datetime(3),
	`closed_by` char(36),
	`closed_at` datetime(3),
	`close_reason` varchar(255),
	`active_unit_id` char(36) GENERATED ALWAYS AS ((case when `status` = 'active' then `unit_id` end)) VIRTUAL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `reservations_id` PRIMARY KEY(`id`),
	CONSTRAINT `reservations_one_active_per_unit_uq` UNIQUE(`active_unit_id`),
	CONSTRAINT `reservations_expiry_after_start` CHECK(`reservations`.`expires_at` > `reservations`.`starts_at`)
);
--> statement-breakpoint
CREATE TABLE `routing_rules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	`name` varchar(160) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`condition` json NOT NULL,
	`action` json NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `routing_rules_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`unit_id` char(36) NOT NULL,
	`lead_id` varchar(16),
	`agent_id` char(36),
	`reservation_id` varchar(16),
	`sold_at` datetime(3) NOT NULL,
	`price_etb` bigint unsigned,
	`voided_at` datetime(3),
	`void_reason` varchar(255),
	`live_unit_id` char(36) GENERATED ALWAYS AS ((case when `voided_at` is null then `unit_id` end)) VIRTUAL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `sales_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_one_live_per_unit_uq` UNIQUE(`live_unit_id`)
);
--> statement-breakpoint
CREATE TABLE `site_visits` (
	`id` varchar(16) NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`listing_id` varchar(16),
	`project_id` varchar(32),
	`unit_id` char(36),
	`agent_id` char(36),
	`at` datetime(3) NOT NULL,
	`duration_minutes` smallint unsigned NOT NULL DEFAULT 60,
	`type` enum('on_site','sales_gallery','video','representative') NOT NULL,
	`video_channel` varchar(32),
	`status` enum('scheduled','confirmed','completed','cancelled','no_show') NOT NULL DEFAULT 'scheduled',
	`outcome` varchar(255),
	`notes` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `site_visits_id` PRIMARY KEY(`id`),
	CONSTRAINT `site_visits_has_property` CHECK(`site_visits`.`listing_id` is not null or `site_visits`.`project_id` is not null)
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`lead_id` varchar(16) NOT NULL,
	`owner_id` char(36) NOT NULL,
	`kind` enum('call','send_brochure','schedule_viewing','after_viewing','payment_info','contract','other') NOT NULL,
	`title` varchar(255) NOT NULL,
	`due_at` datetime(3) NOT NULL,
	`completed_at` datetime(3),
	`listing_id` varchar(16),
	`created_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `tasks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `campaign_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`campaign_id` int NOT NULL,
	`page` varchar(255) NOT NULL,
	`url` varchar(1024) NOT NULL,
	`utm_source` varchar(64) NOT NULL,
	`utm_medium` varchar(64) NOT NULL,
	`utm_content` varchar(120),
	`created_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `campaign_links_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(160) NOT NULL,
	`utm_campaign` varchar(120) NOT NULL,
	`channel` varchar(32) NOT NULL,
	`status` enum('live','paused') NOT NULL DEFAULT 'live',
	`spend_etb` bigint unsigned,
	`starts_on` date,
	`ends_on` date,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `campaigns_id` PRIMARY KEY(`id`),
	CONSTRAINT `campaigns_utm_campaign_unique` UNIQUE(`utm_campaign`)
);
--> statement-breakpoint
CREATE TABLE `content_stats_daily` (
	`entity_type` enum('listing','project','article') NOT NULL,
	`entity_id` varchar(32) NOT NULL,
	`day` date NOT NULL,
	`views` int NOT NULL DEFAULT 0,
	`saves` int NOT NULL DEFAULT 0,
	`compares` int NOT NULL DEFAULT 0,
	`cta_clicks` int NOT NULL DEFAULT 0,
	CONSTRAINT `content_stats_daily_entity_type_entity_id_day_pk` PRIMARY KEY(`entity_type`,`entity_id`,`day`)
);
--> statement-breakpoint
CREATE TABLE `form_settings` (
	`form_key` varchar(48) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_settings_form_key` PRIMARY KEY(`form_key`)
);
--> statement-breakpoint
CREATE TABLE `media_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(160) NOT NULL,
	`publication` varchar(160),
	`email` varchar(254) NOT NULL,
	`message` text,
	`status` enum('waiting','sent') NOT NULL DEFAULT 'waiting',
	`handled_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_requests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `newsletter_issues` (
	`id` int AUTO_INCREMENT NOT NULL,
	`subject` varchar(200) NOT NULL,
	`intro` json,
	`article_ids` json,
	`status` enum('draft','scheduled','sent') NOT NULL DEFAULT 'draft',
	`scheduled_at` datetime(3),
	`sent_at` datetime(3),
	`recipient_count` int,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `newsletter_issues_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `project_followers` (
	`project_id` varchar(32) NOT NULL,
	`contact` varchar(254) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`unsubscribed_at` datetime(3),
	CONSTRAINT `project_followers_project_id_contact_pk` PRIMARY KEY(`project_id`,`contact`)
);
--> statement-breakpoint
CREATE TABLE `saved_searches` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`contact` varchar(254) NOT NULL,
	`channel` enum('email','whatsapp') NOT NULL,
	`filters` json NOT NULL,
	`frequency` enum('instant','daily','weekly') NOT NULL,
	`lead_id` varchar(16),
	`last_notified_at` datetime(3),
	`unsubscribed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `saved_searches_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `subscribers` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`contact` varchar(254) NOT NULL,
	`contact_type` enum('email','phone') NOT NULL,
	`topics` json,
	`frequency` enum('monthly','every_article') NOT NULL DEFAULT 'monthly',
	`source_page` varchar(255),
	`source_article_id` varchar(16),
	`language` enum('en','am'),
	`consent_at` datetime(3),
	`unsubscribed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `subscribers_id` PRIMARY KEY(`id`),
	CONSTRAINT `subscribers_contact_unique` UNIQUE(`contact`)
);
--> statement-breakpoint
CREATE TABLE `applications` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`role_id` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`contact` varchar(254) NOT NULL,
	`cv_media_id` char(36),
	`stage` enum('new','screening','interview','offer') NOT NULL DEFAULT 'new',
	`notes` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `applications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `articles` (
	`id` varchar(16) NOT NULL,
	`slug` varchar(200) NOT NULL,
	`category` enum('market','guides','diaspora','news','press') NOT NULL,
	`status` enum('draft','in_review','scheduled','published') NOT NULL DEFAULT 'draft',
	`publish_at` datetime(3),
	`title` json NOT NULL,
	`excerpt` json,
	`body` json NOT NULL,
	`am_status` enum('missing','draft','ready') NOT NULL DEFAULT 'missing',
	`cover_media_id` char(36),
	`cover_object_position` varchar(40),
	`author` varchar(120),
	`featured` boolean NOT NULL DEFAULT false,
	`include_in_brief` boolean NOT NULL DEFAULT false,
	`read_minutes` smallint unsigned,
	`cta` json,
	`seo_title` json,
	`seo_description` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `articles_id` PRIMARY KEY(`id`),
	CONSTRAINT `articles_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `faqs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`page_key` varchar(32) NOT NULL,
	`question` json NOT NULL,
	`answer` json NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	`visible` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `faqs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_roles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(120) NOT NULL,
	`team` varchar(80) NOT NULL,
	`location` varchar(120) NOT NULL,
	`type` varchar(40) NOT NULL,
	`open` boolean NOT NULL DEFAULT true,
	`sort` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `job_roles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `menu_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`label` json NOT NULL,
	`kind` enum('dropdown','link') NOT NULL,
	`href` varchar(255),
	`visible` boolean NOT NULL DEFAULT true,
	`sort` smallint NOT NULL DEFAULT 0,
	`columns` json,
	`feature_card` json,
	`draft` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `menu_items_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `page_sections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`page_key` varchar(32) NOT NULL,
	`key` varchar(48) NOT NULL,
	`sort` smallint NOT NULL DEFAULT 0,
	`visible` boolean NOT NULL DEFAULT true,
	`device` enum('all','desktop','mobile') NOT NULL DEFAULT 'all',
	`kind` enum('manual','auto','collection','form') NOT NULL,
	`content` json,
	`draft` json,
	`am_ready` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `page_sections_id` PRIMARY KEY(`id`),
	CONSTRAINT `page_sections_page_key_uq` UNIQUE(`page_key`,`key`)
);
--> statement-breakpoint
CREATE TABLE `pages` (
	`key` varchar(32) NOT NULL,
	`seo` json,
	`seo_draft` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `pages_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `site_settings` (
	`key` varchar(64) NOT NULL,
	`content` json NOT NULL,
	`draft` json,
	`updated_by` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `site_settings_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `testimonials` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_name` varchar(120) NOT NULL,
	`story` json NOT NULL,
	`project_id` varchar(32),
	`status` enum('draft','approved') NOT NULL DEFAULT 'draft',
	`sort` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `testimonials_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `trust_figures` (
	`id` int AUTO_INCREMENT NOT NULL,
	`label` json NOT NULL,
	`value` varchar(40) NOT NULL,
	`source_media_id` char(36),
	`published` boolean NOT NULL DEFAULT false,
	`sort` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `trust_figures_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `audit_events` ADD CONSTRAINT `audit_events_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `team_members` ADD CONSTRAINT `team_members_team_id_teams_id_fk` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `team_members` ADD CONSTRAINT `team_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `two_factors` ADD CONSTRAINT `two_factors_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `floor_plans` ADD CONSTRAINT `floor_plans_image_media_id_media_id_fk` FOREIGN KEY (`image_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listing_images` ADD CONSTRAINT `listing_images_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listing_images` ADD CONSTRAINT `listing_images_media_id_media_id_fk` FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listings` ADD CONSTRAINT `listings_unit_id_units_id_fk` FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listings` ADD CONSTRAINT `listings_cover_media_id_media_id_fk` FOREIGN KEY (`cover_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listings` ADD CONSTRAINT `listings_last_edited_by_users_id_fk` FOREIGN KEY (`last_edited_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media` ADD CONSTRAINT `media_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media` ADD CONSTRAINT `media_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media` ADD CONSTRAINT `media_uploaded_by_users_id_fk` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `payment_plans` ADD CONSTRAINT `payment_plans_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project_images` ADD CONSTRAINT `project_images_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project_images` ADD CONSTRAINT `project_images_media_id_media_id_fk` FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project_milestones` ADD CONSTRAINT `project_milestones_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `projects` ADD CONSTRAINT `projects_cover_media_id_media_id_fk` FOREIGN KEY (`cover_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `projects` ADD CONSTRAINT `projects_brochure_media_id_media_id_fk` FOREIGN KEY (`brochure_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `projects` ADD CONSTRAINT `projects_sales_team_id_teams_id_fk` FOREIGN KEY (`sales_team_id`) REFERENCES `teams`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_updates` ADD CONSTRAINT `site_updates_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_updates` ADD CONSTRAINT `site_updates_posted_by_users_id_fk` FOREIGN KEY (`posted_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_type_floor_plans` ADD CONSTRAINT `unit_type_floor_plans_unit_type_id_unit_types_id_fk` FOREIGN KEY (`unit_type_id`) REFERENCES `unit_types`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_type_floor_plans` ADD CONSTRAINT `unit_type_floor_plans_floor_plan_id_floor_plans_id_fk` FOREIGN KEY (`floor_plan_id`) REFERENCES `floor_plans`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `unit_types` ADD CONSTRAINT `unit_types_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `units` ADD CONSTRAINT `units_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `units` ADD CONSTRAINT `units_unit_type_id_unit_types_id_fk` FOREIGN KEY (`unit_type_id`) REFERENCES `unit_types`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lead_activities` ADD CONSTRAINT `lead_activities_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lead_activities` ADD CONSTRAINT `lead_activities_by_user_id_users_id_fk` FOREIGN KEY (`by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_unit_type_id_unit_types_id_fk` FOREIGN KEY (`unit_type_id`) REFERENCES `unit_types`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_floor_plan_id_floor_plans_id_fk` FOREIGN KEY (`floor_plan_id`) REFERENCES `floor_plans`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_assigned_user_id_users_id_fk` FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_assigned_team_id_teams_id_fk` FOREIGN KEY (`assigned_team_id`) REFERENCES `teams`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_duplicate_of_leads_id_fk` FOREIGN KEY (`duplicate_of`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_merged_into_leads_id_fk` FOREIGN KEY (`merged_into`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meetings` ADD CONSTRAINT `meetings_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meetings` ADD CONSTRAINT `meetings_advisor_user_id_users_id_fk` FOREIGN KEY (`advisor_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meetings` ADD CONSTRAINT `meetings_advisor_team_id_teams_id_fk` FOREIGN KEY (`advisor_team_id`) REFERENCES `teams`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_unit_id_units_id_fk` FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_agent_id_users_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reservations` ADD CONSTRAINT `reservations_closed_by_users_id_fk` FOREIGN KEY (`closed_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_unit_id_units_id_fk` FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_agent_id_users_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_reservation_id_reservations_id_fk` FOREIGN KEY (`reservation_id`) REFERENCES `reservations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_unit_id_units_id_fk` FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_agent_id_users_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_owner_id_users_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD CONSTRAINT `campaign_links_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_links` ADD CONSTRAINT `campaign_links_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_requests` ADD CONSTRAINT `media_requests_handled_by_users_id_fk` FOREIGN KEY (`handled_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project_followers` ADD CONSTRAINT `project_followers_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_searches` ADD CONSTRAINT `saved_searches_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `subscribers` ADD CONSTRAINT `subscribers_source_article_id_articles_id_fk` FOREIGN KEY (`source_article_id`) REFERENCES `articles`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `applications` ADD CONSTRAINT `applications_role_id_job_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `job_roles`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `applications` ADD CONSTRAINT `applications_cv_media_id_media_id_fk` FOREIGN KEY (`cv_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `articles` ADD CONSTRAINT `articles_cover_media_id_media_id_fk` FOREIGN KEY (`cover_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `faqs` ADD CONSTRAINT `faqs_page_key_pages_key_fk` FOREIGN KEY (`page_key`) REFERENCES `pages`(`key`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `page_sections` ADD CONSTRAINT `page_sections_page_key_pages_key_fk` FOREIGN KEY (`page_key`) REFERENCES `pages`(`key`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_settings` ADD CONSTRAINT `site_settings_updated_by_users_id_fk` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `testimonials` ADD CONSTRAINT `testimonials_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `trust_figures` ADD CONSTRAINT `trust_figures_source_media_id_media_id_fk` FOREIGN KEY (`source_media_id`) REFERENCES `media`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE INDEX `audit_events_entity_idx` ON `audit_events` (`entity`,`entity_id`,`at`);--> statement-breakpoint
CREATE INDEX `notifications_user_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `two_factors_user_idx` ON `two_factors` (`user_id`);--> statement-breakpoint
CREATE INDEX `verifications_identifier_idx` ON `verifications` (`identifier`);--> statement-breakpoint
CREATE INDEX `listings_published_idx` ON `listings` (`published`,`sort_order`);--> statement-breakpoint
CREATE INDEX `media_folder_idx` ON `media` (`folder`);--> statement-breakpoint
CREATE INDEX `project_milestones_project_idx` ON `project_milestones` (`project_id`,`sort`);--> statement-breakpoint
CREATE INDEX `projects_status_idx` ON `projects` (`status`,`sort_order`);--> statement-breakpoint
CREATE INDEX `site_updates_project_idx` ON `site_updates` (`project_id`,`published_on`);--> statement-breakpoint
CREATE INDEX `units_project_status_idx` ON `units` (`project_id`,`status`);--> statement-breakpoint
CREATE INDEX `units_type_status_idx` ON `units` (`unit_type_id`,`status`);--> statement-breakpoint
CREATE INDEX `lead_activities_lead_idx` ON `lead_activities` (`lead_id`,`at`);--> statement-breakpoint
CREATE INDEX `leads_stage_user_idx` ON `leads` (`stage`,`assigned_user_id`);--> statement-breakpoint
CREATE INDEX `leads_team_idx` ON `leads` (`assigned_team_id`);--> statement-breakpoint
CREATE INDEX `leads_created_idx` ON `leads` (`created_at`);--> statement-breakpoint
CREATE INDEX `leads_source_idx` ON `leads` (`source`);--> statement-breakpoint
CREATE INDEX `leads_phone_idx` ON `leads` (`phone_e164`);--> statement-breakpoint
CREATE INDEX `leads_email_idx` ON `leads` (`email`);--> statement-breakpoint
CREATE INDEX `meetings_at_idx` ON `meetings` (`at`);--> statement-breakpoint
CREATE INDEX `reservations_status_expiry_idx` ON `reservations` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `sales_sold_at_idx` ON `sales` (`sold_at`);--> statement-breakpoint
CREATE INDEX `site_visits_at_idx` ON `site_visits` (`at`);--> statement-breakpoint
CREATE INDEX `site_visits_agent_idx` ON `site_visits` (`agent_id`,`at`);--> statement-breakpoint
CREATE INDEX `tasks_owner_open_idx` ON `tasks` (`owner_id`,`completed_at`,`due_at`);--> statement-breakpoint
CREATE INDEX `content_stats_day_idx` ON `content_stats_daily` (`day`);--> statement-breakpoint
CREATE INDEX `articles_status_publish_idx` ON `articles` (`status`,`publish_at`);