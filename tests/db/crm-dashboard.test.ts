// The Dashboard against the test database (plan Phase 2 "CrmDashboard", Phase 3's remaining KPIs): its figures against
// SQL fixtures in each role's scope (an agent sees only their own; a manager's agent filter gives the same figures),
// the funnel against the Pipeline's own cards, the period comparison, the 12-week trend, follow-ups overdue, due today,
// upcoming and ticked off today, visits, reservations, sales, top properties and the team; what each role sees (the
// design's banners, "—" without access, read-only ticks); and "View as" (the agent's scope, read-only: a tick is
// refused, and it is audited). Rebuilds DATABASE_URL_TEST.
import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_DASHBOARD_QUERY, type DashboardData, type DashboardQuery } from '../../src/lib/crm/dashboard';
import { endOfAddisDay, periodOf, trendWeeks, weekStart } from '../../src/lib/crm/period';
import { DEFAULT_PIPELINE_QUERY, stageIndex } from '../../src/lib/crm/pipeline';
import { addisMidnight } from '../../src/lib/crm/time';
import { createAuth } from '../../src/server/auth/auth';
import { resolveCrmUser, type CrmUser, type Deps } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { startViewAs, stopViewAs } from '../../src/server/auth/view-as';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import * as t from '../../src/server/db/schema';
import { intake } from '../../src/server/leads/intake';
import { activePipelineValue, pipelineCards } from '../../src/server/leads/pipeline';
import { lostFromOf, markLost } from '../../src/server/leads/stage';
import { loadDashboard } from '../../src/server/reports/dashboard';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date();
const ago = (ms: number) => new Date(NOW.getTime() - ms);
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
async function staffUser(role: Role, name?: string): Promise<Staff> {
  const u = await makeStaff(conn.db, role, { secret: SECRET, ...(name && { name }) });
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
const dash = (user: CrmUser, q: Partial<DashboardQuery> = {}) =>
  loadDashboard(conn.db, user, { ...DEFAULT_DASHBOARD_QUERY, ...q }, NOW);
const kpi = (d: DashboardData, key: string) => d.kpis.find((k) => k.key === key);
const figures = (d: DashboardData) => Object.fromEntries(d.kpis.map((k) => [k.key, k.n]));

let counter = 0;
const freshPhone = () => `0918 ${String(500_000 + ++counter).padStart(6, '0')}`;
/** A website lead through the real intake, then placed as the fixture needs it. */
async function lead(set: Partial<typeof t.leads.$inferInsert>): Promise<string> {
  const res = await intake(
    conn.db,
    { form: 'brief', locale: 'en', page: '/properties', fields: { name: `Dash Lead ${counter}`, phone: freshPhone() } },
    { ip: `10.50.${Math.floor(++counter / 250)}.${counter % 250}`, siteHosts: [] },
  );
  const id = (res.body as { reference: string }).reference;
  await conn.db
    .update(t.leads)
    .set({ assignedUserId: null, assignedTeamId: null, source: 'website', channel: 'direct', ...set })
    .where(eq(t.leads.id, id));
  return id;
}
const task = async (leadId: string, ownerId: string, dueAt: Date, completedAt: Date | null = null, title = 'Task') => {
  const [r] = await conn.db
    .insert(t.tasks)
    .values({ leadId, ownerId, kind: 'call', title, dueAt, completedAt, createdBy: null })
    .$returningId();
  return r!.id;
};
let visitN = 0;
const visit = (
  leadId: string,
  agentId: string,
  at: Date,
  status: (typeof t.VISIT_STATUSES)[number],
  listingId?: string,
) =>
  conn.db.insert(t.siteVisits).values({
    id: `SV-T${String(++visitN).padStart(3, '0')}`,
    leadId,
    agentId,
    at,
    type: 'on_site',
    status,
    ...(listingId ? { listingId } : { projectId: 'sarbet' }),
  });

// ── The fixture: one agent's leads, follow-ups, visits, reservations and sales ──────────────────────────────────
let admin: Staff;
let manager: Staff;
let agent: Staff;
let other: Staff;
let L: Record<'l1' | 'l2' | 'l3' | 'l4' | 'l5' | 'l6' | 'l7' | 'l8', string>;
let tasks: Record<'overdue2d' | 'overdue2h' | 'laterToday' | 'in3d' | 'in10d' | 'doneToday' | 'doneYesterday', number>;
const LISTING = 'GS-P-0142';
const visitTimes: { at: Date; status: string }[] = [];

beforeAll(async () => {
  admin = await staffUser('super_admin');
  manager = await staffUser('sales_manager');
  agent = await staffUser('sales_agent', 'Dash Agent');
  other = await staffUser('sales_agent', 'Other Agent');
  const mine = { assignedUserId: agent.id };
  const today = addisMidnight(NOW).getTime();
  L = {
    // In the last 30 days (L1 today, L1–L5 in the last 7 days)…
    l1: await lead({ ...mine, createdAt: new Date(Math.max(today + 1000, NOW.getTime() - HOUR)) }),
    l2: await lead({ ...mine, stage: 'contacted', source: 'instagram', listingId: LISTING, createdAt: ago(2 * DAY) }),
    l3: await lead({ ...mine, stage: 'qualified', source: 'instagram', listingId: LISTING, createdAt: ago(3 * DAY) }),
    l4: await lead({ ...mine, stage: 'negotiation', source: 'walk_in', projectId: 'sarbet', createdAt: ago(5 * DAY) }),
    l5: await lead({ ...mine, stage: 'site_visit', source: 'phone', createdAt: ago(6 * DAY) }),
    l6: await lead({ ...mine, stage: 'reserved', createdAt: ago(20 * DAY) }),
    // …and in the 30 days before.
    l7: await lead({ ...mine, stage: 'qualified', createdAt: ago(40 * DAY) }),
    l8: await lead({ ...mine, createdAt: ago(45 * DAY) }),
  };
  // L5 was lost from Site visit (counted up to that stage).
  const lost = await markLost(conn.db, manager, L.l5, { reason: 'budget' }, NOW);
  expect(lost.ok).toBe(true);
  await conn.db
    .update(t.leads)
    .set({ createdAt: ago(6 * DAY) })
    .where(eq(t.leads.id, L.l5));
  // Not counted: a newsletter subscriber of the nurture desk (not on the board), and a merged record.
  await lead({ ...mine, assignedTeamId: 'marketing-nurture', createdAt: ago(HOUR) });
  await lead({ ...mine, mergedInto: L.l1, createdAt: ago(HOUR) });
  // Another agent's lead and follow-up: never in the agent's figures.
  const others = await lead({ assignedUserId: other.id, stage: 'qualified', createdAt: ago(DAY) });
  await task(others, other.id, ago(DAY));

  const laterToday = new Date(Math.min(endOfAddisDay(NOW).getTime() - 60_000, NOW.getTime() + HOUR));
  tasks = {
    overdue2d: await task(L.l2, agent.id, ago(2 * DAY), null, 'Call back'),
    doneToday: await task(L.l2, agent.id, ago(DAY), ago(60_000), 'Send brochure'),
    overdue2h: await task(L.l3, agent.id, ago(2 * HOUR), null, 'Confirm budget'),
    laterToday: await task(L.l4, agent.id, laterToday, null, 'Send payment plan'),
    in3d: await task(L.l4, agent.id, new Date(NOW.getTime() + 3 * DAY), null, 'Follow up after viewing'),
    in10d: await task(L.l3, agent.id, new Date(NOW.getTime() + 10 * DAY), null, 'Later'),
    doneYesterday: await task(L.l3, agent.id, ago(3 * DAY), new Date(addisMidnight(NOW).getTime() - HOUR), 'Old'),
  };

  for (const [at, status, listing] of [
    [ago(3 * DAY), 'completed', LISTING],
    [new Date(NOW.getTime() + 2 * DAY), 'confirmed', undefined],
    [new Date(NOW.getTime() + DAY), 'cancelled', undefined],
    [new Date(NOW.getTime() + 9 * DAY), 'scheduled', undefined],
  ] as const) {
    await visit(L.l3, agent.id, at, status, listing);
    visitTimes.push({ at, status });
  }

  // Reservations: one on GS-P-0142's unit ending in 3 days, one past its expiry (awaiting a decision).
  const [listingUnit] = await conn.db
    .select({ unitId: t.listings.unitId })
    .from(t.listings)
    .where(eq(t.listings.id, LISTING));
  const held = await conn.db
    .select({ unitId: t.reservations.unitId })
    .from(t.reservations)
    .where(eq(t.reservations.status, 'active'));
  const free = await conn.db
    .select({ id: t.units.id })
    .from(t.units)
    .where(
      and(eq(t.units.status, 'available'), notInArray(t.units.id, [listingUnit!.unitId, ...held.map((h) => h.unitId)])),
    )
    .orderBy(asc(t.units.id))
    .limit(3);
  await conn.db.insert(t.reservations).values([
    {
      id: 'RS-T001',
      unitId: listingUnit!.unitId,
      leadId: L.l6,
      agentId: agent.id,
      startsAt: ago(20 * DAY),
      expiresAt: new Date(NOW.getTime() + 3 * DAY),
    },
    {
      id: 'RS-T002',
      unitId: free[0]!.id,
      leadId: L.l4,
      agentId: agent.id,
      startsAt: ago(50 * DAY),
      expiresAt: ago(DAY),
    },
  ]);
  // Sales: one in the last 30 days (ETB 10M), one in the 30 days before.
  await conn.db.insert(t.sales).values([
    { unitId: free[1]!.id, leadId: L.l6, agentId: agent.id, soldAt: ago(5 * DAY), priceEtb: 10_000_000 },
    { unitId: free[2]!.id, leadId: L.l7, agentId: agent.id, soldAt: ago(40 * DAY), priceEtb: 8_000_000 },
  ]);
});

describe('an agent’s own figures', () => {
  it('counts the KPIs from the agent’s own records only, against the previous period', async () => {
    const d = await dash(agent);
    expect(figures(d)).toEqual({
      properties: d.inventory.total,
      new: 6,
      qualified: 4,
      visits: 1,
      reservations: 2,
      sales: 1,
      overdue: 2,
    });
    // The design hides the pipeline value from agents.
    expect(kpi(d, 'pipeline')).toBeUndefined();
    expect(kpi(d, 'new')).toMatchObject({ delta: '+200%', note: 'vs previous period', href: '/admin/pipeline' });
    expect(kpi(d, 'qualified')).toMatchObject({ delta: '+300%', note: '67% of new leads' });
    expect(kpi(d, 'visits')).toMatchObject({ note: '1 upcoming this week', href: '/admin/schedule' });
    expect(kpi(d, 'reservations')).toMatchObject({
      note: 'active · 1 expire in 7 days · 1 expired, awaiting decision',
      href: '/admin/inventory',
    });
    expect(kpi(d, 'sales')).toMatchObject({ delta: '+0', note: 'ETB 10.0M completed', href: '/admin/reports' });
    expect(kpi(d, 'overdue')).toMatchObject({
      alert: true,
      note: 'need action now →',
      href: '/admin/pipeline?due=over',
    });
    expect(d.banner).toBe(
      'Sales Agent view — only leads, follow-ups and visits assigned to you are shown. Pipeline value is hidden.',
    );
    expect(d.agents).toEqual([]);
  });

  it('builds the funnel from the period’s leads at the furthest stage each reached (lost: where it was lost)', async () => {
    const d = await dash(agent);
    expect(d.funnel.map((f) => [f.label, f.v])).toEqual([
      ['New', 6],
      ['Contacted', 5],
      ['Qualified', 4],
      ['Site visit', 3],
      ['Negotiation', 2],
      ['Reserved', 1],
      ['Sold', 0],
    ]);
    expect(d.lost).toBe(1);
  });

  it('breaks the period’s leads down by original source, Walk-in and Phone together', async () => {
    const d = await dash(agent);
    expect(d.sources).toEqual([
      { label: 'Instagram', v: 2, q: 1 },
      { label: 'Walk-in / Phone', v: 2, q: 2 },
      { label: 'Website', v: 2, q: 1 },
    ]);
    expect(d.sources.reduce((s, r) => s + r.v, 0)).toBe(kpi(d, 'new')!.n);
  });

  it('follows the date range', async () => {
    expect(figures(await dash(agent, { range: 'today' }))).toMatchObject({ new: 1, qualified: 0 });
    const week = await dash(agent, { range: '7d' });
    expect(figures(week)).toMatchObject({ new: 5, qualified: 3, sales: 1 });
    expect(week.rangeTitle).toBe('Last 7 days');
    const quarter = await dash(agent, { range: 'quarter' });
    expect(quarter.rangeTitle).toBe('This quarter');
    const p = periodOf('quarter', NOW);
    const created = [HOUR, 2 * DAY, 3 * DAY, 5 * DAY, 6 * DAY, 20 * DAY, 40 * DAY, 45 * DAY].map((ms) => ago(ms));
    expect(kpi(quarter, 'new')!.n).toBe(created.filter((c) => c >= p.start).length);
  });

  it('draws 12 Monday weeks of new and qualified leads', async () => {
    const d = await dash(agent);
    const rows = await conn.db
      .select({ createdAt: t.leads.createdAt, stage: t.leads.stage })
      .from(t.leads)
      .where(inArray(t.leads.id, Object.values(L)));
    // Qualified or further; L5 was lost from Site visit, so it counts too.
    const qualified = (stage: t.LeadStage) => stage === 'lost' || stageIndex(stage) >= stageIndex('qualified');
    expect(d.trend).toEqual(
      trendWeeks(NOW).map((w) => {
        const inWeek = rows.filter((r) => r.createdAt >= w.start && r.createdAt < w.end);
        return { label: w.label, n: inWeek.length, q: inWeek.filter((r) => qualified(r.stage)).length };
      }),
    );
  });

  it('lists the newest leads, the follow-ups due and the visits ahead', async () => {
    const d = await dash(agent);
    expect(d.recent.map((r) => r.id)).toEqual([L.l1, L.l2, L.l3, L.l4, L.l5, L.l6]);
    expect(d.recent[1]).toMatchObject({ status: 'Contacted', stCls: 'p p-con', agent: 'Dash A.', ini: 'DA' });
    expect(d.recent[1]!.due).toBe('Overdue 2 days');
    expect(d.recent[1]!.dueColor).toBe('var(--k-FF9C9C)');
    expect(d.recent[4]).toMatchObject({ status: 'Lost', due: 'Lost · budget', dueColor: 'var(--k-8690B0)' });

    // Due within a week, overdue first; the one ticked off today shows done; yesterday's and later ones don't.
    expect(d.followUps.items.map((f) => [f.title, f.done, f.late])).toEqual([
      ['Call back', false, true],
      ['Send brochure', true, true],
      ['Confirm budget', false, true],
      ['Send payment plan', false, false],
      ['Follow up after viewing', false, false],
    ]);
    expect(d.followUps).toMatchObject({ overdue: 2, today: 1 });
    expect(d.followUps.items[0]).toMatchObject({
      due: 'Overdue 2 days',
      leadId: L.l2,
      agent: 'Dash A.',
      canEdit: true,
    });
    expect(d.followUps.items[3]!.due).toMatch(/^Today \d\d:\d\d$/);

    expect(d.visits).toHaveLength(1);
    expect(d.visits[0]).toMatchObject({
      status: 'Confirmed',
      pCls: 'p p-ok',
      agent: 'Dash A.',
      prop: 'Sarbet Heights',
    });

    // The feed: the newest timeline entries, only of the agent's leads.
    const names = new Set(
      (await conn.db.select({ name: t.leads.name }).from(t.leads).where(eq(t.leads.assignedUserId, agent.id))).map(
        (r) => r.name,
      ),
    );
    expect(d.feed.length).toBeGreaterThan(0);
    for (const f of d.feed) expect(names.has(f.t.split(' · ').at(-1)!)).toBe(true);
    // The newest entry is L8's creation: the subscriber's and the merged record's (newer) are not in scope.
    const [l8] = await conn.db.select({ name: t.leads.name }).from(t.leads).where(eq(t.leads.id, L.l8));
    expect(d.feed[0]!.t).toBe(`New lead · ${l8!.name}`);
    expect(d.feed[0]!.s).toMatch(/^(just now|\d+ min ago) · Submitted “Tell us your brief” on \/properties$/);
  });

  it('ranks the properties by enquiries, with their visits and reservations', async () => {
    const d = await dash(agent);
    expect(d.top).toEqual([
      {
        key: `l:${LISTING}`,
        name: 'Bole Sky Residences · 3 bed apartment',
        status: 'Available',
        pCls: 'p p-sold',
        e: 2,
        v: 1,
        r: 1,
      },
      { key: 'p:sarbet', name: 'Sarbet Heights', status: 'Available', pCls: 'p p-sold', e: 1, v: 0, r: 0 },
    ]);
  });

  it('shows the agent alone in “Who is following up?”', async () => {
    const d = await dash(agent);
    const start = weekStart(NOW);
    const thisWeek = visitTimes.filter(
      (v) => v.status !== 'cancelled' && v.at >= start && v.at.getTime() < start.getTime() + 7 * DAY,
    ).length;
    // Active = New … Reserved: L1–L4, L6, L7, L8 (L5 is lost; the subscriber and the merged record don't count).
    expect(d.team).toEqual([
      expect.objectContaining({
        id: agent.id,
        name: 'Dash Agent',
        role: 'Sales Agent',
        leads: 7,
        od: 2,
        vis: thisWeek,
      }),
    ]);
  });
});

describe('the same leads as the Pipeline', () => {
  it('gives a manager’s agent filter the agent’s own figures, and the pipeline value the Pipeline sums', async () => {
    const own = await dash(agent);
    const filtered = await dash(manager, { agent: `u:${agent.id}` });
    expect(filtered.query.agent).toBe(`u:${agent.id}`);
    const { pipeline, ...rest } = figures(filtered);
    expect(rest).toEqual(figures(own));
    expect(pipeline).toBe(await activePipelineValue(conn.db, agent));
    expect(filtered.funnel).toEqual(own.funnel);
    expect(filtered.recent.map((r) => r.id)).toEqual(own.recent.map((r) => r.id));
    expect(filtered.team.map((m) => m.id)).toEqual([agent.id]);
    expect(filtered.links.pipeline).toBe(`/admin/pipeline?owner=u%3A${agent.id}`);
    // An agent can't widen their scope with the filter, nor a manager pick someone outside sales.
    expect((await dash(agent, { agent: `u:${other.id}` })).query.agent).toBe('');
    expect((await dash(manager, { agent: `u:${admin.id}` })).query.agent).toBe('');
  });

  it('counts in the funnel exactly the board’s leads of the period, each at the furthest stage it reached', async () => {
    const d = await dash(manager);
    const period = periodOf('30d', NOW);
    const { cards } = await pipelineCards(conn.db, manager, DEFAULT_PIPELINE_QUERY, NOW);
    const inPeriod = cards.filter((c) => new Date(c.createdAt) >= period.start);
    const ranks = await Promise.all(
      inPeriod.map(async (c) => {
        if (c.stage !== 'lost') return stageIndex(c.stage);
        const [l] = await conn.db.select().from(t.leads).where(eq(t.leads.id, c.id));
        return stageIndex(await lostFromOf(conn.db, l!));
      }),
    );
    expect(d.funnel.map((f) => f.v)).toEqual([0, 1, 2, 3, 4, 5, 6].map((k) => ranks.filter((r) => r >= k).length));
    expect(d.lost).toBe(inPeriod.filter((c) => c.stage === 'lost').length);
    expect(kpi(d, 'new')!.n).toBe(inPeriod.length);
    expect(d.sources.reduce((s, r) => s + r.v, 0)).toBe(inPeriod.length);
    expect(kpi(d, 'pipeline')!.n).toBe(await activePipelineValue(conn.db, manager));
  });

  it('counts every unit by its one status, and lists the listings added last', async () => {
    const d = await dash(manager);
    const rows = await conn.db.select({ status: t.units.status, n: count() }).from(t.units).groupBy(t.units.status);
    const n = (s: string) => Number(rows.find((r) => r.status === s)?.n ?? 0);
    expect(d.inventory).toEqual({
      total: n('available') + n('reserved') + n('sold'),
      available: n('available'),
      reserved: n('reserved'),
      sold: n('sold'),
    });
    expect(kpi(d, 'properties')).toMatchObject({
      n: d.inventory.total,
      note: `${n('available')} available · ${n('reserved')} reserved · ${n('sold')} sold`,
    });
    const latest = await conn.db
      .select({ id: t.listings.id })
      .from(t.listings)
      .orderBy(desc(t.listings.createdAt), asc(t.listings.sortOrder), asc(t.listings.id))
      .limit(3);
    expect(d.latest.map((l) => l.id)).toEqual(latest.map((l) => l.id));
    expect(d.latest[0]!.sub).toMatch(/ · ETB \d+\.\dM · added today$/);
  });

  it('counts the overdue follow-ups of every live lead for a manager', async () => {
    const d = await dash(manager);
    const open = await conn.db
      .select({ dueAt: t.tasks.dueAt })
      .from(t.tasks)
      .innerJoin(t.leads, eq(t.leads.id, t.tasks.leadId))
      .where(and(isNull(t.tasks.completedAt), isNull(t.leads.mergedInto), isNull(t.leads.deletedAt)));
    expect(kpi(d, 'overdue')!.n).toBe(open.filter((r) => r.dueAt < NOW).length);
  });
});

describe('roles', () => {
  it('shows a Content Editor no sales figures (no lead access), only the inventory', async () => {
    const d = await dash(await staffUser('content_editor'));
    expect(figures(d)).toEqual({
      properties: d.inventory.total,
      new: null,
      qualified: null,
      visits: null,
      reservations: null,
      sales: null,
      overdue: null,
    });
    expect(kpi(d, 'new')!.note).toBe('not shown for your role');
    expect(d.seesLeads).toBe(false);
    expect([d.recent, d.followUps.items, d.visits, d.feed, d.top, d.team, d.sources]).toEqual([
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
    expect(d.banner).toBe('Content Editor view — sales figures are read-only and customer contact details are masked.');
    expect(d.links).toEqual({
      pipeline: null,
      reports: null,
      leadGen: null,
      inventory: null,
      schedule: null,
      tasks: null,
    });
  });

  it('gives Marketing and Viewer every figure read-only, with the design’s banners', async () => {
    const viewer = await dash(await staffUser('viewer'));
    expect(viewer.banner).toBe('Read-only management view — no edits, exports are logged in the audit trail.');
    expect(kpi(viewer, 'new')!.n).toBe(kpi(await dash(manager), 'new')!.n);
    expect(viewer.followUps.items.length).toBeGreaterThan(0);
    expect(viewer.followUps.items.every((f) => !f.canEdit)).toBe(true);
    const marketing = await dash(await staffUser('marketing'));
    expect(marketing.banner).toBe('Marketing view — leads, sources and campaigns; reservations are read-only.');
    expect(kpi(marketing, 'pipeline')!.n).toBe(kpi(await dash(manager), 'pipeline')!.n);
    expect(marketing.agents.length).toBeGreaterThan(0);
    // Super Admin and Sales Manager: no banner.
    expect((await dash(admin)).banner).toBeNull();
    expect((await dash(manager)).banner).toBeNull();
  });
});

describe('follow-ups and "View as"', () => {
  const tick = (user: Staff, leadId: string, taskId: number, action: 'done' | 'undo') =>
    CRM_ENDPOINTS['POST /api/crm/leads/[id]/tasks/[taskId]']!(
      new Request(`${BASE}/api/crm/leads/${leadId}/tasks/${taskId}`, {
        method: 'POST',
        headers: { cookie: user.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      }),
      deps,
    );

  it('ticks a follow-up off through the task endpoint (audited) and back', async () => {
    const res = await tick(agent, L.l4, tasks.laterToday, 'done');
    expect(res.status).toBe(200);
    let d = await dash(agent);
    expect(d.followUps.items.find((f) => f.id === tasks.laterToday)).toMatchObject({ done: true });
    expect(d.followUps.today).toBe(0);
    const [row] = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.entityId, L.l4), eq(t.auditEvents.action, 'task.completed')));
    expect(row).toMatchObject({ userId: agent.id });
    expect((await tick(agent, L.l4, tasks.laterToday, 'undo')).status).toBe(200);
    d = await dash(agent);
    expect(d.followUps.today).toBe(1);
    // Another agent's lead: refused.
    expect((await tick(other, L.l4, tasks.laterToday, 'done')).status).toBe(403);
  });

  it('shows a Super Admin viewing as an agent the agent’s scope, read-only, and audits it', async () => {
    const c = await sessionCookie(conn.db, admin.id, { secret: SECRET });
    const cookie = `${c.name}=${c.value}`;
    const resolve = async () => {
      const r = await resolveCrmUser(new Headers({ cookie }), deps);
      if (r.status !== 'ok') throw new Error(r.status);
      return r.user;
    };
    expect(await startViewAs(conn.db, await resolve(), { role: 'sales_agent', userId: agent.id })).toEqual({
      ok: true,
    });
    const viewing = await resolve();
    expect(viewing).toMatchObject({ id: agent.id, role: 'sales_agent', readOnly: true });

    const d = await dash(viewing);
    const own = await dash(agent);
    expect(figures(d)).toEqual(figures(own));
    expect(d.funnel).toEqual(own.funnel);
    // The shell's read-only banner names the person viewed (src/components/crm/shell/crm-shell.tsx).
    expect(viewing.viewAs).toEqual({ role: 'sales_agent', userId: agent.id, name: 'Dash Agent' });
    expect(d.banner).toBe(own.banner);
    expect(d.followUps.items.every((f) => !f.canEdit)).toBe(true);

    // Nothing can be changed while viewing as: the tick is refused and the task stays open.
    const refused = await tick({ ...admin, cookie }, L.l2, tasks.overdue2d, 'done');
    expect(refused.status).toBe(403);
    const [still] = await conn.db.select().from(t.tasks).where(eq(t.tasks.id, tasks.overdue2d));
    expect(still!.completedAt).toBeNull();

    const audits = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.entityId, agent.id), eq(t.auditEvents.action, 'view_as.started')));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ userId: admin.id, after: { role: 'sales_agent', userId: agent.id } });

    expect(await stopViewAs(conn.db, viewing)).toEqual({ ok: true });
    const backUser = await resolve();
    const back = await dash(backUser);
    expect(backUser.viewAs).toBeNull();
    expect(back.banner).toBeNull();
  });
});
