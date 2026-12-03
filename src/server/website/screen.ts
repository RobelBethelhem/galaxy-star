// Home & pages (design/CrmWebsite.dc.html): what the screen shows from the website's own sources.
// - Home's hero, in English and Amharic, as the website shows it (the copy published from this screen, page_sections
//   `home`/`hero` content `copy`, else messages/{en,am}.json "Home": what src/components/site/home/hero.tsx renders):
//   the kicker, the headline split at its gold word, the supporting text and the three calls to action.
// - Home's search title and description: `pages.seo` for `home` when the CRM has set them, else what the website
//   serves today (the site's name as the title, from the layout's title template; no description).
// - Unpublished changes: Home's page sections and SEO with a draft.
// - Home's photo slots (PHOTO_SLOTS: page_sections content, the share image in pages.seo), the media library's photos
//   to pick from (public images approved for the website), and the sections Home shows (page_sections `visible`).
// - The "Collections & media" counts: trust figures (and those awaiting a source document or publication),
//   testimonials (drafts, approved), Home's delivered-project slots (page_sections `home`/`delivered`), articles
//   (published; drafts and in review), FAQs (English, with an Amharic version), the media library (assets, not approved
//   for the website).
// Publishing: src/server/website/publish.ts (docs/qa/crm-website/README.md).
import 'server-only';
import { and, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  HIDEABLE_SECTIONS,
  PHOTO_PAGES,
  PHOTO_SLOT_KEYS,
  type HideableSection,
  type LibraryPhoto,
  type PhotoSlot,
  type SlotPhoto,
  type WebsiteData,
} from '@/lib/crm/website';
import catalogue from '@/lib/copy/catalogue.generated.json';
import type { PageTextPage } from '@/lib/crm/page-text';
import type { Lang } from '@/lib/site/home-hero';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { PageSeo } from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { readCopyStore } from '@/server/copy/store';
import { mediaUses } from '@/server/media/library';
import { readLayouts } from './layout-store';
import en from '../../../messages/en.json';
import { contactDetails } from './contact';
import { lastLinksCheck } from './links-check';
import { socialLinks } from './social';
import { readLists } from './lists';
import { readPeople } from './people';
import { HERO_DEFAULTS, PEOPLE_FOLDER, slotMediaId, storedHero, type SectionsByPage } from './publish';

const SITE_NAME = en.Metadata.siteName;
/** The media library's photos offered in the pickers, newest first. */
const LIBRARY_LIMIT = 400;

type MediaFields = {
  id: string;
  url: string;
  alt: unknown;
  width: number | null;
  height: number | null;
  folder?: string | null;
};
const photoOf = (m: MediaFields): SlotPhoto => ({
  id: m.id,
  url: m.url,
  alt: (m.alt as { en?: string } | null)?.en ?? '',
  width: m.width,
  height: m.height,
  ...(m.folder === PEOPLE_FOLDER && { portrait: true }),
});

/** The first published home, project and article: what the page editor previews their pages with. */
async function samplePages(db: DbOrTx): Promise<WebsiteData['samples']> {
  const [[listing], [project], [article]] = await Promise.all([
    db
      .select({ id: t.listings.id })
      .from(t.listings)
      .where(eq(t.listings.published, true))
      .orderBy(t.listings.sortOrder, t.listings.id)
      .limit(1),
    db
      .select({ slug: t.projects.slug })
      .from(t.projects)
      .where(eq(t.projects.published, true))
      .orderBy(t.projects.slug)
      .limit(1),
    db
      .select({ slug: t.articles.slug })
      .from(t.articles)
      .where(eq(t.articles.status, 'published'))
      .orderBy(desc(t.articles.publishAt), t.articles.slug)
      .limit(1),
  ]);
  return { property: listing?.id ?? null, project: project?.slug ?? null, article: article?.slug ?? null };
}

export async function loadWebsite(db: DbOrTx, user?: CrmUser): Promise<WebsiteData> {
  const [
    pageRows,
    sectionRows,
    draftSections,
    trust,
    testimonials,
    articles,
    faqs,
    media,
    library,
    contact,
    linksCheck,
    social,
    coverRows,
    people,
    lists,
  ] = await Promise.all([
    db.select({ seo: t.pages.seo, seoDraft: t.pages.seoDraft }).from(t.pages).where(eq(t.pages.key, 'home')),
    db
      .select({
        key: t.pageSections.key,
        content: t.pageSections.content,
        visible: t.pageSections.visible,
      })
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'home')),
    db
      .select({ n: count() })
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, 'home'), isNotNull(t.pageSections.draft))),
    db
      .select({
        n: count(),
        awaiting: sql<number>`sum(not ${t.trustFigures.published} or ${t.trustFigures.sourceMediaId} is null)`.mapWith(
          Number,
        ),
      })
      .from(t.trustFigures),
    db.select({ status: t.testimonials.status, n: count() }).from(t.testimonials).groupBy(t.testimonials.status),
    db.select({ status: t.articles.status, n: count() }).from(t.articles).groupBy(t.articles.status),
    db
      .select({
        n: count(),
        am: sql<number>`sum(coalesce(json_unquote(json_extract(${t.faqs.question}, '$.am')), '') <> '' and coalesce(json_unquote(json_extract(${t.faqs.answer}, '$.am')), '') <> '')`.mapWith(
          Number,
        ),
      })
      .from(t.faqs),
    db
      .select({
        n: count(),
        notApproved: sql<number>`sum(not ${t.media.approvedForWeb})`.mapWith(Number),
      })
      .from(t.media)
      .where(eq(t.media.private, false)),
    db
      .select({
        id: t.media.id,
        url: t.media.url,
        pathname: t.media.pathname,
        alt: t.media.alt,
        width: t.media.width,
        height: t.media.height,
        folder: t.media.folder,
      })
      .from(t.media)
      .where(and(eq(t.media.kind, 'image'), eq(t.media.private, false), eq(t.media.approvedForWeb, true)))
      .orderBy(desc(t.media.createdAt), t.media.pathname)
      .limit(LIBRARY_LIMIT),
    contactDetails(db),
    lastLinksCheck(db),
    socialLinks(db),
    db
      .select({ page: t.pageSections.pageKey, key: t.pageSections.key, content: t.pageSections.content })
      .from(t.pageSections)
      .where(
        inArray(
          t.pageSections.pageKey,
          PHOTO_PAGES.filter((p) => p !== 'home'),
        ),
      ),
    readPeople(db),
    readLists(db),
  ]);
  const page = pageRows[0];
  const pageSeo: PageSeo | null = page?.seo ?? null;
  const seoOf = (lang: Lang): [string, string] => {
    const s: PageSeo = pageSeo ?? {};
    return [s.title?.[lang] || s.title?.en || SITE_NAME, s.description?.[lang] || s.description?.en || ''];
  };
  const byStatus = <S extends string>(rows: { status: S; n: number }[], ...statuses: S[]) =>
    rows.filter((r) => statuses.includes(r.status)).reduce((n, r) => n + Number(r.n), 0);
  const sections = new Map(
    sectionRows.map((r) => [
      r.key,
      (r.content && typeof r.content === 'object' ? r.content : {}) as Record<string, unknown>,
    ]),
  );
  const deliveredIds = sections.get('delivered')?.projectIds;

  // Every page's sections, for the photo slots.
  const pagesContent: SectionsByPage = new Map([['home', sections]]);
  for (const r of coverRows) {
    if (!pagesContent.has(r.page)) pagesContent.set(r.page, new Map());
    pagesContent
      .get(r.page)!
      .set(r.key, (r.content && typeof r.content === 'object' ? r.content : {}) as Record<string, unknown>);
  }
  // Each slot's photo (most are in the library; a slot's own photo is read when it is not among them).
  const slotIds = Object.fromEntries(PHOTO_SLOT_KEYS.map((k) => [k, slotMediaId(pagesContent, pageSeo, k)])) as Record<
    PhotoSlot,
    string | null
  >;
  const known = new Map<string, SlotPhoto>(library.map((m) => [m.id, photoOf(m)]));
  const missing = [...new Set(Object.values(slotIds).filter((id): id is string => !!id && !known.has(id)))];
  if (missing.length) {
    const rows = await db
      .select({
        id: t.media.id,
        url: t.media.url,
        alt: t.media.alt,
        width: t.media.width,
        height: t.media.height,
        folder: t.media.folder,
      })
      .from(t.media)
      .where(inArray(t.media.id, missing));
    for (const m of rows) known.set(m.id, photoOf(m));
  }
  const photos = Object.fromEntries(
    PHOTO_SLOT_KEYS.map((k) => [k, slotIds[k] ? (known.get(slotIds[k]) ?? null) : null]),
  ) as Record<PhotoSlot, SlotPhoto | null>;
  const uses = await mediaUses(db);
  const visibleOf = new Map(sectionRows.map((r) => [r.key, r.visible]));
  // The published content's fingerprint: the island follows the server's copy when it changes.
  const published = JSON.stringify([
    pageSeo,
    sectionRows.map((r) => [r.key, r.content, r.visible]),
    people,
    Object.values(lists).map((items) => items.map((it) => it.values)),
  ]);
  let hash = 5381;
  for (let i = 0; i < published.length; i++) hash = ((hash * 33) ^ published.charCodeAt(i)) >>> 0;

  return {
    hero: {
      en: storedHero(sections.get('hero'), 'en') ?? HERO_DEFAULTS.en,
      am: storedHero(sections.get('hero'), 'am') ?? HERO_DEFAULTS.am,
    },
    seo: { en: seoOf('en'), am: seoOf('am') },
    unpublished: Number(draftSections[0]?.n ?? 0) + (page?.seoDraft ? 1 : 0),
    photos,
    library: library.map((m): LibraryPhoto => ({
      ...photoOf(m),
      name: m.pathname.split('/').at(-1) ?? m.pathname,
      uses: (uses.get(m.id) ?? []).map((u) => u.label),
    })),
    people,
    lists,
    visible: Object.fromEntries(HIDEABLE_SECTIONS.map((k) => [k, visibleOf.get(k) ?? true])) as Record<
      HideableSection,
      boolean
    >,
    contact,
    linksCheck,
    social,
    layouts: await readLayouts(db),
    samples: await samplePages(db),
    pageText: { pages: catalogue.pages as PageTextPage[], store: await readCopyStore(db) },
    canEdit: user ? can(user, 'content.edit') : false,
    version: `${hash.toString(36)}-${published.length}`,
    collections: {
      trust: { n: Number(trust[0]?.n ?? 0), awaiting: Number(trust[0]?.awaiting ?? 0) },
      testimonials: {
        drafts: byStatus(testimonials, 'draft'),
        approved: byStatus(testimonials, 'approved'),
      },
      delivered: Array.isArray(deliveredIds) ? deliveredIds.length : 0,
      insights: {
        published: byStatus(articles, 'published'),
        drafts: byStatus(articles, 'draft', 'in_review'),
      },
      faqs: { en: Number(faqs[0]?.n ?? 0), am: Number(faqs[0]?.am ?? 0) },
      media: { n: Number(media[0]?.n ?? 0), notApproved: Number(media[0]?.notApproved ?? 0) },
    },
  };
}
