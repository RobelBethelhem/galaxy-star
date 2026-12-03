// A person's data (docs/lead-attribution.md §8; Ethiopia's Personal Data Protection Proclamation, the GDPR for diaspora
// visitors in the EU): everything stored about the person behind a lead, exported as JSON or erased. "The person" is
// the lead and every lead linked to it as a duplicate or merged record, with their website visitors, touchpoints and
// journey events, saved searches, meetings, notes and newsletter subscription.
//
// Erasure deletes the leads outright; a lead the business must keep (a reservation, sale or site visit points at it)
// is anonymised instead (contact details, form data, journey and notes removed; the sale's figures stay). Both are
// Super Admin only (`leads.personal_data`) and audited without personal data. No screen has a button for them yet.
import 'server-only';
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';

type Refused = { ok: false; status: 403 | 404; error: string };
const FORBIDDEN: Refused = { ok: false, status: 403, error: 'forbidden' };
const NOT_FOUND: Refused = { ok: false, status: 404, error: 'not_found' };

/** The lead and every lead linked to it (duplicate_of and merged_into, both ways), at most 100. */
export async function personLeadIds(db: DbOrTx, id: string): Promise<string[]> {
  const seen = new Set<string>();
  let frontier = [id];
  while (frontier.length && seen.size < 100) {
    const rows = await db
      .select({ id: t.leads.id, duplicateOf: t.leads.duplicateOf, mergedInto: t.leads.mergedInto })
      .from(t.leads)
      .where(
        or(
          inArray(t.leads.id, frontier),
          inArray(t.leads.duplicateOf, frontier),
          inArray(t.leads.mergedInto, frontier),
        ),
      );
    const next = new Set<string>();
    for (const r of rows) {
      for (const x of [r.id, r.duplicateOf, r.mergedInto]) if (x && !seen.has(x)) next.add(x);
    }
    for (const x of frontier) seen.add(x);
    frontier = [...next].filter((x) => !seen.has(x));
  }
  const exist = seen.size
    ? await db
        .select({ id: t.leads.id })
        .from(t.leads)
        .where(inArray(t.leads.id, [...seen]))
    : [];
  return exist.map((r) => r.id).sort();
}

/** Website visitors of these leads: their own, the ones their touchpoints and events came from, and linked ones. */
async function visitorIdsOf(db: DbOrTx, leadIds: string[]): Promise<string[]> {
  if (!leadIds.length) return [];
  const [own, tps, evs, linked] = await Promise.all([
    db
      .select({ v: t.leads.visitorId })
      .from(t.leads)
      .where(and(inArray(t.leads.id, leadIds), isNotNull(t.leads.visitorId))),
    db.selectDistinct({ v: t.touchpoints.visitorId }).from(t.touchpoints).where(inArray(t.touchpoints.leadId, leadIds)),
    db
      .selectDistinct({ v: t.visitorEvents.visitorId })
      .from(t.visitorEvents)
      .where(inArray(t.visitorEvents.leadId, leadIds)),
    db.select({ v: t.visitors.id }).from(t.visitors).where(inArray(t.visitors.leadId, leadIds)),
  ]);
  return [...new Set([...own, ...tps, ...evs, ...linked].map((r) => r.v).filter((v): v is string => !!v))].sort();
}

/** Newsletter subscriptions under the person's email or phone number. */
async function contactsOf(db: DbOrTx, leadIds: string[]): Promise<string[]> {
  const rows = await db
    .select({ email: t.leads.email, phone: t.leads.phoneE164 })
    .from(t.leads)
    .where(inArray(t.leads.id, leadIds));
  return [...new Set(rows.flatMap((r) => [r.email, r.phone]).filter((c): c is string => !!c))];
}

export type PersonalData = {
  exportedAt: string;
  leadIds: string[];
  leads: (typeof t.leads.$inferSelect)[];
  activities: (typeof t.leadActivities.$inferSelect)[];
  tasks: (typeof t.tasks.$inferSelect)[];
  meetings: (typeof t.meetings.$inferSelect)[];
  siteVisits: (typeof t.siteVisits.$inferSelect)[];
  reservations: (typeof t.reservations.$inferSelect)[];
  sales: (typeof t.sales.$inferSelect)[];
  savedSearches: (typeof t.savedSearches.$inferSelect)[];
  subscribers: (typeof t.subscribers.$inferSelect)[];
  visitors: (typeof t.visitors.$inferSelect)[];
  touchpoints: (typeof t.touchpoints.$inferSelect)[];
  visitorEvents: (typeof t.visitorEvents.$inferSelect)[];
};

/** Everything stored about the person behind `id`, as JSON-ready rows. Audited (`lead.data_exported`). */
export async function exportPersonalData(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<{ ok: true; data: PersonalData } | Refused> {
  if (!can(user, 'leads.personal_data')) return FORBIDDEN;
  const leadIds = await personLeadIds(db, id);
  if (!leadIds.length) return NOT_FOUND;
  const visitorIds = await visitorIdsOf(db, leadIds);
  const contacts = await contactsOf(db, leadIds);
  const byLead = <T extends { leadId: unknown }>(table: T) => inArray(table.leadId as never, leadIds);
  const [leads, activities, tasks, meetings, siteVisits, reservations, sales, savedSearches, subscribers] =
    await Promise.all([
      db.select().from(t.leads).where(inArray(t.leads.id, leadIds)),
      db.select().from(t.leadActivities).where(byLead(t.leadActivities)),
      db.select().from(t.tasks).where(byLead(t.tasks)),
      db.select().from(t.meetings).where(byLead(t.meetings)),
      db.select().from(t.siteVisits).where(byLead(t.siteVisits)),
      db.select().from(t.reservations).where(byLead(t.reservations)),
      db.select().from(t.sales).where(byLead(t.sales)),
      db.select().from(t.savedSearches).where(byLead(t.savedSearches)),
      contacts.length ? db.select().from(t.subscribers).where(inArray(t.subscribers.contact, contacts)) : [],
    ]);
  const [visitors, touchpoints, visitorEvents] = await Promise.all([
    visitorIds.length ? db.select().from(t.visitors).where(inArray(t.visitors.id, visitorIds)) : [],
    db
      .select()
      .from(t.touchpoints)
      .where(
        visitorIds.length
          ? or(inArray(t.touchpoints.leadId, leadIds), inArray(t.touchpoints.visitorId, visitorIds))
          : inArray(t.touchpoints.leadId, leadIds),
      ),
    db
      .select()
      .from(t.visitorEvents)
      .where(
        visitorIds.length
          ? or(inArray(t.visitorEvents.leadId, leadIds), inArray(t.visitorEvents.visitorId, visitorIds))
          : inArray(t.visitorEvents.leadId, leadIds),
      ),
  ]);
  await audit(db, {
    actorId: user.actor.id,
    action: 'lead.data_exported',
    entity: 'lead',
    entityId: id,
    after: { leads: leadIds, visitors: visitors.length, touchpoints: touchpoints.length, events: visitorEvents.length },
    ip: user.ip,
    at: now,
  });
  return {
    ok: true,
    data: {
      exportedAt: now.toISOString(),
      leadIds,
      leads,
      activities,
      tasks,
      meetings,
      siteVisits,
      reservations,
      sales,
      savedSearches,
      subscribers,
      visitors,
      touchpoints,
      visitorEvents,
    },
  };
}

export type ErasureSummary = {
  leadIds: string[];
  deleted: string[];
  anonymised: string[];
  visitors: number;
  touchpoints: number;
  events: number;
};

const affected = (r: unknown) => Number((r as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);

/** Erases the person behind `id` (see the top of this file). Audited (`lead.erased`), without personal data. */
export async function erasePersonalData(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<{ ok: true; summary: ErasureSummary } | Refused> {
  if (!can(user, 'leads.personal_data')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const leadIds = await personLeadIds(tx, id);
    if (!leadIds.length) return NOT_FOUND;
    const visitorIds = await visitorIdsOf(tx, leadIds);
    const contacts = await contactsOf(tx, leadIds);

    // Website history first: journey events, touchpoints, visitors.
    const events = affected(
      await tx
        .delete(t.visitorEvents)
        .where(
          visitorIds.length
            ? or(inArray(t.visitorEvents.leadId, leadIds), inArray(t.visitorEvents.visitorId, visitorIds))
            : inArray(t.visitorEvents.leadId, leadIds),
        ),
    );
    await tx
      .update(t.leads)
      .set({ firstTouchpointId: null, conversionTouchpointId: null, visitorId: null })
      .where(inArray(t.leads.id, leadIds));
    const touchpoints = affected(
      await tx
        .delete(t.touchpoints)
        .where(
          visitorIds.length
            ? or(inArray(t.touchpoints.leadId, leadIds), inArray(t.touchpoints.visitorId, visitorIds))
            : inArray(t.touchpoints.leadId, leadIds),
        ),
    );
    const visitors = visitorIds.length
      ? affected(await tx.delete(t.visitors).where(inArray(t.visitors.id, visitorIds)))
      : 0;
    await tx.delete(t.savedSearches).where(inArray(t.savedSearches.leadId, leadIds));
    if (contacts.length) await tx.delete(t.subscribers).where(inArray(t.subscribers.contact, contacts));

    // Leads the business must keep (reservations, sales, site visits point at them) are anonymised; the rest go.
    const [res, sold, visits] = await Promise.all([
      tx
        .selectDistinct({ id: t.reservations.leadId })
        .from(t.reservations)
        .where(inArray(t.reservations.leadId, leadIds)),
      tx.selectDistinct({ id: t.sales.leadId }).from(t.sales).where(inArray(t.sales.leadId, leadIds)),
      tx.selectDistinct({ id: t.siteVisits.leadId }).from(t.siteVisits).where(inArray(t.siteVisits.leadId, leadIds)),
    ]);
    const keep = new Set([...res, ...sold, ...visits].map((r) => r.id).filter((x): x is string => !!x));
    const anonymised = leadIds.filter((x) => keep.has(x));
    const deleted = leadIds.filter((x) => !keep.has(x));
    // Links between the person's own leads would block deleting them one by one.
    await tx.update(t.leads).set({ duplicateOf: null, mergedInto: null }).where(inArray(t.leads.id, leadIds));
    if (anonymised.length) {
      await tx
        .update(t.leads)
        .set({
          name: '[erased]',
          phone: null,
          phoneE164: null,
          email: null,
          company: null,
          location: null,
          timeZone: null,
          contactPrefs: null,
          formData: null,
          page: null,
          landingPage: null,
          referrer: null,
          utmFirst: null,
          utmLast: null,
          sourceDetail: null,
          journey: null,
          filtersAtSubmit: null,
          comparedListingIds: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(inArray(t.leads.id, anonymised));
      await tx
        .delete(t.leadActivities)
        .where(
          and(
            inArray(t.leadActivities.leadId, anonymised),
            inArray(t.leadActivities.kind, ['note', 'call', 'whatsapp', 'email']),
          ),
        );
      await tx
        .update(t.leadActivities)
        .set({ body: null, meta: null })
        .where(inArray(t.leadActivities.leadId, anonymised));
      await tx.delete(t.meetings).where(inArray(t.meetings.leadId, anonymised));
      await tx.update(t.siteVisits).set({ notes: null }).where(inArray(t.siteVisits.leadId, anonymised));
      await tx.update(t.reservations).set({ notes: null }).where(inArray(t.reservations.leadId, anonymised));
    }
    if (deleted.length) {
      // Activities, tasks, meetings and conversion events go with the lead (ON DELETE CASCADE).
      await tx.update(t.leads).set({ duplicateOf: null }).where(inArray(t.leads.duplicateOf, deleted));
      await tx.update(t.leads).set({ mergedInto: null }).where(inArray(t.leads.mergedInto, deleted));
      await tx.delete(t.leads).where(inArray(t.leads.id, deleted));
    }
    const summary: ErasureSummary = { leadIds, deleted, anonymised, visitors, touchpoints, events };
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.erased',
      entity: 'lead',
      entityId: id,
      after: summary,
      ip: user.ip,
      at: now,
    });
    return { ok: true, summary };
  });
}

/** Leads whose visitor ID is this one (exported for the tests). */
export const leadsOfVisitor = (db: DbOrTx, visitorId: string) =>
  db.select({ id: t.leads.id }).from(t.leads).where(eq(t.leads.visitorId, visitorId));
