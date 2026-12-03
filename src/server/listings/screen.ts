// Website listings (design/CrmListings.dc.html): everything the screen shows, from MySQL.
// - the figures: published, featured on Home, enquiries this month (the user's lead scope), times added to compare and
//   saved by visitors (the website's own journey events, content_stats_daily);
// - the type tabs (a listing's unit type's category) with their counts, the list (ID order, 50 a page) with each
//   listing's cover, price, views, saves, compares, enquiries, unit status, featured and published switches;
// - the selected listing (`?listing=`, else the first listed) and the details of every listing on the page (a click
//   shows one at once): its editable fields, its unit's facts and status (read-only here: Units & reservations), its
//   photos, the floor plans its website pages show, its visibility and SEO, and its analytics (views, saves, compares,
//   enquiries all time and the last 30 days, enquiries by source);
// - "+ New listing": the units without a listing (`?new=1`).
// Everyone who opens the screen sees every listing (Properties & projects is at least "View only" for every role);
// enquiries are counted in the user's lead scope (own for a Sales Agent, none for a Content Editor: "—").
import 'server-only';
import { and, asc, count, eq, gte, inArray, isNull, like, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { inventoryUnitHref } from '@/lib/crm/inventory';
import { projectsHref } from '@/lib/crm/projects';
import {
  AMENITIES,
  AREA_OPTIONS,
  LISTING_TYPES,
  PAGE_SIZE,
  READY,
  TYPE_OPTIONS,
  etbText,
  millions,
  quarterOptions,
  type EditorPhoto,
  type ListingCategory,
  type ListingDetail,
  type ListingRow,
  type ListingStats,
  type ListingsData,
  type ListingsQuery,
  type PlanGroup,
  type UnitChoiceGroup,
} from '@/lib/crm/listings';
import { addisDate, agoText, fromAddis } from '@/lib/crm/time';
import { CATEGORY_LABEL, completionOf, type UnitCategory } from '@/lib/site/listing-text';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { shortName } from '@/server/leads/inbox';
import { leadsIn, sees, type Lens } from '@/server/reports/kpis';
import { siteOptions } from '@/server/sites/sites';
import { planGroupOf, planLayouts, planLinks } from './plans';

const DAY = 86_400_000;
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const titleEn = sql<string>`json_unquote(json_extract(${t.listings.title}, '$.en'))`;
/** Another project has a unit with this code (the inventory link then names the project). */
const sharedCode = sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`;
const editor = alias(t.users, 'editor');

const fields = {
  id: t.listings.id,
  title: t.listings.title,
  projectLabel: t.listings.projectLabel,
  handoverLabel: t.listings.handoverLabel,
  typeLabel: t.listings.typeLabel,
  description: t.listings.description,
  amenities: t.listings.amenities,
  coverMediaId: t.listings.coverMediaId,
  published: t.listings.published,
  featured: t.listings.featuredOnHome,
  showOnMap: t.listings.showOnMap,
  showPrice: t.listings.showPrice,
  allowCompare: t.listings.allowCompare,
  loanAvailable: t.listings.loanAvailable,
  loanMinDownPercent: t.listings.loanMinDownPercent,
  loanMaxYears: t.listings.loanMaxYears,
  loanRatePercent: t.listings.loanRatePercent,
  seoSlug: t.listings.seoSlug,
  seoTitle: t.listings.seoTitle,
  seoDescription: t.listings.seoDescription,
  ogMediaId: t.listings.ogMediaId,
  updatedAt: t.listings.updatedAt,
  editorName: editor.name,
  unitId: t.units.id,
  unitCode: t.units.code,
  status: t.units.status,
  unitSize: t.units.sizeM2,
  unitPrice: t.units.priceEtb,
  shared: sharedCode,
  unitTypeId: t.unitTypes.id,
  category: t.unitTypes.category,
  bedrooms: t.unitTypes.bedrooms,
  bathrooms: t.unitTypes.bathrooms,
  typeSize: t.unitTypes.sizeM2,
  typePrice: t.unitTypes.basePriceEtb,
  projectId: t.projects.id,
  projectName: t.projects.name,
  projectSlug: t.projects.slug,
  projectGps: sql<number>`${t.projects.lat} is not null and ${t.projects.lng} is not null`,
  area: t.projects.area,
  projectStatus: t.projects.status,
  projectHandover: t.projects.handoverLabel,
};
/** The listings with their unit, unit type, project and last editor. */
export const listingsFrom = (db: DbOrTx) =>
  db
    .select(fields)
    .from(t.listings)
    .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .leftJoin(editor, eq(editor.id, t.listings.lastEditedBy));
export type ListingRecord = Awaited<ReturnType<typeof listingsFrom>>[number];

/** The top bar's search: the listing's ID or title, its project or building name, its area or its unit's code. */
function searchWhere(q: string): SQL | undefined {
  const text = q.trim();
  if (!text) return undefined;
  const w = likeText(text);
  return or(
    like(t.listings.id, w),
    like(titleEn, w),
    like(t.projects.name, w),
    like(t.listings.projectLabel, w),
    like(t.projects.area, w),
    like(t.units.code, w),
  );
}

const num = (v: number | string | null | undefined) => (v === null || v === undefined ? null : Number(v));
const unique = (list: string[]) => [...new Set(list.filter(Boolean))];

/** "just now", "4 min ago", "yesterday", "2 days ago", "12 Oct". */
function agoLower(at: Date, now: Date): string {
  const text = agoText(at, now);
  return text === 'Just now' ? 'just now' : text === 'Yesterday' ? 'yesterday' : text;
}

/** The type the website shows: the listing's own ("Duplex"), else its category's ("Apartment"). */
const typeOf = (r: Pick<ListingRecord, 'typeLabel' | 'category'>) =>
  r.typeLabel ?? CATEGORY_LABEL[r.category as UnitCategory];
const projOf = (r: Pick<ListingRecord, 'projectLabel' | 'projectName'>) => r.projectLabel ?? r.projectName;
const priceOf = (r: Pick<ListingRecord, 'unitPrice' | 'typePrice'>) => r.unitPrice ?? r.typePrice;
const completion = (r: Pick<ListingRecord, 'projectStatus' | 'projectHandover' | 'handoverLabel'>) =>
  completionOf(r.projectStatus, r.projectHandover, r.handoverLabel).label;

/** Each listing's photos in order (the first is the cover), with the alt text the website uses. */
export async function listingPhotos(db: DbOrTx, rows: ListingRecord[]): Promise<Map<string, EditorPhoto[]>> {
  const out = new Map<string, EditorPhoto[]>();
  if (!rows.length) return out;
  const images = await db
    .select({
      listingId: t.listingImages.listingId,
      id: t.media.id,
      url: t.media.url,
      width: t.media.width,
      height: t.media.height,
      caption: t.listingImages.caption,
      alt: t.media.alt,
    })
    .from(t.listingImages)
    .innerJoin(t.media, eq(t.media.id, t.listingImages.mediaId))
    .where(
      inArray(
        t.listingImages.listingId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(t.listingImages.listingId), asc(t.listingImages.sort));
  for (const img of images) {
    const list = out.get(img.listingId) ?? [];
    list.push({
      id: img.id,
      url: img.url,
      width: img.width,
      height: img.height,
      alt: img.caption?.en || img.alt?.en || '',
    });
    out.set(img.listingId, list);
  }
  // A cover that is not in the gallery (a listing written before its gallery) leads it, as the website shows it.
  const missing = rows.filter((r) => r.coverMediaId && !out.get(r.id)?.some((p) => p.id === r.coverMediaId));
  if (missing.length) {
    const covers = await db
      .select({ id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height, alt: t.media.alt })
      .from(t.media)
      .where(inArray(t.media.id, unique(missing.map((r) => r.coverMediaId!))));
    for (const r of missing) {
      const c = covers.find((m) => m.id === r.coverMediaId);
      if (c) out.set(r.id, [{ ...c, alt: c.alt?.en ?? '' }, ...(out.get(r.id) ?? [])]);
    }
  }
  return out;
}

/** Views, saves and compares (the website's journey events) and enquiries (leads about the listing) per listing. */
async function listingStats(db: DbOrTx, lens: Lens, ids: string[], now: Date): Promise<(id: string) => ListingStats> {
  const leadsVisible = sees(lens, 'leads');
  const since = new Date(now.getTime() - 30 * DAY);
  const sinceDay = addisDate(since);
  const [web, leads, sources] = ids.length
    ? await Promise.all([
        db
          .select({
            id: t.contentStatsDaily.entityId,
            views: sql<number>`sum(${t.contentStatsDaily.views})`.mapWith(Number),
            saves: sql<number>`sum(${t.contentStatsDaily.saves})`.mapWith(Number),
            cmps: sql<number>`sum(${t.contentStatsDaily.compares})`.mapWith(Number),
            views30:
              sql<number>`sum(if(${t.contentStatsDaily.day} >= ${sinceDay}, ${t.contentStatsDaily.views}, 0))`.mapWith(
                Number,
              ),
            saves30:
              sql<number>`sum(if(${t.contentStatsDaily.day} >= ${sinceDay}, ${t.contentStatsDaily.saves}, 0))`.mapWith(
                Number,
              ),
            cmps30:
              sql<number>`sum(if(${t.contentStatsDaily.day} >= ${sinceDay}, ${t.contentStatsDaily.compares}, 0))`.mapWith(
                Number,
              ),
          })
          .from(t.contentStatsDaily)
          .where(and(eq(t.contentStatsDaily.entityType, 'listing'), inArray(t.contentStatsDaily.entityId, ids)))
          .groupBy(t.contentStatsDaily.entityId),
        leadsVisible
          ? db
              .select({
                id: t.leads.listingId,
                n: count(),
                n30: sql<number>`sum(${t.leads.createdAt} >= ${since})`.mapWith(Number),
              })
              .from(t.leads)
              .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
              .where(and(leadsIn(lens), inArray(t.leads.listingId, ids)))
              .groupBy(t.leads.listingId)
          : Promise.resolve([]),
        leadsVisible
          ? db
              .select({ id: t.leads.listingId, source: t.leads.source, n: count() })
              .from(t.leads)
              .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
              .where(and(leadsIn(lens), inArray(t.leads.listingId, ids)))
              .groupBy(t.leads.listingId, t.leads.source)
          : Promise.resolve([]),
      ])
    : [[], [], []];
  const webOf = new Map(web.map((w) => [w.id, w]));
  const leadsOf = new Map(leads.map((l) => [l.id, l]));
  return (id) => {
    const w = webOf.get(id);
    const l = leadsOf.get(id);
    return {
      views: w?.views ?? 0,
      saves: w?.saves ?? 0,
      cmps: w?.cmps ?? 0,
      views30: w?.views30 ?? 0,
      saves30: w?.saves30 ?? 0,
      cmps30: w?.cmps30 ?? 0,
      enq: leadsVisible ? Number(l?.n ?? 0) : null,
      enq30: leadsVisible ? Number(l?.n30 ?? 0) : null,
      sources: leadsVisible
        ? sources
            .filter((s) => s.id === id)
            .map((s) => ({ label: SOURCE_LABELS[s.source], n: Number(s.n) }))
            .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
        : null,
    };
  };
}

/** The listing's fields as the editor shows them. */
export function detailOf(
  r: ListingRecord,
  photos: EditorPhoto[],
  planGroup: string,
  hasPlan: boolean,
  stats: ListingStats,
  now: Date,
): ListingDetail {
  const type = typeOf(r);
  const compl = completion(r);
  const amen = r.amenities ?? [];
  const ownCompletion = completionOf(r.projectStatus, r.projectHandover, null).label;
  return {
    id: r.id,
    version: r.updatedAt.toISOString(),
    unitId: r.unitId,
    unitCode: r.unitCode,
    unitHref: inventoryUnitHref(r.unitCode, r.projectId, !!Number(r.shared)),
    projectId: r.projectId,
    proj: projOf(r),
    projectName: r.projectName,
    category: r.category as ListingCategory,
    title: r.title.en,
    type,
    typeOptions: unique([...TYPE_OPTIONS, type]),
    area: r.area,
    areaOptions: unique([...AREA_OPTIONS, r.area]),
    price: millions(priceOf(r)),
    status: r.status,
    beds: r.bedrooms,
    baths: r.bathrooms,
    m2: num(r.unitSize ?? r.typeSize),
    compl,
    complOptions: unique([READY, ownCompletion, compl, ...quarterOptions(now)]),
    desc: r.description?.en ?? '',
    amen,
    amenOptions: unique([...AMENITIES, ...amen]),
    published: r.published,
    featured: r.featured,
    showOnMap: r.showOnMap,
    projectHref: projectsHref({ project: r.projectSlug, tab: 'overview' }),
    projectGps: !!Number(r.projectGps),
    showPrice: r.showPrice,
    allowCompare: r.allowCompare,
    loan: {
      on: r.loanAvailable,
      down: r.loanMinDownPercent,
      years: r.loanMaxYears,
      rate: r.loanRatePercent === null ? null : Number(r.loanRatePercent),
    },
    seoTitle: r.seoTitle?.en ?? '',
    seoDescription: r.seoDescription?.en ?? '',
    og: r.ogMediaId ?? '',
    slug: r.seoSlug,
    publicHref: `/properties/${r.id}`,
    photos,
    planGroup,
    hasPlan,
    edited: `${agoLower(r.updatedAt, now)}${r.editorName ? ` by ${shortName(r.editorName)}` : ''}`,
    stats,
  };
}

/** Everything the screen and its island need, for the details of these listings. */
export async function listingDetails(
  db: DbOrTx,
  user: CrmUser,
  records: ListingRecord[],
  now: Date,
): Promise<{ details: Record<string, ListingDetail>; plans: Record<string, PlanGroup> }> {
  const lens: Lens = { user, agentId: null };
  const [photos, links, stats] = await Promise.all([
    listingPhotos(db, records),
    planLinks(db, unique(records.map((r) => r.projectId))),
    listingStats(
      db,
      lens,
      records.map((r) => r.id),
      now,
    ),
  ]);
  const details: Record<string, ListingDetail> = {};
  const plans: Record<string, PlanGroup> = {};
  const withPlan = new Set(links.map((l) => l.unitTypeId));
  for (const r of records) {
    const { key, group } = planGroupOf(links, {
      unitTypeId: r.unitTypeId,
      category: r.category as UnitCategory,
      projectId: r.projectId,
      projectName: projOf(r),
    });
    plans[key] ??= group;
    details[r.id] = detailOf(r, photos.get(r.id) ?? [], key, withPlan.has(r.unitTypeId), stats(r.id), now);
  }
  return { details, plans };
}

/** "+ New listing": the units that have no listing yet and are not sold, by project. */
async function unitChoices(db: DbOrTx): Promise<UnitChoiceGroup[]> {
  const rows = await db
    .select({
      id: t.units.id,
      code: t.units.code,
      type: t.unitTypes.label,
      status: t.units.status,
      project: t.projects.name,
    })
    .from(t.units)
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
    .leftJoin(t.listings, eq(t.listings.unitId, t.units.id))
    .where(and(isNull(t.listings.id), ne(t.units.status, 'sold')))
    .orderBy(asc(t.projects.sortOrder), asc(t.projects.name), asc(t.units.code))
    .limit(3000);
  const groups: UnitChoiceGroup[] = [];
  for (const r of rows) {
    let g = groups.at(-1);
    if (!g || g.project !== r.project) groups.push((g = { project: r.project, units: [] }));
    g.units.push({ id: r.id, label: `${r.code} · ${r.type}${r.status === 'reserved' ? ' · Reserved' : ''}` });
  }
  return groups;
}

export async function loadListings(
  db: DbOrTx,
  user: CrmUser,
  q: ListingsQuery,
  now = new Date(),
): Promise<ListingsData> {
  const lens: Lens = { user, agentId: null };
  const search = searchWhere(q.q);
  const typeWhere = q.type === 'all' ? undefined : eq(t.unitTypes.category, q.type);
  const listWhere = and(search, typeWhere);
  const monthStart = fromAddis(`${addisDate(now).slice(0, 8)}01`, '00:00')!;
  const counted = (where: SQL | undefined) =>
    db
      .select({ category: t.unitTypes.category, n: count() })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .innerJoin(t.unitTypes, eq(t.unitTypes.id, t.units.unitTypeId))
      .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
      .where(where)
      .groupBy(t.unitTypes.category);

  const [byType, [figures], [webTotals], [enquiries], selectedRows, choices] = await Promise.all([
    counted(search),
    db
      .select({
        pub: sql<number>`coalesce(sum(${t.listings.published}), 0)`.mapWith(Number),
        feat: sql<number>`coalesce(sum(${t.listings.featuredOnHome}), 0)`.mapWith(Number),
      })
      .from(t.listings),
    db
      .select({
        cmp: sql<number>`coalesce(sum(${t.contentStatsDaily.compares}), 0)`.mapWith(Number),
        saves: sql<number>`coalesce(sum(${t.contentStatsDaily.saves}), 0)`.mapWith(Number),
      })
      .from(t.contentStatsDaily)
      .innerJoin(t.listings, eq(t.listings.id, t.contentStatsDaily.entityId))
      .where(eq(t.contentStatsDaily.entityType, 'listing')),
    sees(lens, 'leads')
      ? db
          .select({ n: count() })
          .from(t.leads)
          .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
          .where(and(leadsIn(lens), sql`${t.leads.listingId} is not null`, gte(t.leads.createdAt, monthStart)))
      : Promise.resolve([{ n: null }]),
    q.listing ? listingsFrom(db).where(eq(t.listings.id, q.listing)) : Promise.resolve([]),
    q.add && can(user, 'catalogue.create') ? unitChoices(db) : Promise.resolve([]),
  ]);
  const sites = q.add && can(user, 'catalogue.create') ? await siteOptions(db) : [];
  const counts = new Map(byType.map((c) => [c.category, Number(c.n)]));
  const all = [...counts.values()].reduce((a, b) => a + b, 0);
  const total = q.type === 'all' ? all : (counts.get(q.type) ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(q.page, pages);
  const records = (await listingsFrom(db)
    .where(listWhere)
    .orderBy(asc(t.listings.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE)) as ListingRecord[];

  const selected = (selectedRows[0] as ListingRecord | undefined) ?? records[0] ?? null;
  const detailRecords = selected && !records.some((r) => r.id === selected.id) ? [...records, selected] : records;
  const { details, plans } = await listingDetails(db, user, detailRecords, now);
  const layouts = can(user, 'catalogue.edit') ? await planLayouts(db) : [];

  const rows: ListingRow[] = records.map((r) => {
    const d = details[r.id]!;
    return {
      id: r.id,
      img: d.photos[0] ? { url: d.photos[0].url, width: d.photos[0].width, height: d.photos[0].height } : null,
      title: `${d.title} · ${d.proj}`,
      unit: d.title,
      proj: d.proj,
      area: r.area,
      priceTxt: etbText(d.price),
      views: d.stats.views,
      saves: d.stats.saves,
      cmps: d.stats.cmps,
      enq: d.stats.enq,
      status: r.status,
      published: r.published,
      featured: r.featured,
      version: d.version,
    };
  });

  return {
    query: { ...q, page },
    generatedAt: now.toISOString(),
    kpis: {
      pub: figures?.pub ?? 0,
      feat: figures?.feat ?? 0,
      enq: enquiries?.n === null || enquiries?.n === undefined ? null : Number(enquiries.n),
      cmp: webTotals?.cmp ?? 0,
      saves: webTotals?.saves ?? 0,
    },
    tabs: LISTING_TYPES.map(([key, label]) => ({ key, label, n: key === 'all' ? all : (counts.get(key) ?? 0) })),
    rows,
    total,
    page,
    pages,
    selected: selected?.id ?? null,
    details,
    plans,
    layouts,
    perms: {
      edit: can(user, 'catalogue.edit'),
      create: can(user, 'catalogue.create'),
      remove: can(user, 'catalogue.manage'),
    },
    unitChoices: choices,
    sites: sites.map((s) => ({ id: s.id, name: s.name })),
  };
}
