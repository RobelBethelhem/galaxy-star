// Everything the Projects list (Projects.dc.html, `/projects`) shows from the database, in one cached read:
// - every published project, worded from its own fields, its payment plan and its unit types with their availability
//   (unit_type_availability, computed from units.status: the single source of truth, Req §6): "Units left", "From"
//   (the cheapest available unit), "Has units available", the unit-type filter
// - the hero's figures (projects delivered, homes handed over, under construction, handed over on time), computed from
//   the projects, their units and their delivery records, as the design computes them
// - the delivery record: delivered projects with their promised and actual handover, newest first
// - the launch spotlight: the project flagged `spotlight` (its `launch` copy, launch date and launch-list count)
// - the areas, in the design's order, and the hero photo (page_sections, page `projects`)
// The CRM revalidates the tags it changes (`projects`, `listings` on any unit change, `pages`).
//
// The project page (/projects/[slug]) reuses projectSummaries() for its header facts, units and "similar projects".
import 'server-only';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { SITE_POINT } from '@/server/sites/point';
import {
  leads,
  media,
  pageSections,
  paymentPlans,
  projects,
  unitTypeAvailability,
  unitTypes,
} from '@/server/db/schema';
import type { ProjectLaunch } from '@/server/db/schema';
import type { UnitCategory } from '@/lib/site/listing-text';
import {
  fromText,
  handedOverOnTime,
  handoverYear,
  isDelivered,
  orderProjectAreas,
  totalUnits,
  unitTypesPhrase,
  type ProjectSummary,
} from '@/lib/site/project-search';
import { placeOf } from '@/lib/site/geo';
import { slugify } from '@/lib/slug';
import type { HomeImage } from './home';

export const PROJECTS_TAGS = ['projects', 'listings', 'pages'];

/** One row of the delivery record (`record`). */
export type DeliveryRow = {
  id: string;
  slug: string;
  name: string;
  area: string;
  units: number;
  promised: string;
  handedOver: string;
  result: string;
};

/** The launch spotlight (`.pj-feat`). */
export type ProjectSpotlight = {
  id: string;
  slug: string;
  name: string;
  area: string;
  status: ProjectSummary['status'];
  image: HomeImage | null;
  pitch: string;
  /** ISO; the countdown counts the days to it. */
  launchAt: string | null;
  /** Sign-ups before the CRM + the project's launch_list leads. */
  onList: number;
  earlyBirdPercent: number | null;
  /** "From ETB 7.5M · 1, 2 and 3 bed · Expected handover 2029" */
  facts: string;
};

export type ProjectsPageData = {
  projects: ProjectSummary[];
  /** The areas with published projects, in the design's order (the select and the map labels). */
  areas: { name: string; slug: string }[];
  hero: HomeImage | null;
  figures: {
    /** Published projects ("13 developments"). */
    projects: number;
    delivered: number;
    homesHandedOver: number;
    underConstruction: number;
    /** "8 / 8": delivered projects handed over on or before the promised date, of those with a record. */
    onTime: string;
    /** Every delivered project has a record and was handed over on time (press releases: "every one on time"). */
    allOnTime: boolean;
  };
  record: DeliveryRow[];
  spotlight: ProjectSpotlight | null;
};

const num = (v: number | string | null): number => (v === null ? 0 : Number(v));

/** Its place on the street map (GPS, else its area's centre) with the pin's label ("Bole Sky"; else the name). */
function mapOf(r: {
  name: string;
  area: string;
  lat: number | null;
  lng: number | null;
  siteLat?: number | string | null;
  siteLng?: number | string | null;
  mapPosition: { pinLabel?: string } | null;
}): ProjectSummary['map'] {
  const place = placeOf(r);
  return place ? { ...place, label: r.mapPosition?.pinLabel || r.name } : null;
}

type ProjectRow = Awaited<ReturnType<typeof projectRows>>[number];

function projectRows() {
  return db
    .select({
      id: projects.id,
      slug: projects.slug,
      name: projects.name,
      area: projects.area,
      type: projects.type,
      status: projects.status,
      progress: projects.progressPercent,
      handover: projects.handoverLabel,
      handoverSort: projects.handoverSort,
      tagline: projects.tagline,
      amenities: projects.amenities,
      parking: projects.parking,
      coverMediaId: projects.coverMediaId,
      mapPosition: projects.mapPosition,
      lat: projects.lat,
      lng: projects.lng,
      ...SITE_POINT,
      deliveryRecord: projects.deliveryRecord,
      launchAt: projects.launchAt,
      launch: projects.launch,
      spotlight: projects.spotlight,
      sortOrder: projects.sortOrder,
      downPaymentPercent: paymentPlans.downPaymentPercent,
      duringConstructionPercent: paymentPlans.duringConstructionPercent,
      onHandoverPercent: paymentPlans.onHandoverPercent,
      installments: paymentPlans.installments,
      frequency: paymentPlans.frequency,
    })
    .from(projects)
    .leftJoin(paymentPlans, eq(paymentPlans.projectId, projects.id))
    .where(eq(projects.published, true))
    .orderBy(asc(projects.sortOrder), asc(projects.id));
}

/**
 * The published projects as the list words them, with each unit type's availability from its units, and their cover
 * photos. `rows` defaults to every published project.
 */
export async function projectSummaries(rows?: ProjectRow[]): Promise<{
  rows: ProjectRow[];
  summaries: ProjectSummary[];
  photo: (id: string | null) => HomeImage | null;
  loadPhotos: (ids: (string | null)[]) => Promise<void>;
}> {
  const list = rows ?? (await projectRows());
  const ids = list.map((r) => r.id);
  const typeRows = ids.length
    ? await db
        .select({
          projectId: unitTypes.projectId,
          label: unitTypes.label,
          category: unitTypes.category,
          bedrooms: unitTypes.bedrooms,
          total: unitTypeAvailability.total,
          available: unitTypeAvailability.available,
          sold: unitTypeAvailability.sold,
          fromPriceEtb: unitTypeAvailability.fromPriceEtb,
        })
        .from(unitTypes)
        .innerJoin(unitTypeAvailability, eq(unitTypeAvailability.unitTypeId, unitTypes.id))
        .where(inArray(unitTypes.projectId, ids))
        .orderBy(asc(unitTypes.projectId), asc(unitTypes.sort), asc(unitTypes.id))
    : [];

  const mediaRows = new Map<string, HomeImage>();
  const loadPhotos = async (mediaIds: (string | null)[]) => {
    const wanted = [...new Set(mediaIds.filter((id): id is string => !!id && !mediaRows.has(id)))];
    if (!wanted.length) return;
    const found = await db
      .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
      .from(media)
      .where(inArray(media.id, wanted));
    for (const m of found) {
      mediaRows.set(m.id, { url: m.url, width: m.width, height: m.height, alt: m.alt?.en ?? '' });
    }
  };
  await loadPhotos(list.map((r) => r.coverMediaId));
  const photo = (id: string | null) => (id ? (mediaRows.get(id) ?? null) : null);

  const summaries = list.map((r): ProjectSummary => {
    const cover = photo(r.coverMediaId);
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      area: r.area,
      areaSlug: slugify(r.area),
      type: r.type,
      status: r.status,
      progress: r.progress,
      handover: r.handover ?? '',
      handoverSort: num(r.handoverSort),
      tagline: r.tagline?.en ?? '',
      image: cover ? { url: cover.url, width: cover.width, height: cover.height } : null,
      map: mapOf(r),
      order: r.sortOrder,
      unitTypes: typeRows
        .filter((t) => t.projectId === r.id)
        .map((t) => ({
          label: t.label,
          category: t.category as UnitCategory,
          bedrooms: t.bedrooms,
          total: num(t.total),
          available: num(t.available),
          sold: num(t.sold),
          fromPriceEtb: t.fromPriceEtb === null ? null : num(t.fromPriceEtb),
        })),
      plan:
        r.downPaymentPercent === null
          ? null
          : {
              downPaymentPercent: r.downPaymentPercent,
              duringConstructionPercent: r.duringConstructionPercent!,
              onHandoverPercent: r.onHandoverPercent!,
              installments: r.installments!,
              frequency: r.frequency!,
            },
      parking: r.parking,
      amenities: r.amenities ?? [],
      launchAt: r.launchAt ? r.launchAt.toISOString() : null,
    };
  });
  return { rows: list, summaries, photo, loadPhotos };
}

async function loadProjectsPage(): Promise<ProjectsPageData> {
  const [rows, heroRows] = await Promise.all([
    projectRows(),
    db
      .select({ content: pageSections.content })
      .from(pageSections)
      .where(and(eq(pageSections.pageKey, 'projects'), eq(pageSections.key, 'hero'), eq(pageSections.visible, true))),
  ]);
  const { summaries, photo, loadPhotos } = await projectSummaries(rows);
  const heroId = (heroRows[0]?.content as { image?: unknown } | undefined)?.image;
  await loadPhotos([typeof heroId === 'string' ? heroId : null]);

  // The hero's figures and the delivery record (Projects.dc.html `delivered`, `homesDelivered`, `record`).
  const delivered = summaries.filter(isDelivered);
  const record = rows
    .flatMap((r): (DeliveryRow & { sort: number; onTime: boolean })[] => {
      const p = summaries.find((s) => s.id === r.id)!;
      if (!isDelivered(p) || !r.deliveryRecord) return [];
      const { promised, handedOver, result } = r.deliveryRecord;
      return [
        {
          id: p.id,
          slug: p.slug,
          name: p.name,
          area: p.area,
          units: totalUnits(p),
          promised,
          handedOver,
          result,
          sort: p.handoverSort,
          onTime: handedOverOnTime(r.deliveryRecord),
        },
      ];
    })
    .sort((a, b) => b.sort - a.sort);

  // The launch spotlight: the first published project flagged for it.
  const spot = rows.find((r) => r.spotlight);
  let spotlight: ProjectSpotlight | null = null;
  if (spot) {
    const p = summaries.find((s) => s.id === spot.id)!;
    const launch: ProjectLaunch = spot.launch ?? {};
    const [signups] = await db
      .select({ n: count() })
      .from(leads)
      .where(
        and(
          eq(leads.captureForm, 'launch_list'),
          eq(leads.projectId, spot.id),
          isNull(leads.deletedAt),
          isNull(leads.duplicateOf),
        ),
      );
    const cover = photo(spot.coverMediaId);
    const year = handoverYear(p);
    spotlight = {
      id: p.id,
      slug: p.slug,
      name: p.name,
      area: p.area,
      status: p.status,
      image: cover ? { ...cover, alt: launch.imageAlt?.en ?? cover.alt } : null,
      pitch: launch.pitch?.en ?? p.tagline,
      launchAt: p.launchAt,
      onList: (launch.signupsBeforeCrm ?? 0) + Number(signups?.n ?? 0),
      earlyBirdPercent: launch.earlyBirdPercent ?? null,
      facts: [
        `From ${fromText(p)}`,
        unitTypesPhrase(p.unitTypes),
        year ? `Expected handover ${year}` : `Handover ${p.handover}`,
      ].join(' · '),
    };
  }

  return {
    projects: summaries,
    areas: orderProjectAreas(summaries.map((p) => p.area)).map((name) => ({ name, slug: slugify(name) })),
    hero: photo(typeof heroId === 'string' ? heroId : null),
    figures: {
      projects: summaries.length,
      delivered: delivered.length,
      homesHandedOver: delivered.filter((p) => p.type !== 'commercial').reduce((a, p) => a + totalUnits(p), 0),
      underConstruction: summaries.filter((p) => p.status === 'under_construction').length,
      onTime: `${record.filter((r) => r.onTime).length} / ${record.length}`,
      allOnTime: delivered.length > 0 && record.length === delivered.length && record.every((r) => r.onTime),
    },
    record: record.map(({ sort: _sort, onTime: _onTime, ...row }) => row),
    spotlight,
  };
}

/**
 * The Projects list's data, cached across requests and builds until the CRM revalidates one of PROJECTS_TAGS. The
 * spotlight's "On the list" counts the website's launch-list sign-ups too, so the entry also expires every 10 minutes.
 */
export const getProjectsPage = unstable_cache(loadProjectsPage, ['site-projects'], {
  tags: PROJECTS_TAGS,
  revalidate: 600,
});
