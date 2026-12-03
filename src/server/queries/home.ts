// Everything Home (Main.dc.html) shows from the database, in one cached read:
// - "Available now": published listings featured on Home, worded from their unit, unit type and project (units.status
//   is the single source of truth, Req §6)
// - the payment-plan calculator's homes: the available, non-commercial featured homes whose project has a plan
// - "Delivered, not promised": the projects of Home's `delivered` section, with their delivery record and unit count
// - Insights: the three latest published articles
// - Why Galaxy Star: the company figures (companyFigures(), src/server/queries/company.ts: calculated from the
//   projects, as About and the Projects list show them, unless the CRM sets them by hand)
// - the photos of Home's static sections (page_sections, page `home`), the hero copy the CRM published (Home & pages:
//   `hero` content `copy.en|am`; messages/*.json when unset), the sections it hid (`visible`), and Home's search title,
//   description and share image (pages.seo `home`)
// The CRM revalidates the tags it changes (`listings` on any unit or listing change, `projects`, `articles`,
// `settings`, `pages`).
import 'server-only';
import { and, asc, count, desc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import {
  articles,
  listings,
  media,
  pageSections,
  pages,
  paymentPlans,
  projects,
  unitTypes,
  units,
  type UnitStatus,
} from '@/server/db/schema';
import { ARTICLE_CATEGORY_LABEL, articleHref } from '@/lib/site/articles';
import { heroFromJson, type HeroCopy } from '@/lib/site/home-hero';
import {
  STATUS_BADGE,
  bathsText,
  bedsText,
  completionOf,
  homePlanText,
  homeTag,
  isCommercial,
  priceMillions,
  typeText,
  type UnitCategory,
} from '@/lib/site/listing-text';
import { companyFigures } from './company';
import type { MediaRef } from './menu';

export const HOME_TAGS = ['listings', 'projects', 'articles', 'settings', 'pages'];

/** A photo with its alt text (media.alt, English). */
export type HomeImage = MediaRef & { alt: string };

export type HomeListing = {
  id: string;
  /** The card title: the listing's building/collection name, else its project's ("Bole Sky Residences"). */
  name: string;
  projectId: string;
  /** True when `name` is the project's own name (the contact form then sends the project). */
  isProjectName: boolean;
  area: string;
  type: string;
  beds: string;
  baths: string;
  bedrooms: number | null;
  m2: number | null;
  priceEtb: number | null;
  /** "21.4M", or null when the price is hidden ("Price on request"). */
  price: string | null;
  status: UnitStatus;
  statusLabel: string;
  statusCls: string;
  tag: string;
  plan: string;
  /** Home's filter chips (Main.dc.html `tests`). */
  ready: boolean;
  commercial: boolean;
  hasPlan: boolean;
  image: HomeImage | null;
  objectPosition: string | null;
};

export type DeliveredProject = {
  id: string;
  name: string;
  href: string;
  /** "Ayat · 40 homes · Handed over Dec 2025, on time" */
  summary: string;
  image: HomeImage | null;
};

export type HomeArticle = {
  id: string;
  title: string;
  tag: string;
  /** "6 min read" */
  meta: string;
  href: string;
  image: HomeImage | null;
  objectPosition: string | null;
};

export type HomeSections = {
  hero: {
    image: HomeImage | null;
    inset: HomeImage | null;
    thumb: HomeImage | null;
    /** The copy published from the CRM, per language (else the messages). */
    copy: { en: HeroCopy | null; am: HeroCopy | null };
  };
  walk: { scenes: (HomeImage | null)[]; backdrop: HomeImage | null; listingHref: string };
  band: { image: HomeImage | null; listingHref: string };
  contact: { image: HomeImage | null };
  /**
   * The card groups the CRM manages (src/lib/site/content-lists.ts), as stored: undefined until one is published
   * (the components then show the design's items).
   */
  lists: { ticker: unknown; cards: unknown; steps: unknown; stories: unknown };
};

export type HomeData = {
  listings: HomeListing[];
  /** The calculator's homes (Main.dc.html "Home" select), cheapest first. */
  planHomes: { id: string; label: string; priceEtb: number }[];
  delivered: DeliveredProject[];
  projectCount: number;
  articles: HomeArticle[];
  figures: { projectsDelivered: string; homesHandedOver: string };
  sections: HomeSections;
  /** Sections the CRM hid (page_sections `visible` off): 'ticker', 'why', 'properties', 'delivered', 'plan', 'insights'. */
  hidden: string[];
  /** Home's search title, description and share image (pages.seo `home`); nulls when unset. */
  seo: {
    title: { en?: string; am?: string } | null;
    description: { en?: string; am?: string } | null;
    image: HomeImage | null;
  };
};

type SectionContent = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Units of a delivered project: "40 homes" (townhouses), "24 villas", "144 units" (Main.dc.html). */
const UNIT_NOUN: Record<string, string> = { villas: 'villas', townhouses: 'homes' };

async function loadHome(): Promise<HomeData> {
  const now = new Date();
  const [listingRows, sectionRows, figures, articleRows, [projectTotal], [pageRow]] = await Promise.all([
    db
      .select({
        id: listings.id,
        projectLabel: listings.projectLabel,
        handoverLabel: listings.handoverLabel,
        showPrice: listings.showPrice,
        coverMediaId: listings.coverMediaId,
        coverObjectPosition: listings.coverObjectPosition,
        status: units.status,
        unitSize: units.sizeM2,
        unitPrice: units.priceEtb,
        unitTypeLabel: unitTypes.label,
        category: unitTypes.category,
        bedrooms: unitTypes.bedrooms,
        bathrooms: unitTypes.bathrooms,
        typeSize: unitTypes.sizeM2,
        typePrice: unitTypes.basePriceEtb,
        projectId: projects.id,
        projectName: projects.name,
        area: projects.area,
        projectStatus: projects.status,
        projectHandover: projects.handoverLabel,
        downPaymentPercent: paymentPlans.downPaymentPercent,
      })
      .from(listings)
      .innerJoin(units, eq(units.id, listings.unitId))
      .innerJoin(unitTypes, eq(unitTypes.id, units.unitTypeId))
      .innerJoin(projects, eq(projects.id, units.projectId))
      .leftJoin(paymentPlans, eq(paymentPlans.projectId, projects.id))
      .where(and(eq(listings.published, true), eq(listings.featuredOnHome, true)))
      .orderBy(asc(listings.homeSort), asc(listings.sortOrder), asc(listings.id)),
    db
      .select({ key: pageSections.key, content: pageSections.content, visible: pageSections.visible })
      .from(pageSections)
      .where(eq(pageSections.pageKey, 'home')),
    companyFigures(),
    db
      .select({
        id: articles.id,
        slug: articles.slug,
        category: articles.category,
        title: articles.title,
        readMinutes: articles.readMinutes,
        coverMediaId: articles.coverMediaId,
        coverObjectPosition: articles.coverObjectPosition,
      })
      .from(articles)
      .where(and(eq(articles.status, 'published'), isNotNull(articles.publishAt), lte(articles.publishAt, now)))
      .orderBy(desc(articles.publishAt), asc(articles.id))
      .limit(3),
    db.select({ n: count() }).from(projects).where(eq(projects.published, true)),
    db.select({ seo: pages.seo }).from(pages).where(eq(pages.key, 'home')),
  ]);

  const section = new Map(sectionRows.map((s) => [s.key, (s.content ?? {}) as SectionContent]));
  const pageSeo = pageRow?.seo ?? null;
  const deliveredIds = strs(section.get('delivered')?.projectIds);
  const deliveredRows = deliveredIds.length
    ? await db
        .select({
          id: projects.id,
          slug: projects.slug,
          name: projects.name,
          area: projects.area,
          type: projects.type,
          deliveryRecord: projects.deliveryRecord,
          coverMediaId: projects.coverMediaId,
        })
        .from(projects)
        .where(
          and(inArray(projects.id, deliveredIds), eq(projects.published, true), isNotNull(projects.deliveryRecord)),
        )
    : [];
  const unitCounts = deliveredIds.length
    ? await db
        .select({ projectId: units.projectId, n: count() })
        .from(units)
        .where(inArray(units.projectId, deliveredIds))
        .groupBy(units.projectId)
    : [];

  // Every photo the page shows, in one query.
  const s = (key: string) => section.get(key) ?? {};
  const mediaIds = new Set<string>(
    [
      ...listingRows.map((l) => l.coverMediaId),
      ...deliveredRows.map((p) => p.coverMediaId),
      ...articleRows.map((a) => a.coverMediaId),
      str(s('hero').image),
      str(s('hero').inset),
      str(s('hero').thumb),
      ...strs(s('walk').scenes),
      str(s('walk').backdrop),
      str(s('band').image),
      str(s('contact').image),
      pageSeo?.ogImageMediaId,
    ].filter((id): id is string => !!id),
  );
  const mediaRows = mediaIds.size
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
        .from(media)
        .where(inArray(media.id, [...mediaIds]))
    : [];
  const images = new Map(
    mediaRows.map((m) => [m.id, { url: m.url, width: m.width, height: m.height, alt: m.alt?.en ?? '' }]),
  );
  const image = (id: string | null | undefined): HomeImage | null => (id ? (images.get(id) ?? null) : null);
  const listingHref = (id: string | null) => (id ? `/properties/${id}` : '/properties');

  const homeListings = listingRows.map((l): HomeListing => {
    const category = l.category as UnitCategory;
    const completion = completionOf(l.projectStatus, l.projectHandover, l.handoverLabel);
    const priceEtb = l.unitPrice ?? l.typePrice;
    const badge = STATUS_BADGE[l.status];
    return {
      id: l.id,
      name: l.projectLabel ?? l.projectName,
      projectId: l.projectId,
      isProjectName: !l.projectLabel,
      area: l.area,
      type: typeText(category, l.unitTypeLabel),
      beds: bedsText(category, l.bedrooms),
      baths: bathsText(category, l.bathrooms),
      bedrooms: l.bedrooms,
      m2: l.unitSize ?? l.typeSize,
      priceEtb,
      price: l.showPrice && priceEtb !== null ? priceMillions(priceEtb) : null,
      status: l.status,
      statusLabel: badge.label,
      statusCls: badge.cls,
      tag: homeTag(category, completion),
      plan: homePlanText(l.status, category, completion, l.downPaymentPercent),
      ready: completion.ready,
      commercial: isCommercial(category),
      hasPlan: l.downPaymentPercent !== null,
      image: image(l.coverMediaId),
      objectPosition: l.coverObjectPosition,
    };
  });

  const planHomes = homeListings
    .filter((l) => l.status === 'available' && !l.commercial && l.hasPlan && l.priceEtb !== null && l.price)
    .sort((a, b) => a.priceEtb! - b.priceEtb!)
    .map((l) => ({ id: l.id, label: `${l.name} · ${l.beds} · ETB ${l.price}`, priceEtb: l.priceEtb! }));

  const unitsOf = new Map(unitCounts.map((u) => [u.projectId, Number(u.n)]));
  const delivered = deliveredIds.flatMap((id): DeliveredProject[] => {
    const p = deliveredRows.find((r) => r.id === id);
    if (!p?.deliveryRecord) return [];
    const { handedOver, result } = p.deliveryRecord;
    const noun = UNIT_NOUN[p.type] ?? 'units';
    return [
      {
        id: p.id,
        name: p.name,
        href: `/projects/${p.slug}`,
        summary: `${p.area} · ${unitsOf.get(p.id) ?? 0} ${noun} · Handed over ${handedOver}, ${result.toLowerCase()}`,
        image: image(p.coverMediaId),
      },
    ];
  });

  return {
    listings: homeListings,
    planHomes,
    delivered,
    projectCount: Number(projectTotal?.n ?? 0),
    articles: articleRows.map((a) => ({
      id: a.id,
      title: a.title.en,
      tag: ARTICLE_CATEGORY_LABEL[a.category],
      meta: a.readMinutes ? `${a.readMinutes} min read` : '',
      href: articleHref(a.slug),
      image: image(a.coverMediaId),
      objectPosition: a.coverObjectPosition,
    })),
    figures: {
      projectsDelivered: figures.projectsDelivered,
      homesHandedOver: figures.homesHandedOver,
    },
    sections: {
      hero: {
        image: image(str(s('hero').image)),
        inset: image(str(s('hero').inset)),
        thumb: image(str(s('hero').thumb)),
        copy: {
          en: heroFromJson((s('hero').copy as SectionContent | undefined)?.en),
          am: heroFromJson((s('hero').copy as SectionContent | undefined)?.am),
        },
      },
      walk: {
        scenes: strs(s('walk').scenes).map((id) => image(id)),
        backdrop: image(str(s('walk').backdrop)),
        listingHref: listingHref(str(s('walk').listingId)),
      },
      band: { image: image(str(s('band').image)), listingHref: listingHref(str(s('band').listingId)) },
      contact: { image: image(str(s('contact').image)) },
      lists: {
        ticker: s('ticker').items ?? null,
        cards: s('why').cards ?? null,
        steps: s('why').steps ?? null,
        stories: s('delivered').stories ?? null,
      },
    },
    hidden: sectionRows.filter((r) => !r.visible).map((r) => r.key),
    seo: {
      title: pageSeo?.title ?? null,
      description: pageSeo?.description ?? null,
      image: image(pageSeo?.ogImageMediaId),
    },
  };
}

/** Home's data, cached across requests and builds until the CRM revalidates one of HOME_TAGS. */
export const getHomeData = unstable_cache(loadHome, ['site-home'], { tags: HOME_TAGS });
