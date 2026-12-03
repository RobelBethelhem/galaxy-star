// Home & pages against the test database (CrmWebsite; Phase 5 pulled forward): the screen's data (the hero as the
// website shows it, the photo slots, the library, the section switches), "Publish N changes" (the hero copy per language,
// Home's search title and description, the photos and share image, sections shown or hidden: one transaction, audited
// with the actor, only what differs, then the website's `pages` tag refreshed), the permission (Website content & media:
// Super Admin, Marketing, Content Editor; refused for the others and during "View as"), the validation, the photo upload
// (checked, re-encoded, alt text required) and what the website's Home query then reads. Rebuilds DATABASE_URL_TEST.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, desc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import { otherTexts } from '../../src/lib/crm/page-text';
import { listBody, type ListItemView } from '../../src/lib/crm/lists';
import { peopleBody } from '../../src/lib/crm/people';
import { CONTENT_LISTS, LISTS, LIST_KEYS, type ListKey } from '../../src/lib/site/content-lists';
import { isSiteIcon } from '../../src/lib/site/icons';
import { PHOTO_SLOTS, draftChanges, draftLayout, photoSlotsOf, type WebsiteData } from '../../src/lib/crm/website';
import { LAYOUT_PAGES, PAGES, renderOrder, type AddedPart } from '../../src/lib/site/page-layout';
import { copyEntriesFor } from '../../src/lib/copy/text';
import { heroLines } from '../../src/lib/site/home-hero';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { saveCopy, setCopyRevalidator } from '../../src/server/copy/manage';
import { readCopyStore } from '../../src/server/copy/store';
import * as t from '../../src/server/db/schema';
import type { UploadedFile } from '../../src/server/media/upload';
import { auditPage } from '../../src/server/reports/audit-log';
import { CONTACT_PLACEHOLDERS, saveContact, setContactRevalidator } from '../../src/server/website/contact';
import { loadMediaLibrary, mediaUses, saveMediaAlt, setMediaRevalidator } from '../../src/server/media/library';
import { saveLayout, setLayoutRevalidator } from '../../src/server/website/layout';
import { saveList, setListsRevalidator } from '../../src/server/website/lists';
import { savePeople, setPeopleRevalidator } from '../../src/server/website/people';
import { readLayout } from '../../src/server/website/layout-store';
import { lastLinksCheck, runLinksCheck, scanHtml } from '../../src/server/website/links-check';
import { saveSocial, socialLinks } from '../../src/server/website/social';
import { HERO_DEFAULTS, publishHome, setPagesRevalidator, uploadHomePhoto } from '../../src/server/website/publish';
import { loadWebsite } from '../../src/server/website/screen';
import { makeStaff } from '../support/crm-auth';

const NOW = new Date();
let conn: Connection;
let mediaRoot: string;
const refreshed: string[][] = [];
const env = { media: process.env.MEDIA_ROOT };

beforeAll(async () => {
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-website-'));
  process.env.MEDIA_ROOT = mediaRoot;
  setPagesRevalidator((tags) => refreshed.push([...tags]));
  setContactRevalidator((tags) => refreshed.push([...tags]));
  setCopyRevalidator((tags) => refreshed.push([...tags]));
  setLayoutRevalidator((tags) => refreshed.push([...tags]));
  setMediaRevalidator((tags) => refreshed.push([...tags]));
  setPeopleRevalidator((tags) => refreshed.push([...tags]));
  setListsRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setPagesRevalidator();
  setContactRevalidator();
  setCopyRevalidator();
  setLayoutRevalidator();
  setMediaRevalidator();
  setPeopleRevalidator();
  setListsRevalidator();
  if (env.media === undefined) delete process.env.MEDIA_ROOT;
  else process.env.MEDIA_ROOT = env.media;
  await conn?.close();
  rmSync(mediaRoot, { recursive: true, force: true });
});
afterEach(() => {
  refreshed.length = 0;
});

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
async function crmUser(role: Role, readOnly = false): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false });
  return asUser({ id: u.id, name: u.name, email: u.email, role }, readOnly);
}
const ok = <T extends { ok: boolean }>(r: T) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<T, { ok: true }>;
};
const refused = (r: { ok: boolean }, status: number, error?: string) =>
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
const section = async (key: string) =>
  (
    await conn.db
      .select()
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, key)))
  )[0];
const homeSeo = async () => (await conn.db.select().from(t.pages).where(eq(t.pages.key, 'home')))[0]?.seo;
const lastAudit = async (action: string) =>
  (
    await conn.db
      .select()
      .from(t.auditEvents)
      .where(eq(t.auditEvents.action, action))
      .orderBy(desc(t.auditEvents.id))
      .limit(1)
  )[0];
async function jpeg(width = 1800): Promise<UploadedFile> {
  const bytes = await sharp({
    create: { width, height: Math.round(width * 0.6), channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { name: 'home.jpg', type: 'image/jpeg', bytes: new Uint8Array(bytes) };
}

let admin: CrmUser;
let data: WebsiteData;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  data = await loadWebsite(conn.db, admin);
});

describe('the screen’s data', () => {
  it('shows the website’s own hero, photos, library and switches', () => {
    expect(data.hero.en).toMatchObject({
      kicker: 'Addis Ababa · Verified real estate',
      head: 'Live higher. Own with',
      accent: 'certainty.',
      cta1: 'Find a property',
    });
    expect(data.hero.am.accent).toBe('እርግጠኝነት');
    expect(data.photos['hero.image']?.url).toMatch(/towers-sunset/);
    expect(data.photos['walk.scene2']?.url).toMatch(/gs-enter/);
    expect(data.photos['seo.image']).toBeNull();
    expect(data.library.length).toBeGreaterThan(10);
    expect(Object.values(data.visible).every(Boolean)).toBe(true);
    expect(data.canEdit).toBe(true);
  });
  it('lets Marketing and Content Editors publish, not the others', async () => {
    for (const [role, can] of [
      ['marketing', true],
      ['content_editor', true],
      ['sales_manager', false],
      ['viewer', false],
    ] as const) {
      expect((await loadWebsite(conn.db, await crmUser(role))).canEdit, role).toBe(can);
    }
  });
});

describe('"Publish N changes"', () => {
  it('refuses roles without Website content & media edit, and "View as"', async () => {
    const body = { hero: { en: { ...HERO_DEFAULTS.en, kicker: 'Refused' } } };
    for (const role of ['sales_manager', 'sales_agent', 'viewer'] as const) {
      refused(await publishHome(conn.db, await crmUser(role), body), 403, 'forbidden');
    }
    refused(await publishHome(conn.db, await crmUser('super_admin', true), body), 403, 'forbidden');
    expect((await section('hero'))?.content).not.toHaveProperty('copy');
    expect(refreshed).toEqual([]);
  });

  it('publishes nothing when the website already shows it', async () => {
    const r = ok(await publishHome(conn.db, admin, { hero: { en: HERO_DEFAULTS.en, am: HERO_DEFAULTS.am } }));
    expect(r.unchanged).toBe(true);
    expect((await section('hero'))?.content).not.toHaveProperty('copy');
    expect(refreshed).toEqual([]);
  });

  it('validates the copy and the photos', async () => {
    refused(await publishHome(conn.db, admin, { hero: { en: { ...HERO_DEFAULTS.en, head: '' } } }), 400, 'invalid');
    refused(
      await publishHome(conn.db, admin, { seo: { en: { title: 'x'.repeat(71), description: '' } } }),
      400,
      'invalid',
    );
    refused(
      await publishHome(conn.db, admin, { photos: { 'hero.image': '00000000-0000-0000-0000-000000000000' } }),
      400,
      'invalid',
    );
    refused(await publishHome(conn.db, admin, { photos: { 'nope.image': null } }), 400, 'invalid');
  });

  it('writes the hero (English and Amharic), keeping what has no field, audited, and refreshes the website', async () => {
    const en = { ...HERO_DEFAULTS.en, kicker: 'Addis Ababa · Homes you can verify', head: 'Live well. Own with' };
    const am = { ...HERO_DEFAULTS.am, cta1: 'ቤት ይፈልጉ' };
    const r = ok(await publishHome(conn.db, admin, { hero: { en, am } }, undefined, NOW));
    expect(r.message).toBe('Published to the website: hero (English, Amharic).');
    expect(refreshed).toEqual([['pages', 'layout']]);
    const content = (await section('hero'))!.content as Record<string, unknown>;
    expect(content.image).toBe(data.photos['hero.image']!.id); // the photos stay
    const copy = content.copy as Record<string, Record<string, string>>;
    expect(copy.en).toMatchObject({ kicker: en.kicker, head: 'Live well. Own with', tail: '', sep: ' ' });
    expect(copy.am).toMatchObject({ cta1: 'ቤት ይፈልጉ', tail: ' ባለቤት ይሁኑ።', sep: '' });
    const event = await lastAudit('page.published');
    expect(event).toMatchObject({ userId: admin.actor.id, entity: 'page', entityId: 'home' });
    expect((event!.after as { changed: string[] }).changed).toEqual(['hero (English, Amharic)']);
    expect((event!.before as { hero: { en: { kicker: string } } }).hero.en.kicker).toBe(HERO_DEFAULTS.en.kicker);

    // The screen and the website read it back.
    const after = await loadWebsite(conn.db, admin);
    expect(after.hero.en.kicker).toBe(en.kicker);
    expect(after.hero.am.cta1).toBe('ቤት ይፈልጉ');
    expect(heroLines(after.hero.am, 'am')).toEqual([
      { text: 'ከፍ ብለው ይኑሩ።' },
      { text: 'በ', shine: 'እርግጠኝነት', after: ' ባለቤት ይሁኑ።' },
    ]);
    expect(heroLines(after.hero.en, 'en').map((l) => l.text || l.shine)).toEqual([
      'Live well.',
      'Own with',
      'certainty.',
    ]);
    expect(after.version).not.toBe(data.version);
  });

  it('writes the search title, description and share image, and the photos', async () => {
    const pick = data.library.find((m) => m.id !== data.photos['hero.image']?.id)!;
    const r = ok(
      await publishHome(conn.db, admin, {
        seo: {
          en: {
            title: 'Verified Apartments & Villas in Addis Ababa | Galaxy Star',
            description: 'Every title checked.',
          },
        },
        photos: { 'hero.image': pick.id, 'walk.scene3': pick.id, 'seo.image': pick.id },
      }),
    );
    expect(r.message).toBe('Published to the website: search title & description (English) and 3 photos.');
    expect(await homeSeo()).toEqual({
      title: { en: 'Verified Apartments & Villas in Addis Ababa | Galaxy Star' },
      description: { en: 'Every title checked.' },
      ogImageMediaId: pick.id,
    });
    expect(((await section('hero'))!.content as { image: string }).image).toBe(pick.id);
    const walk = (await section('walk'))!.content as { scenes: string[]; listingId: string };
    expect(walk.scenes[2]).toBe(pick.id);
    expect(walk.scenes).toHaveLength(4);
    expect(walk.listingId).toBe('GS-P-0142');
    const screen = await loadWebsite(conn.db, admin);
    expect(screen.seo.en[0]).toBe('Verified Apartments & Villas in Addis Ababa | Galaxy Star');
    expect(screen.seo.am[0]).toBe('Verified Apartments & Villas in Addis Ababa | Galaxy Star'); // English until Amharic
    expect(screen.photos['seo.image']?.id).toBe(pick.id);

    // The share image can be removed; a page's photo slot can't be emptied.
    ok(await publishHome(conn.db, admin, { photos: { 'seo.image': null, 'hero.image': null } }));
    expect((await homeSeo())?.ogImageMediaId).toBeUndefined();
    expect(((await section('hero'))!.content as { image: string }).image).toBe(pick.id);
  });

  it('publishes the Properties and Projects pages’ cover photos (their hero sections), audited, and refreshes them', async () => {
    const coverOf = async (page: string) =>
      (
        (
          await conn.db
            .select()
            .from(t.pageSections)
            .where(and(eq(t.pageSections.pageKey, page), eq(t.pageSections.key, 'hero')))
        )[0]?.content as { image?: string } | undefined
      )?.image;
    const before = await loadWebsite(conn.db, admin);
    expect(before.photos['properties.cover']?.id).toBe(await coverOf('properties'));
    expect(before.photos['projects.cover']?.id).toBe(await coverOf('projects'));
    const pick = before.library.find(
      (m) => m.id !== before.photos['properties.cover']?.id && m.id !== before.photos['projects.cover']?.id,
    )!;
    const r = ok(
      await publishHome(conn.db, admin, { photos: { 'properties.cover': pick.id, 'projects.cover': pick.id } }),
    );
    expect(r.message).toBe('Published to the website: 2 photos.');
    expect(await coverOf('properties')).toBe(pick.id);
    expect(await coverOf('projects')).toBe(pick.id);
    expect(refreshed.at(-1)).toEqual(['pages', 'layout']); // the Properties and Projects pages' data carry `pages`
    const event = await lastAudit('page.published');
    expect(event?.after).toMatchObject({ photos: { 'properties.cover': pick.id, 'projects.cover': pick.id } });
    expect((await loadWebsite(conn.db, admin)).photos['properties.cover']?.id).toBe(pick.id);
    // A page's cover can't be emptied.
    ok(await publishHome(conn.db, admin, { photos: { 'properties.cover': null } }));
    expect(await coverOf('properties')).toBe(pick.id);
  });

  it('publishes the other pages’ fixed photos (Diaspora, About, Insights), each in its own section, with its own alt', async () => {
    const contentOf = async (page: string, key: string) =>
      (
        await conn.db
          .select({ content: t.pageSections.content })
          .from(t.pageSections)
          .where(and(eq(t.pageSections.pageKey, page), eq(t.pageSections.key, key)))
      )[0]?.content as Record<string, unknown> | undefined;
    const before = await loadWebsite(conn.db, admin);
    // Every fixed photo place of every page has its photo on the screen.
    for (const slot of PHOTO_SLOTS) {
      if (slot.key !== 'seo.image') expect(before.photos[slot.key], slot.key).not.toBeNull();
    }
    expect(photoSlotsOf('home', 'walk').map((x) => x.key)).toEqual([
      'walk.scene1',
      'walk.scene2',
      'walk.scene3',
      'walk.scene4',
      'walk.backdrop',
    ]);
    expect(photoSlotsOf('diaspora', 'paths')).toEqual([]); // each investment card's photo is the card's own (saveList)
    expect(photoSlotsOf('about', 'team')).toEqual([]); // the people's portraits are their own (savePeople)
    // Each place's part is a part of its page.
    for (const slot of PHOTO_SLOTS) {
      if (slot.part)
        expect(
          PAGES[slot.page].parts.map((p) => p.key),
          slot.key,
        ).toContain(slot.part);
    }

    const used = new Set(Object.values(before.photos).map((p) => p?.id));
    const pick = before.library.find((m) => !used.has(m.id))!;
    const handover = (await contentOf('diaspora', 'handover'))!;
    expect(handover.imageAlt).toBeDefined(); // the design's alt text for the sample photo
    refreshed.length = 0;
    const r = ok(
      await publishHome(conn.db, admin, {
        photos: {
          'diaspora.handover': pick.id,
          'about.story': pick.id,
          'insights.hero': pick.id,
          'walk.scene3': pick.id,
        },
      }),
    );
    expect(r.message).toBe('Published to the website: 4 photos.');
    expect(refreshed).toEqual([['pages', 'layout']]);
    // The photo, and its own alt text from now on (the sample photo's `imageAlt` is gone).
    expect(await contentOf('diaspora', 'handover')).toEqual({ image: pick.id });
    expect((await contentOf('about', 'story'))!.image).toBe(pick.id);
    expect((await contentOf('about', 'story'))!.imageAlt).toBeUndefined();
    expect((await contentOf('insights', 'hero'))!.image).toBe(pick.id);
    // Home's walk-through: the third scene only.
    const scenes = (await section('walk'))!.content as { scenes: string[]; backdrop: string };
    expect(scenes.scenes[2]).toBe(pick.id);
    expect(scenes.scenes[0]).toBe(before.photos['walk.scene1']!.id);
    expect(scenes.backdrop).toBe(before.photos['walk.backdrop']!.id);
    const screen = await loadWebsite(conn.db, admin);
    for (const slot of ['diaspora.handover', 'about.story', 'insights.hero', 'walk.scene3'] as const) {
      expect(screen.photos[slot]?.id, slot).toBe(pick.id);
    }
    // A page's place always has a photo: "none" is ignored; an unknown place is refused.
    expect(ok(await publishHome(conn.db, admin, { photos: { 'about.story': null } })).unchanged).toBe(true);
    refused(await publishHome(conn.db, admin, { photos: { 'about.team': pick.id } }), 400, 'invalid');
    // Put back.
    ok(
      await publishHome(conn.db, admin, {
        photos: {
          'diaspora.handover': before.photos['diaspora.handover']!.id,
          'about.story': before.photos['about.story']!.id,
          'insights.hero': before.photos['insights.hero']!.id,
          'walk.scene3': before.photos['walk.scene3']!.id,
        },
      }),
    );
  });

  it('the people of Leadership: each with their own title, name, text and photo; added, removed, put in order', async () => {
    const stored = async () =>
      (await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'about.leadership')))[0]!
        .content as Record<string, unknown>[];
    const before = await loadWebsite(conn.db, admin);
    // The people of the page, in order, as the editor shows them: no name yet (the placeholder), no photo.
    expect(before.people.map((p) => p.role.en)).toEqual([
      'Founder & Chief Executive',
      'Chief Operating Officer',
      'Head of Construction',
      'Head of Sales & Diaspora',
      'Head of Legal & Title',
      'Head of Customer Care',
    ]);
    for (const p of before.people) expect(p).toMatchObject({ name: '', photo: null });
    expect(before.people[0]!.text.en).toBe('Sets the standard for every project and signs off each handover date.');
    const original = await stored();
    const body = peopleBody(before.people);
    expect(ok(await savePeople(conn.db, admin, body)).unchanged).toBe(true);

    // A portrait may be a smaller file than a page's photo; it is offered for portraits only.
    refused(await uploadHomePhoto(conn.db, admin, await jpeg(600), 'A portrait'), 400, 'too_small');
    const small = await uploadHomePhoto(conn.db, admin, await jpeg(300), 'A portrait', NOW, true);
    expect(small).toMatchObject({ ok: false, message: 'This photo is 300 px wide: upload one at least 400 px wide.' });
    const up = ok(await uploadHomePhoto(conn.db, admin, await jpeg(600), 'The chief operating officer', NOW, true));
    expect(up.photo).toMatchObject({ alt: 'The chief operating officer', width: 600, portrait: true });
    const [row] = await conn.db.select().from(t.media).where(eq(t.media.id, up.photo!.id));
    expect(row).toMatchObject({ folder: 'people', approvedForWeb: true });
    expect(row!.pathname).toMatch(/^pages\/people\//);
    expect((await loadWebsite(conn.db, admin)).library.find((m) => m.id === up.photo!.id)).toMatchObject({
      portrait: true,
      uses: [],
    });

    // One person's name and photo: that person only.
    refreshed.length = 0;
    const named = body.people.map((p, i) => (i === 1 ? { ...p, name: ' Sara Bekele ', photo: up.photo!.id } : p));
    const r = ok(await savePeople(conn.db, admin, { people: named }));
    expect(r.message).toBe('Published on About us: Leadership (changed 1 person).');
    expect(refreshed).toEqual([['settings', 'pages']]);
    const after = await stored();
    expect(after[1]).toMatchObject({ name: 'Sara Bekele', photo: up.photo!.id });
    expect(after[1]!.role).toEqual((original[1] as { role: unknown }).role);
    for (const i of [0, 2, 3, 4, 5]) expect(after[i]).toMatchObject({ name: '[Full name]', photo: null });
    const screen = await loadWebsite(conn.db, admin);
    expect(screen.version).not.toBe(before.version);
    expect(screen.people[1]).toMatchObject({ name: 'Sara Bekele', photo: { id: up.photo!.id } });
    expect(screen.people[0]).toMatchObject({ name: '', photo: null });
    // The media library says whose portrait it is.
    expect((await mediaUses(conn.db)).get(up.photo!.id)).toEqual([
      { label: 'About us › Leadership · Sara Bekele', href: '/admin/website' },
    ]);
    // Menu, about & careers edits the names of the same list: the photo stays.
    const event = await lastAudit('company_setting.changed');
    expect(event).toMatchObject({ userId: admin.actor.id, entity: 'site_setting', entityId: 'about.leadership' });

    // A person added (with a title in both languages), one removed, the new one moved to the top.
    const finance = {
      role: { en: 'Head of Finance', am: 'የፋይናንስ ኃላፊ' },
      name: '',
      text: { en: 'Keeps every payment schedule accurate.', am: '' },
      photo: null,
    };
    const next = [finance, ...named.filter((p) => p.role.en !== 'Head of Legal & Title')];
    const changed = ok(await savePeople(conn.db, await crmUser('content_editor'), { people: next }));
    expect(changed.message).toBe(
      'Published on About us: Leadership (added “Head of Finance”; removed “Head of Legal & Title”).',
    );
    const list = await stored();
    expect(list).toHaveLength(6);
    expect(list[0]).toEqual({
      role: { en: 'Head of Finance', am: 'የፋይናንስ ኃላፊ' },
      name: '[Full name]',
      responsibility: { en: 'Keeps every payment schedule accurate.' },
      photo: null,
    });
    expect(list[2]).toMatchObject({ name: 'Sara Bekele', photo: up.photo!.id });
    // Put in order: the first two people swapped.
    const swapped = [next[1]!, next[0]!, ...next.slice(2)];
    expect(ok(await savePeople(conn.db, admin, { people: swapped })).message).toBe(
      'Published on About us: Leadership (new order).',
    );

    // Refused: no title, nobody left, too many, an unknown photo, another role.
    refused(
      await savePeople(conn.db, admin, { people: [{ ...finance, role: { en: ' ', am: '' } }, ...named] }),
      400,
      'invalid',
    );
    refused(await savePeople(conn.db, admin, { people: [] }), 400, 'invalid');
    refused(await savePeople(conn.db, admin, { people: Array.from({ length: 25 }, () => finance) }), 400, 'invalid');
    refused(
      await savePeople(conn.db, admin, {
        people: [{ ...finance, photo: '00000000-0000-4000-8000-000000000000' }],
      }),
      400,
      'invalid',
    );
    refused(await savePeople(conn.db, await crmUser('sales_manager'), { people: named }), 403);

    // The portraits the About page's section held by position (10 Nov 2026) are read until the list is published.
    await conn.db.update(t.siteSettings).set({ content: original }).where(eq(t.siteSettings.key, 'about.leadership'));
    const team = and(eq(t.pageSections.pageKey, 'about'), eq(t.pageSections.key, 'team'));
    await conn.db.insert(t.pageSections).values({
      pageKey: 'about',
      key: 'team',
      kind: 'manual',
      content: { portraits: [null, up.photo!.id] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    const legacy = await loadWebsite(conn.db, admin);
    expect(legacy.people[1]).toMatchObject({ name: '', photo: { id: up.photo!.id } });
    expect(legacy.people[0]!.photo).toBeNull();
    ok(await savePeople(conn.db, admin, { people: peopleBody(legacy.people).people.map((p) => ({ ...p })) }));
    expect((await stored())[1]).toMatchObject({ photo: up.photo!.id });
    expect((await conn.db.select().from(t.pageSections).where(team))[0]!.content).toEqual({});
    // As it was.
    await conn.db.delete(t.pageSections).where(team);
    await conn.db.update(t.siteSettings).set({ content: original }).where(eq(t.siteSettings.key, 'about.leadership'));
  });

  it('hides and shows the sections Home has (a row is added for a section without one)', async () => {
    expect(await section('insights')).toBeUndefined();
    const r = ok(await publishHome(conn.db, admin, { sections: { insights: false, delivered: false } }));
    expect(r.message).toBe('Published to the website: Delivered projects hidden and Insights hidden.');
    expect(await section('insights')).toMatchObject({ visible: false, kind: 'collection' });
    expect((await section('delivered'))?.visible).toBe(false);
    expect(((await section('delivered'))?.content as { projectIds: string[] }).projectIds).toHaveLength(3);
    const screen = await loadWebsite(conn.db, admin);
    expect(screen.visible).toMatchObject({ insights: false, delivered: false, plan: true });
    ok(await publishHome(conn.db, admin, { sections: { insights: true, delivered: true } }));
    expect((await loadWebsite(conn.db, admin)).visible.insights).toBe(true);
  });

  it('words the publish in the audit log', async () => {
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'home' }, NOW);
    expect(page.rows.map((r) => `${r.act} · ${r.det}`)).toEqual(
      expect.arrayContaining(['Website page · Home published: hero (English, Amharic)']),
    );
  });
});

describe('photo uploads', () => {
  it('requires alt text and a real photo at least 1600 px wide', async () => {
    refused(await uploadHomePhoto(conn.db, admin, await jpeg(), '  '), 400, 'invalid');
    refused(await uploadHomePhoto(conn.db, admin, await jpeg(1200), 'Too small'), 400, 'too_small');
    refused(
      await uploadHomePhoto(
        conn.db,
        admin,
        { name: 'x.jpg', type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) },
        'x',
      ),
      400,
      'wrong_type',
    );
    refused(await uploadHomePhoto(conn.db, await crmUser('viewer'), await jpeg(), 'No'), 403, 'forbidden');
  });

  it('stores the photo re-encoded with its alt text; publishing puts it on Home', async () => {
    const r = ok(await uploadHomePhoto(conn.db, admin, await jpeg(), 'Advisors at the sales gallery'));
    expect(r.status).toBe(201);
    const [m] = await conn.db.select().from(t.media).where(eq(t.media.id, r.photo!.id));
    expect(m).toMatchObject({
      folder: 'pages',
      kind: 'image',
      mime: 'image/webp',
      approvedForWeb: true,
      alt: { en: 'Advisors at the sales gallery' },
      width: 1800,
    });
    expect(m!.url).toMatch(/^\/media\/pages\/home\/[0-9a-f-]{36}\.webp$/);
    expect((await lastAudit('media.uploaded'))?.userId).toBe(admin.actor.id);
    // Not on the website until published.
    expect(((await section('contact'))!.content as { image: string }).image).not.toBe(m!.id);
    ok(await publishHome(conn.db, admin, { photos: { 'contact.image': m!.id } }));
    expect(((await section('contact'))!.content as { image: string }).image).toBe(m!.id);
    const screen = await loadWebsite(conn.db, admin);
    expect(screen.photos['contact.image']).toMatchObject({ id: m!.id, alt: 'Advisors at the sales gallery' });
    expect(screen.library[0]?.id).toBe(m!.id); // newest first
  });
});

describe('"WhatsApp & phone numbers"', () => {
  it('shows the placeholders until saved, then saves the details, audited, and refreshes the website', async () => {
    expect(data.contact).toEqual(CONTACT_PLACEHOLDERS);
    refused(await saveContact(conn.db, await crmUser('sales_manager'), CONTACT_PLACEHOLDERS), 403, 'forbidden');
    refused(await saveContact(conn.db, admin, { ...CONTACT_PLACEHOLDERS, whatsapp: 'call me' }), 400, 'invalid');
    refused(await saveContact(conn.db, admin, { ...CONTACT_PLACEHOLDERS, address: '' }), 400, 'invalid');
    expect(ok(await saveContact(conn.db, admin, CONTACT_PLACEHOLDERS)).unchanged).toBe(true);
    expect(refreshed).toEqual([]);

    const next = { ...CONTACT_PLACEHOLDERS, phone: '+251 11 000 0001', whatsapp: '+251 91 000 0002' };
    const r = ok(await saveContact(conn.db, admin, next));
    expect(r.message).toBe('Published to the website: phone and WhatsApp.');
    expect(refreshed).toEqual([['settings']]);
    const [row] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'contact'));
    expect(row).toMatchObject({ content: next, updatedBy: admin.actor.id });
    const event = await lastAudit('contact_details.changed');
    expect(event).toMatchObject({ userId: admin.actor.id, entity: 'site_setting', entityId: 'contact' });
    expect(event!.before).toEqual({ phone: CONTACT_PLACEHOLDERS.phone, whatsapp: CONTACT_PLACEHOLDERS.whatsapp });
    expect((await loadWebsite(conn.db, admin)).contact).toEqual(next);
  });
});

describe('"Footer & social links"', () => {
  it('saves https account addresses, audited; an empty one goes back to the placeholder link', async () => {
    expect(data.social).toEqual({});
    refused(await saveSocial(conn.db, await crmUser('sales_agent'), { facebook: 'https://x.y' }), 403, 'forbidden');
    refused(await saveSocial(conn.db, admin, { facebook: 'http://facebook.com/x' }), 400, 'invalid');
    refused(await saveSocial(conn.db, admin, { facebook: 'javascript:alert(1)' }), 400, 'invalid');
    refused(await saveSocial(conn.db, admin, { linkedin: 'https://linkedin.com/x' }), 400, 'invalid');
    const r = ok(
      await saveSocial(conn.db, admin, {
        facebook: 'https://www.facebook.com/example-page',
        instagram: '',
        tiktok: 'https://www.tiktok.com/@example',
        youtube: '',
      }),
    );
    expect(r.message).toBe('Published to the website: Facebook and TikTok.');
    expect(refreshed).toEqual([['settings']]);
    expect(await socialLinks(conn.db)).toEqual({
      facebook: 'https://www.facebook.com/example-page',
      tiktok: 'https://www.tiktok.com/@example',
    });
    expect((await lastAudit('social_links.changed'))?.userId).toBe(admin.actor.id);
    ok(await saveSocial(conn.db, admin, { facebook: '', tiktok: 'https://www.tiktok.com/@example' }));
    expect((await loadWebsite(conn.db, admin)).social).toEqual({ tiktok: 'https://www.tiktok.com/@example' });
  });
});

describe('"Run check now"', () => {
  /** A tiny website: Home links to a page, a missing page, a redirect, a hash with and without its target. */
  const PAGES: Record<string, { status?: number; location?: string; html?: string }> = {
    '/': {
      html:
        '<html><body><a href="/about">About</a><a href="/gone">Old</a><a href="/old-about">Moved</a>' +
        '<a href="/about#team">Team</a><a href="/about#nope">Nope</a><a href="tel:+251">Call</a>' +
        '<a href="https://wa.me/1">WA</a><a href="/media/x.jpg">Photo</a>' +
        '<script>self.__next_f.push(["<a href=\\"/in-script\\">"])</script></body></html>',
    },
    '/am': { html: '<a href="/">Home</a><a href="/am/about">ስለ እኛ</a>' },
    '/about': { html: '<section id="team"></section><a href="/">Home</a>' },
    '/am/about': { html: '<a href="/am">Home</a>' },
    '/old-about': { status: 308, location: '/about' },
    '/media/x.jpg': { html: '' },
  };
  let server: Server;
  let origin = '';
  beforeAll(async () => {
    server = createServer((req, res) => {
      const page = PAGES[req.url ?? ''];
      if (!page) return res.writeHead(404, { 'content-type': 'text/html' }).end('<p>Not found</p>');
      if (page.location) return res.writeHead(page.status ?? 308, { location: page.location }).end();
      res.writeHead(200, { 'content-type': 'text/html' }).end(page.html);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it('reads links and ids from the page, not from its scripts', () => {
    const { ids, links } = scanHtml(PAGES['/']!.html! + '<div id="a&amp;b"></div>');
    expect(links).toEqual([
      '/about',
      '/gone',
      '/old-about',
      '/about#team',
      '/about#nope',
      'tel:+251',
      'https://wa.me/1',
      '/media/x.jpg',
    ]);
    expect([...ids]).toEqual(['a&b']);
  });

  it('crawls the website, finds the broken links, keeps the result; refused without content edit', async () => {
    refused(await runLinksCheck(conn.db, await crmUser('viewer'), origin), 403, 'forbidden');
    const r = ok(await runLinksCheck(conn.db, admin, origin, NOW));
    expect(r.check.broken).toEqual([
      { from: '/', href: '/gone', reason: 'HTTP 404' },
      { from: '/', href: '/about#nope', reason: 'no #nope on /about' },
    ]);
    expect(r.check).toMatchObject({ pages: 4, complete: true, at: NOW.toISOString() });
    expect(r.check.links).toBe(10);
    // Every lead form of the seed is switched on.
    expect(r.check.ctas[0]).toBe(r.check.ctas[1]);
    expect(r.check.ctas[1]).toBeGreaterThan(5);
    expect(r.message).toBe('Checked 10 links on 4 pages: 2 broken.');
    expect(await lastLinksCheck(conn.db)).toEqual(r.check);
    expect((await loadWebsite(conn.db, admin)).linksCheck).toEqual(r.check);
  });
});

describe('"Page text"', () => {
  it('lists the website’s texts by page, with nothing reworded in the seed', () => {
    expect(data.pageText.store).toEqual({});
    expect(data.pageText.pages.map((p) => p.id)).toEqual([
      'home',
      'properties',
      'property',
      'projects',
      'project',
      'diaspora',
      'insights',
      'article',
      'about',
      'chrome',
      'shared',
    ]);
    const diaspora = data.pageText.pages.find((p) => p.id === 'diaspora')!;
    expect(diaspora.groups.flatMap((g) => g.texts.map((x) => x.text))).toContain('From anywhere.');
  });

  it('publishes wordings per language, audited, only what differs, and refreshes the website', async () => {
    const editor = await crmUser('content_editor');
    refused(await saveCopy(conn.db, await crmUser('sales_manager'), { changes: [{ text: 'A', en: 'B' }] }), 403);
    refused(await saveCopy(conn.db, await crmUser('viewer'), { changes: [{ text: 'A', en: 'B' }] }), 403);
    refused(await saveCopy(conn.db, await crmUser('super_admin', true), { changes: [{ text: 'A', en: 'B' }] }), 403);
    refused(await saveCopy(conn.db, editor, { changes: [] }), 400, 'invalid');
    refused(await saveCopy(conn.db, editor, { changes: [{ text: '2026 · 12', en: 'x' }] }), 400, 'invalid');
    refused(await saveCopy(conn.db, editor, { changes: [{ text: 'A', en: 'x'.repeat(1201) }] }), 400, 'invalid');
    refused(await saveCopy(conn.db, editor, { changes: [{ text: 'A', fr: 'B' }] }), 400, 'invalid');
    expect(refreshed).toEqual([]);

    const r = ok(
      await saveCopy(conn.db, editor, {
        changes: [
          { text: '  From   anywhere. ', en: ' Video tours,\n live ', am: 'የቀጥታ ቪዲዮ ጉብኝት' },
          { text: 'Talk to an advisor', en: 'Talk to an advisor', am: '' }, // the design's own text: no rewording
          { text: 'Since 2009 we build', en: 'Building since 2009' }, // a text no page lists
        ],
      }),
    );
    expect(r.message).toBe('Published to the website: 2 texts. Reload the page to see them.');
    expect(refreshed).toEqual([['copy']]);
    const [row] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
    expect(row).toMatchObject({
      content: {
        en: { 'From anywhere.': 'Video tours, live', 'Since 2009 we build': 'Building since 2009' },
        am: { 'From anywhere.': 'የቀጥታ ቪዲዮ ጉብኝት' },
      },
      updatedBy: editor.actor.id,
    });
    const event = await lastAudit('page_text.changed');
    expect(event).toMatchObject({ userId: editor.actor.id, entity: 'site_setting', entityId: 'copy' });
    expect(event!.after).toMatchObject({ count: 3 });
    expect((event!.after as { texts: unknown[] }).texts).toContainEqual({
      text: 'From anywhere.',
      language: 'Amharic',
      wording: 'የቀጥታ ቪዲዮ ጉብኝት',
    });
    expect((event!.before as { texts: unknown[] }).texts).toContainEqual({
      text: 'From anywhere.',
      language: 'English',
      wording: null,
    });

    // What the website then reads: English, and Amharic over the English wordings.
    const store = await readCopyStore(conn.db);
    expect(new Map(copyEntriesFor(store, 'en'))).toEqual(
      new Map([
        ['From anywhere.', 'Video tours, live'],
        ['Since 2009 we build', 'Building since 2009'],
      ]),
    );
    expect(new Map(copyEntriesFor(store, 'am')).get('From anywhere.')).toBe('የቀጥታ ቪዲዮ ጉብኝት');
    expect(new Map(copyEntriesFor(store, 'am')).get('Since 2009 we build')).toBe('Building since 2009');
    const screen = await loadWebsite(conn.db, admin);
    expect(screen.pageText.store).toEqual(store);
    expect(otherTexts(screen.pageText)).toEqual(['Since 2009 we build']);

    // The same again changes nothing; an emptied wording shows the design's text again.
    refreshed.length = 0;
    expect(
      ok(await saveCopy(conn.db, editor, { changes: [{ text: 'From anywhere.', en: 'Video tours, live' }] })).unchanged,
    ).toBe(true);
    expect(refreshed).toEqual([]);
    ok(
      await saveCopy(conn.db, admin, {
        changes: [
          { text: 'From anywhere.', en: '', am: null },
          { text: 'Since 2009 we build', en: '' },
        ],
      }),
    );
    expect(await readCopyStore(conn.db)).toEqual({ en: {}, am: {} });
    expect((await lastAudit('page_text.changed'))!.userId).toBe(admin.actor.id);

    // The audit log's line.
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining(['Page text · Reworded “From anywhere.” (English) and 2 more']),
    );
  });
});

describe('the page editor: a page’s parts', () => {
  const part = (key: string, over: Partial<AddedPart> = {}): AddedPart => ({
    key,
    type: 'banner',
    after: 'story',
    copy: {
      en: { kicker: '', title: 'Visit our show home', text: 'Open on Saturdays.', button: 'Plan a visit' },
      am: { kicker: '', title: 'ይጎብኙን', text: '', button: '' },
    },
    href: '#visit',
    image: null,
    visible: true,
    ...over,
  });

  it('gives the screen every page’s published layout and a home, project and article to preview with', () => {
    expect(Object.keys(data.layouts)).toEqual([...LAYOUT_PAGES]);
    for (const page of LAYOUT_PAGES) expect(data.layouts[page], page).toEqual({ hidden: [], added: [] });
    expect(data.samples.property).toMatch(/^GS-P-\d+$/);
    expect(data.samples.project).toMatch(/^[a-z0-9-]+$/);
    expect(data.samples.article).toMatch(/^[a-z0-9-]+$/);
  });

  it('hides and shows a part, audited, only what differs; a fixed part and other roles are refused', async () => {
    const editor = await crmUser('content_editor');
    refused(await saveLayout(conn.db, await crmUser('sales_agent'), { page: 'diaspora', hidden: { faq: true } }), 403);
    refused(
      await saveLayout(conn.db, await crmUser('super_admin', true), { page: 'diaspora', hidden: { faq: true } }),
      403,
    );
    refused(await saveLayout(conn.db, editor, { page: 'contact', hidden: {} }), 400, 'invalid');
    refused(await saveLayout(conn.db, editor, { page: 'diaspora', hidden: { hero: true } }), 400, 'invalid');
    refused(await saveLayout(conn.db, editor, { page: 'diaspora', hidden: { nope: true } }), 400, 'invalid');
    expect(ok(await saveLayout(conn.db, editor, { page: 'diaspora', hidden: { faq: false } })).unchanged).toBe(true);
    expect(refreshed).toEqual([]);

    // "faq" has a row (its content); "banner" has none yet: one is added for it.
    const r = ok(await saveLayout(conn.db, editor, { page: 'diaspora', hidden: { faq: true, banner: true } }));
    expect(r.message).toBe('Published on Diaspora & Investment: hid “Questions”, hid “Diaspora desk banner”.');
    expect(refreshed).toEqual([['layout', 'pages']]);
    expect(await readLayout(conn.db, 'diaspora')).toEqual({ hidden: ['faq', 'banner'], added: [] });
    const event = await lastAudit('page.published');
    expect(event).toMatchObject({ userId: editor.actor.id, entity: 'page', entityId: 'diaspora' });
    expect(event!.after).toEqual({
      page: 'Diaspora & Investment',
      changed: ['hid “Questions”', 'hid “Diaspora desk banner”'],
    });
    expect((await loadWebsite(conn.db, admin)).layouts.diaspora.hidden).toEqual(['faq', 'banner']);

    ok(await saveLayout(conn.db, admin, { page: 'diaspora', hidden: { faq: false, banner: false } }));
    expect(await readLayout(conn.db, 'diaspora')).toEqual({ hidden: [], added: [] });
    // A page that had no `pages` row gets one (the property page).
    ok(await saveLayout(conn.db, admin, { page: 'property', hidden: { related: true } }));
    expect((await readLayout(conn.db, 'property')).hidden).toEqual(['related']);
    ok(await saveLayout(conn.db, admin, { page: 'property', hidden: { related: false } }));
  });

  it('adds, changes, hides and removes a part, with its photo, validated', async () => {
    const one = part('x-0000aaaa');
    refused(await saveLayout(conn.db, admin, { page: 'project', added: [one] }), 400, 'invalid'); // a fixed layout
    refused(await saveLayout(conn.db, admin, { page: 'about', added: [part('nope')] }), 400, 'invalid');
    refused(await saveLayout(conn.db, admin, { page: 'about', added: [part('x-0000aaaa', { after: 'gone' })] }), 400);
    refused(
      await saveLayout(conn.db, admin, {
        page: 'about',
        added: [part('x-0000aaaa', { copy: { en: { ...one.copy.en, title: ' ' }, am: one.copy.am } })],
      }),
      400,
      'invalid',
    );
    for (const href of ['javascript:alert(1)', 'http://example.com', '//evil.example']) {
      refused(
        await saveLayout(conn.db, admin, { page: 'about', added: [part('x-0000aaaa', { href })] }),
        400,
        'invalid',
      );
    }
    refused(await saveLayout(conn.db, admin, { page: 'about', added: [part('x-0000aaaa', { href: '' })] }), 400); // a button without an address
    refused(await saveLayout(conn.db, admin, { page: 'about', added: [part('x-0000aaaa', { type: 'photo' })] }), 400); // a photo band without its photo
    refused(
      await saveLayout(conn.db, admin, {
        page: 'about',
        added: [part('x-0000aaaa', { type: 'photo', image: '00000000-0000-4000-8000-000000000000' })],
      }),
      400,
      'invalid',
    );
    expect(refreshed).toEqual([]);

    const photo = data.library[0]!;
    const band = part('x-0000bbbb', { type: 'photo', after: 'hero', image: photo.id, href: '/properties' });
    const r = ok(await saveLayout(conn.db, admin, { page: 'about', added: [one, band] }));
    expect(r.message).toBe(
      'Published on About us: added the banner part “Visit our show home” after “Our story”, added the photo band part “Visit our show home” after “Hero”.',
    );
    const layout = await readLayout(conn.db, 'about');
    expect(layout.added.map((a) => [a.key, a.type, a.after, a.visible])).toEqual([
      ['x-0000aaaa', 'banner', 'story', true],
      ['x-0000bbbb', 'photo', 'hero', true],
    ]);
    expect(layout.added[0]).toMatchObject({ ...one, photo: null });
    expect(layout.added[1]!.photo).toMatchObject({ url: photo.url, alt: photo.alt });
    // What the website renders: the hero, the photo band, the story, the banner, then the rest.
    expect(renderOrder('about', layout).slice(0, 4)).toEqual([
      { own: 'hero' },
      { added: 'x-0000bbbb' },
      { own: 'story' },
      { added: 'x-0000aaaa' },
    ]);

    // The same again changes nothing; a changed heading and a hidden part are named.
    refreshed.length = 0;
    expect(ok(await saveLayout(conn.db, admin, { page: 'about', added: [one, band] })).unchanged).toBe(true);
    expect(refreshed).toEqual([]);
    const renamed = part('x-0000aaaa', {
      copy: { en: { ...one.copy.en, title: 'See the show home' }, am: one.copy.am },
    });
    expect(
      ok(await saveLayout(conn.db, admin, { page: 'about', added: [renamed, { ...band, visible: false }] })).message,
    ).toBe(
      'Published on About us: changed the banner part “See the show home”, hid the photo band part “Visit our show home”.',
    );
    expect((await readLayout(conn.db, 'about')).added.map((a) => a.visible)).toEqual([true, false]);
    expect(renderOrder('about', await readLayout(conn.db, 'about')).slice(0, 3)).toEqual([
      { own: 'hero' },
      { own: 'story' },
      { added: 'x-0000aaaa' },
    ]);

    // The editor's draft: only what differs is sent.
    const screen = await loadWebsite(conn.db, admin);
    const base = {
      data: screen,
      hero: screen.hero,
      seo: screen.seo,
      photos: screen.photos,
      hidden: {},
      added: {},
      texts: {},
    };
    expect(draftChanges(base)).toEqual({ body: {}, layouts: [], texts: [], people: null, lists: [], count: 0 });
    expect(draftLayout(base, 'about').added.map((a) => a.key)).toEqual(['x-0000aaaa', 'x-0000bbbb']);
    const fresh = part('x-0000cccc', { after: 'team' });
    const changes = draftChanges({
      ...base,
      hidden: { about: { team: true, story: false, hero: true }, home: { why: true } },
      added: { about: [renamed, fresh] }, // the photo band was removed, a new banner added
      texts: { 'Our story': { en: 'How we began' } },
    });
    expect(changes.layouts).toEqual([
      { page: 'home', hidden: { why: true } },
      { page: 'about', hidden: { team: true }, added: [fresh], removed: ['x-0000bbbb'] },
    ]);
    expect(changes.texts).toEqual([{ text: 'Our story', en: 'How we began' }]);
    expect(changes.count).toBe(5);

    // Removed: gone from the website's layout.
    const removed = ok(
      await saveLayout(conn.db, admin, { page: 'about', removed: ['x-0000aaaa', 'x-0000bbbb', 'x-0000dddd'] }),
    );
    expect(removed.message).toBe(
      'Published on About us: removed the banner part “See the show home”, removed the photo band part “Visit our show home”.',
    );
    expect(await readLayout(conn.db, 'about')).toEqual({ hidden: [], added: [] });

    // The audit log's line.
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining([
        'Website page · About us published: changed the banner part “See the show home” and hid the photo band part “Visit our show home”',
      ]),
    );
  });

  it('a refused publish writes nothing: with one added part too many, the part hidden with it is not hidden', async () => {
    const tags = [...refreshed];
    const start = await readLayout(conn.db, 'about');
    const key = (i: number) => `x-ffff${i.toString(16).padStart(4, '0')}`;
    const fill = Array.from({ length: 12 - start.added.length }, (_, i) => part(key(i)));
    if (fill.length) ok(await saveLayout(conn.db, admin, { page: 'about', added: fill }));
    const full = await readLayout(conn.db, 'about');
    expect(full.added).toHaveLength(12);
    const hidden = { team: !full.hidden.includes('team') };
    const r = await saveLayout(conn.db, admin, { page: 'about', hidden, added: [part(key(99))] });
    expect(r).toMatchObject({
      ok: false,
      status: 400,
      message: 'A page can have 12 added parts at most: remove one first.',
    });
    expect(await readLayout(conn.db, 'about')).toEqual(full);
    // As it was, for the tests that follow.
    if (fill.length) ok(await saveLayout(conn.db, admin, { page: 'about', removed: fill.map((p) => p.key) }));
    expect(await readLayout(conn.db, 'about')).toEqual(start);
    refreshed.length = 0;
    refreshed.push(...tags);
  });
});

describe('the card groups (steps, value cards, reasons, questions…)', () => {
  const body = (key: ListKey, items: ListItemView[]) => listBody(key, items);
  const setting = async (key: string) =>
    (await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, key)))[0]?.content as
      Record<string, unknown>[] | undefined;
  const sectionOf = async (page: string, key: string) =>
    (
      await conn.db
        .select()
        .from(t.pageSections)
        .where(and(eq(t.pageSections.pageKey, page), eq(t.pageSections.key, key)))
    )[0];
  const added = (key: ListKey, values: ListItemView['values']): ListItemView => ({
    key: `${key}:new`,
    from: null,
    values,
    photos: {},
  });
  const l = (en: string, am = '') => ({ en, am });
  const draftOf = (data: WebsiteData) => ({
    data,
    hero: data.hero,
    seo: data.seo,
    photos: data.photos,
    hidden: {},
    added: {},
    texts: {},
  });

  it('every group is in a part of its page, and the screen has its items: the published ones, else the design’s', async () => {
    const screen = await loadWebsite(conn.db, admin);
    for (const def of CONTENT_LISTS) {
      expect(
        PAGES[def.page].parts.map((p) => p.key),
        def.key,
      ).toContain(def.part);
      const items = screen.lists[def.key];
      expect(items.length, def.key).toBeGreaterThanOrEqual(def.min);
      expect(items.length, def.key).toBeLessThanOrEqual(def.max);
      // As published, a group is unchanged: nothing to send, and saving it again changes nothing.
      expect(draftChanges({ ...draftOf(screen), lists: { [def.key]: items } }).lists, def.key).toEqual([]);
      expect(ok(await saveList(conn.db, admin, body(def.key, items))).unchanged, def.key).toBe(true);
    }
    expect(screen.lists['about.process'].map((x) => (x.values.title as { en: string }).en)).toEqual([
      'Land & title',
      'Design & engineering',
      'Permits',
      'Construction',
      'Monthly reporting',
      'Quality inspection',
      'Handover & title',
    ]);
    expect(screen.lists['about.values'].map((x) => x.values.icon)).toEqual([
      'shield-check',
      'calendar-check',
      'building',
      'ledger',
    ]);
    // Home's groups are the design's until one is published.
    expect(screen.lists['home.ticker']).toHaveLength(8);
    expect(screen.lists['home.cards'][3]!.values).toMatchObject({
      icon: 'keys',
      title: l('Delivered, not promised'),
      link: l('See delivered projects →'),
      href: '#delivered',
    });
    expect(screen.lists['diaspora.steps']).toHaveLength(6);
    expect((screen.lists['diaspora.steps'][0]!.values.receive as { en: string }).en.split('\n')).toEqual([
      'Shortlist with live status',
      'Video walkthroughs',
      'Brochures & floor plans',
    ]);
    expect(screen.lists['diaspora.paths'].map((x) => x.photos.image?.id)).not.toContain(undefined);
    expect(screen.lists['diaspora.faq'].length).toBeGreaterThan(3);
    // Every icon the design's cards use is one the website can draw.
    for (const key of LIST_KEYS) {
      for (const item of LISTS[key].defaults ?? []) {
        if ('icon' in item) expect(isSiteIcon(item.icon), `${key} ${String(item.icon)}`).toBe(true);
      }
    }
  });

  it('About’s steps (a site setting): a step added, one changed, one removed, put in order; audited; refreshed', async () => {
    const before = (await loadWebsite(conn.db, admin)).lists['about.process'];
    const original = await setting('about.process');
    refreshed.length = 0;
    const next = [
      ...before.filter((x) => (x.values.title as { en: string }).en !== 'Permits'),
      added('about.process', {
        title: l('  Aftercare ', 'ከርክክብ በኋላ'),
        text: l('A warranty desk for a year after the keys.'),
      }),
    ].map((x, i) => (i === 0 ? { ...x, values: { ...x.values, title: l('Land and title') } } : x));
    const r = ok(await saveList(conn.db, await crmUser('content_editor'), body('about.process', next)));
    expect(r.message).toBe('Published on About us: the steps (7 steps).');
    expect(refreshed).toEqual([['settings']]);
    const stored = (await setting('about.process'))!;
    expect(stored).toHaveLength(7);
    expect(stored[0]).toEqual({ title: { en: 'Land and title' }, text: original![0]!.text });
    expect(stored[6]).toEqual({
      title: { en: 'Aftercare', am: 'ከርክክብ በኋላ' },
      text: { en: 'A warranty desk for a year after the keys.' },
    });
    expect(stored.map((x) => (x.title as { en: string }).en)).not.toContain('Permits');
    const event = await lastAudit('content_list.changed');
    expect(event).toMatchObject({ entity: 'content_list', entityId: 'about.process' });
    expect(event!.after).toMatchObject({ page: 'About us', list: 'The steps', count: 7 });
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining(['Website content · About us › the steps: 7 published']),
    );
    // The last step first.
    const screen = (await loadWebsite(conn.db, admin)).lists['about.process'];
    ok(await saveList(conn.db, admin, body('about.process', [screen[6]!, ...screen.slice(0, 6)])));
    expect(((await setting('about.process'))![0]!.title as { en: string }).en).toBe('Aftercare');
    // Refused: no title, none left, too many, another role, an unknown group.
    refused(
      await saveList(conn.db, admin, body('about.process', [added('about.process', { title: l(' '), text: l('x') })])),
      400,
      'invalid',
    );
    refused(await saveList(conn.db, admin, { list: 'about.process', items: [] }), 400, 'invalid');
    refused(
      await saveList(
        conn.db,
        admin,
        body(
          'about.process',
          Array.from({ length: 10 }, () => added('about.process', { title: l('Step'), text: l('') })),
        ),
      ),
      400,
      'invalid',
    );
    refused(await saveList(conn.db, await crmUser('sales_manager'), body('about.process', screen)), 403);
    refused(await saveList(conn.db, admin, { list: 'about.nothing', items: [] }), 400, 'invalid');
    // As it was.
    await conn.db.update(t.siteSettings).set({ content: original }).where(eq(t.siteSettings.key, 'about.process'));
  });

  it('About’s value cards: an icon chosen, the numbers written in order', async () => {
    const before = (await loadWebsite(conn.db, admin)).lists['about.values'];
    const original = await setting('about.values');
    const next = [
      added('about.values', { icon: 'trophy', title: l('Awarded'), text: l('Recognised for on-time delivery.') }),
      ...before,
    ];
    ok(await saveList(conn.db, admin, body('about.values', next)));
    const stored = (await setting('about.values'))!;
    expect(stored.map((x) => x.number)).toEqual(['01', '02', '03', '04', '05']);
    expect(stored[0]).toMatchObject({ icon: 'trophy', title: { en: 'Awarded' } });
    expect(stored[1]).toMatchObject({ number: '02', icon: 'shield-check', title: { en: 'Verified first' } });
    refused(
      await saveList(conn.db, admin, {
        list: 'about.values',
        items: [{ from: null, values: { icon: 'not-an-icon', title: l('A'), text: l('B') } }],
      }),
      400,
      'invalid',
    );
    await conn.db.update(t.siteSettings).set({ content: original }).where(eq(t.siteSettings.key, 'about.values'));
  });

  it('Home’s reasons (a page section): the design’s until published; a card’s link needs its address', async () => {
    expect(await sectionOf('home', 'why')).toBeUndefined();
    const before = (await loadWebsite(conn.db, admin)).lists['home.cards'];
    refreshed.length = 0;
    const card = added('home.cards', {
      icon: 'globe',
      title: l('Buy from anywhere'),
      text: l('Video tours and documents shared digitally.'),
      link: l('How it works →'),
      href: '/diaspora',
    });
    const r = ok(await saveList(conn.db, admin, body('home.cards', [...before.slice(0, 3), card])));
    expect(r.message).toBe('Published on Home: the reason cards (4 cards).');
    expect(refreshed).toEqual([['pages']]);
    const row = (await sectionOf('home', 'why'))!;
    expect(row).toMatchObject({ kind: 'manual', visible: true });
    const cards = (row.content as { cards: Record<string, unknown>[] }).cards;
    expect(cards).toHaveLength(4);
    expect(cards[0]).toEqual({
      icon: 'shield',
      title: { en: 'Verified titles & permits' },
      text: {
        en: 'Title deed, building permit and encumbrance checks are done before a unit is listed. You receive copies before you pay.',
      },
    });
    expect(cards[3]).toEqual({
      icon: 'globe',
      title: { en: 'Buy from anywhere' },
      text: { en: 'Video tours and documents shared digitally.' },
      link: { en: 'How it works →' },
      href: '/diaspora',
    });
    // The other group of the same part is stored beside it, and hiding the part keeps both.
    ok(
      await saveList(
        conn.db,
        admin,
        body('home.steps', (await loadWebsite(conn.db, admin)).lists['home.steps'].slice(0, 3)),
      ),
    );
    ok(await saveLayout(conn.db, admin, { page: 'home', hidden: { why: true } }));
    ok(await saveLayout(conn.db, admin, { page: 'home', hidden: { why: false } }));
    const content = (await sectionOf('home', 'why'))!.content as { cards: unknown[]; steps: unknown[] };
    expect([content.cards.length, content.steps.length]).toEqual([4, 3]);
    // A link's text without an address is refused; an address without a text is dropped.
    refused(
      await saveList(conn.db, admin, body('home.cards', [{ ...card, values: { ...card.values, href: '' } }])),
      400,
      'invalid',
    );
    refused(
      await saveList(
        conn.db,
        admin,
        body('home.cards', [{ ...card, values: { ...card.values, href: 'javascript:alert(1)' } }]),
      ),
      400,
      'invalid',
    );
    ok(await saveList(conn.db, admin, body('home.cards', [{ ...card, values: { ...card.values, link: l('') } }])));
    expect(((await sectionOf('home', 'why'))!.content as { cards: Record<string, unknown>[] }).cards[0]).toEqual({
      icon: 'globe',
      title: { en: 'Buy from anywhere' },
      text: { en: 'Video tours and documents shared digitally.' },
    });
    await conn.db.delete(t.pageSections).where(and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, 'why')));
  });

  it('Diaspora’s investment cards: a card’s photo is its own; a new card needs one; the journey’s lines per language', async () => {
    const screen = await loadWebsite(conn.db, admin);
    const before = screen.lists['diaspora.paths'];
    const original = (await sectionOf('diaspora', 'paths'))!.content as { items: Record<string, unknown>[] };
    expect(original.items[1]).toMatchObject({ imageAlt: { en: 'Apartment tower' }, objectPosition: 'center 30%' });
    const used = new Set(before.map((x) => x.photos.image?.id));
    const pick = screen.library.find((m) => !used.has(m.id) && !m.portrait && !m.uses.length)!;
    // The second card's text changed: its photo's own position and alt text stay; then its photo: they go.
    const retitled = before.map((x, i) => (i === 1 ? { ...x, values: { ...x.values, title: l('Rental income') } } : x));
    ok(await saveList(conn.db, admin, body('diaspora.paths', retitled)));
    let items = ((await sectionOf('diaspora', 'paths'))!.content as typeof original).items;
    expect(items[1]).toEqual({ ...original.items[1], title: { en: 'Rental income' } });
    expect(items[0]).toEqual(original.items[0]);
    const rephoto = retitled.map((x, i) => (i === 1 ? { ...x, values: { ...x.values, image: pick.id } } : x));
    ok(await saveList(conn.db, admin, body('diaspora.paths', rephoto)));
    items = ((await sectionOf('diaspora', 'paths'))!.content as typeof original).items;
    expect(items[1]).toMatchObject({ image: pick.id, title: { en: 'Rental income' } });
    expect(items[1]).not.toHaveProperty('imageAlt');
    expect(items[1]).not.toHaveProperty('objectPosition');
    expect((await mediaUses(conn.db)).get(pick.id)).toEqual([
      { label: 'Diaspora & Investment › Investment paths · Rental income', href: '/admin/website' },
    ]);
    // A new card needs its photo, its link and its link's text; an unknown photo is refused.
    const card = { title: l('Land banking'), text: l('Plots held for the long term.'), cta: l('See plots →') };
    refused(
      await saveList(
        conn.db,
        admin,
        body('diaspora.paths', [...before, added('diaspora.paths', { ...card, image: null, href: '/projects' })]),
      ),
      400,
      'invalid',
    );
    refused(
      await saveList(
        conn.db,
        admin,
        body('diaspora.paths', [...before, added('diaspora.paths', { ...card, image: pick.id, href: '' })]),
      ),
      400,
      'invalid',
    );
    refused(
      await saveList(
        conn.db,
        admin,
        body('diaspora.paths', [
          ...before,
          added('diaspora.paths', { ...card, image: '00000000-0000-4000-8000-000000000000', href: '/projects' }),
        ]),
      ),
      400,
      'invalid',
    );
    ok(
      await saveList(
        conn.db,
        admin,
        body('diaspora.paths', [...before, added('diaspora.paths', { ...card, image: pick.id, href: '/projects' })]),
      ),
    );
    expect(((await sectionOf('diaspora', 'paths'))!.content as typeof original).items).toHaveLength(4);
    await conn.db
      .update(t.pageSections)
      .set({ content: original })
      .where(and(eq(t.pageSections.pageKey, 'diaspora'), eq(t.pageSections.key, 'paths')));

    // The journey: "You receive" is a line each, per language, kept beside its English line.
    const journey = (await sectionOf('diaspora', 'journey'))!.content as { steps: Record<string, unknown>[] };
    const steps = (await loadWebsite(conn.db, admin)).lists['diaspora.steps'];
    const first = {
      ...steps[0]!,
      values: {
        ...steps[0]!.values,
        receive: { en: 'A shortlist\n\n  Video walkthroughs  ', am: 'አጭር ዝርዝር\n\nየቪዲዮ ጉብኝት' },
      },
    };
    ok(await saveList(conn.db, admin, body('diaspora.steps', [first, ...steps.slice(1)])));
    const saved = (await sectionOf('diaspora', 'journey'))!.content as {
      steps: Record<string, unknown>[];
      documents?: unknown;
    };
    expect(saved.steps[0]!.receive).toEqual([{ en: 'A shortlist', am: 'አጭር ዝርዝር' }, { en: 'Video walkthroughs' }]);
    expect(saved.steps[1]).toEqual(journey.steps[1]);
    // "Documents you may need" is the same section's other group: the design's until published.
    const docs = (await loadWebsite(conn.db, admin)).lists['diaspora.documents'];
    expect(docs).toHaveLength(4);
    ok(
      await saveList(
        conn.db,
        admin,
        body('diaspora.documents', [...docs, added('diaspora.documents', { text: l('Tax identification number') })]),
      ),
    );
    const both = (await sectionOf('diaspora', 'journey'))!.content as { steps: unknown[]; documents: unknown[] };
    expect([both.steps.length, both.documents.length]).toEqual([6, 5]);
    await conn.db
      .update(t.pageSections)
      .set({ content: journey })
      .where(and(eq(t.pageSections.pageKey, 'diaspora'), eq(t.pageSections.key, 'journey')));
  });

  it('Diaspora’s questions (the FAQ rows): a question changed keeps its row; added, removed, put in order', async () => {
    const rows = () =>
      conn.db.select().from(t.faqs).where(eq(t.faqs.pageKey, 'diaspora')).orderBy(asc(t.faqs.sort), asc(t.faqs.id));
    const original = await rows();
    const before = (await loadWebsite(conn.db, admin)).lists['diaspora.faq'];
    expect(before).toHaveLength(original.length);
    const next = [
      added('diaspora.faq', {
        question: l('Can I pay in instalments from abroad?'),
        answer: l('Yes: by bank transfer.'),
      }),
      { ...before[1]!, values: { ...before[1]!.values, answer: l('A shorter answer.', 'አጭር መልስ።') } },
      ...before.slice(2),
    ];
    refreshed.length = 0;
    const r = ok(await saveList(conn.db, admin, body('diaspora.faq', next)));
    expect(r.message).toBe(`Published on Diaspora & Investment: the questions (${original.length} questions).`);
    expect(refreshed).toEqual([['pages']]);
    const after = await rows();
    expect(after).toHaveLength(original.length);
    expect(after[0]).toMatchObject({
      question: { en: 'Can I pay in instalments from abroad?' },
      sort: 0,
      visible: true,
    });
    expect(after[1]).toMatchObject({
      id: original[1]!.id,
      question: original[1]!.question,
      answer: { en: 'A shorter answer.', am: 'አጭር መልስ።' },
      sort: 1,
    });
    expect(after.map((x) => x.id)).not.toContain(original[0]!.id);
    refused(
      await saveList(
        conn.db,
        admin,
        body('diaspora.faq', [added('diaspora.faq', { question: l('Q?'), answer: l('') })]),
      ),
      400,
      'invalid',
    );
    // As it was.
    await conn.db.delete(t.faqs).where(eq(t.faqs.pageKey, 'diaspora'));
    await conn.db.insert(t.faqs).values(original);
  });
});

describe('the media library', () => {
  it('lists the website’s photos, newest first, each with where it is used', async () => {
    const screen = await loadWebsite(conn.db, admin);
    const lib = await loadMediaLibrary(conn.db, admin);
    expect(lib.canEdit).toBe(true);
    expect((await loadMediaLibrary(conn.db, await crmUser('viewer'))).canEdit).toBe(false);
    expect(lib.items.length).toBeGreaterThan(20);
    const usesOf = (id: string) => lib.items.find((m) => m.id === id)!.uses.map((u) => u.label);
    // A page's photo place, by its page, part and name.
    expect(usesOf(screen.photos['hero.image']!.id)).toContain('Home › Hero (top of the page) · Main photo');
    expect(usesOf(screen.photos['walk.scene2']!.id)).toContain('Home › Walk-through · Scene 02 · Enter');
    // A card's photo (a card group), by its card.
    expect(usesOf(screen.lists['diaspora.paths'][0]!.photos.image!.id)).toContain(
      'Diaspora & Investment › Investment paths · A home for family',
    );
    // A photo used in several places lists them all, once each.
    const advisors = lib.items.find((m) => m.name === 'gs-advisors.jpg')!;
    expect(advisors.uses.map((u) => u.label)).toEqual(
      expect.arrayContaining([
        'Diaspora & Investment › Book a consultation · Advisors photo',
        'About us › Hero · Cover photo',
      ]),
    );
    expect(new Set(advisors.uses.map((u) => u.label)).size).toBe(advisors.uses.length);
    // Homes, projects and articles: named, with the screen that manages them.
    const all = lib.items.flatMap((m) => m.uses);
    expect(
      all.some((u) => /^Listing › GS-P-\d+$/.test(u.label) && /^\/admin\/listings\?listing=GS-P-/.test(u.href)),
    ).toBe(true);
    expect(all.some((u) => u.label.startsWith('Project › ') && u.href === '/admin/projects')).toBe(true);
    expect(all.some((u) => u.label.startsWith('Article › ') && u.href === '/admin/content')).toBe(true);
    for (const u of all) expect(u.href).toMatch(/^\/admin\//);
    // The same in the page editor's picker, as labels.
    expect(screen.library.find((m) => m.id === screen.photos['hero.image']!.id)!.uses).toContain(
      'Home › Hero (top of the page) · Main photo',
    );
    // A photo nobody uses says so (an upload not yet chosen anywhere).
    const fresh = ok(await uploadHomePhoto(conn.db, admin, await jpeg(), 'A photo for later'));
    const after = await loadMediaLibrary(conn.db, admin);
    expect(after.items[0]).toMatchObject({ id: fresh.photo!.id, alt: 'A photo for later', uses: [] });
    // An added part's photo names the part.
    ok(
      await saveLayout(conn.db, admin, {
        page: 'about',
        added: [
          {
            key: 'x-0000eeee',
            type: 'photo',
            after: 'story',
            copy: {
              en: { kicker: '', title: 'Our show home', text: '', button: '' },
              am: { kicker: '', title: '', text: '', button: '' },
            },
            href: '',
            image: fresh.photo!.id,
            visible: true,
          },
        ],
      }),
    );
    expect((await mediaUses(conn.db)).get(fresh.photo!.id)).toEqual([
      { label: 'About us › added part “Our show home”', href: '/admin/website' },
    ]);
    ok(await saveLayout(conn.db, admin, { page: 'about', removed: ['x-0000eeee'] }));
    expect((await mediaUses(conn.db)).get(fresh.photo!.id)).toBeUndefined();
  });

  it('changes a photo’s description, audited, and refreshes the website; other roles and empty text are refused', async () => {
    const lib = await loadMediaLibrary(conn.db, admin);
    const photo = lib.items.find((m) => m.name === 'gs-keys.jpg')!;
    refused(await saveMediaAlt(conn.db, await crmUser('sales_manager'), { id: photo.id, alt: 'Keys' }), 403);
    refused(await saveMediaAlt(conn.db, admin, { id: photo.id, alt: '  ' }), 400, 'invalid');
    refused(await saveMediaAlt(conn.db, admin, { id: photo.id, alt: 'x'.repeat(201) }), 400, 'invalid');
    refused(await saveMediaAlt(conn.db, admin, { id: '00000000-0000-4000-8000-000000000000', alt: 'Keys' }), 400);
    expect(ok(await saveMediaAlt(conn.db, admin, { id: photo.id, alt: photo.alt })).unchanged).toBe(true);
    refreshed.length = 0;
    const editor = await crmUser('content_editor');
    const r = ok(await saveMediaAlt(conn.db, editor, { id: photo.id, alt: ' Keys handed over at the door ' }));
    expect(r.message).toBe('Saved: the website uses this description for the photo.');
    expect(refreshed).toEqual([['pages', 'layout', 'listings', 'projects', 'articles', 'menu', 'settings']]);
    const [row] = await conn.db.select({ alt: t.media.alt }).from(t.media).where(eq(t.media.id, photo.id));
    expect(row!.alt).toMatchObject({ en: 'Keys handed over at the door' });
    const event = await lastAudit('media.described');
    expect(event).toMatchObject({ userId: editor.actor.id, entity: 'media', entityId: photo.id });
    expect(event!.before).toEqual({ alt: photo.alt });
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining(['Photo · Described gs-keys.jpg: “Keys handed over at the door”']),
    );
    ok(await saveMediaAlt(conn.db, admin, { id: photo.id, alt: photo.alt }));
  });
});
