// The customer profile's daily work on a lead (design/CrmLead.dc.html): "Log activity" (note, call, WhatsApp, email,
// task), "Add next action" (a follow-up task with a date and time), the "Next follow-up" card (mark done, undo,
// "Tomorrow 18:00", "Next week") and the priority. Same contract as ./stage.ts: permission on the record, one
// transaction with the timeline entry and the audit event, `updated_at` bumped, the screen's change in the answer.
import 'server-only';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import * as z from 'zod';
import {
  ACTIVITY_KINDS,
  ACTIVITY_TABS,
  NEXT_ACTIONS,
  PRIORITY_LABELS,
  TASK_ACTIONS,
  type NextAction,
  type TaskView,
  type TimelineItem,
} from '@/lib/crm/lead-profile';
import { addisAt, addisDay, addisWeekday, dueText, fromAddis, hhmm, weekdayDate } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx, Tx } from '@/server/db/types';
import { notify } from '@/server/notifications';
import { logActivityRow } from './feed';
import { shortName } from './inbox';
import { FORBIDDEN, NOT_FOUND, invalid, lockLead, touch } from './manage';
import type { ProfileOutcome } from './stage';

// ── The follow-up card ────────────────────────────────────────────────────────────────────────────────────────

type TaskRow = {
  id: number;
  title: string;
  dueAt: Date;
  completedAt: Date | null;
  ownerName: string | null;
  creatorName: string | null;
  createdBy: string | null;
};

/** An open follow-up's due chip: "Overdue 1 day", "Overdue 3 h", "Today 16:00", "Tomorrow 18:00", "Mon 9 Nov". */
export function dueChip(dueAt: Date, now = new Date()): { due: string; late: boolean } {
  if (dueAt < now) {
    const days = addisDay(now) - addisDay(dueAt);
    const mins = Math.floor((now.getTime() - dueAt.getTime()) / 60_000);
    const due =
      days >= 1
        ? `Overdue ${days} day${days === 1 ? '' : 's'}`
        : mins >= 60
          ? `Overdue ${Math.floor(mins / 60)} h`
          : `Overdue ${Math.max(1, mins)} min`;
    return { due, late: true };
  }
  const days = addisDay(dueAt) - addisDay(now);
  const due = days === 0 ? `Today ${hhmm(dueAt)}` : days === 1 ? `Tomorrow ${hhmm(dueAt)}` : weekdayDate(dueAt, now);
  return { due, late: false };
}

/** The follow-up card's task: its due chip (or "Done"), who it is for and who created it. */
export function taskView(r: TaskRow, now = new Date()): TaskView {
  const done = !!r.completedAt;
  const { due, late } = done ? { due: 'Done', late: false } : dueChip(r.dueAt, now);
  const owner = shortName(r.ownerName) || 'nobody';
  const creator = r.createdBy ? shortName(r.creatorName) || 'former staff' : 'system';
  return { id: r.id, title: r.title, sub: `Assigned to ${owner} · created by ${creator}`, due, late, done };
}

const ownerUser = alias(t.users, 'task_owner');
const creatorUser = alias(t.users, 'task_creator');
const taskRows = (db: DbOrTx) =>
  db
    .select({
      id: t.tasks.id,
      title: t.tasks.title,
      dueAt: t.tasks.dueAt,
      completedAt: t.tasks.completedAt,
      createdBy: t.tasks.createdBy,
      ownerName: ownerUser.name,
      creatorName: creatorUser.name,
    })
    .from(t.tasks)
    .leftJoin(ownerUser, eq(ownerUser.id, t.tasks.ownerId))
    .leftJoin(creatorUser, eq(creatorUser.id, t.tasks.createdBy));

/** "Next follow-up": the lead's earliest open task (plan §4 deviation 5). */
export async function nextFollowUp(db: DbOrTx, leadId: string, now = new Date()): Promise<TaskView | null> {
  const [row] = await taskRows(db)
    .where(and(eq(t.tasks.leadId, leadId), isNull(t.tasks.completedAt)))
    .orderBy(asc(t.tasks.dueAt), asc(t.tasks.id))
    .limit(1);
  return row ? taskView(row, now) : null;
}

async function taskById(db: DbOrTx, leadId: string, taskId: number, now: Date): Promise<TaskView | null> {
  const [row] = await taskRows(db).where(and(eq(t.tasks.id, taskId), eq(t.tasks.leadId, leadId)));
  return row ? taskView(row, now) : null;
}

/** Today 18:00 while that is ahead, else tomorrow 10:00 (a task typed in "Log activity" has no date of its own). */
const defaultDue = (now: Date) =>
  addisAt(now, 0, '18:00') > now ? addisAt(now, 0, '18:00') : addisAt(now, 1, '10:00');
/** "Next week": Monday 09:00 of the coming week. */
const nextMonday = (now: Date) => addisAt(now, (8 - addisWeekday(now)) % 7 || 7, '09:00');

async function notifyTaskOwner(
  tx: Tx,
  user: CrmUser,
  lead: { id: string; name: string },
  ownerId: string,
  title: string,
  due: Date,
  now: Date,
) {
  if (ownerId === user.actor.id) return;
  await notify(tx, {
    userIds: [ownerId],
    kind: 'task.created',
    title: `${title} · ${lead.id}${lead.name ? ` ${lead.name}` : ''} · ${dueText(due, now)}`,
    href: `/admin/leads/${lead.id}`,
  });
}

// ── Log activity ──────────────────────────────────────────────────────────────────────────────────────────────

const activitySchema = z.object({
  kind: z.enum(ACTIVITY_KINDS as [string, ...string[]]),
  text: z.string().trim().min(1, 'Write what happened first.').max(2000, 'Keep it under 2,000 characters.'),
});
/** Contacts that count as a response to the lead (its SLA, New → Contacted). */
const CONTACTS = new Set(['call', 'whatsapp', 'email']);

/** "Save note", "Save call log"…: the entry; a call, WhatsApp or email answers a New lead; a task becomes a task. */
export async function logActivity(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Check the entry.');
  const { kind, text } = parsed.data;
  const tab = ACTIVITY_TABS.find((x) => x[0] === kind)!;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const events: TimelineItem[] = [];
    let taskId: number | null = null;
    if (kind === 'task') {
      const ownerId = l.assignedUserId ?? user.actor.id;
      const due = defaultDue(now);
      const title = text.replace(/\s+/g, ' ').slice(0, 255);
      const [created] = await tx
        .insert(t.tasks)
        .values({
          leadId: id,
          ownerId,
          kind: 'other',
          title,
          dueAt: due,
          createdBy: user.actor.id,
          createdAt: now,
          updatedAt: now,
        })
        .$returningId();
      taskId = created!.id;
      await notifyTaskOwner(tx, user, l, ownerId, title, due, now);
      await audit(tx, {
        actorId: user.actor.id,
        action: 'task.created',
        entity: 'lead',
        entityId: id,
        after: { taskId, title, dueAt: due.toISOString(), ownerId },
        ip: user.ip,
        at: now,
      });
    }
    events.push(
      await logActivityRow(
        tx,
        {
          leadId: id,
          kind,
          body: text,
          meta: { title: `${tab[1]} added`, ...(taskId && { taskId }) },
          byUserId: user.actor.id,
          at: now,
        },
        now,
      ),
    );
    let stage: t.LeadStage | undefined;
    if (CONTACTS.has(kind) && !l.firstResponseAt) {
      stage = l.stage === 'new' ? 'contacted' : undefined;
      await tx
        .update(t.leads)
        .set({ firstResponseAt: now, ...(stage && { stage }) })
        .where(eq(t.leads.id, id));
      if (stage) {
        events.unshift(
          await logActivityRow(
            tx,
            {
              leadId: id,
              kind: 'stage_change',
              body: 'New → Contacted · logged in audit trail',
              meta: { from: 'new', to: 'contacted' },
              byUserId: user.actor.id,
              at: new Date(now.getTime() + 1),
            },
            now,
          ),
        );
        await audit(tx, {
          actorId: user.actor.id,
          action: 'lead.stage_changed',
          entity: 'lead',
          entityId: id,
          before: { stage: 'new' },
          after: { stage },
          ip: user.ip,
          at: now,
        });
      }
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.activity_logged',
      entity: 'lead',
      entityId: id,
      after: { kind },
      ip: user.ip,
      at: now,
    });
    await touch(tx, id, now);
    return {
      ok: true,
      message: `${tab[1]} saved`,
      patch: { ...(stage && { stage }), ...(taskId && { task: await nextFollowUp(tx, id, now) }) },
      events,
    };
  });
}

// ── Add next action ───────────────────────────────────────────────────────────────────────────────────────────

const taskSchema = z.object({
  kind: z.enum(Object.keys(NEXT_ACTIONS) as [NextAction, ...NextAction[]]),
  date: z.string(),
  time: z.string(),
});

/** "Add “Send brochure” task": a follow-up for the lead's owner (or whoever adds it) at the date and time chosen. */
export async function createTask(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return invalid('Choose the next action, a date and a time.');
  const due = fromAddis(parsed.data.date, parsed.data.time);
  if (!due) return invalid('Choose a valid date and time.', { due: 'Choose a valid date and time.' });
  if (due.getTime() < now.getTime() - 60_000) {
    return invalid('Choose a date and time that is still ahead.', {
      due: 'Choose a date and time that is still ahead.',
    });
  }
  const kind = parsed.data.kind;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const added = await addNextAction(tx, user, l, kind, due, now);
    await touch(tx, id, now);
    return {
      ok: true,
      message: `${added.title} · ${dueText(due, now)} · reminder for ${added.ownerId === user.actor.id ? 'you' : added.ownerName}`,
      patch: { task: await nextFollowUp(tx, id, now) },
      events: [added.event],
    };
  });
}

/** An Addis date and time for a next action, checked as "Add next action" checks it: valid, and still ahead. */
export function nextActionDue(date: string, time: string, now: Date): { due: Date } | { error: string } {
  const due = fromAddis(date, time);
  if (!due) return { error: 'Choose a valid date and time.' };
  if (due.getTime() < now.getTime() - 60_000) return { error: 'Choose a date and time that is still ahead.' };
  return { due };
}

/**
 * The follow-up task for the lead's owner (or whoever adds it), its timeline entry, the owner's notification and
 * `task.created`, inside the caller's transaction (the lead locked and its permission checked): "Add next action" and
 * a site visit's outcome (src/server/visits/visits.ts).
 */
export async function addNextAction(
  tx: Tx,
  user: CrmUser,
  l: { id: string; name: string; assignedUserId: string | null; listingId: string | null },
  kind: NextAction,
  due: Date,
  now: Date,
): Promise<{ taskId: number; title: string; ownerId: string; ownerName: string; event: TimelineItem }> {
  const title = NEXT_ACTIONS[kind];
  const ownerId = l.assignedUserId ?? user.actor.id;
  const [created] = await tx
    .insert(t.tasks)
    .values({
      leadId: l.id,
      ownerId,
      kind,
      title,
      dueAt: due,
      listingId: l.listingId,
      createdBy: user.actor.id,
      createdAt: now,
      updatedAt: now,
    })
    .$returningId();
  const [owner] = await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, ownerId));
  const event = await logActivityRow(
    tx,
    {
      leadId: l.id,
      kind: 'task',
      body: `${title} · ${weekdayDate(due, now)}, ${hhmm(due)} · ${shortName(owner?.name)}`,
      meta: { taskId: created!.id },
      byUserId: user.actor.id,
      at: now,
    },
    now,
  );
  await notifyTaskOwner(tx, user, l, ownerId, title, due, now);
  await audit(tx, {
    actorId: user.actor.id,
    action: 'task.created',
    entity: 'lead',
    entityId: l.id,
    after: { taskId: created!.id, kind, dueAt: due.toISOString(), ownerId },
    ip: user.ip,
    at: now,
  });
  return { taskId: created!.id, title, ownerId, ownerName: shortName(owner?.name), event };
}

// ── The follow-up card's buttons ──────────────────────────────────────────────────────────────────────────────

const taskActionSchema = z.object({ action: z.enum(TASK_ACTIONS) });

/** "Mark done", "Undo", "Tomorrow 18:00", "Next week" (a moved task is open again). Answers with the task's new state. */
export async function updateTask(
  db: Database,
  user: CrmUser,
  id: string,
  taskId: number,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = taskActionSchema.safeParse(input);
  if (!parsed.success) return invalid('Unknown task action.');
  const { action } = parsed.data;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const [task] = await tx
      .select({ id: t.tasks.id, dueAt: t.tasks.dueAt, completedAt: t.tasks.completedAt, title: t.tasks.title })
      .from(t.tasks)
      .where(and(eq(t.tasks.id, taskId), eq(t.tasks.leadId, id)))
      .for('update');
    if (!task) return { ...NOT_FOUND, message: 'This follow-up no longer exists.' };
    const set: Partial<typeof t.tasks.$inferInsert> = { updatedAt: now };
    let auditAction: 'task.completed' | 'task.reopened' | 'task.rescheduled';
    let message: string;
    if (action === 'done') {
      set.completedAt = task.completedAt ?? now;
      auditAction = 'task.completed';
      message = `“${task.title}” done`;
    } else if (action === 'undo') {
      set.completedAt = null;
      auditAction = 'task.reopened';
      message = `“${task.title}” is open again`;
    } else {
      set.dueAt = action === 'tomorrow' ? addisAt(now, 1, '18:00') : nextMonday(now);
      set.completedAt = null;
      auditAction = 'task.rescheduled';
      message = `“${task.title}” moved to ${dueText(set.dueAt, now)}`;
    }
    await tx.update(t.tasks).set(set).where(eq(t.tasks.id, taskId));
    await audit(tx, {
      actorId: user.actor.id,
      action: auditAction,
      entity: 'lead',
      entityId: id,
      before: { taskId, dueAt: task.dueAt.toISOString(), done: !!task.completedAt },
      after: {
        taskId,
        dueAt: (set.dueAt ?? task.dueAt).toISOString(),
        done: set.completedAt !== undefined ? !!set.completedAt : !!task.completedAt,
      },
      ip: user.ip,
      at: now,
    });
    await touch(tx, id, now);
    return { ok: true, message, patch: { task: await taskById(tx, id, taskId, now) } };
  });
}

// ── Priority ──────────────────────────────────────────────────────────────────────────────────────────────────

const prioritySchema = z.object({ priority: z.enum(t.PRIORITIES) });

export async function setPriority(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ProfileOutcome> {
  if (!can(user, 'pipeline.edit')) return FORBIDDEN;
  const parsed = prioritySchema.safeParse(input);
  if (!parsed.success) return invalid('Choose High, Medium or Low.');
  const { priority } = parsed.data;
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, id);
    if (!l) return NOT_FOUND;
    if (!can(user, 'pipeline.edit', { ownerId: l.assignedUserId })) return FORBIDDEN;
    const [row] = await tx.select({ priority: t.leads.priority }).from(t.leads).where(eq(t.leads.id, id));
    const before = row!.priority;
    if (before === priority)
      return { ok: true, message: `Priority is already ${PRIORITY_LABELS[priority]}`, patch: { priority } };
    await tx.update(t.leads).set({ priority, updatedAt: now }).where(eq(t.leads.id, id));
    const event = await logActivityRow(
      tx,
      {
        leadId: id,
        kind: 'system',
        body: `${PRIORITY_LABELS[before]} → ${PRIORITY_LABELS[priority]}`,
        meta: { title: 'Priority changed', before, after: priority },
        byUserId: user.actor.id,
        at: now,
      },
      now,
    );
    await audit(tx, {
      actorId: user.actor.id,
      action: 'lead.priority_changed',
      entity: 'lead',
      entityId: id,
      before: { priority: before },
      after: { priority },
      ip: user.ip,
      at: now,
    });
    return { ok: true, message: `Priority set to ${PRIORITY_LABELS[priority]}`, patch: { priority }, events: [event] };
  });
}
