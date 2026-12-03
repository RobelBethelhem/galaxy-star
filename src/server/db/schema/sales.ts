// Sales: leads (Req §5.1 + the website capture context, HANDOFF §9), activities, tasks, site visits, meetings,
// reservations and sales. MySQL has no partial indexes, so "one active reservation / one live sale per unit" use a
// generated column + UNIQUE index (NULLs never collide). See docs/plan.md §4 "MySQL mapping".
//
// MySQL rule: a foreign-key column used in a CHECK constraint or a generated column cannot have ON DELETE/UPDATE
// actions, so those foreign keys keep the default (RESTRICT).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  smallint,
  text,
  uniqueIndex,
  varchar,
  type AnyMySqlColumn,
} from 'drizzle-orm/mysql-core';
import {
  LANGUAGES,
  LEAD_CHANNELS,
  LEAD_SOURCES,
  LEAD_STAGES,
  MEETING_STATUSES,
  PRIORITIES,
  PURPOSES,
  RESERVATION_STATUSES,
  VISIT_STATUSES,
  VISIT_TYPES,
  dt,
  timestamps,
  uuid,
  type ProjectStatus,
} from './_shared';
import { teams, users } from './access';
import { touchpoints, visitors } from './attribution';
import { floorPlans, listings, projects, unitTypes, units } from './catalogue';

export type Utm = { source?: string; medium?: string; campaign?: string; content?: string; term?: string };
/** One step of a lead's journey (CrmLeads: what, where, kind = in | f | c | s | ok; `at` ISO time when known). */
export type JourneyEvent = { what: string; where: string; kind: string; at?: string };
/** What the visitor did before the enquiry (CrmLeads "3 visits · 14 pages" + the journey list, at most 20 events). */
export type LeadJourney = { visits: number; pages: number; events: JourneyEvent[] };

export const leads = mysqlTable(
  'leads',
  {
    /** GS-000135 */
    id: varchar('id', { length: 16 }).primaryKey(),
    // contact
    name: varchar('name', { length: 160 }).notNull(),
    phone: varchar('phone', { length: 40 }),
    phoneE164: varchar('phone_e164', { length: 20 }),
    email: varchar('email', { length: 254 }),
    company: varchar('company', { length: 160 }),
    country: varchar('country', { length: 80 }),
    /** Where the lead is, as captured (e.g. "Toronto, Canada (GMT-5)"). */
    location: varchar('location', { length: 120 }),
    timeZone: varchar('time_zone', { length: 64 }),
    language: mysqlEnum('language', LANGUAGES),
    contactPrefs: json('contact_prefs'),
    // attribution (Req §8, docs/lead-attribution.md): the original source (set once, never overwritten), the latest
    // source, and the touchpoints they come from
    source: mysqlEnum('source', LEAD_SOURCES).notNull().default('website'),
    channel: mysqlEnum('channel', LEAD_CHANNELS).notNull().default('direct'),
    campaign: varchar('campaign', { length: 120 }),
    /** The placement, referring site, unknown source value or (staff-created leads) "how did they hear about us". */
    sourceDetail: varchar('source_detail', { length: 160 }),
    latestSource: mysqlEnum('latest_source', LEAD_SOURCES),
    latestChannel: mysqlEnum('latest_channel', LEAD_CHANNELS),
    latestCampaign: varchar('latest_campaign', { length: 120 }),
    visitorId: varchar('visitor_id', { length: 32 }).references((): AnyMySqlColumn => visitors.id, {
      onDelete: 'set null',
    }),
    firstTouchpointId: bigint('first_touchpoint_id', { mode: 'number', unsigned: true }).references(
      (): AnyMySqlColumn => touchpoints.id,
      { onDelete: 'set null' },
    ),
    conversionTouchpointId: bigint('conversion_touchpoint_id', { mode: 'number', unsigned: true }).references(
      (): AnyMySqlColumn => touchpoints.id,
      { onDelete: 'set null' },
    ),
    utmFirst: json('utm_first').$type<Utm>(),
    utmLast: json('utm_last').$type<Utm>(),
    landingPage: varchar('landing_page', { length: 512 }),
    referrer: varchar('referrer', { length: 512 }),
    device: varchar('device', { length: 32 }),
    // capture (HANDOFF §9)
    captureForm: varchar('capture_form', { length: 48 }).notNull(),
    page: varchar('page', { length: 255 }),
    formData: json('form_data').$type<Record<string, unknown>>(),
    // interest
    listingId: varchar('listing_id', { length: 16 }).references(() => listings.id, { onDelete: 'set null' }),
    projectId: varchar('project_id', { length: 32 }).references(() => projects.id, { onDelete: 'set null' }),
    unitTypeId: int('unit_type_id').references(() => unitTypes.id, { onDelete: 'set null' }),
    floorPlanId: varchar('floor_plan_id', { length: 16 }).references(() => floorPlans.id, { onDelete: 'set null' }),
    filtersAtSubmit: json('filters_at_submit').$type<Record<string, unknown>>(),
    comparedListingIds: json('compared_listing_ids').$type<string[]>(),
    /** The visitor's journey before the enquiry: visits, pages and at most 20 key events. */
    journey: json('journey').$type<LeadJourney>(),
    // qualifying
    budgetMinEtb: bigint('budget_min_etb', { mode: 'number', unsigned: true }),
    budgetMaxEtb: bigint('budget_max_etb', { mode: 'number', unsigned: true }),
    purpose: mysqlEnum('purpose', PURPOSES),
    // pipeline
    stage: mysqlEnum('stage', LEAD_STAGES).notNull().default('new'),
    lostReason: varchar('lost_reason', { length: 48 }),
    lostReasonDetail: text('lost_reason_detail'),
    priority: mysqlEnum('priority', PRIORITIES).notNull().default('medium'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    assignedTeamId: varchar('assigned_team_id', { length: 32 }).references(() => teams.id, { onDelete: 'set null' }),
    firstResponseAt: dt('first_response_at'),
    escalatedAt: dt('escalated_at'),
    // consent
    consentWhatsapp: boolean('consent_whatsapp').notNull().default(false),
    consentPhone: boolean('consent_phone').notNull().default(false),
    consentEmail: boolean('consent_email').notNull().default(false),
    consentAt: dt('consent_at'),
    // duplicates
    duplicateOf: varchar('duplicate_of', { length: 16 }).references((): AnyMySqlColumn => leads.id, {
      onDelete: 'set null',
    }),
    mergedInto: varchar('merged_into', { length: 16 }).references((): AnyMySqlColumn => leads.id, {
      onDelete: 'set null',
    }),
    deletedAt: dt('deleted_at'),
    ...timestamps(),
  },
  (t) => [
    check('leads_lost_needs_reason', sql`${t.stage} <> 'lost' or ${t.lostReason} is not null`),
    index('leads_stage_user_idx').on(t.stage, t.assignedUserId),
    index('leads_team_idx').on(t.assignedTeamId),
    index('leads_created_idx').on(t.createdAt),
    // An agent's own leads by date (the Dashboard's figures in "Own records" scope and its agent filter).
    index('leads_user_created_idx').on(t.assignedUserId, t.createdAt),
    index('leads_source_idx').on(t.source),
    index('leads_channel_idx').on(t.channel),
    index('leads_campaign_idx').on(t.campaign),
    index('leads_visitor_idx').on(t.visitorId),
    index('leads_phone_idx').on(t.phoneE164),
    index('leads_email_idx').on(t.email),
  ],
);

/** The activity timeline (HANDOFF §8 Lead.notes live here). by_user_id NULL = system or the website. */
export const leadActivities = mysqlTable(
  'lead_activities',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 24 }).notNull(),
    body: text('body'),
    meta: json('meta'),
    byUserId: uuid('by_user_id').references(() => users.id, { onDelete: 'set null' }),
    at: dt('at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('lead_activities_lead_idx').on(t.leadId, t.at),
    // The newest entries across leads (the Dashboard's live activity).
    index('lead_activities_at_idx').on(t.at),
  ],
);

/** Follow-ups. A lead's "next follow-up" is its earliest open task (derived, not stored). */
export const tasks = mysqlTable(
  'tasks',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    kind: mysqlEnum('kind', [
      'call',
      'send_brochure',
      'schedule_viewing',
      'after_viewing',
      'payment_info',
      'contract',
      'other',
    ]).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    dueAt: dt('due_at').notNull(),
    completedAt: dt('completed_at'),
    listingId: varchar('listing_id', { length: 16 }).references(() => listings.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    index('tasks_owner_open_idx').on(t.ownerId, t.completedAt, t.dueAt),
    // Open follow-ups by due date for everyone (the Dashboard's overdue and due-today counts).
    index('tasks_open_due_idx').on(t.completedAt, t.dueAt),
  ],
);

/**
 * Site visits and the other appointments with a customer (CrmSchedule): on site, at the sales gallery, a video call or
 * a representative. A website booking (Book a viewing, Request a site visit, Diaspora consultation, Book a meeting) is
 * one too: `status` 'scheduled' (the design's "Scheduled": requested, not confirmed yet), `created_by` null. A visit
 * names its property (listing, else project) when it is about one; a consultation or a meeting may have none.
 * Status, time and agent change only in src/server/visits/* (audited `visit.*`).
 */
export const siteVisits = mysqlTable(
  'site_visits',
  {
    /** SV-2042 */
    id: varchar('id', { length: 16 }).primaryKey(),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references(() => leads.id),
    listingId: varchar('listing_id', { length: 16 }).references(() => listings.id),
    projectId: varchar('project_id', { length: 32 }).references(() => projects.id),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    agentId: uuid('agent_id').references(() => users.id, { onDelete: 'set null' }),
    at: dt('at').notNull(),
    durationMinutes: smallint('duration_minutes', { unsigned: true }).notNull().default(60),
    type: mysqlEnum('type', VISIT_TYPES).notNull(),
    videoChannel: varchar('video_channel', { length: 32 }),
    status: mysqlEnum('status', VISIT_STATUSES).notNull().default('scheduled'),
    /** What happened (completed), why it was cancelled, or the no-show note. */
    outcome: varchar('outcome', { length: 255 }),
    notes: text('notes'),
    /** The visitor's IANA time zone (the Diaspora booker's "Where are you?"), to show their local time. */
    timeZone: varchar('time_zone', { length: 64 }),
    /** The staff member who booked it; null = a website booking. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    index('site_visits_at_idx').on(t.at),
    index('site_visits_agent_idx').on(t.agentId, t.at),
    index('site_visits_lead_idx').on(t.leadId, t.at),
  ],
);

/**
 * The agent's reminders before a visit (POST /api/cron/visit-reminders): one per visit, window and visit time, so a
 * run never sends one twice and a rescheduled visit is reminded again.
 */
export const visitReminders = mysqlTable(
  'visit_reminders',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    visitId: varchar('visit_id', { length: 16 })
      .notNull()
      .references(() => siteVisits.id, { onDelete: 'cascade' }),
    kind: mysqlEnum('kind', ['24h', '2h']).notNull(),
    /** The visit's time the reminder was for. */
    visitAt: dt('visit_at').notNull(),
    agentId: uuid('agent_id').references(() => users.id, { onDelete: 'set null' }),
    sentAt: dt('sent_at').notNull(),
  },
  (t) => [uniqueIndex('visit_reminders_once_uq').on(t.visitId, t.kind, t.visitAt)],
);

export const meetings = mysqlTable(
  'meetings',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    topic: varchar('topic', { length: 120 }).notNull(),
    type: mysqlEnum('type', ['sales_gallery', 'video']).notNull(),
    at: dt('at'),
    timeZone: varchar('time_zone', { length: 64 }),
    advisorUserId: uuid('advisor_user_id').references(() => users.id, { onDelete: 'set null' }),
    advisorTeamId: varchar('advisor_team_id', { length: 32 }).references(() => teams.id, { onDelete: 'set null' }),
    status: mysqlEnum('status', MEETING_STATUSES).notNull().default('requested'),
    /** The request on the Follow-ups & visits calendar: its time, status and advisor follow the visit's. */
    visitId: varchar('visit_id', { length: 16 }).references(() => siteVisits.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [index('meetings_at_idx').on(t.at)],
);

/**
 * Past expires_at the row stays 'active' (the unit stays Reserved) and shows "expired: awaiting decision";
 * a manager either extends it, or confirms expiry → status 'expired' and the unit becomes Available.
 */
export const reservations = mysqlTable(
  'reservations',
  {
    /** RS-0001 */
    id: varchar('id', { length: 16 }).primaryKey(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    leadId: varchar('lead_id', { length: 16 })
      .notNull()
      .references(() => leads.id),
    agentId: uuid('agent_id').references(() => users.id, { onDelete: 'set null' }),
    startsAt: dt('starts_at').notNull(),
    expiresAt: dt('expires_at').notNull(),
    status: mysqlEnum('status', RESERVATION_STATUSES).notNull().default('active'),
    notes: text('notes'),
    expiryNotifiedAt: dt('expiry_notified_at'),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: dt('closed_at'),
    closeReason: varchar('close_reason', { length: 255 }),
    /** unit_id while active, else NULL: the UNIQUE index allows one active reservation per unit. */
    activeUnitId: uuid('active_unit_id').generatedAlwaysAs(
      sql`(case when \`status\` = 'active' then \`unit_id\` end)`,
      { mode: 'virtual' },
    ),
    ...timestamps(),
  },
  (t) => [
    check('reservations_expiry_after_start', sql`${t.expiresAt} > ${t.startsAt}`),
    uniqueIndex('reservations_one_active_per_unit_uq').on(t.activeUnitId),
    index('reservations_status_expiry_idx').on(t.status, t.expiresAt),
  ],
);

/** Feeds the Sales report, the Sales KPI and pipeline value (Req §7, §11). One live (not voided) sale per unit. */
export const sales = mysqlTable(
  'sales',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    leadId: varchar('lead_id', { length: 16 }).references(() => leads.id),
    agentId: uuid('agent_id').references(() => users.id, { onDelete: 'set null' }),
    reservationId: varchar('reservation_id', { length: 16 }).references(() => reservations.id),
    soldAt: dt('sold_at').notNull(),
    priceEtb: bigint('price_etb', { mode: 'number', unsigned: true }),
    voidedAt: dt('voided_at'),
    voidReason: varchar('void_reason', { length: 255 }),
    /** unit_id while not voided, else NULL: the UNIQUE index allows one live sale per unit. */
    liveUnitId: uuid('live_unit_id').generatedAlwaysAs(sql`(case when \`voided_at\` is null then \`unit_id\` end)`, {
      mode: 'virtual',
    }),
    ...timestamps(),
  },
  (t) => [uniqueIndex('sales_one_live_per_unit_uq').on(t.liveUnitId), index('sales_sold_at_idx').on(t.soldAt)],
);

/**
 * Conditions are combined with AND unless `match: 'any'`; a condition with no keys matches every lead.
 * Evaluated by src/server/leads/routing.ts.
 */
export type RoutingCondition = {
  /** Capture form keys (src/lib/capture-forms.ts). */
  forms?: string[];
  /** Forms this rule never applies to, whatever else matches. */
  exceptForms?: string[];
  /** Submitted from this page or below it, in any locale ('/diaspora' matches '/am/diaspora?x=1'). */
  page?: string;
  /** Phone country code outside this prefix (e.g. '+251' = outside Ethiopia). */
  phoneOutside?: string;
  projectId?: string;
  /** The lead's project is in one of these statuses. */
  projectStatuses?: ProjectStatus[];
  /** The form's `topic` field is one of these (About → Book a meeting). */
  topics?: string[];
  match?: 'all' | 'any';
};
export type RoutingAction = {
  mode: 'round_robin' | 'fixed' | 'nurture';
  teamId?: string;
  /** Use the sales team of the lead's project. */
  teamFromProject?: boolean;
  userId?: string;
};

/** Ordered; the first enabled match wins (HANDOFF §9 "Routing rules shown in the Leads inbox"). */
export const routingRules = mysqlTable('routing_rules', {
  id: int('id').autoincrement().primaryKey(),
  sort: smallint('sort').notNull().default(0),
  name: varchar('name', { length: 160 }).notNull(),
  /** The line under the name in the Leads inbox's routing rules ("Phone country code outside Ethiopia, or …"). */
  description: varchar('description', { length: 255 }),
  enabled: boolean('enabled').notNull().default(true),
  condition: json('condition').$type<RoutingCondition>().notNull(),
  action: json('action').$type<RoutingAction>().notNull(),
  ...timestamps(),
});
