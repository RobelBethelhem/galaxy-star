// The media library (CRM › Website CMS › Media library, `/admin/media`; an addition at the owner's request, 10 Nov
// 2026): the website's photos (public images approved for the website), each with its description and where it is
// used, so a photo is added once and then chosen wherever a page, a part or the editor's picker asks for one.
// - `mediaUses`: where every media file is used, read from every place that holds a media id: the pages' photo
//   places and added parts (page_sections), Home's link preview (pages.seo), the settings (the About timeline…), the
//   menu's photo cards, the articles (cover and image blocks), the projects (cover, gallery, site updates), the homes
//   (cover, preview photo, gallery) and the floor plans.
// - `saveMediaAlt`: a photo's description (its alt text, the name the library shows), audited; the website's caches
//   are refreshed, since the description is the photo's alt text wherever the page has none of its own.
// Uploading is the Home & pages upload (POST /api/crm/website/photos, src/server/website/publish.ts).
import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import { storedPeople } from '@/lib/crm/people';
import { PHOTO_SLOTS } from '@/lib/crm/website';
import { CONTENT_LISTS, itemName, itemValues, storedItems } from '@/lib/site/content-lists';
import { ADDED_KEY, PAGES, isLayoutPage } from '@/lib/site/page-layout';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import { slotMediaId, type PublishOutcome, type SectionsByPage } from '@/server/website/publish';

/** A place a photo is used: what it is, and the CRM screen that manages it. */
export type MediaUse = { label: string; href: string };
export type LibraryItem = {
  id: string;
  url: string;
  /** The file's name. */
  name: string;
  /** Its description (alt text, English). */
  alt: string;
  width: number | null;
  height: number | null;
  bytes: number;
  folder: string | null;
  uploadedAt: string;
  uses: MediaUse[];
};
export type MediaLibraryData = { items: LibraryItem[]; canEdit: boolean };

/** Photos shown at most (newest first). */
export const LIBRARY_PAGE = 600;
export const ALT_MAX = 200;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Every media id written anywhere in a stored value. */
const idsIn = (value: unknown): string[] => (value == null ? [] : (JSON.stringify(value).match(UUID) ?? []));
const en = (v: unknown): string => (v && typeof v === 'object' ? String((v as { en?: unknown }).en ?? '') : '');
const SETTING_NAMES: Record<string, [string, string]> = {
  'about.timeline': ['About us › timeline', '/admin/company'],
  'about.leadership': ['About us › leadership', '/admin/company'],
  'about.figures': ['About us › figures', '/admin/company'],
};

/** Where each media file is used: its id → the places, without repeats. */
export async function mediaUses(db: DbOrTx): Promise<Map<string, MediaUse[]>> {
  const [sections, pages, settings, menu, articles, projects, projectImages, updates, listings, listingImages, plans] =
    await Promise.all([
      db
        .select({ page: t.pageSections.pageKey, key: t.pageSections.key, content: t.pageSections.content })
        .from(t.pageSections),
      db.select({ key: t.pages.key, seo: t.pages.seo }).from(t.pages),
      db.select({ key: t.siteSettings.key, content: t.siteSettings.content }).from(t.siteSettings),
      db.select({ label: t.menuItems.label, card: t.menuItems.featureCard }).from(t.menuItems),
      db.select({ title: t.articles.title, cover: t.articles.coverMediaId, body: t.articles.body }).from(t.articles),
      db.select({ id: t.projects.id, name: t.projects.name, cover: t.projects.coverMediaId }).from(t.projects),
      db.select({ project: t.projectImages.projectId, media: t.projectImages.mediaId }).from(t.projectImages),
      db.select({ project: t.siteUpdates.projectId, photos: t.siteUpdates.photoMediaIds }).from(t.siteUpdates),
      db.select({ id: t.listings.id, cover: t.listings.coverMediaId, og: t.listings.ogMediaId }).from(t.listings),
      db.select({ listing: t.listingImages.listingId, media: t.listingImages.mediaId }).from(t.listingImages),
      db.select({ name: t.floorPlans.name, media: t.floorPlans.imageMediaId }).from(t.floorPlans),
    ]);
  const uses = new Map<string, MediaUse[]>();
  const add = (id: string | null | undefined, label: string, href: string) => {
    if (!id) return;
    const list = uses.get(id) ?? [];
    if (!list.some((u) => u.label === label)) list.push({ label, href });
    uses.set(id, list);
  };

  // The pages: their photo places by name, then anything else a section holds (an added part, a list of photos).
  const content: SectionsByPage = new Map();
  for (const r of sections) {
    if (!content.has(r.page)) content.set(r.page, new Map());
    content.get(r.page)!.set(r.key, (r.content && typeof r.content === 'object' ? r.content : {}) as never);
  }
  const home = pages.find((p) => p.key === 'home');
  const named = new Set<string>();
  for (const slot of PHOTO_SLOTS) {
    const id = slotMediaId(content, home?.seo ?? null, slot.key);
    if (!id) continue;
    const part = slot.part ? PAGES[slot.page].parts.find((p) => p.key === slot.part)?.label : null;
    add(id, `${PAGES[slot.page].label} › ${part ? `${part} · ${slot.label}` : slot.label}`, '/admin/website');
    named.add(`${slot.page}/${slot.section}/${id}`);
  }
  // The people of About › Leadership: each portrait, by its person.
  const team = content.get('about')?.get('team') as { portraits?: unknown } | undefined;
  const people = storedPeople(settings.find((s) => s.key === 'about.leadership')?.content, team?.portraits);
  for (const p of people) {
    if (!p.photo) continue;
    add(p.photo, `About us › Leadership · ${p.name || p.role.en}`, '/admin/website');
    named.add(`about/team/${p.photo}`);
  }
  // The card groups' photos (Diaspora's investment cards…): each by its card.
  for (const def of CONTENT_LISTS) {
    const { store } = def;
    const photos = def.fields.filter((f) => f.kind === 'photo');
    if (store.kind !== 'section' || !photos.length) continue;
    const part = PAGES[def.page].parts.find((p) => p.key === def.part)?.label ?? def.title;
    const stored = (content.get(store.page)?.get(store.section) as Record<string, unknown> | undefined)?.[store.path];
    for (const item of storedItems(def, stored)) {
      const values = itemValues(def, item);
      for (const f of photos) {
        const id = values[f.key];
        if (typeof id !== 'string' || !id) continue;
        add(id, `${PAGES[def.page].label} › ${part} · ${itemName(def, values) || def.item}`, '/admin/website');
        named.add(`${store.page}/${store.section}/${id}`);
      }
    }
  }
  for (const r of sections) {
    const page = isLayoutPage(r.page) ? PAGES[r.page].label : r.page;
    for (const id of idsIn(r.content)) {
      if (named.has(`${r.page}/${r.key}/${id}`)) continue;
      const title = ADDED_KEY.test(r.key)
        ? String((r.content as { copy?: { en?: { title?: unknown } } } | null)?.copy?.en?.title ?? '')
        : null;
      const added = title === null ? r.key : `added part${title ? ` “${title}”` : ''}`;
      add(id, `${page} › ${added}`, '/admin/website');
    }
  }
  for (const s of settings) {
    if (s.key === 'about.leadership') continue; // named above, by person
    const [label, href] = SETTING_NAMES[s.key] ?? [`Settings › ${s.key}`, '/admin/website'];
    for (const id of idsIn(s.content)) add(id, label, href);
  }
  for (const m of menu) for (const id of idsIn(m.card)) add(id, `Menu › ${en(m.label)} photo card`, '/admin/company');
  for (const a of articles) {
    const label = `Article › ${en(a.title)}`;
    add(a.cover, label, '/admin/content');
    for (const id of idsIn(a.body)) add(id, label, '/admin/content');
  }
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  for (const p of projects) add(p.cover, `Project › ${p.name}`, '/admin/projects');
  for (const i of projectImages)
    add(i.media, `Project › ${projectName.get(i.project) ?? i.project}`, '/admin/projects');
  for (const u of updates) {
    for (const id of idsIn(u.photos)) {
      add(id, `Project › ${projectName.get(u.project) ?? u.project} (site update)`, '/admin/projects');
    }
  }
  for (const l of listings) {
    add(l.cover, `Listing › ${l.id}`, `/admin/listings?listing=${l.id}`);
    add(l.og, `Listing › ${l.id}`, `/admin/listings?listing=${l.id}`);
  }
  for (const i of listingImages) add(i.media, `Listing › ${i.listing}`, `/admin/listings?listing=${i.listing}`);
  for (const p of plans) add(p.media, `Floor plan › ${p.name}`, '/admin/listings');
  return uses;
}

/** The library: the website's photos, newest first, each with where it is used. */
export async function loadMediaLibrary(db: DbOrTx, user?: CrmUser): Promise<MediaLibraryData> {
  const [rows, uses] = await Promise.all([
    db
      .select({
        id: t.media.id,
        url: t.media.url,
        pathname: t.media.pathname,
        alt: t.media.alt,
        width: t.media.width,
        height: t.media.height,
        bytes: t.media.bytes,
        folder: t.media.folder,
        createdAt: t.media.createdAt,
      })
      .from(t.media)
      .where(and(eq(t.media.kind, 'image'), eq(t.media.private, false), eq(t.media.approvedForWeb, true)))
      .orderBy(desc(t.media.createdAt), t.media.pathname)
      .limit(LIBRARY_PAGE),
    mediaUses(db),
  ]);
  return {
    items: rows.map((m) => ({
      id: m.id,
      url: m.url,
      name: m.pathname.split('/').at(-1) ?? m.pathname,
      alt: en(m.alt),
      width: m.width,
      height: m.height,
      bytes: m.bytes,
      folder: m.folder,
      uploadedAt: new Date(m.createdAt).toISOString(),
      uses: uses.get(m.id) ?? [],
    })),
    canEdit: user ? can(user, 'content.edit') : false,
  };
}

// ── A photo's description ─────────────────────────────────────────────────────────────────────────────────────────
type Revalidator = (tags: readonly string[]) => void;
/** A description is a photo's alt text wherever it is shown: every cached page that shows photos. */
export const MEDIA_TAGS = ['pages', 'layout', 'listings', 'projects', 'articles', 'menu', 'settings'] as const;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST)
        console.warn(`[media library] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setMediaRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

const altSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f-]{36}$/i, 'This photo could not be read.'),
    alt: z
      .string()
      .trim()
      .min(1, 'Write what the photo shows: it is read to people who can’t see it.')
      .max(ALT_MAX, `The description can have ${ALT_MAX} characters at most.`),
  })
  .strict();

/** A photo's description (alt text, English) changed, audited, the website refreshed. */
export async function saveMediaAlt(
  db: Database,
  user: CrmUser,
  body: unknown,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = altSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(
      first && !/^Invalid|^Unrecognized/.test(first) ? first : 'This description could not be read.',
      errors,
    );
  }
  const { id, alt } = parsed.data;
  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ alt: t.media.alt, pathname: t.media.pathname })
      .from(t.media)
      .where(and(eq(t.media.id, id), eq(t.media.kind, 'image'), eq(t.media.private, false)))
      .for('update');
    if (!row) return 'missing' as const;
    const before = en(row.alt);
    if (before === alt) return 'same' as const;
    await tx
      .update(t.media)
      .set({ alt: { ...(row.alt ?? {}), en: alt }, updatedAt: now })
      .where(eq(t.media.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'media.described',
      entity: 'media',
      entityId: id,
      before: { alt: before },
      after: { alt, file: row.pathname.split('/').at(-1) },
      ip: user.ip,
      at: now,
    });
    return 'saved' as const;
  });
  if (outcome === 'missing') return invalid('That photo is not in the media library any more.', { id: 'missing' });
  if (outcome === 'same') return { ok: true, unchanged: true, message: 'Nothing to save: that is its description.' };
  revalidator(MEDIA_TAGS);
  return { ok: true, message: 'Saved: the website uses this description for the photo.' };
}
