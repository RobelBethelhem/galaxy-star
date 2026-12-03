// Sample data from docs/design-handoff/data/*.json (+ the explicit mappings in seed-mappings.ts).
// `pnpm db:reset` drops everything, migrates and runs this; `pnpm db:seed` runs it on a freshly migrated database.
// Refuses to run when APP_ENV=production. Everything it loads is SAMPLE data (HANDOFF §10).
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { classify } from '../src/lib/attribution/classify.ts';
import { mondayOf } from '../src/lib/crm/schedule.ts';
import { dayMonth, hhmm } from '../src/lib/crm/time.ts';
import { CAPTURE_FORM_KEYS, type CaptureFormKey } from '../src/lib/capture-forms.ts';
import { destinationToHref } from '../src/lib/destinations.ts';
import { CATEGORY_LABEL } from '../src/lib/site/listing-text.ts';
import { slugify } from '../src/lib/slug.ts';
import * as t from '../src/server/db/schema/index.ts';
import type { ArticleBlock, L10n, UnitStatus } from '../src/server/db/schema/index.ts';
import { connect, databaseUrl, type Connection } from './lib/db.ts';
import { ROOT, refuseInProduction } from './lib/env.ts';
import * as M from './seed-mappings.ts';
import { REAL_PROJECT_MEDIA, copyRealFile, readRealManifest, realMediaRow } from './media/real-media.ts';

const HANDOFF = join(ROOT, 'docs', 'design-handoff');
const data = <T>(file: string): T => JSON.parse(readFileSync(join(HANDOFF, 'data', file), 'utf8')) as T;
const en = (text: string): L10n => ({ en: text });
const etb = (millions: number | null | undefined) => (millions ? Math.round(millions * 1_000_000) : null);
const DAY = 86_400_000;

// ── Sample data shapes (only the fields the seed reads) ─────────────────────────
type JProject = {
  id: string;
  name: string;
  area: string;
  type: (typeof t.PROJECT_TYPES)[number];
  status: (typeof t.PROJECT_STATUSES)[number];
  progressPercent: number;
  handover: string;
  handoverSortKey: number;
  tagline: string;
  headline: string;
  description: string;
  highlights: string[];
  amenities: string[];
  parking: string;
  coverImage: string;
  gallery: string[];
  map: t.MapPosition;
  sortOrder: number;
  floors: number;
  floorsStructurallyComplete: number;
  unitTypes: {
    label: string;
    floorPlans: { label: string; floorPlanId: string }[];
    sizeM2: number;
    fromPriceEtbMillions: number;
    totalUnits: number;
    availableUnits: number;
  }[];
  paymentPlan: {
    downPaymentPercent: number;
    duringConstructionPercent: number;
    onHandoverPercent: number;
    installments: number;
    frequency: 'monthly' | 'quarterly';
  } | null;
  milestones: { label: string; status: 'done' | 'in_progress' | 'planned'; date: string }[];
  siteUpdates: { date: string; text: string; photos?: string[] }[];
  nearbyDriveMinutes: Record<string, number>;
  deliveryRecord: t.DeliveryRecord | null;
  crm: { launchListCount: number };
};
type JListing = {
  id: string;
  title: string;
  status: UnitStatus;
  priceEtbMillions: number;
  bedrooms: number;
  bathrooms: number;
  sizeM2: number;
  amenities: string[];
  coverImage: string;
  gallery: string[];
  coverObjectPosition: string;
  map: t.MapPosition;
  sortOrder: number;
  description: string;
  /** The building or collection name shown for the listing ("Bole Sky Penthouse"). */
  project: string;
  /** "Ready to move" or "Off-plan · Q1 2027". */
  completion: string;
  category: (typeof t.UNIT_CATEGORIES)[number];
  /** The type the Properties cards show ("Duplex" for the 4 bed duplex). */
  typeLabel: string;
  paymentPlanAvailable: boolean;
  crm: { views: number; saves: number; compares: number; featuredOnHome: boolean; published: boolean };
};
type JLead = {
  id: string;
  name: string;
  src: string;
  form: string;
  page: string;
  interest: string;
  ref: string;
  filters: string;
  compare: string;
  utm: string;
  ago: string;
  status: string;
  owner: string;
  where: string;
  lang: string;
  phone: string;
  /** "3 visits · 14 pages" */
  visits: string;
  journey: t.JourneyEvent[];
  /** "Same phone as GS-000098 Tewodros A. (2025 enquiry, Ayat Townhomes)." */
  dup?: string;
};
type JBlock = {
  type: string;
  text?: string;
  items?: unknown[];
  image?: string;
  caption?: string;
  page?: string;
  hash?: string;
  button?: string;
};
type JArticle = {
  id: string;
  category: (typeof t.ARTICLE_CATEGORIES)[number];
  status: (typeof t.ARTICLE_STATUSES)[number];
  date: string;
  readMinutes?: number;
  views?: number;
  coverImage: string;
  coverObjectPosition?: string;
  title: string;
  excerpt: string;
  body?: JBlock[];
  outline?: JBlock[];
  cta?: { button: string; target: string };
};
type JMenu = {
  label: string;
  kind: 'dropdown' | 'link';
  visible: boolean;
  featureCard: { image: string; kicker: string; title: string; to?: string } | null;
  columns: { title: string; links: { label: string; sub?: string; to: string }[] }[];
};

/** "4 min ago", "2 h ago", "yesterday", "3 days ago" → milliseconds. */
function parseAgo(ago: string): number {
  if (/^yesterday$/i.test(ago)) return DAY;
  if (/^just now$/i.test(ago)) return 0;
  const m = /^(\d+)\s*(min|mins|minutes?|h|hours?|d|days?|w|weeks?)\s+ago$/i.exec(ago.trim());
  if (!m) throw new Error(`Cannot parse lead age "${ago}"`);
  const n = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  if (unit.startsWith('m')) return n * 60_000;
  if (unit.startsWith('h')) return n * 3_600_000;
  if (unit.startsWith('d')) return n * DAY;
  return n * 7 * DAY;
}

/** "Toronto, Canada (GMT-5)" → { country: 'Canada', timeZone: 'GMT-5' }; "Addis Ababa" → Ethiopia. */
function parseWhere(where: string): { country: string | null; timeZone: string | null } {
  const tz = /\(([^)]+)\)/.exec(where)?.[1] ?? null;
  const place = where.replace(/\s*\([^)]*\)/, '');
  const parts = place.split(',').map((s) => s.trim());
  if (parts.length > 1) return { country: parts[parts.length - 1]!, timeZone: tz };
  return { country: /addis ababa/i.test(place) ? 'Ethiopia' : null, timeZone: tz };
}

function categoryFor(projectType: string, label: string): (typeof t.UNIT_CATEGORIES)[number] {
  if (/penthouse/i.test(label)) return 'penthouse';
  if (/studio/i.test(label)) return 'studio';
  if (/office/i.test(label)) return 'office';
  if (/retail|shop/i.test(label)) return 'retail';
  if (projectType === 'villas' || /villa/i.test(label)) return 'villa';
  if (projectType === 'townhouses' || /townhouse/i.test(label)) return 'townhouse';
  return 'apartment';
}

async function chunks<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

export type SeedSummary = Record<string, number>;

export async function seed(conn: Connection): Promise<SeedSummary> {
  refuseInProduction('load seed data');
  const now = new Date();
  const projectsJson = data<{ projects: JProject[] }>('projects.json').projects;
  const listingsJson = data<{ listings: JListing[] }>('listings.json').listings;
  const leadsJson = data<{ leads: JLead[] }>('leads.sample.json').leads;
  /** A sample lead's project: its listing's, else the project its interest or ref names in full. */
  const sampleProjectOf = (l: JLead): string | null => {
    const listingId = /GS-P-\d{4}/.exec(l.ref)?.[0];
    const fromListing = listingId ? M.LISTING_UNITS[listingId]?.project : undefined;
    if (fromListing) return fromListing;
    const text = `${l.interest} ${l.ref}`;
    const named = projectsJson.find((p) => text.includes(p.name))?.id;
    if (named) return named;
    // The launch-list sample (GS-000132, "Summit Park") names its project by ID only: CrmProjects lists it there.
    if (M.FORM_BY_LABEL[l.form] !== 'launch_list') return null;
    return projectsJson.find((p) => new RegExp(`\\bProject ${p.id}\\b`).test(l.ref))?.id ?? null;
  };
  const articlesJson = data<{ articles: JArticle[]; editorialQueue: JArticle[] }>('articles.json');
  const floorPlansJson = data<{ plans: Record<string, t.FloorPlanRoom[]> }>('floor-plans.json').plans;
  const nav = data<{ menu: JMenu[]; phoneQuickLinks: { label: string; to: string }[] }>('navigation.json');
  const company = data<{
    headlineFigures: Record<string, unknown>;
    timeline: {
      year: string;
      label: string;
      title: string;
      text: string;
      image: string;
      imageAlt: string;
      stats: { value: string; label: string }[];
      link: string;
      linkLabel: string;
    }[];
    values: { number: string; title: string; text: string }[];
    leadership: { role: string; name: string; responsibility: string }[];
    buildProcess: { title: string; text: string }[];
    openRoles: { title: string; team: string; location: string; type: string }[];
  }>('company.json');

  // Slugs first: destination codes (menu, article CTAs) link to them.
  const projectSlugs = new Map(projectsJson.map((p) => [p.id, slugify(p.name)]));
  const allArticles = [...articlesJson.articles, ...articlesJson.editorialQueue];
  const articleSlugs = new Map(allArticles.map((a) => [a.id, slugify(a.title)]));
  if (new Set(articleSlugs.values()).size !== articleSlugs.size) throw new Error('Duplicate article slugs');
  const lookups = {
    projectSlug: (id: string) => projectSlugs.get(id),
    articleSlug: (id: string) => articleSlugs.get(id),
  };
  const href = (code: string) => destinationToHref(code, lookups);

  // ── Media: copy the sample photos into MEDIA_ROOT/sample and register them ────
  const mediaRootEnv = process.env.MEDIA_ROOT ?? './storage/media';
  const mediaRoot = isAbsolute(mediaRootEnv) ? mediaRootEnv : resolve(ROOT, mediaRootEnv);
  mkdirSync(join(mediaRoot, 'sample'), { recursive: true });
  const mediaRows: (typeof t.media.$inferInsert)[] = [];
  const mediaId = new Map<string, string>();
  const imageRef = (ref: string) => {
    const file = ref.includes('/') ? ref.split('/').pop()! : `gs-${ref}.jpg`;
    const id = mediaId.get(file);
    if (!id) throw new Error(`Unknown sample image "${ref}"`);
    return id;
  };
  const imgDir = join(HANDOFF, 'assets', 'img');
  for (const file of readdirSync(imgDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()) {
    copyFileSync(join(imgDir, file), join(mediaRoot, 'sample', file));
    const meta = await sharp(join(imgDir, file)).metadata();
    const id = randomUUID();
    mediaId.set(file, id);
    mediaRows.push({
      id,
      url: `/media/sample/${file}`,
      pathname: `sample/${file}`,
      kind: 'image',
      mime: 'image/jpeg',
      width: meta.width ?? null,
      height: meta.height ?? null,
      bytes: statSync(join(imgDir, file)).size,
      folder: 'sample',
      tags: ['sample'],
      credit: 'Sample stock photo (docs/design-handoff/IMAGE-CREDITS.md)',
      alt: M.MEDIA_ALT[file] ? en(M.MEDIA_ALT[file]) : null,
      approvedForWeb: true,
    });
  }
  // The owner's real media (docs/real-media.md): data/media/real → MEDIA_ROOT/real, referred to as `real/<file>`.
  for (const r of readRealManifest()) {
    copyRealFile(r, mediaRoot);
    const id = randomUUID();
    mediaId.set(r.file, id);
    mediaRows.push(realMediaRow(r, id));
  }

  const counts: SeedSummary = {};
  await conn.db.transaction(async (tx) => {
    await tx.insert(t.media).values(mediaRows);
    counts.media = mediaRows.length;

    // ── Staff and teams (no passwords: no account rows) ──────────────────────────
    const userId = new Map(M.STAFF.map((s) => [s.key, randomUUID()]));
    await tx.insert(t.users).values(
      M.STAFF.map((s) => ({
        id: userId.get(s.key)!,
        name: s.name,
        email: s.email,
        role: s.role,
        emailVerified: false,
      })),
    );
    await tx.insert(t.teams).values(M.TEAMS.map(({ id, name, kind }) => ({ id, name, kind })));
    await tx
      .insert(t.teamMembers)
      .values(
        M.TEAMS.flatMap((team) => team.members.map((m, sort) => ({ teamId: team.id, userId: userId.get(m)!, sort }))),
      );
    const teamForProject = new Map<string, string>(
      M.TEAMS.flatMap((team) => team.projects.map((p) => [p, team.id] as const)),
    );
    counts.users = M.STAFF.length;

    // ── Floor plans ───────────────────────────────────────────────────────────────
    await tx.insert(t.floorPlans).values(
      Object.entries(floorPlansJson).map(([id, rooms]) => {
        const name = M.FLOOR_PLAN_NAMES[id];
        if (!name) throw new Error(`No name for floor plan "${id}" in seed-mappings.ts`);
        return { id, name, rooms };
      }),
    );
    counts.floorPlans = Object.keys(floorPlansJson).length;

    // ── Projects, plans, milestones, updates, unit types ─────────────────────────
    const unitTypeId = new Map<string, number>(); // `${project}|${label}` → id
    const unitTypeMeta = new Map<string, JProject['unitTypes'][number] & { projectType: string }>();
    // The sites the migration made from the areas the map knew: each sample project is at the one its area names.
    const siteOfArea = new Map((await tx.select().from(t.sites)).map((s) => [s.name.toLowerCase(), s.id]));
    for (const p of projectsJson) {
      // What the property page shows beyond projects.json (Property.dc.html; seed-mappings PROPERTY_PAGE).
      const page = M.PROPERTY_PAGE.projects[p.id];
      // The Projects page's launch spotlight (Projects.dc.html; seed-mappings PROJECT_LAUNCHES).
      const launch = M.PROJECT_LAUNCHES[p.id];
      // The owner's real renders instead of the sample cover and gallery (scripts/media/real-media.ts).
      const real = REAL_PROJECT_MEDIA[p.id];
      await tx.insert(t.projects).values({
        id: p.id,
        slug: projectSlugs.get(p.id)!,
        name: p.name,
        siteId: siteOfArea.get(p.area.trim().toLowerCase()) ?? null,
        area: p.area,
        type: p.type,
        status: p.status,
        progressPercent: p.progressPercent,
        floors: p.floors,
        floorsStructurallyComplete: p.floorsStructurallyComplete,
        handoverLabel: p.handover,
        handoverSort: p.handoverSortKey,
        tagline: en(p.tagline),
        headline: en(p.headline),
        description: en(p.description),
        highlights: p.highlights.map(en),
        amenities: p.amenities,
        amenityDetails: page?.amenities?.map((a) => ({ icon: a.icon, label: en(a.label) })) ?? null,
        parking: p.parking,
        coverMediaId: imageRef(real ? `real/${real.cover}` : p.coverImage),
        location: page?.location
          ? {
              ...(page.location.near && { near: en(page.location.near) }),
              ...(page.location.map && {
                map: {
                  description: en(page.location.map.description),
                  pin: page.location.map.pin,
                  places: page.location.map.places.map((pl) => ({ ...pl, name: en(pl.name) })),
                },
              }),
            }
          : null,
        brochureTitle: page?.brochureTitle ?? null,
        mapPosition: p.map,
        nearbyDriveMinutes: p.nearbyDriveMinutes,
        deliveryRecord: p.deliveryRecord ?? null,
        launchAt: launch ? new Date(launch.launchAt) : null,
        launch:
          launch || p.crm.launchListCount
            ? {
                ...(launch && {
                  pitch: en(launch.pitch),
                  // A real cover (a render of the towers) is described by its own alt text, not the sample's.
                  ...(!real && { imageAlt: en(launch.imageAlt) }),
                  earlyBirdPercent: launch.earlyBirdPercent,
                }),
                // The sample's count includes its own launch-list leads (GS-000132): those are seeded as leads.
                ...(p.crm.launchListCount && {
                  signupsBeforeCrm:
                    p.crm.launchListCount -
                    leadsJson.filter((l) => M.FORM_BY_LABEL[l.form] === 'launch_list' && sampleProjectOf(l) === p.id)
                      .length,
                }),
              }
            : null,
        salesTeamId: teamForProject.get(p.id) ?? null,
        published: true,
        spotlight: p.status === 'coming_soon',
        featuredInMenu: M.MENU_FEATURED_PROJECTS.includes(p.id),
        sortOrder: p.sortOrder,
      });
      const gallery = real ? real.gallery.map((f) => `real/${f}`) : p.gallery;
      if (gallery.length) {
        await tx
          .insert(t.projectImages)
          .values([...new Set(gallery)].map((g, sort) => ({ projectId: p.id, mediaId: imageRef(g), sort })));
      }
      if (p.paymentPlan) await tx.insert(t.paymentPlans).values({ projectId: p.id, ...p.paymentPlan });
      await tx.insert(t.projectMilestones).values(
        p.milestones.map((m, sort) => {
          // The line under the milestone on the project page (Projects.dc.html; seed-mappings MILESTONE_DESCRIPTIONS).
          const description = M.MILESTONE_DESCRIPTIONS[m.label];
          return {
            projectId: p.id,
            sort,
            label: en(m.label),
            description: description ? en(description) : null,
            status: m.status,
            dateLabel: m.date,
          };
        }),
      );
      // Delivered projects have no updates in projects.json: the three the project page's design shows for them
      // (seed-mappings deliveredSiteUpdates).
      const updates: JProject['siteUpdates'] =
        p.siteUpdates.length || !['ready_to_move', 'sold_out'].includes(p.status)
          ? p.siteUpdates
          : M.deliveredSiteUpdates(
              p.handover,
              p.milestones.map((m) => m.date),
              p.unitTypes.reduce((n, ut) => n + ut.totalUnits, 0),
            );
      if (updates.length) {
        await tx.insert(t.siteUpdates).values(
          updates.map((u) => ({
            projectId: p.id,
            // "Oct 2026" → the first of that month; "2025" → the first of that year, shown as "2025".
            ...M.siteUpdateDate(u.date),
            text: en(u.text),
            photoMediaIds: u.photos?.map(imageRef) ?? null,
          })),
        );
      }
      for (const [sort, ut] of p.unitTypes.entries()) {
        const listing = listingsJson.find((l) => {
          const m = M.LISTING_UNITS[l.id];
          return m?.project === p.id && m.unitType === ut.label;
        });
        const category = categoryFor(p.type, ut.label);
        const beds = /(\d+) bed/i.exec(ut.label)?.[1];
        const [row] = await tx
          .insert(t.unitTypes)
          .values({
            projectId: p.id,
            label: ut.label,
            category,
            bedrooms: beds
              ? Number(beds)
              : ['studio', 'office', 'retail'].includes(category)
                ? 0
                : (listing?.bedrooms ?? null),
            bathrooms: listing?.bathrooms ?? null,
            sizeM2: ut.sizeM2 || null,
            basePriceEtb: etb(ut.fromPriceEtbMillions),
            sort,
          })
          .$returningId();
        unitTypeId.set(`${p.id}|${ut.label}`, row!.id);
        unitTypeMeta.set(`${p.id}|${ut.label}`, { ...ut, projectType: p.type });
        await tx.insert(t.unitTypeFloorPlans).values(
          ut.floorPlans.map((fp, i) => ({
            unitTypeId: row!.id,
            floorPlanId: fp.floorPlanId,
            label: fp.label,
            sort: i,
          })),
        );
      }
    }
    counts.projects = projectsJson.length;
    // The real media's projects (their media library in the CRM), now that the projects exist.
    for (const [projectId, m] of Object.entries(REAL_PROJECT_MEDIA)) {
      await tx
        .update(t.media)
        .set({ projectId })
        .where(
          inArray(
            t.media.id,
            m.library.map((f) => imageRef(`real/${f}`)),
          ),
        );
    }
    counts.unitTypes = unitTypeId.size;

    // ── Units: CrmInventory's units, listing units, then generated units to match the sample counts ──
    type UnitRow = typeof t.units.$inferInsert;
    const unitRows: UnitRow[] = [];
    const unitByCode = new Map<string, UnitRow>(); // `${project}|${code}`
    const listingUnit = new Map<string, string>(); // listing id → unit id
    const floorFromCode = (code: string) => {
      const m = /^[A-Z]+-(\d{2})\d{2}$/.exec(code);
      return m ? Number(m[1]) : null;
    };
    for (const [key, ut] of unitTypeMeta) {
      const [projectId, label] = key.split('|') as [string, string];
      const typeId = unitTypeId.get(key)!;
      const required: UnitRow[] = [];
      const add = (
        code: string,
        status: UnitStatus,
        sizeM2: number | null,
        priceEtb: number | null,
        building: string | null = null,
      ) => {
        const row: UnitRow = {
          id: randomUUID(),
          projectId,
          unitTypeId: typeId,
          code,
          building,
          floor: floorFromCode(code),
          sizeM2,
          priceEtb,
          status,
          statusChangedAt: status === 'available' ? null : now,
        };
        required.push(row);
        unitByCode.set(`${projectId}|${code}`, row);
        return row;
      };
      for (const u of M.INVENTORY_UNITS.filter((u) => u.project === projectId && u.unitType === label)) {
        add(u.code, u.status, u.sizeM2, etb(u.priceEtbMillions), u.building ?? null);
      }
      const prefix = M.UNIT_CODE_PREFIX(label);
      let n = 0;
      const nextCode = () => {
        let code: string;
        do code = `${prefix}-${String(++n).padStart(3, '0')}`;
        while (unitByCode.has(`${projectId}|${code}`));
        return code;
      };
      for (const l of listingsJson.filter((l) => {
        const m = M.LISTING_UNITS[l.id];
        return m?.project === projectId && m.unitType === label;
      })) {
        const m = M.LISTING_UNITS[l.id]!;
        let unit = m.code ? unitByCode.get(`${projectId}|${m.code}`) : undefined;
        if (m.code && !unit) throw new Error(`${l.id}: inventory unit ${m.code} not found in ${projectId}`);
        if (!unit) unit = add(nextCode(), l.status, l.sizeM2, etb(l.priceEtbMillions));
        if (unit.status !== l.status) throw new Error(`${l.id} is ${l.status} but unit ${unit.code} is ${unit.status}`);
        listingUnit.set(l.id, unit.id!);
      }
      const requiredAvailable = required.filter((u) => u.status === 'available').length;
      const moreAvailable = ut.availableUnits - requiredAvailable;
      const moreTotal = ut.totalUnits - required.length;
      if (moreAvailable < 0 || moreTotal < moreAvailable) {
        throw new Error(`${key}: sample says ${ut.availableUnits}/${ut.totalUnits} available, pinned units disagree`);
      }
      // The sample only gives totals; every other unit that is not available is recorded as sold.
      for (let i = 0; i < moreTotal; i++) {
        add(nextCode(), i < moreAvailable ? 'available' : 'sold', ut.sizeM2 || null, etb(ut.fromPriceEtbMillions));
      }
      unitRows.push(...required);
    }
    await chunks(unitRows, 500, (part) => tx.insert(t.units).values(part));
    counts.units = unitRows.length;

    // ── Listings ───────────────────────────────────────────────────────────────────
    for (const l of listingsJson) {
      const m = M.LISTING_UNITS[l.id];
      if (!m) throw new Error(`No unit mapping for listing ${l.id} in seed-mappings.ts`);
      const project = projectsJson.find((p) => p.id === m.project)!;
      const projectName = project.name;
      // The project gives the completion ("Ready to move" / "Off-plan · <handover>"); a listing delivered later than
      // its project keeps its own handover (the Bole Sky penthouses).
      const projectCompletion = project.status === 'ready_to_move' ? 'Ready to move' : `Off-plan · ${project.handover}`;
      let handoverLabel: string | null = null;
      if (l.completion !== projectCompletion) {
        const offPlan = /^Off-plan · (.+)$/.exec(l.completion);
        if (!offPlan) throw new Error(`${l.id}: completion "${l.completion}" cannot differ from its project's`);
        handoverLabel = offPlan[1]!;
      }
      const homeSort = M.HOME_FEATURED.indexOf(l.id);
      // The property page's own copy and photo labels (Property.dc.html; seed-mappings PROPERTY_PAGE). Parking: the
      // design's, else the project's per-home allowance.
      const page = M.PROPERTY_PAGE.listings[l.id];
      for (const file of Object.keys(page?.photos ?? {})) {
        if (!l.gallery.some((g) => g.endsWith(`/${file}`))) throw new Error(`${l.id}: no photo ${file} to label`);
      }
      await tx.insert(t.listings).values({
        id: l.id,
        unitId: listingUnit.get(l.id)!,
        title: en(l.title),
        projectLabel: l.project === projectName ? null : l.project,
        handoverLabel,
        // Only stored where it differs from the category's name (the 4 bed duplex is a "Duplex").
        typeLabel: l.typeLabel === CATEGORY_LABEL[l.category] ? null : l.typeLabel,
        paymentPlanAvailable: l.paymentPlanAvailable,
        description: en(l.description),
        overview: page?.overview ? en(page.overview) : null,
        parking: page?.parking ?? M.parkingOfProject(project.parking),
        amenities: l.amenities,
        coverMediaId: imageRef(l.coverImage),
        coverObjectPosition: l.coverObjectPosition,
        mapPosition: l.map,
        published: l.crm.published || M.PUBLISHED_OVERRIDES.includes(l.id),
        // Home's gallery follows Main.dc.html (seed-mappings HOME_FEATURED), not crm.featuredOnHome.
        featuredOnHome: homeSort >= 0,
        homeSort: Math.max(homeSort, 0),
        seoSlug: `${slugify(`${l.title} ${projectName}`)}-${l.id.slice(-4)}`,
        sortOrder: l.sortOrder,
      });
      await tx.insert(t.listingImages).values(
        [...new Set(l.gallery)].map((g, sort) => {
          const photo = page?.photos?.[g.split('/').pop()!];
          return {
            listingId: l.id,
            mediaId: imageRef(g),
            sort,
            caption: photo ? en(photo.caption) : null,
            objectPosition: photo?.objectPosition ?? null,
          };
        }),
      );
      await tx.insert(t.contentStatsDaily).values({
        entityType: 'listing',
        entityId: l.id,
        day: now.toISOString().slice(0, 10),
        views: l.crm.views,
        saves: l.crm.saves,
        compares: l.crm.compares,
      });
    }
    counts.listings = listingsJson.length;

    // ── Leads: the 12 inbox leads, then the 3 reservation holders from CrmInventory ──
    const unitTypeOf = (projectId: string | null, text: string) => {
      if (!projectId) return null;
      const label = /plan ([^·]+?)(?: ·|$)/.exec(text)?.[1]?.trim();
      return (label && unitTypeId.get(`${projectId}|${label}`)) || null;
    };
    const leadRows: (typeof t.leads.$inferInsert)[] = [];
    for (const l of leadsJson) {
      const captureForm = M.FORM_BY_LABEL[l.form];
      if (!captureForm) throw new Error(`${l.id}: unknown form "${l.form}" (add it to FORM_BY_LABEL)`);
      const [utmSource = 'direct', utmMedium, utmCampaign] = l.utm.split('/').map((s) => s.trim());
      const utm =
        utmSource === 'direct'
          ? null
          : { source: utmSource, medium: utmMedium, ...(utmCampaign && { campaign: utmCampaign }) };
      // The sample gives one touch per lead ("instagram / paid_social / bole-sky-oct"): original = latest.
      const touch = classify({ utm });
      const [, visits = '0', pages = '0'] = /(\d+) visits? · (\d+) pages?/.exec(l.visits) ?? [];
      const listingId = /GS-P-\d{4}/.exec(l.ref)?.[0] ?? null;
      const projectId = sampleProjectOf(l);
      const ownerUser = M.STAFF_BY_SHORT_NAME[l.owner];
      const { country, timeZone } = parseWhere(l.where);
      const createdAt = new Date(now.getTime() - parseAgo(l.ago));
      leadRows.push({
        id: l.id,
        name: l.name,
        phone: l.phone || null,
        country,
        location: l.where,
        timeZone,
        language: /amharic/i.test(l.lang) ? 'am' : 'en',
        source: touch.source,
        channel: touch.channel,
        campaign: touch.campaign,
        sourceDetail: touch.sourceDetail,
        latestSource: touch.source,
        latestChannel: touch.channel,
        latestCampaign: touch.campaign,
        utmFirst: utm,
        utmLast: utm,
        captureForm,
        page: l.page,
        formData: { interest: l.interest, reference: l.ref },
        listingId,
        projectId,
        unitTypeId: unitTypeOf(projectId, l.ref),
        filtersAtSubmit: l.filters && l.filters !== '—' ? { summary: l.filters } : null,
        comparedListingIds: l.compare.match(/GS-P-\d{4}/g) ?? null,
        journey: { visits: Number(visits), pages: Number(pages), events: l.journey },
        stage: M.STAGE_BY_STATUS[l.status] ?? 'new',
        assignedUserId: ownerUser ? userId.get(ownerUser)! : null,
        assignedTeamId: M.TEAM_BY_OWNER[l.owner] ?? null,
        // CrmLeads shows "WhatsApp and phone · given on the form" for every sample lead.
        consentWhatsapp: true,
        consentPhone: true,
        consentAt: createdAt,
        createdAt,
        updatedAt: createdAt,
      });
      // The earlier record the sample flags as a possible duplicate (GS-000128: "Same phone as GS-000098 Tewodros A.
      // (2025 enquiry, Ayat Townhomes)"), so the inbox shows the design's duplicate notice and Merge can be used.
      if (l.dup) {
        const m = /^Same (?:phone|email) as (GS-\d{6}) .+? \((\d{4}) enquiry, ([^)]+)\)/.exec(l.dup);
        if (!m) throw new Error(`${l.id}: cannot read the duplicate note "${l.dup}"`);
        const [, earlierId, year, projectName] = m as unknown as [string, string, string, string];
        const earlierProject = projectsJson.find((p) => p.name === projectName)?.id;
        if (!earlierProject) throw new Error(`${l.id}: unknown project "${projectName}" in the duplicate note`);
        // The sample gives the year only: the day is a placeholder (sample data). Closed since then (lost, reason
        // "other"), so it shows under All only, as the design's inbox lists the 12 leads.
        const earlierAt = new Date(`${year}-09-15T08:00:00.000Z`);
        // Inserted before the lead that points at it (foreign keys are checked row by row).
        const current = leadRows.pop()!;
        leadRows.push({
          id: earlierId,
          name: l.name,
          phone: l.phone || null,
          country,
          location: l.where,
          timeZone,
          language: /amharic/i.test(l.lang) ? 'am' : 'en',
          source: 'other',
          channel: 'other',
          captureForm: 'manual' satisfies CaptureFormKey,
          projectId: earlierProject,
          stage: 'lost',
          lostReason: 'other',
          createdAt: earlierAt,
          updatedAt: earlierAt,
        });
        leadRows.push({ ...current, duplicateOf: earlierId });
      }
    }
    const reservationRows: (typeof t.reservations.$inferInsert)[] = [];
    for (const u of M.INVENTORY_UNITS.filter((u) => u.reservation)) {
      const r = u.reservation!;
      const unit = unitByCode.get(`${u.project}|${u.code}`)!;
      const expiresAt = new Date(now.getTime() + r.expiresInDays * DAY);
      const startsAt = new Date(expiresAt.getTime() - r.lengthDays * DAY);
      leadRows.push({
        id: r.lead.id,
        name: r.lead.name,
        source: 'other',
        channel: 'other',
        captureForm: 'manual' satisfies CaptureFormKey,
        listingId: r.listingId ?? null,
        projectId: u.project,
        unitTypeId: unit.unitTypeId,
        stage: 'reserved',
        assignedUserId: userId.get(r.agent)!,
        createdAt: startsAt,
        updatedAt: startsAt,
      });
      reservationRows.push({
        id: `RS-${String(reservationRows.length + 1).padStart(4, '0')}`,
        unitId: unit.id!,
        leadId: r.lead.id,
        agentId: userId.get(r.agent)!,
        startsAt,
        expiresAt,
        status: 'active',
      });
    }
    await tx.insert(t.leads).values(leadRows);
    await tx.insert(t.leadActivities).values(
      leadRows.map((l) => ({
        leadId: l.id,
        kind: 'created',
        body: l.captureForm === 'manual' ? 'Added in the CRM' : `Submitted from ${l.page ?? 'the website'}`,
        at: l.createdAt!,
      })),
    );
    await tx.insert(t.reservations).values(reservationRows);
    // Each reservation's own record in the audit log, as Units & reservations writes it (src/server/inventory/*): by
    // its agent, when it started, on the unit. CrmInventory's trail and CrmReports' log show it ("Available →
    // Reserved · for GS-000117"; "Reserved for GS-000117 until 4 Nov").
    await tx.insert(t.auditEvents).values(
      reservationRows.map((r) => ({
        at: r.startsAt,
        userId: r.agentId ?? null,
        action: 'reservation.created',
        entity: 'unit',
        entityId: r.unitId,
        before: { status: 'available' },
        after: {
          status: 'reserved',
          code: [...unitByCode.values()].find((u) => u.id === r.unitId)!.code,
          reservationId: r.id,
          leadId: r.leadId,
          agentId: r.agentId,
          startsAt: r.startsAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
        },
      })),
    );
    counts.leads = leadRows.length;
    counts.reservations = reservationRows.length;

    // ── Campaigns and tracked links (CrmLeadGen's sample campaigns; one sample link per placement) ──────────────
    await tx.insert(t.campaigns).values(M.CAMPAIGNS);
    const campaignId = new Map(
      (await tx.select({ id: t.campaigns.id, utm: t.campaigns.utmCampaign }).from(t.campaigns)).map((c) => [
        c.utm,
        c.id,
      ]),
    );
    await tx.insert(t.campaignLinks).values(
      M.TRACKED_LINKS.map((l) => {
        const query = new URLSearchParams({
          utm_source: l.source,
          utm_medium: l.medium,
          utm_campaign: l.campaign,
          utm_content: l.content,
        });
        if (!campaignId.has(l.campaign)) throw new Error(`${l.code}: unknown campaign "${l.campaign}"`);
        return {
          campaignId: campaignId.get(l.campaign)!,
          code: l.code,
          placement: l.placement,
          destination: l.destination,
          page: l.destination,
          url: `${l.destination}?${query.toString()}`,
          utmSource: l.source,
          utmMedium: l.medium,
          utmContent: l.content,
          createdBy: userId.get('mekdes') ?? null,
        };
      }),
    );
    counts.campaigns = M.CAMPAIGNS.length;
    counts.trackedLinks = M.TRACKED_LINKS.length;

    // ── The customer profile's lead (CrmLead.dc.html: GS-000123) with its history, follow-up, visits and website
    //    journey; its dates relative to today in Addis Ababa ──────────────────────────────────────────────────────
    const P = M.LEAD_PROFILE;
    const addisToday = Math.floor((now.getTime() + 3 * 3_600_000) / DAY) * DAY - 3 * 3_600_000;
    const at = ({ day, time }: M.SampleTime, past = true) => {
      const [h, m] = time.split(':').map(Number) as [number, number];
      const d = new Date(addisToday + day * DAY + (h * 60 + m) * 60_000);
      // Something that happened (not a due date or a planned visit) is never in the future, whenever the seed runs.
      return past && d > now ? new Date(now.getTime() - 60_000) : d;
    };
    const profileUnit = unitByCode.get(`${P.project}|${M.LISTING_UNITS[P.listingId]!.code}`)!;
    const profileCreated = at(P.createdAt);
    await tx.insert(t.leads).values({
      id: P.id,
      name: P.name,
      phone: P.phone,
      phoneE164: P.phoneE164,
      email: P.email,
      country: P.country,
      location: P.location,
      timeZone: P.timeZone,
      language: P.language,
      contactPrefs: P.contactPrefs,
      source: P.source,
      channel: P.channel,
      campaign: P.campaign,
      latestSource: P.source,
      latestChannel: P.channel,
      latestCampaign: P.campaign,
      utmFirst: P.utm,
      utmLast: P.utm,
      landingPage: P.visitor.sessions[0]!.pages[0]!,
      device: P.visitor.sessions[0]!.device,
      captureForm: P.captureForm,
      page: P.visitor.sessions[0]!.pages[0]!,
      formData: { interest: 'Penthouse · Bole Sky Residences' },
      listingId: P.listingId,
      projectId: P.project,
      unitTypeId: profileUnit.unitTypeId,
      journey: {
        visits: 1,
        pages: P.visitor.sessions[0]!.pages.length,
        events: [
          {
            what: 'Sent a Facebook lead form · diaspora_q4',
            where: 'Property page',
            kind: 'in',
            at: profileCreated.toISOString(),
          },
        ],
      },
      purpose: P.purpose,
      budgetMinEtb: P.budgetMinEtb,
      budgetMaxEtb: P.budgetMaxEtb,
      priority: P.priority,
      stage: P.stage,
      assignedUserId: userId.get(P.owner)!,
      assignedTeamId: P.team,
      firstResponseAt: at(P.activities[1]!.at),
      consentWhatsapp: true,
      consentPhone: true,
      consentEmail: true,
      consentAt: profileCreated,
      createdAt: profileCreated,
      updatedAt: at(P.activities.at(-1)!.at),
    });
    await tx.insert(t.leadActivities).values(
      P.activities.map((a) => ({
        leadId: P.id,
        kind: a.kind,
        body: a.body.replace('{due}', `${dayMonth(at(P.task.due, false), now)}, ${hhmm(at(P.task.due, false))}`),
        meta: {
          ...('title' in a && { title: a.title }),
          ...('tone' in a && { tone: a.tone }),
          ...('from' in a && { from: a.from, to: a.to }),
        },
        byUserId: a.by ? userId.get(a.by)! : null,
        at: at(a.at),
      })),
    );
    await tx.insert(t.tasks).values({
      leadId: P.id,
      ownerId: userId.get(P.owner)!,
      kind: P.task.kind,
      title: P.task.title,
      dueAt: at(P.task.due, false),
      listingId: P.listingId,
      createdBy: null,
      createdAt: at(P.task.created),
      updatedAt: at(P.task.created),
    });
    await tx.insert(t.siteVisits).values(
      P.visits.map((v) => ({
        id: v.id,
        leadId: P.id,
        listingId: P.listingId,
        projectId: P.project,
        unitId: profileUnit.id!,
        agentId: userId.get(P.owner)!,
        at: at(v.at, false),
        durationMinutes: v.minutes,
        type: v.type,
        videoChannel: v.videoChannel,
        status: v.status,
        outcome: v.outcome,
        notes: v.notes,
        createdBy: userId.get(P.owner)!,
      })),
    );
    // CrmSchedule's sample week around them (seed-mappings SCHEDULE_WEEK), from this week's Monday in Addis Ababa.
    const monday = mondayOf(now).getTime();
    const listingUnits = new Map(
      (await tx.select({ id: t.listings.id, unitId: t.listings.unitId }).from(t.listings)).map((l) => [l.id, l.unitId]),
    );
    const leadTimeZones = new Map(
      (await tx.select({ id: t.leads.id, timeZone: t.leads.timeZone }).from(t.leads)).map((l) => [l.id, l.timeZone]),
    );
    await tx.insert(t.siteVisits).values(
      M.SCHEDULE_WEEK.map((v) => {
        const [h, m] = v.time.split(':').map(Number) as [number, number];
        const unitId = v.listing
          ? listingUnits.get(v.listing)!
          : v.unit
            ? unitByCode.get(`${v.project}|${v.unit}`)!.id!
            : null;
        if (v.listing && !unitId) throw new Error(`${v.id}: unknown listing ${v.listing}`);
        return {
          id: v.id,
          leadId: v.lead,
          listingId: v.listing ?? null,
          projectId: v.project,
          unitId,
          agentId: userId.get(v.agent)!,
          at: new Date(monday + (v.week * 7 + v.day) * DAY + (h * 60 + m) * 60_000),
          durationMinutes: v.minutes,
          type: v.type,
          videoChannel: v.channel ?? null,
          status: v.status,
          outcome: v.outcome ?? null,
          notes: v.notes ?? null,
          timeZone: v.type === 'video' ? (leadTimeZones.get(v.lead) ?? null) : null,
          createdBy: v.website ? null : userId.get(v.agent)!,
        };
      }),
    );
    counts.siteVisits = P.visits.length + M.SCHEDULE_WEEK.length;
    // CrmCompany's Meetings: a consultation or meeting booked on the website is also a `meetings` row linked to its
    // visit, as the intake writes it (time, status and advisor follow the visit's; seed-mappings `meeting`).
    const meetingVisits = M.SCHEDULE_WEEK.filter((v) => v.meeting);
    const leadTeams = new Map(
      (await tx.select({ id: t.leads.id, team: t.leads.assignedTeamId }).from(t.leads)).map((l) => [l.id, l.team]),
    );
    if (meetingVisits.length) {
      await tx.insert(t.meetings).values(
        meetingVisits.map((v) => {
          const [h, m] = v.time.split(':').map(Number) as [number, number];
          return {
            leadId: v.lead,
            topic: v.meeting!,
            type: v.type === 'video' ? ('video' as const) : ('sales_gallery' as const),
            at: new Date(monday + (v.week * 7 + v.day) * DAY + (h * 60 + m) * 60_000),
            timeZone: v.type === 'video' ? (leadTimeZones.get(v.lead) ?? null) : null,
            advisorUserId: userId.get(v.agent)!,
            advisorTeamId: leadTeams.get(v.lead) ?? null,
            status:
              v.status === 'confirmed' || v.status === 'completed'
                ? v.status
                : v.status === 'scheduled'
                  ? ('requested' as const)
                  : ('cancelled' as const),
            visitId: v.id,
          };
        }),
      );
    }
    counts.meetings = meetingVisits.length;
    // The website journey: the visitor, one touchpoint per session, its page views and the calculator.
    const visitorId = P.visitor.id;
    const sessions = P.visitor.sessions;
    await tx.insert(t.visitors).values({
      id: visitorId,
      firstSeenAt: at(sessions[0]!.at),
      lastSeenAt: at(sessions.at(-1)!.at),
      leadId: P.id,
    });
    const path = (p: string) => p.replace('{bole}', projectSlugs.get(P.project)!);
    const touchIds: number[] = [];
    for (const [i, s] of sessions.entries()) {
      const landing = path(s.pages[0]!);
      const first = i === 0;
      const touch = first
        ? {
            source: P.source,
            channel: P.channel,
            campaign: P.campaign,
            content: P.utm.content,
            mediumRaw: P.utm.medium,
          }
        : { source: 'website' as const, channel: 'direct' as const, campaign: null, content: null, mediumRaw: null };
      const [row] = await tx
        .insert(t.touchpoints)
        .values({
          visitorId,
          sessionId: `${visitorId.slice(0, 31)}${i}`,
          leadId: s.lead ? P.id : null,
          occurredAt: at(s.at),
          ...touch,
          utmRaw: first ? P.utm : null,
          landingPage: first
            ? `${landing}?utm_source=facebook&utm_medium=paid_social&utm_campaign=diaspora_q4`
            : landing,
          device: s.device,
          classifierVersion: 1,
        })
        .$returningId();
      touchIds.push(row!.id);
      const start = at(s.at).getTime();
      await tx.insert(t.visitorEvents).values([
        ...s.pages.map((p, n) => {
          const full = path(p);
          return {
            visitorId,
            leadId: s.lead ? P.id : null,
            occurredAt: new Date(start + n * 90_000),
            type: 'page_view',
            path: full,
            listingId: /^\/properties\/(GS-P-\d{4})$/.exec(full)?.[1] ?? null,
            projectId: full.startsWith('/projects/') ? P.project : null,
          };
        }),
        ...('calculator' in s && s.calculator
          ? [
              {
                visitorId,
                leadId: null,
                occurredAt: at(s.calculator),
                type: 'calculator_used',
                path: path(s.pages[0]!),
                listingId: P.listingId,
              },
            ]
          : []),
      ]);
    }
    await tx
      .update(t.leads)
      .set({ visitorId, firstTouchpointId: touchIds[0]!, conversionTouchpointId: touchIds[0]! })
      .where(eq(t.leads.id, P.id));
    counts.leads += 1;

    // ── Articles (13 published + 3 in the editorial queue) ──────────────────────────
    const block = (a: JArticle, b: JBlock): ArticleBlock => {
      const type = b.type.toLowerCase();
      if (type === 'cta' && b.page) {
        return { type: 'cta', text: b.text ?? '', href: href(`${b.page}|${b.hash}`), button: b.button ?? '' };
      }
      // Editorial-queue outlines only note where the CTA goes ("Follow the build → …"); the item's cta has the target.
      if (type === 'cta' && a.cta) return { type: 'cta', text: '', href: href(a.cta.target), button: a.cta.button };
      if (type === 'image') return { type: 'image', mediaId: imageRef(b.image!), caption: b.caption ?? '' };
      if (type === 'list') return { type: 'list', items: b.items as string[] };
      if (type === 'key_figures') return { type: 'key_figures', items: b.items as { value: string; label: string }[] };
      if (['lead', 'paragraph', 'heading', 'quote'].includes(type)) {
        return { type: type as 'lead', text: b.text ?? '' };
      }
      throw new Error(`Unknown article block type "${b.type}"`);
    };
    for (const a of allArticles) {
      await tx.insert(t.articles).values({
        id: a.id,
        slug: articleSlugs.get(a.id)!,
        category: a.category,
        status: a.status,
        publishAt: new Date(`${a.date}T06:00:00Z`),
        title: en(a.title),
        excerpt: en(a.excerpt),
        body: { en: (a.body ?? a.outline ?? []).map((b) => block(a, b)) },
        coverMediaId: imageRef(a.coverImage),
        coverObjectPosition: a.coverObjectPosition ?? null,
        author: M.ARTICLE_AUTHORS[a.category],
        featured: M.FEATURED_ARTICLES.includes(a.id),
        readMinutes: a.readMinutes ?? null,
        cta: a.cta ? { button: a.cta.button, href: href(a.cta.target) } : null,
      });
      if (a.views) {
        await tx
          .insert(t.contentStatsDaily)
          .values({ entityType: 'article', entityId: a.id, day: a.date, views: a.views });
      }
    }
    counts.articles = allArticles.length;

    // ── Menu, settings, pages, careers, forms, routing, ID counters ────────────────
    const SECTION_HREF: Record<string, string> = {
      Properties: '/properties',
      Projects: '/projects',
      'Diaspora & Investment': '/diaspora',
      Insights: '/insights',
      About: '/about',
      Contact: href('main|contact'),
    };
    await tx.insert(t.menuItems).values(
      nav.menu.map((m, sort) => {
        // Icons, card CTAs, destinations and the Amharic labels come from the design markup (M.MENU_DESIGN).
        const design = M.MENU_DESIGN[m.label];
        if (!design) throw new Error(`No design data for menu item "${m.label}" (seed-mappings MENU_DESIGN)`);
        const sectionHref = SECTION_HREF[m.label];
        if (!sectionHref) throw new Error(`No route for menu item "${m.label}"`);
        if (m.featureCard && !design.card) throw new Error(`No design card data for "${m.label}"`);
        return {
          label: { en: m.label, am: design.am },
          drawerLabel: design.drawer ? en(design.drawer) : null,
          kind: m.kind,
          href: sectionHref,
          visible: m.visible,
          sort,
          columns: m.columns.map((c) => ({
            title: c.title,
            links: c.links.map((link) => {
              const icon = design.icons?.[link.label];
              if (!icon) throw new Error(`No icon for menu link "${link.label}" (seed-mappings MENU_DESIGN)`);
              return { label: link.label, sub: design.sub?.[link.label] ?? link.sub, href: href(link.to), icon };
            }),
          })),
          featureCard:
            m.featureCard && design.card
              ? {
                  imageMediaId: imageRef(m.featureCard.image),
                  objectPosition: design.card.objectPosition,
                  kicker: m.featureCard.kicker,
                  title: m.featureCard.title,
                  cta: design.card.cta,
                  href: href(design.card.to),
                }
              : null,
        };
      }),
    );
    const settings: Record<string, unknown> = {
      // The Leads inbox's "First response within 15 minutes" switch (enabled) and the escalation after 30 minutes.
      sla: { enabled: true, firstResponseMin: 15, escalateMin: 30 },
      // The Leads inbox's "Instant WhatsApp acknowledgement" switch (src/server/leads/acknowledge.ts).
      'leads.ack': { enabled: true },
      'fx.usd_etb': { rate: 140, sample: true },
      // Placeholders kept on purpose until the client supplies real details (HANDOFF §10).
      contact: {
        phone: '+251 [00 000 0000]',
        whatsapp: '+251 [00 000 0000]',
        address: '[Street address]',
        hours: '[Opening hours]',
      },
      'nav.phone_quick_links': nav.phoneQuickLinks.map((q) => ({ label: q.label, href: href(q.to) })),
      // About (CrmCompany "Menu, about & careers"). `auto`: projects delivered, homes handed over and on-time
      // handovers are calculated from the projects (CrmCompany's default, "Calculate from Projects"); `values` are
      // the manual figures (company.json), used when the CRM turns that off. The founding year is always manual.
      'about.figures': { auto: true, values: company.headlineFigures },
      // Text as L10n (English until the client supplies Amharic); photos as media ids; the canvas links
      // ("/projects#p-atlas") as routes, via the destination codes the design derives from them (`yr.go`).
      'about.timeline': company.timeline.map((y) => {
        const [path = '', hash = ''] = y.link.split('#');
        const page = M.COMPANY_LINK_PAGES[path];
        if (!page) throw new Error(`No page for the timeline link "${y.link}" (seed-mappings COMPANY_LINK_PAGES)`);
        return {
          year: y.year,
          label: en(y.label),
          title: en(y.title),
          text: en(y.text),
          image: imageRef(y.image),
          imageAlt: en(y.imageAlt),
          stats: y.stats.map((s) => ({ value: en(s.value), label: en(s.label) })),
          href: href(`${page}|${hash}`),
          linkLabel: en(y.linkLabel),
        };
      }),
      'about.values': company.values.map((v) => {
        const icon = M.ABOUT_VALUE_ICONS[v.title];
        if (!icon) throw new Error(`No icon for the value "${v.title}" (seed-mappings ABOUT_VALUE_ICONS)`);
        return { number: v.number, icon, title: en(v.title), text: en(v.text) };
      }),
      // Names stay the placeholder "[Full name]" until the client supplies them (HANDOFF §10).
      'about.leadership': company.leadership.map((l) => ({
        role: en(l.role),
        name: l.name,
        responsibility: en(l.responsibility),
      })),
      'about.process': company.buildProcess.map((p) => ({ title: en(p.title), text: en(p.text) })),
    };
    await tx.insert(t.siteSettings).values(Object.entries(settings).map(([key, content]) => ({ key, content })));
    await tx.insert(t.pages).values(M.PAGE_KEYS.map((key) => ({ key })));
    // Page sections: photos (file names → media ids), destination codes (→ routes) and curated collections
    // (seed-mappings PAGE_SECTIONS).
    const withMediaIds = (value: unknown): unknown =>
      typeof value === 'string' && /\.(jpg|webp)$/.test(value)
        ? imageRef(value.startsWith('real/') ? value : `assets/img/${value}`)
        : typeof value === 'string' && /^(main|props|projs|dia|ins|about)\|/.test(value)
          ? href(value)
          : Array.isArray(value)
            ? value.map(withMediaIds)
            : value && typeof value === 'object'
              ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withMediaIds(v)]))
              : value;
    await tx.insert(t.pageSections).values(
      Object.entries(M.PAGE_SECTIONS).flatMap(([pageKey, sections]) =>
        sections.map((section, sort) => ({
          pageKey,
          key: section.key,
          sort,
          kind: section.kind,
          content: withMediaIds(section.content),
          amReady: false,
        })),
      ),
    );
    // FAQ collections (seed-mappings PAGE_FAQS), English until the client supplies Amharic.
    await tx
      .insert(t.faqs)
      .values(
        Object.entries(M.PAGE_FAQS).flatMap(([pageKey, faqs]) =>
          faqs.map(([question, answer], sort) => ({ pageKey, question: en(question), answer: en(answer), sort })),
        ),
      );
    await tx.insert(t.jobRoles).values(company.openRoles.map((r, sort) => ({ ...r, open: true, sort })));
    // CrmCompany's Careers: the design's sample applications (placeholder names) in their stages.
    const roleIds = new Map(
      (await tx.select({ id: t.jobRoles.id, title: t.jobRoles.title }).from(t.jobRoles)).map((r) => [r.title, r.id]),
    );
    await tx.insert(t.applications).values(
      M.CAREER_APPLICATIONS.map((a) => {
        const roleId = roleIds.get(a.role);
        if (!roleId) throw new Error(`No role "${a.role}" for ${a.name} (seed-mappings CAREER_APPLICATIONS)`);
        const at = new Date(now.getTime() - a.daysAgo * DAY);
        return { roleId, name: a.name, contact: '[Email or phone]', stage: a.stage, createdAt: at, updatedAt: at };
      }),
    );
    counts.applications = M.CAREER_APPLICATIONS.length;
    await tx.insert(t.formSettings).values(CAPTURE_FORM_KEYS.map((formKey) => ({ formKey, enabled: true })));
    await tx.insert(t.routingRules).values(M.ROUTING_RULES);
    const maxNumber = (ids: string[]) => Math.max(...ids.map((id) => Number(/(\d+)$/.exec(id)![1])));
    await tx.insert(t.idCounters).values([
      { name: 'lead', value: maxNumber(leadRows.map((l) => l.id)) },
      { name: 'listing', value: maxNumber(listingsJson.map((l) => l.id)) },
      // CrmSchedule's sample visits (GS-000123's and the sample week, above) go up to SV-2051.
      {
        name: 'site_visit',
        value: Math.max(...[...M.LEAD_PROFILE.visits, ...M.SCHEDULE_WEEK].map((v) => Number(v.id.slice(3)))),
      },
      { name: 'reservation', value: reservationRows.length },
    ]);
  });

  return counts;
}

// `pnpm db:seed [--test]` on a freshly migrated, empty database.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const conn = connect(databaseUrl(process.argv.includes('--test') ? 'test' : 'dev'));
  try {
    console.log('Seeded:', await seed(conn));
  } finally {
    await conn.close();
  }
}
