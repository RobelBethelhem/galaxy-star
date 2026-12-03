// The sales stage of a lead (design/CrmLead.dc.html: the stepper, "Mark lost", "Reopen lead"; Req §5.2). The Pipeline
// moves cards with the same service. Every change locks the lead, checks the permission on the record, writes the
// stage with its timeline entry and its audit event (`lead.stage_changed`, `lead.reopened`) in one transaction, bumps
// `updated_at` and answers with what the screen shows.
//
// Allowed moves (enforced here, whatever the client sends):
// - between the open stages (New, Contacted, Qualified, Site visit, Negotiation), either way;
// - never to Reserved or Sold, and never back from them: the stage follows the unit's reservation or sale, which
//   only Units & reservations changes (src/server/inventory/*, Phase 3; units.status is the single source of truth);
// - to Lost only through `markLost`, with a reason from LOST_REASONS (plan §4 deviation 6), and not while the lead
//   holds a reservation or a sale;
// - out of Lost only through `reopenLead`, for Sales Manager and above (`leads.reopen`), back to the stage it was
//   lost from.
import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import * as z from 'zod';
import {
  LOST_REASONS,
  OPEN_STAGES,
  STAGE_LABELS,
  type LostReason,
  type OpenStage,
  type ProfilePatch,
  type TimelineItem,
} from '@/lib/crm/lead-profile';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx, Tx } from '@/server/db/types';
import { notify } from '@/server/notifications';
import { logActivityRow } from './feed';
import { FORBIDDEN, NOT_FOUND, conflict, invalid, lockLead, type Refused } from './manage';

export type ProfileDone = { ok: true; message: string; patch?: ProfilePatch; events?: TimelineItem[] };
export type ProfileOutcome = ProfileDone | Refused;

const isOpen = (s: t.LeadStage): s is OpenStage => (OPEN_STAGES as readonly string[]).includes(s);

/** Why a stepper move is refused, or null when it is allowed. */
export function stageMoveRefusal(id: string, from: t.LeadStage, to: t.LeadStage): Refused | null {
  if (from === to) return null;
  if (from === 'lost') return conflict('closed', `${id} is lost: a Sales Manager can reopen it first.`);
  if (from === 'sold') return conflict('inventory', `${id} is sold: a sale is undone in Units & reservations.`);
  if (to === 'lost') return invalid('Mark the lead lost with a reason.');
  if (from === 'reserved') {
    return conflict('inventory', `${id} holds a reservation: release it in Units & reservations first.`);
  }
  if (!isOpen(to)) {
    return conflict('inventory', 'Reserving and selling happen in Units & reservations, with the unit.');
  }
  return null;
}

const stageSchema = z.object({ stage: z.enum(t.LEAD_STAGES) });

/** The stepper: New … Negotiation, either way. */
export async function changeStage(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = stageSchema.safeParse(input);
  if (!parsed.success) return invalid('Choose a stage.');
  const to = parsed.data.stage;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const refused = stageMoveRefusal(id, l.stage, to);
    if (refused) return refused;
    if (l.stage === to) return { ok: true, message: `${id} is already at ${STAGE_LABELS[to]}`, patch: { stage: to } };
    const event = await applyStage(tx, user, l, to, now);
    return {
      ok: true,
      message: `${id} moved to ${STAGE_LABELS[to]} · logged in the audit trail`,
      patch: { stage: to },
      events: [event],
    };
  });
}

/**
 * Writes an allowed move (checked with `stageMoveRefusal` first) inside the caller's transaction, the lead locked and
 * its permission checked: the stage, the first response, the timeline entry and `lead.stage_changed`. The stepper, the
 * Pipeline and a site visit's outcome (src/server/visits/visits.ts) all go through it.
 */
export async function applyStage(
  tx: Tx,
  user: CrmUser,
  l: { id: string; stage: t.LeadStage; firstResponseAt: Date | null },
  to: t.LeadStage,
  now: Date,
): Promise<TimelineItem> {
  await tx
    .update(t.leads)
    .set({
      stage: to,
      // Moving a lead past New is a response to it (the SLA counts it as such).
      ...(to !== 'new' && !l.firstResponseAt && { firstResponseAt: now }),
      updatedAt: now,
    })
    .where(eq(t.leads.id, l.id));
  const event = await logActivityRow(
    tx,
    {
      leadId: l.id,
      kind: 'stage_change',
      body: `${STAGE_LABELS[l.stage]} → ${STAGE_LABELS[to]} · logged in audit trail`,
      meta: { from: l.stage, to },
      byUserId: user.actor.id,
      at: now,
    },
    now,
  );
  await audit(tx, {
    actorId: user.actor.id,
    action: 'lead.stage_changed',
    entity: 'lead',
    entityId: l.id,
    before: { stage: l.stage },
    after: { stage: to },
    ip: user.ip,
    at: now,
  });
  return event;
}

const lostSchema = z.object({
  reason: z.enum(Object.keys(LOST_REASONS) as [LostReason, ...LostReason[]]),
  detail: z.string().trim().max(1000).optional(),
});

/** "Confirm lost": a reason is required (the Lost Lead report). */
export async function markLost(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = lostSchema.safeParse(input);
  if (!parsed.success) {
    const message = 'Choose a loss reason to continue.';
    return { ...invalid(message, { reason: message }), error: 'reason_required' };
  }
  const { reason, detail } = parsed.data;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    if (l.stage === 'lost') return conflict('already_lost', `${id} is already lost.`);
    if (!isOpen(l.stage)) {
      return conflict(
        'inventory',
        l.stage === 'sold'
          ? `${id} is sold: a sale is undone in Units & reservations.`
          : `${id} holds a reservation: release it in Units & reservations first.`,
      );
    }
    await tx
      .update(t.leads)
      .set({ stage: 'lost', lostReason: reason, lostReasonDetail: detail || null, updatedAt: now })
      .where(eq(t.leads.id, id));
    const event = await logActivityRow(
      tx,
      {
        leadId: id,
        kind: 'lost',
        body: `Reason: ${LOST_REASONS[reason]}${detail ? ` · ${detail}` : ''}`,
        meta: { from: l.stage, reason },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.stage_changed',
      entity: 'lead',
      entityId: id,
      before: { stage: l.stage },
      after: { stage: 'lost', lostReason: reason },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      message: `${id} marked lost · ${LOST_REASONS[reason]}`,
      patch: { stage: 'lost', lostFrom: l.stage, lostReason: LOST_REASONS[reason] },
      events: [event],
    };
  });
}

/** The stage a lost lead was lost from (its latest "Marked lost" entry), else where its history puts it. */
export async function lostFromOf(db: DbOrTx, lead: { id: string; firstResponseAt: Date | null }): Promise<OpenStage> {
  const [row] = await db
    .select({ meta: t.leadActivities.meta })
    .from(t.leadActivities)
    .where(and(eq(t.leadActivities.leadId, lead.id), eq(t.leadActivities.kind, 'lost')))
    .orderBy(desc(t.leadActivities.at), desc(t.leadActivities.id))
    .limit(1);
  const from = (row?.meta as { from?: string } | undefined)?.from;
  if (from && isOpen(from as t.LeadStage)) return from as OpenStage;
  return lead.firstResponseAt ? 'contacted' : 'new';
}

/** "Reopen lead": Sales Manager and above; back to the stage it was lost from. */
export async function reopenLead(db: Database, user: CrmUser, id: string, now = new Date()): Promise<ProfileOutcome> {
  if (!can(user, 'leads.reopen')) return FORBIDDEN;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'leads.reopen', { ownerId: l.assignedUserId })) return FORBIDDEN;
    if (l.stage === 'sold') return conflict('inventory', `${id} is sold: a sale is undone in Units & reservations.`);
    if (l.stage !== 'lost') return conflict('not_lost', `${id} is not lost.`);
    const [row] = await tx.select({ reason: t.leads.lostReason }).from(t.leads).where(eq(t.leads.id, id));
    const to = await lostFromOf(tx, l);
    await tx
      .update(t.leads)
      .set({ stage: to, lostReason: null, lostReasonDetail: null, updatedAt: now })
      .where(eq(t.leads.id, id));
    const event = await logActivityRow(
      tx,
      {
        leadId: id,
        kind: 'reopened',
        body: `Back to ${STAGE_LABELS[to]}`,
        meta: { to, reason: row?.reason ?? null },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.reopened',
      entity: 'lead',
      entityId: id,
      before: { stage: 'lost', lostReason: row?.reason ?? null },
      after: { stage: to },
      ip: user.ip,
      at: now,
    });
    if (l.assignedUserId && l.assignedUserId !== user.actor.id) {
      await notify(tx, {
        userIds: [l.assignedUserId],
        kind: 'lead.reopened',
        title: `${id}${l.name ? ` · ${l.name}` : ''} was reopened (${STAGE_LABELS[to]})`,
        href: `/admin/leads/${id}`,
      });
    }
    return {
      ok: true,
      message: `${id} reopened · back to ${STAGE_LABELS[to]}`,
      patch: { stage: to, lostReason: null },
      events: [event],
    };
  });
}
