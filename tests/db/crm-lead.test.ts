// The customer profile against the test database (plan Phase 2 "CrmLead"; docs/lead-attribution.md §1, §3.3–3.4):
// the seeded GS-000123 as the design draws it, scoping per role, the stage stepper's allowed moves (audited), "mark
// lost" always with a reason, reopen for Sales Manager and above only, the activity log, tasks (create, done, undo,
// move), priority, and a website lead's source, visits and journey. Rebuilds DATABASE_URL_TEST before it starts.
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import type { EventPayload, TouchPayload } from '../../src/lib/attribution/events';
import { addisAt, addisDate, addisWeekday, hhmm } from '../../src/lib/crm/time';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { createTask, logActivity, setPriority, updateTask } from '../../src/server/leads/followups';
import { intake } from '../../src/server/leads/intake';
import { assignLead } from '../../src/server/leads/manage';
import { loadLeadProfile } from '../../src/server/leads/profile';
import { changeStage, markLost, reopenLead } from '../../src/server/leads/stage';
import { makeStaff } from '../support/crm-auth';

const MIN = 60_000;
let conn: Connection;

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  await conn?.close();
});

const asUser = (u: { id: string; name: string; email: string; role: Role }): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly: false,
  actor: { id: u.id, name: u.name, email: u.email, role: u.role },
  viewAs: null,
  sessionId: 'test',
  twoFactorEnabled: true,
  ip: '127.0.0.1',
});
async function crmUser(role: Role): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
async function seeded(email: string): Promise<CrmUser> {
  const [u] = await conn.db.select().from(t.users).where(eq(t.users.email, email));
  return asUser({ id: u!.id, name: u!.name, email: u!.email, role: u!.role });
}
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const auditOf = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));
const profile = async (user: CrmUser, id: string, now = new Date()) => {
  const res = await loadLeadProfile(conn.db, user, id, now);
  if (res.status !== 'ok') throw new Error(`${id}: ${res.status}`);
  return res.profile;
};

const hex = () => randomBytes(16).toString('hex');
let counter = 0;
const freshPhone = () => `0914 ${String(300_000 + ++counter).padStart(6, '0')}`;
const touch = (lp: string, at: number, extra: Partial<TouchPayload> = {}): TouchPayload => ({
  s: hex(),
  at,
  lp,
  ...extra,
});
const event = (type: EventPayload['t'], p: string, at: number, extra: Partial<EventPayload> = {}): EventPayload => ({
  t: type,
  at,
  p,
  ...extra,
});
/** A website enquiry through the real intake. */
async function enquiry(form: string, body: Record<string, unknown>, now = new Date()) {
  const res = await intake(
    conn.db,
    { form, locale: 'en', page: '/properties', ...body },
    {
      ip: `10.30.${Math.floor(++counter / 250)}.${counter % 250}`,
      userAgent: 'Mozilla/5.0 Chrome/141',
      siteHosts: [],
      now,
    },
  );
  expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true });
  return lead((res.body as { reference: string }).reference);
}
/** A plain website lead, owned by `owner` when given. */
async function freshLead(owner?: CrmUser, stage: t.LeadStage = 'new') {
  const l = await enquiry('brief', { fields: { name: 'Profile Test', phone: freshPhone() } });
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: owner?.id ?? null, stage, ...(stage === 'lost' && { lostReason: 'other' }) })
    .where(eq(t.leads.id, l.id));
  return l.id;
}

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let other: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager');
  agent = await crmUser('sales_agent');
  other = await crmUser('sales_agent');
});

describe('the seeded profile (GS-000123, as the design draws it)', () => {
  it('has the design’s contact, details, attribution, timeline, follow-up and visits', async () => {
    const p = await profile(admin, 'GS-000123');
    expect(p).toMatchObject({ name: 'Abel Girma', ini: 'AG', stage: 'negotiation', priority: 'high' });
    expect(p.sub).toMatch(
      /^GS-000123 · Diaspora buyer · Washington DC, USA · created \d+ \w{3} \d{4} from Facebook Lead Ad$/,
    );
    expect(p.contact).toMatchObject({
      phone: '+1 202 555 7741',
      whatsapp: '+1 202 555 7741',
      verified: true,
      email: 'abel.girma@example.com',
      prefers: 'WhatsApp, evenings ET',
      language: 'English · አማርኛ',
      telHref: 'tel:+12025557741',
      waHref: 'https://wa.me/12025557741',
    });
    expect(p.contact.timeZone).toMatch(/^Eastern Time \(Addis −[78] h\)$/);
    expect(p.details).toEqual({ company: null, purpose: 'Investment', budget: 'ETB 50M – 60M' });
    expect(p.owners[0]!.label).toBe('Yonas Kebede · Diaspora desk');
    expect(p.property).toMatchObject({ title: 'Bole Sky Penthouse · PH-1801', status: 'Available', pillCls: 'p p-ok' });
    expect(p.property!.sub).toBe('Project: Bole Sky Residences · 296 m² · ETB 58.5M');
    const facts = Object.fromEntries(p.attribution.facts.map((f) => [f.k, f.v]));
    expect(facts).toMatchObject({
      Source: 'Facebook',
      Campaign: 'Diaspora Q4 · Lead Ad',
      'Pages viewed': '7 · 3 sessions',
    });
    expect(facts['First touch']).toMatch(/^Facebook Lead Ad · \d+ \w{3}$/);
    expect(facts['Last touch']).toMatch(/^Website · payment plan · \d+ \w{3}$/);
    expect(p.attribution.utm.map((u) => `${u.k}=${u.v}`)).toEqual([
      'utm_source=facebook',
      'utm_medium=paid_social',
      'utm_campaign=diaspora_q4',
      'utm_content=penthouse_video',
      'landing=/properties/GS-P-0151',
    ]);
    expect(p.attribution.visits).toHaveLength(3);
    expect(p.attribution.visits[0]!.v).toContain('Sent a Facebook lead form · diaspora_q4 → Property page · 3 pages');
    expect(p.timeline.map((e) => [e.title, e.by, e.tone])).toEqual([
      ['Follow-up overdue', 'System', 'r'],
      ['Used the payment plan calculator', 'Website', 'g'],
      ['Video site visit completed', 'Yonas K.', 'gr'],
      ['Stage changed', 'Yonas K.', ''],
      ['Brochure sent on WhatsApp', 'Yonas K.', ''],
      ['Lead created', 'Facebook Lead Ad', 'g'],
    ]);
    expect(p.task).toMatchObject({
      title: 'Call Abel — payment schedule',
      due: 'Overdue 1 day',
      late: true,
      done: false,
      sub: 'Assigned to Yonas K. · created by system',
    });
    expect(p.visits.map((v) => [v.title, v.status])).toEqual([
      ['Video tour · PH-1801', 'Completed'],
      ['Representative visit · PH-1801', 'Scheduled'],
    ]);
    expect(p.visits[0]!.sub).toMatch(/^\d+ \w{3}, 18:00 Addis · Yonas K\. · 42 min · recording shared$/);
    expect(p.visits[1]!.sub).toMatch(/^\w{3} \d+ \w{3}, 18:00 · brother \(POA\) on site$/);
    expect(p.reservation).toBeNull();
    expect(p.unitCode).toBe('PH-1801');
  });
});

describe('scoping', () => {
  it('lets the owner agent in, sends other agents and content editors away, masks contacts for non-sales roles', async () => {
    const yonas = await seeded('yonas@galaxystar.et');
    expect((await loadLeadProfile(conn.db, yonas, 'GS-000123')).status).toBe('ok');
    expect((await loadLeadProfile(conn.db, other, 'GS-000123')).status).toBe('forbidden');
    expect((await loadLeadProfile(conn.db, await crmUser('content_editor'), 'GS-000123')).status).toBe('forbidden');
    expect((await loadLeadProfile(conn.db, admin, 'GS-999999')).status).toBe('not_found');
    for (const role of ['marketing', 'viewer'] as const) {
      const p = await profile(await crmUser(role), 'GS-000123');
      expect(p.contact).toMatchObject({
        phone: '+1 202 *** 7741',
        email: 'a***@example.com',
        telHref: null,
        waHref: null,
      });
      expect(p.perms).toEqual({ edit: false, assign: false, reopen: false, reserve: false });
    }
    expect((await profile(yonas, 'GS-000123')).perms).toEqual({
      edit: true,
      assign: false,
      reopen: false,
      reserve: true,
    });
    expect((await profile(manager, 'GS-000123')).perms).toEqual({
      edit: true,
      assign: true,
      reopen: true,
      reserve: true,
    });
  });
});

describe('the stage stepper', () => {
  it('moves between the open stages either way, audited and on the timeline', async () => {
    const id = await freshLead(agent);
    const res = await changeStage(conn.db, agent, id, { stage: 'site_visit' });
    expect(res).toMatchObject({ ok: true, patch: { stage: 'site_visit' } });
    expect(res.ok && res.events?.[0]).toMatchObject({
      title: 'Stage changed',
      text: 'New → Site visit · logged in audit trail',
      by: shortOf(agent),
    });
    expect(await lead(id)).toMatchObject({ stage: 'site_visit' });
    expect((await lead(id)).firstResponseAt).not.toBeNull();
    expect(await changeStage(conn.db, agent, id, { stage: 'contacted' })).toMatchObject({ ok: true });
    const audits = await auditOf(id, 'lead.stage_changed');
    expect(audits.map((a) => [a.before, a.after])).toEqual([
      [{ stage: 'site_visit' }, { stage: 'contacted' }],
      [{ stage: 'new' }, { stage: 'site_visit' }],
    ]);
    expect(audits[0]!.userId).toBe(agent.actor.id);
  });

  it('refuses Reserved and Sold (they follow the unit), moves out of them, lost without a reason, and bad input', async () => {
    const id = await freshLead(agent);
    expect(await changeStage(conn.db, agent, id, { stage: 'reserved' })).toMatchObject({
      status: 409,
      error: 'inventory',
    });
    expect(await changeStage(conn.db, agent, id, { stage: 'sold' })).toMatchObject({ status: 409, error: 'inventory' });
    expect(await changeStage(conn.db, agent, id, { stage: 'lost' })).toMatchObject({ status: 400 });
    expect(await changeStage(conn.db, agent, id, { stage: 'nope' })).toMatchObject({ status: 400 });
    // GS-000117 holds a reservation (seeded from CrmInventory).
    expect(await changeStage(conn.db, admin, 'GS-000117', { stage: 'negotiation' })).toMatchObject({
      status: 409,
      error: 'inventory',
    });
    expect(await lead('GS-000117')).toMatchObject({ stage: 'reserved' });
    expect(await auditOf(id, 'lead.stage_changed')).toHaveLength(0);
  });

  it('is refused on another agent’s lead and for view-only roles', async () => {
    const id = await freshLead(other);
    expect(await changeStage(conn.db, agent, id, { stage: 'contacted' })).toMatchObject({ status: 403 });
    expect(await changeStage(conn.db, await crmUser('marketing'), id, { stage: 'contacted' })).toMatchObject({
      status: 403,
    });
    expect(await changeStage(conn.db, await crmUser('viewer'), id, { stage: 'contacted' })).toMatchObject({
      status: 403,
    });
    expect(await changeStage(conn.db, manager, id, { stage: 'qualified' })).toMatchObject({ ok: true });
  });
});

describe('mark lost and reopen', () => {
  it('always asks for a reason, records it, and then refuses stage moves until reopened', async () => {
    const id = await freshLead(agent, 'negotiation');
    expect(await markLost(conn.db, agent, id, {})).toMatchObject({ status: 400, error: 'reason_required' });
    expect(await markLost(conn.db, agent, id, { reason: 'Budget too low' })).toMatchObject({
      status: 400,
      error: 'reason_required',
    });
    expect(await lead(id)).toMatchObject({ stage: 'negotiation', lostReason: null });

    const res = await markLost(conn.db, agent, id, { reason: 'budget' });
    expect(res).toMatchObject({
      ok: true,
      patch: { stage: 'lost', lostFrom: 'negotiation', lostReason: 'Budget too low' },
    });
    expect(res.ok && res.events?.[0]).toMatchObject({
      title: 'Marked lost',
      text: 'Reason: Budget too low',
      tone: 'r',
    });
    expect(await lead(id)).toMatchObject({ stage: 'lost', lostReason: 'budget' });
    const [a] = await auditOf(id, 'lead.stage_changed');
    expect(a).toMatchObject({ before: { stage: 'negotiation' }, after: { stage: 'lost', lostReason: 'budget' } });
    expect(await markLost(conn.db, agent, id, { reason: 'other' })).toMatchObject({ status: 409 });
    expect(await changeStage(conn.db, agent, id, { stage: 'contacted' })).toMatchObject({
      status: 409,
      error: 'closed',
    });

    const p = await profile(agent, id);
    expect(p).toMatchObject({ stage: 'lost', lostFrom: 'negotiation', lostReason: 'Budget too low' });

    // A lead holding a reservation is released in Units & reservations first.
    expect(await markLost(conn.db, admin, 'GS-000112', { reason: 'other' })).toMatchObject({
      status: 409,
      error: 'inventory',
    });
  });

  it('reopens only for Sales Manager and above, back to the stage it was lost from', async () => {
    const id = await freshLead(agent, 'site_visit');
    await markLost(conn.db, agent, id, { reason: 'timing' });
    expect(await reopenLead(conn.db, agent, id)).toMatchObject({ status: 403 });
    expect(await reopenLead(conn.db, await crmUser('marketing'), id)).toMatchObject({ status: 403 });
    expect(await reopenLead(conn.db, await crmUser('viewer'), id)).toMatchObject({ status: 403 });
    expect(await lead(id)).toMatchObject({ stage: 'lost' });

    const res = await reopenLead(conn.db, manager, id);
    expect(res).toMatchObject({ ok: true, patch: { stage: 'site_visit', lostReason: null } });
    expect(res.ok && res.events?.[0]).toMatchObject({ title: 'Lead reopened', text: 'Back to Site visit' });
    expect(await lead(id)).toMatchObject({ stage: 'site_visit', lostReason: null });
    const [a] = await auditOf(id, 'lead.reopened');
    expect(a).toMatchObject({ before: { stage: 'lost', lostReason: 'timing' }, after: { stage: 'site_visit' } });
    expect(await reopenLead(conn.db, manager, id)).toMatchObject({ status: 409, error: 'not_lost' });
    // The agent is told their lead is back.
    const notes = await conn.db.select().from(t.notifications).where(eq(t.notifications.userId, agent.id));
    expect(notes.some((n) => n.kind === 'lead.reopened' && n.href === `/admin/leads/${id}`)).toBe(true);
  });

  it('reopens the seeded GS-000098 (lost, reason "other", no history) as a Super Admin', async () => {
    const p = await profile(admin, 'GS-000098');
    expect(p).toMatchObject({ stage: 'lost', lostReason: 'Other', lostFrom: 'new' });
    expect(await reopenLead(conn.db, admin, 'GS-000098')).toMatchObject({ ok: true, patch: { stage: 'new' } });
  });
});

describe('the activity log', () => {
  it('saves notes, calls, WhatsApp and email; a contact answers a new lead', async () => {
    const id = await freshLead(agent);
    expect(await logActivity(conn.db, agent, id, { kind: 'note', text: '   ' })).toMatchObject({ status: 400 });
    expect(await logActivity(conn.db, agent, id, { kind: 'fax', text: 'x' })).toMatchObject({ status: 400 });
    const note = await logActivity(conn.db, agent, id, { kind: 'note', text: 'Wants a south-facing unit.' });
    expect(note.ok && note.events).toMatchObject([{ title: 'Note added', text: 'Wants a south-facing unit.' }]);
    expect(await lead(id)).toMatchObject({ stage: 'new', firstResponseAt: null });

    const call = await logActivity(conn.db, agent, id, { kind: 'call', text: 'Called, 6 min, sends documents.' });
    expect(call).toMatchObject({ ok: true, patch: { stage: 'contacted' } });
    expect(call.ok && call.events?.map((e) => e.title)).toEqual(['Stage changed', 'Call log added']);
    expect((await lead(id)).firstResponseAt).not.toBeNull();
    for (const kind of ['whatsapp', 'email'] as const) {
      expect(await logActivity(conn.db, agent, id, { kind, text: `${kind} sent` })).toMatchObject({ ok: true });
    }
    expect(await auditOf(id, 'lead.activity_logged')).toHaveLength(4);
    const p = await profile(agent, id);
    expect(p.timeline.slice(0, 5).map((e) => e.title)).toEqual([
      'Email added',
      'WhatsApp added',
      'Stage changed',
      'Call log added',
      'Note added',
    ]);
    expect(await logActivity(conn.db, other, id, { kind: 'note', text: 'Not mine' })).toMatchObject({ status: 403 });
  });

  it('turns a "Task" entry into a follow-up', async () => {
    const id = await freshLead(agent);
    const res = await logActivity(conn.db, agent, id, { kind: 'task', text: 'Prepare the reservation form' });
    expect(res).toMatchObject({ ok: true, patch: { task: { title: 'Prepare the reservation form', done: false } } });
    expect(res.ok && res.events?.[0]?.title).toBe('Task added');
    expect(await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, id))).toHaveLength(1);
  });
});

describe('tasks and the next follow-up', () => {
  it('adds a dated follow-up, marks it done, undoes it, moves it to tomorrow and next week, audited', async () => {
    const id = await freshLead(agent);
    const now = new Date();
    expect(await createTask(conn.db, agent, id, { kind: 'call', date: '2020-01-01', time: '10:00' })).toMatchObject({
      status: 400,
    });
    expect(await createTask(conn.db, agent, id, { kind: 'call', date: 'soon', time: '10:00' })).toMatchObject({
      status: 400,
    });
    const day = addisDate(addisAt(now, 2, '12:00'));
    const res = await createTask(conn.db, agent, id, { kind: 'send_brochure', date: day, time: '18:00' });
    expect(res).toMatchObject({ ok: true, patch: { task: { title: 'Send brochure', late: false, done: false } } });
    expect(res.ok && res.events?.[0]).toMatchObject({ title: 'Task created', tone: 'g' });
    const [row] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, id));
    expect(row).toMatchObject({ kind: 'send_brochure', ownerId: agent.id, createdBy: agent.actor.id });
    expect(addisDate(row!.dueAt)).toBe(day);
    expect(hhmm(row!.dueAt)).toBe('18:00');

    // An earlier one becomes the next follow-up.
    const soon = addisDate(addisAt(now, 1, '12:00'));
    await createTask(conn.db, agent, id, { kind: 'call', date: soon, time: '10:00' });
    const next = (await profile(agent, id)).task!;
    expect(next).toMatchObject({ title: 'Call customer', due: 'Tomorrow 10:00', late: false });

    const done = await updateTask(conn.db, agent, id, next.id, { action: 'done' });
    expect(done).toMatchObject({ ok: true, patch: { task: { id: next.id, done: true, due: 'Done' } } });
    expect((await profile(agent, id)).task!.title).toBe('Send brochure');
    expect(await updateTask(conn.db, agent, id, next.id, { action: 'undo' })).toMatchObject({
      patch: { task: { done: false } },
    });
    const tom = await updateTask(conn.db, agent, id, next.id, { action: 'tomorrow' });
    expect(tom).toMatchObject({ patch: { task: { due: 'Tomorrow 18:00', done: false } } });
    const week = await updateTask(conn.db, agent, id, next.id, { action: 'week' });
    // Next Monday is "Tomorrow" when the test runs on a Sunday (Addis Ababa).
    expect(week.ok && week.patch?.task?.due).toMatch(
      addisWeekday(new Date()) === 0 ? /^Tomorrow 09:00$/ : /^Mon \d+ \w{3}$/,
    );
    const [moved] = await conn.db.select().from(t.tasks).where(eq(t.tasks.id, next.id));
    expect(addisWeekday(moved!.dueAt)).toBe(1);
    expect(hhmm(moved!.dueAt)).toBe('09:00');
    expect((await auditOf(id, 'task.created')).length).toBe(2);
    expect((await auditOf(id, 'task.completed')).length).toBe(1);
    expect((await auditOf(id, 'task.reopened')).length).toBe(1);
    expect((await auditOf(id, 'task.rescheduled')).length).toBe(2);

    // Another lead's task, another agent's lead.
    expect(await updateTask(conn.db, agent, 'GS-000123', next.id, { action: 'done' })).toMatchObject({ status: 403 });
    expect(await updateTask(conn.db, admin, 'GS-000123', next.id, { action: 'done' })).toMatchObject({ status: 404 });
    expect(await updateTask(conn.db, other, id, next.id, { action: 'done' })).toMatchObject({ status: 403 });
  });

  it('shows an overdue follow-up as overdue', async () => {
    const id = await freshLead(agent);
    const due = new Date(Date.now() - 26 * 3_600_000);
    await conn.db
      .insert(t.tasks)
      .values({ leadId: id, ownerId: agent.id, kind: 'call', title: 'Late call', dueAt: due });
    expect((await profile(agent, id)).task).toMatchObject({ title: 'Late call', late: true });
    expect((await profile(agent, id)).task!.due).toMatch(/^Overdue \d+ days?$/);
  });
});

describe('priority and owner', () => {
  it('sets the priority (audited, on the timeline) and reassigns with a timeline entry', async () => {
    const id = await freshLead(agent);
    const res = await setPriority(conn.db, agent, id, { priority: 'high' });
    expect(res).toMatchObject({ ok: true, patch: { priority: 'high' } });
    expect(res.ok && res.events?.[0]).toMatchObject({ title: 'Priority changed', text: 'Medium → High' });
    expect(await auditOf(id, 'lead.priority_changed')).toHaveLength(1);
    expect(await setPriority(conn.db, agent, id, { priority: 'urgent' })).toMatchObject({ status: 400 });

    const assigned = await assignLead(conn.db, manager, id, `u:${other.id}`);
    expect(assigned.ok && assigned.events?.[0]).toMatchObject({
      title: 'Lead reassigned',
      text: `Assigned to ${other.actor.name} · agent notified`,
    });
  });
});

describe('a website lead’s source and journey', () => {
  it('shows the tracked link, every visit with its pages, and the key events before and after the enquiry', async () => {
    const v = hex();
    const t0 = Date.now() - 2 * 3_600_000;
    const tp1 = touch(
      '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=tiktok_bio',
      t0,
      { go: 'tiktok-bio' },
    );
    const l = await enquiry(
      'request_info',
      {
        fields: { name: 'Journey Person', phone: freshPhone() },
        context: { listingId: 'GS-P-0142' },
        visitor: {
          v,
          tp: [tp1],
          ev: [
            event('page_view', '/projects/sarbet-heights', t0 + MIN, { pr: 'sarbet' }),
            event('page_view', '/properties/GS-P-0142', t0 + 2 * MIN, { l: 'GS-P-0142' }),
            event('home_saved', '/properties/GS-P-0142', t0 + 3 * MIN, { l: 'GS-P-0142' }),
            event('brochure_opened', '/properties/GS-P-0142', t0 + 4 * MIN, { l: 'GS-P-0142' }),
          ],
          cur: tp1.s,
        },
      },
      new Date(t0 + 5 * MIN),
    );
    // A later visit by the same browser (after the enquiry): direct, the calculator and a WhatsApp click.
    const t1 = t0 + 60 * MIN;
    const [later] = await conn.db
      .insert(t.touchpoints)
      .values({
        visitorId: v,
        sessionId: hex(),
        occurredAt: new Date(t1),
        source: 'website',
        channel: 'direct',
        landingPage: '/properties/GS-P-0142',
        device: 'mobile',
        classifierVersion: 1,
      })
      .$returningId();
    expect(later).toBeTruthy();
    await conn.db.insert(t.visitorEvents).values([
      {
        visitorId: v,
        occurredAt: new Date(t1 + MIN),
        type: 'page_view',
        path: '/properties/GS-P-0142',
        listingId: 'GS-P-0142',
      },
      {
        visitorId: v,
        occurredAt: new Date(t1 + 2 * MIN),
        type: 'calculator_used',
        path: '/properties/GS-P-0142',
        listingId: 'GS-P-0142',
      },
      { visitorId: v, occurredAt: new Date(t1 + 3 * MIN), type: 'whatsapp_click', path: '/properties/GS-P-0142' },
    ]);

    const p = await profile(admin, l.id);
    const facts = Object.fromEntries(p.attribution.facts.map((f) => [f.k, f.v]));
    expect(facts).toMatchObject({
      Source: 'TikTok',
      Campaign: 'Sarbet off-plan · video',
      'Pages viewed': '3 · 2 sessions',
    });
    expect(facts['Last touch']).toMatch(/^Website · WhatsApp · /);
    const extra = Object.fromEntries(p.attribution.extra.map((f) => [f.k, f.v]));
    expect(extra['Tracked link']).toBe('/go/tiktok-bio · TikTok bio');
    expect(p.attribution.utm[0]).toEqual({ k: 'utm_source', v: 'tiktok' });
    expect(p.attribution.visits.map((x) => x.k)).toEqual(['Visit 1', 'Visit 2']);
    expect(p.attribution.visits[0]!.v).toContain('2 pages: Sarbet Heights, ');
    expect(p.attribution.visits[1]!.v).toContain('Came back directly → Property page · 1 page');
    const web = p.timeline.filter((e) => e.web).map((e) => e.title);
    expect(web).toEqual(['Tapped WhatsApp', 'Used the payment plan calculator', 'Opened the brochure', 'Saved a home']);
    expect(p.timeline.find((e) => e.title === 'Saved a home')!.text).toContain('(GS-P-0142) · Property page');
  });

  it('falls back to the stored journey for leads without visit records (the seeded inbox leads)', async () => {
    const p = await profile(admin, 'GS-000131');
    const j = p.timeline.find((e) => e.id === 'j:GS-000131')!;
    expect(j).toMatchObject({ title: 'Website journey before the enquiry', by: 'Website', web: true });
    expect(j.text).toContain('Landed from an Instagram ad (Home · 2 days ago)');
    expect(Object.fromEntries(p.attribution.facts.map((f) => [f.k, f.v]))['Pages viewed']).toBe('14 · 3 sessions');
  });
});

const shortOf = (u: CrmUser) => {
  const parts = u.actor.name.split(' ');
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0]}.` : parts[0];
};
