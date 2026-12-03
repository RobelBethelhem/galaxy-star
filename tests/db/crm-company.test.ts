// "Menu, about & careers" saving against the test database (docs/qa/crm-company/README.md "Saving"): "Publish changes"
// merges the page's drafts into menu_items, site_settings and job_roles (keeping what the editor doesn't show: Amharic
// labels, icons, photos, stats, links), writes nothing when nothing changed, refuses stale or invalid drafts without
// writing anything, audits every changed record and refreshes the website's cache tags; "Move to …" moves an
// application; the roles that may and may not. Rebuilds DATABASE_URL_TEST (run it with TEST_DB_NAME).
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import type { CompanyPublish, MenuItemView, RoleView } from '../../src/lib/crm/company';
import { createAuth } from '../../src/server/auth/auth';
import type { CrmUser, Deps } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { moveApplication, publishCompany, setCompanyRevalidator } from '../../src/server/company/manage';
import { menuViews } from '../../src/server/company/menu-view';
import { uploadMenuPhoto } from '../../src/server/company/photos';
import { CRM_ENDPOINTS } from '../../src/server/crm/api';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const SECRET = randomBytes(32).toString('base64url');
const BASE = 'http://localhost:3000';
let conn: Connection;
let deps: Deps;
let refreshed: string[][] = [];

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  deps = { db: conn.db, auth: createAuth(conn.db, { secret: SECRET, baseURL: BASE, nextCookies: false }) };
  setCompanyRevalidator((tags) => refreshed.push([...tags]));
});
afterAll(async () => {
  setCompanyRevalidator();
  await conn?.close();
});
beforeEach(() => {
  refreshed = [];
});

type Staff = CrmUser & { cookie: string };
async function staffUser(role: Role): Promise<Staff> {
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
  } as Staff;
}

/** The editor's menu, as the screen loads it. */
async function loadMenu(): Promise<MenuItemView[]> {
  const [rows, projects] = await Promise.all([
    conn.db.select().from(t.menuItems).orderBy(asc(t.menuItems.sort), asc(t.menuItems.id)),
    conn.db.select({ id: t.projects.id, slug: t.projects.slug }).from(t.projects),
  ]);
  return menuViews(rows, new Map(projects.map((p) => [p.id, p.slug])), new Map());
}
const setting = async (key: string) =>
  (await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, key)))[0]?.content;
const auditOf = (action: string, entityId?: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.action, action), entityId ? eq(t.auditEvents.entityId, entityId) : undefined))
    .orderBy(desc(t.auditEvents.id));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

let editor: Staff;
beforeAll(async () => {
  editor = await staffUser('content_editor');
});

describe('Publish changes', () => {
  it('writes nothing when the drafts equal what is stored (the whole menu sent back unchanged)', async () => {
    const before = await conn.db.select().from(t.menuItems);
    const auditsBefore = (await conn.db.select({ id: t.auditEvents.id }).from(t.auditEvents)).length;
    const r = await publishCompany(conn.db, editor, { menu: await loadMenu(), quick: ['Villas'] });
    // The quick links did change (six on → one), the menu did not.
    expect(r).toMatchObject({ ok: true, message: 'Menu published · live on every page', published: ['menu'] });
    expect(await conn.db.select().from(t.menuItems)).toEqual(before);
    expect(refreshed).toEqual([['settings']]);
    expect((await conn.db.select({ id: t.auditEvents.id }).from(t.auditEvents)).length).toBe(auditsBefore + 1);
    // Put the seed's six back, then an empty publish is a no-op.
    await publishCompany(conn.db, editor, {
      quick: ['Villas', 'Apartments', 'Under construction', 'Coming soon', 'Virtual walk-through', 'Press releases'],
    });
    refreshed = [];
    expect(await publishCompany(conn.db, editor, {})).toMatchObject({ ok: true, message: 'No changes to publish' });
    expect(refreshed).toEqual([]);
  });

  it('publishes the menu: order, visibility, labels, a link’s destination, added and removed links, the photo card', async () => {
    const menu = await loadMenu();
    const original = await conn.db.select().from(t.menuItems).orderBy(asc(t.menuItems.sort));
    const props = menu.findIndex((m) => m.label === 'Properties');
    const insights = menu.findIndex((m) => m.label === 'Insights');
    expect(props).toBeGreaterThanOrEqual(0);
    const draft = clone(menu);
    const p = draft[props]!;
    p.label = 'Homes';
    const villas = p.cols[0]!.links.find((l) => l.label === 'Villas')!;
    villas.label = 'Villas & gardens';
    villas.to = 'props|a-CMC';
    const removed = p.cols[0]!.links.splice(p.cols[0]!.links.length - 1, 1)[0]!;
    p.cols[1]!.links.push({ label: 'New link', sub: 'Short description', to: 'about|visit', href: '' });
    p.ft = 'A new card title';
    p.fk = 'Card label';
    draft[insights]!.vis = false;
    // Swap the first two items.
    [draft[0], draft[1]] = [draft[1]!, draft[0]!];

    const r = await publishCompany(conn.db, editor, { menu: draft });
    expect(r).toMatchObject({ ok: true, message: 'Menu published · live on every page' });
    expect(refreshed).toEqual([['menu']]);

    const rows = await conn.db.select().from(t.menuItems).orderBy(asc(t.menuItems.sort));
    expect(rows.map((x) => x.id)).toEqual(draft.map((x) => x.id));
    const homes = rows.find((x) => x.id === p.id)!;
    const was = original.find((x) => x.id === p.id)!;
    // English changes, the Amharic label stays.
    expect(homes.label).toEqual({ ...was.label, en: 'Homes' });
    const link = homes.columns![0]!.links.find((l) => l.label === 'Villas & gardens')!;
    expect(link.href).toBe('/properties?area=cmc');
    // The icon of an existing link is kept; a new link gets one for its page.
    expect(link.icon).toBe(was.columns![0]!.links.find((l) => l.label === 'Villas')!.icon);
    expect(homes.columns![1]!.links.at(-1)).toEqual({
      label: 'New link',
      sub: 'Short description',
      href: '/about#visit',
      icon: 'info',
    });
    expect(homes.columns![0]!.links.map((l) => l.label)).not.toContain(removed.label);
    // The photo card keeps its photo, link and call to action.
    expect(homes.featureCard).toEqual({ ...was.featureCard, title: 'A new card title', kicker: 'Card label' });
    expect(rows.find((x) => x.id === draft[insights]!.id)!.visible).toBe(false);
    // One audit event per changed item (Properties, Insights and the two that swapped places), with the actor.
    const events = await auditOf('menu_item.changed');
    expect(events.length).toBeGreaterThanOrEqual(3);
    const homesEvent = events.find((e) => e.entityId === String(p.id))!;
    expect(homesEvent.userId).toBe(editor.actor.id);
    expect(homesEvent.after).toMatchObject({ name: 'Homes', label: { en: 'Homes' } });
    expect(Object.keys(homesEvent.after as object).sort()).toEqual(
      ['name', 'label', 'columns', 'featureCard', 'sort'].sort(),
    );

    // Put the seed's menu back: the original view publishes the original rows exactly.
    expect(await publishCompany(conn.db, editor, { menu })).toMatchObject({ ok: true });
    const back = await conn.db.select().from(t.menuItems).orderBy(asc(t.menuItems.sort));
    expect(back.map(({ updatedAt: _u, draft: _d, ...x }) => x)).toEqual(
      original.map(({ updatedAt: _u, draft: _d, ...x }) => x),
    );
  });

  it('refuses a stale or invalid menu without writing anything', async () => {
    const menu = await loadMenu();
    const before = await conn.db.select().from(t.menuItems);
    // A link that opens nothing (no option picked, no stored route).
    const bad = clone(menu);
    bad[0]!.label = 'Renamed';
    const drop = bad.find((m) => m.kind === 'drop')!;
    drop.cols[0]!.links.push({ label: 'Nowhere', sub: '', to: '', href: 'https://example.com' });
    expect(await publishCompany(conn.db, editor, { menu: bad })).toMatchObject({
      ok: false,
      status: 400,
      message: 'Pick the page “Nowhere” opens.',
    });
    // An item missing (someone else's change, or a forged body).
    expect(await publishCompany(conn.db, editor, { menu: menu.slice(1) })).toMatchObject({
      ok: false,
      status: 409,
      error: 'stale',
    });
    // An empty label.
    const empty = clone(menu);
    empty[0]!.label = '  ';
    expect(await publishCompany(conn.db, editor, { menu: empty })).toMatchObject({ ok: false, status: 400 });
    expect(await conn.db.select().from(t.menuItems)).toEqual(before);
    expect(refreshed).toEqual([]);
  });

  it('publishes the quick links in the design’s order, each with its page', async () => {
    const r = await publishCompany(conn.db, editor, { quick: ['Book a meeting', 'Townhouses', 'Villas'] });
    expect(r).toMatchObject({ ok: true, published: ['menu'] });
    expect(await setting('nav.phone_quick_links')).toEqual([
      { label: 'Villas', href: '/properties?type=villa' },
      { label: 'Townhouses', href: '/properties?type=townhouse' },
      { label: 'Book a meeting', href: '/about#visit' },
    ]);
    const [event] = await auditOf('company_setting.changed', 'nav.phone_quick_links');
    expect(event).toMatchObject({ userId: editor.actor.id, entity: 'site_setting' });
    expect(refreshed).toEqual([['settings']]);
  });

  it('publishes About: the figures and their switch, the timeline (edit, add a year), the leadership names', async () => {
    const figures = (await setting('about.figures')) as { auto: boolean; values: Record<string, unknown> };
    const timeline = (await setting('about.timeline')) as Record<string, unknown>[];
    const leadership = (await setting('about.leadership')) as Record<string, unknown>[];
    const body: CompanyPublish = {
      figures: { auto: false, values: { founded: '2017', projectsDelivered: '9', homesHandedOver: '600' } },
      years: [
        ...timeline.map((y, i) => ({
          y: String(y.year),
          s: (y.label as { en: string }).en,
          t: i === 1 ? 'A new title for the second year' : (y.title as { en: string }).en,
          x: (y.text as { en: string }).en,
        })),
        { y: '2028', s: 'Next', t: 'New milestone', x: 'Describe what happened.' },
      ],
      leaders: leadership.map((l, i) => ({ role: (l.role as { en: string }).en, name: i === 0 ? 'Hana Girma' : '' })),
    };
    const r = await publishCompany(conn.db, editor, body);
    expect(r).toMatchObject({ ok: true, message: 'About page published', published: ['about'] });
    expect(refreshed).toEqual([['settings']]);

    // The founding year stays a number (unchanged), new figures are stored as numbers too.
    expect(await setting('about.figures')).toEqual({
      auto: false,
      values: { ...figures.values, founded: 2017, projectsDelivered: 9, homesHandedOver: 600 },
    });
    const years = (await setting('about.timeline')) as Record<string, unknown>[];
    expect(years).toHaveLength(timeline.length + 1);
    // The edited year keeps its photo, stats and link.
    expect(years[1]).toEqual({
      ...timeline[1],
      title: { ...(timeline[1]!.title as object), en: 'A new title for the second year' },
    });
    expect(years.at(-1)).toMatchObject({
      year: '2028',
      label: { en: 'Next' },
      title: { en: 'New milestone' },
      href: '/projects',
    });
    const names = ((await setting('about.leadership')) as { name: string }[]).map((l) => l.name);
    expect(names[0]).toBe('Hana Girma');
    // Untouched placeholders stay "[Full name]".
    expect(names.slice(1).every((n) => n === '[Full name]')).toBe(true);
    expect(await auditOf('company_setting.changed', 'about.timeline')).toHaveLength(1);

    // A year can't be removed by sending fewer; an invalid founding year is refused; neither writes.
    expect(await publishCompany(conn.db, editor, { years: body.years!.slice(0, 2) })).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(
      await publishCompany(conn.db, editor, { figures: { auto: true, values: { founded: 'soon' } } }),
    ).toMatchObject({ ok: false, status: 400, message: 'Enter the founding year, e.g. 2017.' });

    // Back to the seed's.
    await conn.db.update(t.siteSettings).set({ content: figures }).where(eq(t.siteSettings.key, 'about.figures'));
    await conn.db.update(t.siteSettings).set({ content: timeline }).where(eq(t.siteSettings.key, 'about.timeline'));
    await conn.db.update(t.siteSettings).set({ content: leadership }).where(eq(t.siteSettings.key, 'about.leadership'));
  });

  it('publishes the roles: "On the site" switches and an added role', async () => {
    const rows = await conn.db.select().from(t.jobRoles).orderBy(asc(t.jobRoles.sort));
    const roles: RoleView[] = rows.map((r) => ({
      id: r.id,
      t: r.title,
      team: r.team,
      loc: r.location,
      type: r.type,
      n: 0,
      on: r.open,
    }));
    const first = roles[0]!;
    const draft = roles.map((r) => (r.id === first.id ? { ...r, on: !r.on } : r));
    draft.push({ id: -1, t: 'New role', team: 'Team', loc: 'Addis Ababa', type: 'Full-time', n: 0, on: false });
    const r = await publishCompany(conn.db, editor, { roles: draft });
    expect(r).toMatchObject({ ok: true, message: 'Careers updated on the About page' });
    expect(refreshed).toEqual([['careers']]);
    const after = await conn.db.select().from(t.jobRoles).orderBy(asc(t.jobRoles.sort));
    expect(after).toHaveLength(rows.length + 1);
    expect(after.find((x) => x.id === first.id)!.open).toBe(!first.on);
    expect(after.at(-1)).toMatchObject({ title: 'New role', team: 'Team', open: false });
    expect(await auditOf('job_role.changed', String(first.id))).toHaveLength(1);
    expect(await auditOf('job_role.created', String(after.at(-1)!.id))).toHaveLength(1);
    // Back.
    await conn.db.update(t.jobRoles).set({ open: first.on }).where(eq(t.jobRoles.id, first.id));
    await conn.db.delete(t.jobRoles).where(eq(t.jobRoles.id, after.at(-1)!.id));
  });

  it('is refused for the roles that only view website content, through the API too', async () => {
    for (const role of ['sales_manager', 'viewer', 'sales_agent'] as const) {
      const u = await staffUser(role);
      expect(await publishCompany(conn.db, u, { quick: ['Villas'] })).toMatchObject({ ok: false, status: 403 });
    }
    const marketing = await staffUser('marketing');
    const res = await CRM_ENDPOINTS['POST /api/crm/company/publish']!(
      new Request(`${BASE}/api/crm/company/publish`, {
        method: 'POST',
        headers: { cookie: marketing.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ quick: ['Villas', 'Apartments'] }),
      }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, message: 'Menu published · live on every page' });
    const [event] = await auditOf('company_setting.changed', 'nav.phone_quick_links');
    expect(event!.userId).toBe(marketing.actor.id);
  });
});

describe('The photo card’s photo', () => {
  it('uploads a photo with its alt text to the media library; "Publish changes" puts it on the card', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gs-media-company-'));
    const previous = process.env.MEDIA_ROOT;
    process.env.MEDIA_ROOT = root;
    try {
      const bytes = new Uint8Array(
        await sharp({ create: { width: 1700, height: 1100, channels: 3, background: '#556677' } })
          .jpeg()
          .toBuffer(),
      );
      const file = { name: 'card.jpg', type: 'image/jpeg', bytes };
      const menu = await loadMenu();
      const drop = menu.find((m) => m.kind === 'drop')!;
      const [row] = await conn.db.select().from(t.menuItems).where(eq(t.menuItems.id, drop.id));
      // Alt text is required; a single link has no photo card; a viewer may not upload.
      expect(await uploadMenuPhoto(conn.db, editor, drop.id, file, ' ')).toMatchObject({ ok: false, status: 400 });
      const link = menu.find((m) => m.kind === 'link')!;
      expect(await uploadMenuPhoto(conn.db, editor, link.id, file, 'A tower')).toMatchObject({ status: 404 });
      const viewer = await staffUser('viewer');
      expect(await uploadMenuPhoto(conn.db, viewer, drop.id, file, 'A tower')).toMatchObject({ status: 403 });

      const r = await uploadMenuPhoto(conn.db, editor, drop.id, file, 'The towers at dusk');
      expect(r).toMatchObject({ ok: true, status: 201 });
      if (!r.ok) return;
      const [media] = await conn.db.select().from(t.media).where(eq(t.media.id, r.photo.id));
      expect(media).toMatchObject({
        kind: 'image',
        mime: 'image/webp',
        alt: { en: 'The towers at dusk' },
        folder: 'menu',
      });
      expect(await auditOf('media.uploaded', r.photo.id)).toHaveLength(1);
      // Not on the card until published.
      const [unchanged] = await conn.db.select().from(t.menuItems).where(eq(t.menuItems.id, drop.id));
      expect(unchanged!.featureCard).toEqual(row!.featureCard);

      const draft = menu.map((m) => (m.id === drop.id ? { ...m, img: r.photo.url, imageId: r.photo.id } : m));
      expect(await publishCompany(conn.db, editor, { menu: draft })).toMatchObject({ ok: true });
      const [published] = await conn.db.select().from(t.menuItems).where(eq(t.menuItems.id, drop.id));
      expect(published!.featureCard).toEqual({ ...row!.featureCard, imageMediaId: r.photo.id });
      // An ID that is not an image of the library is refused.
      const forged = menu.map((m) => (m.id === drop.id ? { ...m, imageId: 'no-such-photo' } : m));
      expect(await publishCompany(conn.db, editor, { menu: forged })).toMatchObject({ ok: false, status: 400 });
      // Back to the seed's photo.
      await conn.db.update(t.menuItems).set({ featureCard: row!.featureCard }).where(eq(t.menuItems.id, drop.id));
    } finally {
      process.env.MEDIA_ROOT = previous;
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Move to …', () => {
  it('moves an application to the next stage, audited, and answers with the design’s toast', async () => {
    const [app] = await conn.db
      .select()
      .from(t.applications)
      .where(eq(t.applications.stage, 'new'))
      .orderBy(asc(t.applications.id))
      .limit(1);
    expect(app).toBeTruthy();
    const r = await moveApplication(conn.db, editor, app!.id, { stage: 'screening' });
    // A Content Editor sees initials (placeholders stay as they are).
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/ moved to Screening$/) });
    const [row] = await conn.db.select().from(t.applications).where(eq(t.applications.id, app!.id));
    expect(row!.stage).toBe('screening');
    const [event] = await auditOf('application.stage_changed', String(app!.id));
    expect(event).toMatchObject({ userId: editor.actor.id, before: { stage: 'new' }, after: { stage: 'screening' } });
    expect(await moveApplication(conn.db, editor, app!.id, { stage: 'screening' })).toMatchObject({
      ok: true,
      message: expect.stringMatching(/is already in Screening$/),
    });
    expect(await moveApplication(conn.db, editor, app!.id, { stage: 'hired' })).toMatchObject({ status: 400 });
    expect(await moveApplication(conn.db, editor, 999_999, { stage: 'offer' })).toMatchObject({ status: 404 });
    const viewer = await staffUser('viewer');
    expect(await moveApplication(conn.db, viewer, app!.id, { stage: 'offer' })).toMatchObject({ status: 403 });
    await conn.db
      .update(t.applications)
      .set({ stage: 'new' })
      .where(inArray(t.applications.id, [app!.id]));
  });
});
