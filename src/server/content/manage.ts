// Insights & newsroom (design/CrmContent.dc.html): the writes behind the editor and the subscribers' export.
// - `createArticle` ("+ New article"): a draft (the design's "Untitled article"), hidden from the website.
// - `saveArticle` ("Save draft" / "Save & schedule" / "Publish changes"): only the fields that changed, in one
//   transaction with its audit events; the website's `articles` cache tag is refreshed after the commit, so /insights,
//   the article page and Home's insights show the change at once. A published article's address never changes (it is
//   fixed once the article has been published); a draft's follows its title, as the design derives it.
// - `uploadArticlePhoto`: a cover or an image block's photo through the Website listings pipeline (checked by content,
//   re-encoded without metadata, alt text required), written to MEDIA_ROOT/articles/<id>/; it joins the editor's draft.
// - `publishDueArticles` (POST /api/cron/publish-articles): scheduled articles whose time has come are published.
// - `subscribersCsv`: the monthly brief's active subscribers as CSV, audited as `report.exported`.
// Permissions: Website content & media (content: f e v n e v): Super Admin, Marketing and Content Editor create and
// edit; Sales Manager and Viewer view; Sales Agents have no access. "View as" is read-only.
import 'server-only';
import { and, eq, inArray, isNull, like, lte, ne, sql } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import {
  ARTICLE_LIMITS,
  AUTHORS,
  TITLE_SUFFIX,
  articleBlockOf,
  blockText,
  editBlockOf,
  readMinutesOf,
  slugOf,
  wordCount,
  type ContentPhoto,
} from '@/lib/crm/content';
import { BRIEF_TOPICS } from '@/lib/capture-options';
import { addisDate, fromAddis, hhmm } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { ArticleBlock, ArticleCta } from '@/server/db/schema';
import { ARTICLE_CATEGORIES, ARTICLE_STATUSES, type L10n } from '@/server/db/schema/_shared';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { preparePhoto, storeFile, type UploadedFile } from '@/server/media/upload';
import { csvCell, csvText } from '@/server/reports/csv';

type Status = (typeof ARTICLE_STATUSES)[number];

export type ArticleDone = {
  ok: true;
  status?: 200 | 201;
  message: string;
  id?: string;
  slug?: string;
  articleStatus?: Status;
  version?: string;
  photo?: ContentPhoto;
  /** Nothing was written. */
  unchanged?: true;
};
export type ArticleOutcome = ArticleDone | Refused;

export const ARTICLE_NOT_FOUND: Refused = {
  ok: false,
  status: 404,
  error: 'not_found',
  message: 'This article no longer exists.',
};

// ── The website's cache ──

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      // No request store: a script or a test. In the app this would be a real failure, so say so.
      if (!process.env.VITEST)
        console.warn(`[content] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** The cache tag of every public page that shows articles (/insights, the article pages, Home's insights). */
export const ARTICLE_WEBSITE_TAGS = ['articles'] as const;
/** Refreshes the website's article pages after a committed change. */
export function refreshArticles(): void {
  revalidator(ARTICLE_WEBSITE_TAGS);
}
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setArticleRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

// ── Helpers ──

/** The design's states as stored. */
const STATUS_OF = { pub: 'published', sched: 'scheduled', review: 'in_review', draft: 'draft' } as const;
const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
/** A link inside the website ("/projects?status=coming-soon"): never another site or a script. */
const siteHref = z
  .string()
  .trim()
  .max(300)
  .regex(/^\/(?!\/)[^\s\\]*$/, 'Links go to a page of the website (starting with /).');
/** Keeps the other language when the English text changes; '' with no other language = NULL. */
const withEn = (old: L10n | null, en: string): L10n | null => (en || old?.am ? { ...(old ?? {}), en } : null);

const blockSchema = z.object({
  kind: z.enum(['lead', 'paragraph', 'heading', 'quote', 'list', 'key_figures', 'image', 'cta']),
  src: z.string().max(ARTICLE_LIMITS.block),
  mediaId: uuid.optional(),
  button: z.string().max(80).optional(),
  href: z.string().max(300).optional(),
});

const changesSchema = z
  .object({
    version: z.string().max(40),
    title: z.string().trim().min(1, 'Give the article a title.').max(ARTICLE_LIMITS.title),
    cat: z.enum(ARTICLE_CATEGORIES),
    author: z.string().trim().max(120),
    excerpt: z.string().trim().max(ARTICLE_LIMITS.excerpt),
    cover: uuid.nullable(),
    feat: z.boolean(),
    blocks: z.array(blockSchema).max(ARTICLE_LIMITS.blocks),
    ctaBtn: z.string().trim().max(80),
    ctaTo: z.union([z.literal(''), siteHref]),
    mt: z.string().trim().max(200),
    md: z.string().trim().max(400),
    st: z.enum(['pub', 'sched', 'review', 'draft']),
    date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
    time: z.string().regex(/^(\d{2}:\d{2})?$/),
    am: z.boolean(),
    brief: z.boolean(),
  })
  .partial();
export type ArticleChanges = z.infer<typeof changesSchema>;

/** "28 Oct 2026" (the design's toast). */
const dayText = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Addis_Ababa' })
    .format(d)
    .replace(',', '');

/** The article's address, unique among the articles (`base`, `base-2`, `base-3`…). */
async function uniqueSlug(db: DbOrTx, base: string, id: string): Promise<string> {
  const taken = new Set(
    (
      await db
        .select({ slug: t.articles.slug })
        .from(t.articles)
        .where(and(like(t.articles.slug, `${base}%`), ne(t.articles.id, id)))
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Has the article ever been published (then its address is fixed)? */
async function wasPublished(db: DbOrTx, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: t.auditEvents.id })
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.entity, 'article'),
        eq(t.auditEvents.entityId, id),
        eq(t.auditEvents.action, 'article.published'),
      ),
    )
    .limit(1);
  return !!row;
}

/** What publishing (or scheduling) still needs, in the editor's words; [] when ready. */
export function articleMissing(a: { title: string; excerpt: string; coverMediaId: string | null; blocks: number }) {
  const missing: string[] = [];
  if (!a.title.trim()) missing.push('a title');
  if (!a.excerpt.trim()) missing.push('an excerpt');
  if (!a.coverMediaId) missing.push('a cover photo');
  if (!a.blocks) missing.push('at least one block');
  return missing;
}

// ── "+ New article" ──

const MYSQL_DUPLICATE = 1062;
const isDuplicate = (e: unknown) => {
  const err = e as { errno?: number; cause?: { errno?: number } };
  return (err?.errno ?? err?.cause?.errno) === MYSQL_DUPLICATE;
};

/** "+ New article": a draft (the design's `newArticle`), with the next `x` ID. */
export async function createArticle(db: Database, user: CrmUser, now = new Date()): Promise<ArticleOutcome> {
  if (!can(user, 'content.create')) return FORBIDDEN;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const done = await db.transaction(async (tx) => {
        // An ID is never used twice, also after an article was removed: its audit trail keeps the old one's history
        // (an `article.published` there would fix the new draft's address).
        const [last] = await tx
          .select({ n: sql<number | null>`max(cast(substring(${t.articles.id}, 2) as unsigned))`.mapWith(Number) })
          .from(t.articles)
          .where(sql`${t.articles.id} regexp '^x[0-9]+$'`);
        const [logged] = await tx
          .select({
            n: sql<number | null>`max(cast(substring(${t.auditEvents.entityId}, 2) as unsigned))`.mapWith(Number),
          })
          .from(t.auditEvents)
          .where(and(eq(t.auditEvents.entity, 'article'), sql`${t.auditEvents.entityId} regexp '^x[0-9]+$'`));
        const id = `x${String(Math.max(last?.n || 0, logged?.n || 0) + 1 + attempt).padStart(2, '0')}`;
        const slug = await uniqueSlug(tx, 'untitled-article', id);
        const title = 'Untitled article';
        await tx.insert(t.articles).values({
          id,
          slug,
          category: 'guides',
          status: 'draft',
          publishAt: null,
          title: { en: title },
          excerpt: { en: 'Write a one-sentence summary for the card.' },
          body: { en: [{ type: 'lead', text: 'Start writing…' }] },
          author: AUTHORS[0],
          cta: { button: 'Browse properties', href: '/properties' },
          createdAt: now,
          updatedAt: now,
        });
        await audit(tx, {
          actorId: user.actor.id,
          action: 'article.created',
          entity: 'article',
          entityId: id,
          after: { title, slug, status: 'draft' },
          ip: user.ip,
          at: now,
        });
        return { id, slug };
      });
      return {
        ok: true,
        status: 201,
        message: 'New draft created',
        id: done.id,
        slug: done.slug,
        articleStatus: 'draft',
        version: now.toISOString(),
      };
    } catch (e) {
      if (!isDuplicate(e)) throw e;
    }
  }
  return conflict('busy', 'The article could not be created: try again.');
}

// ── "Save draft" / "Save & schedule" / "Publish changes" ──

export async function saveArticle(
  db: Database,
  user: CrmUser,
  id: string,
  input: unknown,
  now = new Date(),
): Promise<ArticleOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = changesSchema.safeParse(input);
  if (!parsed.success) {
    const errors = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message]));
    const first = parsed.error.issues[0];
    const message =
      first?.path[0] === 'title'
        ? 'Give the article a title.'
        : first?.path[0] === 'ctaTo'
          ? 'The call to action links to a page of the website (starting with /).'
          : 'Some fields are not valid: check them and try again.';
    return invalid(message, errors);
  }
  const c = parsed.data;

  const outcome = await db.transaction(async (tx): Promise<ArticleOutcome | (ArticleDone & { refresh: boolean })> => {
    const [a] = await tx.select().from(t.articles).where(eq(t.articles.id, id)).for('update');
    if (!a) return ARTICLE_NOT_FOUND;
    if (c.version && c.version !== a.updatedAt.toISOString()) {
      return conflict(
        'stale',
        'Someone else saved this article since you opened it: reload the page to see their changes.',
      );
    }

    const set: Partial<typeof t.articles.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const change = <K extends string>(key: K, from: unknown, to: unknown) => {
      if (JSON.stringify(from ?? null) === JSON.stringify(to ?? null)) return false;
      before[key] = from ?? null;
      after[key] = to ?? null;
      return true;
    };

    // Title, address, category, byline, excerpt.
    const title = c.title ?? a.title.en;
    if (c.title !== undefined && change('title', a.title.en, c.title)) set.title = { ...a.title, en: c.title };
    const fixed = a.status === 'published' || (await wasPublished(tx, id));
    if (!fixed && c.title !== undefined) {
      const slug = await uniqueSlug(tx, slugOf(c.title), id);
      if (change('slug', a.slug, slug)) set.slug = slug;
    }
    if (c.cat !== undefined && change('category', a.category, c.cat)) set.category = c.cat;
    if (c.author !== undefined && change('author', a.author ?? '', c.author)) set.author = c.author || null;
    const excerpt = c.excerpt ?? a.excerpt?.en ?? '';
    if (c.excerpt !== undefined && change('excerpt', a.excerpt?.en ?? '', c.excerpt)) {
      set.excerpt = withEn(a.excerpt, c.excerpt);
    }

    // Cover photo (an uploaded or another article's photo).
    let coverMediaId = a.coverMediaId;
    if (c.cover !== undefined && c.cover !== a.coverMediaId) {
      if (c.cover) {
        const [m] = await tx
          .select({ id: t.media.id })
          .from(t.media)
          .where(and(eq(t.media.id, c.cover), eq(t.media.kind, 'image')));
        if (!m) return invalid('This cover photo no longer exists: choose or upload another.', { cover: 'missing' });
      }
      change('cover', a.coverMediaId, c.cover);
      set.coverMediaId = c.cover;
      // The previous photo's focus point belongs to it.
      set.coverObjectPosition = null;
      coverMediaId = c.cover;
    }

    // The body and its call to action.
    const oldCta: ArticleCta | null =
      a.body.en.find((b): b is Extract<ArticleBlock, { type: 'cta' }> => b.type === 'cta') ?? a.cta ?? null;
    let blocks: ArticleBlock[] = a.body.en;
    if (c.blocks !== undefined || c.ctaBtn !== undefined || c.ctaTo !== undefined) {
      const button = c.ctaBtn ?? oldCta?.button ?? '';
      const href = c.ctaTo ?? oldCta?.href ?? '';
      const source = c.blocks ?? a.body.en.map(editBlockOf);
      const next: ArticleBlock[] = [];
      let firstCta = true;
      for (const [i, b] of source.entries()) {
        // The editor's "Call to action inside the article" is the body's first CTA block.
        const block =
          b.kind === 'cta' && firstCta && (c.ctaBtn !== undefined || c.ctaTo !== undefined)
            ? { ...b, button, href }
            : b;
        if (b.kind === 'cta') firstCta = false;
        const out = articleBlockOf(block);
        if ('error' in out) return invalid(`Block ${i + 1}: ${out.error}`, { blocks: out.error });
        if (out.type === 'cta' && !siteHref.safeParse(out.href).success) {
          return invalid(`Block ${i + 1}: the call to action links to a page of the website (starting with /).`, {
            blocks: 'href',
          });
        }
        next.push(out);
      }
      const images = [...new Set(next.flatMap((b) => (b.type === 'image' ? [b.mediaId] : [])))];
      if (images.length) {
        const found = await tx
          .select({ id: t.media.id })
          .from(t.media)
          .where(and(inArray(t.media.id, images), eq(t.media.kind, 'image')));
        if (found.length !== images.length) return invalid('An image block’s photo no longer exists: upload it again.');
      }
      if (JSON.stringify(next) !== JSON.stringify(a.body.en)) {
        before.blocks = a.body.en.length;
        after.blocks = next.length;
        set.body = { ...a.body, en: next };
        const words = next.map(editBlockOf).reduce((n, b) => n + wordCount(blockText(b)), 0);
        set.readMinutes = readMinutesOf(null, words);
        blocks = next;
      }
      const cta: ArticleCta | null = button && href ? { ...(a.cta?.text && { text: a.cta.text }), button, href } : null;
      if ((c.ctaBtn !== undefined || c.ctaTo !== undefined) && change('cta', a.cta, cta)) set.cta = cta;
    }

    // SEO: the search title without the website's suffix; the defaults (title, excerpt) stored as NULL.
    if (c.mt !== undefined) {
      const mt = c.mt.endsWith(TITLE_SUFFIX.trim())
        ? c.mt.slice(0, -TITLE_SUFFIX.trim().length).replace(/[\s·|]+$/, '')
        : c.mt;
      if (mt.length > 120) return invalid('The search title is too long: 60 characters read best.', { mt: 'long' });
      const value = mt && mt !== title ? mt : '';
      if (change('seoTitle', a.seoTitle?.en ?? '', value)) set.seoTitle = withEn(a.seoTitle, value);
    }
    if (c.md !== undefined) {
      if (c.md.length > ARTICLE_LIMITS.seoDescription) {
        return invalid(`The search description is too long: ${ARTICLE_LIMITS.seoDescription} characters at most.`, {
          md: 'long',
        });
      }
      const value = c.md && c.md !== excerpt ? c.md : '';
      if (change('seoDescription', a.seoDescription?.en ?? '', value)) {
        set.seoDescription = withEn(a.seoDescription, value);
      }
    }

    // Switches.
    if (c.feat !== undefined && change('featured', a.featured, c.feat)) set.featured = c.feat;
    if (c.brief !== undefined && change('includeInBrief', a.includeInBrief, c.brief)) set.includeInBrief = c.brief;
    if (c.am !== undefined) {
      const am = c.am ? 'ready' : a.body.am?.length ? 'draft' : 'missing';
      if (change('amStatus', a.amStatus, am)) set.amStatus = am;
    }

    // Workflow and publication time (Addis Ababa).
    const status: Status = c.st ? STATUS_OF[c.st] : a.status;
    let publishAt = a.publishAt;
    const dateGiven = c.date !== undefined || c.time !== undefined;
    if (dateGiven) {
      const date = c.date ?? (a.publishAt ? addisDate(a.publishAt) : '');
      const time = c.time ?? (a.publishAt ? hhmm(a.publishAt) : '');
      if (!date) publishAt = null;
      else {
        const at = fromAddis(date, time || '09:00');
        if (!at) return invalid('Choose a valid publish date and time.', { date: 'invalid' });
        publishAt = at;
      }
    }
    if (status === 'scheduled' && (!publishAt || publishAt <= now)) {
      return invalid('Choose a publish date and time in the future to schedule this article.', { date: 'past' });
    }
    if (status === 'published' && a.status !== 'published' && !dateGiven && (!publishAt || publishAt > now)) {
      publishAt = now;
    }
    if (status === 'published' && (!publishAt || publishAt > now)) {
      return invalid(
        'This publish date is in the future: choose Scheduled to publish the article then, or today to publish it now.',
        { date: 'future' },
      );
    }
    if (status === 'published' || status === 'scheduled') {
      const missing = articleMissing({ title, excerpt, coverMediaId, blocks: blocks.length });
      if (missing.length) {
        return {
          ok: false,
          status: 409,
          error: 'not_ready',
          message: `Not ${status === 'published' ? 'published' : 'scheduled'}: add ${missing.join(', ')} first.`,
        } satisfies Refused;
      }
    }
    const statusChanged = status !== a.status;
    const timeChanged = (publishAt?.getTime() ?? null) !== (a.publishAt?.getTime() ?? null);
    if (statusChanged) set.status = status;
    if (timeChanged) set.publishAt = publishAt;

    const fieldsChanged = Object.keys(after).length > 0;
    if (!fieldsChanged && !statusChanged && !timeChanged) {
      return {
        ok: true,
        message: 'No changes to save',
        unchanged: true,
        id,
        slug: a.slug,
        version: a.updatedAt.toISOString(),
      };
    }

    // "Featured on the Insights page" replaces the current featured report.
    let replaced: string[] = [];
    if (set.featured) {
      replaced = (
        await tx
          .select({ id: t.articles.id })
          .from(t.articles)
          .where(and(eq(t.articles.featured, true), ne(t.articles.id, id)))
      ).map((r) => r.id);
      if (replaced.length) {
        await tx.update(t.articles).set({ featured: false, updatedAt: now }).where(inArray(t.articles.id, replaced));
      }
    }

    await tx
      .update(t.articles)
      .set({ ...set, updatedAt: now })
      .where(eq(t.articles.id, id));

    const name = title;
    if (fieldsChanged) {
      const featuredOnly = Object.keys(after).every((k) => k === 'featured');
      await audit(tx, {
        actorId: user.actor.id,
        action: featuredOnly ? 'article.featured_changed' : 'article.updated',
        entity: 'article',
        entityId: id,
        before,
        after: { ...after, title: name, ...(replaced.length && { replaced }) },
        ip: user.ip,
        at: now,
      });
    }
    if (statusChanged || timeChanged) {
      await audit(tx, {
        actorId: user.actor.id,
        action:
          statusChanged && status === 'published'
            ? 'article.published'
            : statusChanged && a.status === 'published'
              ? 'article.unpublished'
              : 'article.status_changed',
        entity: 'article',
        entityId: id,
        before: { status: a.status, publishAt: a.publishAt?.toISOString() ?? null },
        after: { status, publishAt: publishAt?.toISOString() ?? null, title: name },
        ip: user.ip,
        at: now,
      });
    }

    const message =
      status === 'published'
        ? 'Published · live on the Insights page'
        : status === 'scheduled'
          ? `Scheduled for ${dayText(publishAt!)} ${hhmm(publishAt!)}`
          : a.status === 'published'
            ? 'Saved · taken off the Insights page'
            : 'Saved';
    // The website shows published articles only, so a draft's edits need no refresh unless it was published.
    const refresh = status === 'published' || a.status === 'published' || replaced.length > 0;
    return {
      ok: true,
      message,
      id,
      slug: set.slug ?? a.slug,
      articleStatus: status,
      version: now.toISOString(),
      refresh,
    };
  });

  if (!outcome.ok) return outcome;
  if ('refresh' in outcome) {
    const { refresh, ...done } = outcome;
    if (refresh) refreshArticles();
    return done;
  }
  return outcome;
}

// ── Photos ──

/** A cover or image block photo, uploaded for the article's draft (201). Alt text is required. */
export async function uploadArticlePhoto(
  db: Database,
  user: CrmUser,
  id: string,
  file: UploadedFile | null,
  altText: string | undefined,
  now = new Date(),
): Promise<ArticleOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const alt = (altText ?? '').trim();
  if (!file) return invalid('Choose a photo to upload.', { file: 'Choose a photo.' });
  if (!alt)
    return invalid('Describe the photo first (alt text): it is read out to people who can’t see it.', {
      alt: 'required',
    });
  if (alt.length > 200) return invalid('Keep the photo description under 200 characters.', { alt: 'long' });
  const [a] = await db
    .select({ id: t.articles.id, title: t.articles.title })
    .from(t.articles)
    .where(eq(t.articles.id, id));
  if (!a) return ARTICLE_NOT_FOUND;
  const photo = await preparePhoto(file);
  if (!photo.ok) return { ok: false, status: 400, error: photo.error, message: photo.message };
  const stored = await storeFile(`articles/${id}`, 'webp', photo.data);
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
        folder: 'articles',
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
          articleId: id,
          articleTitle: a.title.en,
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
    message: 'Photo uploaded · save the article to use it',
    photo: { id: stored.id, url: stored.url, width: photo.width, height: photo.height },
  };
}

// ── Scheduled articles ──

/** Publishes every scheduled article whose time has come (the cron route), audited by the system. */
export async function publishDueArticles(db: Database, now = new Date()): Promise<{ published: number }> {
  const due = await db
    .select({ id: t.articles.id, title: t.articles.title, publishAt: t.articles.publishAt })
    .from(t.articles)
    .where(and(eq(t.articles.status, 'scheduled'), lte(t.articles.publishAt, now)));
  let published = 0;
  for (const a of due) {
    const done = await db.transaction(async (tx) => {
      const [r] = (await tx
        .update(t.articles)
        .set({ status: 'published', updatedAt: now })
        .where(
          and(eq(t.articles.id, a.id), eq(t.articles.status, 'scheduled'), lte(t.articles.publishAt, now)),
        )) as unknown as [{ affectedRows: number }];
      if (r.affectedRows !== 1) return false;
      await audit(tx, {
        actorId: null,
        action: 'article.published',
        entity: 'article',
        entityId: a.id,
        before: { status: 'scheduled', publishAt: a.publishAt?.toISOString() ?? null },
        after: { status: 'published', publishAt: a.publishAt?.toISOString() ?? null, title: a.title.en },
        at: now,
      });
      return true;
    });
    if (done) published++;
  }
  if (published) refreshArticles();
  return { published };
}

// ── Subscribers' "Export CSV" ──

/** The active subscribers as CSV (contacts in full for the roles that see contacts, else masked), audited. */
export async function subscribersCsv(
  db: Database,
  user: CrmUser,
  now = new Date(),
): Promise<{ ok: true; csv: string; count: number; filename: string } | Refused> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const rows = await db
    .select({
      contact: t.subscribers.contact,
      contactType: t.subscribers.contactType,
      topics: t.subscribers.topics,
      frequency: t.subscribers.frequency,
      language: t.subscribers.language,
      sourcePage: t.subscribers.sourcePage,
      article: sql<string | null>`json_unquote(json_extract(${t.articles.title}, '$.en'))`,
      consentAt: t.subscribers.consentAt,
      createdAt: t.subscribers.createdAt,
    })
    .from(t.subscribers)
    .leftJoin(t.articles, eq(t.articles.id, t.subscribers.sourceArticleId))
    .where(isNull(t.subscribers.unsubscribedAt))
    .orderBy(sql`${t.subscribers.createdAt} desc`, sql`${t.subscribers.id} desc`);
  const visible = contactVisible(user);
  const header = ['Contact', 'Type', 'Topics', 'Frequency', 'Language', 'Signed up on', 'Article', 'Consent', 'Date'];
  const topicLabel = (k: string) => BRIEF_TOPICS[k as keyof typeof BRIEF_TOPICS] ?? k;
  const lines = rows.map((r) =>
    [
      visible ? r.contact : r.contactType === 'phone' ? maskPhone(r.contact) : maskEmail(r.contact),
      r.contactType,
      (r.topics ?? []).map(topicLabel).join('; ') || 'All topics',
      r.frequency === 'every_article' ? 'Every article' : 'Monthly',
      r.language ?? '',
      r.sourcePage ?? '',
      r.article ?? '',
      r.consentAt ? r.consentAt.toISOString() : '',
      addisDate(r.createdAt),
    ]
      .map(csvCell)
      .join(','),
  );
  await audit(db, {
    actorId: user.actor.id,
    action: 'report.exported',
    entity: 'report',
    entityId: 'subscribers',
    after: { count: rows.length, masked: !visible },
    ip: user.ip,
    at: now,
  });
  return { ok: true, csv: csvText(header, lines), count: rows.length, filename: `subscribers-${addisDate(now)}.csv` };
}
