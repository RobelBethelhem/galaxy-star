// Projects against the test database (plan Phase 3 "CrmProjects"; Req §4.2, §6): the screen's data per role (figures,
// computed availability, the launch list and waitlist in the user's scope with contacts masked); "Publish changes" (the
// overview, the switches with the readiness check, the menu's "Featured" column, the launch spotlight, unit prices
// through the units, the payment plan that must total 100% — refused by the service and by the database — progress and
// floors built, milestones), never a unit's status; "+ New project" and "+ Add unit type"; site updates with photos and
// their follower emails, sent once (and the cron's backstop, the unfollow link); the lists' CSV (audited) and messages;
// the audit wording; the cleanup of project uploads nobody kept. Rebuilds DATABASE_URL_TEST before it starts.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_PROJECTS_QUERY, NEW_TEAM, type ProjectsQuery } from '../../src/lib/crm/projects';
import { AREA_CENTRES } from '../../src/lib/site/geo';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { changeTeam } from '../../src/server/auth/staff';
import * as t from '../../src/server/db/schema';
import { releaseReservation, reserveUnit } from '../../src/server/inventory/transitions';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { intake } from '../../src/server/leads/intake';
import { removeUnusedUploads } from '../../src/server/media/cleanup';
import type { UploadedFile } from '../../src/server/media/upload';
import { listCsv, messageList, setListLater } from '../../src/server/projects/lists';
import {
  addUnitType,
  createProject,
  deleteProject,
  saveProject,
  uploadProjectPhoto,
  type ProjectOutcome,
} from '../../src/server/projects/manage';
import { loadProjects } from '../../src/server/projects/screen';
import {
  notifyFollowers,
  postSiteUpdate,
  sendPendingFollowerEmails,
  setLater,
  unfollow,
  unfollowLink,
  verifyUnfollow,
} from '../../src/server/projects/updates';
import { auditPage } from '../../src/server/reports/audit-log';
import { makeStaff } from '../support/crm-auth';

const NOW = new Date();
let conn: Connection;
let mediaRoot: string;
let outbox: string;
const refreshed: string[][] = [];
const env = { media: process.env.MEDIA_ROOT, mail: process.env.MAIL_OUTBOX, secret: process.env.BETTER_AUTH_SECRET };
/** Sends scheduled "after the answer", awaited by the tests. */
let scheduled: Promise<unknown>[] = [];

beforeAll(async () => {
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-projects-'));
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-projects-'));
  process.env.MEDIA_ROOT = mediaRoot;
  process.env.MAIL_OUTBOX = outbox;
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-for-unfollow-links-0123456789';
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  setLater((work) => void scheduled.push(work()));
  setListLater((work) => void scheduled.push(work()));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setWebsiteRevalidator();
  setLater();
  setListLater();
  for (const [k, v] of [
    ['MEDIA_ROOT', env.media],
    ['MAIL_OUTBOX', env.mail],
    ['BETTER_AUTH_SECRET', env.secret],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await conn?.close();
  rmSync(mediaRoot, { recursive: true, force: true });
  rmSync(outbox, { recursive: true, force: true });
});
afterEach(() => {
  refreshed.length = 0;
});
const settle = async () => {
  const all = scheduled;
  scheduled = [];
  await Promise.all(all);
};
const mails = () =>
  readdirSync(outbox)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string; text: string });

const asUser = (u: { id: string; name: string; email: string; role: Role }, readOnly = false): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly,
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
const ok = <T extends { ok: boolean }>(r: T) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<T, { ok: true }>;
};
const refused = (r: { ok: boolean }, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<ProjectOutcome, { ok: false }>;
};
const project = async (id: string) => (await conn.db.select().from(t.projects).where(eq(t.projects.id, id)))[0]!;
const plan = async (id: string) =>
  (await conn.db.select().from(t.paymentPlans).where(eq(t.paymentPlans.projectId, id)))[0];
const screen = (user: CrmUser, q: Partial<ProjectsQuery> = {}) =>
  loadProjects(conn.db, user, { ...DEFAULT_PROJECTS_QUERY, ...q }, NOW);
const auditOf = (entity: string, entityId: string, action?: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.entity, entity),
        eq(t.auditEvents.entityId, entityId),
        action ? eq(t.auditEvents.action, action) : undefined,
      ),
    )
    .orderBy(desc(t.auditEvents.id));
const statuses = async (projectId: string) =>
  (
    await conn.db
      .select({ id: t.units.id, status: t.units.status })
      .from(t.units)
      .where(eq(t.units.projectId, projectId))
      .orderBy(t.units.id)
  ).map((u) => `${u.id}:${u.status}`);
async function jpeg(): Promise<UploadedFile> {
  const bytes = await sharp({
    create: { width: 1800, height: 1200, channels: 3, background: { r: 90, g: 110, b: 140 } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { name: 'slab.jpg', type: 'image/jpeg', bytes: new Uint8Array(bytes) };
}
const follow = (projectId: string, contact: string) =>
  intake(
    conn.db,
    { form: 'follow_updates', locale: 'en', page: '/projects', fields: { contact }, context: { projectId } },
    {
      ip: `10.81.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
      userAgent: 'Mozilla/5.0',
      siteHosts: [],
    },
  );

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let marketing: CrmUser;
let editor: CrmUser;
let viewer: CrmUser;
beforeAll(async () => {
  [admin, manager, agent, marketing, editor, viewer] = await Promise.all([
    crmUser('super_admin'),
    crmUser('sales_manager'),
    crmUser('sales_agent'),
    crmUser('marketing'),
    crmUser('content_editor'),
    crmUser('viewer'),
  ]);
});

describe('the screen', () => {
  it('shows the design’s default: Sarbet Heights, its figures and computed availability', async () => {
    const d = await screen(manager);
    expect(d.selected?.slug).toBe('sarbet-heights');
    expect(d.tabs.map((x) => `${x.key}:${x.n}`)).toEqual([
      'all:13',
      'under_construction:4',
      'ready_to_move:6',
      'coming_soon:1',
      'sold_out:2',
    ]);
    expect(d.kpis.uc).toBe(4);
    // projects.json's 312 on Summit's launch list: 311 before the CRM + the sample's own lead (GS-000132).
    expect(d.kpis.launch).toBe(312);
    expect(d.kpis.onTime).toBe('8 / 8');
    const s = d.selected!;
    expect(s.units.map((u) => [u.label, u.total, u.avail, u.price])).toEqual([
      ['Studio', 14, 6, 5.9],
      ['1 bed', 40, 18, 8.4],
      ['2 bed', 42, 14, 12.9],
    ]);
    expect(s.plan).toMatchObject({ p0: 30, p1: 50, p2: 20, n: 8 });
    expect([s.prog, s.floors, s.built]).toEqual([48, 12, 7]);
    expect(s.milestones).toHaveLength(7);
    expect(s.updates.map((u) => u.d)).toEqual(['Oct 2026', 'Aug 2026', 'Jun 2026']);
    // Availability is the units' (unit_type_availability), never stored: the sum over the project's units.
    const [n] = await conn.db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(t.units)
      .where(and(eq(t.units.projectId, 'sarbet'), eq(t.units.status, 'available')));
    expect(n!.n).toBe(38);
    expect(d.rows.find((r) => r.id === 'sarbet')).toMatchObject({ avail: 38, total: 96 });
  });

  it('keeps the project in the editor whatever the status tab', async () => {
    const d = await screen(manager, { status: 'coming_soon' });
    expect(d.rows.map((r) => r.id)).toEqual(['summit']);
    expect(d.selected?.id).toBe('sarbet');
  });

  it('lists the launch list in the user’s scope; a Content Editor gets the figures only', async () => {
    const m = (await screen(manager, { project: 'summit-park-residences' })).selected!.list;
    expect(m).toMatchObject({ kind: 'launch', label: 'On the launch list', count: 312, before: 311 });
    expect(m.rows?.map((r) => r.key)).toEqual(['GS-000132']);
    expect(m.rows?.[0]).toMatchObject({ n: 'Liya Haile', where: 'Toronto, Canada', href: '/admin/leads/GS-000132' });
    const e = (await screen(editor, { project: 'summit-park-residences' })).selected!.list;
    expect(e.count).toBe(312);
    expect(e.rows).toBeNull();
    // An agent sees only their own sign-ups.
    const a = (await screen(agent, { project: 'summit-park-residences' })).selected!.list;
    expect(a.rows).toEqual([]);
  });

  it('lists the waitlist and the followers, contacts masked for Marketing and Viewers', async () => {
    await follow('bole', 'waiting.buyer@example.com');
    const m = (await screen(manager, { project: 'bole-sky-residences' })).selected!.list;
    expect(m.kind).toBe('waitlist');
    expect(m.rows?.map((r) => r.n)).toEqual(expect.arrayContaining(['Hiwot Tadesse', 'waiting.buyer@example.com']));
    const k = (await screen(marketing, { project: 'bole-sky-residences' })).selected!.list;
    expect(k.rows?.map((r) => r.n)).toEqual(expect.arrayContaining(['w***@example.com']));
    const v = (await screen(viewer, { project: 'bole-sky-residences' })).selected!.list;
    expect(v.rows?.some((r) => r.n.includes('waiting.buyer'))).toBe(false);
    // The list's search.
    const s = (await screen(manager, { project: 'bole-sky-residences', lq: 'Hiwot' })).selected!.list;
    expect(s.rows?.map((r) => r.n)).toEqual(['Hiwot Tadesse']);
  });
});

describe('Publish changes', () => {
  it('saves the overview, audits it and refreshes the website; a Content Editor publishes at once', async () => {
    const r = ok(
      await saveProject(conn.db, editor, 'cmctown', {
        tag: 'Three-level townhouses with private gardens and two parking spaces',
        hand: 'Q3 2027',
        desc: 'Thirty-six townhouses in a gated compound.',
      }),
    );
    expect(r.message).toBe('CMC Townhomes published · Projects page updated');
    const p = await project('cmctown');
    expect(p.tagline?.en).toBe('Three-level townhouses with private gardens and two parking spaces');
    expect([p.handoverLabel, Number(p.handoverSort)]).toEqual(['Q3 2027', 2027.3]);
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [e] = await auditOf('project', 'cmctown', 'project.updated');
    expect(e).toMatchObject({ userId: editor.actor.id });
    expect(e!.after).toMatchObject({ fields: ['handover', 'tagline', 'description'], name: 'CMC Townhomes' });
    // Nothing changed: nothing written.
    expect(ok(await saveProject(conn.db, editor, 'cmctown', { hand: 'Q3 2027' })).message).toBe('Nothing to publish');
  });

  it('refuses the roles that only view, and "View as"', async () => {
    for (const u of [agent, marketing, viewer, asUser({ ...admin.actor, role: 'super_admin' }, true)]) {
      refused(await saveProject(conn.db, u, 'cmctown', { tag: 'x' }), 403);
    }
  });

  it('changes the status; sold out only when no unit is available', async () => {
    refused(await saveProject(conn.db, manager, 'lebu', { status: 'sold_out' }), 409, 'units_not_sold');
    ok(await saveProject(conn.db, manager, 'lebu', { status: 'ready_to_move' }));
    expect((await project('lebu')).status).toBe('ready_to_move');
    const [e] = await auditOf('project', 'lebu', 'project.status_changed');
    expect(e!.before).toEqual({ status: 'under_construction' });
    ok(await saveProject(conn.db, manager, 'lebu', { status: 'under_construction' }));
  });

  it('publishes only a project that is ready, and hides it again', async () => {
    ok(await saveProject(conn.db, manager, 'ayattown', { published: false }));
    expect((await project('ayattown')).published).toBe(false);
    const [e] = await auditOf('project', 'ayattown', 'project.visibility_changed');
    expect(e!.after).toMatchObject({ published: false });
    ok(await saveProject(conn.db, manager, 'ayattown', { published: true }));
    expect((await project('ayattown')).published).toBe(true);
  });

  it('moves the launch spotlight: one banner on the Projects page', async () => {
    ok(await saveProject(conn.db, manager, 'plaza', { spotlight: true }));
    expect((await project('plaza')).spotlight).toBe(true);
    expect((await project('summit')).spotlight).toBe(false);
    ok(await saveProject(conn.db, manager, 'summit', { spotlight: true }));
    expect((await project('plaza')).spotlight).toBe(false);
  });

  it('adds the project to the menu’s "Featured" column and takes it out', async () => {
    const featured = async () => {
      const [m] = await conn.db
        .select({ columns: t.menuItems.columns })
        .from(t.menuItems)
        .where(eq(t.menuItems.href, '/projects'));
      return m!.columns!.find((c) => c.title === 'Featured')!.links.map((l) => l.href);
    };
    expect(await featured()).not.toContain('/projects/cmc-townhomes');
    ok(await saveProject(conn.db, manager, 'cmctown', { menu: true }));
    const links = await featured();
    // Before "Delivery record", after the other projects.
    expect(links.slice(-2)).toEqual(['/projects/cmc-townhomes', '/projects#record']);
    expect((await project('cmctown')).featuredInMenu).toBe(true);
    ok(await saveProject(conn.db, manager, 'cmctown', { menu: false }));
    expect(await featured()).not.toContain('/projects/cmc-townhomes');
  });

  describe('the payment plan', () => {
    it('accepts a plan that totals 100%', async () => {
      ok(await saveProject(conn.db, editor, 'sarbet', { plan: { p0: 25, p1: 55, p2: 20, n: 10 } }));
      expect(await plan('sarbet')).toMatchObject({
        downPaymentPercent: 25,
        duringConstructionPercent: 55,
        onHandoverPercent: 20,
        installments: 10,
        frequency: 'quarterly',
      });
      const [e] = await auditOf('project', 'sarbet', 'project.plan_changed');
      expect(e!.before).toMatchObject({ p0: 30, p1: 50, p2: 20, n: 8 });
    });

    it('refuses 99% and 101% (the service) and leaves the plan as it was', async () => {
      for (const p of [
        { p0: 25, p1: 54, p2: 20, n: 10 },
        { p0: 25, p1: 56, p2: 20, n: 10 },
      ]) {
        const r = refused(await saveProject(conn.db, editor, 'sarbet', { plan: p }), 400, 'invalid');
        expect(r.message).toBe('Fix the payment plan: it must total 100%');
        expect(r.errors?.plan).toMatch(/add up to (99|101)% — they must total 100%/);
      }
      expect((await plan('sarbet'))!.duringConstructionPercent).toBe(55);
    });

    it('is refused by the database too (its CHECK constraint)', async () => {
      for (const during of [54, 56]) {
        await expect(
          conn.db
            .update(t.paymentPlans)
            .set({ duringConstructionPercent: during })
            .where(eq(t.paymentPlans.projectId, 'sarbet')),
        ).rejects.toThrow();
        await expect(
          conn.db.insert(t.paymentPlans).values({
            projectId: 'gerji',
            downPaymentPercent: 50,
            duringConstructionPercent: during - 5,
            onHandoverPercent: 0,
            installments: 12,
            frequency: 'monthly',
          }),
        ).rejects.toThrow();
      }
      expect((await plan('sarbet'))!.duringConstructionPercent).toBe(55);
      expect(await plan('gerji')).toBeUndefined();
    });

    it('creates a plan for a project without one', async () => {
      ok(await saveProject(conn.db, manager, 'gerji', { plan: { p0: 40, p1: 60, p2: 0, n: 12 } }));
      expect(await plan('gerji')).toMatchObject({ downPaymentPercent: 40, frequency: 'quarterly' });
      await conn.db.delete(t.paymentPlans).where(eq(t.paymentPlans.projectId, 'gerji'));
    });
  });

  describe('unit prices', () => {
    it('sets the unit type’s price and its available units’ (setUnitFacts, audited on each unit); never a status', async () => {
      const before = await statuses('sarbet');
      const [type] = await conn.db
        .select()
        .from(t.unitTypes)
        .where(and(eq(t.unitTypes.projectId, 'sarbet'), eq(t.unitTypes.label, 'Studio')));
      // One available studio priced on its own (Website listings) keeps its price.
      const [own] = await conn.db
        .select({ id: t.units.id, code: t.units.code })
        .from(t.units)
        .where(and(eq(t.units.unitTypeId, type!.id), eq(t.units.status, 'available')))
        .limit(1);
      await conn.db.update(t.units).set({ priceEtb: 6_100_000 }).where(eq(t.units.id, own!.id));
      const r = ok(await saveProject(conn.db, editor, 'sarbet', { prices: [{ id: type!.id, price: 6.2 }] }));
      expect(r.message).toBe(
        'Sarbet Heights published · Projects page updated · 1 price updated (1 unit priced on their own kept theirs)',
      );
      const units = await conn.db.select().from(t.units).where(eq(t.units.unitTypeId, type!.id));
      expect(
        units.filter((u) => u.status === 'available' && u.id !== own!.id).every((u) => u.priceEtb === 6_200_000),
      ).toBe(true);
      expect(units.find((u) => u.id === own!.id)!.priceEtb).toBe(6_100_000);
      expect(units.filter((u) => u.status === 'sold').every((u) => u.priceEtb === 5_900_000)).toBe(true);
      expect((await conn.db.select().from(t.unitTypes).where(eq(t.unitTypes.id, type!.id)))[0]!.basePriceEtb).toBe(
        6_200_000,
      );
      const moved = units.find((u) => u.status === 'available' && u.id !== own!.id)!;
      const [e] = await auditOf('unit', moved.id, 'unit.price_changed');
      expect(e).toMatchObject({ userId: editor.actor.id, before: { priceEtb: 5_900_000 } });
      expect(e!.after).toMatchObject({ priceEtb: 6_200_000, code: moved.code });
      const [te] = await auditOf('unit_type', String(type!.id), 'unit_type.price_changed');
      expect(te!.after).toMatchObject({ units: 5, kept: 1, projectName: 'Sarbet Heights' });
      // The website's "From" follows the units (unit_type_availability), and no unit changed status.
      const d = await screen(manager);
      expect(d.selected!.units[0]).toMatchObject({ price: 6.2, from: 6.1, avail: 6 });
      expect(await statuses('sarbet')).toEqual(before);
    });

    it('refuses a price that isn’t one, and a unit type of another project', async () => {
      refused(await saveProject(conn.db, manager, 'sarbet', { prices: [{ id: 1, price: 0 }] }), 400);
      const [bole] = await conn.db.select().from(t.unitTypes).where(eq(t.unitTypes.projectId, 'bole')).limit(1);
      refused(await saveProject(conn.db, manager, 'sarbet', { prices: [{ id: bole!.id, price: 9 }] }), 400);
    });
  });

  it('a Content Editor never changes a unit’s status: Units & reservations refuses them', async () => {
    const [u] = await conn.db
      .select()
      .from(t.units)
      .where(and(eq(t.units.projectId, 'cmctown'), eq(t.units.status, 'available')))
      .limit(1);
    refused(
      await reserveUnit(conn.db, editor, u!.id, {
        lead: 'GS-000123',
        startsOn: '2026-11-01',
        expiresOn: '2026-11-20',
        agent: `u:${manager.id}`,
      }),
      403,
    );
    refused(await releaseReservation(conn.db, editor, u!.id, {}), 403);
    // Project fields that look like availability are not accepted.
    refused(await saveProject(conn.db, editor, 'cmctown', { available: 3 } as never), 400);
    expect((await conn.db.select().from(t.units).where(eq(t.units.id, u!.id)))[0]!.status).toBe('available');
  });

  it('saves the progress with the floors built (all of them at 100%)', async () => {
    ok(await saveProject(conn.db, manager, 'plaza', { prog: 33, built: 6 }));
    expect(await project('plaza')).toMatchObject({ progressPercent: 33, floorsStructurallyComplete: 6 });
    const [e] = await auditOf('project', 'plaza', 'project.progress_changed');
    expect(e!.before).toMatchObject({ prog: 27, built: 4 });
    ok(await saveProject(conn.db, manager, 'plaza', { prog: 100, built: 3 }));
    expect(await project('plaza')).toMatchObject({ progressPercent: 100, floorsStructurallyComplete: 20 });
    // More floors built than the building has: held at its floors.
    ok(await saveProject(conn.db, manager, 'plaza', { prog: 27, built: 40 }));
    expect((await project('plaza')).floorsStructurallyComplete).toBe(20);
    ok(await saveProject(conn.db, manager, 'plaza', { prog: 27, built: 4 }));
  });

  it('adds, edits, reorders, completes and removes milestones', async () => {
    const current = await conn.db
      .select()
      .from(t.projectMilestones)
      .where(eq(t.projectMilestones.projectId, 'lebu'))
      .orderBy(t.projectMilestones.sort);
    expect(current).toHaveLength(7);
    const list = current.map((m) => ({
      id: m.id as number | null,
      label: m.label.en,
      status: m.status,
      date: m.dateLabel ?? '',
    }));
    // Foundations done, "Structure" renamed, the last two swapped, the 5th removed, one added.
    list[2] = { ...list[2]!, status: 'done' };
    list[3] = { ...list[3]!, label: 'Structure & villas 1–6', status: 'in_progress' };
    const [a, b] = [list[5]!, list[6]!];
    const next = [
      ...list.slice(0, 4),
      b,
      a,
      { id: null, label: 'Landscaping', status: 'planned' as const, date: 'Q3 2027' },
    ];
    ok(await saveProject(conn.db, editor, 'lebu', { milestones: next }));
    const after = await conn.db
      .select()
      .from(t.projectMilestones)
      .where(eq(t.projectMilestones.projectId, 'lebu'))
      .orderBy(t.projectMilestones.sort);
    expect(after.map((m) => [m.label.en, m.status, m.dateLabel])).toEqual(
      next.map((m) => [m.label, m.status, m.date || null]),
    );
    // The project page's line under a milestone stays.
    expect(after[0]!.description).toEqual(current[0]!.description);
    const [e] = await auditOf('project', 'lebu', 'project.milestones_changed');
    expect(e!.after).toMatchObject({ name: 'Lebu Hillside Villas' });
    expect((e!.after as { changes: string[] }).changes).toEqual(
      expect.arrayContaining(['1 removed', '1 added', 'reordered', 'Foundations done']),
    );
    refused(
      await saveProject(conn.db, editor, 'lebu', {
        milestones: [{ id: null, label: '', status: 'planned', date: '' }],
      }),
      400,
    );
  });
});

describe('the location on the map', () => {
  it('saves the GPS location (the street map’s place) and the pin’s name, audited; the area’s centre until then', async () => {
    const s = (await screen(manager, { project: 'kazanchis-business-tower' })).selected!;
    expect(s).toMatchObject({ pinLabel: 'Kazanchis Tower', gps: null });
    // No GPS yet: the website (and the editor's other places) put it at Kazanchis' centre.
    expect((await screen(manager)).pins).toContainEqual({
      id: 'kaz',
      label: 'Kazanchis Tower',
      lat: AREA_CENTRES.kazanchis!.lat,
      lng: AREA_CENTRES.kazanchis!.lng,
    });

    const r = ok(await saveProject(conn.db, editor, 'kaz', { gps: { lat: 9.01281234, lng: 38.766 } }));
    expect(r.message).toBe('Kazanchis Business Tower published · Projects page updated');
    const p = await project('kaz');
    expect([Number(p.lat), Number(p.lng)]).toEqual([9.012812, 38.766]);
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [e] = await auditOf('project', 'kaz', 'project.updated');
    expect(e!.after).toMatchObject({ fields: ['GPS location'], gps: { lat: 9.012812, lng: 38.766 } });
    expect(e!.before).toMatchObject({ gps: null });
    expect((await screen(manager)).pins).toContainEqual({
      id: 'kaz',
      label: 'Kazanchis Tower',
      lat: 9.012812,
      lng: 38.766,
    });
    expect(ok(await saveProject(conn.db, editor, 'kaz', { gps: { lat: 9.012812, lng: 38.766 } })).message).toBe(
      'Nothing to publish',
    );

    // The pin's name: the illustrative position the seed gave is kept with it.
    ok(await saveProject(conn.db, editor, 'kaz', { pinLabel: 'Kazanchis' }));
    expect((await project('kaz')).mapPosition).toEqual({ xPercent: 46, yPercent: 40, pinLabel: 'Kazanchis' });
    const [named] = await auditOf('project', 'kaz', 'project.updated');
    expect(named!.after).toMatchObject({ fields: ['name on the map'] });
    ok(await saveProject(conn.db, editor, 'kaz', { pinLabel: 'Kazanchis Tower' }));
  });

  it('refuses GPS outside Ethiopia and the roles that only view; clearing it puts the project back at its area’s centre', async () => {
    // A swapped pair is refused, not kept.
    const swapped = refused(await saveProject(conn.db, editor, 'kaz', { gps: { lat: 38.766, lng: 9.0128 } }), 400);
    expect(swapped.errors).toHaveProperty('gps');
    refused(await saveProject(conn.db, marketing, 'kaz', { gps: { lat: 9.01, lng: 38.76 } }), 403);
    ok(await saveProject(conn.db, editor, 'kaz', { gps: null }));
    const p = await project('kaz');
    expect([p.lat, p.lng]).toEqual([null, null]);
    expect((await screen(manager)).pins.find((x) => x.id === 'kaz')).toMatchObject(AREA_CENTRES.kazanchis!);
  });
});

describe('+ New project and + Add unit type', () => {
  it('creates a hidden draft; it is published once it has a cover, an area and a unit type', async () => {
    const r = ok(await createProject(conn.db, editor));
    expect(r).toMatchObject({ status: 201, slug: 'new-project' });
    const p = await project('new-project');
    expect(p).toMatchObject({ published: false, status: 'coming_soon', name: 'New project' });
    // A second click opens the same empty draft: no second one is made.
    expect(ok(await createProject(conn.db, editor))).toMatchObject({ status: 200, slug: 'new-project' });
    refused(await createProject(conn.db, viewer), 403);
    // Not ready.
    refused(await saveProject(conn.db, editor, 'new-project', { published: true }), 400);
    ok(await saveProject(conn.db, editor, 'new-project', { name: 'Kality Gardens', area: 'Kality' }));
    refused(await saveProject(conn.db, editor, 'new-project', { published: true }), 409, 'not_ready');
    const photo = ok(await uploadProjectPhoto(conn.db, editor, 'new-project', await jpeg()));
    expect(photo.status).toBe(201);
    ok(await saveProject(conn.db, editor, 'new-project', { cover: photo.photo!.id }));
    refused(await saveProject(conn.db, editor, 'new-project', { published: true }), 409, 'not_ready');
    const u = ok(
      await addUnitType(conn.db, editor, 'new-project', {
        label: '2 bed',
        category: 'apartment',
        bedrooms: 2,
        bathrooms: 2,
        m2: 110,
        price: 9.5,
      }),
    );
    expect(u.message).toBe('2 bed added to Kality Gardens · add its units in Units & reservations');
    const [type] = await conn.db.select().from(t.unitTypes).where(eq(t.unitTypes.projectId, 'new-project'));
    expect(type).toMatchObject({ label: '2 bed', bedrooms: 2, bathrooms: 2 });
    refused(
      await addUnitType(conn.db, editor, 'new-project', {
        label: '2 BED',
        category: 'apartment',
        bedrooms: 2,
        m2: null,
        price: null,
      }),
      409,
      'exists',
    );
    // Saved as a draft, its page address is still the draft's.
    expect((await project('new-project')).slug).toBe('new-project');
    // Going on the website, it takes its name as its page address; the editor is told (it opens the project there).
    const live = ok(await saveProject(conn.db, editor, 'new-project', { published: true }));
    expect(live.slug).toBe('kality-gardens');
    expect(await project('new-project')).toMatchObject({ published: true, slug: 'kality-gardens' });
    expect((await screen(manager, { project: 'kality-gardens' })).selected).toMatchObject({
      id: 'new-project',
      publicHref: '/projects/kality-gardens',
    });
    // From then on the address stays (links to it keep working), whatever it is renamed, hidden or shown again.
    ok(await saveProject(conn.db, editor, 'new-project', { name: 'Kality Garden Homes', published: false }));
    expect(ok(await saveProject(conn.db, editor, 'new-project', { published: true })).slug).toBe('kality-gardens');
    ok(await saveProject(conn.db, editor, 'new-project', { name: 'Kality Gardens' }));
    // The next draft: the first one's ID is still "new-project", so it is not given out again.
    expect(ok(await createProject(conn.db, editor))).toMatchObject({ status: 201, slug: 'new-project-2' });
    expect((await auditOf('project', 'new-project', 'project.created')).length).toBe(1);
    // A photo of another project can't be its cover.
    refused(await saveProject(conn.db, editor, 'sarbet', { cover: photo.photo!.id }), 400);
  });

  it('its sales team is chosen, or made for it; the team’s people then take its enquiries in turn', async () => {
    const actor = { id: admin.actor.id, role: 'super_admin' as const, readOnly: false, ip: null };
    const enquire = async (name: string) => {
      const r = await intake(
        conn.db,
        {
          form: 'register_interest',
          locale: 'en',
          page: '/projects/kality-gardens',
          fields: { name, phone: `0911 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}` },
          context: { projectId: 'new-project' },
        },
        {
          ip: `10.82.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
          userAgent: 'Mozilla/5.0',
          siteHosts: [],
        },
      );
      expect(r.status).toBe(201);
      const id = (r.body as { reference: string }).reference;
      return (await conn.db.select().from(t.leads).where(eq(t.leads.id, id)))[0]!;
    };
    ok(await saveProject(conn.db, editor, 'new-project', { status: 'under_construction' }));
    // No team: the enquiry waits for a manager.
    expect(await enquire('No Team Yet')).toMatchObject({ assignedUserId: null, assignedTeamId: null });

    // A team that does not exist, or a desk that is not a project's sales team, is refused.
    refused(await saveProject(conn.db, editor, 'new-project', { team: 'nope' }), 400);
    refused(await saveProject(conn.db, editor, 'new-project', { team: 'diaspora-desk' }), 400);
    refused(await saveProject(conn.db, marketing, 'new-project', { team: 'bole-sky' }), 403);

    // "A new team for this project": named after it.
    ok(await saveProject(conn.db, editor, 'new-project', { team: NEW_TEAM }));
    expect((await project('new-project')).salesTeamId).toBe('new-project');
    const [team] = await conn.db.select().from(t.teams).where(eq(t.teams.id, 'new-project'));
    expect(team).toMatchObject({ name: 'Kality Gardens team', kind: 'project_sales' });
    const data = await screen(manager, { project: 'kality-gardens' });
    expect(data.selected!.team).toBe('new-project');
    expect(data.teamOptions.find((o) => o.id === 'new-project')).toEqual({
      id: 'new-project',
      name: 'Kality Gardens team',
      people: '',
    });
    expect(data.teamOptions.map((o) => o.id)).toEqual(expect.arrayContaining(['bole-sky', 'sarbet']));
    expect(data.teamOptions.some((o) => o.id === 'diaspora-desk')).toBe(false);
    const events = await auditOf('project', 'new-project', 'project.updated');
    expect(events.some((e) => (e.after as { team?: string }).team === 'new-project')).toBe(true);
    // Nobody is in it yet: still for a manager, with the team.
    expect(await enquire('Empty Team')).toMatchObject({ assignedUserId: null, assignedTeamId: 'new-project' });

    // Users, roles & audit › Team puts the agent in it (that team only); the next enquiry is theirs.
    expect(await changeTeam(conn.db, { ...actor, role: 'sales_manager' }, agent.id, 'new-project')).toMatchObject({
      ok: false,
      error: 'forbidden',
    });
    expect(await changeTeam(conn.db, actor, agent.id, 'nope')).toMatchObject({ ok: false, error: 'invalid' });
    expect(await changeTeam(conn.db, actor, agent.id, 'bole-sky')).toMatchObject({ ok: true, changed: true });
    expect(await changeTeam(conn.db, actor, agent.id, 'new-project')).toEqual({
      ok: true,
      changed: true,
      team: 'Kality Gardens team',
    });
    expect(await changeTeam(conn.db, actor, agent.id, 'new-project')).toMatchObject({ ok: true, changed: false });
    const memberships = await conn.db.select().from(t.teamMembers).where(eq(t.teamMembers.userId, agent.id));
    expect(memberships.map((m) => m.teamId)).toEqual(['new-project']);
    const moves = await auditOf('user', agent.id, 'user.teams_changed');
    expect(moves.map((m) => m.after)).toEqual(
      expect.arrayContaining([{ teams: ['bole-sky'] }, { teams: ['new-project'] }]),
    );
    const people = (await screen(manager, { project: 'kality-gardens' })).teamOptions.find(
      (o) => o.id === 'new-project',
    )!.people;
    expect(people).not.toBe('');
    expect(await enquire('Team Lead')).toMatchObject({ assignedUserId: agent.id, assignedTeamId: 'new-project' });

    // No team again; the agent leaves theirs.
    ok(await saveProject(conn.db, editor, 'new-project', { team: '' }));
    expect((await project('new-project')).salesTeamId).toBeNull();
    expect(await changeTeam(conn.db, actor, agent.id, null)).toEqual({ ok: true, changed: true, team: null });
    expect(await conn.db.select().from(t.teamMembers).where(eq(t.teamMembers.userId, agent.id))).toEqual([]);
  });
});

describe('site updates', () => {
  it('posts an update with photos, shows it at once and emails the followers once', async () => {
    await follow('sarbet', 'first.follower@example.com');
    await follow('sarbet', 'second.follower@example.com');
    await follow('sarbet', '+251 91 222 3344');
    const before = mails().length;
    const photo = ok(await uploadProjectPhoto(conn.db, editor, 'sarbet', await jpeg()));
    const r = await postSiteUpdate(conn.db, editor, 'sarbet', {
      text: 'Floor 8 slab poured. Windows arriving on site next week.',
      photos: [photo.photo!.id],
      notify: true,
    });
    const posted = ok(r);
    expect(posted.message).toBe(
      'Posted to the project page · sent to 2 followers by email · 1 with WhatsApp only are not messaged yet',
    );
    expect(posted.update).toMatchObject({ t: 'Floor 8 slab poured. Windows arriving on site next week.' });
    expect(posted.update.photos).toHaveLength(1);
    expect(refreshed).toEqual([['listings', 'projects']]);
    await settle();
    const sent = mails().slice(before);
    expect(sent.map((m) => m.to).sort()).toEqual(['first.follower@example.com', 'second.follower@example.com']);
    expect(sent[0]!.subject).toMatch(/^Sarbet Heights: site update, [A-Z][a-z]{2} \d{4}$/);
    expect(sent[0]!.text).toContain('Floor 8 slab poured.');
    expect(sent[0]!.text).toContain('/projects/sarbet-heights#construction');
    expect(sent[0]!.text).toContain('/api/unfollow?p=sarbet&c=');
    // Once: a second call (or the cron) finds it claimed.
    const id = posted.update.id;
    expect(await notifyFollowers(conn.db, id)).toBeNull();
    expect(await sendPendingFollowerEmails(conn.db, new Date(Date.now() + 3_600_000))).toEqual({
      updates: 0,
      emailed: 0,
    });
    expect(mails().length).toBe(before + 2);
    const [row] = await conn.db.select().from(t.siteUpdates).where(eq(t.siteUpdates.id, id));
    expect(row).toMatchObject({ notifyFollowers: true, followersNotified: 2, postedBy: editor.actor.id });
    expect(row!.photoMediaIds).toEqual([photo.photo!.id]);
    const [p] = await auditOf('site_update', String(id), 'site_update.posted');
    expect(p!.after).toMatchObject({ photos: 1, notify: true, name: 'Sarbet Heights' });
    const [n] = await auditOf('site_update', String(id), 'site_update.followers_notified');
    expect(n).toMatchObject({ userId: null });
    expect(n!.after).toMatchObject({ emailed: 2, failed: 0, phoneOnly: 1 });
    // The editor lists it first.
    const d = await screen(manager);
    expect(d.selected!.updates[0]).toMatchObject({ id, sent: 'emailed to 2 followers' });
  });

  it('posts without emails when "Notify followers" is off; the cron sends what was never claimed', async () => {
    const before = mails().length;
    const quiet = ok(
      await postSiteUpdate(conn.db, manager, 'sarbet', { text: 'Lift shafts complete.', notify: false }),
    );
    expect(quiet.message).toBe('Posted to the project page');
    await settle();
    expect(mails().length).toBe(before);
    // An update whose emails were asked for but never sent (the process stopped): the cron's backstop.
    setLater(() => undefined);
    const loud = ok(await postSiteUpdate(conn.db, manager, 'sarbet', { text: 'Facade samples on site.' }));
    setLater((work) => void scheduled.push(work()));
    const later = new Date(Date.now() + 5 * 60_000);
    expect(await sendPendingFollowerEmails(conn.db, later)).toEqual({ updates: 1, emailed: 2 });
    expect(await sendPendingFollowerEmails(conn.db, later)).toEqual({ updates: 0, emailed: 0 });
    expect(mails().length).toBe(before + 2);
    expect(loud.update.sent).toBe('sending to followers…');
  });

  it('refuses an empty update, a photo of another project and the roles that view only', async () => {
    refused(await postSiteUpdate(conn.db, manager, 'sarbet', { text: '  ' }), 400);
    const other = ok(await uploadProjectPhoto(conn.db, manager, 'plaza', await jpeg()));
    refused(await postSiteUpdate(conn.db, manager, 'sarbet', { text: 'x', photos: [other.photo!.id] }), 400);
    refused(await postSiteUpdate(conn.db, viewer, 'sarbet', { text: 'x' }), 403);
    refused(await postSiteUpdate(conn.db, agent, 'sarbet', { text: 'x' }), 403);
  });

  it('stops a follower’s emails with the signed link', async () => {
    const link = new URL(unfollowLink('sarbet', 'first.follower@example.com'));
    const s = link.searchParams.get('s')!;
    expect(verifyUnfollow('sarbet', 'first.follower@example.com', s)).toBe(true);
    expect(verifyUnfollow('sarbet', 'second.follower@example.com', s)).toBe(false);
    expect(verifyUnfollow('plaza', 'first.follower@example.com', s)).toBe(false);
    expect(await unfollow(conn.db, 'sarbet', 'first.follower@example.com')).toBe('Sarbet Heights');
    const before = mails().length;
    const r = ok(await postSiteUpdate(conn.db, manager, 'sarbet', { text: 'Roof works started.' }));
    await settle();
    expect(
      mails()
        .slice(before)
        .map((m) => m.to),
    ).toEqual(['second.follower@example.com']);
    expect(r.message).toContain('sent to 1 follower by email');
  });
});

describe('the launch list and waitlist: CSV and messages', () => {
  it('exports the list in the user’s scope, masked for Marketing, audited; a Content Editor is refused', async () => {
    const m = ok(await listCsv(conn.db, manager, 'bole', ''));
    expect(m.csv).toContain('"Waitlist","GS-000124","Hiwot Tadesse"');
    expect(m.csv).toContain('waiting.buyer@example.com');
    expect(m.filename).toMatch(/^bole-sky-residences-waitlist-\d{4}-\d{2}-\d{2}\.csv$/);
    const [e] = await auditOf('report', 'project-list:bole:waitlist', 'report.exported');
    expect(e!.after).toMatchObject({ count: m.count, list: 'waitlist', masked: false });
    const k = ok(await listCsv(conn.db, marketing, 'bole', ''));
    expect(k.csv).not.toContain('waiting.buyer@example.com');
    expect(k.csv).toContain('w***@example.com');
    const a = ok(await listCsv(conn.db, agent, 'summit', ''));
    expect(a.count).toBe(0);
    refused(await listCsv(conn.db, editor, 'bole', ''), 403);
    const s = ok(await listCsv(conn.db, manager, 'summit', ''));
    expect(s.csv).toContain('"Launch list","GS-000132","Liya Haile"');
  });

  it('emails the launch invitation to the list once; agents and Content Editors are refused', async () => {
    await conn.db.update(t.leads).set({ email: 'liya.haile@example.com' }).where(eq(t.leads.id, 'GS-000132'));
    const before = mails().length;
    const body = { subject: 'Summit Park: your launch invitation', text: 'Choose your floor first.' };
    const r = ok(await messageList(conn.db, marketing, 'summit', body));
    expect(r).toMatchObject({ emailed: 1 });
    expect(r.message).toMatch(/^Launch invitation sending to 1 person by email/);
    await settle();
    const sent = mails().slice(before);
    expect(sent.map((m) => [m.to, m.subject])).toEqual([['liya.haile@example.com', body.subject]]);
    expect(sent[0]!.text).toContain('/projects/summit-park-residences');
    refused(await messageList(conn.db, manager, 'summit', body), 409, 'already_sent');
    refused(await messageList(conn.db, agent, 'summit', body), 403);
    refused(await messageList(conn.db, editor, 'summit', body), 403);
    const [e] = await auditOf('project', 'summit', 'project.list_messaged');
    expect(e!.after).toMatchObject({ list: 'launch', emailed: 1, subject: body.subject });
    expect((await screen(manager, { project: 'summit-park-residences' })).selected!.list.lastSent).toMatch(/ by /);
  });
});

describe('the audit log and the cleanup', () => {
  it('words the project’s changes in CrmReports’ log', async () => {
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'Sarbet' }, NOW);
    const rows = page.rows.map((r) => `${r.act} · ${r.rec} · ${r.det}`);
    expect(rows).toEqual(
      expect.arrayContaining([
        'Payment plan · Sarbet Heights · Payment plan 30 / 50 / 20 · 8 installments → 25 / 55 / 20 · 10 installments',
        'Price · Sarbet Heights · Studio · Price updated ETB 5.9M → 6.2M · 5 available units (1 priced on their own kept theirs)',
        expect.stringMatching(
          /^Site update · Sarbet Heights · Posted · [A-Z][a-z]{2} \d{4} · 1 photo · followers to be emailed$/,
        ),
        'Site update · Sarbet Heights · Emailed to 2 followers',
      ]),
    );
  });

  it('removes project uploads nobody kept after a day, keeping covers and site update photos', async () => {
    const unused = ok(await uploadProjectPhoto(conn.db, manager, 'cmctown', await jpeg()));
    const old = new Date(Date.now() - 2 * 86_400_000);
    await conn.db.update(t.media).set({ createdAt: old }).where(eq(t.media.folder, 'projects'));
    const removed = await removeUnusedUploads(conn.db);
    expect(removed).toBeGreaterThanOrEqual(1);
    const left = await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.folder, 'projects'));
    const ids = left.map((m) => m.id);
    expect(ids).not.toContain(unused.photo!.id);
    expect(ids).toContain((await project('new-project')).coverMediaId);
    const [u] = await conn.db
      .select({ photos: t.siteUpdates.photoMediaIds })
      .from(t.siteUpdates)
      .where(sql`${t.siteUpdates.photoMediaIds} is not null`)
      .limit(1);
    expect(ids).toContain(u!.photos![0]);
  });
});

describe('a refused change writes nothing; Delete project', () => {
  const teamIds = async () => (await conn.db.select({ id: t.teams.id }).from(t.teams)).map((x) => x.id).sort();
  const spotlight = async () =>
    (await conn.db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.spotlight, true))).map(
      (x) => x.id,
    );
  const gallery = (id: string) => conn.db.select().from(t.projectImages).where(eq(t.projectImages.projectId, id));

  it('the database handle rolls a refused transaction back, and only a refused one', async () => {
    const team = (id: string) => conn.db.select({ id: t.teams.id }).from(t.teams).where(eq(t.teams.id, id));
    const make = (id: string) => ({ id, name: `Guard ${id}`, kind: 'project_sales' as const });
    const refusal = { ok: false as const, status: 409, error: 'no', message: 'No.' };
    // A refusal: what was written before it is not kept, and the refusal is the answer.
    const answer = await conn.db.transaction(async (tx) => {
      await tx.insert(t.teams).values(make('guard-a'));
      return refusal as { ok: boolean };
    });
    expect(answer).toBe(refusal);
    expect(await team('guard-a')).toEqual([]);
    // Any other answer is committed.
    const done = await conn.db.transaction(async (tx) => {
      await tx.insert(t.teams).values(make('guard-b'));
      return { ok: true };
    });
    expect(done).toEqual({ ok: true });
    expect(await team('guard-b')).toHaveLength(1);
    const nothing = await conn.db.transaction(async (tx) => {
      await tx.insert(t.teams).values(make('guard-c'));
      return null;
    });
    expect(nothing).toBeNull();
    expect(await team('guard-c')).toHaveLength(1);
    // An error still rolls back and is thrown on.
    await expect(
      conn.db.transaction(async (tx) => {
        await tx.insert(t.teams).values(make('guard-d'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await team('guard-d')).toEqual([]);
    await conn.db.delete(t.teams).where(sql`${t.teams.id} in ('guard-b', 'guard-c')`);
  });

  it('a refused “Publish changes” leaves nothing behind: no team, no photos, the spotlight where it was', async () => {
    const draft = ok(await createProject(conn.db, editor)).slug!;
    const was = await project(draft);
    const photo = ok(await uploadProjectPhoto(conn.db, editor, draft, await jpeg()));
    const teams = await teamIds();
    const spot = await spotlight();
    expect(spot).toHaveLength(1);
    const events = (await auditOf('project', draft)).length;
    const everything = {
      name: 'Test Tower',
      status: 'under_construction' as const,
      hand: 'Q4 2028',
      site: 'ayat',
      team: NEW_TEAM,
      gallery: [{ id: photo.photo!.id, alt: 'The tower from the street' }],
      published: true,
      spotlight: true,
    };
    // Everything at once, on the website too: refused, because it has no unit type yet. Twice, as a person would.
    for (let i = 0; i < 2; i++) {
      const r = refused(await saveProject(conn.db, editor, draft, everything), 409, 'not_ready');
      expect(r.message).toBe(
        'Test Tower needs at least one unit type before it can go on the website: add one in Units & pricing (“+ Add unit type”), or switch “Published on the Projects page” off to save the rest first.',
      );
      expect(await project(draft)).toEqual(was);
      expect(await teamIds()).toEqual(teams);
      expect(await spotlight()).toEqual(spot);
      expect(await gallery(draft)).toEqual([]);
      expect((await auditOf('project', draft)).length).toBe(events);
      expect(await auditOf('project', spot[0]!, 'project.updated')).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ after: expect.objectContaining({ movedTo: draft }) })]),
      );
    }
    // Sold out by hand with units left is refused after the other fields were read: nothing of them is kept either.
    refused(await saveProject(conn.db, manager, 'lebu', { tag: 'Refused with it', status: 'sold_out' }), 409);
    expect((await project('lebu')).tagline?.en).not.toBe('Refused with it');

    // With its unit type, the same change is saved whole.
    ok(
      await addUnitType(conn.db, editor, draft, {
        label: '2 bed',
        category: 'apartment',
        bedrooms: 2,
        bathrooms: 2,
        m2: 110,
        price: 9.5,
      }),
    );
    const live = ok(await saveProject(conn.db, editor, draft, everything));
    expect(live.message).toBe('Test Tower published · Projects page updated');
    expect(await project(draft)).toMatchObject({
      name: 'Test Tower',
      slug: 'test-tower',
      status: 'under_construction',
      area: 'Ayat',
      siteId: 'ayat',
      published: true,
      spotlight: true,
      coverMediaId: photo.photo!.id,
      salesTeamId: draft,
    });
    expect(await spotlight()).toEqual([draft]);
    expect((await teamIds()).filter((x) => !teams.includes(x))).toEqual([draft]);
    // The spotlight goes back for the tests that follow in other files' order.
    ok(await saveProject(conn.db, editor, spot[0]!, { spotlight: true }));
  });

  it('“+ New project” twice opens the same empty draft', async () => {
    const first = ok(await createProject(conn.db, editor));
    expect(first.status).toBe(201);
    const again = ok(await createProject(conn.db, manager));
    expect(again).toMatchObject({ status: 200, slug: first.slug, unchanged: true });
    expect(again.message).toMatch(/ is still empty: it is open · no second draft was made$/);
    expect((await auditOf('project', first.slug!, 'project.created')).length).toBe(1);
    ok(await deleteProject(conn.db, admin, first.slug!));
  });

  it('deletes a project nothing has happened in, with what was made for it', async () => {
    const draft = ok(await createProject(conn.db, editor)).slug!;
    const photo = ok(await uploadProjectPhoto(conn.db, editor, draft, await jpeg()));
    ok(
      await saveProject(conn.db, editor, draft, {
        name: 'Mistake Tower',
        site: 'bole',
        team: NEW_TEAM,
        menu: true,
        gallery: [{ id: photo.photo!.id, alt: 'A photo of the wrong tower' }],
        plan: { p0: 30, p1: 50, p2: 20, n: 8 },
      }),
    );
    ok(
      await addUnitType(conn.db, editor, draft, {
        label: 'Studio',
        category: 'apartment',
        bedrooms: 0,
        m2: 40,
        price: 4,
      }),
    );
    const featured = async () => {
      const [m] = await conn.db
        .select({ columns: t.menuItems.columns })
        .from(t.menuItems)
        .where(eq(t.menuItems.href, '/projects'));
      return m!.columns!.find((c) => c.title === 'Featured')!.links.map((l) => l.href);
    };
    // A hidden project has no link in the website's menu, whatever its switch says.
    expect(await featured()).not.toContain(`/projects/${draft}`);
    expect((await screen(admin, { project: draft })).perms.remove).toBe(true);
    expect((await screen(manager, { project: draft })).perms.remove).toBe(false);

    // Deleting is the matrix's Full column: a Super Admin.
    for (const u of [manager, editor, marketing, agent, viewer]) refused(await deleteProject(conn.db, u, draft), 403);
    refused(await deleteProject(conn.db, admin, 'no-such-project'), 404);
    refreshed.length = 0;
    const r = ok(await deleteProject(conn.db, admin, draft));
    expect(r.message).toBe('Mistake Tower deleted · its empty team (Mistake Tower team) too');
    expect(r.menu).toBeUndefined();
    expect(refreshed).toEqual([['listings', 'projects']]);
    expect(await project(draft)).toBeUndefined();
    expect(await conn.db.select().from(t.teams).where(eq(t.teams.id, draft))).toEqual([]);
    expect(await conn.db.select().from(t.unitTypes).where(eq(t.unitTypes.projectId, draft))).toEqual([]);
    expect(await gallery(draft)).toEqual([]);
    expect(await plan(draft)).toBeUndefined();
    expect(await featured()).not.toContain(`/projects/${draft}`);
    // Its photo stays in the media library (the daily cleanup removes an upload nothing shows).
    const [m] = await conn.db.select().from(t.media).where(eq(t.media.id, photo.photo!.id));
    expect(m).toMatchObject({ projectId: null });
    const [e] = await auditOf('project', draft, 'project.deleted');
    expect(e!.before).toMatchObject({ name: 'Mistake Tower', area: 'Bole', unitTypes: 1, photos: 1, team: draft });
    expect(e!.after).toEqual({ name: 'Mistake Tower', teamRemoved: 'Mistake Tower team' });
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'Mistake Tower' }, NOW);
    expect(page.rows.map((x) => `${x.act} · ${x.rec} · ${x.det}`)).toContain(
      'Project · Mistake Tower · Deleted · it had no units, enquiries or visits · its empty team (Mistake Tower team) too',
    );
  });

  it('keeps a project that is on the website, has units, or that people enquired about; and a team in use', async () => {
    // On the website.
    refused(await deleteProject(conn.db, admin, 'sarbet'), 409, 'published');
    // Hidden, with units.
    ok(await saveProject(conn.db, admin, 'cmctown', { published: false }));
    const units = refused(await deleteProject(conn.db, admin, 'cmctown'), 409, 'has_units');
    expect(units.message).toMatch(/^CMC Townhomes has \d+ units: a project with units can’t be deleted\./);
    ok(await saveProject(conn.db, admin, 'cmctown', { published: true }));
    expect(await project('cmctown')).toMatchObject({ published: true });

    // A draft somebody enquired about is kept, with the enquiry's history.
    const draft = ok(await createProject(conn.db, editor)).slug!;
    ok(await saveProject(conn.db, editor, draft, { name: 'Asked About', team: NEW_TEAM }));
    const [lead] = await conn.db.select({ id: t.leads.id, projectId: t.leads.projectId }).from(t.leads).limit(1);
    await conn.db.update(t.leads).set({ projectId: draft }).where(eq(t.leads.id, lead!.id));
    const kept = refused(await deleteProject(conn.db, admin, draft), 409, 'in_use');
    expect(kept.message).toBe(
      'Asked About has 1 enquiry: it can’t be deleted, so their history is kept. It stays hidden while it is not published.',
    );
    expect(await project(draft)).toMatchObject({ name: 'Asked About', salesTeamId: draft });
    await conn.db.update(t.leads).set({ projectId: lead!.projectId }).where(eq(t.leads.id, lead!.id));

    // Its team has a person in it: the project goes, the team stays.
    const actor = { id: admin.actor.id, role: 'super_admin' as const, readOnly: false, ip: null };
    expect(await changeTeam(conn.db, actor, agent.id, draft)).toMatchObject({ ok: true, changed: true });
    expect(ok(await deleteProject(conn.db, admin, draft)).message).toBe('Asked About deleted');
    expect(await conn.db.select({ name: t.teams.name }).from(t.teams).where(eq(t.teams.id, draft))).toEqual([
      { name: 'Asked About team' },
    ]);
    expect(await changeTeam(conn.db, actor, agent.id, null)).toMatchObject({ ok: true, changed: true });
  });

  it('a hidden project’s switches wait: the banner and the menu link start when it is on the website', async () => {
    const featured = async () => {
      const [m] = await conn.db
        .select({ columns: t.menuItems.columns })
        .from(t.menuItems)
        .where(eq(t.menuItems.href, '/projects'));
      return m!.columns!.find((c) => c.title === 'Featured')!.links.map((l) => l.href);
    };
    const flagged = async () =>
      (await conn.db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.spotlight, true)))
        .map((x) => x.id)
        .sort();
    const was = await flagged();
    expect(was).toHaveLength(1);
    const draft = ok(await createProject(conn.db, editor)).slug!;
    const photo = ok(await uploadProjectPhoto(conn.db, editor, draft, await jpeg()));
    ok(
      await addUnitType(conn.db, editor, draft, {
        label: '2 bed',
        category: 'apartment',
        bedrooms: 2,
        m2: 110,
        price: 9.5,
      }),
    );
    const waits = 'Waiting Tower saved · hidden until you publish it, and so are its launch spotlight and menu link';

    // Both switches on in a draft: they are kept, and nothing on the website changes (the banner stays where it is).
    const saved = ok(
      await saveProject(conn.db, editor, draft, {
        name: 'Waiting Tower',
        site: 'ayat',
        gallery: [{ id: photo.photo!.id, alt: 'The tower from the street' }],
        spotlight: true,
        menu: true,
      }),
    );
    expect(saved.message).toBe(waits);
    expect(saved.menu).toBeUndefined();
    expect(await project(draft)).toMatchObject({ published: false, spotlight: true, featuredInMenu: true });
    expect(await flagged()).toEqual([...was, draft].sort());
    expect(await featured()).not.toContain(`/projects/${draft}`);

    // On the website: the banner is its own now, and its link is in the menu under its page address.
    const live = ok(await saveProject(conn.db, editor, draft, { published: true }));
    expect(live.menu).toBe(true);
    expect(await flagged()).toEqual([draft]);
    expect(await featured()).toContain('/projects/waiting-tower');

    // Taken off the website: its link goes (it would be a dead one); the switches are kept.
    const off = ok(await saveProject(conn.db, manager, draft, { published: false }));
    expect(off.message).toBe(waits);
    expect(off.menu).toBe(true);
    expect(await featured()).not.toContain('/projects/waiting-tower');
    expect(await project(draft)).toMatchObject({ spotlight: true, featuredInMenu: true });

    // The banner given meanwhile to a project that is on the website is that project's alone…
    ok(await saveProject(conn.db, manager, was[0]!, { spotlight: true }));
    expect(await flagged()).toEqual(was);
    // …and stays there when the hidden one is published again; its menu link is back.
    ok(await saveProject(conn.db, manager, draft, { published: true }));
    expect(await flagged()).toEqual(was);
    expect(await featured()).toContain('/projects/waiting-tower');

    ok(await saveProject(conn.db, manager, draft, { published: false, menu: false }));
    expect(await featured()).not.toContain('/projects/waiting-tower');
    ok(await deleteProject(conn.db, admin, draft));
  });
});
