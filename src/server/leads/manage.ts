// What staff do in the Leads inbox (design/CrmLeads.dc.html; plan Phase 2): assign (with the suggestion), log the
// first contact, qualify into the pipeline, merge duplicates, add notes and a next step, switch routing rules, add a
// lead by hand ("New lead", with the required "How did they hear about us?") and export the list. Each one checks the
// permission (and, for "Own records", that the lead is theirs), writes in one transaction with its audit event
// (src/server/audit.ts), bumps the lead's `updated_at` and answers with the message the screen shows.
//
// The route handlers (src/server/crm/leads-api.ts) call these; so do the tests.
import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import type { InboxQuery } from '@/lib/crm/leads-query';
import {
  HEARD_OPTIONS,
  NEW_LEAD_MSG,
  NEXT_STEPS,
  type HeardKey,
  type LeadPatch,
  type NextStep,
} from '@/lib/crm/leads-view';
import type { TimelineItem } from '@/lib/crm/lead-profile';
import { addisAt, dueText, durationText } from '@/lib/crm/time';
import { earliestTouchpoint } from '@/server/attribution/lead';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone, scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx, Tx } from '@/server/db/types';
import { notify } from '@/server/notifications';
import { csvCell, csvText } from '@/server/reports/csv';
import { nextId } from './db';
import { logActivityRow } from './feed';
import {
  enabledRules,
  findLead,
  interestOf,
  listLeads,
  ownerLabel,
  shortName,
  statusPill,
  suggestOwner,
  type LeadRecord,
} from './inbox';
import { activeUsers, findDuplicate, recordAssignment, teamMemberIds } from './intake';
import { countryName, normalizePhone } from './phone';
import { routeLead, type Assignment } from './routing';
import { slaSettings, slaView } from './sla';

export type Done = { ok: true; message: string; id?: string; patch?: LeadPatch; events?: TimelineItem[] };
export type Refused = {
  ok: false;
  status: 400 | 403 | 404 | 409;
  error: string;
  message: string;
  errors?: Record<string, string>;
};
export type ActionOutcome = Done | Refused;

export const FORBIDDEN: Refused = {
  ok: false,
  status: 403,
  error: 'forbidden',
  message: 'You don’t have access to do that.',
};
export const NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This lead no longer exists (it may have been merged).',
};
export const invalid = (message: string, errors?: Record<string, string>): Refused => ({
  ok: false,
  status: 400,
  error: 'invalid',
  message,
  ...(errors && { errors }),
});
export const conflict = (error: string, message: string): Refused => ({ ok: false, status: 409, error, message });

const SALES_ROLES = ['sales_manager', 'sales_agent'] as const;
const CLOSED: t.LeadStage[] = ['lost', 'sold'];
/** Pipeline order; a merge keeps the further of the two stages (lost counts as the least far). */
const STAGE_RANK: Record<t.LeadStage, number> = {
  lost: -1,
  new: 0,
  contacted: 1,
  qualified: 2,
  site_visit: 3,
  negotiation: 4,
  reserved: 5,
  sold: 6,
};

/** Locks the lead row for the transaction, then reads it with its joins. Merged and deleted leads are not found. */
export async function lockLead(tx: Tx, id: string): Promise<LeadRecord | null> {
  const [locked] = await tx.select({ id: t.leads.id }).from(t.leads).where(eq(t.leads.id, id)).for('update');
  return locked ? findLead(tx, id) : null;
}

export const touch = (tx: Tx, id: string, now: Date) =>
  tx.update(t.leads).set({ updatedAt: now }).where(eq(t.leads.id, id));

async function isMember(tx: Tx, teamId: string, userId: string): Promise<boolean> {
  const [m] = await tx
    .select({ u: t.teamMembers.userId })
    .from(t.teamMembers)
    .where(and(eq(t.teamMembers.teamId, teamId), eq(t.teamMembers.userId, userId)));
  return !!m;
}

async function names(tx: DbOrTx, userId: string | null, teamId: string | null) {
  const [u] = userId ? await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, userId)) : [];
  const [tm] = teamId ? await tx.select({ name: t.teams.name }).from(t.teams).where(eq(t.teams.id, teamId)) : [];
  return { user: u?.name ?? null, team: tm?.name ?? null };
}

/** Notifies the new owner (or the desk's members) that a lead is theirs. Not the person who did it. */
async function notifyOwner(
  tx: Tx,
  actorId: string,
  lead: { id: string; name: string },
  userId: string | null,
  teamId: string | null,
) {
  const to = userId ? [userId] : teamId ? await teamMemberIds(tx, teamId) : [];
  await notify(tx, {
    userIds: to.filter((id) => id !== actorId),
    kind: 'lead.assigned',
    title: `${lead.id}${lead.name ? ` · ${lead.name}` : ''} is now yours`,
    href: `/admin/leads?lead=${lead.id}`,
  });
}

/**
 * A lead's visit requests still without an agent (booked on the website before the lead had an owner) go with the lead
 * to its new owner, so they are on that agent's calendar (Follow-ups & visits). Answers how many.
 */
async function handOverVisits(tx: Tx, user: CrmUser, leadId: string, userId: string, now: Date): Promise<number> {
  const open = await tx
    .select({ id: t.siteVisits.id })
    .from(t.siteVisits)
    .where(
      and(
        eq(t.siteVisits.leadId, leadId),
        isNull(t.siteVisits.agentId),
        inArray(t.siteVisits.status, ['scheduled', 'confirmed']),
      ),
    )
    .for('update');
  for (const v of open) {
    await tx.update(t.siteVisits).set({ agentId: userId, updatedAt: now }).where(eq(t.siteVisits.id, v.id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'visit.reassigned',
      entity: 'visit',
      entityId: v.id,
      before: { agentId: null },
      after: { agentId: userId, leadId },
      ip: user.ip,
      at: now,
    });
  }
  return open.length;
}

// ── Assign ────────────────────────────────────────────────────────────────────────────────────────────────────

/** `owner`: '' (unassigned) · 'u:<user id>' (a person in sales) · 't:<team id>' (a desk or team). */
export async function assignLead(
  db: Database,
  user: CrmUser,
  id: string,
  owner: string,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'leads.assign')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    let userId: string | null = null;
    let teamId: string | null = null;
    if (owner.startsWith('u:')) {
      const [u] = await tx
        .select({ id: t.users.id })
        .from(t.users)
        .where(and(eq(t.users.id, owner.slice(2)), eq(t.users.active, true), inArray(t.users.role, [...SALES_ROLES])));
      if (!u) return invalid('Choose someone in sales.', { owner: 'Choose someone in sales.' });
      userId = u.id;
      // A person keeps the lead's team when they belong to it (Hana · Bole Sky team); a desk lead leaves the desk.
      teamId = l.assignedTeamId && (await isMember(tx, l.assignedTeamId, u.id)) ? l.assignedTeamId : null;
    } else if (owner.startsWith('t:')) {
      const [tm] = await tx
        .select({ id: t.teams.id })
        .from(t.teams)
        .where(eq(t.teams.id, owner.slice(2)));
      if (!tm) return invalid('Choose a desk or team.', { owner: 'Choose a desk or team.' });
      teamId = tm.id;
    } else if (owner !== '') return invalid('Choose an owner.', { owner: 'Choose an owner.' });

    const n = await names(tx, userId, teamId);
    const label = userId ? shortName(n.user) : (n.team ?? 'Unassigned');
    const patch: LeadPatch = { row: { owner: label }, detail: { ownerVal: owner } };
    if (userId === l.assignedUserId && teamId === l.assignedTeamId) {
      return { ok: true, message: `${id} is already with ${label}`, patch };
    }
    await tx
      .update(t.leads)
      .set({ assignedUserId: userId, assignedTeamId: teamId, updatedAt: now })
      .where(eq(t.leads.id, id));
    const to = [n.user, n.team].filter(Boolean).join(' · ');
    const before = { userId: l.assignedUserId, teamId: l.assignedTeamId };
    const after = { userId, teamId };
    // The timeline names who did it ("by"); the text says who was told (CrmLead: "Assigned to … · agent notified").
    const told = userId ? (userId === user.actor.id ? '' : ' · agent notified') : teamId ? ' · team notified' : '';
    const event = await logActivityRow(
      tx,
      {
        leadId: id,
        kind: 'assignment',
        body: to ? `Assigned to ${to}${told}` : 'Unassigned',
        meta: { before, after },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.assigned',
      entity: 'lead',
      entityId: id,
      before,
      after,
      ip: user.ip,
      at: now,
    });
    if (userId || teamId) await notifyOwner(tx, user.actor.id, l, userId, teamId);
    const visits = userId ? await handOverVisits(tx, user, id, userId, now) : 0;
    const withVisits = visits
      ? ` · ${visits === 1 ? 'the visit request is' : `${visits} visit requests are`} theirs too`
      : '';
    return {
      ok: true,
      message: userId || teamId ? `${id} assigned to ${label} · ${label} notified${withVisits}` : `${id} unassigned`,
      patch,
      events: [event],
    };
  });
}

// ── First contact, qualify ────────────────────────────────────────────────────────────────────────────────────

const closedRefusal = (l: LeadRecord) =>
  conflict('closed', `${l.id} is ${l.stage === 'lost' ? 'lost' : 'sold'}: a Sales Manager can reopen it first.`);

export async function logFirstContact(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const sla = await slaSettings(db);
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    if (CLOSED.includes(l.stage)) return closedRefusal(l);
    const wasWaiting = l.stage === 'new' && !l.firstResponseAt;
    const stage: t.LeadStage = l.stage === 'new' ? 'contacted' : l.stage;
    const firstResponseAt = l.firstResponseAt ?? now;
    await tx.update(t.leads).set({ stage, firstResponseAt, updatedAt: now }).where(eq(t.leads.id, id));
    await tx.insert(t.leadActivities).values({
      leadId: id,
      kind: 'call',
      body: 'First contact logged',
      byUserId: user.actor.id,
      at: now,
    });
    if (stage !== l.stage) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'lead.stage_changed',
        entity: 'lead',
        entityId: id,
        before: { stage: l.stage },
        after: { stage },
        ip: user.ip,
        at: now,
      });
    }
    const nurture = l.teamKind === 'nurture';
    const [statusTxt, pCls] = statusPill(stage, nurture);
    const view = slaView({ stage, createdAt: l.createdAt, firstResponseAt, nurture }, sla, now);
    let message = 'First contact logged';
    if (wasWaiting && sla.enabled && !nurture) {
      const waited = Math.floor((now.getTime() - l.createdAt.getTime()) / 60_000);
      message +=
        waited <= sla.firstResponseMin
          ? ' · SLA met'
          : ` · ${durationText(waited - sla.firstResponseMin)} over the ${sla.firstResponseMin}-minute target`;
    }
    return {
      ok: true,
      message,
      patch: { row: { statusTxt, pCls, sla: view }, detail: { statusTxt, pCls, sla: view, stage } },
    };
  });
}

/** Qualify → pipeline: stage Qualified; an unowned lead goes to the suggested person (or to whoever qualifies it). */
export async function qualifyLead(db: Database, user: CrmUser, id: string, now = new Date()): Promise<ActionOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const sla = await slaSettings(db);
  const rules = await enabledRules(db);
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    if (CLOSED.includes(l.stage)) return closedRefusal(l);
    if (STAGE_RANK[l.stage] >= STAGE_RANK.qualified) {
      return { ok: true, message: `${id} is already in the pipeline (${statusPill(l.stage, false)[0]})` };
    }
    let userId = l.assignedUserId;
    let teamId = l.teamKind === 'nurture' ? null : l.assignedTeamId;
    if (!userId) {
      const s = await suggestOwner(tx, l, rules);
      if (s?.userId && can(user, 'leads.assign')) {
        userId = s.userId;
        teamId = s.teamId ?? teamId;
      } else if ((SALES_ROLES as readonly string[]).includes(user.role)) {
        userId = user.id;
      }
    }
    await tx
      .update(t.leads)
      .set({
        stage: 'qualified',
        firstResponseAt: l.firstResponseAt ?? now,
        assignedUserId: userId,
        assignedTeamId: teamId,
        updatedAt: now,
      })
      .where(eq(t.leads.id, id));
    if (userId && userId !== l.assignedUserId) await handOverVisits(tx, user, id, userId, now);
    await tx.insert(t.leadActivities).values({
      leadId: id,
      kind: 'stage_change',
      body: 'Qualified → pipeline',
      meta: { from: l.stage, to: 'qualified' },
      byUserId: user.actor.id,
      at: now,
    });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.qualified',
      entity: 'lead',
      entityId: id,
      before: { stage: l.stage },
      after: { stage: 'qualified' },
      ip: user.ip,
      at: now,
    });
    let owner = ownerLabel(l);
    if (userId !== l.assignedUserId || teamId !== l.assignedTeamId) {
      const n = await names(tx, userId, teamId);
      owner = userId ? shortName(n.user) : (n.team ?? 'Unassigned');
      const before = { userId: l.assignedUserId, teamId: l.assignedTeamId };
      const after = { userId, teamId };
      await tx.insert(t.leadActivities).values({
        leadId: id,
        kind: 'assignment',
        body: `Assigned to ${[n.user, n.team].filter(Boolean).join(' · ')} on qualifying, by ${user.actor.name}`,
        meta: { before, after },
        byUserId: user.actor.id,
        at: now,
      });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'lead.assigned',
        entity: 'lead',
        entityId: id,
        before,
        after,
        ip: user.ip,
        at: now,
      });
      await notifyOwner(tx, user.actor.id, l, userId, teamId);
    }
    const [statusTxt, pCls] = statusPill('qualified', false);
    const view = slaView(
      { stage: 'qualified', createdAt: l.createdAt, firstResponseAt: now, nurture: false },
      sla,
      now,
    );
    const ownerVal = userId ? `u:${userId}` : teamId ? `t:${teamId}` : '';
    return {
      ok: true,
      message: `${id} moved to the pipeline as Qualified`,
      patch: {
        row: { statusTxt, pCls, sla: view, owner },
        detail: { statusTxt, pCls, sla: view, stage: 'qualified', ownerVal },
      },
    };
  });
}

// ── Merge ─────────────────────────────────────────────────────────────────────────────────────────────────────

type FullLead = typeof t.leads.$inferSelect;

/** Two leads' journeys as one: in time order (steps without a time keep their place), at most 20 steps. */
function mergeJourneys(older: t.LeadJourney | null, newer: t.LeadJourney | null): t.LeadJourney | null {
  if (!older && !newer) return null;
  const events = [...(older?.events ?? []), ...(newer?.events ?? [])];
  const timed = events.every((e) => e.at);
  if (timed) events.sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));
  return {
    visits: (older?.visits ?? 0) + (newer?.visits ?? 0),
    pages: (older?.pages ?? 0) + (newer?.pages ?? 0),
    events: events.length > 20 ? [events[0]!, ...events.slice(-19)] : events,
  };
}

/** The tables whose rows belong to a lead and move with a merge (the person's whole history). */
const LEAD_OWNED = [
  t.touchpoints,
  t.visitorEvents,
  t.leadActivities,
  t.tasks,
  t.meetings,
  t.siteVisits,
  t.reservations,
  t.sales,
  t.savedSearches,
  t.integrationEvents,
] as const;

/**
 * Merges `otherId` into `keepId` (the lead on screen stays; the other is marked merged into it and leaves every
 * list). Touchpoints, journey events, notes and activities, tasks, meetings, visits, reservations and sales move to
 * the kept lead. Its original source becomes the earliest touchpoint of the two (docs/lead-attribution.md §3.4), or,
 * without touchpoints, the older lead's known source; its latest source stays the newest.
 */
export async function mergeLeads(
  db: Database,
  user: CrmUser,
  keepId: string,
  otherId: string,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'leads.merge')) return FORBIDDEN;
  if (keepId === otherId) return invalid('Choose another record to merge with.');
  return db.transaction(async (tx) => {
    // Lock both rows in a fixed order (no deadlock between two people merging the same pair).
    await tx
      .select({ id: t.leads.id })
      .from(t.leads)
      .where(inArray(t.leads.id, [keepId, otherId]))
      .orderBy(asc(t.leads.id))
      .for('update');
    const rows = await tx
      .select()
      .from(t.leads)
      .where(and(inArray(t.leads.id, [keepId, otherId])));
    const K = rows.find((r) => r.id === keepId && !r.mergedInto && !r.deletedAt);
    const O = rows.find((r) => r.id === otherId && !r.mergedInto && !r.deletedAt);
    if (!K || !O) return NOT_FOUND;
    const related =
      K.duplicateOf === O.id ||
      O.duplicateOf === K.id ||
      (!!K.phoneE164 && K.phoneE164 === O.phoneE164) ||
      (!!K.email && K.email === O.email) ||
      (!!K.phone && K.phone === O.phone);
    if (!related) return conflict('not_duplicates', `${O.id} is not a duplicate of ${K.id}.`);

    // The original source: the earliest touchpoint of the two leads, else the older lead's (when it is known).
    const tps = await tx
      .select()
      .from(t.touchpoints)
      .where(inArray(t.touchpoints.leadId, [K.id, O.id]));
    const first = earliestTouchpoint(tps);
    const older = O.createdAt < K.createdAt ? O : K;
    const newer = older === O ? K : O;
    const known = (l: FullLead) => l.source !== 'other' || !!l.sourceDetail;
    const origin: Partial<FullLead> = first
      ? {
          source: first.source,
          channel: first.channel,
          campaign: first.campaign,
          sourceDetail: first.sourceDetail,
          firstTouchpointId: first.id,
          utmFirst: first.utmRaw ?? null,
          landingPage: first.landingPage,
        }
      : known(older)
        ? {
            source: older.source,
            channel: older.channel,
            campaign: older.campaign,
            sourceDetail: older.sourceDetail,
            firstTouchpointId: older.firstTouchpointId,
            utmFirst: older.utmFirst,
            landingPage: older.landingPage,
            referrer: older.referrer,
          }
        : {};

    for (const table of LEAD_OWNED) {
      await tx.update(table).set({ leadId: K.id }).where(eq(table.leadId, O.id));
    }
    // conversion_events is unique per (lead, platform, event): keep the kept lead's own where both have one.
    await tx.execute(sql`update ignore ${t.conversionEvents} set lead_id = ${K.id} where lead_id = ${O.id}`);
    await tx.delete(t.conversionEvents).where(eq(t.conversionEvents.leadId, O.id));
    await tx.update(t.visitors).set({ leadId: K.id }).where(eq(t.visitors.leadId, O.id));
    await tx
      .update(t.leads)
      .set({ duplicateOf: K.id })
      .where(and(eq(t.leads.duplicateOf, O.id), sql`${t.leads.id} <> ${K.id}`));
    await tx.update(t.leads).set({ mergedInto: K.id }).where(eq(t.leads.mergedInto, O.id));

    const stage = STAGE_RANK[O.stage] > STAGE_RANK[K.stage] ? O.stage : K.stage;
    const firstResponse = [K.firstResponseAt, O.firstResponseAt].filter((d): d is Date => !!d);
    await tx
      .update(t.leads)
      .set({
        ...origin,
        // The latest source is the newer record's.
        latestSource: newer.latestSource ?? newer.source,
        latestChannel: newer.latestChannel ?? newer.channel,
        latestCampaign: newer.latestCampaign ?? newer.campaign,
        conversionTouchpointId: newer.conversionTouchpointId ?? older.conversionTouchpointId,
        utmLast: newer.utmLast ?? older.utmLast,
        visitorId: K.visitorId ?? O.visitorId,
        journey: mergeJourneys(older.journey, newer.journey),
        name: K.name || O.name,
        phone: K.phone ?? O.phone,
        phoneE164: K.phoneE164 ?? O.phoneE164,
        email: K.email ?? O.email,
        company: K.company ?? O.company,
        country: K.country ?? O.country,
        location: K.location ?? O.location,
        timeZone: K.timeZone ?? O.timeZone,
        language: K.language ?? O.language,
        budgetMinEtb: K.budgetMinEtb ?? O.budgetMinEtb,
        budgetMaxEtb: K.budgetMaxEtb ?? O.budgetMaxEtb,
        purpose: K.purpose ?? O.purpose,
        stage,
        lostReason: stage === 'lost' ? (K.lostReason ?? O.lostReason) : K.lostReason,
        assignedUserId: K.assignedUserId ?? O.assignedUserId,
        assignedTeamId: K.assignedUserId || K.assignedTeamId ? K.assignedTeamId : O.assignedTeamId,
        firstResponseAt: firstResponse.length ? new Date(Math.min(...firstResponse.map((d) => d.getTime()))) : null,
        consentWhatsapp: K.consentWhatsapp || O.consentWhatsapp,
        consentPhone: K.consentPhone || O.consentPhone,
        consentEmail: K.consentEmail || O.consentEmail,
        consentAt: K.consentAt ?? O.consentAt,
        duplicateOf: K.duplicateOf === O.id ? (O.duplicateOf === K.id ? null : O.duplicateOf) : K.duplicateOf,
        updatedAt: now,
      })
      .where(eq(t.leads.id, K.id));
    await tx.update(t.leads).set({ mergedInto: K.id, duplicateOf: null, updatedAt: now }).where(eq(t.leads.id, O.id));
    await tx.insert(t.leadActivities).values({
      leadId: K.id,
      kind: 'system',
      body: `Merged ${O.id} into this record by ${user.actor.name} · history kept`,
      meta: { merged: O.id },
      byUserId: user.actor.id,
      at: now,
    });
    const src = (l: Pick<FullLead, 'source' | 'channel' | 'campaign'>) => ({
      source: l.source,
      channel: l.channel,
      campaign: l.campaign,
    });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.merged',
      entity: 'lead',
      entityId: K.id,
      before: { kept: src(K), merged: { id: O.id, ...src(O) } },
      after: {
        ...src({ ...K, ...origin } as FullLead),
        firstTouchpointId: origin.firstTouchpointId ?? K.firstTouchpointId,
      },
      ip: user.ip,
      at: now,
    });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.merged',
      entity: 'lead',
      entityId: O.id,
      after: { mergedInto: K.id },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      message:
        older === O
          ? 'Merged with the earlier record · history kept'
          : `Merged ${O.id} into this record · history kept`,
      patch: { detail: { dup: null } },
    };
  });
}

// ── Notes and the next step ───────────────────────────────────────────────────────────────────────────────────

type StepSpec = { kind: (typeof t.tasks.$inferInsert)['kind']; title: string; due: (now: Date) => Date };
/** The design's "Next step" options as follow-up tasks (Addis Ababa times). */
const NEXT_STEP_TASKS: Record<NextStep, StepSpec> = {
  'Call back today 16:00': { kind: 'call', title: 'Call back', due: (now) => addisAt(now, 0, '16:00') },
  'WhatsApp tomorrow 10:00': { kind: 'call', title: 'WhatsApp', due: (now) => addisAt(now, 1, '10:00') },
  'Book a site visit': { kind: 'schedule_viewing', title: 'Book a site visit', due: (now) => addisAt(now, 1, '10:00') },
  'Send payment plan': {
    kind: 'payment_info',
    title: 'Send payment plan',
    due: (now) => (addisAt(now, 0, '18:00') > now ? addisAt(now, 0, '18:00') : addisAt(now, 1, '10:00')),
  },
  'Video call (diaspora)': { kind: 'other', title: 'Video call (diaspora)', due: (now) => addisAt(now, 1, '10:00') },
};

const noteSchema = z.object({
  note: z.string().trim().max(2000, 'Keep the note under 2,000 characters.').optional().default(''),
  next: z.enum(NEXT_STEPS),
});

/** "Save": the note (if any) and the next step as a follow-up task for the lead's owner (or whoever saves it). */
export async function addNote(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = noteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Check the note.');
  const { note, next } = parsed.data;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const step = NEXT_STEP_TASKS[next];
    const due = step.due(now);
    const ownerId = l.assignedUserId ?? user.actor.id;
    if (note) {
      await tx
        .insert(t.leadActivities)
        .values({ leadId: id, kind: 'note', body: note, byUserId: user.actor.id, at: now });
    }
    await tx.insert(t.tasks).values({
      leadId: id,
      ownerId,
      kind: step.kind,
      title: step.title,
      dueAt: due,
      createdBy: user.actor.id,
      createdAt: now,
      updatedAt: now,
    });
    await touch(tx, id, now);
    const forWhom = ownerId === user.actor.id ? 'you' : shortName(l.userName);
    if (ownerId !== user.actor.id) {
      await notify(tx, {
        userIds: [ownerId],
        kind: 'task.created',
        title: `${step.title} · ${l.id}${l.name ? ` ${l.name}` : ''} · ${dueText(due, now)}`,
        href: `/admin/leads?lead=${l.id}`,
      });
    }
    return {
      ok: true,
      message: `Saved · reminder created for ${forWhom}`,
      patch: {
        notesAdded: [
          ...(note ? [{ who: shortName(user.actor.name), t: note }] : []),
          { who: 'Next step', t: `${step.title} ${dueText(due, now)}` },
        ],
      },
    };
  });
}

// ── Routing switches ──────────────────────────────────────────────────────────────────────────────────────────

const switchSchema = z.object({ key: z.string().regex(/^(rule:\d{1,9}|sla|ack)$/), enabled: z.boolean() });

/** A routing rule (`rule:<id>`), the first-response target (`sla`) or the WhatsApp acknowledgement (`ack`). */
export async function setRoutingSwitch(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'routing.manage')) return FORBIDDEN;
  const parsed = switchSchema.safeParse(input);
  if (!parsed.success) return invalid('Unknown switch.');
  const { key, enabled } = parsed.data;
  return db.transaction(async (tx) => {
    let title: string;
    let before: boolean;
    if (key.startsWith('rule:')) {
      const ruleId = Number(key.slice(5));
      const [r] = await tx
        .select({ name: t.routingRules.name, enabled: t.routingRules.enabled })
        .from(t.routingRules)
        .where(eq(t.routingRules.id, ruleId))
        .for('update');
      if (!r) return { ...NOT_FOUND, message: 'This rule no longer exists.' };
      title = r.name;
      before = r.enabled;
      await tx.update(t.routingRules).set({ enabled, updatedAt: now }).where(eq(t.routingRules.id, ruleId));
    } else {
      const settingKey = key === 'sla' ? 'sla' : 'leads.ack';
      const [row] = await tx
        .select({ content: t.siteSettings.content })
        .from(t.siteSettings)
        .where(eq(t.siteSettings.key, settingKey))
        .for('update');
      const content = { ...((row?.content ?? {}) as Record<string, unknown>), enabled };
      before = (row?.content as { enabled?: boolean } | undefined)?.enabled !== false;
      title = key === 'sla' ? 'First response target' : 'Instant WhatsApp acknowledgement';
      await tx
        .insert(t.siteSettings)
        .values({ key: settingKey, content, updatedBy: user.actor.id })
        .onDuplicateKeyUpdate({ set: { content, updatedBy: user.actor.id } });
    }
    if (before !== enabled) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'routing_rule.changed',
        entity: 'routing_rule',
        entityId: key,
        before: { name: title, enabled: before },
        after: { name: title, enabled },
        ip: user.ip,
        at: now,
      });
    }
    return { ok: true, message: `${title} · ${enabled ? 'on' : 'off'}` };
  });
}

// ── New lead (staff-created) ──────────────────────────────────────────────────────────────────────────────────

const optional = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => v || undefined);
const newLeadSchema = z.object({
  name: z.string({ error: NEW_LEAD_MSG.name }).trim().min(1, NEW_LEAD_MSG.name).max(160, NEW_LEAD_MSG.name),
  phone: optional(40, NEW_LEAD_MSG.phone),
  email: optional(254, NEW_LEAD_MSG.email).pipe(z.email(NEW_LEAD_MSG.email).optional()),
  heard: z.enum(Object.keys(HEARD_OPTIONS) as [HeardKey, ...HeardKey[]], { error: NEW_LEAD_MSG.heard }),
  detail: optional(160, NEW_LEAD_MSG.detail),
  projectId: optional(32, 'Choose a project.'),
  note: optional(2000, 'Keep the note under 2,000 characters.'),
});

/**
 * "New lead": a walk-in, phone call, exhibition contact or referral, entered by staff. "How did they hear about us?"
 * is required (docs/lead-attribution.md §5): it becomes the original and latest source, the detail
 * ("Referred by [Full name]", "Billboard, Bole Road") its source detail. The lead goes through the intake's routing and
 * duplicate rule; a Sales Agent's own lead stays theirs.
 */
export async function createStaffLead(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<ActionOutcome> {
  if (!can(user, 'leads.create')) return FORBIDDEN;
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const parsed = newLeadSchema.safeParse({ ...raw, heard: raw.heard === '' ? undefined : raw.heard });
  const errors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      errors[key] ??= key in NEW_LEAD_MSG ? NEW_LEAD_MSG[key as keyof typeof NEW_LEAD_MSG] : issue.message;
    }
  }
  const data = parsed.success ? parsed.data : null;
  const phoneText = typeof raw.phone === 'string' ? raw.phone.trim() : '';
  const emailText = typeof raw.email === 'string' ? raw.email.trim() : '';
  const phone = phoneText ? normalizePhone(phoneText) : null;
  if (phoneText && !phone) errors.phone ??= NEW_LEAD_MSG.phone;
  if (!phoneText && !emailText) errors.phone ??= NEW_LEAD_MSG.contact;
  if (!data || Object.keys(errors).length) return invalid('Check the highlighted fields.', errors);

  return db.transaction(async (tx) => {
    const [project] = data.projectId
      ? await tx
          .select({ id: t.projects.id, status: t.projects.status, salesTeamId: t.projects.salesTeamId })
          .from(t.projects)
          .where(eq(t.projects.id, data.projectId))
      : [];
    if (data.projectId && !project) return invalid('Check the highlighted fields.', { projectId: 'Choose a project.' });
    const heard = HEARD_OPTIONS[data.heard];
    const email = data.email?.toLowerCase() ?? null;

    let assignment: Assignment = await routeLead(tx, await enabledRules(tx), {
      form: 'manual',
      page: null,
      phoneE164: phone?.e164 ?? null,
      projectId: project?.id ?? null,
      projectStatus: project?.status ?? null,
      projectTeamId: project?.salesTeamId ?? null,
      topic: null,
    });
    // A Sales Agent sees only their own leads: the lead they add is theirs.
    if (scopeOf(user, 'leads') === 'own') {
      assignment = { userId: user.id, teamId: null, via: 'Added by its owner', ruleId: null };
    }
    const id = await nextId(tx, 'lead');
    const duplicateOf = await findDuplicate(tx, { phoneE164: phone?.e164 ?? null, email }, now);
    const [person] = duplicateOf
      ? await tx
          .select({
            source: t.leads.source,
            channel: t.leads.channel,
            campaign: t.leads.campaign,
            sourceDetail: t.leads.sourceDetail,
            firstTouchpointId: t.leads.firstTouchpointId,
          })
          .from(t.leads)
          .where(eq(t.leads.id, duplicateOf))
      : [];
    const told = { source: heard.source, channel: heard.channel, campaign: null, sourceDetail: data.detail ?? null };
    const latest = { latestSource: heard.source, latestChannel: heard.channel, latestCampaign: null };
    await tx.insert(t.leads).values({
      id,
      name: data.name,
      phone: phoneText ? phoneText.slice(0, 40) : null,
      phoneE164: phone?.e164 ?? null,
      email,
      country: countryName(phone?.country ?? null),
      ...(person ?? told),
      ...latest,
      captureForm: 'manual',
      formData: { heard: data.heard },
      projectId: project?.id ?? null,
      assignedUserId: assignment.userId,
      assignedTeamId: assignment.teamId,
      duplicateOf,
      createdAt: now,
      updatedAt: now,
    });
    if (duplicateOf)
      await tx
        .update(t.leads)
        .set({ ...latest, updatedAt: now })
        .where(eq(t.leads.id, duplicateOf));
    await tx.insert(t.leadActivities).values({
      leadId: id,
      kind: 'created',
      body: `Added in the CRM by ${user.actor.name} · heard about us: ${heard.label}${data.detail ? ` (${data.detail})` : ''}`,
      meta: { heard: data.heard, detail: data.detail ?? null, duplicateOf },
      byUserId: user.actor.id,
      at: now,
    });
    if (data.note) {
      await tx
        .insert(t.leadActivities)
        .values({ leadId: id, kind: 'note', body: data.note, byUserId: user.actor.id, at: now });
    }
    await recordAssignment(tx, id, assignment, now, user.actor.id);
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.created',
      entity: 'lead',
      entityId: id,
      after: { ...told, projectId: project?.id ?? null, duplicateOf },
      ip: user.ip,
      at: now,
    });
    const recipients = assignment.userId
      ? [assignment.userId]
      : assignment.teamId
        ? await teamMemberIds(tx, assignment.teamId)
        : await activeUsers(tx, eq(t.users.role, 'sales_manager'));
    await notify(tx, {
      userIds: recipients.filter((r) => r !== user.actor.id),
      kind: assignment.userId || assignment.teamId ? 'lead.new' : 'lead.unassigned',
      title: `New lead ${id} · ${heard.label} · ${data.name}`,
      href: `/admin/leads?lead=${id}`,
    });
    const n = await names(tx, assignment.userId, assignment.teamId);
    const to = assignment.userId ? shortName(n.user) : n.team;
    return { ok: true, id, message: `${id} added${to ? ` · assigned to ${to}` : ' · waiting for an owner'}` };
  });
}

// ── Export ────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Export CSV": the leads matching the inbox filters (up to 5,000), contacts masked as the role requires; audited. */
export async function exportLeadsCsv(
  db: Database,
  user: CrmUser,
  q: InboxQuery,
  now = new Date(),
): Promise<{ ok: true; csv: string; count: number } | Refused> {
  if (!can(user, 'reports.export')) return FORBIDDEN;
  const { rows } = await listLeads(db, user, q, 5000);
  return leadsCsv(db, user, rows, { entityId: 'leads', filters: q }, now);
}

/**
 * The CSV of `rows` (contacts masked as the role requires), audited as `report.exported` with the count and what
 * chose the rows (the inbox's filters, or the Pipeline's selected IDs). Callers check `reports.export` and the scope.
 */
export async function leadsCsv(
  db: Database,
  user: CrmUser,
  rows: LeadRecord[],
  report: { entityId: string } & Record<string, unknown>,
  now = new Date(),
): Promise<{ ok: true; csv: string; count: number }> {
  const { entityId, ...chosen } = report;
  const ids = rows.map((r) => r.id);
  const extra = ids.length
    ? await db
        .select({
          id: t.leads.id,
          latestSource: t.leads.latestSource,
          latestChannel: t.leads.latestChannel,
          latestCampaign: t.leads.latestCampaign,
          landingPage: t.leads.landingPage,
          referrer: t.leads.referrer,
        })
        .from(t.leads)
        .where(inArray(t.leads.id, ids))
    : [];
  const more = new Map(extra.map((e) => [e.id, e]));
  const visible = contactVisible(user);
  const header = [
    'ID',
    'Created (UTC)',
    'Name',
    'Phone',
    'Email',
    'Stage',
    'Owner',
    'Form',
    'Interested in',
    'Original source',
    'Channel',
    'Campaign',
    'Source detail',
    'Latest source',
    'Latest channel',
    'Latest campaign',
    'Landing page',
    'Referrer',
    'Page',
  ];
  const lines = rows.map((l) => {
    const e = more.get(l.id);
    return [
      l.id,
      l.createdAt,
      l.name,
      l.phone ? (visible ? l.phone : maskPhone(l.phoneE164 ?? l.phone)) : '',
      l.email ? (visible ? l.email : maskEmail(l.email)) : '',
      statusPill(l.stage, l.teamKind === 'nurture')[0],
      ownerLabel(l),
      l.captureForm,
      interestOf(l),
      SOURCE_LABELS[l.source],
      CHANNEL_LABELS[l.channel],
      l.campaign,
      l.sourceDetail,
      e?.latestSource ? SOURCE_LABELS[e.latestSource] : '',
      e?.latestChannel ? CHANNEL_LABELS[e.latestChannel] : '',
      e?.latestCampaign,
      e?.landingPage,
      e?.referrer,
      l.page,
    ]
      .map(csvCell)
      .join(',');
  });
  await audit(db, {
    actorId: user.actor.id,
    action: 'report.exported',
    entity: 'report',
    entityId,
    after: { count: rows.length, ...chosen, masked: !visible },
    ip: user.ip,
    at: now,
  });
  return { ok: true, csv: csvText(header, lines), count: rows.length };
}
