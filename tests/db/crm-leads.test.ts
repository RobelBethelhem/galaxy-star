// The Leads inbox against the test database (plan Phase 2 "CrmLeads"; docs/lead-attribution.md §3.4, §5, §8): the list
// scoped per role with its tabs and attribution filters, assignment, first contact, qualify, merge (the earliest
// touchpoint becomes the original source; touchpoints, events and notes move), notes and next steps, the routing
// switches, staff-created leads ("How did they hear about us?" required), the CSV export, the SLA escalation and a
// person's data export and erasure. Rebuilds DATABASE_URL_TEST (drop, migrate, seed) before it starts.
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_QUERY, type InboxQuery } from '../../src/lib/crm/leads-query';
import type { EventPayload, TouchPayload } from '../../src/lib/attribution/events';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { navBadges } from '../../src/server/crm/nav-badges';
import * as t from '../../src/server/db/schema';
import { leadDetail, listLeads, loadInbox } from '../../src/server/leads/inbox';
import { intake } from '../../src/server/leads/intake';
import {
  addNote,
  assignLead,
  createStaffLead,
  exportLeadsCsv,
  logFirstContact,
  mergeLeads,
  qualifyLead,
  setRoutingSwitch,
} from '../../src/server/leads/manage';
import { erasePersonalData, exportPersonalData } from '../../src/server/leads/personal-data';
import { escalateOverdue, slaSettings } from '../../src/server/leads/sla';
import { makeStaff } from '../support/crm-auth';

const DAY = 86_400_000;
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

/** A signed-in CRM user as the guards build it (no session needed: the services take the user). */
async function crmUser(role: Role, opts: { teamIds?: string[] } = {}): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, teamIds: opts.teamIds });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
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
/** A seeded staff member (no password; the services don't need one). */
async function seeded(email: string): Promise<CrmUser> {
  const [u] = await conn.db.select().from(t.users).where(eq(t.users.email, email));
  return asUser({ id: u!.id, name: u!.name, email: u!.email, role: u!.role });
}

const q = (patch: Partial<InboxQuery> = {}): InboxQuery => ({ ...DEFAULT_QUERY, ...patch });
const ids = async (user: CrmUser, patch: Partial<InboxQuery> = {}) =>
  (await listLeads(conn.db, user, q(patch))).rows.map((r) => r.id);
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const auditOf = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)));

const hex = () => randomBytes(16).toString('hex');
let ipCounter = 0;
let phoneCounter = 0;
const freshPhone = () => `0912 ${String(500_000 + ++phoneCounter).padStart(6, '0')}`;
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

/** A website enquiry through the real intake, at `now`. */
async function enquiry(form: string, body: Record<string, unknown>, now = new Date()) {
  const res = await intake(
    conn.db,
    { form, locale: 'en', page: '/properties', ...body },
    {
      ip: `10.20.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
      userAgent: 'Mozilla/5.0 Chrome/141',
      siteHosts: [],
      now,
    },
  );
  expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true });
  return lead((res.body as { reference: string }).reference);
}

let admin: CrmUser;
let manager: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager');
});

describe('the list', () => {
  it('opens as the design does: 7 open leads, newest first, with the design’s tab counts', async () => {
    const data = await loadInbox(conn.db, admin, q());
    expect(data.rows.map((r) => r.id)).toEqual([
      'GS-000131',
      'GS-000133',
      'GS-000134',
      'GS-000129',
      'GS-000130',
      'GS-000128',
      'GS-000124',
    ]);
    expect(Object.fromEntries(data.tabs.map((tab) => [tab.key, tab.n]))).toEqual({
      all: 7,
      prop: 1,
      proj: 1,
      visit: 1,
      bro: 1,
      launch: 1,
      search: 1,
      news: 0,
      meet: 1,
      dia: 0,
    });
    expect(data.rows[0]).toMatchObject({
      srcLabel: 'Property enquiry',
      srcCls: 'cp g',
      statusTxt: 'New',
      owner: 'Unassigned',
    });
    // The first lead is on screen, with the design's facts and its origin in detail.
    expect(data.detail).toMatchObject({
      id: 'GS-000131',
      suggest: 'Hana G. · Bole Sky team',
      visits: '3 visits · 14 pages',
    });
    expect(data.detail!.facts.find((f) => f.k === 'Campaign')!.v).toBe('instagram / paid_social / bole-sky-oct');
    expect(data.detail!.origin[0]).toEqual({ k: 'Original source', v: 'Instagram · paid social · bole-sky-oct' });
    expect(data.rules.map((r) => [r.t, r.on])).toEqual([
      ['Diaspora leads go to the diaspora desk', true],
      ['Project leads round-robin within each project team', true],
      ['Newsletter, saved searches and launch lists go to nurture', true],
      ['First response within 15 minutes', true],
      ['Instant WhatsApp acknowledgement', true],
    ]);
  });

  it('filters by status, tab, search and where the lead came from', async () => {
    expect(await ids(admin, { status: 'nurture' })).toEqual(['GS-000132', 'GS-000127', 'GS-000125']);
    expect(await ids(admin, { status: 'all' })).toHaveLength(17);
    expect(await ids(admin, { tab: 'visit' })).toEqual(['GS-000133']);
    expect(await ids(admin, { q: 'Sarbet', status: 'all' })).toEqual(
      expect.arrayContaining(['GS-000133', 'GS-000126']),
    );
    expect(await ids(admin, { status: 'all', source: 'instagram' })).toEqual(['GS-000131', 'GS-000128']);
    expect(await ids(admin, { status: 'all', channel: 'organic_search' })).toEqual([
      'GS-000130',
      'GS-000127',
      'GS-000125',
    ]);
    expect(await ids(admin, { status: 'all', campaign: 'bole-sky-oct' })).toEqual(['GS-000131']);
    expect(await ids(admin, { status: 'all', owner: 't:diaspora-desk' })).toEqual(['GS-000122', 'GS-000123']);
    expect(await ids(admin, { owner: 'none' })).toEqual(['GS-000131', 'GS-000134']);
  });

  it('is scoped per role: agents see their own leads, content editors none; contacts masked for non-sales roles', async () => {
    const hana = await seeded('hana@galaxystar.et');
    expect(await ids(hana)).toEqual(['GS-000129', 'GS-000124']);
    // …and the reservations she holds (CrmInventory's sample).
    expect(await ids(hana, { status: 'all' })).toHaveLength(4);
    expect(await leadDetail(conn.db, hana, 'GS-000131')).toBeNull();
    const editor = await crmUser('content_editor');
    expect(await ids(editor, { status: 'all' })).toEqual([]);
    const viewer = await crmUser('viewer');
    expect(await ids(viewer, { status: 'all' })).toHaveLength(17);
    const marketing = await crmUser('marketing');
    expect(await ids(marketing)).toHaveLength(7);

    const visible = await enquiry('brief', { fields: { name: 'Masked Contact', phone: '0911 223344' } });
    const asManager = await leadDetail(conn.db, manager, visible.id);
    const asViewer = await leadDetail(conn.db, viewer, visible.id);
    expect(asManager!.phone).toBe('0911 223344');
    expect(asManager!.telHref).toBe('tel:+251911223344');
    expect(asViewer!.phone).toBe('+251 91 *** 3344');
    expect(asViewer!.telHref).toBeNull();
    expect(asViewer!.canEdit).toBe(false);
  });
});

describe('assignment', () => {
  it('assigns to a person or a desk, records the activity and the audit event, and notifies the owner', async () => {
    const hana = await seeded('hana@galaxystar.et');
    const res = await assignLead(conn.db, manager, 'GS-000131', `u:${hana.id}`);
    expect(res).toMatchObject({ ok: true, message: 'GS-000131 assigned to Hana G. · Hana G. notified' });
    expect(await lead('GS-000131')).toMatchObject({ assignedUserId: hana.id, assignedTeamId: null });
    const [event] = await auditOf('GS-000131', 'lead.assigned');
    expect(event).toMatchObject({
      userId: manager.actor.id,
      before: { userId: null, teamId: null },
      after: { userId: hana.id, teamId: null },
    });
    const notes = await conn.db.select().from(t.notifications).where(eq(t.notifications.userId, hana.id));
    expect(notes.some((n) => n.title.startsWith('GS-000131'))).toBe(true);
    // The agent now sees it.
    expect(await ids(hana, { status: 'all' })).toContain('GS-000131');

    expect(await assignLead(conn.db, manager, 'GS-000131', 't:diaspora-desk')).toMatchObject({ ok: true });
    expect(await lead('GS-000131')).toMatchObject({ assignedUserId: null, assignedTeamId: 'diaspora-desk' });
    expect(await assignLead(conn.db, manager, 'GS-000131', '')).toMatchObject({ message: 'GS-000131 unassigned' });
    expect(await assignLead(conn.db, manager, 'GS-000131', 'u:00000000-0000-0000-0000-000000000000')).toMatchObject({
      ok: false,
      status: 400,
    });
    // Only Super Admins and Sales Managers assign.
    expect(await assignLead(conn.db, hana, 'GS-000131', `u:${hana.id}`)).toMatchObject({ ok: false, status: 403 });
    expect(await assignLead(conn.db, await crmUser('marketing'), 'GS-000131', '')).toMatchObject({ status: 403 });
  });
});

describe('first contact and qualify', () => {
  it('logs the first contact (new → contacted, the response time), audited', async () => {
    const l = await enquiry('brief', { fields: { name: 'First Contact', phone: freshPhone() } });
    const res = await logFirstContact(conn.db, manager, l.id);
    expect(res).toMatchObject({ ok: true, message: 'First contact logged · SLA met' });
    expect(await lead(l.id)).toMatchObject({ stage: 'contacted', firstResponseAt: expect.any(Date) });
    expect(await auditOf(l.id, 'lead.stage_changed')).toHaveLength(1);
  });

  it('qualifies into the pipeline, giving an unowned lead to the suggested person', async () => {
    const hana = await seeded('hana@galaxystar.et');
    const before = (await navBadges(conn.db, manager)).pipe;
    const l = await enquiry('request_info', {
      fields: { name: 'Qualify Me', phone: freshPhone() },
      context: { listingId: 'GS-P-0142' },
    });
    // Routed to the Bole Sky team (Hana) by the round-robin rule; take it off her to test the suggestion.
    await conn.db.update(t.leads).set({ assignedUserId: null, assignedTeamId: null }).where(eq(t.leads.id, l.id));
    expect((await leadDetail(conn.db, manager, l.id))!.suggest).toBe('Hana G. · Bole Sky team');

    // An agent can't qualify a lead that isn't theirs; Marketing can't change the pipeline.
    expect(await qualifyLead(conn.db, await crmUser('sales_agent'), l.id)).toMatchObject({ status: 403 });
    expect(await qualifyLead(conn.db, await crmUser('marketing'), l.id)).toMatchObject({ status: 403 });

    const res = await qualifyLead(conn.db, manager, l.id);
    expect(res).toMatchObject({ ok: true, message: `${l.id} moved to the pipeline as Qualified` });
    expect(await lead(l.id)).toMatchObject({ stage: 'qualified', assignedUserId: hana.id, assignedTeamId: 'bole-sky' });
    expect(await auditOf(l.id, 'lead.qualified')).toHaveLength(1);
    expect(await auditOf(l.id, 'lead.assigned')).toHaveLength(2); // the intake's, then on qualifying
    expect((await navBadges(conn.db, manager)).pipe).toBe(before + 1);
    expect(await ids(hana, { status: 'all' })).toContain(l.id);
    // The agent who owns it can work on it.
    expect(await addNote(conn.db, hana, l.id, { note: 'Visit on Saturday', next: 'Book a site visit' })).toMatchObject({
      ok: true,
      message: 'Saved · reminder created for you',
    });
  });
});

describe('notes and the next step', () => {
  it('saves the note and creates the follow-up task for the owner', async () => {
    const now = new Date('2026-11-04T07:00:00.000Z'); // 10:00 in Addis Ababa
    const l = await enquiry('brief', { fields: { name: 'Notes Lead', phone: freshPhone() } });
    const res = await addNote(
      conn.db,
      manager,
      l.id,
      { note: 'Budget 20M, decides with family', next: 'Call back today 16:00' },
      now,
    );
    expect(res).toMatchObject({
      ok: true,
      patch: {
        notesAdded: [{ t: 'Budget 20M, decides with family' }, { who: 'Next step', t: 'Call back today 16:00' }],
      },
    });
    const [task] = await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, l.id));
    expect(task).toMatchObject({ kind: 'call', title: 'Call back', dueAt: new Date('2026-11-04T13:00:00.000Z') });
    const detail = await leadDetail(conn.db, manager, l.id);
    expect(detail!.notes.map((n) => n.who)).toEqual([expect.any(String), 'Next step']);
    expect(await addNote(conn.db, manager, l.id, { next: 'Something else' })).toMatchObject({ status: 400 });
  });
});

describe('merge', () => {
  it('keeps the lead on screen, takes the earliest touchpoint as the original source, moves the history', async () => {
    const phone = freshPhone();
    const t0 = Date.now() - 60 * DAY;
    // Two months ago: an Instagram ad visit and an enquiry (outside the intake's 30-day duplicate window).
    const v1 = hex();
    const ig = touch(
      '/properties?utm_source=instagram&utm_medium=paid_social&utm_campaign=sky_living_q4',
      t0 - 10 * MIN,
    );
    const older = await enquiry(
      'request_info',
      {
        fields: { name: 'Merge Person', phone },
        context: { listingId: 'GS-P-0142' },
        visitor: { v: v1, tp: [ig], ev: [event('page_view', '/properties/GS-P-0142', t0 - 5 * MIN)], cur: ig.s },
      },
      new Date(t0),
    );
    await addNote(conn.db, manager, older.id, { note: 'Older note', next: 'Send payment plan' });
    // Yesterday: the same phone from Google.
    const v2 = hex();
    const g = touch('/?utm_source=google&utm_medium=organic', Date.now() - DAY - 10 * MIN);
    const newer = await enquiry(
      'brief',
      { fields: { name: 'Merge Person', phone }, visitor: { v: v2, tp: [g], cur: g.s } },
      new Date(Date.now() - DAY),
    );
    expect(newer).toMatchObject({ source: 'google', duplicateOf: null });
    expect(older.source).toBe('instagram');

    // Only Super Admins and Sales Managers merge; unrelated leads can't be merged.
    expect(await mergeLeads(conn.db, await crmUser('sales_agent'), newer.id, older.id)).toMatchObject({ status: 403 });
    expect(await mergeLeads(conn.db, manager, newer.id, 'GS-000131')).toMatchObject({ status: 409 });

    const res = await mergeLeads(conn.db, manager, newer.id, older.id);
    expect(res).toMatchObject({ ok: true, message: 'Merged with the earlier record · history kept' });
    const kept = await lead(newer.id);
    const [igRow] = await conn.db.select().from(t.touchpoints).where(eq(t.touchpoints.sessionId, ig.s));
    expect(kept).toMatchObject({
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'sky_living_q4',
      firstTouchpointId: igRow!.id,
      latestSource: 'google',
      listingId: null,
      mergedInto: null,
    });
    expect(kept.journey!.visits).toBe(2);
    expect(await lead(older.id)).toMatchObject({ mergedInto: newer.id });
    // Touchpoints, journey events, notes and tasks moved.
    const tps = await conn.db
      .select()
      .from(t.touchpoints)
      .where(inArray(t.touchpoints.sessionId, [ig.s, g.s]));
    expect(tps.map((r) => r.leadId)).toEqual([newer.id, newer.id]);
    const evs = await conn.db.select().from(t.visitorEvents).where(eq(t.visitorEvents.visitorId, v1));
    expect(evs.every((e) => e.leadId === newer.id)).toBe(true);
    const notes = await conn.db
      .select()
      .from(t.leadActivities)
      .where(and(eq(t.leadActivities.leadId, newer.id), eq(t.leadActivities.kind, 'note')));
    expect(notes.map((n) => n.body)).toContain('Older note');
    expect(await conn.db.select().from(t.tasks).where(eq(t.tasks.leadId, older.id))).toHaveLength(0);
    // The merged record leaves every list; both sides are audited.
    expect(await ids(manager, { status: 'all', q: 'Merge Person' })).toEqual([newer.id]);
    expect(await auditOf(newer.id, 'lead.merged')).toHaveLength(1);
    expect(await auditOf(older.id, 'lead.merged')).toHaveLength(1);
    expect(await mergeLeads(conn.db, manager, newer.id, older.id)).toMatchObject({ status: 404 });
  });

  it('shows the seeded duplicate notice and merges it (the older record without touchpoints keeps the known source)', async () => {
    const d = await leadDetail(conn.db, manager, 'GS-000128');
    expect(d!.dup).toMatchObject({
      text: 'Possible duplicate: Same phone as GS-000098 Tewodros A. (2025 enquiry, Ayat Townhomes).',
      withId: 'GS-000098',
      earlier: true,
    });
    expect(await mergeLeads(conn.db, manager, 'GS-000128', 'GS-000098')).toMatchObject({ ok: true });
    expect(await lead('GS-000128')).toMatchObject({ source: 'instagram', stage: 'contacted', duplicateOf: null });
    expect((await leadDetail(conn.db, manager, 'GS-000128'))!.dup).toBeNull();
  });
});

describe('the routing switches', () => {
  it('switch a rule off (and on), audited; the intake follows them', async () => {
    const rules = await conn.db.select().from(t.routingRules).orderBy(asc(t.routingRules.sort));
    const diaspora = `rule:${rules[0]!.id}`;
    expect(
      await setRoutingSwitch(conn.db, await crmUser('sales_agent'), { key: diaspora, enabled: false }),
    ).toMatchObject({
      status: 403,
    });
    expect(await setRoutingSwitch(conn.db, manager, { key: diaspora, enabled: false })).toMatchObject({ ok: true });
    const [event] = await auditOf(diaspora, 'routing_rule.changed');
    expect(event).toMatchObject({ before: { enabled: true }, after: { enabled: false } });
    // A foreign phone on a Bole Sky listing now goes to the project team instead of the diaspora desk.
    const off = await enquiry('request_info', {
      fields: { name: 'Abroad Off', phone: '+1 202 555 0143' },
      context: { listingId: 'GS-P-0142' },
    });
    expect(off.assignedTeamId).toBe('bole-sky');
    expect(await setRoutingSwitch(conn.db, manager, { key: diaspora, enabled: true })).toMatchObject({ ok: true });
    const on = await enquiry('request_info', {
      fields: { name: 'Abroad On', phone: '+1 202 555 0144' },
      context: { listingId: 'GS-P-0142' },
    });
    expect(on.assignedTeamId).toBe('diaspora-desk');

    expect(await setRoutingSwitch(conn.db, manager, { key: 'sla', enabled: false })).toMatchObject({ ok: true });
    expect((await slaSettings(conn.db)).enabled).toBe(false);
    expect(await setRoutingSwitch(conn.db, manager, { key: 'sla', enabled: true })).toMatchObject({ ok: true });
    expect(await setRoutingSwitch(conn.db, manager, { key: 'nope', enabled: true })).toMatchObject({ status: 400 });
  });
});

describe('staff-created leads', () => {
  it('require "How did they hear about us?"', async () => {
    const res = await createStaffLead(conn.db, manager, { name: 'Walk In', phone: freshPhone() });
    expect(res).toMatchObject({ ok: false, status: 400, errors: { heard: 'Choose how they heard about us.' } });
    expect(await createStaffLead(conn.db, manager, { name: 'Walk In', heard: 'walk_in' })).toMatchObject({
      errors: { phone: 'Enter a phone number or an email.' },
    });
    expect(
      await createStaffLead(conn.db, manager, { name: 'X', phone: freshPhone(), heard: 'billboard_tv' }),
    ).toMatchObject({
      errors: { heard: 'Choose how they heard about us.' },
    });
  });

  it('record the source and its detail, go through routing and the duplicate rule, audited', async () => {
    const res = await createStaffLead(conn.db, manager, {
      name: 'Referred Buyer',
      phone: freshPhone(),
      heard: 'referral',
      detail: 'Referred by [Full name]',
      projectId: 'bole',
      note: 'Wants a 3 bed',
    });
    if (!res.ok) throw new Error(res.message);
    const l = await lead(res.id!);
    expect(l).toMatchObject({
      captureForm: 'manual',
      source: 'referral',
      channel: 'referral',
      sourceDetail: 'Referred by [Full name]',
      latestSource: 'referral',
      projectId: 'bole',
      stage: 'new',
    });
    expect(await auditOf(l.id, 'lead.created')).toHaveLength(1);
    const d = await leadDetail(conn.db, manager, l.id);
    expect(d!.heading).toBe('Added in the CRM');
    expect(d!.facts[0]).toEqual({ k: 'Source', v: 'Referred by a person · Referred by [Full name]' });

    // An agent's own lead is theirs.
    const agent = await crmUser('sales_agent');
    const mine = await createStaffLead(conn.db, agent, { name: 'Walk In', phone: freshPhone(), heard: 'walk_in' });
    expect(mine.ok && (await lead(mine.id!)).assignedUserId).toBe(agent.id);
    expect(await ids(agent, { status: 'all' })).toEqual([mine.ok ? mine.id : '']);

    // The same person on the phone after a website enquiry: their original source stays, the latest is the call.
    const phone = freshPhone();
    const web = await enquiry('brief', {
      fields: { name: 'Returning', phone },
      visitor: { v: hex(), tp: [touch('/?utm_source=tiktok&utm_medium=organic_social', Date.now() - MIN)] },
    });
    const call = await createStaffLead(conn.db, manager, { name: 'Returning', phone, heard: 'phone' });
    expect(call.ok && (await lead(call.id!))).toMatchObject({
      duplicateOf: web.id,
      source: 'tiktok',
      latestSource: 'phone',
    });
    expect(await lead(web.id)).toMatchObject({ source: 'tiktok', latestSource: 'phone' });
    // Content editors and viewers can't add leads.
    expect(await createStaffLead(conn.db, await crmUser('viewer'), { name: 'X', phone, heard: 'phone' })).toMatchObject(
      {
        status: 403,
      },
    );
  });
});

describe('the CSV export', () => {
  it('exports the filtered list with the attribution, masks contacts for non-sales roles, and is audited', async () => {
    const res = await exportLeadsCsv(conn.db, manager, q({ status: 'all', source: 'instagram' }));
    if (!res.ok) throw new Error(res.message);
    const lines = res.csv.trim().split('\r\n');
    expect(lines[0]).toContain('"Original source","Channel","Campaign"');
    expect(lines.slice(1).every((l) => l.includes('"Instagram"'))).toBe(true);
    const viewer = await crmUser('viewer');
    const masked = await exportLeadsCsv(conn.db, viewer, q({ status: 'all', q: 'Masked Contact' }));
    expect(masked.ok && masked.csv).toContain('+251 91 *** 3344');
    expect(masked.ok && masked.csv).not.toContain('223344');
    const events = await conn.db.select().from(t.auditEvents).where(eq(t.auditEvents.action, 'report.exported'));
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(await exportLeadsCsv(conn.db, await crmUser('content_editor'), q())).toMatchObject({ status: 403 });
  });
});

describe('the first-response escalation', () => {
  it('flags a lead still unanswered after 30 minutes once, and notifies the sales managers', async () => {
    const old = await enquiry(
      'brief',
      { fields: { name: 'Waiting Long', phone: freshPhone() } },
      new Date(Date.now() - 40 * MIN),
    );
    const escalated = await escalateOverdue(conn.db);
    expect(escalated).toContain(old.id);
    expect((await lead(old.id)).escalatedAt).toBeInstanceOf(Date);
    expect(await auditOf(old.id, 'lead.escalated')).toHaveLength(1);
    const notes = await conn.db.select().from(t.notifications).where(eq(t.notifications.userId, manager.id));
    expect(notes.some((n) => n.kind === 'lead.escalated' && n.title.startsWith(old.id))).toBe(true);
    expect(await escalateOverdue(conn.db)).not.toContain(old.id);
  });
});

describe('a person’s data', () => {
  it('exports and erases the leads with their visitors, touchpoints and journey events (Super Admin only)', async () => {
    const phone = freshPhone();
    const v = hex();
    const tp = touch('/projects?utm_source=facebook&utm_medium=paid_social', Date.now() - 5 * MIN);
    const a = await enquiry('brief', {
      fields: { name: 'Private Person', phone },
      visitor: { v, tp: [tp], ev: [event('page_view', '/projects', Date.now() - 4 * MIN)], cur: tp.s },
    });
    const b = await enquiry('brief', { fields: { name: 'Private Person', phone } });
    expect(b.duplicateOf).toBe(a.id);

    expect(await exportPersonalData(conn.db, manager, a.id)).toMatchObject({ ok: false, status: 403 });
    const out = await exportPersonalData(conn.db, admin, b.id);
    if (!out.ok) throw new Error(out.error);
    expect(out.data.leadIds).toEqual([a.id, b.id].sort());
    expect(out.data.visitors.map((x) => x.id)).toEqual([v]);
    expect(out.data.touchpoints.map((x) => x.sessionId)).toEqual([tp.s]);
    expect(out.data.visitorEvents).toHaveLength(1);
    expect(await auditOf(b.id, 'lead.data_exported')).toHaveLength(1);

    const gone = await erasePersonalData(conn.db, admin, a.id);
    if (!gone.ok) throw new Error(gone.error);
    expect(gone.summary).toMatchObject({
      deleted: [a.id, b.id].sort(),
      anonymised: [],
      visitors: 1,
      touchpoints: 1,
      events: 1,
    });
    expect(
      await conn.db
        .select()
        .from(t.leads)
        .where(inArray(t.leads.id, [a.id, b.id])),
    ).toHaveLength(0);
    expect(await conn.db.select().from(t.visitors).where(eq(t.visitors.id, v))).toHaveLength(0);
    expect(await conn.db.select().from(t.touchpoints).where(eq(t.touchpoints.visitorId, v))).toHaveLength(0);
    expect(await conn.db.select().from(t.visitorEvents).where(eq(t.visitorEvents.visitorId, v))).toHaveLength(0);
    const [erased] = await auditOf(a.id, 'lead.erased');
    expect(JSON.stringify(erased!.after)).not.toContain('Private Person');
  });

  it('anonymises a lead the business must keep (a reservation points at it)', async () => {
    const res = await erasePersonalData(conn.db, admin, 'GS-000117');
    expect(res).toMatchObject({ ok: true, summary: { anonymised: ['GS-000117'], deleted: [] } });
    expect(await lead('GS-000117')).toMatchObject({ name: '[erased]', phone: null, deletedAt: expect.any(Date) });
    expect(await conn.db.select().from(t.reservations).where(eq(t.reservations.leadId, 'GS-000117'))).toHaveLength(1);
    expect(await ids(admin, { status: 'all' })).not.toContain('GS-000117');
  });
});
