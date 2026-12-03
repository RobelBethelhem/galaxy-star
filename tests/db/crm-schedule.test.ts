// Follow-ups & visits against the test database (plan Phase 3 "CrmSchedule"; Req §5.4, §5.5): the seeded sample week,
// scoping per role (an agent sees the visits they lead; Marketing and Viewers read only; contacts for the sales roles),
// website bookings as visit requests, the status moves with their outcomes (a follow-up, a stage move), reschedule and
// reassign without double booking, booking from a lead, the agents' reminders (idempotent: one per visit and window),
// and the audit rows with their words. Rebuilds DATABASE_URL_TEST before it starts.
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { SCHEDULE_WEEK } from '../../scripts/seed-mappings';
import { DEFAULT_SCHEDULE_QUERY, mondayOf, weekKey, type ScheduleQuery } from '../../src/lib/crm/schedule';
import { addisDate } from '../../src/lib/crm/time';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { recordRun } from '../../src/server/cron/runs';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';
import { assignLead, qualifyLead } from '../../src/server/leads/manage';
import { auditPage } from '../../src/server/reports/audit-log';
import { sendVisitReminders } from '../../src/server/visits/reminders';
import { loadSchedule } from '../../src/server/visits/schedule';
import {
  changeVisitStatus,
  createVisit,
  logWhatsAppReminder,
  rescheduleVisit,
  type VisitOutcome,
} from '../../src/server/visits/visits';
import { makeStaff } from '../support/crm-auth';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date();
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
async function crmUser(role: Role, name?: string): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, ...(name && { name }) });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
async function seeded(email: string): Promise<CrmUser> {
  const [u] = await conn.db.select().from(t.users).where(eq(t.users.email, email));
  return asUser({ id: u!.id, name: u!.name, email: u!.email, role: u!.role });
}
const visit = async (id: string) => (await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.id, id)))[0]!;
const auditOf = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));
const ok = (r: VisitOutcome) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<VisitOutcome, { ok: true }>;
};
const refused = (r: VisitOutcome, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<VisitOutcome, { ok: false }>;
};
const schedule = (user: CrmUser, q: Partial<ScheduleQuery> = {}, now = NOW) =>
  loadSchedule(conn.db, user, { ...DEFAULT_SCHEDULE_QUERY, ...q }, now);
const cardIds = (d: Awaited<ReturnType<typeof schedule>>) => d.days.flatMap((day) => day.evs.map((e) => e.id));

/** Addis date and time `days` from now ("2026-11-09", "10:00"). */
const addisDay = (days: number, from = NOW) => addisDate(new Date(from.getTime() + days * DAY));

let counter = 0;
const freshPhone = () => `0915 ${String(400_000 + ++counter).padStart(6, '0')}`;
async function submit(form: string, body: Record<string, unknown>) {
  const res = await intake(
    conn.db,
    { form, locale: 'en', page: '/properties', ...body },
    { ip: `10.40.${Math.floor(++counter / 250)}.${counter % 250}`, userAgent: 'Mozilla/5.0 Chrome/141', siteHosts: [] },
  );
  expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true });
  return (res.body as { reference: string }).reference;
}
/** A website lead owned by `owner`, for booking visits. */
async function ownedLead(owner: CrmUser | null, stage: t.LeadStage = 'contacted') {
  const id = await submit('brief', { fields: { name: 'Visit Test', phone: freshPhone() } });
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: owner?.id ?? null, stage })
    .where(eq(t.leads.id, id));
  return id;
}

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let other: CrmUser;
let marketing: CrmUser;
let viewer: CrmUser;
let editor: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager');
  agent = await crmUser('sales_agent', 'Visit Agent');
  other = await crmUser('sales_agent', 'Other Agent');
  marketing = await crmUser('marketing');
  viewer = await crmUser('viewer');
  editor = await crmUser('content_editor');
});

/** A visit `days` ahead booked by the manager for `who` on a lead of theirs (scheduled unless `confirmed`). */
async function booked(
  who: CrmUser,
  days: number,
  time = '10:00',
  opts: { minutes?: number; confirmed?: boolean } = {},
) {
  const lead = await ownedLead(who);
  const r = ok(
    await createVisit(conn.db, manager, {
      lead,
      property: 'l:GS-P-0142',
      type: 'on_site',
      date: addisDay(days),
      time,
      minutes: opts.minutes ?? 60,
      agent: `u:${who.id}`,
      confirmed: opts.confirmed ?? false,
    }),
  );
  return { id: r.id, lead };
}

describe('the seeded sample week', () => {
  it('lays out the design’s visits on this week’s and last week’s days, with GS-000123’s two', async () => {
    const thisWeek = SCHEDULE_WEEK.filter((v) => v.week === 0).map((v) => v.id);
    const lastWeek = SCHEDULE_WEEK.filter((v) => v.week === -1).map((v) => v.id);
    const d = await schedule(admin);
    expect(cardIds(d)).toEqual(expect.arrayContaining(thisWeek));
    expect(d.week).toMatchObject({ key: addisDate(mondayOf(NOW)), phrase: 'this week' });
    expect(d.weeks.map((w) => [w.label.split(' · ')[0], w.on, w.extra])).toEqual([
      ['Last week', false, false],
      ['This week', true, false],
      ['Next week', false, true],
    ]);
    // Monday first, at the design's places: SV-2041 Mon 10:00–11:00 (top 58, 52 px), Confirmed.
    expect(d.days[0]!.evs[0]).toMatchObject({
      id: 'SV-2041',
      time: '10:00–11:00',
      top: 58,
      h: 52,
      status: 'confirmed',
    });
    expect(d.days[0]!.evs[0]!.unit).toBe('Sarbet · B-0804');
    expect(d.selected).toMatchObject({
      id: 'SV-2041',
      time: '10:00–11:00 Addis time',
      kind: 'In person',
      agentName: 'Dawit Mengistu',
    });
    const last = await schedule(admin, { week: addisDate(new Date(mondayOf(NOW).getTime() - 7 * DAY)) });
    expect(cardIds(last)).toEqual(expect.arrayContaining(lastWeek));
    expect(last.weeks.map((w) => [w.on, w.extra])).toEqual([
      [false, true],
      [true, false],
      [false, false],
    ]);
    expect(last.week.phrase).toBe('last week');
    // SV-2049, booked from the Diaspora page: a Zoom call, the visitor's own time shown beside Addis time.
    const sv2049 = d.details['SV-2049']!;
    expect(sv2049).toMatchObject({ kind: 'Video · Zoom', who: 'Yared Wolde (video)' });
    expect(sv2049.time).toBe('17:00–18:00 Addis time · 14:00 GMT');
    const [counter] = await conn.db.select().from(t.idCounters).where(eq(t.idCounters.name, 'site_visit'));
    expect(counter!.value).toBe(2051);
  });

  it('narrows to one agent with the filter, and an agent to their own visits whatever the filter', async () => {
    const dawit = await seeded('dawit@galaxystar.et');
    const filtered = await schedule(admin, { agent: `u:${dawit.id}` });
    expect(cardIds(filtered).sort()).toEqual(['SV-2041', 'SV-2051']);
    const own = await schedule(dawit, { agent: `u:${admin.id}` });
    expect(own.query.agent).toBe('');
    expect(own.agentLocked).toBe(true);
    expect(cardIds(own).sort()).toEqual(['SV-2041', 'SV-2051']);
    expect(own.details['SV-2041']).toMatchObject({ canEdit: true, canReassign: false });
  });
});

describe('scope and access per role', () => {
  it('shows an agent only the visits they lead, and their own tasks', async () => {
    const mine = await booked(agent, 9);
    const theirs = await booked(other, 9, '14:00');
    const week = weekKey(addisDay(9));
    const d = await schedule(agent, { week });
    expect(cardIds(d)).toContain(mine.id);
    expect(cardIds(d)).not.toContain(theirs.id);
    // Even asked for by ID, another agent's visit isn't shown.
    expect((await schedule(agent, { week, visit: theirs.id })).selected?.id).not.toBe(theirs.id);
    expect(d.tasks.items.every((task) => task.agentName === 'Visit Agent')).toBe(true);
    // Their own visit's WhatsApp reminder link carries the full number; another agent can't change it.
    expect(d.details[mine.id]!.waHref).toMatch(/^https:\/\/wa\.me\/2519\d+\?text=Hello%20Visit/);
    refused(await changeVisitStatus(conn.db, other, mine.id, { status: 'confirmed' }), 403, 'forbidden');
    refused(await rescheduleVisit(conn.db, other, mine.id, { date: addisDay(10), time: '10:00', minutes: 60 }), 403);
  });

  it('lets Marketing and Viewers read every visit without changing one, contacts masked', async () => {
    const { id } = await booked(agent, 9, '16:00');
    const week = weekKey(addisDay(9));
    for (const reader of [marketing, viewer]) {
      const d = await schedule(reader, { week });
      expect(cardIds(d)).toContain(id);
      expect(d.details[id]).toMatchObject({ canEdit: false, waHref: null });
      expect(d.canCreate).toBe(false);
      refused(await changeVisitStatus(conn.db, reader, id, { status: 'confirmed' }), 403);
      refused(await logWhatsAppReminder(conn.db, reader, id), 403);
    }
    // Content Editors have no visit or pipeline access (the screen is closed to them).
    const none = await schedule(editor, { week });
    expect(cardIds(none)).toEqual([]);
    expect(none.tasks.items).toEqual([]);
    refused(await createVisit(conn.db, editor, {}), 403);
  });
});

describe('website bookings', () => {
  it('turns “Book a viewing” into a visit request on the calendar, Scheduled, for the lead’s owner', async () => {
    const date = addisDay(4);
    const ref = await submit('book_viewing', {
      page: '/properties/GS-P-0142',
      fields: { name: 'Booking Test', phone: freshPhone(), date, time: '11:30' },
      context: { listingId: 'GS-P-0142', unitType: '3 bed' },
    });
    const [v] = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, ref));
    const [l] = await conn.db.select().from(t.leads).where(eq(t.leads.id, ref));
    expect(v).toMatchObject({
      status: 'scheduled',
      type: 'on_site',
      listingId: 'GS-P-0142',
      projectId: 'bole',
      createdBy: null,
      agentId: l!.assignedUserId,
      notes: 'Booked from the website property page.',
    });
    expect(addisDate(v!.at)).toBe(date);
    expect((await auditOf(v!.id, 'visit.requested'))[0]).toMatchObject({ userId: null });
    const d = await schedule(admin, { week: weekKey(date), visit: v!.id });
    expect(d.selected).toMatchObject({ id: v!.id, status: 'scheduled', time: '11:30–12:30 Addis time' });
    expect(d.selected!.unit).toBe('Bole Sky · B-1204');
  });

  it('a request made before the lead had an owner goes with the lead to the agent it is assigned to', async () => {
    // A home of a project without a sales team: nobody is given the lead, so its visit request has no agent yet.
    const [home] = await conn.db
      .select({ id: t.listings.id, project: t.units.projectId })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
      .where(and(eq(t.listings.published, true), isNull(t.projects.salesTeamId), eq(t.units.status, 'available')))
      .limit(1);
    const book = () =>
      submit('book_viewing', {
        page: `/properties/${home!.id}`,
        fields: { name: 'Unowned Booking', phone: freshPhone(), date: addisDay(6), time: '14:00' },
        context: { listingId: home!.id },
      });
    const visitOf = async (lead: string) =>
      (await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, lead)))[0]!;

    const ref = await book();
    expect((await conn.db.select().from(t.leads).where(eq(t.leads.id, ref)))[0]!.assignedUserId).toBeNull();
    const v = await visitOf(ref);
    expect(v).toMatchObject({ status: 'scheduled', agentId: null });
    // The agent does not see it yet; assigned the lead, they do.
    expect(cardIds(await schedule(agent, { week: weekKey(addisDay(6)) }))).not.toContain(v.id);
    const assigned = await assignLead(conn.db, manager, ref, `u:${agent.id}`);
    expect(assigned).toMatchObject({ ok: true });
    expect((assigned as { message: string }).message).toMatch(/ · the visit request is theirs too$/);
    expect((await visitOf(ref)).agentId).toBe(agent.id);
    expect((await auditOf(v.id, 'visit.reassigned'))[0]).toMatchObject({
      userId: manager.actor.id,
      before: { agentId: null },
      after: { agentId: agent.id, leadId: ref },
    });
    expect(cardIds(await schedule(agent, { week: weekKey(addisDay(6)) }))).toContain(v.id);
    // A visit that has its agent stays with them when the lead moves on.
    expect(await assignLead(conn.db, manager, ref, `u:${other.id}`)).toMatchObject({ ok: true });
    expect((await visitOf(ref)).agentId).toBe(agent.id);

    // Qualifying an unowned lead makes the agent its owner: the request is theirs too.
    const second = await book();
    expect(await qualifyLead(conn.db, manager, second)).toMatchObject({ ok: true });
    const owner = (await conn.db.select().from(t.leads).where(eq(t.leads.id, second)))[0]!.assignedUserId;
    expect(owner).not.toBeNull();
    expect((await visitOf(second)).agentId).toBe(owner);
  });

  it('puts a project page’s day-only request at 10:00, and a Diaspora consultation as a video call with its meeting', async () => {
    const [sarbet] = await conn.db
      .select({ slug: t.projects.slug })
      .from(t.projects)
      .where(eq(t.projects.id, 'sarbet'));
    const day = addisDay(5);
    const site = await submit('site_visit', {
      page: `/projects/${sarbet!.slug}`,
      fields: { name: 'Project Visit', phone: freshPhone(), date: day },
      context: { projectId: sarbet!.slug, unitType: '2 bed' },
    });
    const [sv] = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, site));
    expect(sv).toMatchObject({ projectId: 'sarbet', listingId: null, status: 'scheduled' });
    expect(sv!.notes).toContain('Time to confirm');
    expect(new Date(sv!.at).toISOString()).toBe(new Date(`${day}T10:00:00+03:00`).toISOString());

    const dia = await submit('diaspora_consultation', {
      page: '/diaspora#book',
      fields: {
        name: 'Abroad Visit',
        phone: '+44 7700 900124',
        timeZone: 'America/Toronto',
        channel: 'zoom',
        date: day,
        time: '17:00',
      },
    });
    const [dv] = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, dia));
    expect(dv).toMatchObject({
      type: 'video',
      videoChannel: 'zoom',
      timeZone: 'America/Toronto',
      listingId: null,
      projectId: null,
    });
    const [meeting] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, dia));
    expect(meeting).toMatchObject({ visitId: dv!.id, status: 'requested' });
    const d = await schedule(admin, { week: weekKey(day), visit: dv!.id });
    expect(d.selected!.time).toMatch(/^17:00–18:00 Addis time · \d\d:00 Toronto time$/);
    expect(d.selected!.unit).toBe('Video · Zoom');

    // Confirming it on the calendar confirms the meeting request too (CrmCompany's "Meetings").
    ok(await changeVisitStatus(conn.db, manager, dv!.id, { status: 'confirmed' }));
    const [m2] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, dia));
    expect(m2!.status).toBe('confirmed');
  });
});

describe('status moves and outcomes', () => {
  it('confirms, unconfirms and refuses Completed or No-show before the visit starts', async () => {
    const { id } = await booked(agent, 6, '09:00');
    ok(await changeVisitStatus(conn.db, agent, id, { status: 'confirmed' }));
    expect((await visit(id)).status).toBe('confirmed');
    expect((await auditOf(id, 'visit.status_changed'))[0]).toMatchObject({
      userId: agent.id,
      before: { status: 'scheduled' },
      after: { status: 'confirmed' },
    });
    ok(await changeVisitStatus(conn.db, agent, id, { status: 'scheduled' }));
    refused(await changeVisitStatus(conn.db, agent, id, { status: 'completed', outcome: 'x' }), 409, 'status');
    refused(await changeVisitStatus(conn.db, agent, id, { status: 'no_show' }), 409);
    refused(await changeVisitStatus(conn.db, agent, id, { status: 'bogus' }), 400);
  });

  it('closes a visit with its outcome, the lead’s next follow-up and stage, in one go', async () => {
    const { id, lead } = await booked(agent, 3, '11:00');
    const after = new Date(Date.parse(`${addisDay(3)}T12:30:00+03:00`));
    // Completed needs what happened.
    const missing = refused(await changeVisitStatus(conn.db, agent, id, { status: 'completed' }, after), 400);
    expect(missing.errors).toEqual({ outcome: 'Write what happened at the visit.' });
    const r = ok(
      await changeVisitStatus(
        conn.db,
        agent,
        id,
        {
          status: 'completed',
          outcome: 'Liked the terrace; wants the payment plan.',
          next: { kind: 'payment_info', date: addisDate(new Date(after.getTime() + DAY)), time: '10:00' },
          stage: 'site_visit',
        },
        after,
      ),
    );
    expect(r.message).toMatch(/completed · follow-up “Send payment information” .* · lead moved to Site visit$/);
    expect(r.patch).toMatchObject({ id, status: 'completed', outcome: 'Liked the terrace; wants the payment plan.' });
    expect(await visit(id)).toMatchObject({
      status: 'completed',
      outcome: 'Liked the terrace; wants the payment plan.',
    });
    const [task] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, lead));
    expect(task).toMatchObject({ kind: 'payment_info', ownerId: agent.id, completedAt: null });
    const [l] = await conn.db.select().from(t.leads).where(eq(t.leads.id, lead));
    expect(l!.stage).toBe('site_visit');
    expect(await auditOf(lead, 'task.created')).toHaveLength(1);
    expect((await auditOf(lead, 'lead.stage_changed'))[0]).toMatchObject({ after: { stage: 'site_visit' } });
    const entries = await conn.db
      .select({ kind: t.leadActivities.kind, meta: t.leadActivities.meta })
      .from(t.leadActivities)
      .where(eq(t.leadActivities.leadId, lead));
    expect(entries.map((e) => e.kind)).toEqual(expect.arrayContaining(['visit', 'task', 'stage_change']));
    // A completed visit is final.
    refused(await changeVisitStatus(conn.db, manager, id, { status: 'scheduled' }, after), 409);
    refused(await rescheduleVisit(conn.db, manager, id, { date: addisDay(8), time: '10:00', minutes: 60 }), 409);
  });

  it('asks why a visit is cancelled, keeps Reserved and Sold to Units & reservations, and can reinstate it', async () => {
    const { id, lead } = await booked(agent, 4, '15:00');
    refused(await changeVisitStatus(conn.db, agent, id, { status: 'cancelled' }), 400);
    await conn.db.update(t.leads).set({ stage: 'reserved' }).where(eq(t.leads.id, lead));
    refused(
      await changeVisitStatus(conn.db, agent, id, { status: 'cancelled', outcome: 'Travelling', stage: 'qualified' }),
      409,
      'inventory',
    );
    await conn.db.update(t.leads).set({ stage: 'qualified' }).where(eq(t.leads.id, lead));
    ok(await changeVisitStatus(conn.db, agent, id, { status: 'cancelled', outcome: 'Customer travelling.' }));
    expect(await visit(id)).toMatchObject({ status: 'cancelled', outcome: 'Customer travelling.' });
    // Its time is still ahead: back to Scheduled.
    ok(await changeVisitStatus(conn.db, agent, id, { status: 'scheduled' }));
    expect((await visit(id)).status).toBe('scheduled');
  });

  it('refuses an agent the lead-side effects on a lead that isn’t theirs', async () => {
    const lead = await ownedLead(other);
    const r = ok(
      await createVisit(conn.db, manager, {
        lead,
        property: 'p:sarbet',
        type: 'on_site',
        date: addisDay(3),
        time: '08:00',
        minutes: 60,
        agent: `u:${agent.id}`,
      }),
    );
    const after = new Date(Date.parse(`${addisDay(3)}T09:30:00+03:00`));
    refused(
      await changeVisitStatus(
        conn.db,
        agent,
        r.id,
        { status: 'completed', outcome: 'Done', stage: 'site_visit' },
        after,
      ),
      403,
    );
    ok(await changeVisitStatus(conn.db, agent, r.id, { status: 'completed', outcome: 'Done' }, after));
  });
});

describe('reschedule, reassign and booking without double booking', () => {
  it('refuses a time that overlaps another planned visit of the agent', async () => {
    const first = await booked(agent, 11, '10:00', { minutes: 90 });
    const second = await booked(agent, 11, '13:00');
    const clash = refused(
      await rescheduleVisit(conn.db, agent, second.id, { date: addisDay(11), time: '11:00', minutes: 60 }),
      409,
      'double_booked',
    );
    expect(clash.message).toContain(first.id);
    expect(clash.errors?.when).toContain('10:00–11:30');
    // Back to back is fine; so is the same time for another agent.
    ok(await rescheduleVisit(conn.db, agent, second.id, { date: addisDay(11), time: '11:30', minutes: 60 }));
    await booked(other, 11, '10:00');
    // A new booking on top of the agent's visit is refused too, and confirming a clashing request.
    const lead = await ownedLead(agent);
    refused(
      await createVisit(conn.db, manager, {
        lead,
        property: 'l:GS-P-0142',
        type: 'on_site',
        date: addisDay(11),
        time: '10:30',
        minutes: 30,
        agent: `u:${agent.id}`,
      }),
      409,
      'double_booked',
    );
    // A cancelled visit doesn't block the slot.
    ok(await changeVisitStatus(conn.db, agent, first.id, { status: 'cancelled', outcome: 'Moved' }));
    ok(await rescheduleVisit(conn.db, agent, second.id, { date: addisDay(11), time: '10:00', minutes: 60 }));
  });

  it('moves a visit (Scheduled again unless confirmed), audited; only a manager gives it to another agent', async () => {
    const { id } = await booked(agent, 12, '10:00', { confirmed: true });
    expect((await visit(id)).status).toBe('confirmed');
    const moved = ok(await rescheduleVisit(conn.db, agent, id, { date: addisDay(13), time: '15:00', minutes: 45 }));
    expect(moved.patch).toMatchObject({ id, minutes: 45, status: 'scheduled' });
    const v = await visit(id);
    expect(addisDate(v.at)).toBe(addisDay(13));
    expect(v).toMatchObject({ durationMinutes: 45, status: 'scheduled', agentId: agent.id });
    expect((await auditOf(id, 'visit.rescheduled'))[0]).toMatchObject({
      userId: agent.id,
      before: { minutes: 60, status: 'confirmed' },
      after: { minutes: 45, status: 'scheduled' },
    });
    refused(
      await rescheduleVisit(conn.db, agent, id, {
        date: addisDay(13),
        time: '15:00',
        minutes: 45,
        agent: `u:${other.id}`,
      }),
      403,
    );
    ok(
      await rescheduleVisit(conn.db, manager, id, {
        date: addisDay(13),
        time: '15:00',
        minutes: 45,
        agent: `u:${other.id}`,
        confirmed: true,
      }),
    );
    expect(await visit(id)).toMatchObject({ agentId: other.id, status: 'confirmed' });
    expect((await auditOf(id, 'visit.reassigned'))[0]).toMatchObject({
      before: { agentId: agent.id },
      after: { agentId: other.id },
    });
    // The new agent is told.
    const told = await conn.db
      .select({ title: t.notifications.title })
      .from(t.notifications)
      .where(and(eq(t.notifications.userId, other.id), eq(t.notifications.kind, 'visit')));
    expect(told.map((n) => n.title).join('\n')).toContain(`Site visit given to you · ${id}`);
    // Not to the past, nor to someone outside sales.
    refused(await rescheduleVisit(conn.db, manager, id, { date: addisDay(-1), time: '10:00', minutes: 45 }), 400);
    refused(
      await rescheduleVisit(conn.db, manager, id, {
        date: addisDay(13),
        time: '15:00',
        minutes: 45,
        agent: `u:${marketing.id}`,
      }),
      400,
    );
  });

  it('books a visit from a lead: the agent their own lead only, the next SV number, audited', async () => {
    const own = await ownedLead(agent);
    const notMine = await ownedLead(other);
    const base = { property: 'p:bole', type: 'on_site', date: addisDay(15), time: '09:00', minutes: 60 };
    refused(await createVisit(conn.db, agent, { ...base, lead: notMine }), 403);
    const invalid = refused(
      await createVisit(conn.db, agent, { ...base, lead: own, property: '', time: '25:00' }),
      400,
    );
    expect(Object.keys(invalid.errors ?? {}).sort()).toEqual(['property', 'when']);
    const [before] = await conn.db.select().from(t.idCounters).where(eq(t.idCounters.name, 'site_visit'));
    // An agent books for themselves whatever agent the form sends.
    const r = ok(
      await createVisit(conn.db, agent, { ...base, lead: own, agent: `u:${other.id}`, notes: 'Bring the plans.' }),
    );
    expect(r.status).toBe(201);
    expect(r.id).toBe(`SV-${before!.value + 1}`);
    expect(r.href).toBe(`/admin/schedule?week=${weekKey(addisDay(15))}&visit=${r.id}`);
    expect(await visit(r.id)).toMatchObject({
      agentId: agent.id,
      createdBy: agent.id,
      projectId: 'bole',
      notes: 'Bring the plans.',
    });
    expect((await auditOf(r.id, 'visit.created'))[0]).toMatchObject({ userId: agent.id, after: { leadId: own } });
    // A video call without a property is fine.
    ok(
      await createVisit(conn.db, agent, {
        ...base,
        lead: own,
        property: '',
        type: 'video',
        channel: 'zoom',
        time: '11:00',
      }),
    );
  });
});

describe('reminders', () => {
  it('reminds the agent 24 h and 2 h before, once per visit and window, again after a reschedule', async () => {
    const lead = await ownedLead(agent);
    const at = new Date(Date.now() + 30 * DAY);
    const r = ok(
      await createVisit(conn.db, manager, {
        lead,
        property: 'l:GS-P-0142',
        type: 'on_site',
        date: addisDate(at),
        time: '10:00',
        minutes: 60,
        agent: `u:${agent.id}`,
      }),
    );
    const v = await visit(r.id);
    const mine = () =>
      conn.db
        .select()
        .from(t.visitReminders)
        .where(eq(t.visitReminders.visitId, r.id))
        .orderBy(asc(t.visitReminders.id));
    // 23 h before: the 24 h reminder, once.
    const dayBefore = new Date(v.at.getTime() - 23 * HOUR);
    const first = await sendVisitReminders(conn.db, dayBefore);
    expect(first.visits).toContain(r.id);
    expect((await sendVisitReminders(conn.db, dayBefore)).visits).not.toContain(r.id);
    expect((await sendVisitReminders(conn.db, new Date(dayBefore.getTime() + 15 * 60_000))).visits).not.toContain(r.id);
    // 90 min before: the 2 h one, once.
    const soon = new Date(v.at.getTime() - 90 * 60_000);
    expect((await sendVisitReminders(conn.db, soon)).visits).toContain(r.id);
    expect((await sendVisitReminders(conn.db, soon)).visits).not.toContain(r.id);
    expect((await mine()).map((x) => x.kind)).toEqual(['24h', '2h']);
    const notes = await conn.db
      .select({ title: t.notifications.title })
      .from(t.notifications)
      .where(and(eq(t.notifications.userId, agent.id), eq(t.notifications.kind, 'visit.reminder')));
    expect(notes.filter((n) => n.title.includes(r.id))).toHaveLength(2);
    // Two runs at once still send one.
    const lead2 = await ownedLead(agent);
    const r2 = ok(
      await createVisit(conn.db, manager, {
        lead: lead2,
        property: 'p:bole',
        type: 'on_site',
        date: addisDate(at),
        time: '14:00',
        minutes: 60,
        agent: `u:${agent.id}`,
      }),
    );
    const v2 = await visit(r2.id);
    const both = await Promise.all(
      [1, 2].map(() => sendVisitReminders(conn.db, new Date(v2.at.getTime() - 20 * HOUR))),
    );
    expect(both.filter((b) => b.visits.includes(r2.id))).toHaveLength(1);
    // Rescheduled: reminded again for the new time; cancelled visits are not.
    ok(
      await rescheduleVisit(conn.db, manager, r.id, {
        date: addisDate(new Date(at.getTime() + DAY)),
        time: '10:00',
        minutes: 60,
      }),
    );
    const moved = await visit(r.id);
    expect((await sendVisitReminders(conn.db, new Date(moved.at.getTime() - 22 * HOUR))).visits).toContain(r.id);
    ok(await changeVisitStatus(conn.db, manager, r2.id, { status: 'cancelled', outcome: 'No longer needed' }));
    expect((await sendVisitReminders(conn.db, new Date(v2.at.getTime() - HOUR))).visits).not.toContain(r2.id);
    // The details list them.
    const d = await schedule(manager, { week: weekKey(addisDate(moved.at)), visit: r.id });
    expect(d.selected!.reminders).toHaveLength(1);
    expect(d.selected!.reminders[0]).toMatch(/^Agent reminded 24h before · /);
  });

  it('records each run of the job', async () => {
    await recordRun(conn.db, 'visit-reminders', () => sendVisitReminders(conn.db, NOW));
    const [run] = await conn.db
      .select()
      .from(t.cronRuns)
      .where(eq(t.cronRuns.job, 'visit-reminders'))
      .orderBy(desc(t.cronRuns.id))
      .limit(1);
    expect(run).toMatchObject({ ok: true });
    expect(run!.finishedAt).not.toBeNull();
    expect(run!.result).toMatchObject({ sent24h: expect.any(Number), sent2h: expect.any(Number) });
    await expect(recordRun(conn.db, 'visit-reminders', () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    const [failed] = await conn.db.select().from(t.cronRuns).orderBy(desc(t.cronRuns.id)).limit(1);
    expect(failed).toMatchObject({ ok: false, result: { error: 'boom' } });
  });
});

describe('WhatsApp reminder and the audit log', () => {
  it('logs the reminder an agent opens, and words every visit action in the audit viewer', async () => {
    const { id, lead } = await booked(agent, 16, '11:00');
    ok(await logWhatsAppReminder(conn.db, agent, id));
    const [entry] = await conn.db
      .select()
      .from(t.leadActivities)
      .where(and(eq(t.leadActivities.leadId, lead), eq(t.leadActivities.kind, 'whatsapp')));
    expect(entry!.body).toContain(`${id} · `);
    expect(entry!.body).toContain('opened in WhatsApp');
    ok(await changeVisitStatus(conn.db, agent, id, { status: 'confirmed' }));
    const page = await auditPage(conn.db, { au: 'all', q: id, auFrom: '', auTo: '', aup: 1 });
    const words = page.rows.map((r) => [r.act, r.det]);
    expect(words).toEqual(
      expect.arrayContaining([
        ['Site visit', 'Scheduled → Confirmed'],
        ['Site visit', 'Reminder opened in WhatsApp'],
        ['Site visit', expect.stringMatching(/^Booked for \w{3} \d+ \w{3} 11:00 · Visit A\. · Scheduled$/)],
      ]),
    );
    const requested = await conn.db
      .select({ id: t.auditEvents.entityId })
      .from(t.auditEvents)
      .where(inArray(t.auditEvents.action, ['visit.requested']))
      .limit(1);
    if (requested[0]) {
      const p = await auditPage(conn.db, { au: 'status', q: requested[0].id, auFrom: '', auTo: '', aup: 1 });
      expect(p.rows[0]!.det).toMatch(/^Website booking for /);
    }
  });
});
