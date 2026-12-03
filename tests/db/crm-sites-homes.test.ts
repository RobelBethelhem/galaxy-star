// Sites & locations, stand-alone homes and the automatic "Sold out", against the test database (at the owner's
// request, 12 Nov 2026):
// - a site is a place with its point on the map; a project linked to it takes its name as its area and, without a GPS
//   location of its own, is at the site's point; a renamed site renames its projects' area; a site in use stays;
// - a stand-alone home (a single villa) is made in one step with a project of its own that is never on the Projects
//   page, its unit and its draft listing;
// - a project is Sold out by itself when its last unit is sold (reserved is not sold), and no longer when a sale is
//   undone or units are added; by hand only when no unit is left to sell.
// Rebuilds DATABASE_URL_TEST before it starts.
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_PROJECTS_QUERY } from '../../src/lib/crm/projects';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import { placeOf } from '../../src/lib/site/geo';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { createUnits } from '../../src/server/inventory/bulk';
import { markSold, releaseReservation, reserveUnit, unsellUnit } from '../../src/server/inventory/transitions';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { intake } from '../../src/server/leads/intake';
import { createStandaloneHome } from '../../src/server/listings/manage';
import { addUnitType, createProject, saveProject } from '../../src/server/projects/manage';
import { loadProjects } from '../../src/server/projects/screen';
import { auditPage } from '../../src/server/reports/audit-log';
import { loadSites, saveSite, siteOptions } from '../../src/server/sites/sites';
import { makeStaff } from '../support/crm-auth';

const NOW = new Date();
const DAY = 86_400_000;
let conn: Connection;
const refreshed: string[][] = [];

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
async function crmUser(role: Role, name?: string): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, ...(name && { name }) });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
let manager: CrmUser;
let agent: CrmUser;
let editor: CrmUser;
let viewer: CrmUser;

beforeAll(async () => {
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  [manager, agent, editor, viewer] = await Promise.all([
    crmUser('sales_manager'),
    crmUser('sales_agent', 'Sites Agent'),
    crmUser('content_editor'),
    crmUser('viewer'),
  ]);
});
afterAll(async () => {
  setWebsiteRevalidator();
  await conn?.close();
});
afterEach(() => {
  refreshed.length = 0;
});

const ok = <T extends { ok: boolean }>(r: T) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<T, { ok: true }>;
};
const refused = <T extends { ok: boolean }>(r: T, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<T, { ok: false }> & { message: string; errors?: Record<string, string> };
};
const project = async (id: string) => (await conn.db.select().from(t.projects).where(eq(t.projects.id, id)))[0]!;
const site = async (id: string) => (await conn.db.select().from(t.sites).where(eq(t.sites.id, id)))[0];
const unitsOf = (projectId: string) =>
  conn.db.select().from(t.units).where(eq(t.units.projectId, projectId)).orderBy(t.units.code);
const auditOf = (entity: string, entityId: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(
      and(eq(t.auditEvents.entity, entity), eq(t.auditEvents.entityId, entityId), eq(t.auditEvents.action, action)),
    )
    .orderBy(desc(t.auditEvents.id));
const days = (n: number) => new Date(NOW.getTime() + n * DAY).toISOString().slice(0, 10);

describe('sites', () => {
  it('start as the areas the map knew, with every sample project at its site', async () => {
    const sites = await siteOptions(conn.db);
    expect(sites.map((s) => s.name)).toEqual([
      'Bole',
      'Kazanchis',
      'Sarbet',
      'Lebu',
      'Old Airport',
      'Megenagna',
      'Ayat',
      'CMC',
      'Summit',
      'Gerji',
    ]);
    expect(sites.find((s) => s.id === 'bole')).toEqual({ id: 'bole', name: 'Bole', lat: 8.98672, lng: 38.79339 });
    const projects = await conn.db.select().from(t.projects);
    expect(projects.every((p) => p.siteId !== null)).toBe(true);
    expect((await project('oldair')).siteId).toBe('old-airport');
    const data = await loadSites(conn.db, viewer);
    expect(data.canEdit).toBe(false);
    expect(data.sites.find((s) => s.id === 'cmc')!.projects).toEqual(['CMC Townhomes', 'CMC Garden Villas']);
  });

  it('are added with a name and a point in Ethiopia, by those who edit projects', async () => {
    refused(await saveSite(conn.db, viewer, { name: 'Kality', lat: 8.9, lng: 38.76 }), 403);
    refused(await saveSite(conn.db, agent, { name: 'Kality', lat: 8.9, lng: 38.76 }), 403);
    expect(refused(await saveSite(conn.db, manager, { name: ' ', lat: 8.9, lng: 38.76 }), 400).errors).toEqual({
      name: 'Give the site a name (for example “Ayat”).',
    });
    expect(refused(await saveSite(conn.db, manager, { name: 'Kality' }), 400).errors).toEqual({
      gps: 'Click the map where the site is, or type its GPS location.',
    });
    // A swapped pair is not in Ethiopia.
    refused(await saveSite(conn.db, manager, { name: 'Kality', lat: 38.76, lng: 8.9 }), 400);
    expect(refused(await saveSite(conn.db, manager, { name: 'bole', lat: 8.9, lng: 38.76 }), 400).message).toBe(
      'There is already a site called bole.',
    );
    refused(await saveSite(conn.db, manager, { name: 'Kality', lat: 8.9, lng: 38.76, extra: 1 }), 400);

    const made = ok(await saveSite(conn.db, editor, { name: '  Kality   Industrial ', lat: 8.9001234567, lng: 38.76 }));
    expect(made).toMatchObject({ status: 201, id: 'kality-industrial' });
    expect(made.message).toBe('Kality Industrial added: choose it as a project’s site in Projects.');
    expect(await site('kality-industrial')).toMatchObject({ name: 'Kality Industrial', sort: 10 });
    expect(Number((await site('kality-industrial'))!.lat)).toBe(8.900123);
    expect(refreshed).toEqual([['listings', 'projects']]);
    expect((await auditOf('site', 'kality-industrial', 'site.saved'))[0]).toMatchObject({
      userId: editor.id,
      after: { name: 'Kality Industrial', created: true },
    });
  });

  it('give a project its area and, without a GPS location of its own, its place on the map', async () => {
    // Lebu Hillside Villas moves to the new site: its area follows.
    refused(await saveProject(conn.db, manager, 'lebu', { site: 'nowhere' }), 400);
    ok(await saveProject(conn.db, manager, 'lebu', { site: 'kality-industrial' }));
    expect(await project('lebu')).toMatchObject({ siteId: 'kality-industrial', area: 'Kality Industrial' });
    const [event] = await auditOf('project', 'lebu', 'project.updated');
    expect((event!.after as { fields: string[] }).fields).toEqual(['area', 'site']);
    // The editor offers the sites and shows the project's.
    const screen = await loadProjects(
      conn.db,
      manager,
      { ...DEFAULT_PROJECTS_QUERY, project: 'lebu-hillside-villas' },
      NOW,
    );
    expect(screen.selected!.site).toBe('kality-industrial');
    expect(screen.siteOptions.map((s) => s.id)).toContain('kality-industrial');
    // On the maps: at its site's point (approximate) until it has its own.
    expect(screen.pins.find((p) => p.id === 'lebu')).toMatchObject({ lat: 8.900123, lng: 38.76 });
    expect(placeOf({ lat: null, lng: null, area: 'Kality Industrial', siteLat: 8.900123, siteLng: 38.76 })).toEqual({
      lat: 8.900123,
      lng: 38.76,
      approx: true,
    });
    expect(placeOf({ lat: 9.01, lng: 38.7, area: 'Kality Industrial', siteLat: 8.900123, siteLng: 38.76 })).toEqual({
      lat: 9.01,
      lng: 38.7,
      approx: false,
    });
    // An area no site names and the map does not know: not on the map.
    expect(placeOf({ lat: null, lng: null, area: 'Somewhere', siteLat: null, siteLng: null })).toBeNull();

    // The site renamed and moved: its project's area is renamed with it.
    const saved = ok(
      await saveSite(conn.db, manager, { id: 'kality-industrial', name: 'Kality', lat: 8.91, lng: 38.77 }),
    );
    expect(saved.message).toBe(
      'Kality saved · renamed from Kality Industrial on 1 project · its place on the map moved.',
    );
    expect((await project('lebu')).area).toBe('Kality');
    expect(
      ok(await saveSite(conn.db, manager, { id: 'kality-industrial', name: 'Kality', lat: 8.91, lng: 38.77 })),
    ).toMatchObject({ unchanged: true });
    // A site in use can't be removed; one no project is at can.
    expect(
      refused(await saveSite(conn.db, manager, { id: 'kality-industrial', remove: true }), 409, 'in_use').message,
    ).toBe('Kality is the site of Lebu Hillside Villas: give it another site first (Projects › Overview).');
    // No site: the area is typed by hand again.
    ok(await saveProject(conn.db, manager, 'lebu', { site: '', area: 'Lebu' }));
    expect(await project('lebu')).toMatchObject({ siteId: null, area: 'Lebu' });
    expect(ok(await saveSite(conn.db, manager, { id: 'kality-industrial', remove: true })).message).toBe(
      'Kality removed.',
    );
    expect(await site('kality-industrial')).toBeUndefined();
    refused(await saveSite(conn.db, manager, { id: 'kality-industrial', remove: true }), 404);
    ok(await saveProject(conn.db, manager, 'lebu', { site: 'lebu' }));

    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining([
        'Site · Added Kality Industrial',
        'Site · Kality: renamed from Kality Industrial, moved on the map',
        'Site · Removed Kality',
      ]),
    );
  });
});

describe('a stand-alone home', () => {
  const home = {
    name: 'Garden villa in Ayat',
    category: 'villa',
    site: 'ayat',
    bedrooms: 5,
    bathrooms: 4,
    m2: 420,
    price: 68.5,
    ready: true,
  };

  it('is made in one step with a project of its own, its unit and its draft listing', async () => {
    refused(await createStandaloneHome(conn.db, viewer, home), 403);
    expect(refused(await createStandaloneHome(conn.db, editor, { ...home, name: ' ' }), 400).errors).toEqual({
      name: 'Give the home a name (for example “Garden villa in Ayat”).',
    });
    expect(refused(await createStandaloneHome(conn.db, editor, { ...home, site: '' }), 400).errors).toEqual({
      site: 'Choose the site the home is at.',
    });
    refused(await createStandaloneHome(conn.db, editor, { ...home, site: 'nowhere' }), 400);
    refused(await createStandaloneHome(conn.db, editor, { ...home, price: -1 }), 400);

    const before = await conn.db.$count(t.projects);
    const made = ok(await createStandaloneHome(conn.db, editor, home));
    expect(made.status).toBe(201);
    expect(made.message).toBe(
      `Garden villa in Ayat created as draft listing ${made.id} · add its photos, then publish it`,
    );
    expect(await conn.db.$count(t.projects)).toBe(before + 1);
    const p = await project('garden-villa-in-ayat');
    expect(p).toMatchObject({
      slug: 'garden-villa-in-ayat',
      name: 'Garden villa in Ayat',
      siteId: 'ayat',
      area: 'Ayat',
      type: 'villas',
      status: 'ready_to_move',
      progressPercent: 100,
      standalone: true,
      published: false,
    });
    const [type] = await conn.db.select().from(t.unitTypes).where(eq(t.unitTypes.projectId, p.id));
    expect(type).toMatchObject({
      label: '5 bed villa',
      category: 'villa',
      bedrooms: 5,
      bathrooms: 4,
      basePriceEtb: 68_500_000,
    });
    const [unit] = await unitsOf(p.id);
    expect(unit).toMatchObject({ code: 'HOME-1', status: 'available', onWebsite: true, priceEtb: 68_500_000 });
    const [listing] = await conn.db.select().from(t.listings).where(eq(t.listings.id, made.id!));
    expect(listing).toMatchObject({ unitId: unit!.id, title: { en: '5 bed villa' }, published: false });
    expect(listing!.seoSlug).toBe(`5-bed-villa-garden-villa-in-ayat-${made.id!.slice(-4)}`);
    for (const [entity, action] of [
      ['project', 'project.created'],
      ['unit_type', 'unit_type.created'],
      ['unit', 'unit.created'],
      ['listing', 'listing.created'],
    ] as const) {
      const rows = await conn.db
        .select()
        .from(t.auditEvents)
        .where(
          and(eq(t.auditEvents.entity, entity), eq(t.auditEvents.action, action), eq(t.auditEvents.userId, editor.id)),
        );
      expect(rows.length, action).toBeGreaterThan(0);
    }
    // A second home of the same name gets its own project.
    const again = ok(
      await createStandaloneHome(conn.db, editor, { ...home, category: 'apartment', bedrooms: 3, ready: false }),
    );
    expect(await project('garden-villa-in-ayat-2')).toMatchObject({
      type: 'apartments',
      status: 'under_construction',
      standalone: true,
    });
    expect((await conn.db.select().from(t.listings).where(eq(t.listings.id, again.id!)))[0]!.title).toEqual({
      en: '3 bed apartment',
    });
  });

  it('has no project page: its project is listed in the CRM as a stand-alone home and can’t be published', async () => {
    const screen = await loadProjects(
      conn.db,
      manager,
      { ...DEFAULT_PROJECTS_QUERY, project: 'garden-villa-in-ayat' },
      NOW,
    );
    expect(screen.selected).toMatchObject({ standalone: true, site: 'ayat', published: false });
    expect(screen.rows.find((r) => r.id === 'garden-villa-in-ayat')).toMatchObject({ standalone: true });
    expect(
      refused(await saveProject(conn.db, manager, 'garden-villa-in-ayat', { published: true }), 409, 'standalone')
        .message,
    ).toBe(
      'Garden villa in Ayat is a stand-alone home: it has no project page. It is on the Properties page once its listing is published (Website listings).',
    );
    // What a home takes from its project is still set there: its handover, its sales team.
    ok(
      await saveProject(conn.db, manager, 'garden-villa-in-ayat', { hand: 'Ready now', tag: 'A private garden villa' }),
    );
  });
});

describe('Sold out, by itself', () => {
  const lead = async () => {
    const r = await intake(
      conn.db,
      {
        form: 'register_interest',
        locale: 'en',
        page: '/projects/sarbet-heights',
        fields: {
          name: 'Sold Out Buyer',
          phone: `0913 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`,
        },
        context: { projectId: 'sarbet' },
      },
      {
        ip: `10.83.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
        userAgent: 'Mozilla/5.0',
        siteHosts: [],
      },
    );
    return (r.body as { reference: string }).reference;
  };
  let id = '';

  it('when the last unit is sold: reserved is not sold', async () => {
    id = ok(await createProject(conn.db, editor)).slug!;
    ok(await saveProject(conn.db, editor, id, { name: 'Two Home Court', site: 'gerji', status: 'under_construction' }));
    ok(
      await addUnitType(conn.db, editor, id, {
        label: '2 bed',
        category: 'apartment',
        bedrooms: 2,
        bathrooms: 2,
        m2: 100,
        price: 9,
      }),
    );
    ok(
      await createUnits(conn.db, manager, {
        mode: 'generator',
        project: id,
        type: '2 bed',
        building: '',
        floorFrom: 1,
        floorTo: 1,
        perFloor: 2,
        pattern: 'TH-{floor}{n}',
        size: '',
        price: '',
      }),
    );
    const [a, b] = await unitsOf(id);
    // By hand, Sold out is refused while a unit is not sold.
    expect(
      refused(await saveProject(conn.db, manager, id, { status: 'sold_out' }), 409, 'units_not_sold').message,
    ).toBe(
      'Two Home Court still has 2 units that are not sold: it becomes Sold out by itself when the last one is sold (Units & reservations).',
    );

    // One sold, the other reserved: nothing is available, but it is not sold out.
    const first = ok(await markSold(conn.db, manager, a!.id, {}));
    expect(first.message).toBe('TH-0101 marked as sold · the website now shows Sold');
    const buyer = await lead();
    ok(
      await reserveUnit(conn.db, manager, b!.id, {
        lead: buyer,
        startsOn: days(0),
        expiresOn: days(7),
        agent: `u:${agent.id}`,
        notes: '',
      }),
    );
    expect(await project(id)).toMatchObject({ status: 'under_construction', soldOutFrom: null });
    refused(await saveProject(conn.db, manager, id, { status: 'sold_out' }), 409, 'units_not_sold');
    // Released: still not sold out.
    ok(await releaseReservation(conn.db, manager, b!.id, {}));
    expect((await project(id)).status).toBe('under_construction');

    // The last one sold: Sold out, by itself, remembering what it was; the website is refreshed.
    refreshed.length = 0;
    const last = ok(await markSold(conn.db, manager, b!.id, {}));
    expect(last.message).toBe(
      'TH-0102 marked as sold · the website now shows Sold · every unit of Two Home Court is sold: it is now Sold out',
    );
    expect(await project(id)).toMatchObject({ status: 'sold_out', soldOutFrom: 'under_construction' });
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [event] = await auditOf('project', id, 'project.status_changed');
    expect(event).toMatchObject({
      userId: manager.id,
      before: { status: 'under_construction' },
      after: { status: 'sold_out', name: 'Two Home Court', auto: 'every unit is sold' },
    });
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => x.det)).toContain('Under construction → Sold out · by itself: every unit is sold');
  });

  it('and no longer when a sale is undone or units are added', async () => {
    const [a, b] = await unitsOf(id);
    const undone = ok(await unsellUnit(conn.db, manager, a!.id, { reason: 'Financing fell through' }));
    expect(undone.message).toBe(
      'TH-0101 returned to Available · the reason is in the audit trail · Two Home Court is no longer Sold out',
    );
    expect(await project(id)).toMatchObject({ status: 'under_construction', soldOutFrom: null });
    // Sold again: sold out again.
    ok(await markSold(conn.db, manager, a!.id, {}));
    expect((await project(id)).status).toBe('sold_out');
    // New units for sale: back to what it was.
    ok(
      await createUnits(conn.db, manager, {
        mode: 'generator',
        project: id,
        type: '2 bed',
        building: '',
        floorFrom: 2,
        floorTo: 2,
        perFloor: 1,
        pattern: 'TH-{floor}{n}',
        size: '',
        price: '',
      }),
    );
    expect(await project(id)).toMatchObject({ status: 'under_construction', soldOutFrom: null });
    expect(b!.status).toBe('sold');
  });

  it('for a stand-alone home too: sold, its project is sold out; the sample projects are as they were', async () => {
    const [unit] = await unitsOf('garden-villa-in-ayat');
    ok(await markSold(conn.db, manager, unit!.id, {}));
    expect(await project('garden-villa-in-ayat')).toMatchObject({ status: 'sold_out', soldOutFrom: 'ready_to_move' });
    ok(await unsellUnit(conn.db, manager, unit!.id, { reason: 'Test' }));
    expect((await project('garden-villa-in-ayat')).status).toBe('ready_to_move');
    // A sold-out sample project (every unit sold) may be set by hand again; one with units to sell may not.
    expect((await project('gerji')).status).toBe('sold_out');
    ok(await saveProject(conn.db, manager, 'gerji', { status: 'ready_to_move' }));
    ok(await saveProject(conn.db, manager, 'gerji', { status: 'sold_out' }));
    expect(await project('gerji')).toMatchObject({ status: 'sold_out', soldOutFrom: 'ready_to_move' });
    refused(await saveProject(conn.db, manager, 'bole', { status: 'sold_out' }), 409, 'units_not_sold');
  });
});
