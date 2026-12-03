// Everything the property page (Property.dc.html, `/properties/[id]`) shows from the database, for every published
// listing, in one cached read:
// - the listing: name, type, building, status from its unit (units.status: the single source of truth, Req §6),
//   completion from its project, gallery (listing_images, with their labels), overview, parking
// - the unit-type picker and floor-plan tabs: every unit type of its project in the same use (homes or commercial),
//   each with the facts of one of its units (the listing's own, else that type's published listing, else an available
//   unit), its availability (unit_type_availability, computed from units) and its floor plans (floor_plans)
// - the project's amenity tiles, address line and location map, brochure title (Property.dc.html via the seed)
// - the related cards (relatedListings(): same area and type, featured), with their cover photos
// The CRM revalidates the tags it changes (`listings` on any unit or listing change, `projects`).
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
  paymentPlans,
  projects,
  unitTypeAvailability,
  unitTypeFloorPlans,
  unitTypes,
  units,
} from '@/server/db/schema';
import type { L10n, UnitStatus } from '@/server/db/schema/_shared';
import { validTerms, type LoanTerms } from '@/lib/loan';
import { planDrawing } from '@/lib/site/property-search';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import { completionOf, isCommercial, priceMillions, type UnitCategory } from '@/lib/site/listing-text';
import {
  amenityIconFor,
  bedsFact,
  floorText,
  relatedFacts,
  relatedListings,
  typeStatus,
  type PropertyPageData,
  type PropertyUnit,
  type UnitPlan,
} from '@/lib/site/property-page';
import { typeLabelOf } from '@/lib/site/property-search';
import { listingPriceText, listingSeoDescription, listingSeoTitle } from '@/lib/site/listing-seo';
import { placeOf } from '@/lib/site/geo';
import { slugify } from '@/lib/slug';

export const PROPERTY_TAGS = ['listings', 'projects'];

const num = (v: number | string | null): number => (v === null ? 0 : Number(v));

/** The listing's loan terms, when it is offered with a loan, all three are set, and the home is still available. */
function loanOf(r: {
  status: string;
  loanAvailable: boolean;
  loanMinDownPercent: number | null;
  loanMaxYears: number | null;
  loanRatePercent: number | string | null;
}): LoanTerms | null {
  if (!r.loanAvailable || r.status !== 'available') return null;
  if (r.loanMinDownPercent === null || r.loanMaxYears === null || r.loanRatePercent === null) return null;
  const terms = {
    minDownPercent: r.loanMinDownPercent,
    maxYears: r.loanMaxYears,
    ratePercent: Number(r.loanRatePercent),
  };
  return validTerms(terms) ? terms : null;
}

type UnitFacts = {
  floor: number | null;
  sizeM2: number | null;
  priceEtb: number | null;
  showPrice: boolean;
  planFlag: boolean;
};

async function loadProperties(): Promise<Record<Locale, Record<string, PropertyPageData>>> {
  const rows = await db
    .select({
      id: listings.id,
      title: listings.title,
      projectLabel: listings.projectLabel,
      handoverLabel: listings.handoverLabel,
      typeLabel: listings.typeLabel,
      planFlag: listings.paymentPlanAvailable,
      description: listings.description,
      overview: listings.overview,
      parking: listings.parking,
      coverMediaId: listings.coverMediaId,
      coverObjectPosition: listings.coverObjectPosition,
      showPrice: listings.showPrice,
      loanAvailable: listings.loanAvailable,
      loanMinDownPercent: listings.loanMinDownPercent,
      loanMaxYears: listings.loanMaxYears,
      loanRatePercent: listings.loanRatePercent,
      seoTitle: listings.seoTitle,
      seoDescription: listings.seoDescription,
      ogMediaId: listings.ogMediaId,
      featured: listings.featuredOnHome,
      sortOrder: listings.sortOrder,
      status: units.status,
      building: units.building,
      floor: units.floor,
      unitSize: units.sizeM2,
      unitPrice: units.priceEtb,
      unitTypeId: unitTypes.id,
      category: unitTypes.category,
      bedrooms: unitTypes.bedrooms,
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
      projectFloors: projects.floors,
      amenities: projects.amenities,
      amenityDetails: projects.amenityDetails,
      location: projects.location,
      brochureTitle: projects.brochureTitle,
      downPaymentPercent: paymentPlans.downPaymentPercent,
    })
    .from(listings)
    .innerJoin(units, eq(units.id, listings.unitId))
    .innerJoin(unitTypes, eq(unitTypes.id, units.unitTypeId))
    .innerJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(paymentPlans, eq(paymentPlans.projectId, projects.id))
    .where(eq(listings.published, true))
    .orderBy(asc(listings.sortOrder), asc(listings.id));
  if (!rows.length) return { en: {}, am: {} };

  const listingIds = rows.map((r) => r.id);
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  const [imageRows, typeRows, planRows] = await Promise.all([
    db
      .select({
        listingId: listingImages.listingId,
        mediaId: media.id,
        url: media.url,
        width: media.width,
        height: media.height,
        alt: media.alt,
        caption: listingImages.caption,
        objectPosition: listingImages.objectPosition,
      })
      .from(listingImages)
      .innerJoin(media, eq(media.id, listingImages.mediaId))
      .where(inArray(listingImages.listingId, listingIds))
      .orderBy(asc(listingImages.listingId), asc(listingImages.sort)),
    db
      .select({
        id: unitTypes.id,
        projectId: unitTypes.projectId,
        label: unitTypes.label,
        category: unitTypes.category,
        bedrooms: unitTypes.bedrooms,
        bathrooms: unitTypes.bathrooms,
        sizeM2: unitTypes.sizeM2,
        basePriceEtb: unitTypes.basePriceEtb,
        available: unitTypeAvailability.available,
        reserved: unitTypeAvailability.reserved,
      })
      .from(unitTypes)
      .leftJoin(unitTypeAvailability, eq(unitTypeAvailability.unitTypeId, unitTypes.id))
      .where(inArray(unitTypes.projectId, projectIds))
      .orderBy(asc(unitTypes.projectId), asc(unitTypes.sort), asc(unitTypes.id)),
    db
      .select({
        unitTypeId: unitTypeFloorPlans.unitTypeId,
        label: unitTypeFloorPlans.label,
        floorPlanId: floorPlans.id,
        rooms: floorPlans.rooms,
        fileUrl: media.url,
        fileMime: media.mime,
        fileWidth: media.width,
        fileHeight: media.height,
      })
      .from(unitTypeFloorPlans)
      .innerJoin(floorPlans, eq(floorPlans.id, unitTypeFloorPlans.floorPlanId))
      .leftJoin(media, eq(media.id, floorPlans.imageMediaId))
      .innerJoin(unitTypes, eq(unitTypes.id, unitTypeFloorPlans.unitTypeId))
      .where(inArray(unitTypes.projectId, projectIds))
      .orderBy(asc(unitTypeFloorPlans.unitTypeId), asc(unitTypeFloorPlans.sort)),
  ]);

  // Unit types no published listing shows: one of their units (available first, then the lowest price).
  const listedTypes = new Set(rows.map((r) => r.unitTypeId));
  const unlisted = typeRows.filter((t) => !listedTypes.has(t.id)).map((t) => t.id);
  const unitRows = unlisted.length
    ? await db
        .select({
          unitTypeId: units.unitTypeId,
          status: units.status,
          floor: units.floor,
          sizeM2: units.sizeM2,
          priceEtb: units.priceEtb,
        })
        .from(units)
        .where(and(inArray(units.unitTypeId, unlisted), eq(units.onWebsite, true)))
    : [];
  const statusRank: Record<UnitStatus, number> = { available: 0, reserved: 1, sold: 2 };
  const unitOfType = new Map<number, UnitFacts>();
  for (const u of [...unitRows].sort(
    (a, b) => statusRank[a.status] - statusRank[b.status] || num(a.priceEtb) - num(b.priceEtb),
  )) {
    if (!unitOfType.has(u.unitTypeId)) {
      unitOfType.set(u.unitTypeId, {
        floor: u.floor,
        sizeM2: u.sizeM2,
        priceEtb: u.priceEtb,
        showPrice: true,
        planFlag: true,
      });
    }
  }

  // Related cards' covers (with alt text).
  const coverIds = [...new Set(rows.map((r) => r.coverMediaId).filter((id): id is string => !!id))];
  const coverRows = coverIds.length
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
        .from(media)
        .where(inArray(media.id, coverIds))
    : [];

  const plansOfType = new Map<number, UnitPlan[]>();
  for (const p of planRows) {
    const list = plansOfType.get(p.unitTypeId) ?? [];
    list.push({
      label: p.label,
      floorPlanId: p.floorPlanId,
      m2: p.rooms.reduce((sum, r) => sum + r.areaM2, 0),
      rooms: p.rooms,
      drawing: planDrawing({ url: p.fileUrl, mime: p.fileMime, width: p.fileWidth, height: p.fileHeight }),
    });
    plansOfType.set(p.unitTypeId, list);
  }

  const build = (locale: Locale): Record<string, PropertyPageData> => {
    const text = (v: L10n | null | undefined) => pickL10n(v, locale);
    const rowName = (r: (typeof rows)[number]) => r.projectLabel ?? r.projectName;
    const completion = (r: (typeof rows)[number]) => completionOf(r.projectStatus, r.projectHandover, r.handoverLabel);

    // The facts a unit type shows on a listing's page: the listing's own unit for its type; else the type's published
    // listing (available first, then the listings' order); else one of its units.
    const factsFor = (r: (typeof rows)[number], typeId: number): UnitFacts | null => {
      const own = (l: (typeof rows)[number]): UnitFacts => ({
        floor: l.floor,
        sizeM2: l.unitSize,
        priceEtb: l.unitPrice,
        showPrice: l.showPrice,
        planFlag: l.planFlag,
      });
      if (typeId === r.unitTypeId) return own(r);
      const listed = rows
        .filter((l) => l.unitTypeId === typeId)
        .sort((a, b) => statusRank[a.status] - statusRank[b.status] || a.sortOrder - b.sortOrder)[0];
      return listed ? own(listed) : (unitOfType.get(typeId) ?? null);
    };

    const pages: Record<string, PropertyPageData> = {};
    for (const r of rows) {
      const category = r.category as UnitCategory;
      const commercial = isCommercial(category);
      const types = typeRows.filter(
        (t) => t.projectId === r.projectId && isCommercial(t.category as UnitCategory) === commercial,
      );
      const unitOptions = types.map((t): PropertyUnit => {
        const f = factsFor(r, t.id);
        const price = f?.priceEtb ?? t.basePriceEtb;
        const hidden = f ? !f.showPrice : false;
        return {
          name: t.label,
          beds: bedsFact(t.category as UnitCategory, t.bedrooms),
          baths: t.bathrooms === null ? '—' : String(t.bathrooms),
          m2: num(f?.sizeM2 ?? t.sizeM2),
          floor: floorText(f?.floor ?? null, t.label, r.projectFloors),
          price: hidden || price === null ? null : price,
          plan: (f?.planFlag ?? true) && r.downPaymentPercent !== null,
          status: typeStatus({ available: num(t.available), reserved: num(t.reserved) }),
          plans: plansOfType.get(t.id) ?? [],
        };
      });

      const images = imageRows.filter((i) => i.listingId === r.id);
      const cover = coverRows.find((m) => m.id === r.coverMediaId);
      const photos = (images.length ? images : cover ? [{ ...cover, caption: null, objectPosition: null }] : []).map(
        (img, i) => ({
          url: img.url,
          width: img.width,
          height: img.height,
          caption: text(img.caption),
          alt: text(img.caption) || text(img.alt),
          objectPosition: img.objectPosition ?? (i === 0 ? r.coverObjectPosition : null) ?? 'center',
        }),
      );

      // The link preview's photo: the listing's choice among its photos, else the cover.
      const preview =
        images.find((i) => i.mediaId === r.ogMediaId) ??
        images[0] ??
        (cover ? { ...cover, caption: null as L10n | null } : undefined);
      const location = r.location;
      const near = text(location?.near);
      const map = location?.map;
      const place = placeOf(r);
      const done = completion(r);

      const related = relatedListings(
        {
          id: r.id,
          projectId: r.projectId,
          name: rowName(r),
          area: r.area,
          category,
          status: r.status,
          featured: r.featured,
          order: r.sortOrder,
        },
        rows.map((l) => ({
          id: l.id,
          projectId: l.projectId,
          name: rowName(l),
          area: l.area,
          category: l.category as UnitCategory,
          status: l.status,
          featured: l.featured,
          order: l.sortOrder,
          row: l,
        })),
      ).map(({ row: l }) => {
        const img = coverRows.find((m) => m.id === l.coverMediaId);
        const price = l.unitPrice;
        return {
          id: l.id,
          name: rowName(l),
          image: img ? { url: img.url, width: img.width, height: img.height } : null,
          alt: text(img?.alt),
          objectPosition: l.coverObjectPosition ?? 'center',
          status: l.status,
          facts: relatedFacts(
            l.category as UnitCategory,
            l.bedrooms,
            num(l.unitSize ?? l.typeSize),
            completion(l).label,
          ),
          price: l.showPrice && price !== null ? `ETB ${priceMillions(price)}` : 'Price on request',
          // The design's reserved card: "Join the waitlist →" to Home's contact form.
          href: l.status === 'available' ? `/properties/${l.id}` : '/#contact',
          link: l.status === 'available' ? 'View details →' : 'Join the waitlist →',
        };
      });

      pages[r.id] = {
        id: r.id,
        name: rowName(r),
        unitName: text(r.title),
        area: r.area,
        areaSlug: slugify(r.area),
        type: typeLabelOf(category, r.typeLabel),
        building: r.building,
        status: r.status,
        completion: done.label,
        ready: done.ready,
        photos,
        units: unitOptions,
        unitIndex: Math.max(
          0,
          types.findIndex((t) => t.id === r.unitTypeId),
        ),
        parking: r.parking,
        overview: text(r.overview) || text(r.description),
        amenities: r.amenityDetails
          ? r.amenityDetails.map((a) => ({ icon: a.icon, label: text(a.label) }))
          : (r.amenities ?? []).map((a) => ({ icon: amenityIconFor(a), label: a })),
        address: `${r.area}${near ? `, ${near}` : ''} · Addis Ababa`,
        map: place
          ? {
              description: text(map?.description) || `Map showing ${r.projectName} in ${r.area}, Addis Ababa`,
              place,
              places: (map?.places ?? []).map((p) => ({
                label: p.minutes === null ? text(p.name) : `${text(p.name)} · ~${p.minutes} min`,
              })),
            }
          : null,
        brochureTitle: r.brochureTitle ?? `${r.projectName} brochure`,
        permitMatch: `Matched to ${r.building ?? r.projectName}`,
        related,
        loan: loanOf(r),
        description: text(r.description),
        seo: {
          title: listingSeoTitle({
            seoTitle: text(r.seoTitle),
            unit: text(r.title),
            area: r.area,
            priceText: listingPriceText(r.unitPrice ?? r.typePrice, r.showPrice),
          }),
          description: listingSeoDescription({
            seoDescription: text(r.seoDescription),
            description: text(r.description),
          }),
          image: preview
            ? {
                url: preview.url,
                width: preview.width,
                height: preview.height,
                alt: text(preview.caption) || text(preview.alt),
              }
            : null,
        },
      };
    }
    return pages;
  };
  return { en: build('en'), am: build('am') };
}

/** Every published listing's page data, cached across requests and builds until the CRM revalidates PROPERTY_TAGS. */
const getProperties = unstable_cache(loadProperties, ['site-property-pages'], { tags: PROPERTY_TAGS });

/** One published listing's page (`id` as stored, e.g. "GS-P-0142"), or null. */
export async function getPropertyPage(id: string, locale: Locale): Promise<PropertyPageData | null> {
  return (await getProperties())[locale][id] ?? null;
}

/** The IDs of every published listing (the page's static params). */
export async function getPublishedListingIds(): Promise<string[]> {
  return Object.keys((await getProperties()).en);
}
