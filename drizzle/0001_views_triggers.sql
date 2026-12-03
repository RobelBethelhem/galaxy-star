-- Custom SQL that drizzle-kit does not generate (docs/plan.md §4, "MySQL mapping").

-- Availability per unit type, computed from units: replaces the sample's stored totalUnits / availableUnits.
-- from_price_etb is the lowest price among the units still available.
CREATE VIEW `unit_type_availability` AS
SELECT
  ut.`project_id` AS `project_id`,
  ut.`id` AS `unit_type_id`,
  COUNT(u.`id`) AS `total`,
  COALESCE(SUM(u.`status` = 'available'), 0) AS `available`,
  COALESCE(SUM(u.`status` = 'reserved'), 0) AS `reserved`,
  COALESCE(SUM(u.`status` = 'sold'), 0) AS `sold`,
  MIN(CASE WHEN u.`status` = 'available' THEN u.`price_etb` END) AS `from_price_etb`
FROM `unit_types` ut
LEFT JOIN `units` u ON u.`unit_type_id` = ut.`id`
GROUP BY ut.`project_id`, ut.`id`;
--> statement-breakpoint

-- Req §10: the audit log is append-only.
CREATE TRIGGER `audit_events_no_update` BEFORE UPDATE ON `audit_events`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_events is append-only: rows cannot be changed';
--> statement-breakpoint
CREATE TRIGGER `audit_events_no_delete` BEFORE DELETE ON `audit_events`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_events is append-only: rows cannot be deleted';
