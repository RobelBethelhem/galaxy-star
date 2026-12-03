// Home & pages (design/CrmWebsite.dc.html): "Publish N changes" and the Home photo uploads.
// - `publishHome`: the page's draft (held in the screen) written to the website in one transaction, audited as
//   `page.published` with the actor: the hero copy per language (page_sections `home`/`hero` content `copy.en|am`, the
//   editor's fields; the website renders them with heroLines(), src/lib/site/home-hero.ts), Home's search title,
//   description and share image (pages.seo `home`), the photo slots (page_sections content: hero image/inset/thumb,
//   walk scenes/backdrop, band, contact) and the sections Home really has shown or hidden (page_sections `visible`; a
//   row is added for a section without one). Only what differs from the website's current content is written. Then the
//   website's `pages` tag is refreshed, so Home shows it on the next request.
// - `uploadHomePhoto`: a photo checked and re-encoded by the Website listings pipeline (src/server/media/upload.ts), with
//   its alt text (required), stored as a media row approved for the website (folder `pages`). It joins the draft; the
//   website shows it once published.
// Permission: Website content & media (f e v n e v): Super Admin, Marketing and Content Editor edit; "View as" is
// read-only.
import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import {
  HIDEABLE_SECTIONS,
  PHOTO_SLOTS,
  PHOTO_SLOT_KEYS,
  PORTRAIT_MIN_WIDTH,
  type HideableSection,
  type PhotoSlot,
  type SlotPhoto,
} from '@/lib/crm/website';
import { HERO_LIMITS, heroFromJson, heroOf, sameHero, type HeroCopy, type Lang } from '@/lib/site/home-hero';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { L10n, PageSeo } from '@/server/db/schema';
import type { LayoutPage } from '@/lib/site/page-layout';
import type { Database } from '@/server/db/types';
import { FORBIDDEN, invalid, type Refused } from '@/server/leads/manage';
import { preparePhoto, storeFile, type UploadedFile } from '@/server/media/upload';
import am from '../../../messages/am.json';
import en from '../../../messages/en.json';

/** The hero the website shows without a published copy: messages/{en,am}.json "Home". */
export const HERO_DEFAULTS: Record<Lang, HeroCopy> = { en: heroOf(en.Home), am: heroOf(am.Home, en.Home) };

export type PublishDone = { ok: true; status?: 200 | 201; message: string; unchanged?: true; photo?: SlotPhoto };
export type PublishOutcome = PublishDone | Refused;

// ── The website's cache ───────────────────────────────────────────────────────────────────────────────────────────
/** Home's page content is cached under `pages` (src/server/queries/home.ts HOME_TAGS). */
export const PAGE_TAGS = ['pages', 'layout'] as const;
type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST)
        console.warn(`[website] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setPagesRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

// ── Input ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const LANG_NAME: Record<Lang, string> = { en: 'English', am: 'Amharic' };
const SECTION_NAME: Record<HideableSection, string> = {
  ticker: 'Neighbourhood ticker',
  why: 'Why Galaxy Star',
  properties: 'Live inventory',
  delivered: 'Delivered projects',
  plan: 'Payment plan calculator',
  insights: 'Insights',
};
const SECTION_KIND: Record<HideableSection, 'auto' | 'collection' | 'form'> = {
  ticker: 'auto',
  why: 'collection',
  properties: 'auto',
  delivered: 'collection',
  plan: 'form',
  insights: 'collection',
};
export const SEO_LIMITS = { title: 70, description: 160 } as const;

const text = (max: number, label: string) =>
  z.string().trim().min(1, `Write the ${label}.`).max(max, `The ${label} can have ${max} characters at most.`);
const heroSchema = z.object({
  kicker: text(HERO_LIMITS.kicker, 'kicker'),
  head: text(HERO_LIMITS.head, 'headline'),
  accent: z.string().trim().max(HERO_LIMITS.accent, `The gold word can have ${HERO_LIMITS.accent} characters at most.`),
  body: text(HERO_LIMITS.body, 'supporting text'),
  cta1: text(HERO_LIMITS.cta, 'first button'),
  cta2: text(HERO_LIMITS.cta, 'second button'),
  cta3: text(HERO_LIMITS.cta, 'third button'),
  tail: z.string().max(HERO_LIMITS.tail).optional(),
  sep: z.enum(['', ' ']).optional(),
});
const seoSchema = z.object({
  title: z.string().trim().max(SEO_LIMITS.title, `The page title can have ${SEO_LIMITS.title} characters at most.`),
  description: z
    .string()
    .trim()
    .max(SEO_LIMITS.description, `The meta description can have ${SEO_LIMITS.description} characters at most.`),
});
const mediaId = z.string().regex(/^[0-9a-f-]{36}$/i);
const publishSchema = z
  .object({
    hero: z.object({ en: heroSchema.optional(), am: heroSchema.optional() }).strict().optional(),
    seo: z.object({ en: seoSchema.optional(), am: seoSchema.optional() }).strict().optional(),
    photos: z.partialRecord(z.enum(PHOTO_SLOT_KEYS as [PhotoSlot, ...PhotoSlot[]]), mediaId.nullable()).optional(),
    sections: z.partialRecord(z.enum(HIDEABLE_SECTIONS), z.boolean()).optional(),
  })
  .strict();
export type PublishChanges = z.input<typeof publishSchema>;

// ── Home's stored content ─────────────────────────────────────────────────────────────────────────────────────────
type Content = Record<string, unknown>;
const obj = (v: unknown): Content => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Content) } : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const SLOT = new Map<string, (typeof PHOTO_SLOTS)[number]>(PHOTO_SLOTS.map((p) => [p.key, p]));
type Path = readonly (string | number)[];
/** Where a photo slot lives: the page, the section and the path in its content (null: Home's link preview). */
export function slotPlace(slot: PhotoSlot): { page: LayoutPage; section: string; path: Path } | null {
  const place = SLOT.get(slot)!;
  return place.section === null ? null : { page: place.page, section: place.section, path: place.path };
}
const getAt = (content: Content | undefined, path: Path): unknown =>
  path.reduce<unknown>(
    (v, k) => (v && typeof v === 'object' ? (v as Record<string | number, unknown>)[k] : undefined),
    content,
  );
/** `content` with `value` at `path` (copied along the path). A photo replaced takes its own alt text: `imageAlt` goes. */
function setAt(content: Content, path: Path, value: unknown): Content {
  const out: Content = { ...content };
  let node = out as Record<string | number, unknown>;
  path.slice(0, -1).forEach((k, i) => {
    const child = node[k];
    const next = Array.isArray(child)
      ? [...child]
      : child && typeof child === 'object'
        ? { ...(child as object) }
        : typeof path[i + 1] === 'number'
          ? []
          : {};
    node[k] = next;
    node = next as Record<string | number, unknown>;
  });
  const last = path.at(-1)!;
  if (Array.isArray(node)) while (node.length < Number(last)) node.push(null);
  node[last] = value;
  if (last === 'image' && !Array.isArray(node)) delete node.imageAlt;
  return out;
}

/** Each page's sections' content, by page key then section key. */
export type SectionsByPage = Map<string, Map<string, Content>>;
/** The media ID in a photo slot (of a page's section, or of Home's SEO for the link preview). */
export function slotMediaId(pages: SectionsByPage, seo: PageSeo | null, slot: PhotoSlot): string | null {
  const place = slotPlace(slot);
  if (!place) return seo?.ogImageMediaId ?? null;
  return str(getAt(pages.get(place.page)?.get(place.section), place.path));
}

/** The hero copy stored for a language, or null. */
export const storedHero = (content: Content | undefined, lang: Lang): HeroCopy | null =>
  heroFromJson(obj(content?.copy)[lang]);

const l10nSet = (old: L10n | undefined, lang: Lang, value: string): L10n | undefined => {
  const next: Partial<Record<Lang, string>> = { ...(old ?? {}) };
  if (value) next[lang] = value;
  else delete next[lang];
  return next.en || next.am ? (next as L10n) : undefined;
};

/** "hero (English)", "search title & description (Amharic)", "2 photos", "Insights hidden". */
function summary(changed: string[]): string {
  return changed.length <= 1 ? (changed[0] ?? '') : `${changed.slice(0, -1).join(', ')} and ${changed.at(-1)}`;
}

/**
 * "Publish N changes": writes the changes that differ from the website's current content, audited, then refreshes the
 * website. `heroDefaults` is the copy the website shows without a published one (messages/{en,am}.json): publishing it
 * unchanged writes nothing.
 */
export async function publishHome(
  db: Database,
  user: CrmUser,
  body: unknown,
  heroDefaults: Record<Lang, HeroCopy> = HERO_DEFAULTS,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = publishSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(first && !/^Invalid|^Unrecognized/.test(first) ? first : 'These changes could not be read.', errors);
  }
  const changes = parsed.data;

  // Photos must be in the media library: images, public, approved for the website.
  const photoIds = [...new Set(Object.values(changes.photos ?? {}).filter((id): id is string => !!id))];
  if (photoIds.length) {
    const found = await db
      .select({ id: t.media.id })
      .from(t.media)
      .where(
        and(
          inArray(t.media.id, photoIds),
          eq(t.media.kind, 'image'),
          eq(t.media.private, false),
          eq(t.media.approvedForWeb, true),
        ),
      );
    if (found.length !== photoIds.length) {
      return invalid('A chosen photo is no longer in the media library: choose another.', { photos: 'missing' });
    }
  }

  let message = '';
  const result = await db.transaction(async (tx) => {
    const [page] = await tx.select({ seo: t.pages.seo }).from(t.pages).where(eq(t.pages.key, 'home')).for('update');
    if (!page) await tx.insert(t.pages).values({ key: 'home', createdAt: now, updatedAt: now });
    const rows = await tx
      .select({ key: t.pageSections.key, content: t.pageSections.content, visible: t.pageSections.visible })
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, 'home'))
      .for('update');
    const sections = new Map(rows.map((r) => [r.key, obj(r.content)]));
    const visible = new Map(rows.map((r) => [r.key, r.visible]));
    // The other pages' sections, for their photo slots (read only when one of their photos changes).
    const otherPages = [
      ...new Set(
        Object.keys(changes.photos ?? {})
          .map((slot) => slotPlace(slot as PhotoSlot)?.page)
          .filter((p): p is LayoutPage => !!p && p !== 'home'),
      ),
    ];
    const otherRows = otherPages.length
      ? await tx
          .select({ page: t.pageSections.pageKey, key: t.pageSections.key, content: t.pageSections.content })
          .from(t.pageSections)
          .where(inArray(t.pageSections.pageKey, otherPages))
          .for('update')
      : [];
    const pagesContent: SectionsByPage = new Map([['home', sections]]);
    for (const r of otherRows) {
      if (!pagesContent.has(r.page)) pagesContent.set(r.page, new Map());
      pagesContent.get(r.page)!.set(r.key, obj(r.content));
    }
    /** Sections of other pages whose content changed, as "page/section". */
    const othersTouched = new Set<string>();
    const touched = new Set<string>();
    const seo: PageSeo = { ...(page?.seo ?? {}) };
    let seoTouched = false;
    type Changes = Record<string, Record<string, unknown>>;
    const before: Changes = {};
    const after: Changes = {};
    const put = (group: string, key: string, was: unknown, next: unknown) => {
      (before[group] ??= {})[key] = was;
      (after[group] ??= {})[key] = next;
    };
    const changed: string[] = [];

    // The hero copy, per language: written when it differs from what the website shows.
    const heroLangs: Lang[] = [];
    for (const lang of ['en', 'am'] as const) {
      const next = changes.hero?.[lang];
      if (!next) continue;
      const hero = sections.get('hero') ?? {};
      const current = storedHero(hero, lang) ?? heroDefaults[lang];
      if (sameHero(current, next)) continue;
      const keep = { tail: next.tail ?? current.tail ?? '', sep: next.sep ?? current.sep ?? ' ' };
      sections.set('hero', { ...hero, copy: { ...obj(hero.copy), [lang]: { ...next, ...keep } } });
      touched.add('hero');
      heroLangs.push(lang);
      put('hero', lang, current, { ...next, ...keep });
    }
    if (heroLangs.length) changed.push(`hero (${heroLangs.map((l) => LANG_NAME[l]).join(', ')})`);

    // Search title and description, per language.
    const seoLangs: Lang[] = [];
    for (const lang of ['en', 'am'] as const) {
      const next = changes.seo?.[lang];
      if (!next) continue;
      const curTitle = seo.title?.[lang] ?? '';
      const curDesc = seo.description?.[lang] ?? '';
      if (curTitle === next.title && curDesc === next.description) continue;
      put('seo', lang, { title: curTitle, description: curDesc }, next);
      seo.title = l10nSet(seo.title, lang, next.title);
      seo.description = l10nSet(seo.description, lang, next.description);
      seoTouched = true;
      seoLangs.push(lang);
    }
    if (seoLangs.length) changed.push(`search title & description (${seoLangs.map((l) => LANG_NAME[l]).join(', ')})`);

    // Photos.
    let photos = 0;
    for (const slot of PHOTO_SLOT_KEYS) {
      if (!changes.photos || !(slot in changes.photos)) continue;
      const next = changes.photos[slot] ?? null;
      const current = slotMediaId(pagesContent, seo, slot);
      if (next === current) continue;
      if (!next && slot !== 'seo.image') continue; // a slot of the page always has a photo
      put('photos', slot, current, next);
      photos++;
      const place = slotPlace(slot);
      if (!place) {
        if (next) seo.ogImageMediaId = next;
        else delete seo.ogImageMediaId;
        seoTouched = true;
        continue;
      }
      if (place.page !== 'home') {
        const page = pagesContent.get(place.page) ?? new Map<string, Content>();
        page.set(place.section, setAt(page.get(place.section) ?? {}, place.path, next));
        pagesContent.set(place.page, page);
        othersTouched.add(`${place.page}/${place.section}`);
        continue;
      }
      sections.set(place.section, setAt(sections.get(place.section) ?? {}, place.path, next));
      touched.add(place.section);
    }
    if (photos) changed.push(photos === 1 ? '1 photo' : `${photos} photos`);

    // Sections shown or hidden.
    const shown: string[] = [];
    for (const key of HIDEABLE_SECTIONS) {
      const next = changes.sections?.[key];
      if (next === undefined) continue;
      const current = visible.get(key) ?? true;
      if (next === current) continue;
      put('sections', key, current, next);
      shown.push(`${SECTION_NAME[key]} ${next ? 'shown' : 'hidden'}`);
      if (visible.has(key)) {
        await tx
          .update(t.pageSections)
          .set({ visible: next, updatedAt: now })
          .where(and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, key)));
      } else {
        await tx.insert(t.pageSections).values({
          pageKey: 'home',
          key,
          kind: SECTION_KIND[key],
          visible: next,
          amReady: true,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    changed.push(...shown);

    if (!changed.length) return null;
    for (const at of othersTouched) {
      const [pageKey, key] = at.split('/') as [string, string];
      const content = pagesContent.get(pageKey)?.get(key) ?? {};
      if (otherRows.some((r) => r.page === pageKey && r.key === key)) {
        await tx
          .update(t.pageSections)
          .set({ content, draft: null, updatedAt: now })
          .where(and(eq(t.pageSections.pageKey, pageKey), eq(t.pageSections.key, key)));
      } else {
        const [pageRow] = await tx.select({ key: t.pages.key }).from(t.pages).where(eq(t.pages.key, pageKey));
        if (!pageRow) await tx.insert(t.pages).values({ key: pageKey, createdAt: now, updatedAt: now });
        await tx
          .insert(t.pageSections)
          .values({ pageKey, key, kind: 'manual', content, createdAt: now, updatedAt: now });
      }
    }
    for (const key of touched) {
      const content = sections.get(key) ?? {};
      if (rows.some((r) => r.key === key)) {
        await tx
          .update(t.pageSections)
          .set({ content, draft: null, updatedAt: now })
          .where(and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, key)));
      } else {
        await tx
          .insert(t.pageSections)
          .values({ pageKey: 'home', key, kind: 'manual', content, createdAt: now, updatedAt: now });
      }
    }
    if (seoTouched) {
      const clean: PageSeo = {
        ...(seo.title && { title: seo.title }),
        ...(seo.description && { description: seo.description }),
        ...(seo.ogImageMediaId && { ogImageMediaId: seo.ogImageMediaId }),
      };
      await tx
        .update(t.pages)
        .set({ seo: Object.keys(clean).length ? clean : null, seoDraft: null, updatedAt: now })
        .where(eq(t.pages.key, 'home'));
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'page.published',
      entity: 'page',
      entityId: 'home',
      before,
      after: { page: 'Home', changed, ...after },
      ip: user.ip,
      at: now,
    });
    message = `Published to the website: ${summary(changed)}.`;
    return changed;
  });

  if (!result) return { ok: true, unchanged: true, message: 'Nothing to publish: the website already shows this.' };
  revalidator(PAGE_TAGS);
  return { ok: true, message };
}

/** The media folder of the people's portraits. */
export const PEOPLE_FOLDER = 'people';

/** A Home photo uploaded from the screen ("Upload photo"): checked, re-encoded, stored with its alt text (201). */
export async function uploadHomePhoto(
  db: Database,
  user: CrmUser,
  file: UploadedFile | null,
  altText: string,
  now = new Date(),
  /** A person's portrait: it may be smaller (PORTRAIT_MIN_WIDTH), and is offered for portraits only. */
  portrait = false,
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const alt = altText.trim();
  if (!alt)
    return invalid('Write the photo’s alt text first: it describes the photo to people who can’t see it.', {
      alt: 'required',
    });
  if (alt.length > 200) return invalid('The alt text can have 200 characters at most.', { alt: 'too_long' });
  if (!file) return invalid('Choose a photo to upload.', { file: 'Choose a photo.' });
  const photo = await preparePhoto(file, portrait ? PORTRAIT_MIN_WIDTH : undefined);
  if (!photo.ok) return { ok: false, status: 400, error: photo.error, message: photo.message };
  const stored = await storeFile(portrait ? 'pages/people' : 'pages/home', 'webp', photo.data);
  try {
    await db.transaction(async (tx) => {
      await tx.insert(t.media).values({
        id: stored.id,
        url: stored.url,
        pathname: stored.pathname,
        kind: 'image',
        mime: 'image/webp',
        width: photo.width,
        height: photo.height,
        bytes: stored.bytes,
        alt: { en: alt },
        folder: portrait ? PEOPLE_FOLDER : 'pages',
        approvedForWeb: true,
        uploadedBy: user.actor.id,
        createdAt: now,
        updatedAt: now,
      });
      await audit(tx, {
        actorId: user.actor.id,
        action: 'media.uploaded',
        entity: 'media',
        entityId: stored.id,
        after: {
          kind: 'photo',
          page: portrait ? 'about' : 'home',
          name: file.name.slice(0, 120),
          bytes: stored.bytes,
          width: photo.width,
          height: photo.height,
        },
        ip: user.ip,
        at: now,
      });
    });
  } catch (e) {
    await stored.discard();
    throw e;
  }
  return {
    ok: true,
    status: 201,
    message: 'Photo uploaded: publish to show it on the website.',
    photo: {
      id: stored.id,
      url: stored.url,
      alt,
      width: photo.width,
      height: photo.height,
      ...(portrait && { portrait: true }),
    },
  };
}
