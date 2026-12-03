// Phase 0 "done when" (docs/plan.md §5): the seed loads cleanly and the database enforces the rules that protect the
// single source of truth. Runs against DATABASE_URL_TEST, which it drops and rebuilds.
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { ROOT } from '../../scripts/lib/env';
import { LISTING_UNITS } from '../../scripts/seed-mappings';
import { seed } from '../../scripts/seed';
import * as t from '../../src/server/db/schema';

const sample = <T>(file: string): T =>
  JSON.parse(readFileSync(join(ROOT, 'docs', 'design-handoff', 'data', file), 'utf8')) as T;

/** The MySQL error code behind a rejected query (Drizzle wraps the driver error). */
async function mysqlError(query: Promise<unknown>): Promise<string> {
  try {
    await query;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code ?? 'UNKNOWN';
  }
  return 'NO_ERROR';
}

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

describe('seed', () => {
  it('loads the sample content', async () => {
    const n = async (table: Parameters<typeof conn.db.$count>[0]) => conn.db.$count(table);
    expect(await n(t.projects)).toBe(13);
    expect(await n(t.listings)).toBe(18);
    expect(await n(t.floorPlans)).toBe(13);
    expect(await n(t.articles)).toBe(16);
    // The 12 inbox leads, the earlier record GS-000128 duplicates, the 3 reservation holders named in CrmInventory and
    // the customer profile's GS-000123 (CrmLead).
    const leadIds = (await conn.db.select({ id: t.leads.id }).from(t.leads)).map((l) => l.id);
    const inbox = sample<{ leads: { id: string }[] }>('leads.sample.json').leads.map((l) => l.id);
    expect(inbox).toHaveLength(12);
    expect(leadIds).toEqual(
      expect.arrayContaining([...inbox, 'GS-000098', 'GS-000117', 'GS-000112', 'GS-000101', 'GS-000123']),
    );
    expect(leadIds).toHaveLength(17);
    const [dup] = await conn.db
      .select({ duplicateOf: t.leads.duplicateOf })
      .from(t.leads)
      .where(eq(t.leads.id, 'GS-000128'));
    expect(dup!.duplicateOf).toBe('GS-000098');
  });

  it('resolves every listing to a unit with the sample status', async () => {
    const listings = sample<{ listings: { id: string; status: string }[] }>('listings.json').listings;
    const rows = await conn.db
      .select({ id: t.listings.id, status: t.units.status, projectId: t.units.projectId })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId));
    expect(rows).toHaveLength(listings.length);
    for (const l of listings) {
      const row = rows.find((r) => r.id === l.id);
      expect(row, l.id).toBeDefined();
      expect(row!.status, l.id).toBe(l.status);
      expect(row!.projectId, l.id).toBe(LISTING_UNITS[l.id]!.project);
    }
  });

  it('computes availability equal to the sample for every unit type', async () => {
    const projects = sample<{
      projects: { id: string; unitTypes: { label: string; totalUnits: number; availableUnits: number }[] }[];
    }>('projects.json').projects;
    const rows = await conn.db
      .select({
        projectId: t.unitTypes.projectId,
        label: t.unitTypes.label,
        total: t.unitTypeAvailability.total,
        available: t.unitTypeAvailability.available,
      })
      .from(t.unitTypeAvailability)
      .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.unitTypeAvailability.unitTypeId));
    const expected = projects.flatMap((p) =>
      p.unitTypes.map((u) => ({ projectId: p.id, label: u.label, total: u.totalUnits, available: u.availableUnits })),
    );
    expect(rows.map((r) => ({ ...r, total: Number(r.total), available: Number(r.available) }))).toEqual(
      expect.arrayContaining(expected),
    );
    expect(rows).toHaveLength(expected.length);
  });

  it('keeps every reserved unit under exactly one active reservation', async () => {
    const reserved = await conn.db.select({ id: t.units.id }).from(t.units).where(eq(t.units.status, 'reserved'));
    const active = await conn.db
      .select({ unitId: t.reservations.unitId })
      .from(t.reservations)
      .where(eq(t.reservations.status, 'active'));
    expect(active.map((r) => r.unitId).sort()).toEqual(reserved.map((u) => u.id).sort());
  });

  it('stores Amharic text', async () => {
    const am = 'ከፍ ብለው ይኑሩ። በእርግጠኝነት ባለቤት ይሁኑ።';
    await conn.db
      .update(t.projects)
      .set({ tagline: { en: 'x', am } })
      .where(eq(t.projects.id, 'bole'));
    const [row] = await conn.db
      .select({ tagline: t.projects.tagline })
      .from(t.projects)
      .where(eq(t.projects.id, 'bole'));
    expect(row!.tagline?.am).toBe(am);
  });

  it('seeds the menu with routes, icons, photo cards and Amharic labels', async () => {
    const menu = await conn.db.select().from(t.menuItems).orderBy(t.menuItems.sort);
    expect(menu.map((m) => [m.label.en, m.label.am, m.href])).toEqual([
      ['Properties', 'ንብረቶች', '/properties'],
      ['Projects', 'ፕሮጀክቶች', '/projects'],
      ['Diaspora & Investment', 'ዳያስፖራ እና ኢንቨስትመንት', '/diaspora'],
      ['Insights', 'ግንዛቤዎች', '/insights'],
      ['About', 'ስለ እኛ', '/about'],
      ['Contact', 'ያግኙን', '/#contact'],
    ]);
    expect(menu.find((m) => m.label.en === 'About')!.drawerLabel).toEqual({ en: 'About us' });
    const links = menu.flatMap((m) => m.columns ?? []).flatMap((c) => c.links);
    expect(links).toHaveLength(32);
    for (const link of links) {
      expect(link.icon, link.label).toBeTruthy();
      expect(link.href, link.label).toMatch(/^\/[^|]*$/);
    }
    expect(links.find((l) => l.label === 'Villas')!.href).toBe('/properties?type=villa');
    expect(links.find((l) => l.label === 'Sarbet Heights')!.href).toBe('/projects/sarbet-heights');
    expect(links.find((l) => l.label === 'Virtual walk-through')!.href).toBe('/#walk');
    const cards = menu.flatMap((m) => (m.featureCard ? [m.featureCard] : []));
    expect(cards.map((c) => [c.href, c.objectPosition])).toEqual([
      ['/properties', 'center'],
      ['/projects/summit-park-residences', 'center'],
      ['/insights/addis-ababa-homes-market-q3-2026-review', 'center 30%'],
      ['/projects#record', 'center'],
    ]);
    for (const c of cards) {
      expect(c.cta).toMatch(/→$/);
      const [image] = await conn.db.select().from(t.media).where(eq(t.media.id, c.imageMediaId!));
      expect(image?.url).toMatch(/^\/media\/sample\/gs-.+\.jpg$/);
    }
    const [quick] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'nav.phone_quick_links'));
    expect(quick!.content).toEqual([
      { label: 'Villas', href: '/properties?type=villa' },
      { label: 'Apartments', href: '/properties?type=apartment' },
      { label: 'Under construction', href: '/projects?status=under-construction' },
      { label: 'Coming soon', href: '/projects?status=coming-soon' },
      { label: 'Virtual walk-through', href: '/#walk' },
      { label: 'Press releases', href: '/insights?category=press' },
    ]);
  });
});

describe('seed: Home (Main.dc.html)', () => {
  it('features the design’s six homes, in its order, with their unit status', async () => {
    const rows = await conn.db
      .select({
        id: t.listings.id,
        projectLabel: t.listings.projectLabel,
        handoverLabel: t.listings.handoverLabel,
        status: t.units.status,
      })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .where(and(eq(t.listings.published, true), eq(t.listings.featuredOnHome, true)))
      .orderBy(asc(t.listings.homeSort));
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      ['GS-P-0142', 'available'],
      ['GS-P-0301', 'reserved'],
      ['GS-P-0207', 'available'],
      ['GS-P-0501', 'available'],
      ['GS-P-0401', 'sold'],
      ['GS-P-0151', 'available'],
    ]);
    // The penthouse is named and handed over on its own (listings.json `project`, `completion`).
    expect(rows.find((r) => r.id === 'GS-P-0151')).toMatchObject({
      projectLabel: 'Bole Sky Penthouse',
      handoverLabel: 'Q1 2027',
    });
    expect(rows.filter((r) => r.projectLabel || r.handoverLabel).map((r) => r.id)).toEqual(['GS-P-0151']);
  });

  it('stores Home’s section photos as media and its delivered projects', async () => {
    const sections = await conn.db
      .select()
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'home'))
      .orderBy(asc(t.pageSections.sort));
    expect(sections.map((s) => s.key)).toEqual(['hero', 'walk', 'band', 'delivered', 'contact']);
    const content = (key: string) => sections.find((s) => s.key === key)!.content as Record<string, unknown>;
    expect(content('delivered')).toEqual({ projectIds: ['ayattown', 'cmcvilla', 'bole'] });
    const scenes = content('walk').scenes as string[];
    const media = await conn.db.select().from(t.media).where(inArray(t.media.id, scenes));
    // The first scene and the hero are the owner's real renders (docs/real-media.md); the others stay samples.
    expect(scenes.map((id) => media.find((m) => m.id === id)?.url)).toEqual([
      '/media/real/towers-kit-curved-podium.webp',
      '/media/sample/gs-enter.jpg',
      '/media/sample/gs-gather.jpg',
      '/media/sample/gs-rest.jpg',
    ]);
    const [hero] = await conn.db
      .select()
      .from(t.media)
      .where(eq(t.media.id, content('hero').image as string));
    expect(hero).toMatchObject({
      url: '/media/real/towers-sunset.webp',
      alt: { en: 'The twin residential towers at sunset (render)' },
      approvedForWeb: true,
    });
  });

  it('puts the real renders on Summit Park and keeps the completed works off the website', async () => {
    const [summit] = await conn.db
      .select({ url: t.media.url })
      .from(t.projects)
      .innerJoin(t.media, eq(t.media.id, t.projects.coverMediaId))
      .where(eq(t.projects.id, 'summit'));
    expect(summit).toEqual({ url: '/media/real/towers-sunset.webp' });
    const gallery = await conn.db
      .select({ url: t.media.url, alt: t.media.alt, projectId: t.media.projectId })
      .from(t.projectImages)
      .innerJoin(t.media, eq(t.media.id, t.projectImages.mediaId))
      .where(eq(t.projectImages.projectId, 'summit'))
      .orderBy(asc(t.projectImages.sort));
    expect(gallery[0]!.url).toBe('/media/real/towers-sunset.webp');
    expect(gallery.every((g) => g.url.startsWith('/media/real/') && g.projectId === 'summit')).toBe(true);
    expect(gallery.find((g) => g.url.endsWith('/plan-a01.webp'))?.alt).toEqual({
      en: 'Floor plan, unit A01, 140.4 m²',
    });
    const completed = await conn.db
      .select({ web: t.media.approvedForWeb, projectId: t.media.projectId })
      .from(t.media)
      .where(sql`json_contains(${t.media.tags}, '"completed-work"')`);
    expect(completed.length).toBe(10);
    expect(completed.every((m) => !m.web && m.projectId === null)).toBe(true);
  });
});

describe('seed: Properties (Properties.dc.html)', () => {
  it('stores the type labels and payment-plan flags the cards show', async () => {
    const rows = await conn.db
      .select({
        id: t.listings.id,
        typeLabel: t.listings.typeLabel,
        plan: t.listings.paymentPlanAvailable,
        map: t.listings.mapPosition,
      })
      .from(t.listings)
      .orderBy(asc(t.listings.id));
    // Only the 4 bed duplex is not called by its category ("Apartment").
    expect(rows.filter((r) => r.typeLabel).map((r) => [r.id, r.typeLabel])).toEqual([['GS-P-0150', 'Duplex']]);
    // Cash or bank finance: the sold Ayat home, the Kazanchis office floor and the Bole Sky shop.
    expect(rows.filter((r) => !r.plan).map((r) => r.id)).toEqual(['GS-P-0401', 'GS-P-0501', 'GS-P-0601']);
    expect(rows.find((r) => r.id === 'GS-P-0142')!.map).toEqual({ xPercent: 62, yPercent: 52 });
  });

  it('stores the search hero photo as a page section', async () => {
    const [section] = await conn.db
      .select()
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, 'properties'), eq(t.pageSections.key, 'hero')));
    const [photo] = await conn.db
      .select()
      .from(t.media)
      .where(eq(t.media.id, (section!.content as { image: string }).image));
    expect(photo).toMatchObject({ url: '/media/sample/gs-arrive.jpg' });
  });

  it('stores what the property page of GS-P-0142 shows beyond the sample JSON (Property.dc.html)', async () => {
    const [listing] = await conn.db
      .select({ overview: t.listings.overview, parking: t.listings.parking, building: t.units.building })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .where(eq(t.listings.id, 'GS-P-0142'));
    expect(listing!.overview?.en).toMatch(/^A bright corner home on the upper floors of Tower B/);
    expect(listing).toMatchObject({ parking: '1 space', building: 'Tower B' });

    const photos = await conn.db
      .select({ url: t.media.url, caption: t.listingImages.caption, position: t.listingImages.objectPosition })
      .from(t.listingImages)
      .innerJoin(t.media, eq(t.media.id, t.listingImages.mediaId))
      .where(eq(t.listingImages.listingId, 'GS-P-0142'))
      .orderBy(asc(t.listingImages.sort));
    expect(photos.map((p) => [p.caption?.en, p.position])).toEqual([
      ['Tower exterior', 'center 38%'],
      ['Living room', null],
      ['Kitchen', null],
      ['Master bedroom', null],
      ['Bathroom', null],
    ]);

    const [bole] = await conn.db.select().from(t.projects).where(eq(t.projects.id, 'bole'));
    expect(bole!.brochureTitle).toBe('Bole Sky brochure · 2027');
    expect(bole!.amenityDetails?.map((a) => a.label.en)).toHaveLength(8);
    expect(bole!.location?.near?.en).toBe('near Edna Mall');
    expect(bole!.location?.map?.places.map((p) => p.name.en)).toEqual([
      'Bole Intl. Airport',
      'Edna Mall',
      'Meskel Square',
      'International schools',
    ]);
    // Only the design's own listing and project carry these.
    const others = await conn.db
      .select({ id: t.projects.id })
      .from(t.projects)
      .where(sql`${t.projects.location} is not null or ${t.projects.amenityDetails} is not null`);
    expect(others.map((r) => r.id)).toEqual(['bole']);
  });

  it('derives a listing’s parking from its project’s per-home allowance only', async () => {
    const rows = await conn.db
      .select({ id: t.listings.id, parking: t.listings.parking })
      .from(t.listings)
      .orderBy(asc(t.listings.id));
    const parking = Object.fromEntries(rows.map((r) => [r.id, r.parking]));
    expect(parking).toMatchObject({
      'GS-P-0142': '1 space', // the design
      'GS-P-0143': null, // Bole Sky: "210 spaces" in all
      'GS-P-0207': null, // Sarbet Heights: "1 per 2 homes"
      'GS-P-0301': 'Double garage',
      'GS-P-0310': '2 spaces', // "2 per home"
      'GS-P-0801': '1 space', // "1 per home"
    });
  });
});

describe('seed: Projects (Projects.dc.html)', () => {
  it('stores the launch spotlight: launch date, copy, early-bird and the sign-ups before the CRM', async () => {
    const rows = await conn.db
      .select({
        id: t.projects.id,
        launchAt: t.projects.launchAt,
        launch: t.projects.launch,
        spot: t.projects.spotlight,
      })
      .from(t.projects)
      .where(sql`${t.projects.launch} is not null or ${t.projects.launchAt} is not null or ${t.projects.spotlight}`);
    expect(rows.map((r) => r.id)).toEqual(['summit']);
    const [summit] = rows;
    expect(summit!.spot).toBe(true);
    expect(summit!.launchAt?.toISOString()).toBe('2027-01-20T00:00:00.000Z');
    expect(summit!.launch).toEqual({
      pitch: {
        en:
          "160 homes around a two-acre private park with a residents' pool club. Launch-list members choose floors " +
          'and views first, pay early-bird prices and reserve with 10% down.',
      },
      // No imageAlt: the spotlight's photo is the real cover (a render), described by its own alt text.
      earlyBirdPercent: 7,
      // projects.json's 312 includes the sample's own launch-list lead (GS-000132), seeded on Summit as a lead.
      signupsBeforeCrm: 311,
    });
    const [liya] = await conn.db
      .select({ projectId: t.leads.projectId, form: t.leads.captureForm })
      .from(t.leads)
      .where(eq(t.leads.id, 'GS-000132'));
    expect(liya).toEqual({ projectId: 'summit', form: 'launch_list' });
  });

  it('stores the hero photo as a page section', async () => {
    const [section] = await conn.db
      .select()
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, 'projects'), eq(t.pageSections.key, 'hero')));
    const [photo] = await conn.db
      .select()
      .from(t.media)
      .where(eq(t.media.id, (section!.content as { image: string }).image));
    expect(photo).toMatchObject({ url: '/media/sample/gs-glass.jpg' });
  });
});

describe('seed: project page (Projects.dc.html project view)', () => {
  it('stores the seven milestones with the lines the Construction tab shows under them', async () => {
    const rows = await conn.db
      .select({
        label: t.projectMilestones.label,
        description: t.projectMilestones.description,
        status: t.projectMilestones.status,
        date: t.projectMilestones.dateLabel,
      })
      .from(t.projectMilestones)
      .where(eq(t.projectMilestones.projectId, 'sarbet'))
      .orderBy(asc(t.projectMilestones.sort));
    expect(rows.map((r) => [r.label.en, r.description?.en, r.status, r.date])).toEqual([
      ['Land & title secured', 'Title deed registered to Galaxy Star', 'done', 'Mar 2024'],
      ['Permits approved', 'Building permit and approved drawings', 'done', 'Nov 2024'],
      ['Foundations', 'Excavation, piling and basement', 'done', 'Jun 2025'],
      ['Structure', 'Frame and floor slabs', 'in_progress', 'Floor 7 of 12'],
      ['Facade & roofing', 'Envelope, windows and waterproofing', 'planned', 'Q1 2027'],
      ['Finishes & services', 'Lifts, MEP, interiors and landscaping', 'planned', 'Q2 2027'],
      ['Handover', 'Keys, title transfer and snag list', 'planned', 'Q3 2027'],
    ]);
    const missing = await conn.db.$count(t.projectMilestones, sql`${t.projectMilestones.description} is null`);
    expect(missing).toBe(0);
  });

  it('stores site updates: projects.json’s, and the design’s three for each delivered project', async () => {
    const updates = async (projectId: string) =>
      (
        await conn.db
          .select({ on: t.siteUpdates.publishedOn, label: t.siteUpdates.dateLabel, text: t.siteUpdates.text })
          .from(t.siteUpdates)
          .where(eq(t.siteUpdates.projectId, projectId))
          .orderBy(sql`${t.siteUpdates.publishedOn} desc`, asc(t.siteUpdates.id))
      ).map((u) => [u.on, u.label, u.text.en]);
    expect(await updates('sarbet')).toEqual([
      ['2026-10-01', null, 'Floor 7 slab poured. Block work under way on floors 3–5.'],
      ['2026-08-01', null, 'Floor 5 and 6 slabs complete. Lift shafts rising.'],
      ['2026-06-01', null, 'Show apartment opened at the sales gallery.'],
    ]);
    // Bole Sky Residences: handed over in Jun 2025 with 144 homes; milestones 5 and 6 dated 2024 and 2025.
    expect(await updates('bole')).toEqual([
      ['2025-06-01', null, 'Keys handed over to 144 owners and title transfers completed.'],
      ['2025-01-01', '2025', 'Final inspection passed and occupancy certificate issued.'],
      ['2024-01-01', '2024', 'Facade, lifts and landscaping completed.'],
    ]);
    // Every project has updates: 5 under construction or coming soon with their own, 8 delivered with the design's.
    const perProject = await conn.db
      .select({ projectId: t.siteUpdates.projectId, n: sql<number>`count(*)` })
      .from(t.siteUpdates)
      .groupBy(t.siteUpdates.projectId);
    expect(perProject).toHaveLength(13);
    expect(perProject.every((r) => Number(r.n) === 3)).toBe(true);
  });
});

describe('seed: Diaspora (Diaspora.dc.html)', () => {
  const sections = () =>
    conn.db
      .select()
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'diaspora'))
      .orderBy(asc(t.pageSections.sort));
  const photoUrl = async (id: unknown) =>
    (
      await conn.db
        .select({ url: t.media.url })
        .from(t.media)
        .where(eq(t.media.id, id as string))
    )[0]?.url;

  it('stores the page’s sections, with their photos as media and the checklist link as a route', async () => {
    const rows = await sections();
    expect(rows.map((s) => [s.key, s.kind])).toEqual([
      ['hero', 'manual'],
      ['journey', 'manual'],
      ['book', 'form'],
      ['handover', 'manual'],
      ['paths', 'manual'],
      ['faq', 'collection'],
    ]);
    const content = (key: string) => rows.find((s) => s.key === key)!.content as Record<string, unknown>;
    expect(await photoUrl(content('hero').image)).toBe('/media/sample/gs-house-dusk.jpg');
    expect(await photoUrl(content('book').image)).toBe('/media/sample/gs-advisors.jpg');
    expect(await photoUrl(content('handover').image)).toBe('/media/sample/gs-keys.jpg');
    const paths = content('paths').items as { image: string; href: string; title: { en: string } }[];
    expect(await Promise.all(paths.map((p) => photoUrl(p.image)))).toEqual([
      '/media/sample/gs-white-house.jpg',
      '/media/sample/gs-tower.jpg',
      '/media/sample/gs-glass.jpg',
    ]);
    expect(paths.map((p) => p.href)).toEqual([
      '/properties?completion=ready',
      '/properties?completion=off-plan',
      '/properties?purpose=commercial',
    ]);
    expect(content('faq')).toEqual({
      checklistHref: '/insights/buying-from-abroad-the-diaspora-checklist-step-by-step',
    });
    const [checklist] = await conn.db
      .select({ title: t.articles.title })
      .from(t.articles)
      .where(eq(t.articles.slug, 'buying-from-abroad-the-diaspora-checklist-step-by-step'));
    expect(checklist?.title.en).toBe('Buying from abroad: the diaspora checklist, step by step');
  });

  it('stores the six journey steps and the booker’s cities, slots and call days', async () => {
    const rows = await sections();
    const journey = rows.find((s) => s.key === 'journey')!.content as {
      steps: { title: { en: string }; receive: { en: string }[] }[];
    };
    expect(journey.steps.map((s) => s.title.en)).toEqual([
      'Discover & shortlist',
      'Virtual consultation',
      'Live video site visit',
      'Reserve',
      'Verification & contract',
      'Payment & handover',
    ]);
    expect(journey.steps.every((s) => s.receive.length === 3)).toBe(true);
    const book = rows.find((s) => s.key === 'book')!.content as {
      zones: { city: string; timeZone: string }[];
      slots: string[];
      callDays: string[];
      daysShown: number;
    };
    expect(book.zones.map((z) => `${z.city} ${z.timeZone}`)).toEqual([
      'Washington DC America/New_York',
      'Toronto America/Toronto',
      'London Europe/London',
      'Frankfurt Europe/Berlin',
      'Stockholm Europe/Stockholm',
      'Dubai Asia/Dubai',
      'Addis Ababa Africa/Addis_Ababa',
    ]);
    expect(book.slots).toEqual(['09:00', '11:00', '14:00', '16:00', '18:00', '20:00']);
    expect(book.callDays).toEqual(['mon', 'tue', 'wed', 'thu', 'sat']);
    expect(book.daysShown).toBe(5);
  });

  it('stores the FAQ in the design’s order', async () => {
    const faqs = await conn.db.select().from(t.faqs).where(eq(t.faqs.pageKey, 'diaspora')).orderBy(asc(t.faqs.sort));
    expect(faqs.map((f) => f.question.en)).toEqual([
      'Can I buy if I hold foreign citizenship?',
      'How do I pay from abroad?',
      'Can someone sign on my behalf?',
      'How do I know the title is genuine?',
      'What if I cannot visit before handover?',
    ]);
    expect(faqs.every((f) => f.visible && f.answer.en.length > 80)).toBe(true);
  });
});

describe('seed: Insights (Insights.dc.html)', () => {
  it('stores the published articles with their bylines, the featured report and their times read', async () => {
    const rows = await conn.db
      .select({
        id: t.articles.id,
        category: t.articles.category,
        status: t.articles.status,
        author: t.articles.author,
        featured: t.articles.featured,
      })
      .from(t.articles)
      .where(eq(t.articles.status, 'published'))
      .orderBy(asc(t.articles.id));
    expect(rows).toHaveLength(13);
    expect(rows.filter((a) => a.featured).map((a) => a.id)).toEqual(['a01']);
    const byline = Object.fromEntries(rows.map((a) => [a.id, a.author]));
    expect(byline).toMatchObject({
      a01: 'Galaxy Star Research',
      g02: 'Galaxy Star Research',
      d01: 'Galaxy Star Research',
      n01: 'Galaxy Star Projects team',
      p01: 'Galaxy Star Communications',
    });
    const views = await conn.db
      .select({ id: t.contentStatsDaily.entityId, views: sql<string>`sum(${t.contentStatsDaily.views})` })
      .from(t.contentStatsDaily)
      .where(eq(t.contentStatsDaily.entityType, 'article'))
      .groupBy(t.contentStatsDaily.entityId);
    const published = sample<{ articles: { id: string; views: number }[] }>('articles.json').articles;
    expect(Object.fromEntries(views.map((v) => [v.id, Number(v.views)]))).toEqual(
      Object.fromEntries(published.map((a) => [a.id, a.views])),
    );
  });

  it('stores every article body as the design wrote it: CTA destinations as routes, image blocks as media', async () => {
    const rows = await conn.db
      .select({ id: t.articles.id, slug: t.articles.slug, body: t.articles.body })
      .from(t.articles)
      .where(inArray(t.articles.id, ['a01', 'g01', 'p01']))
      .orderBy(asc(t.articles.id));
    const body = Object.fromEntries(rows.map((a) => [a.id, a.body.en]));
    expect(rows.find((a) => a.id === 'a01')?.slug).toBe('addis-ababa-homes-market-q3-2026-review');
    // a01 (Insights.dc.html A[0]): lead, key figures (placeholders), headings, paragraphs, an in-article CTA, a list.
    expect(body.a01!.map((b) => b.type)).toEqual([
      'lead',
      'key_figures',
      'heading',
      'paragraph',
      'heading',
      'paragraph',
      'cta',
      'heading',
      'list',
      'paragraph',
    ]);
    expect(body.a01![1]).toEqual({
      type: 'key_figures',
      items: [
        { value: '[00]%', label: 'Change in website enquiries vs Q2' },
        { value: '[00] days', label: 'Average time from first enquiry to reservation' },
        { value: '[00]%', label: 'Share of enquiries from the diaspora' },
      ],
    });
    // `projs|#s-uc` → the Projects list's status tab.
    expect(body.a01![6]).toEqual({
      type: 'cta',
      text: 'Comparing off-plan projects?',
      href: '/projects?status=under-construction',
      button: 'See projects under construction',
    });
    expect(body.p01!.find((b) => b.type === 'cta')).toMatchObject({ href: '/projects/summit-park-residences' });
    expect(body.p01!.find((b) => b.type === 'quote')).toMatchObject({
      text: '“Families told us they want green space they can walk to. Summit Park is built around it.” — [Spokesperson name], [Title], Galaxy Star',
    });
    const image = body.g01!.find((b) => b.type === 'image');
    expect(image).toMatchObject({ caption: 'A finished living room at a ready-to-move Galaxy Star home.' });
    const [photo] = await conn.db
      .select({ url: t.media.url })
      .from(t.media)
      .where(eq(t.media.id, (image as { mediaId: string }).mediaId));
    expect(photo?.url).toBe('/media/sample/gs-enter.jpg');
  });

  it('stores the hero photo, the press boilerplate and the media contact (placeholders) as page sections', async () => {
    const rows = await conn.db
      .select()
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'insights'))
      .orderBy(asc(t.pageSections.sort));
    expect(rows.map((s) => s.key)).toEqual(['hero', 'press']);
    const [photo] = await conn.db
      .select({ url: t.media.url })
      .from(t.media)
      .where(eq(t.media.id, (rows[0]!.content as { image: string }).image));
    expect(photo?.url).toBe('/media/sample/gs-docs.jpg');
    expect(rows[1]!.content).toEqual({
      boilerplate: { en: 'Galaxy Star Real Estate develops residential and commercial projects across Addis Ababa.' },
      mediaContact: {
        name: '[Name]',
        role: { en: 'Communications' },
        email: '[press@email-address]',
        phone: '+251 [00 000 0000]',
      },
    });
  });
});

describe('seed: About (About.dc.html)', () => {
  const setting = async (key: string) =>
    (await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, key)))[0]?.content;
  const photoUrl = async (id: unknown) =>
    (
      await conn.db
        .select({ url: t.media.url })
        .from(t.media)
        .where(eq(t.media.id, id as string))
    )[0]?.url;

  it('calculates the headline figures from the projects, except the founding year', async () => {
    expect(await setting('about.figures')).toEqual({
      auto: true,
      values: { founded: 2017, projectsDelivered: 8, homesHandedOver: 532, onTimeHandovers: '8 / 8' },
    });
  });

  it('stores the timeline with its photos as media and its links as routes', async () => {
    const years = (await setting('about.timeline')) as {
      year: string;
      label: { en: string };
      image: string;
      imageAlt: { en: string };
      stats: { value: { en: string }; label: { en: string } }[];
      href: string;
      linkLabel: { en: string };
    }[];
    expect(years.map((y) => `${y.year} ${y.label.en}`)).toEqual([
      '2017 Founded',
      '2019 First ground',
      '2021 First keys',
      '2022 Gerji',
      '2024 Offices',
      '2025 Record year',
      '2026 Four sites',
      '2027 Next',
    ]);
    expect(years.map((y) => y.href)).toEqual([
      '/about#process',
      '/projects/bole-atlas-residences',
      '/projects/bole-atlas-residences',
      '/projects/gerji-garden-apartments',
      '/projects/kazanchis-business-tower',
      '/projects?status=ready-to-move',
      '/projects?status=under-construction',
      '/projects/summit-park-residences',
    ]);
    expect(await Promise.all(years.map((y) => photoUrl(y.image)))).toEqual(
      ['docs', 'facade', 'lounge', 'gather', 'living-blue', 'tower', 'glass', 'hero'].map(
        (f) => `/media/sample/gs-${f}.jpg`,
      ),
    );
    expect(years[2]!.stats).toEqual([
      { value: { en: '56' }, label: { en: 'Homes delivered' } },
      { value: { en: 'Feb 2021' }, label: { en: 'Handed over on time' } },
    ]);
    expect(years[0]!.stats).toEqual([]);
    expect(years[7]!.linkLabel.en).toBe('Join the launch list');
  });

  it('stores the values with their icons, the leadership with name placeholders and the seven steps', async () => {
    const values = (await setting('about.values')) as { number: string; icon: string; title: { en: string } }[];
    expect(values.map((v) => `${v.number} ${v.title.en} ${v.icon}`)).toEqual([
      '01 Verified first shield-check',
      '02 Dates we keep calendar-check',
      '03 Built to last building',
      '04 Open books ledger',
    ]);
    const team = (await setting('about.leadership')) as { role: { en: string }; name: string }[];
    expect(team.map((l) => l.role.en)).toEqual([
      'Founder & Chief Executive',
      'Chief Operating Officer',
      'Head of Construction',
      'Head of Sales & Diaspora',
      'Head of Legal & Title',
      'Head of Customer Care',
    ]);
    expect(team.every((l) => l.name === '[Full name]')).toBe(true);
    const steps = (await setting('about.process')) as { title: { en: string } }[];
    expect(steps.map((s) => s.title.en)).toEqual([
      'Land & title',
      'Design & engineering',
      'Permits',
      'Construction',
      'Monthly reporting',
      'Quality inspection',
      'Handover & title',
    ]);
  });

  it('stores the hero and story photos, the story’s figure and the meeting days as page sections', async () => {
    const rows = await conn.db
      .select()
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'about'))
      .orderBy(asc(t.pageSections.sort));
    expect(rows.map((s) => [s.key, s.kind])).toEqual([
      ['hero', 'manual'],
      ['story', 'manual'],
      ['visit', 'form'],
    ]);
    const content = (key: string) => rows.find((s) => s.key === key)!.content as Record<string, unknown>;
    expect(await photoUrl(content('hero').image)).toBe('/media/sample/gs-advisors.jpg');
    expect(await photoUrl(content('story').image)).toBe('/media/sample/gs-keys.jpg');
    expect(content('story').imageAlt).toEqual({ en: 'House keys on a table' });
    expect(content('story').figure).toEqual({
      value: '100%',
      label: { en: 'of listed units title-verified before sale' },
    });
    expect(content('visit')).toEqual({ meetingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], daysShown: 6 });
  });

  it('stores the five open roles in the design’s order', async () => {
    const roles = await conn.db.select().from(t.jobRoles).orderBy(asc(t.jobRoles.sort));
    expect(roles.map((r) => [r.title, r.team, r.location, r.type, r.open])).toEqual([
      ['Sales advisor', 'Sales', 'Bole sales gallery', 'Full-time', true],
      ['Site engineer', 'Construction', 'Sarbet Heights site', 'Full-time', true],
      ['Diaspora relationship manager', 'Sales', 'Hybrid · Addis Ababa', 'Full-time', true],
      ['Digital marketing specialist', 'Marketing', 'Head office', 'Full-time', true],
      ['Quantity surveyor', 'Construction', 'Head office', 'Contract', true],
    ]);
  });
});

describe('database rules', () => {
  it('rejects a payment plan that does not total 100%', async () => {
    // gerji (sold out) has no payment plan in the sample.
    const code = await mysqlError(
      conn.db.insert(t.paymentPlans).values({
        projectId: 'gerji',
        downPaymentPercent: 30,
        duringConstructionPercent: 50,
        onHandoverPercent: 10,
        installments: 12,
        frequency: 'monthly',
      }),
    );
    expect(code).toBe('ER_CHECK_CONSTRAINT_VIOLATED');
  });

  it('rejects a second active reservation on one unit', async () => {
    const [existing] = await conn.db.select().from(t.reservations).where(eq(t.reservations.status, 'active')).limit(1);
    const code = await mysqlError(
      conn.db.insert(t.reservations).values({
        id: 'RS-9999',
        unitId: existing!.unitId,
        leadId: 'GS-000131',
        startsAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    );
    expect(code).toBe('ER_DUP_ENTRY');
  });

  it('allows a new reservation once the previous one is released', async () => {
    const [existing] = await conn.db.select().from(t.reservations).where(eq(t.reservations.status, 'active')).limit(1);
    await conn.db
      .transaction(async (tx) => {
        await tx.update(t.reservations).set({ status: 'released' }).where(eq(t.reservations.id, existing!.id));
        await tx.insert(t.reservations).values({
          id: 'RS-9998',
          unitId: existing!.unitId,
          leadId: existing!.leadId,
          startsAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        });
        tx.rollback();
      })
      .catch((e: Error) => {
        if (!/rollback/i.test(e.message)) throw e;
      });
  });

  it('rejects a lost lead without a reason', async () => {
    const code = await mysqlError(conn.db.update(t.leads).set({ stage: 'lost' }).where(eq(t.leads.id, 'GS-000131')));
    expect(code).toBe('ER_CHECK_CONSTRAINT_VIOLATED');
  });

  it('keeps the audit log append-only', async () => {
    await conn.db.insert(t.auditEvents).values({ action: 'test.event', entity: 'test', entityId: '1' });
    expect(await mysqlError(conn.db.update(t.auditEvents).set({ action: 'changed' }))).toBe('ER_SIGNAL_EXCEPTION');
    expect(await mysqlError(conn.db.delete(t.auditEvents))).toBe('ER_SIGNAL_EXCEPTION');
    expect(await conn.db.$count(t.auditEvents)).toBeGreaterThan(0);
  });
});
