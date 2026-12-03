// Marketing and website capture: form switches, campaigns, UTM and tracked links, subscribers, followers, saved
// searches, newsletter issues, media-kit requests (not sales leads) and daily content statistics. The visitor, touchpoint
// and click tables of lead source attribution are in attribution.ts.
import {
  bigint,
  boolean,
  date,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  varchar,
} from 'drizzle-orm/mysql-core';
import { LANGUAGES, LEAD_CHANNELS, LEAD_SOURCES, createdAt, dt, timestamps, uuid, type L10n } from './_shared';
import { users } from './access';
import { projects } from './catalogue';
import { articles } from './cms';
import { leads } from './sales';

/** On/off switch per capture form. The form definitions themselves live in code (src/lib/capture-forms.ts). */
export const formSettings = mysqlTable('form_settings', {
  formKey: varchar('form_key', { length: 48 }).primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  ...timestamps(),
});

/** The campaign registry (CrmLeadGen "Campaigns — from click to sale"): links and reports pick campaigns from here. */
export const campaigns = mysqlTable('campaigns', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  utmCampaign: varchar('utm_campaign', { length: 120 }).notNull().unique(),
  /** The main platform (instagram, facebook, tiktok, google, website…). */
  platform: mysqlEnum('platform', LEAD_SOURCES),
  channel: mysqlEnum('channel', LEAD_CHANNELS),
  /** The Channel cell CrmLeadGen shows ("Instagram · Facebook Lead Ads"); derived from platform + channel when empty. */
  channelLabel: varchar('channel_label', { length: 80 }),
  projectId: varchar('project_id', { length: 32 }).references(() => projects.id, { onDelete: 'set null' }),
  /** leads | awareness | traffic | site_visits | launch (validated in code). */
  objective: varchar('objective', { length: 32 }),
  status: mysqlEnum('status', ['live', 'paused']).notNull().default('live'),
  budgetEtb: bigint('budget_etb', { mode: 'number', unsigned: true }),
  /** Total spend; the monthly figures are in campaign_spend. */
  spendEtb: bigint('spend_etb', { mode: 'number', unsigned: true }),
  startsOn: date('starts_on', { mode: 'string' }),
  endsOn: date('ends_on', { mode: 'string' }),
  ...timestamps(),
});

/**
 * Output of the UTM builder, one per placement (TikTok bio, a Telegram post, a billboard QR…). `code` is the short
 * tracked link `/go/<code>`, which redirects to `destination` with the UTM tags and counts the click
 * (link_clicks_daily). Archived links keep redirecting: printed QR codes outlive their campaigns.
 */
export const campaignLinks = mysqlTable(
  'campaign_links',
  {
    id: int('id').autoincrement().primaryKey(),
    /** Agent and partner links may have none (CrmLeadGen's data-quality list shows links without a campaign). */
    campaignId: int('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    /** Lower case: letters, digits, "-" and "_". */
    code: varchar('code', { length: 48 }).notNull().unique(),
    /** Where the link is used: "TikTok bio", "Billboard · [location]", an agent's name… (the lead's source_detail). */
    placement: varchar('placement', { length: 160 }),
    /** The site path the link opens, an English route ("/projects/sarbet-heights"); /am/go/<code> opens it in Amharic. */
    destination: varchar('destination', { length: 255 }).notNull(),
    page: varchar('page', { length: 255 }).notNull(),
    /** The full UTM URL, relative to the site (the CRM shows it with the site's domain). */
    url: varchar('url', { length: 1024 }).notNull(),
    utmSource: varchar('utm_source', { length: 64 }).notNull(),
    utmMedium: varchar('utm_medium', { length: 64 }).notNull(),
    utmContent: varchar('utm_content', { length: 120 }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    archivedAt: dt('archived_at'),
    ...timestamps(),
  },
  (t) => [index('campaign_links_campaign_idx').on(t.campaignId)],
);

export const subscribers = mysqlTable('subscribers', {
  id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
  contact: varchar('contact', { length: 254 }).notNull().unique(),
  contactType: mysqlEnum('contact_type', ['email', 'phone']).notNull(),
  topics: json('topics').$type<string[]>(),
  frequency: mysqlEnum('frequency', ['monthly', 'every_article']).notNull().default('monthly'),
  sourcePage: varchar('source_page', { length: 255 }),
  sourceArticleId: varchar('source_article_id', { length: 16 }).references(() => articles.id, {
    onDelete: 'set null',
  }),
  language: mysqlEnum('language', LANGUAGES),
  consentAt: dt('consent_at'),
  unsubscribedAt: dt('unsubscribed_at'),
  ...timestamps(),
});

/** "Get monthly updates" on a project page (HANDOFF §9: subscriber, no call). */
export const projectFollowers = mysqlTable(
  'project_followers',
  {
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    contact: varchar('contact', { length: 254 }).notNull(),
    createdAt: createdAt(),
    unsubscribedAt: dt('unsubscribed_at'),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.contact] })],
);

export const savedSearches = mysqlTable('saved_searches', {
  id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
  contact: varchar('contact', { length: 254 }).notNull(),
  channel: mysqlEnum('channel', ['email', 'whatsapp']).notNull(),
  filters: json('filters').$type<Record<string, unknown>>().notNull(),
  frequency: mysqlEnum('frequency', ['instant', 'daily', 'weekly']).notNull(),
  leadId: varchar('lead_id', { length: 16 }).references(() => leads.id, { onDelete: 'set null' }),
  lastNotifiedAt: dt('last_notified_at'),
  unsubscribedAt: dt('unsubscribed_at'),
  ...timestamps(),
});

export const newsletterIssues = mysqlTable('newsletter_issues', {
  id: int('id').autoincrement().primaryKey(),
  subject: varchar('subject', { length: 200 }).notNull(),
  intro: json('intro').$type<L10n>(),
  articleIds: json('article_ids').$type<string[]>(),
  status: mysqlEnum('status', ['draft', 'scheduled', 'sent']).notNull().default('draft'),
  scheduledAt: dt('scheduled_at'),
  sentAt: dt('sent_at'),
  recipientCount: int('recipient_count'),
  ...timestamps(),
});

/** Insights → media kit. Not a sales lead (HANDOFF §9); routed to Communications. */
export const mediaRequests = mysqlTable('media_requests', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  publication: varchar('publication', { length: 160 }),
  email: varchar('email', { length: 254 }).notNull(),
  message: text('message'),
  status: mysqlEnum('status', ['waiting', 'sent']).notNull().default('waiting'),
  handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps(),
});

/** Views, saves, compares and CTA clicks per day. Enquiries and leads are counted from `leads`, not stored here. */
export const contentStatsDaily = mysqlTable(
  'content_stats_daily',
  {
    entityType: mysqlEnum('entity_type', ['listing', 'project', 'article']).notNull(),
    entityId: varchar('entity_id', { length: 32 }).notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    views: int('views').notNull().default(0),
    saves: int('saves').notNull().default(0),
    compares: int('compares').notNull().default(0),
    ctaClicks: int('cta_clicks').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityId, t.day] }), index('content_stats_day_idx').on(t.day)],
);
