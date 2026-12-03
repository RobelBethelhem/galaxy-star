// The status changes of a unit (design/CrmInventory.dc.html "Status — drives the website"; Req §6, §6.1): reserve it
// against a lead with an expiry date, extend the reservation, release it (after a confirmation dialog), confirm that
// an expired one has expired, mark the unit sold (from its reservation, or directly), and "unsell" it with a reason
// (Sales Manager and above: plan §4 deviation 2).
//
// Each one is one transaction that locks the unit (then its reservation or sale, then the lead), and writes:
// - the reservation or sale row and the unit's status (`setUnitStatus`, the only writer of `units.status`);
// - the audit event on the unit (`reservation.*`, `unit.sold|unsold`), by `user.actor.id` (so "View as" is the real
//   person; "View as" is read-only anyway);
// - the lead's timeline entry, and its stage through `applyStage` (src/server/leads/stage.ts: Reserved and Sold are
//   refused everywhere else and written only from here; a release or a voided sale takes it back to Negotiation);
// - the notifications of the agent and the lead's owner (not the person acting);
// and, once it has committed, refreshes the website's cached pages (./website.ts).
//
// The database backs the locks up: a second active reservation of a unit, or a second live sale, breaks a UNIQUE
// index; that answers 409 like the status check before it.
//
// Permissions (src/server/auth/permissions.ts): `units.status` (= reservations.edit: Sales Manager and above, and a
// Sales Agent on their own leads and reservations); `reservations.decide` (confirm an expiry, extend a reservation past
// its expiry) and `reservations.unsell`: Sales Manager and above. Marketing, Content Editors and Viewers change nothing.
import 'server-only';
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { TimelineItem } from '@/lib/crm/lead-profile';
import {
  EXTEND_DAYS,
  MAX_BACKDATE_DAYS,
  MAX_RESERVATION_DAYS,
  UNIT_STATUS_LABELS,
  inventoryUnitHref,
  priceM,
  type AuditItem,
  type UnitPatch,
} from '@/lib/crm/inventory';
import { addisDate, addisDay, dayMonth, fromAddis } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx, Tx } from '@/server/db/types';
import { nextId } from '@/server/leads/db';
import { logActivityRow } from '@/server/leads/feed';
import { canSeeLead } from '@/server/leads/inbox';
import { FORBIDDEN, conflict, invalid, lockLead, touch, type Refused } from '@/server/leads/manage';
import { applyStage } from '@/server/leads/stage';
import { syncSoldOut } from './sold-out';
import { notify } from '@/server/notifications';
import { lockActiveReservation, lockLiveSale, lockUnit, setUnitStatus, touchUnit, type UnitRecord } from './units';
import { reservationInfo, trailItemById } from './views';
import { refreshWebsite } from './website';

const DAY = 86_400_000;

export type InventoryDone = {
  ok: true;
  status?: 200 | 201;
  message: string;
  /** The unit as it is now, for the screen. */
  unit: UnitPatch;
  /** The trail's new entry. */
  audit: AuditItem[];
  /** The lead's stage (CrmLead's reserve dialog), and its new timeline entries. */
  patch?: { stage: t.LeadStage };
  events?: TimelineItem[];
};
export type InventoryOutcome = InventoryDone | Refused;

export const UNIT_NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This unit no longer exists.',
};

/** A UNIQUE index refused the write: someone else changed the unit first (the transaction is rolled back). */
class LostRace extends Error {
  constructor(readonly refusal: Refused) {
    super(refusal.message);
  }
}
const isDuplicate = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return (err.cause?.code ?? err.code) === 'ER_DUP_ENTRY';
};

/** Runs the transaction; a lost race answers its 409, and a committed change refreshes the website. */
async function run(db: Database, work: (tx: Tx) => Promise<InventoryOutcome>, website = true) {
  let result: InventoryOutcome;
  try {
    result = await db.transaction(work);
  } catch (e) {
    if (e instanceof LostRace) return e.refusal;
    throw e;
  }
  if (result.ok && website) refreshWebsite();
  return result;
}

const statusText = (s: t.UnitStatus) => UNIT_STATUS_LABELS[s];
const unitHref = (u: UnitRecord) => inventoryUnitHref(u.code, u.projectId, true);
/** "29 Oct 2026" */
const fullDate = (d: Date) => {
  const iso = addisDate(d);
  return `${dayMonth(d, new Date(Date.parse(`${iso}T12:00:00Z`)))} ${iso.slice(0, 4)}`;
};

/** A sales person who can be responsible for a reservation (an active Sales Manager or Sales Agent). */
async function salesPerson(db: DbOrTx, id: string): Promise<{ id: string; name: string } | null> {
  const [u] = await db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(
      and(
        eq(t.users.id, id),
        eq(t.users.active, true),
        eq(t.users.banned, false),
        inArray(t.users.role, ['sales_manager', 'sales_agent']),
      ),
    );
  return u ?? null;
}

/** Notifies these people about the unit, leaving out whoever acted. */
async function tell(
  tx: Tx,
  user: CrmUser,
  ids: (string | null | undefined)[],
  kind: string,
  title: string,
  href: string,
) {
  const to = [...new Set(ids.filter((id): id is string => !!id && id !== user.actor.id))];
  if (to.length) await notify(tx, { userIds: to, kind, title, href });
}

/**
 * After a reservation ends or a sale is voided: the lead goes back to Negotiation, unless it still holds another
 * reservation (it stays Reserved) or another sale (it stays Sold).
 */
async function stepBack(tx: Tx, user: CrmUser, leadId: string | null, now: Date): Promise<TimelineItem[]> {
  if (!leadId) return [];
  const l = await lockLead(tx, leadId);
  if (!l || (l.stage !== 'reserved' && l.stage !== 'sold')) return [];
  const [[held], [bought]] = await Promise.all([
    tx
      .select({ n: count() })
      .from(t.reservations)
      .where(and(eq(t.reservations.leadId, leadId), eq(t.reservations.status, 'active'))),
    tx
      .select({ n: count() })
      .from(t.sales)
      .where(and(eq(t.sales.leadId, leadId), isNull(t.sales.voidedAt))),
  ]);
  if (Number(bought?.n ?? 0) > 0) return [];
  if (Number(held?.n ?? 0) > 0) {
    return l.stage === 'reserved' ? [] : [await applyStage(tx, user, l, 'reserved', now)];
  }
  return [await applyStage(tx, user, l, 'negotiation', now)];
}

/** The unit's reservation, as its box shows it, from the row just written. */
async function reservationPatch(tx: Tx, user: CrmUser, u: UnitRecord, reservationId: string, now: Date) {
  const [r] = await tx
    .select({
      id: t.reservations.id,
      leadId: t.reservations.leadId,
      leadName: t.leads.name,
      leadOwnerId: t.leads.assignedUserId,
      agentId: t.reservations.agentId,
      agentName: t.users.name,
      startsAt: t.reservations.startsAt,
      expiresAt: t.reservations.expiresAt,
    })
    .from(t.reservations)
    .innerJoin(t.leads, eq(t.leads.id, t.reservations.leadId))
    .leftJoin(t.users, eq(t.users.id, t.reservations.agentId))
    .where(eq(t.reservations.id, reservationId));
  return reservationInfo(user, r!, now);
}

// ── Reserve ("Reserve D-1516 against a lead") ─────────────────────────────────────────────────────────────────

const reserveSchema = z.object({
  lead: z.string().trim().toUpperCase().max(16),
  startsOn: z.string().trim().max(10),
  expiresOn: z.string().trim().max(10),
  agent: z.string().trim().max(40).default(''),
  notes: z.string().trim().max(500, 'Keep the notes under 500 characters.').default(''),
});

/**
 * The reservation's start and end from the dialog's dates (Addis Ababa days): it starts now when "Reserved on" is
 * today (else at the start of that day, up to 30 days back), and runs to the end of the "Expires" day.
 */
export function reservationSpan(
  startsOn: string,
  expiresOn: string,
  now: Date,
): { startsAt: Date; expiresAt: Date } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const startDay = fromAddis(startsOn, '00:00');
  const endDay = fromAddis(expiresOn, '23:59');
  if (!startDay) errors.startsOn = 'Choose the day it was reserved.';
  else if (addisDay(startDay) > addisDay(now)) errors.startsOn = 'A reservation can’t start in the future.';
  else if (addisDay(now) - addisDay(startDay) > MAX_BACKDATE_DAYS) {
    errors.startsOn = `Backdate a reservation by ${MAX_BACKDATE_DAYS} days at most.`;
  }
  if (!endDay) errors.expiresOn = 'Choose the day it expires.';
  else if (endDay.getTime() <= now.getTime()) errors.expiresOn = 'Choose an expiry date from today on.';
  if (Object.keys(errors).length) return { errors };
  const startsAt = addisDay(startDay!) === addisDay(now) ? now : startDay!;
  const expiresAt = new Date(endDay!.getTime() + 59_000);
  if (expiresAt.getTime() - startsAt.getTime() > MAX_RESERVATION_DAYS * DAY) {
    return { errors: { expiresOn: `A reservation runs ${MAX_RESERVATION_DAYS} days at most.` } };
  }
  return { startsAt, expiresAt };
}

export async function reserveUnit(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'units.status')) return FORBIDDEN;
  const parsed = reserveSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return invalid(message.startsWith('Keep') ? message : 'Check the reservation’s details.');
  }
  const v = parsed.data;
  const errors: Record<string, string> = {};
  if (!/^GS-\d{6}$/.test(v.lead)) errors.lead = 'Choose the lead the unit is reserved for.';
  const span = reservationSpan(v.startsOn, v.expiresOn, now);
  if ('errors' in span) Object.assign(errors, span.errors);
  // A Sales Agent reserves for their own leads, as the responsible agent; a manager picks the agent.
  const own = !can(user, 'reservations.manage');
  const agentId = own ? user.id : v.agent.startsWith('u:') ? v.agent.slice(2) : '';
  if (!agentId) errors.agent = 'Choose the responsible agent.';
  if (Object.keys(errors).length) return invalid(Object.values(errors)[0]!, errors);
  const { startsAt, expiresAt } = span as { startsAt: Date; expiresAt: Date };

  return run(db, async (tx) => {
    const u = await lockUnit(tx, unitId);
    if (!u) return UNIT_NOT_FOUND;
    if (u.status !== 'available') {
      return conflict(
        'not_available',
        u.status === 'reserved'
          ? `${u.code} is already reserved: release that reservation first.`
          : `${u.code} is sold: it can’t be reserved.`,
      );
    }
    const l = await lockLead(tx, v.lead);
    if (!l) return invalid(`No lead ${v.lead} (it may have been merged).`, { lead: `No lead ${v.lead}.` });
    if (!canSeeLead(user, l) || !can(user, 'units.status', { ownerId: agentId })) {
      return { ...FORBIDDEN, message: 'You can reserve units for your own leads only.' };
    }
    if (l.stage === 'lost') return conflict('lead_lost', `${l.id} is lost: a Sales Manager can reopen it first.`);
    const agent = await salesPerson(tx, agentId);
    if (!agent) return invalid('Choose a sales person as the agent.', { agent: 'Choose a sales person.' });

    const id = await nextId(tx, 'reservation');
    try {
      await tx.insert(t.reservations).values({
        id,
        unitId: u.id,
        leadId: l.id,
        agentId: agent.id,
        startsAt,
        expiresAt,
        status: 'active',
        notes: v.notes || null,
        createdAt: now,
        updatedAt: now,
      });
    } catch (e) {
      if (isDuplicate(e)) {
        throw new LostRace(conflict('already_reserved', `${u.code} was reserved by someone else a moment ago.`));
      }
      throw e;
    }
    await setUnitStatus(tx, u.id, 'reserved', now);
    const auditId = await audit(tx, {
      actorId: user.actor.id,
      action: 'reservation.created',
      entity: 'unit',
      entityId: u.id,
      before: { status: u.status },
      after: {
        status: 'reserved',
        code: u.code,
        reservationId: id,
        leadId: l.id,
        agentId: agent.id,
        startsAt: startsAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        ...(v.notes && { notes: v.notes }),
      },
      ip: user.ip,
      at: now,
    });
    const events = [
      await logActivityRow(
        tx,
        {
          leadId: l.id,
          kind: 'reservation',
          body: `Reserved until ${fullDate(expiresAt)} · website status set to Reserved · audit entry created${v.notes ? ` · ${v.notes}` : ''}`,
          meta: { title: `${u.code} reserved`, unitId: u.id, reservationId: id },
          byUserId: user.actor.id,
          at: now,
        },
        now,
      ),
    ];
    let stage = l.stage;
    if (l.stage !== 'reserved' && l.stage !== 'sold') {
      events.unshift(await applyStage(tx, user, l, 'reserved', now));
      stage = 'reserved';
    } else await touch(tx, l.id, now);
    const line = `${u.code} reserved for ${l.id} until ${dayMonth(expiresAt, now)}`;
    await tell(tx, user, [agent.id, l.assignedUserId], 'reservation', `${line} · ${l.name}`, unitHref(u));
    return {
      ok: true,
      status: 201,
      message: `${line} · the website now shows Reserved`,
      unit: { id: u.id, status: 'reserved', reservation: await reservationPatch(tx, user, u, id, now) },
      audit: [await trailItemById(tx, auditId, now)],
      patch: { stage },
      events,
    };
  });
}

// ── Extend ("Extend 7 days") ──────────────────────────────────────────────────────────────────────────────────

const extendSchema = z.object({ days: z.coerce.number().int().min(1).max(60).default(EXTEND_DAYS) });

/**
 * Moves the expiry on by `days` (7 by default). A reservation past its expiry is a manager's decision
 * (`reservations.decide`) and runs `days` from today; the expiry job notifies again at the new date.
 */
export async function extendReservation(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'units.status')) return FORBIDDEN;
  const parsed = extendSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Extend by 1 to 60 days.');
  const { days } = parsed.data;
  return run(
    db,
    async (tx) => {
      const u = await lockUnit(tx, unitId);
      if (!u) return UNIT_NOT_FOUND;
      const r = await lockActiveReservation(tx, u.id);
      if (!r) return conflict('no_reservation', `${u.code} has no active reservation.`);
      const expired = r.expiresAt.getTime() <= now.getTime();
      if (expired && !can(user, 'reservations.decide')) {
        return { ...FORBIDDEN, message: 'Only a Sales Manager can extend a reservation past its expiry.' };
      }
      if (!can(user, 'units.status', { ownerId: r.agentId })) return FORBIDDEN;
      const from = expired ? (fromAddis(addisDate(now), '23:59') ?? now) : r.expiresAt;
      const expiresAt = new Date(from.getTime() + days * DAY + (expired ? 59_000 : 0));
      if (expiresAt.getTime() - r.startsAt.getTime() > MAX_RESERVATION_DAYS * DAY) {
        return invalid(`A reservation runs ${MAX_RESERVATION_DAYS} days at most.`);
      }
      await tx
        .update(t.reservations)
        .set({ expiresAt, expiryNotifiedAt: null, updatedAt: now })
        .where(eq(t.reservations.id, r.id));
      await touchUnit(tx, u.id, now);
      const auditId = await audit(tx, {
        actorId: user.actor.id,
        action: 'reservation.extended',
        entity: 'unit',
        entityId: u.id,
        before: { expiresAt: r.expiresAt.toISOString() },
        after: { code: u.code, reservationId: r.id, leadId: r.leadId, days, expiresAt: expiresAt.toISOString() },
        ip: user.ip,
        at: now,
      });
      const event = await logActivityRow(
        tx,
        {
          leadId: r.leadId,
          kind: 'reservation',
          body: `${u.code} held until ${fullDate(expiresAt)} (${days} more days)`,
          meta: { title: 'Reservation extended', unitId: u.id, reservationId: r.id },
          byUserId: user.actor.id,
          at: now,
        },
        now,
      );
      await touch(tx, r.leadId, now);
      const [l] = await tx.select({ owner: t.leads.assignedUserId }).from(t.leads).where(eq(t.leads.id, r.leadId));
      await tell(
        tx,
        user,
        [r.agentId, l?.owner],
        'reservation',
        `${u.code}’s reservation for ${r.leadId} extended to ${dayMonth(expiresAt, now)}`,
        unitHref(u),
      );
      return {
        ok: true,
        message: `${u.code}’s reservation extended by ${days} days · until ${dayMonth(expiresAt, now)}`,
        unit: { id: u.id, status: 'reserved', reservation: await reservationPatch(tx, user, u, r.id, now) },
        audit: [await trailItemById(tx, auditId, now)],
        events: [event],
      };
    },
    false,
  );
}

// ── Release ("Release this reservation?") and confirm an expiry ───────────────────────────────────────────────

const releaseSchema = z.object({
  reason: z.string().trim().max(255, 'Keep the reason under 255 characters.').default(''),
});

/** Ends the reservation (`released`, or `expired` when a manager confirms its expiry) and frees the unit. */
async function endReservation(
  db: Database,
  user: CrmUser,
  unitId: string,
  kind: 'released' | 'expired',
  reason: string,
  now: Date,
): Promise<InventoryOutcome> {
  return run(db, async (tx) => {
    const u = await lockUnit(tx, unitId);
    if (!u) return UNIT_NOT_FOUND;
    const r = await lockActiveReservation(tx, u.id);
    if (!r) return conflict('no_reservation', `${u.code} has no active reservation.`);
    if (kind === 'expired') {
      if (r.expiresAt.getTime() > now.getTime()) {
        return conflict(
          'not_expired',
          `${u.code}’s reservation runs until ${dayMonth(r.expiresAt, now)}: release it instead.`,
        );
      }
    } else if (!can(user, 'units.status', { ownerId: r.agentId })) return FORBIDDEN;
    await tx
      .update(t.reservations)
      .set({
        status: kind,
        closedBy: user.actor.id,
        closedAt: now,
        closeReason: kind === 'released' ? reason || null : null,
        updatedAt: now,
      })
      .where(eq(t.reservations.id, r.id));
    await setUnitStatus(tx, u.id, 'available', now);
    await syncSoldOut(tx, { id: user.actor.id, ip: user.ip }, u.projectId, now);
    const auditId = await audit(tx, {
      actorId: user.actor.id,
      action: kind === 'released' ? 'reservation.released' : 'reservation.expired',
      entity: 'unit',
      entityId: u.id,
      before: { status: 'reserved', reservationId: r.id, expiresAt: r.expiresAt.toISOString() },
      after: { status: 'available', code: u.code, reservationId: r.id, leadId: r.leadId, ...(reason && { reason }) },
      ip: user.ip,
      at: now,
    });
    const event = await logActivityRow(
      tx,
      {
        leadId: r.leadId,
        kind: 'reservation',
        body: `${u.code} returned to Available on the website${kind === 'expired' ? ' · expiry confirmed' : ''}${reason ? ` · ${reason}` : ''}`,
        meta: {
          title: kind === 'released' ? 'Reservation released' : 'Reservation expired',
          tone: 'r',
          unitId: u.id,
          reservationId: r.id,
        },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    const back = await stepBack(tx, user, r.leadId, now);
    if (!back.length) await touch(tx, r.leadId, now);
    const [l] = await tx
      .select({ owner: t.leads.assignedUserId, stage: t.leads.stage })
      .from(t.leads)
      .where(eq(t.leads.id, r.leadId));
    const what = kind === 'released' ? 'released' : 'expired (confirmed)';
    await tell(
      tx,
      user,
      [r.agentId, l?.owner],
      'reservation',
      `${u.code}’s reservation for ${r.leadId} ${what} · back to Available`,
      unitHref(u),
    );
    return {
      ok: true,
      message:
        kind === 'released'
          ? `${u.code} released · the website now shows Available`
          : `${u.code}’s reservation expired · the website now shows Available`,
      unit: { id: u.id, status: 'available', reservation: null },
      audit: [await trailItemById(tx, auditId, now)],
      patch: l ? { stage: l.stage } : undefined,
      events: [...back, event],
    };
  });
}

export async function releaseReservation(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'units.status')) return FORBIDDEN;
  const parsed = releaseSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Check the reason.');
  return endReservation(db, user, unitId, 'released', parsed.data.reason, now);
}

/** A manager confirms that a reservation past its expiry has expired: the unit is Available everywhere at once. */
export async function confirmExpiry(
  db: Database,
  user: CrmUser,
  unitId: string,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'reservations.decide')) return FORBIDDEN;
  return endReservation(db, user, unitId, 'expired', '', now);
}

// ── Sold, and back ────────────────────────────────────────────────────────────────────────────────────────────

const sellSchema = z.object({ lead: z.string().trim().toUpperCase().max(16).default('') });

/**
 * "Mark as sold": writes the sale (the unit's price, now) for the reservation's lead and agent; a unit sold without a
 * reservation names the buyer's lead if there is one (a Sales Agent must: their own lead). The reservation completes.
 */
export async function markSold(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'units.status')) return FORBIDDEN;
  const parsed = sellSchema.safeParse(input ?? {});
  if (!parsed.success || (parsed.data.lead && !/^GS-\d{6}$/.test(parsed.data.lead))) {
    return invalid('Choose the buyer’s lead.', { lead: 'Choose the buyer’s lead.' });
  }
  return run(db, async (tx) => {
    const u = await lockUnit(tx, unitId);
    if (!u) return UNIT_NOT_FOUND;
    if (u.status === 'sold') return conflict('already_sold', `${u.code} is already sold.`);
    const r = u.status === 'reserved' ? await lockActiveReservation(tx, u.id) : null;
    let leadId: string | null = r?.leadId ?? (parsed.data.lead || null);
    let agentId: string | null = r?.agentId ?? null;
    if (r) {
      if (!can(user, 'units.status', { ownerId: r.agentId })) return FORBIDDEN;
    } else if (!leadId && !can(user, 'reservations.manage')) {
      return invalid('Choose the buyer’s lead.', { lead: 'Choose the buyer’s lead.' });
    }
    const l = leadId ? await lockLead(tx, leadId) : null;
    if (leadId && !l) return invalid(`No lead ${leadId} (it may have been merged).`, { lead: `No lead ${leadId}.` });
    if (l && !r) {
      if (!canSeeLead(user, l)) return { ...FORBIDDEN, message: 'You can sell units to your own leads only.' };
      if (l.stage === 'lost') return conflict('lead_lost', `${l.id} is lost: a Sales Manager can reopen it first.`);
      // The sale's agent: the lead's owner when a sales person, else whoever records it (when a sales person).
      agentId = (l.assignedUserId && (await salesPerson(tx, l.assignedUserId))?.id) ?? null;
    }
    if (!agentId && ['sales_manager', 'sales_agent'].includes(user.actor.role)) agentId = user.actor.id;
    leadId = l?.id ?? null;

    if (r) {
      await tx
        .update(t.reservations)
        .set({ status: 'completed', closedBy: user.actor.id, closedAt: now, updatedAt: now })
        .where(eq(t.reservations.id, r.id));
    }
    let saleId: number;
    try {
      const [sale] = await tx
        .insert(t.sales)
        .values({
          unitId: u.id,
          leadId,
          agentId,
          reservationId: r?.id ?? null,
          soldAt: now,
          priceEtb: u.priceEtb,
          createdAt: now,
          updatedAt: now,
        })
        .$returningId();
      saleId = sale!.id;
    } catch (e) {
      if (isDuplicate(e)) throw new LostRace(conflict('already_sold', `${u.code} was sold a moment ago.`));
      throw e;
    }
    await setUnitStatus(tx, u.id, 'sold', now);
    const soldOut = await syncSoldOut(tx, { id: user.actor.id, ip: user.ip }, u.projectId, now);
    const auditId = await audit(tx, {
      actorId: user.actor.id,
      action: 'unit.sold',
      entity: 'unit',
      entityId: u.id,
      before: { status: u.status, ...(r && { reservationId: r.id }) },
      after: { status: 'sold', code: u.code, saleId, leadId, agentId, priceEtb: u.priceEtb },
      ip: user.ip,
      at: now,
    });
    const events: TimelineItem[] = [];
    let stage: t.LeadStage | undefined;
    if (l) {
      events.push(
        await logActivityRow(
          tx,
          {
            leadId: l.id,
            kind: 'reservation',
            body: `Sale recorded${u.priceEtb ? ` · ETB ${priceM(u.priceEtb)}M` : ''} · website status set to Sold`,
            meta: { title: `${u.code} sold`, unitId: u.id, saleId },
            byUserId: user.actor.id,
            at: now,
          },
          now,
        ),
      );
      stage = l.stage;
      if (l.stage !== 'sold') {
        events.unshift(await applyStage(tx, user, l, 'sold', now));
        stage = 'sold';
      } else await touch(tx, l.id, now);
    }
    await tell(
      tx,
      user,
      [agentId, l?.assignedUserId],
      'sale',
      `${u.code} sold${leadId ? ` to ${leadId}` : ''}${u.priceEtb ? ` · ETB ${priceM(u.priceEtb)}M` : ''}`,
      unitHref(u),
    );
    return {
      ok: true,
      message: `${u.code} marked as sold · the website now shows Sold${soldOut ? ` · every unit of ${soldOut.name} is sold: it is now Sold out` : ''}`,
      unit: { id: u.id, status: 'sold', reservation: null },
      audit: [await trailItemById(tx, auditId, now)],
      patch: stage ? { stage } : undefined,
      events,
    };
  });
}

const unsellSchema = z.object({
  reason: z.string().trim().max(255, 'Keep the reason under 255 characters.').default(''),
});

/** "Return to Available": voids the live sale (a unit sold before the CRM has none) with the reason; managers only. */
export async function unsellUnit(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'reservations.unsell')) return FORBIDDEN;
  const parsed = unsellSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Check the reason.');
  const reason = parsed.data.reason;
  if (!reason) {
    const message = 'Give the reason: it is kept in the audit trail.';
    return { ...invalid(message, { reason: message }), error: 'reason_required' };
  }
  return run(db, async (tx) => {
    const u = await lockUnit(tx, unitId);
    if (!u) return UNIT_NOT_FOUND;
    if (u.status !== 'sold') return conflict('not_sold', `${u.code} is ${statusText(u.status)}, not sold.`);
    const sale = await lockLiveSale(tx, u.id);
    if (sale) {
      await tx
        .update(t.sales)
        .set({ voidedAt: now, voidReason: reason, updatedAt: now })
        .where(eq(t.sales.id, sale.id));
    }
    await setUnitStatus(tx, u.id, 'available', now);
    const reopened = await syncSoldOut(tx, { id: user.actor.id, ip: user.ip }, u.projectId, now);
    const auditId = await audit(tx, {
      actorId: user.actor.id,
      action: 'unit.unsold',
      entity: 'unit',
      entityId: u.id,
      before: { status: 'sold', ...(sale && { saleId: sale.id, leadId: sale.leadId }) },
      after: { status: 'available', code: u.code, reason },
      ip: user.ip,
      at: now,
    });
    const events: TimelineItem[] = [];
    let stage: t.LeadStage | undefined;
    if (sale?.leadId) {
      events.push(
        await logActivityRow(
          tx,
          {
            leadId: sale.leadId,
            kind: 'reservation',
            body: `${u.code} returned to Available on the website · ${reason}`,
            meta: { title: 'Sale voided', tone: 'r', unitId: u.id, saleId: sale.id },
            byUserId: user.actor.id,
            at: now,
          },
          now,
        ),
      );
      const back = await stepBack(tx, user, sale.leadId, now);
      if (!back.length) await touch(tx, sale.leadId, now);
      events.unshift(...back);
      const [l] = await tx.select({ stage: t.leads.stage }).from(t.leads).where(eq(t.leads.id, sale.leadId));
      stage = l?.stage;
    }
    await tell(
      tx,
      user,
      [sale?.agentId],
      'sale',
      `${u.code}’s sale voided · back to Available · ${reason}`,
      unitHref(u),
    );
    return {
      ok: true,
      message: `${u.code} returned to Available · the reason is in the audit trail${reopened ? ` · ${reopened.name} is no longer Sold out` : ''}`,
      unit: { id: u.id, status: 'available', reservation: null },
      audit: [await trailItemById(tx, auditId, now)],
      patch: stage ? { stage } : undefined,
      events,
    };
  });
}

// ── "On website" ──────────────────────────────────────────────────────────────────────────────────────────────

const websiteSchema = z.object({ live: z.boolean() });

/** Why a listing can't be published yet (no title, no photo), or null. */
export async function listingNotReady(db: DbOrTx, listingId: string): Promise<string | null> {
  const [l] = await db
    .select({
      title: t.listings.title,
      cover: t.listings.coverMediaId,
      photos: sql<number>`(select count(*) from listing_images li where li.listing_id = ${t.listings.id})`.mapWith(
        Number,
      ),
    })
    .from(t.listings)
    .where(eq(t.listings.id, listingId));
  if (!l) return null;
  if (!l.title?.en?.trim()) return `${listingId} needs a title before it can go on the website.`;
  if (!l.photos && !l.cover) return `${listingId} needs at least one photo before it can go on the website.`;
  return null;
}

/**
 * The table's "On website" switch: a unit with a listing publishes or hides that listing (the same switch as Website
 * listings' visibility); a unit without one is shown or left out where the website picks a unit of its type. Not a
 * status change: a Content Editor may use it (`catalogue.edit`).
 */
export async function setOnWebsite(
  db: Database,
  user: CrmUser,
  unitId: string,
  input: unknown,
  now = new Date(),
): Promise<InventoryOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = websiteSchema.safeParse(input);
  if (!parsed.success) return invalid('Choose whether the unit is on the website.');
  const { live } = parsed.data;
  return run(db, async (tx) => {
    const u = await lockUnit(tx, unitId);
    if (!u) return UNIT_NOT_FOUND;
    const was = u.listingId ? !!u.listingPublished : u.onWebsite;
    if (was === live) {
      return {
        ok: true,
        message: `${u.code} is already ${live ? 'on' : 'off'} the website`,
        unit: { id: u.id, live },
        audit: [],
      };
    }
    if (u.listingId) {
      // A listing goes on the website with a title and a photo (its card and page need both).
      if (live) {
        const notReady = await listingNotReady(tx, u.listingId);
        if (notReady) return conflict('not_ready', notReady);
      }
      await tx
        .update(t.listings)
        .set({ published: live, lastEditedBy: user.actor.id, updatedAt: now })
        .where(eq(t.listings.id, u.listingId));
      await touchUnit(tx, u.id, now);
    } else {
      await tx.update(t.units).set({ onWebsite: live, updatedAt: now }).where(eq(t.units.id, u.id));
    }
    const auditId = await audit(tx, {
      actorId: user.actor.id,
      action: 'unit.visibility_changed',
      entity: 'unit',
      entityId: u.id,
      before: { live: was },
      after: { live, code: u.code, ...(u.listingId && { listingId: u.listingId }) },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      message: live ? `${u.code} is on the website` : `${u.code} is hidden from the website`,
      unit: { id: u.id, live },
      audit: [await trailItemById(tx, auditId, now)],
    };
  });
}
