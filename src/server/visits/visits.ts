// Site visits (design/CrmSchedule.dc.html "Visit details"; Req §5.5): book one for a lead, move it through its statuses
// (Scheduled ⇄ Confirmed → Completed / No-show / Cancelled) with the outcome, reschedule or reassign it, and log the
// WhatsApp reminder an agent opens. The same contract as the lead services (src/server/leads/stage.ts):
// - the module permission first (`visits.*`), then the record ("Own records" = the visit's agent) inside a transaction
//   that locks the visit (and the lead, and the agent when a time is booked);
// - no double booking: two planned visits (scheduled or confirmed) of one agent never overlap, checked whenever staff
//   book, confirm, reschedule or reassign one (a website request is accepted as the visitor chose it);
// - an outcome can add the lead's next follow-up (`addNextAction`) and move its stage (`applyStage`, the stage
//   service's rules: Reserved and Sold stay Units & reservations'), in the same transaction;
// - every change writes the lead's timeline entry and its audit event (`visit.*`), keeps a linked meeting request
//   (`meetings.visit_id`) in step, notifies the agent when someone else acted, and answers the screen's change.
// Times are Addis Ababa's (UTC+3, no daylight saving time).
import 'server-only';
import { and, asc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import * as z from 'zod';
import { NEXT_ACTIONS, OPEN_STAGES, STAGE_LABELS, type NextAction, type TimelineItem } from '@/lib/crm/lead-profile';
import {
  MAX_LENGTH,
  MIN_LENGTH,
  PLANNED_STATUSES,
  VISIT_STATUS_KEYS,
  VISIT_STATUS_LABELS,
  VISIT_TYPE_KEYS,
  isClosing,
  scheduleHref,
  shortProject,
  statusMoveError,
  timeRange,
  typeText,
  videoChannelOf,
  visitorTime,
  weekKey,
  type VisitPatch,
  type VisitStatusKey,
  type VisitTypeKey,
} from '@/lib/crm/schedule';
import { addisDate, fromAddis, hhmm, weekdayDate } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx, Tx } from '@/server/db/types';
import { nextId } from '@/server/leads/db';
import { logActivityRow } from '@/server/leads/feed';
import { addNextAction, nextActionDue } from '@/server/leads/followups';
import { canSeeLead, shortName } from '@/server/leads/inbox';
import { FORBIDDEN, conflict, invalid, lockLead, touch, type Refused } from '@/server/leads/manage';
import { applyStage, stageMoveRefusal } from '@/server/leads/stage';
import { notify } from '@/server/notifications';

export type VisitDone = {
  ok: true;
  /** 201 for a new visit. */
  status?: 200 | 201;
  message: string;
  id: string;
  /** Where the new visit is on the calendar. */
  href?: string;
  patch?: VisitPatch;
  events?: TimelineItem[];
};
export type VisitOutcome = VisitDone | Refused;

export const VISIT_NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This visit no longer exists.',
};

const SALES_ROLES = ['sales_manager', 'sales_agent'] as const;
const NEXT_KEYS = Object.keys(NEXT_ACTIONS) as [NextAction, ...NextAction[]];

// ── Shared reads ──────────────────────────────────────────────────────────────────────────────────────────────

type VisitRow = typeof t.siteVisits.$inferSelect;

async function lockVisit(tx: Tx, id: string): Promise<VisitRow | null> {
  const [v] = await tx.select().from(t.siteVisits).where(eq(t.siteVisits.id, id)).for('update');
  return v ?? null;
}

/** Serialises the bookings of one agent (two transactions can't both pass the overlap check). */
async function lockAgent(tx: Tx, agentId: string) {
  await tx.select({ id: t.users.id }).from(t.users).where(eq(t.users.id, agentId)).for('update');
}

/** The agent's planned visit overlapping [start, start + minutes), other than `exceptId`. */
export async function clashOf(
  db: DbOrTx,
  agentId: string,
  start: Date,
  minutes: number,
  exceptId?: string,
): Promise<{ id: string; at: Date; minutes: number } | null> {
  const end = new Date(start.getTime() + minutes * 60_000);
  const [c] = await db
    .select({ id: t.siteVisits.id, at: t.siteVisits.at, minutes: t.siteVisits.durationMinutes })
    .from(t.siteVisits)
    .where(
      and(
        eq(t.siteVisits.agentId, agentId),
        inArray(t.siteVisits.status, PLANNED_STATUSES as VisitStatusKey[]),
        lt(t.siteVisits.at, end),
        gt(sql`date_add(${t.siteVisits.at}, interval ${t.siteVisits.durationMinutes} minute)`, start),
        exceptId ? ne(t.siteVisits.id, exceptId) : undefined,
      ),
    )
    .orderBy(asc(t.siteVisits.at))
    .limit(1);
  return c ?? null;
}

const clashText = (who: string, c: { id: string; at: Date; minutes: number }, now: Date) =>
  `${who} already has ${c.id} on ${weekdayDate(c.at, now)}, ${timeRange(c.at, c.minutes)}: pick another time or agent.`;

/** A sales person who can lead a visit (active Sales Manager or Sales Agent). */
async function salesPerson(db: DbOrTx, id: string): Promise<{ id: string; name: string } | null> {
  const [u] = await db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(
      and(
        eq(t.users.id, id),
        eq(t.users.active, true),
        eq(t.users.banned, false),
        inArray(t.users.role, [...SALES_ROLES]),
      ),
    );
  return u ?? null;
}

async function nameOf(db: DbOrTx, id: string | null): Promise<string> {
  if (!id) return '';
  const [u] = await db.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, id));
  return u?.name ?? '';
}

/** "Sarbet · B-0804", "Bole Sky · 3 bed apartment", "Sarbet Heights", or the kind of call when there is no property. */
export async function placeOf(
  db: DbOrTx,
  v: Pick<VisitRow, 'unitId' | 'listingId' | 'projectId' | 'type' | 'videoChannel'>,
): Promise<string> {
  const [unit] = v.unitId ? await db.select({ code: t.units.code }).from(t.units).where(eq(t.units.id, v.unitId)) : [];
  const [listing] = v.listingId
    ? await db
        .select({ label: t.listings.projectLabel, title: t.listings.title })
        .from(t.listings)
        .where(eq(t.listings.id, v.listingId))
    : [];
  const [project] = v.projectId
    ? await db.select({ name: t.projects.name }).from(t.projects).where(eq(t.projects.id, v.projectId))
    : [];
  return placeText({
    unitCode: unit?.code ?? null,
    listingLabel: listing?.label ?? null,
    listingTitle: listing?.title?.en ?? null,
    projectName: project?.name ?? null,
    type: v.type,
    channel: v.videoChannel,
  });
}

export function placeText(p: {
  unitCode: string | null;
  listingLabel: string | null;
  listingTitle: string | null;
  projectName: string | null;
  type: VisitTypeKey;
  channel: string | null;
}): string {
  const project = p.projectName ? shortProject(p.projectName) : null;
  if (p.unitCode) return project ? `${project} · ${p.unitCode}` : p.unitCode;
  if (p.listingLabel) return p.listingLabel;
  if (p.listingTitle) return project ? `${project} · ${p.listingTitle}` : p.listingTitle;
  if (p.projectName) return p.projectName;
  return typeText(p.type, p.channel);
}

/** "SV-2041 · Mon 2 Nov, 10:00–11:00 · Sarbet · B-0804" (timeline entries and notifications). */
const lineOf = (id: string, at: Date, minutes: number, place: string, now: Date) =>
  `${id} · ${weekdayDate(at, now)}, ${timeRange(at, minutes)} · ${place}`;

/** A meeting request linked to the visit follows its time, status and advisor (CrmCompany's "Meetings"). */
async function syncMeeting(tx: Tx, v: Pick<VisitRow, 'id' | 'at' | 'status' | 'agentId'>, now: Date) {
  const status =
    v.status === 'confirmed'
      ? 'confirmed'
      : v.status === 'completed'
        ? 'completed'
        : v.status === 'scheduled'
          ? 'requested'
          : 'cancelled';
  await tx
    .update(t.meetings)
    .set({ at: v.at, status, advisorUserId: v.agentId, updatedAt: now })
    .where(eq(t.meetings.visitId, v.id));
}

async function tellAgent(tx: Tx, user: CrmUser, agentId: string | null, title: string, href: string) {
  if (!agentId || agentId === user.actor.id) return;
  await notify(tx, { userIds: [agentId], kind: 'visit', title, href });
}

const visitHref = (id: string, at: Date) => scheduleHref({ week: weekKey(addisDate(at)), visit: id });

// ── Book a visit ("New site visit"; CrmLead's "+ Schedule") ───────────────────────────────────────────────────

const whenSchema = {
  date: z.string().max(10),
  time: z.string().max(5),
  minutes: z.coerce.number().int().min(MIN_LENGTH).max(MAX_LENGTH),
};
const createSchema = z.object({
  lead: z.string().trim().toUpperCase().max(16),
  /** `l:<listing id>` or `p:<project id>`; '' = none (a call or a gallery meeting). */
  property: z.string().max(40).default(''),
  type: z.enum(VISIT_TYPE_KEYS),
  channel: z.string().max(32).nullish(),
  ...whenSchema,
  agent: z.string().max(40).default(''),
  notes: z.string().trim().max(1000).default(''),
  confirmed: z.boolean().default(false),
});

function when(date: string, time: string, now: Date): { at: Date } | { error: string } {
  const at = fromAddis(date, time);
  if (!at) return { error: 'Choose a valid date and time.' };
  if (at.getTime() < now.getTime() - 60_000) return { error: 'Choose a time that is still ahead.' };
  return { at };
}

export async function createVisit(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<VisitOutcome> {
  if (!can(user, 'visits.create')) return FORBIDDEN;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return invalid('Check the visit’s details.', { form: 'Check the visit’s details.' });
  const v = parsed.data;
  const errors: Record<string, string> = {};
  if (!/^GS-\d{6}$/.test(v.lead)) errors.lead = 'Choose the lead this visit is for.';
  const w = when(v.date, v.time, now);
  if ('error' in w) errors.when = w.error;
  const property = /^(l|p):([\w-]{1,32})$/.exec(v.property);
  if (v.property && !property) errors.property = 'Choose a property from the list.';
  if (!v.property && (v.type === 'on_site' || v.type === 'representative')) {
    errors.property = 'Choose the property to visit.';
  }
  // An agent books their own visits; a manager picks the agent.
  const own = !can(user, 'visits.manage');
  const agentId = own ? user.id : v.agent.startsWith('u:') ? v.agent.slice(2) : '';
  if (!agentId) errors.agent = 'Choose the agent.';
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);
  const at = (w as { at: Date }).at;

  return db.transaction(async (tx) => {
    const l = await lockLead(tx, v.lead);
    if (!l) return invalid(`No lead ${v.lead} (it may have been merged).`, { lead: `No lead ${v.lead}.` });
    if (!canSeeLead(user, l)) return { ...FORBIDDEN, message: 'You can book visits for your own leads only.' };
    const agent = await salesPerson(tx, agentId);
    if (!agent) return invalid('Choose a sales person as the agent.', { agent: 'Choose a sales person.' });

    let listingId: string | null = null;
    let projectId: string | null = null;
    let unitId: string | null = null;
    if (property?.[1] === 'l') {
      const [row] = await tx
        .select({ id: t.listings.id, unitId: t.listings.unitId, projectId: t.units.projectId })
        .from(t.listings)
        .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
        .where(eq(t.listings.id, property[2]!));
      if (!row) return invalid('Choose a property from the list.', { property: 'Choose a property from the list.' });
      [listingId, projectId, unitId] = [row.id, row.projectId, row.unitId];
    } else if (property?.[1] === 'p') {
      const [row] = await tx.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.id, property[2]!));
      if (!row) return invalid('Choose a property from the list.', { property: 'Choose a property from the list.' });
      projectId = row.id;
    }

    await lockAgent(tx, agent.id);
    const clash = await clashOf(tx, agent.id, at, v.minutes);
    if (clash) {
      const message = clashText(shortName(agent.name), clash, now);
      return { ...conflict('double_booked', message), errors: { when: message } };
    }
    const [zone] = await tx.select({ z: t.leads.timeZone }).from(t.leads).where(eq(t.leads.id, l.id));
    const id = await nextId(tx, 'site_visit');
    const status: VisitStatusKey = v.confirmed ? 'confirmed' : 'scheduled';
    const row = {
      id,
      leadId: l.id,
      listingId,
      projectId,
      unitId,
      agentId: agent.id,
      at,
      durationMinutes: v.minutes,
      type: v.type,
      videoChannel: v.type === 'video' ? videoChannelOf(v.channel) : null,
      status,
      notes: v.notes || null,
      // A video call shows the customer's own time (the lead's zone, when it is a real IANA zone).
      timeZone: v.type === 'video' && zone?.z?.includes('/') ? zone.z : null,
      createdBy: user.actor.id,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(t.siteVisits).values(row);
    const place = await placeOf(tx, row);
    const line = lineOf(id, at, v.minutes, place, now);
    const event = await logActivityRow(
      tx,
      {
        leadId: l.id,
        kind: 'visit',
        body: `${line} · ${shortName(agent.name)}${v.notes ? ` · ${v.notes}` : ''}`,
        meta: { title: status === 'confirmed' ? 'Site visit booked and confirmed' : 'Site visit booked', visitId: id },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'visit.created',
      entity: 'visit',
      entityId: id,
      after: { leadId: l.id, at: at.toISOString(), minutes: v.minutes, type: v.type, status, agentId: agent.id },
      ip: user.ip,
      at: now,
    });
    const href = visitHref(id, at);
    await tellAgent(tx, user, agent.id, `Site visit booked for you · ${line} · ${l.name}`, href);
    await touch(tx, l.id, now);
    return {
      ok: true,
      status: 201,
      message: `${id} booked · ${weekdayDate(at, now)}, ${timeRange(at, v.minutes)} · ${shortName(agent.name)}`,
      id,
      href,
      events: [event],
    };
  });
}

// ── Status and outcome ────────────────────────────────────────────────────────────────────────────────────────

const statusSchema = z.object({
  status: z.enum(VISIT_STATUS_KEYS),
  outcome: z.string().trim().max(255, 'Keep the outcome under 255 characters.').default(''),
  /** The lead's next follow-up (an outcome's "Next step"). */
  next: z.object({ kind: z.enum(NEXT_KEYS), date: z.string().max(10), time: z.string().max(5) }).nullish(),
  /** Move the lead to this open stage (an outcome's "Lead stage"). */
  stage: z.enum(OPEN_STAGES).nullish(),
});

const STATUS_TITLES: Record<VisitStatusKey, string> = {
  scheduled: 'Site visit back to scheduled',
  confirmed: 'Site visit confirmed',
  completed: 'Site visit completed',
  cancelled: 'Site visit cancelled',
  no_show: 'Site visit no-show',
};

/** A status button, and the outcome form of Completed, No-show and Cancelled. */
export async function changeVisitStatus(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<VisitOutcome> {
  if (!can(user, 'visits.edit')) return FORBIDDEN;
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Choose a status.';
    return invalid(message.startsWith('Keep') ? message : 'Choose a status.', { outcome: message });
  }
  const { status: to, outcome, next, stage } = parsed.data;
  const closing = isClosing(to);
  const errors: Record<string, string> = {};
  if (to === 'completed' && !outcome) errors.outcome = 'Write what happened at the visit.';
  if (to === 'cancelled' && !outcome) errors.outcome = 'Write why the visit was cancelled.';
  let due: Date | null = null;
  if (next && closing) {
    const d = nextActionDue(next.date, next.time, now);
    if ('error' in d) errors.next = d.error;
    else due = d.due;
  }
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);

  return db.transaction(async (tx) => {
    const v = await lockVisit(tx, id);
    if (!v) return VISIT_NOT_FOUND;
    if (!can(user, 'visits.edit', { ownerId: v.agentId })) return FORBIDDEN;
    const refusal = statusMoveError(id, v.status, to, v.at, now);
    if (refusal) return conflict('status', refusal);
    if (v.status === to && !closing) {
      return { ok: true, message: `${id} is already ${VISIT_STATUS_LABELS[to]}`, id, patch: { id, status: to } };
    }
    const l = await lockLead(tx, v.leadId);
    const wantsLead = closing && (!!due || !!stage);
    if (wantsLead && (!l || !can(user, 'pipeline.edit', { ownerId: l.assignedUserId }))) {
      return { ...FORBIDDEN, message: 'Only the lead’s owner or a manager can add its follow-up or move its stage.' };
    }
    if (closing && stage && l && l.stage !== stage) {
      const r = stageMoveRefusal(l.id, l.stage, stage);
      if (r) return r;
    }
    if (to === 'confirmed' && v.agentId) {
      await lockAgent(tx, v.agentId);
      const clash = await clashOf(tx, v.agentId, v.at, v.durationMinutes, id);
      if (clash) return conflict('double_booked', clashText(shortName(await nameOf(tx, v.agentId)), clash, now));
    }

    await tx
      .update(t.siteVisits)
      .set({ status: to, outcome: closing ? outcome || null : v.outcome, updatedAt: now })
      .where(eq(t.siteVisits.id, id));
    const place = await placeOf(tx, v);
    const line = lineOf(id, v.at, v.durationMinutes, place, now);
    const events: TimelineItem[] = [];
    if (l) {
      events.push(
        await logActivityRow(
          tx,
          {
            leadId: l.id,
            kind: 'visit',
            body: closing && outcome ? `${line} · ${outcome}` : line,
            meta: { title: STATUS_TITLES[to], visitId: id, from: v.status, to },
            byUserId: user.actor.id,
            at: now,
          },
          now,
        ),
      );
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'visit.status_changed',
      entity: 'visit',
      entityId: id,
      before: { status: v.status },
      after: { status: to, leadId: v.leadId, ...(closing && outcome && { outcome }) },
      ip: user.ip,
      at: now,
    });
    const extra: string[] = [];
    if (l && due && next) {
      const added = await addNextAction(tx, user, l, next.kind, due, now);
      events.push(added.event);
      extra.push(`follow-up “${added.title}” ${weekdayDate(due, now)} ${hhmm(due)}`);
    }
    if (l && stage && l.stage !== stage) {
      events.push(await applyStage(tx, user, l, stage, now));
      extra.push(`lead moved to ${STAGE_LABELS[stage]}`);
    }
    await syncMeeting(tx, { ...v, status: to }, now);
    await tellAgent(
      tx,
      user,
      v.agentId,
      `${STATUS_TITLES[to]} · ${line}${l ? ` · ${l.name}` : ''}`,
      visitHref(id, v.at),
    );
    if (l) await touch(tx, l.id, now);
    const done =
      to === 'scheduled'
        ? `${id} is Scheduled again`
        : to === 'no_show'
          ? `${id} marked No-show`
          : `${id} ${VISIT_STATUS_LABELS[to].toLowerCase()}`;
    return {
      ok: true,
      message: [done, ...extra].join(' · '),
      id,
      patch: { id, status: to, outcome: closing ? outcome : (v.outcome ?? '') },
      events,
    };
  });
}

// ── Reschedule and reassign ───────────────────────────────────────────────────────────────────────────────────

const rescheduleSchema = z.object({
  ...whenSchema,
  /** `u:<id>`; '' or missing = keep the agent. */
  agent: z.string().max(40).default(''),
  /** "Confirmed with the customer": the new time is agreed (else the visit is Scheduled again). */
  confirmed: z.boolean().default(false),
});

export async function rescheduleVisit(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<VisitOutcome> {
  if (!can(user, 'visits.edit')) return FORBIDDEN;
  const parsed = rescheduleSchema.safeParse(input);
  if (!parsed.success) {
    return invalid('Choose a date, a time and a length.', { when: 'Choose a date, a time and a length.' });
  }
  const r = parsed.data;
  const w = when(r.date, r.time, now);
  if ('error' in w) return invalid(w.error, { when: w.error });
  const at = w.at;

  return db.transaction(async (tx) => {
    const v = await lockVisit(tx, id);
    if (!v) return VISIT_NOT_FOUND;
    if (!can(user, 'visits.edit', { ownerId: v.agentId })) return FORBIDDEN;
    if (v.status === 'completed') return conflict('status', `${id} is completed: its outcome is recorded.`);
    const agentId = r.agent.startsWith('u:') ? r.agent.slice(2) : v.agentId;
    const reassigned = agentId !== v.agentId;
    if (reassigned && !can(user, 'visits.manage')) {
      return { ...FORBIDDEN, message: 'Only a Sales Manager can give a visit to another agent.' };
    }
    const agent = agentId ? await salesPerson(tx, agentId) : null;
    if (agentId && !agent) return invalid('Choose a sales person as the agent.', { agent: 'Choose a sales person.' });
    if (agent) {
      await lockAgent(tx, agent.id);
      const clash = await clashOf(tx, agent.id, at, r.minutes, id);
      if (clash) {
        const message = clashText(shortName(agent.name), clash, now);
        return { ...conflict('double_booked', message), errors: { when: message } };
      }
    }
    const status: VisitStatusKey = r.confirmed ? 'confirmed' : 'scheduled';
    const moved = at.getTime() !== v.at.getTime() || r.minutes !== v.durationMinutes;
    if (!moved && !reassigned && status === v.status) {
      return { ok: true, message: `${id} is unchanged`, id, patch: { id } };
    }
    await tx
      .update(t.siteVisits)
      .set({
        at,
        durationMinutes: r.minutes,
        agentId: agent?.id ?? null,
        status,
        // A cancelled or missed visit that is booked again has no outcome yet.
        outcome: isClosing(v.status) ? null : v.outcome,
        updatedAt: now,
      })
      .where(eq(t.siteVisits.id, id));
    const place = await placeOf(tx, v);
    const before = `${weekdayDate(v.at, now)}, ${timeRange(v.at, v.durationMinutes)}`;
    const after = `${weekdayDate(at, now)}, ${timeRange(at, r.minutes)}`;
    const oldName = shortName(await nameOf(tx, v.agentId)) || 'no agent';
    const newName = shortName(agent?.name) || 'no agent';
    const l = await lockLead(tx, v.leadId);
    const events: TimelineItem[] = [];
    if (l) {
      const parts = [
        `${id} · ${place}`,
        moved ? `${before} → ${after}` : after,
        reassigned ? `${oldName} → ${newName}` : newName,
        status === 'confirmed' ? 'confirmed with the customer' : '',
      ].filter(Boolean);
      events.push(
        await logActivityRow(
          tx,
          {
            leadId: l.id,
            kind: 'visit',
            body: parts.join(' · '),
            meta: { title: moved ? 'Site visit rescheduled' : 'Site visit reassigned', visitId: id },
            byUserId: user.actor.id,
            at: now,
          },
          now,
        ),
      );
    }
    if (moved || status !== v.status) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'visit.rescheduled',
        entity: 'visit',
        entityId: id,
        before: { at: v.at.toISOString(), minutes: v.durationMinutes, status: v.status },
        after: { at: at.toISOString(), minutes: r.minutes, status, leadId: v.leadId },
        ip: user.ip,
        at: now,
      });
    }
    if (reassigned) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'visit.reassigned',
        entity: 'visit',
        entityId: id,
        before: { agentId: v.agentId },
        after: { agentId: agent?.id ?? null, leadId: v.leadId },
        ip: user.ip,
        at: now,
      });
    }
    await syncMeeting(tx, { id, at, status, agentId: agent?.id ?? null }, now);
    const line = lineOf(id, at, r.minutes, place, now);
    const href = visitHref(id, at);
    await tellAgent(
      tx,
      user,
      agent?.id ?? null,
      `${reassigned ? 'Site visit given to you' : 'Site visit moved'} · ${line}${l ? ` · ${l.name}` : ''}`,
      href,
    );
    if (reassigned) await tellAgent(tx, user, v.agentId, `Site visit given to ${newName} · ${line}`, href);
    if (l) await touch(tx, l.id, now);
    return {
      ok: true,
      message: `${id} ${moved ? `moved to ${after}` : `given to ${newName}`}${status === 'confirmed' ? ' · confirmed' : ''}`,
      id,
      href,
      patch: {
        id,
        at: at.toISOString(),
        minutes: r.minutes,
        agent: agent ? `u:${agent.id}` : '',
        status,
        ...(isClosing(v.status) && { outcome: '' }),
      },
      events,
    };
  });
}

// ── "Send reminder" (WhatsApp click-to-chat, sent by the agent) ───────────────────────────────────────────────

/** The reminder text "Send reminder" opens in WhatsApp for the agent to send. */
export function reminderText(p: {
  name: string;
  at: Date;
  minutes: number;
  place: string;
  timeZone: string | null;
  now: Date;
}): string {
  const first = p.name.trim().split(/\s+/)[0] ?? '';
  const local = visitorTime(p.at, p.timeZone);
  return [
    `Hello${first ? ` ${first}` : ''}, a reminder of your Galaxy Star visit on ${weekdayDate(p.at, p.now)} at ${hhmm(p.at)} (Addis Ababa time${local ? `; ${local}` : ''})`,
    p.place ? ` · ${p.place}.` : '.',
    ' Reply here if you need to change it.',
  ].join('');
}

/**
 * The agent opened the reminder in WhatsApp (the button's link): logged on the lead's timeline and audited. The
 * automatic reminders to the customer come with the WhatsApp Business API (Phase 6); the agent's own reminders are
 * the cron's (./reminders.ts).
 */
export async function logWhatsAppReminder(
  db: Database,
  user: CrmUser,
  id: string,
  now = new Date(),
): Promise<VisitOutcome> {
  if (!can(user, 'visits.edit') || !contactVisible(user)) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const v = await lockVisit(tx, id);
    if (!v) return VISIT_NOT_FOUND;
    if (!can(user, 'visits.edit', { ownerId: v.agentId })) return FORBIDDEN;
    if (!PLANNED_STATUSES.includes(v.status)) return conflict('status', `${id} is ${VISIT_STATUS_LABELS[v.status]}.`);
    const l = await lockLead(tx, v.leadId);
    if (!l?.phoneE164) return conflict('no_phone', `${v.leadId} has no WhatsApp number.`);
    const place = await placeOf(tx, v);
    const event = await logActivityRow(
      tx,
      {
        leadId: l.id,
        kind: 'whatsapp',
        body: `${lineOf(id, v.at, v.durationMinutes, place, now)} · opened in WhatsApp`,
        meta: { title: 'Visit reminder on WhatsApp', visitId: id },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'visit.reminder_sent',
      entity: 'visit',
      entityId: id,
      after: { channel: 'whatsapp', leadId: l.id, at: v.at.toISOString() },
      ip: user.ip,
      at: now,
    });
    await touch(tx, l.id, now);
    return { ok: true, message: `Reminder for ${id} opened in WhatsApp · logged on ${l.id}`, id, events: [event] };
  });
}
