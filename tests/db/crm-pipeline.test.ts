// The Pipeline against the test database (plan Phase 2 "CrmPipeline"): the board's cards per role scope (an agent sees
// only their own; contacts masked for Marketing), the seeded leads as the design draws them, the stage moves through
// the board endpoint (allowed, refused, lost with a reason; audited), bulk assign (each assignment audited) and bulk
// advance, the list's filters, saved views, due filter and sorting, and "Export selected". Rebuilds DATABASE_URL_TEST.
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import {
  DEFAULT_PIPELINE_QUERY,
  parsePipelineQuery,
  pipelineHref,
  type PipelineQuery,
} from '../../src/lib/crm/pipeline';
import { addisAt } from '../../src/lib/crm/time';
import { createAuth } from '../../src/server/auth/auth';
import type { CrmUser, Deps } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';
import {
  bulkAdvance,
  bulkAssign,
  exportSelected,
  loadPipeline,
  pipelineCards,
  sortCards,
} from '../../src/server/leads/pipeline';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';
let conn: Connection;
let deps: Deps;

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  deps = { db: conn.db, auth: createAuth(conn.db, { secret: SECRET, baseURL: BASE, nextCookies: false }) };
});
afterAll(async () => {
  await conn?.close();
});

type Staff = CrmUser & { cookie: string };
async function staffUser(role: Role): Promise<Staff> {
  // Managers and Super Admins are enrolled in two-step login (makeStaff's default), as the guards require.
  const u = await makeStaff(conn.db, role, { secret: SECRET });
  const c = await sessionCookie(conn.db, u.id, { secret: SECRET });
  return {
    id: u.id,
    role,
    readOnly: false,
    actor: { id: u.id, name: u.name, email: u.email, role },
    viewAs: null,
    sessionId: 'test',
    twoFactorEnabled: true,
    ip: '127.0.0.1',
    cookie: `${c.name}=${c.value}`,
  };
}
const q = (patch: Partial<PipelineQuery> = {}): PipelineQuery => ({ ...DEFAULT_PIPELINE_QUERY, ...patch });
const ids = async (user: CrmUser, patch: Partial<PipelineQuery> = {}) =>
  (await pipelineCards(conn.db, user, q(patch))).cards.map((c) => c.id);
const card = async (user: CrmUser, id: string, patch: Partial<PipelineQuery> = {}) =>
  (await pipelineCards(conn.db, user, q(patch))).cards.find((c) => c.id === id);
const lead = async (id: string) => (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
const audits = (id: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entityId, id), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

let counter = 0;
const freshPhone = () => `0916 ${String(400_000 + ++counter).padStart(6, '0')}`;
/** A website lead through the real intake, then placed as the test needs it. */
async function freshLead(set: Partial<typeof t.leads.$inferInsert> = {}): Promise<string> {
  const res = await intake(
    conn.db,
    {
      form: 'brief',
      locale: 'en',
      page: '/properties',
      fields: { name: `Pipeline Lead ${counter}`, phone: freshPhone() },
    },
    { ip: `10.40.${Math.floor(++counter / 250)}.${counter % 250}`, siteHosts: [] },
  );
  const id = (res.body as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: null, assignedTeamId: null, ...set })
    .where(eq(t.leads.id, id));
  return id;
}

/** The board endpoint, as the browser calls it. */
const post = async (path: string, user: Staff, body: unknown) => {
  const res = await CRM_ENDPOINTS[`POST ${path}`]!(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    deps,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const move = (user: Staff, id: string, stage: string, reason?: string) =>
  post('/api/crm/pipeline/move', user, { id, stage, ...(reason && { reason }) });

let admin: Staff;
let manager: Staff;
let agent: Staff;
let other: Staff;
let marketing: Staff;
beforeAll(async () => {
  admin = await staffUser('super_admin');
  manager = await staffUser('sales_manager');
  agent = await staffUser('sales_agent');
  other = await staffUser('sales_agent');
  marketing = await staffUser('marketing');
});

describe('the board', () => {
  it('shows the seeded leads as the design draws them (GS-000123 in Negotiation, overdue)', async () => {
    const data = await loadPipeline(conn.db, admin, q());
    const abel = data.cards.find((c) => c.id === 'GS-000123');
    expect(abel).toMatchObject({
      name: 'Abel Girma',
      company: 'Washington DC, USA',
      phone: '+1 202 555 7741',
      prop: 'Bole Sky Penthouse',
      src: 'Facebook',
      camp: 'Diaspora Q4 · Lead Ad',
      value: 58_500_000,
      purpose: 'Investment',
      agent: 'YK',
      agentName: 'Yonas K.',
      stage: 'negotiation',
      priority: 'high',
      due: 'Overdue 1 day',
      dueK: 'over',
      canEdit: true,
    });
    // Reserved leads show their reservation's expiry; the lost one its reason; leads without a task say so.
    expect(data.cards.find((c) => c.id === 'GS-000117')).toMatchObject({
      stage: 'reserved',
      due: expect.stringMatching(/^Expires \d+ \w{3}$/),
    });
    expect(data.cards.find((c) => c.id === 'GS-000098')).toMatchObject({
      stage: 'lost',
      due: 'Lost · other reason',
      agent: '',
    });
    expect(data.cards.find((c) => c.id === 'GS-000131')).toMatchObject({ due: 'No follow-up', value: 21_400_000 });
    // The nurture desk's New subscribers are the inbox's Nurture tab, not the board's.
    expect(data.cards.map((c) => c.id)).not.toEqual(expect.arrayContaining(['GS-000125']));
    expect(data.cards.map((c) => c.id)).not.toContain('GS-000127');
    expect(data.cards.map((c) => c.id)).not.toContain('GS-000132');
    // The sales people with their initials and the design's avatar colours (the seeded five, by their place).
    const seeded = data.agents.filter((a) => ['Selam T.', 'Dawit M.', 'Hana G.'].includes(a.label));
    expect(seeded.map((a) => [a.label, a.ini])).toEqual([
      ['Selam T.', 'ST'],
      ['Dawit M.', 'DM'],
      ['Hana G.', 'HG'],
    ]);
    expect(seeded.every((a) => /^av( a[2-5])?$/.test(a.avCls))).toBe(true);
    expect(data.activeValue).toMatch(/^ETB \d+\.\dM$/);
    expect(data.perms).toEqual({ edit: true, assign: true, bulk: true, export: true, create: true });
  });

  it('is scoped per role: an agent sees only their own cards; Marketing sees masked contacts, read-only', async () => {
    const mine = await freshLead({ assignedUserId: agent.id, stage: 'qualified' });
    await freshLead({ assignedUserId: other.id, stage: 'qualified' });
    expect(await ids(agent)).toEqual([mine]);
    const agentData = await loadPipeline(conn.db, agent, q());
    expect(agentData.perms).toMatchObject({ edit: true, assign: false, bulk: false });
    expect(agentData.cards[0]!.canEdit).toBe(true);

    const seen = await card(marketing, 'GS-000123');
    expect(seen).toMatchObject({ canEdit: false });
    expect(seen!.phone).not.toContain('555 7741');
    expect((await loadPipeline(conn.db, marketing, q())).perms).toMatchObject({
      edit: false,
      assign: false,
      bulk: false,
    });
    expect(await ids(await staffUser('content_editor'))).toEqual([]);
  });
});

describe('moving cards (POST /api/crm/pipeline/move)', () => {
  it('moves between the open stages either way, audited, with the design’s message', async () => {
    const id = await freshLead({ stage: 'contacted' });
    const res = await move(manager, id, 'qualified');
    expect(res).toMatchObject({
      status: 200,
      body: {
        ok: true,
        message: `${id} moved to Qualified · logged in audit trail`,
        patch: { [id]: { stage: 'qualified' } },
      },
    });
    expect((await lead(id)).stage).toBe('qualified');
    expect((await audits(id, 'lead.stage_changed'))[0]).toMatchObject({
      userId: manager.id,
      before: { stage: 'contacted' },
      after: { stage: 'qualified' },
    });
    expect((await move(manager, id, 'contacted')).status).toBe(200);
    expect((await lead(id)).stage).toBe('contacted');
  });

  it('refuses Reserved and Sold (they follow the unit), and moves out of them', async () => {
    const id = await freshLead({ stage: 'negotiation' });
    for (const stage of ['reserved', 'sold']) {
      expect(await move(manager, id, stage)).toMatchObject({
        status: 409,
        body: {
          ok: false,
          error: 'inventory',
          message: 'Reserving and selling happen in Units & reservations, with the unit.',
        },
      });
    }
    // GS-000117 holds a reservation (seeded from CrmInventory).
    expect(await move(manager, 'GS-000117', 'negotiation')).toMatchObject({
      status: 409,
      body: { error: 'inventory' },
    });
    expect((await lead(id)).stage).toBe('negotiation');
    expect(await audits(id, 'lead.stage_changed')).toHaveLength(0);
  });

  it('marks a card lost only with a reason', async () => {
    const id = await freshLead({ stage: 'site_visit' });
    expect(await move(manager, id, 'lost')).toMatchObject({ status: 400, body: { error: 'reason_required' } });
    expect((await lead(id)).stage).toBe('site_visit');
    expect(await move(manager, id, 'lost', 'competitor')).toMatchObject({
      status: 200,
      body: {
        ok: true,
        message: `${id} marked lost · Bought elsewhere / competitor · logged in audit trail`,
        patch: { [id]: { stage: 'lost', due: 'Lost · chose competitor', dueK: 'later' } },
      },
    });
    expect(await lead(id)).toMatchObject({ stage: 'lost', lostReason: 'competitor' });
    expect((await audits(id, 'lead.stage_changed'))[0]).toMatchObject({
      after: { stage: 'lost', lostReason: 'competitor' },
    });
    // A lost lead must be reopened first (Sales Manager, on the profile).
    expect(await move(manager, id, 'new')).toMatchObject({ status: 409, body: { error: 'closed' } });
  });

  it('lets an agent move only their own cards; view-only roles are refused', async () => {
    const own = await freshLead({ assignedUserId: agent.id });
    const theirs = await freshLead({ assignedUserId: other.id });
    expect((await move(agent, own, 'contacted')).status).toBe(200);
    expect(await move(agent, theirs, 'contacted')).toMatchObject({ status: 403, body: { error: 'forbidden' } });
    expect((await move(marketing, own, 'qualified')).status).toBe(403);
    expect(await move(manager, 'GS-999999', 'contacted')).toMatchObject({ status: 404 });
    expect(await move(manager, own, 'somewhere')).toMatchObject({ status: 400 });
  });
});

describe('bulk actions', () => {
  it('assigns every selected lead, each assignment audited and its owner notified', async () => {
    const [a, b] = [await freshLead(), await freshLead({ stage: 'qualified' })];
    const hana = (await loadPipeline(conn.db, admin, q())).agents.find((x) => x.label === 'Hana G.')!;
    const res = await post('/api/crm/pipeline/assign', manager, { ids: [a, b], owner: hana.value });
    expect(res).toMatchObject({
      status: 200,
      body: { ok: true, message: '2 leads assigned to Hana G.', done: [a, b] },
    });
    for (const id of [a, b]) {
      expect((await lead(id)).assignedUserId).toBe(hana.value.slice(2));
      expect((await audits(id, 'lead.assigned'))[0]).toMatchObject({
        userId: manager.id,
        after: { userId: hana.value.slice(2) },
      });
    }
    const notes = await conn.db
      .select()
      .from(t.notifications)
      .where(
        and(
          eq(t.notifications.userId, hana.value.slice(2)),
          inArray(t.notifications.href, [`/admin/leads?lead=${a}`, `/admin/leads?lead=${b}`]),
        ),
      );
    expect(notes).toHaveLength(2);
    // Agents can't bulk assign; an owner outside sales is refused.
    expect((await post('/api/crm/pipeline/assign', agent, { ids: [a], owner: hana.value })).status).toBe(403);
    const bad = await post('/api/crm/pipeline/assign', manager, { ids: [a], owner: `u:${marketing.id}` });
    expect(bad).toMatchObject({ status: 400 });
    expect((await post('/api/crm/pipeline/assign', manager, { ids: [], owner: hana.value })).status).toBe(400);
  });

  it('moves the selection one stage on, and says which leads stayed', async () => {
    const [a, b] = [await freshLead({ stage: 'new' }), await freshLead({ stage: 'negotiation' })];
    const res = await post('/api/crm/pipeline/advance', manager, { ids: [a, b] });
    expect(res).toMatchObject({
      status: 200,
      body: {
        ok: true,
        message:
          '1 lead moved forward · logged · 1 lead not moved: Reserving and selling happen in Units & reservations, with the unit.',
        patch: { [a]: { stage: 'contacted' } },
        done: [a],
      },
    });
    expect((await lead(a)).stage).toBe('contacted');
    expect((await lead(b)).stage).toBe('negotiation');
    expect(await post('/api/crm/pipeline/advance', manager, { ids: [b] })).toMatchObject({
      status: 409,
      body: { ok: false, message: expect.stringMatching(/^Nothing moved: /) },
    });
  });

  it('exports the selected leads the user may see (audited)', async () => {
    const own = await freshLead({ assignedUserId: agent.id });
    const res = await exportSelected(conn.db, agent, [own, 'GS-000123']);
    expect(res).toMatchObject({ ok: true, count: 1 });
    if (!res.ok) return;
    expect(res.csv).toContain(own);
    expect(res.csv).not.toContain('GS-000123');
    const [row] = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.action, 'report.exported'), eq(t.auditEvents.entityId, 'pipeline')))
      .orderBy(desc(t.auditEvents.id))
      .limit(1);
    expect(row).toMatchObject({ userId: agent.id, after: { count: 1, ids: [own], masked: false } });
  });

  it('refuses bulk advance and assign without the bulk permission', async () => {
    const id = await freshLead({ assignedUserId: agent.id });
    expect(await bulkAdvance(conn.db, agent, { ids: [id] })).toMatchObject({ ok: false, status: 403 });
    expect(await bulkAssign(conn.db, marketing, { ids: [id], owner: `u:${agent.id}` })).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe('filters, saved views and sorting', () => {
  it('filters by agent, source, channel, campaign, priority and search', async () => {
    const yonas = (await loadPipeline(conn.db, admin, q())).agents.find((a) => a.label === 'Yonas K.')!;
    expect(await ids(admin, { owner: yonas.value })).toEqual(expect.arrayContaining(['GS-000123', 'GS-000133']));
    expect(await ids(admin, { owner: yonas.value, due: 'over' })).toEqual(['GS-000123']);
    const unassigned = await ids(admin, { owner: 'none' });
    expect(unassigned).toContain('GS-000131');
    expect(unassigned).not.toContain('GS-000123');
    expect(await ids(admin, { source: 'facebook' })).toEqual(expect.arrayContaining(['GS-000123', 'GS-000133']));
    expect(await ids(admin, { channel: 'lead_ads' })).toEqual(['GS-000123']);
    expect(await ids(admin, { campaign: 'diaspora_q4' })).toEqual(['GS-000123']);
    expect(await ids(admin, { priority: 'high' })).toContain('GS-000123');
    expect(await ids(admin, { priority: 'high' })).not.toContain('GS-000131');
    expect(await ids(admin, { q: 'Abel' })).toEqual(['GS-000123']);
    expect(await ids(admin, { q: 'GS-000131' })).toEqual(['GS-000131']);
  });

  it('has the design’s saved views', async () => {
    const mine = await freshLead({ assignedUserId: manager.id, priority: 'high', stage: 'qualified' });
    expect(await ids(manager, { saved: 'mine' })).toEqual([mine]);
    const hot = (await pipelineCards(conn.db, admin, q({ saved: 'hot' }))).cards;
    expect(hot.map((c) => c.id)).toEqual(expect.arrayContaining(['GS-000123', mine]));
    expect(hot.every((c) => c.priority === 'high' && c.stage !== 'sold' && c.stage !== 'lost')).toBe(true);
    const diaspora = await ids(admin, { saved: 'diaspora' });
    expect(diaspora).toEqual(expect.arrayContaining(['GS-000122', 'GS-000123', 'GS-000126']));
    expect(diaspora).not.toContain('GS-000131');
    const web = await ids(admin, { saved: 'web' });
    expect(web).toContain('GS-000131');
    expect(web).not.toContain('GS-000117');
  });

  it('filters by when the follow-up is due', async () => {
    const now = new Date();
    const later = await freshLead({ stage: 'qualified' });
    const today = await freshLead({ stage: 'qualified' });
    const owner = (await makeStaff(conn.db, 'sales_agent', { enrol: false })).id;
    await conn.db.insert(t.tasks).values([
      { leadId: later, ownerId: owner, kind: 'call', title: 'Call', dueAt: addisAt(now, 3, '10:00') },
      { leadId: today, ownerId: owner, kind: 'call', title: 'Call', dueAt: addisAt(now, 0, '23:59') },
    ]);
    expect(await ids(admin, { due: 'over' })).toContain('GS-000123');
    expect(await ids(admin, { due: 'over' })).not.toContain(later);
    expect(await ids(admin, { due: 'today' })).toContain(today);
    expect(await ids(admin, { due: 'today' })).not.toContain(later);
    const week = await ids(admin, { due: 'week' });
    expect(week).toEqual(expect.arrayContaining([today, later]));
    expect(week).not.toContain('GS-000123');
    expect((await card(admin, later))!.due).toMatch(/^(Tomorrow 10:00|\w{3} \d+ \w{3})$/);
  });

  it('sorts the list (stage by default) and keeps the URL state', async () => {
    const { cards } = await pipelineCards(conn.db, admin, q());
    const stages = cards.map((c) => c.stage);
    expect(stages.indexOf('lost')).toBeGreaterThan(stages.lastIndexOf('negotiation'));
    expect(stages.indexOf('new')).toBe(0);
    const byValue = sortCards(cards, 'value').filter((c) => c.value !== null);
    expect(byValue.map((c) => c.value)).toEqual([...byValue.map((c) => c.value!)].sort((a, b) => b - a));
    expect(sortCards(cards, 'value').at(-1)!.value).toBeNull();
    const byName = sortCards(cards, 'name').map((c) => c.name);
    expect(byName).toEqual([...byName].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    const oldest = sortCards(cards, 'oldest');
    expect(oldest[0]!.createdAt <= oldest.at(-1)!.createdAt).toBe(true);
    const byDue = sortCards(cards, 'due');
    expect(byDue[0]!.dueAt).not.toBeNull();
    expect(byDue.at(-1)!.dueAt).toBeNull();

    // The URL: defaults left out, the rest read back; nonsense falls back to the defaults.
    const href = pipelineHref({
      view: 'list',
      owner: 'none',
      priority: 'high',
      due: 'over',
      saved: 'hot',
      sort: 'value',
      q: 'bole',
    });
    expect(href).toBe('/admin/pipeline?view=list&q=bole&owner=none&priority=high&due=over&saved=hot&sort=value');
    expect(parsePipelineQuery(new URL(href, BASE).searchParams)).toEqual(
      q({ view: 'list', owner: 'none', priority: 'high', due: 'over', saved: 'hot', sort: 'value', q: 'bole' }),
    );
    expect(parsePipelineQuery({ view: 'kanban', owner: 'x', due: 'soon', sort: 'random', source: 'myspace' })).toEqual(
      q(),
    );
    expect(pipelineHref()).toBe('/admin/pipeline');
  });
});
