// Home & pages' page editor: a page's parts hidden or shown, and the parts added to it (src/lib/site/page-layout.ts).
// `saveLayout` publishes one page's changes at once: `page_sections.visible` for the page's own parts (a row is added
// for a part without one) and the added parts' rows (key "x-…", content an AddedPart), in one transaction, audited as
// `page.published` with what changed, then the website's `layout` and `pages` tags are refreshed, so the page shows
// it on its next request. Website content & media edit (Super Admin, Marketing, Content Editor); "View as" is
// read-only.
import 'server-only';
import { and, eq, inArray, max } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import {
  ADDED_KEY,
  ADDED_LIMITS,
  ADDED_TYPES,
  ADDED_TYPE_LABELS,
  PAGES,
  hideableKeys,
  isLayoutPage,
  validHref,
  type AddedPart,
  type LayoutPage,
} from '@/lib/site/page-layout';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import { LAYOUT_TAG, addedPartOf, hasPageRow } from './layout-store';
import type { PublishOutcome } from './publish';

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST)
        console.warn(`[page editor] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setLayoutRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

const line = (max: number, name: string) =>
  z
    .string()
    .max(max, `The ${name} can have ${max} characters at most.`)
    .transform((s) =>
      s
        .replace(/[\u0000-\u001F\u007F]+/g, ' ')
        .replace(/ {2,}/g, ' ')
        .trim(),
    );
const copySchema = z
  .object({
    kicker: line(ADDED_LIMITS.kicker, 'small label'),
    title: line(ADDED_LIMITS.title, 'heading'),
    text: line(ADDED_LIMITS.text, 'paragraph'),
    button: line(ADDED_LIMITS.button, 'button text'),
  })
  .strict();
const addedSchema = z
  .object({
    key: z.string().regex(ADDED_KEY, 'This part could not be read.'),
    type: z.enum(ADDED_TYPES),
    after: z.string().min(1).max(48),
    copy: z.object({ en: copySchema, am: copySchema }).strict(),
    href: z
      .string()
      .trim()
      .max(ADDED_LIMITS.href, `The button’s address can have ${ADDED_LIMITS.href} characters at most.`),
    image: z.string().max(64).nullable(),
    visible: z.boolean(),
  })
  .strict();
const layoutSchema = z
  .object({
    page: z.string(),
    /** A part's key → hidden (true) or shown (false). */
    hidden: z.record(z.string(), z.boolean()).optional(),
    /** Added parts to create or change (each whole). */
    added: z.array(addedSchema).max(ADDED_LIMITS.perPage).optional(),
    /** Added parts to remove. */
    removed: z.array(z.string().regex(ADDED_KEY)).max(ADDED_LIMITS.perPage).optional(),
  })
  .strict();

const same = (a: AddedPart, b: AddedPart) => JSON.stringify(a) === JSON.stringify(b);
const stored = (p: AddedPart) => ({ type: p.type, after: p.after, copy: p.copy, href: p.href, image: p.image });

/** "Publish": one page's hidden parts and added parts, audited, then the website refreshed. */
export async function saveLayout(
  db: Database,
  user: CrmUser,
  body: unknown,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = layoutSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(
      first && !/^Invalid|^Unrecognized|^Too /.test(first) ? first : 'This page could not be read.',
      errors,
    );
  }
  const input = parsed.data;
  if (!isLayoutPage(input.page))
    return invalid('This page is not one of the website’s pages.', { page: 'Unknown page.' });
  const page: LayoutPage = input.page;
  const def = PAGES[page];
  const partLabel = new Map(def.parts.map((p) => [p.key, p.label]));
  const hideable = new Set(hideableKeys(page));
  for (const key of Object.keys(input.hidden ?? {})) {
    if (!hideable.has(key)) {
      return invalid(
        partLabel.has(key)
          ? `“${partLabel.get(key)}” is always shown on this page: it cannot be hidden.`
          : 'That part is not on this page.',
        { [`hidden.${key}`]: 'Cannot be hidden.' },
      );
    }
  }
  const added = input.added ?? [];
  const removed = input.removed ?? [];
  if ((added.length || removed.length) && !def.canAdd) {
    return invalid(`Parts cannot be added to the ${def.label}: its layout is fixed.`, { added: 'Not on this page.' });
  }
  for (const [i, a] of added.entries()) {
    const at = `added.${i}`;
    if (!partLabel.has(a.after))
      return invalid('Choose the part this one comes after.', { [`${at}.after`]: 'Unknown part.' });
    if (!a.copy.en.title)
      return invalid('Write the new part’s heading (in English).', { [`${at}.copy.en.title`]: 'Required.' });
    if (!validHref(a.href)) {
      return invalid(
        'The button’s address must be a page of the website (like /properties or #contact) or start with https://.',
        { [`${at}.href`]: 'Not an address the website can link.' },
      );
    }
    if (a.copy.en.button && !a.href) {
      return invalid('Give the button an address (like /properties or #contact), or leave its text empty.', {
        [`${at}.href`]: 'Required with a button.',
      });
    }
    if (a.type === 'photo' && !a.image)
      return invalid('Choose the photo band’s photo.', { [`${at}.image`]: 'Required.' });
  }
  const imageIds = [...new Set(added.map((a) => a.image).filter((id): id is string => !!id))];

  const outcome = await db.transaction(async (tx) => {
    if (imageIds.length) {
      const found = await tx
        .select({ id: t.media.id })
        .from(t.media)
        .where(
          and(
            inArray(t.media.id, imageIds),
            eq(t.media.kind, 'image'),
            eq(t.media.private, false),
            eq(t.media.approvedForWeb, true),
          ),
        );
      if (found.length !== imageIds.length) {
        const text = 'That photo is not in the media library any more: choose another.';
        return invalid(text, { added: text });
      }
    }
    if (!(await hasPageRow(tx, page))) await tx.insert(t.pages).values({ key: page, createdAt: now, updatedAt: now });
    const rows = await tx
      .select({
        id: t.pageSections.id,
        key: t.pageSections.key,
        visible: t.pageSections.visible,
        content: t.pageSections.content,
      })
      .from(t.pageSections)
      .where(eq(t.pageSections.pageKey, page))
      .for('update');
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const changed: string[] = [];

    // The page's own parts: hidden or shown.
    for (const [key, hide] of Object.entries(input.hidden ?? {})) {
      const row = byKey.get(key);
      const visible = !hide;
      if ((row?.visible ?? true) === visible) continue;
      if (row) await tx.update(t.pageSections).set({ visible, updatedAt: now }).where(eq(t.pageSections.id, row.id));
      else {
        await tx
          .insert(t.pageSections)
          .values({ pageKey: page, key, kind: 'manual', visible, createdAt: now, updatedAt: now });
      }
      changed.push(`${visible ? 'showed' : 'hid'} “${partLabel.get(key)}”`);
    }

    // Added parts: removed, then created or changed.
    for (const key of removed) {
      const row = byKey.get(key);
      if (!row) continue;
      await tx.delete(t.pageSections).where(eq(t.pageSections.id, row.id));
      byKey.delete(key);
      changed.push(`removed ${describe(addedPartOf(key, row.visible, row.content))}`);
    }
    const existing = [...byKey.values()].filter((r) => ADDED_KEY.test(r.key)).length;
    const creating = added.filter((a) => !byKey.has(a.key)).length;
    if (existing + creating > ADDED_LIMITS.perPage) {
      // A refusal rolls the transaction back (src/server/db/refusals.ts): what was hidden, shown or removed above
      // is not kept.
      const text = `A page can have ${ADDED_LIMITS.perPage} added parts at most: remove one first.`;
      return invalid(text, { added: text });
    }
    let [{ next } = { next: 0 }] = creating
      ? await tx
          .select({ next: max(t.pageSections.sort) })
          .from(t.pageSections)
          .where(eq(t.pageSections.pageKey, page))
      : [{ next: 0 }];
    for (const a of added) {
      const row = byKey.get(a.key);
      const before = row ? addedPartOf(a.key, row.visible, row.content) : null;
      if (before && same(before, a)) continue;
      if (row) {
        await tx
          .update(t.pageSections)
          .set({ content: stored(a), visible: a.visible, updatedAt: now })
          .where(eq(t.pageSections.id, row.id));
        changed.push(
          before && before.visible !== a.visible && same({ ...before, visible: a.visible }, a)
            ? `${a.visible ? 'showed' : 'hid'} ${describe(a)}`
            : `changed ${describe(a)}`,
        );
      } else {
        next = Number(next ?? 0) + 1;
        await tx.insert(t.pageSections).values({
          pageKey: page,
          key: a.key,
          kind: 'manual',
          sort: next,
          visible: a.visible,
          content: stored(a),
          createdAt: now,
          updatedAt: now,
        });
        changed.push(`added ${describe(a)} after “${partLabel.get(a.after)}”`);
      }
    }
    if (!changed.length) return { changed };
    await audit(tx, {
      actorId: user.actor.id,
      action: 'page.published',
      entity: 'page',
      entityId: page,
      after: { page: def.label, changed },
      ip: user.ip,
      at: now,
    });
    return { changed };
  });

  if ('ok' in outcome) return outcome;
  if (!outcome.changed.length) {
    return { ok: true, unchanged: true, message: 'Nothing to publish: the website already shows this page so.' };
  }
  revalidator([LAYOUT_TAG, 'pages']);
  return { ok: true, message: `Published on ${def.label}: ${outcome.changed.join(', ')}.` };
}

/** "the text part “Heading”" */
function describe(part: AddedPart | null): string {
  if (!part) return 'an added part';
  const name = ADDED_TYPE_LABELS[part.type].name.toLowerCase();
  const title = part.copy.en.title;
  return `the ${name} part${title ? ` “${title.length > 50 ? `${title.slice(0, 49)}…` : title}”` : ''}`;
}
