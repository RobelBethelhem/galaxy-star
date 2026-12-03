// Lead source attribution (docs/lead-attribution.md §9): first-party visitors, their touchpoints (one per session) and
// journey events, tracked-link clicks, campaign spend, and the logs of the ad-platform integrations (lead-ads webhooks
// in, Conversions API events out). No IP address is stored in any of these tables (§8).
//
// Retention (§8, POST /api/cron/cleanup): journey events are kept 13 months (their daily totals stay in
// content_stats_daily); touchpoints and visitors that never became a lead go after 13 months; touchpoints of a lead
// stay with the lead.
import { sql } from 'drizzle-orm';
import {
  bigint,
  date,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  varchar,
  type AnyMySqlColumn,
} from 'drizzle-orm/mysql-core';
import { LEAD_CHANNELS, LEAD_SOURCES, createdAt, dt, timestamps, uuid } from './_shared';
import { users } from './access';
import { campaignLinks, campaigns } from './marketing';
import { leads, type Utm } from './sales';

/** A browser, known by the random first-party ID `gs_vid` (localStorage + cookie, 13 months). No personal data. */
export const visitors = mysqlTable(
  'visitors',
  {
    /** 32 hex characters, generated in the browser. */
    id: varchar('id', { length: 32 }).primaryKey(),
    firstSeenAt: dt('first_seen_at').notNull(),
    lastSeenAt: dt('last_seen_at').notNull(),
    /** The person's lead, once they enquire (for a returning person, their original lead). */
    leadId: varchar('lead_id', { length: 16 }).references((): AnyMySqlColumn => leads.id, { onDelete: 'set null' }),
  },
  (t) => [index('visitors_lead_idx').on(t.leadId), index('visitors_last_seen_idx').on(t.lastSeenAt)],
);

/**
 * One row per session start: where the visit came from, classified by src/lib/attribution/classify.ts (its version in
 * `classifier_version`), with the raw values kept so history can be reclassified.
 */
export const touchpoints = mysqlTable(
  'touchpoints',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    visitorId: varchar('visitor_id', { length: 32 })
      .notNull()
      .references((): AnyMySqlColumn => visitors.id, { onDelete: 'cascade' }),
    /** The browser's session ID (random); a session is recorded once. */
    sessionId: varchar('session_id', { length: 32 }).notNull(),
    /** Set when the visitor enquires: the lead this touchpoint led to. */
    leadId: varchar('lead_id', { length: 16 }).references((): AnyMySqlColumn => leads.id, { onDelete: 'cascade' }),
    occurredAt: dt('occurred_at').notNull(),
    source: mysqlEnum('source', LEAD_SOURCES).notNull(),
    channel: mysqlEnum('channel', LEAD_CHANNELS).notNull(),
    campaign: varchar('campaign', { length: 120 }),
    content: varchar('content', { length: 120 }),
    term: varchar('term', { length: 120 }),
    /** The placement, referring host or unknown source value. */
    sourceDetail: varchar('source_detail', { length: 160 }),
    /** utm_medium (or the tracked link's medium), lower case. */
    mediumRaw: varchar('medium_raw', { length: 64 }),
    /** The UTM tags as they arrived. */
    utmRaw: json('utm_raw').$type<Utm>(),
    /** gclid | gbraid | wbraid | msclkid | ttclid | li_fat_id | twclid | fbclid */
    clickIdType: varchar('click_id_type', { length: 16 }),
    clickId: varchar('click_id', { length: 255 }),
    referrerHost: varchar('referrer_host', { length: 255 }),
    /** The in-app browser the visit was made in (instagram, facebook, tiktok, linkedin, snapchat, telegram, x). */
    inApp: varchar('in_app', { length: 16 }),
    landingPage: varchar('landing_page', { length: 512 }),
    /** mobile | tablet | desktop */
    device: varchar('device', { length: 16 }),
    trackedLinkId: int('tracked_link_id').references((): AnyMySqlColumn => campaignLinks.id, {
      onDelete: 'set null',
    }),
    classifierVersion: smallint('classifier_version', { unsigned: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('touchpoints_session_uq').on(t.visitorId, t.sessionId),
    index('touchpoints_visitor_idx').on(t.visitorId, t.occurredAt),
    index('touchpoints_lead_idx').on(t.leadId, t.occurredAt),
    index('touchpoints_occurred_idx').on(t.occurredAt),
    index('touchpoints_source_idx').on(t.source, t.channel),
    index('touchpoints_link_idx').on(t.trackedLinkId),
  ],
);

/** Journey events (§3.3): page views of listings, projects and articles, filters, saves, compares, CTA clicks. */
export const visitorEvents = mysqlTable(
  'visitor_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    visitorId: varchar('visitor_id', { length: 32 })
      .notNull()
      .references((): AnyMySqlColumn => visitors.id, { onDelete: 'cascade' }),
    /** Set when the visitor enquires, like touchpoints.lead_id. */
    leadId: varchar('lead_id', { length: 16 }).references((): AnyMySqlColumn => leads.id, { onDelete: 'cascade' }),
    occurredAt: dt('occurred_at').notNull(),
    /** A key of VISITOR_EVENTS (src/lib/attribution/events.ts). */
    type: varchar('type', { length: 24 }).notNull(),
    path: varchar('path', { length: 255 }).notNull(),
    // The entity the event is about, checked against the catalogue when stored (no foreign keys: high volume, and a
    // deleted listing must not take the history with it).
    listingId: varchar('listing_id', { length: 16 }),
    projectId: varchar('project_id', { length: 32 }),
    articleId: varchar('article_id', { length: 16 }),
    data: json('data').$type<Record<string, unknown>>(),
  },
  (t) => [
    index('visitor_events_visitor_idx').on(t.visitorId, t.occurredAt),
    index('visitor_events_lead_idx').on(t.leadId),
    index('visitor_events_occurred_idx').on(t.occurredAt),
  ],
);

/** Clicks on a tracked link per day (Addis Ababa calendar day), bots and prefetches excluded. */
export const linkClicksDaily = mysqlTable(
  'link_clicks_daily',
  {
    linkId: int('link_id')
      .notNull()
      .references((): AnyMySqlColumn => campaignLinks.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    clicks: int('clicks', { unsigned: true }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.linkId, t.day] }), index('link_clicks_day_idx').on(t.day)],
);

/** Spend per campaign per month (CrmLeadGen cost per qualified lead): entered by hand now, imported later (§7). */
export const campaignSpend = mysqlTable(
  'campaign_spend',
  {
    id: int('id').autoincrement().primaryKey(),
    campaignId: int('campaign_id')
      .notNull()
      .references((): AnyMySqlColumn => campaigns.id, { onDelete: 'cascade' }),
    /** The first day of the month. */
    month: date('month', { mode: 'string' }).notNull(),
    amountEtb: bigint('amount_etb', { mode: 'number', unsigned: true }).notNull(),
    enteredBy: uuid('entered_by').references(() => users.id, { onDelete: 'set null' }),
    origin: mysqlEnum('origin', ['manual', 'import']).notNull().default('manual'),
    ...timestamps(),
  },
  (t) => [uniqueIndex('campaign_spend_month_uq').on(t.campaignId, t.month, t.origin)],
);

/**
 * Webhook deliveries from the ad platforms' lead forms (§5: Meta Lead Ads, TikTok, LinkedIn, Google), logged before
 * they are processed. A retry with the same external ID never creates a second lead.
 */
export const integrationEvents = mysqlTable(
  'integration_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    /** meta | tiktok | linkedin | google */
    platform: varchar('platform', { length: 24 }).notNull(),
    externalId: varchar('external_id', { length: 191 }).notNull(),
    payload: json('payload').notNull(),
    status: mysqlEnum('status', ['received', 'processed', 'ignored', 'failed']).notNull().default('received'),
    error: text('error'),
    leadId: varchar('lead_id', { length: 16 }).references((): AnyMySqlColumn => leads.id, { onDelete: 'set null' }),
    receivedAt: dt('received_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    processedAt: dt('processed_at'),
  },
  (t) => [
    uniqueIndex('integration_events_external_uq').on(t.platform, t.externalId),
    index('integration_events_status_idx').on(t.status, t.receivedAt),
  ],
);

/** The outbox to the Conversions APIs (§7): one row per lead, platform and event; sent with retries, with consent. */
export const conversionEvents = mysqlTable(
  'conversion_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references((): AnyMySqlColumn => leads.id, { onDelete: 'cascade' }),
    /** meta | tiktok | linkedin | google */
    platform: varchar('platform', { length: 24 }).notNull(),
    event: mysqlEnum('event', ['lead', 'qualified_lead', 'site_visit_booked', 'reservation', 'sale']).notNull(),
    status: mysqlEnum('status', ['pending', 'sent', 'failed', 'skipped']).notNull().default('pending'),
    attempts: int('attempts', { unsigned: true }).notNull().default(0),
    nextAttemptAt: dt('next_attempt_at'),
    sentAt: dt('sent_at'),
    error: text('error'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('conversion_events_once_uq').on(t.leadId, t.platform, t.event),
    index('conversion_events_status_idx').on(t.status, t.nextAttemptAt),
  ],
);
