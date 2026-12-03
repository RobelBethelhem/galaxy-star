// The audit log (Req §10): one helper writes every event, with who, what, which record, before/after and when.
// `audit_events` is append-only: MySQL triggers reject UPDATE and DELETE (drizzle/0001_views_triggers.sql).
//
//   await audit(tx, { actorId: user.actor.id, action: 'lead.stage_changed', entity: 'lead', entityId: lead.id,
//                     before: { stage: 'new' }, after: { stage: 'contacted' }, ip })
//
// Write it inside the same transaction as the change it records. No `server-only`: scripts (create-admin) use it too.
import { and, count, desc, eq, gte, inArray, like, lt, or, sql, type SQL } from 'drizzle-orm';
import * as t from './db/schema';
import type { DbOrTx } from './db/types';

/**
 * Every action the CRM records, with its group in the CrmReports audit filter ("Assignments", "Status",
 * "Reservations", "Users & exports"). Add new actions here.
 */
export const AUDIT_ACTIONS = {
  // Users and access (Phase 2)
  'user.created': 'user', // pnpm create-admin
  'user.invited': 'user',
  'user.invite_resent': 'user',
  'user.invite_accepted': 'user',
  'user.role_changed': 'user',
  'user.teams_changed': 'user',
  'user.deactivated': 'user',
  'user.reactivated': 'user',
  'user.two_factor_enabled': 'user',
  'user.two_factor_reset': 'user',
  'user.password_reset': 'user',
  'auth.signed_in': 'user',
  'auth.sign_in_failed': 'user',
  'auth.locked_out': 'user',
  'view_as.started': 'user',
  'view_as.ended': 'user',
  'report.exported': 'user',
  // Leads (the intake writes lead.assigned; the CRM screens the rest)
  'lead.created': 'assign', // staff-created ("New lead" in the Leads inbox)
  'lead.assigned': 'assign',
  'lead.escalated': 'assign',
  'lead.merged': 'assign',
  'routing_rule.changed': 'assign', // the Leads inbox's routing-rule switches (and the SLA / acknowledgement ones)
  'lead.stage_changed': 'status',
  'lead.qualified': 'status',
  'lead.reopened': 'status',
  // The customer profile's work on a lead (CrmLead): logged calls, WhatsApp, email and notes, priority, follow-ups
  'lead.activity_logged': 'status',
  'lead.priority_changed': 'status',
  'task.created': 'status',
  'task.completed': 'status',
  'task.reopened': 'status',
  'task.rescheduled': 'status',
  // Insights & newsroom (CrmContent; src/server/content/manage.ts): on the article (entity 'article', `after.title`),
  // in the inventory's group with the other website content. Uploads are `media.uploaded` (`after.articleId`).
  'article.created': 'res', // "+ New article": a draft
  'article.updated': 'res', // "Save draft" / "Save & schedule" / "Publish changes": the fields that changed
  'article.featured_changed': 'res', // "Featured on the Insights page" (`after.replaced`: the previous featured)
  'article.status_changed': 'res', // draft ↔ in review ↔ scheduled, or a new publication time
  'article.published': 'res', // published by a person, or by the system at its scheduled time
  'article.unpublished': 'res', // taken off the Insights page
  'brief.scheduled': 'res', // "Schedule the brief" (entity 'newsletter_issue', `after.name` its subject)
  'brief.sent': 'res', // the monthly brief emailed to the subscribers, by the system at its time
  // A person's data (docs/lead-attribution.md §8): export and erasure, with their visitors, touchpoints and events
  'lead.data_exported': 'user',
  'lead.erased': 'user',
  // Follow-ups & visits (CrmSchedule; the website's bookings write visit.requested, by the system)
  'visit.requested': 'status',
  'visit.created': 'status',
  'visit.status_changed': 'status',
  'visit.rescheduled': 'status',
  'visit.reassigned': 'assign',
  'visit.reminder_sent': 'status',
  // Units & reservations (CrmInventory; src/server/inventory/*). Every one is recorded on the unit (entity 'unit').
  'reservation.created': 'res',
  'reservation.extended': 'res',
  'reservation.released': 'res',
  'reservation.expired': 'res',
  'reservation.completed': 'res',
  'unit.status_changed': 'res',
  'unit.sold': 'res',
  'unit.unsold': 'res',
  'unit.created': 'res', // "Add unit": the CSV upload and the generator
  'unit.visibility_changed': 'res', // the "On website" switch, and Website listings' publish switch (the same flag)
  'unit.price_changed': 'res', // Website listings' price (src/server/inventory/catalogue.ts)
  'unit.size_changed': 'res',
  // Website listings (CrmListings; src/server/listings/*): on the listing (entity 'listing'), in the inventory's group.
  'listing.created': 'res', // "+ New listing": a draft for a unit without one
  'listing.deleted': 'res', // "Delete listing": a listing nothing has happened in
  'listing.updated': 'res', // "Publish changes": the fields that changed
  'listing.featured_changed': 'res', // the star ("Featured on Home")
  'listing.photos_changed': 'res', // photos added, removed, reordered, a new cover, alt text
  'floor_plan.changed': 'res', // a plan added from a layout, room labels, the plan file (entity 'floor_plan')
  'media.uploaded': 'res', // a photo or plan file written to the media volume (entity 'media')
  // Home & pages (CrmWebsite; src/server/website/publish.ts): "Publish N changes" (entity 'page', the page key).
  'page.published': 'res',
  'contact_details.changed': 'res', // "WhatsApp & phone numbers" (entity 'site_setting', key 'contact')
  'social_links.changed': 'res', // "Footer & social links" (entity 'site_setting', key 'social')
  'media.described': 'res', // a library photo's description (alt text) changed (entity 'media')
  // Currencies & rates (src/server/rates/rates.ts): a day's rate of a currency (entity 'exchange_rate', "USD 2026-11-12")
  // and the currencies the website offers (entity 'site_setting', key 'currencies').
  // Sites & locations (src/server/sites/sites.ts): a site added, renamed or moved on the map; removed (entity 'site').
  'site.saved': 'res',
  'site.removed': 'res',
  'exchange_rate.set': 'res',
  'currency.offered': 'res',
  // A card group of the website published from Home & pages (entity 'content_list', its key; src/server/website/lists.ts).
  'content_list.changed': 'res',
  'page_text.changed': 'res', // "Page text": the website's wording (entity 'site_setting', key 'copy')
  // Projects (CrmProjects; src/server/projects/*): on the project (entity 'project', `after.name` its name), its unit
  // types and site updates, in the inventory's group.
  'project.created': 'res', // "+ New project": a draft, hidden until published
  'project.deleted': 'res', // "Delete project": a project nothing had happened in (`before`: what it was)
  'project.updated': 'res', // "Publish changes": the overview's fields that changed
  'project.status_changed': 'res', // Under construction → Ready to move…
  'project.visibility_changed': 'res', // "Published on the Projects page" on or off
  'project.plan_changed': 'res', // the payment plan (always 100%)
  'project.progress_changed': 'res', // the construction slider and the floors built
  'project.milestones_changed': 'res', // milestones added, changed, reordered, completed or removed
  'project.photos_changed': 'res', // the photos: added, removed, reordered, a new cover, alt text
  'project.list_messaged': 'res', // "Send launch invitation" / "Message waitlist"
  'unit_type.price_changed': 'res', // "From (ETB M)": the unit type's list price (entity 'unit_type')
  'unit_type.created': 'res', // "+ Add unit type"
  'site_update.posted': 'res', // "Post update" (entity 'site_update')
  'site_update.followers_notified': 'res', // the follower emails, once per update
  // Lead capture & campaigns (CrmLeadGen; src/server/lead-gen/*), in the assignment group with the routing switches.
  'capture_form.changed': 'assign', // a capture point's on/off switch (entity 'capture_form', the form key)
  'campaign.created': 'assign', // "New campaign" (entity 'campaign', `after.name`)
  'campaign.updated': 'assign',
  'campaign.spend_changed': 'assign', // one month's spend, entered by hand
  'tracked_link.created': 'assign', // "Save to campaign": a /go/<code> link (entity 'tracked_link', `after.code`)
  'tracked_link.updated': 'assign', // destination or placement
  'tracked_link.archived': 'assign',
  'tracked_link.restored': 'assign',
  // Menu, about & careers (CrmCompany; src/server/company/manage.ts): the website's menu and company content, in the
  // inventory's group with the other website content; an application's stage in the status group.
  'menu_item.changed': 'res', // "Publish changes": a top-menu item's label, order, visibility, links or photo card
  'company_setting.changed': 'res', // the quick links, About's figures, timeline or leadership (entity 'site_setting')
  'job_role.changed': 'res', // a role's "On the site" switch
  'job_role.created': 'res', // "+ Add role", published
  'application.stage_changed': 'status', // "Move to …" (entity 'application')
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export type AuditKind = (typeof AUDIT_ACTIONS)[AuditAction];
export const AUDIT_KINDS = ['assign', 'status', 'res', 'user'] as const satisfies readonly AuditKind[];

export type AuditEvent = {
  /** The signed-in person (for "View as", the real user, never the viewed one); null = the system. */
  actorId: string | null;
  action: AuditAction;
  /** The record's type: 'user', 'lead', 'unit', 'reservation', 'report', 'auth'… */
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  at?: Date;
};

/** Writes the event; answers its ID (the per-unit trail shows a new entry at once, keyed by it). */
export async function audit(db: DbOrTx, event: AuditEvent): Promise<number> {
  if (!(event.action in AUDIT_ACTIONS)) throw new Error(`audit: unknown action "${event.action}"`);
  const [row] = await db
    .insert(t.auditEvents)
    .values({
      at: event.at ?? new Date(),
      userId: event.actorId,
      action: event.action,
      entity: event.entity.slice(0, 32),
      entityId: event.entityId.slice(0, 64),
      before: event.before ?? null,
      after: event.after ?? null,
      ip: event.ip?.slice(0, 45) ?? null,
    })
    .$returningId();
  return row!.id;
}

export const auditKind = (action: string): AuditKind | 'other' =>
  (AUDIT_ACTIONS as Record<string, AuditKind>)[action] ?? 'other';

export type AuditFilter = {
  /** One filter group of the CrmReports audit log. */
  kind?: AuditKind;
  entity?: string;
  entityId?: string;
  /**
   * Words in the record, the action, the person who did it, the person a user event is about (name or email) or the
   * before/after values.
   */
  search?: string;
  /** From this instant (inclusive) to that one (exclusive). */
  from?: Date;
  to?: Date;
  beforeId?: number;
};

const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function auditWhere(f: AuditFilter): SQL | undefined {
  const where: (SQL | undefined)[] = [];
  if (f.kind) {
    const actions = Object.entries(AUDIT_ACTIONS)
      .filter(([, k]) => k === f.kind)
      .map(([a]) => a);
    where.push(inArray(t.auditEvents.action, actions));
  }
  if (f.entity) where.push(eq(t.auditEvents.entity, f.entity));
  if (f.entityId) where.push(eq(t.auditEvents.entityId, f.entityId));
  if (f.beforeId) where.push(lt(t.auditEvents.id, f.beforeId));
  if (f.from) where.push(gte(t.auditEvents.at, f.from));
  if (f.to) where.push(lt(t.auditEvents.at, f.to));
  const words = (f.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  for (const word of words) {
    const w = likeText(word);
    where.push(
      or(
        like(t.auditEvents.entityId, w),
        like(t.auditEvents.action, w),
        like(t.users.name, w),
        sql`cast(${t.auditEvents.after} as char) like ${w}`,
        sql`cast(${t.auditEvents.before} as char) like ${w}`,
        sql`(${t.auditEvents.entity} = 'user' and ${t.auditEvents.entityId} in (select su.id from users su where su.name like ${w} or su.email like ${w}))`,
      ),
    );
  }
  return and(...where);
}

/** How many events match (the viewer's "of 214"). */
export async function countAuditEvents(db: DbOrTx, filter: AuditFilter = {}): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(t.auditEvents)
    .leftJoin(t.users, eq(t.users.id, t.auditEvents.userId))
    .where(auditWhere(filter));
  return Number(row?.n ?? 0);
}

/** The audit log viewer's query (CrmReports): newest first, filtered, paged by id (`beforeId`) or by `offset`. */
export async function listAuditEvents(
  db: DbOrTx,
  { limit = 50, offset = 0, ...filter }: AuditFilter & { limit?: number; offset?: number } = {},
) {
  return db
    .select({
      id: t.auditEvents.id,
      at: t.auditEvents.at,
      action: t.auditEvents.action,
      entity: t.auditEvents.entity,
      entityId: t.auditEvents.entityId,
      before: t.auditEvents.before,
      after: t.auditEvents.after,
      userId: t.auditEvents.userId,
      userName: t.users.name,
      ip: t.auditEvents.ip,
    })
    .from(t.auditEvents)
    .leftJoin(t.users, eq(t.users.id, t.auditEvents.userId))
    .where(auditWhere(filter))
    .orderBy(desc(t.auditEvents.id))
    .limit(Math.min(Math.max(limit, 1), 10_000))
    .offset(Math.max(offset, 0));
}
