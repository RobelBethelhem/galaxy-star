// Everything the Properties search (Properties.dc.html) shows from the database, in one cached read:
// - every published listing, worded from its unit (price, size, units.status: the single source of truth, Req §6),
//   unit type (beds, baths), project (area, completion, payment plan) and its own fields (title, building name, type
//   label, amenities, photos, map position, description, payment-plan flag)
// - the quick view's floor plans: every unit type of the listing's project in the same use (homes or commercial), or
//   for villas and townhouses the floors of the listing's own unit type, with their indicative room layouts
// - the areas, in the design's order
// - the hero photo (page_sections, page `properties`)
// The CRM revalidates the tags it changes (`listings` on any unit or listing change, `projects`, `pages`).
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { SITE_POINT } from '@/server/sites/point';
import {
  floorPlans,
  listingImages,
  listings,
  media,
  pageSections,
  paymentPlans,
  projects,
  unitTypeFloorPlans,
  unitTypes,
  units,
} from '@/server/db/schema';
import { completionOf, isCommercial, type UnitCategory } from '@/lib/site/listing-text';
import {
  orderAreas,
  typeLabelOf,
  type PlanGroup,
  planDrawing,
  type PlanDrawing,
  type PlanRoom,
  type PropertiesSearchData,
  type SearchListing,
  type SearchPhoto,
} from '@/lib/site/property-search';
import { placeOf } from '@/lib/site/geo';
import { slugify } from '@/lib/slug';
import type { HomeImage } from './home';

export const PROPERTIES_TAGS = ['listings', 'projects', 'pages'];

export type PropertiesData = PropertiesSearchData & {
  /** The hero's background photo (page_sections `properties` / `hero`). */
  hero: HomeImage | null;
  /** Listings for sale (not sold): the hero's "N homes and commercial spaces". */
  forSale: number;
};

const num = (v: number | string | null): number => (v === null ? 0 : Number(v));

async function loadProperties(): Promise<PropertiesData> {
  const rows = await db
    .select({
      id: listings.id,
      title: listings.title,
      projectLabel: listings.projectLabel,
      handoverLabel: listings.handoverLabel,
      typeLabel: listings.typeLabel,
      planFlag: listings.paymentPlanAvailable,
      description: listings.description,
      amenities: listings.amenities,
      coverMediaId: listings.coverMediaId,
      coverObjectPosition: listings.coverObjectPosition,
      mapPosition: listings.mapPosition,
      showPrice: listings.showPrice,
      showOnMap: listings.showOnMap,
      allowCompare: listings.allowCompare,
      sortOrder: listings.sortOrder,
      status: units.status,
      unitSize: units.sizeM2,
      unitPrice: units.priceEtb,
      unitTypeId: unitTypes.id,
      unitTypeLabel: unitTypes.label,
      category: unitTypes.category,
      bedrooms: unitTypes.bedrooms,
      bathrooms: unitTypes.bathrooms,
      typeSize: unitTypes.sizeM2,
      typePrice: unitTypes.basePriceEtb,
      projectId: projects.id,
      projectName: projects.name,
      area: projects.area,
      lat: projects.lat,
      lng: projects.lng,
      ...SITE_POINT,
      projectStatus: projects.status,
      projectHandover: projects.handoverLabel,
      downPaymentPercent: paymentPlans.downPaymentPercent,
    })
    .from(listings)
    .innerJoin(units, eq(units.id, listings.unitId))
    .innerJoin(unitTypes, eq(unitTypes.id, units.unitTypeId))
    .innerJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(paymentPlans, eq(paymentPlans.projectId, projects.id))
    .where(eq(listings.published, true))
    .orderBy(asc(listings.sortOrder), asc(listings.id));

  const listingIds = rows.map((r) => r.id);
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  const [imageRows, typeRows, heroRows] = await Promise.all([
    listingIds.length
      ? db
          .select({ listingId: listingImages.listingId, url: media.url, width: media.width, height: media.height })
          .from(listingImages)
          .innerJoin(media, eq(media.id, listingImages.mediaId))
          .where(inArray(listingImages.listingId, listingIds))
          .orderBy(asc(listingImages.listingId), asc(listingImages.sort))
      : [],
    projectIds.length
      ? db
          .select({
            id: unitTypes.id,
            projectId: unitTypes.projectId,
            label: unitTypes.label,
            category: unitTypes.category,
            sizeM2: unitTypes.sizeM2,
            basePriceEtb: unitTypes.basePriceEtb,
            planLabel: unitTypeFloorPlans.label,
            floorPlanId: floorPlans.id,
            rooms: floorPlans.rooms,
            fileUrl: media.url,
            fileMime: media.mime,
            fileWidth: media.width,
            fileHeight: media.height,
          })
          .from(unitTypes)
          .innerJoin(unitTypeFloorPlans, eq(unitTypeFloorPlans.unitTypeId, unitTypes.id))
          .innerJoin(floorPlans, eq(floorPlans.id, unitTypeFloorPlans.floorPlanId))
          .leftJoin(media, eq(media.id, floorPlans.imageMediaId))
          .where(inArray(unitTypes.projectId, projectIds))
          .orderBy(asc(unitTypes.projectId), asc(unitTypes.sort), asc(unitTypes.id), asc(unitTypeFloorPlans.sort))
      : [],
    db
      .select({ content: pageSections.content })
      .from(pageSections)
      .where(and(eq(pageSections.pageKey, 'properties'), eq(pageSections.key, 'hero'), eq(pageSections.visible, true))),
  ]);

  // Photos: covers and galleries (listing_images, cover first) and the hero.
  const heroId = (heroRows[0]?.content as { image?: unknown } | undefined)?.image;
  const mediaIds = [...rows.map((r) => r.coverMediaId), ...(typeof heroId === 'string' ? [heroId] : [])].filter(
    (id): id is string => !!id,
  );
  const mediaRows = mediaIds.length
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
        .from(media)
        .where(inArray(media.id, [...new Set(mediaIds)]))
    : [];
  const photo = (id: string | null): (SearchPhoto & { alt: string }) | null => {
    const m = id ? mediaRows.find((r) => r.id === id) : undefined;
    return m ? { url: m.url, width: m.width, height: m.height, alt: m.alt?.en ?? '' } : null;
  };
  const galleries = new Map<string, SearchPhoto[]>();
  for (const img of imageRows) {
    const list = galleries.get(img.listingId) ?? [];
    list.push({ url: img.url, width: img.width, height: img.height });
    galleries.set(img.listingId, list);
  }

  // Floor plans: the plans of each unit type, and each listing's tabs.
  const floorPlanRooms: Record<string, PlanRoom[]> = {};
  const floorPlanDrawings: Record<string, PlanDrawing> = {};
  const plansOfType = new Map<number, { label: string; floorPlanId: string }[]>();
  for (const t of typeRows) {
    floorPlanRooms[t.floorPlanId] = t.rooms;
    const drawing = planDrawing({ url: t.fileUrl, mime: t.fileMime, width: t.fileWidth, height: t.fileHeight });
    if (drawing) floorPlanDrawings[t.floorPlanId] = drawing;
    const list = plansOfType.get(t.id) ?? [];
    list.push({ label: t.planLabel, floorPlanId: t.floorPlanId });
    plansOfType.set(t.id, list);
  }
  const typesOfProject = new Map<string, typeof typeRows>();
  for (const t of typeRows) {
    const list = typesOfProject.get(t.projectId) ?? [];
    if (!list.some((x) => x.id === t.id)) list.push(t);
    typesOfProject.set(t.projectId, list);
  }
  const planGroups: Record<string, PlanGroup> = {};
  const roomArea = (planId: string) => (floorPlanRooms[planId] ?? []).reduce((sum, r) => sum + r.areaM2, 0);

  const searchListings = rows.map((r): SearchListing => {
    const category = r.category as UnitCategory;
    const completion = completionOf(r.projectStatus, r.projectHandover, r.handoverLabel);
    const priceEtb = r.unitPrice ?? r.typePrice;
    const ownPlans = plansOfType.get(r.unitTypeId) ?? [];
    let plans: string;
    let planIndex = 0;
    if (ownPlans.length > 1) {
      // A villa or townhouse: its own floors.
      plans = `type-${r.unitTypeId}`;
      planGroups[plans] ??= {
        name: r.projectName,
        floors: true,
        tabs: ownPlans.map((p) => ({
          label: p.label,
          unitType: r.unitTypeLabel,
          floorPlanId: p.floorPlanId,
          area: roomArea(p.floorPlanId),
          price: null,
        })),
      };
    } else {
      // Every unit type of the project with the same use (homes or commercial), one plan each.
      const commercial = isCommercial(category);
      plans = `project-${r.projectId}-${commercial ? 'commercial' : 'homes'}`;
      const types = (typesOfProject.get(r.projectId) ?? []).filter(
        (t) => isCommercial(t.category as UnitCategory) === commercial,
      );
      planGroups[plans] ??= {
        name: r.projectName,
        floors: false,
        tabs: types.map((t) => ({
          label: t.label,
          unitType: t.label,
          floorPlanId: plansOfType.get(t.id)![0]!.floorPlanId,
          area: t.sizeM2 === null ? null : num(t.sizeM2),
          price: t.basePriceEtb,
        })),
      };
      planIndex = Math.max(
        0,
        types.findIndex((t) => t.id === r.unitTypeId),
      );
    }
    const cover = photo(r.coverMediaId);
    const gallery = galleries.get(r.id) ?? [];
    return {
      id: r.id,
      name: r.projectLabel ?? r.projectName,
      unitName: r.title.en,
      category,
      type: typeLabelOf(category, r.typeLabel),
      area: r.area,
      areaSlug: slugify(r.area),
      price: r.showPrice && priceEtb !== null ? priceEtb : null,
      beds: r.bedrooms ?? 0,
      baths: r.bathrooms ?? 0,
      m2: num(r.unitSize ?? r.typeSize),
      status: r.status,
      ready: completion.ready,
      completion: completion.label,
      plan: r.planFlag && r.downPaymentPercent !== null,
      amenities: r.amenities ?? [],
      image: cover ? { url: cover.url, width: cover.width, height: cover.height } : (gallery[0] ?? null),
      objectPosition: r.coverObjectPosition ?? 'center',
      gallery: gallery.length ? gallery : cover ? [cover] : [],
      map: r.showOnMap ? placeOf(r) : null,
      order: r.sortOrder,
      description: r.description?.en ?? '',
      allowCompare: r.allowCompare,
      plans,
      planIndex,
    };
  });

  return {
    listings: searchListings,
    planGroups,
    floorPlans: Object.fromEntries(
      Object.entries(floorPlanRooms).filter(([id]) =>
        Object.values(planGroups).some((g) => g.tabs.some((t) => t.floorPlanId === id)),
      ),
    ),
    floorPlanDrawings: Object.fromEntries(
      Object.entries(floorPlanDrawings).filter(([id]) =>
        Object.values(planGroups).some((g) => g.tabs.some((t) => t.floorPlanId === id)),
      ),
    ),
    areas: orderAreas(rows.map((r) => r.area)).map((name) => ({ name, slug: slugify(name) })),
    hero: photo(typeof heroId === 'string' ? heroId : null),
    forSale: searchListings.filter((l) => l.status !== 'sold').length,
  };
}

/** Properties' data, cached across requests and builds until the CRM revalidates one of PROPERTIES_TAGS. */
export const getPropertiesData = unstable_cache(loadProperties, ['site-properties'], { tags: PROPERTIES_TAGS });
