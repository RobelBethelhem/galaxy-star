// Column helpers and enum values shared by the schema (docs/plan.md §4, "Conventions" and "MySQL mapping").
import { sql } from 'drizzle-orm';
import { char, datetime } from 'drizzle-orm/mysql-core';

/** Translatable website copy: `{en, am?}`, read through one helper with English fallback. */
export type L10n = { en: string; am?: string };

/** UUIDs are CHAR(36), generated in the app. */
export const uuid = (name: string) => char(name, { length: 36 });

/** DATETIME(3) in UTC (the server and every connection use +00:00). */
export const dt = (name: string) => datetime(name, { mode: 'date', fsp: 3 });

export const createdAt = () =>
  dt('created_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP(3)`);
export const updatedAt = () =>
  dt('updated_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP(3)`)
    .$onUpdate(() => new Date());
export const timestamps = () => ({ createdAt: createdAt(), updatedAt: updatedAt() });

// ── Enums fixed by the requirements (MySQL ENUM columns) ────────────────────────
export const ROLES = ['super_admin', 'sales_manager', 'sales_agent', 'marketing', 'content_editor', 'viewer'] as const;
/** Req §6: the ONE status, shown everywhere. */
export const UNIT_STATUSES = ['available', 'reserved', 'sold'] as const;
export const PROJECT_STATUSES = ['under_construction', 'ready_to_move', 'coming_soon', 'sold_out'] as const;
export const PROJECT_TYPES = ['apartments', 'villas', 'townhouses', 'mixed', 'commercial'] as const;
export const UNIT_CATEGORIES = ['apartment', 'villa', 'townhouse', 'penthouse', 'studio', 'office', 'retail'] as const;
/** Req §5.2 */
export const LEAD_STAGES = [
  'new',
  'contacted',
  'qualified',
  'site_visit',
  'negotiation',
  'reserved',
  'sold',
  'lost',
] as const;
/**
 * The platform a lead came from (Req §5.1, plus youtube/linkedin from the UTM builder, plus telegram … partner from
 * docs/lead-attribution.md §9). `leads.source` is the original source; `leads.latest_source` the latest.
 */
export const LEAD_SOURCES = [
  'website',
  'facebook',
  'instagram',
  'tiktok',
  'google',
  'youtube',
  'linkedin',
  'whatsapp',
  'referral',
  'walk_in',
  'phone',
  'exhibition',
  'other',
  'telegram',
  'x',
  'email',
  'sms',
  'radio_tv',
  'print_outdoor',
  'partner',
] as const;
/** The kind of channel (docs/lead-attribution.md §3.2): GA4's default channel grouping, plus messaging and offline. */
export const LEAD_CHANNELS = [
  'direct',
  'organic_search',
  'paid_search',
  'organic_social',
  'paid_social',
  'lead_ads',
  'messaging',
  'email',
  'sms',
  'referral',
  'ai_referral',
  'offline',
  'other',
] as const;
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export const PURPOSES = ['residence', 'investment', 'commercial', 'other'] as const;
export const LANGUAGES = ['en', 'am'] as const;
export const VISIT_TYPES = ['on_site', 'sales_gallery', 'video', 'representative'] as const;
export const VISIT_STATUSES = ['scheduled', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
export const RESERVATION_STATUSES = ['active', 'expired', 'completed', 'released'] as const;
export const ARTICLE_CATEGORIES = ['market', 'guides', 'diaspora', 'news', 'press'] as const;
export const ARTICLE_STATUSES = ['draft', 'in_review', 'scheduled', 'published'] as const;
export const APPLICATION_STAGES = ['new', 'screening', 'interview', 'offer'] as const;
export const MEETING_STATUSES = ['requested', 'confirmed', 'completed', 'cancelled'] as const;
export const TEAM_KINDS = ['project_sales', 'diaspora', 'nurture', 'communications', 'hr'] as const;

export type Role = (typeof ROLES)[number];
export type UnitStatus = (typeof UNIT_STATUSES)[number];
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ProjectType = (typeof PROJECT_TYPES)[number];
export type LeadStage = (typeof LEAD_STAGES)[number];
export type LeadSource = (typeof LEAD_SOURCES)[number];
export type LeadChannel = (typeof LEAD_CHANNELS)[number];
