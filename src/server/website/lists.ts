// The website's card groups, from Home & pages (src/lib/site/content-lists.ts; at the owner's request, 11 Nov 2026).
// - `readLists`: every group's items as the editor shows them (the published ones, else the design's).
// - `saveList` (POST /api/crm/website/lists): one group as edited: its items in order, each with its fields. One
//   transaction, audited (`content_list.changed`), for Website content & media edit; the website is refreshed.
// A group is stored where its page reads it: a site setting (About's values and steps), a page section's content
// (Home's and Diaspora's), or the FAQ rows.
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import { normalValues, type ListBody, type ListItemView, type ListPhoto, type ListsData } from '@/lib/crm/lists';
import {
  CONTENT_LISTS,
  LISTS,
  isListKey,
  itemValues,
  storedItems,
  toStored,
  type ContentList,
  type ListKey,
  type ListText,
  type ListValues,
} from '@/lib/site/content-lists';
import { isSiteIcon } from '@/lib/site/icons';
import { PAGES, validHref } from '@/lib/site/page-layout';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import type { PublishOutcome } from './publish';

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST) console.warn(`[lists] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setListsRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}
/** The cache tags of the pages that read a store. */
const tagsOf = (def: ContentList): readonly string[] => (def.store.kind === 'setting' ? ['settings'] : ['pages']);

type Row = Record<string, unknown>;
const isObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const faqWhere = (page: string) => and(eq(t.faqs.pageKey, page), eq(t.faqs.visible, true));

/** What a group's store holds: the stored items (undefined: nothing published yet), and the FAQ rows' ids. */
async function readStore(db: DbOrTx, def: ContentList, lock = false): Promise<{ content: unknown; ids: number[] }> {
  const { store } = def;
  if (store.kind === 'setting') {
    const q = db
      .select({ content: t.siteSettings.content })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, store.key));
    const [row] = await (lock ? q.for('update') : q);
    return { content: row?.content ?? undefined, ids: [] };
  }
  if (store.kind === 'section') {
    const q = db
      .select({ content: t.pageSections.content })
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, store.page), eq(t.pageSections.key, store.section)));
    const [row] = await (lock ? q.for('update') : q);
    return { content: isObject(row?.content) ? row.content[store.path] : undefined, ids: [] };
  }
  const q = db
    .select({ id: t.faqs.id, question: t.faqs.question, answer: t.faqs.answer })
    .from(t.faqs)
    .where(faqWhere(store.page))
    .orderBy(asc(t.faqs.sort), asc(t.faqs.id));
  const rows = await (lock ? q.for('update') : q);
  return { content: rows.map((r) => ({ question: r.question, answer: r.answer })), ids: rows.map((r) => r.id) };
}

/** Every group's items, for the editor. */
export async function readLists(db: DbOrTx): Promise<ListsData> {
  const stores = await Promise.all(CONTENT_LISTS.map((def) => readStore(db, def)));
  const lists = CONTENT_LISTS.map((def, i) =>
    storedItems(def, stores[i]!.content).map((item) => itemValues(def, item)),
  );
  const photoFields = (def: ContentList) => def.fields.filter((f) => f.kind === 'photo');
  const ids = new Set<string>();
  CONTENT_LISTS.forEach((def, i) => {
    for (const values of lists[i]!)
      for (const f of photoFields(def)) if (values[f.key]) ids.add(values[f.key] as string);
  });
  const rows = ids.size
    ? await db
        .select({ id: t.media.id, url: t.media.url, alt: t.media.alt, width: t.media.width, height: t.media.height })
        .from(t.media)
        .where(inArray(t.media.id, [...ids]))
    : [];
  const photos = new Map<string, ListPhoto>(
    rows.map((m) => [m.id, { id: m.id, url: m.url, alt: m.alt?.en ?? '', width: m.width, height: m.height }]),
  );
  return Object.fromEntries(
    CONTENT_LISTS.map((def, i) => [
      def.key,
      lists[i]!.map((values, at): ListItemView => ({
        key: `${def.key}:${at}`,
        from: at,
        values,
        photos: Object.fromEntries(
          photoFields(def).map((f) => [f.key, (values[f.key] && photos.get(values[f.key] as string)) || null]),
        ),
      })),
    ]),
  ) as ListsData;
}

// ── Validation ────────────────────────────────────────────────────────────────────────────────────────────────────
const MAX_LINES = 8;
type Checked = { ok: true; items: { from: number | null; values: ListValues }[] } | { ok: false; message: string };

/** The body's items, tidied and checked against the group's fields. */
function check(def: ContentList, body: unknown): Checked {
  const refuse = (message: string): Checked => ({ ok: false, message });
  const raw = isObject(body) && Array.isArray(body.items) ? body.items : null;
  if (!raw) return refuse('These changes could not be read.');
  if (raw.length < def.min) {
    return refuse(
      def.min === 1
        ? `Keep at least one ${def.item}, or hide the part with its switch.`
        : `Keep at least ${def.min} ${def.items}.`,
    );
  }
  if (raw.length > def.max) return refuse(`“${def.title}” can have ${def.max} ${def.items} at most.`);
  const items: { from: number | null; values: ListValues }[] = [];
  for (const [i, entry] of raw.entries()) {
    const n = i + 1;
    if (!isObject(entry) || !isObject(entry.values)) return refuse('These changes could not be read.');
    const from = typeof entry.from === 'number' && Number.isInteger(entry.from) && entry.from >= 0 ? entry.from : null;
    const given: ListValues = {};
    for (const f of def.fields) {
      const v = (entry.values as Row)[f.key];
      if (f.kind === 'photo') {
        if (v !== null && v !== undefined && !(typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v))) {
          return refuse('A chosen photo could not be read: choose it again.');
        }
        given[f.key] = typeof v === 'string' ? v : null;
      } else if (f.l10n) {
        if (!isObject(v) || typeof v.en !== 'string' || (v.am !== undefined && typeof v.am !== 'string')) {
          return refuse('These changes could not be read.');
        }
        given[f.key] = { en: v.en, am: (v.am as string | undefined) ?? '' };
      } else {
        if (typeof v !== 'string') return refuse('These changes could not be read.');
        given[f.key] = v;
      }
    }
    const values = normalValues(def, given);
    for (const f of def.fields) {
      const v = values[f.key];
      const what = `${f.label.replace(/ \(.*\)$/, '').toLowerCase()} of ${def.item} ${n}`;
      const texts: string[] =
        f.kind === 'photo' ? [] : typeof v === 'string' ? [v] : [(v as ListText).en, (v as ListText).am];
      if (f.kind === 'lines') {
        const lines = texts.flatMap((x) => x.split('\n'));
        if (texts.some((x) => x.split('\n').length > MAX_LINES)) {
          return refuse(`The ${what} can have ${MAX_LINES} lines at most.`);
        }
        if (lines.some((x) => x.length > f.max))
          return refuse(`A line of the ${what} can have ${f.max} characters at most.`);
      } else if (texts.some((x) => x.length > f.max)) {
        return refuse(`The ${what} can have ${f.max} characters at most.`);
      }
      if (f.kind === 'icon' && !isSiteIcon(v)) return refuse(`Choose the icon of ${def.item} ${n}.`);
      if (f.kind === 'link' && !validHref(v as string)) {
        return refuse(
          `The ${what} must be a page of the website (like /properties or #contact) or start with https://.`,
        );
      }
      if (f.required) {
        const empty = f.kind === 'photo' ? !v : typeof v === 'string' ? !v : !(v as ListText).en;
        if (empty) {
          return refuse(
            f.kind === 'photo'
              ? `Choose the photo of ${def.item} ${n}.`
              : `Write the ${what}${f.l10n ? ' (in English)' : ''}, or remove the ${def.item}.`,
          );
        }
      }
    }
    // A link's text and its address go together.
    if ('link' in values && 'href' in values) {
      const label = (values.link as ListText).en;
      if (label && !values.href) {
        return refuse(
          `Give the link of ${def.item} ${n} an address (like /projects or #delivered), or leave its text empty.`,
        );
      }
      if (!label) {
        values.href = '';
        values.link = { en: '', am: '' };
      }
    }
    items.push({ from, values });
  }
  return { ok: true, items };
}

/** "Publish": one group's items as edited, audited, then the website refreshed. */
export async function saveList(db: Database, user: CrmUser, body: unknown, now = new Date()): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const key = isObject(body) ? body.list : null;
  if (!isListKey(key)) return invalid('That is not a part of the website this screen manages.', { list: 'Unknown.' });
  const def = LISTS[key];
  const checked = check(def, body);
  if (!checked.ok) return invalid(checked.message, { items: checked.message });
  const { items } = checked;
  const photoKeys = def.fields.filter((f) => f.kind === 'photo').map((f) => f.key);
  const photoIds = [
    ...new Set(items.flatMap((it) => photoKeys.map((k) => it.values[k])).filter((id) => !!id)),
  ] as string[];

  const outcome = await db.transaction(async (tx) => {
    if (photoIds.length) {
      const found = await tx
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
      if (found.length !== photoIds.length) return 'missing' as const;
    }
    const { content, ids } = await readStore(tx, def, true);
    const before = storedItems(def, content);
    const same =
      JSON.stringify(before.map((item) => normalValues(def, itemValues(def, item)))) ===
      JSON.stringify(items.map((it) => it.values));
    if (same) return 'same' as const;
    const next = items.map((it, i) => toStored(def, it.values, it.from !== null ? (before[it.from] ?? null) : null, i));

    const { store } = def;
    if (store.kind === 'setting') {
      await tx
        .insert(t.siteSettings)
        .values({ key: store.key, content: next, updatedBy: user.actor.id, updatedAt: now })
        .onDuplicateKeyUpdate({ set: { content: next, draft: null, updatedBy: user.actor.id, updatedAt: now } });
    } else if (store.kind === 'section') {
      const where = and(eq(t.pageSections.pageKey, store.page), eq(t.pageSections.key, store.section));
      const [row] = await tx.select({ content: t.pageSections.content }).from(t.pageSections).where(where);
      if (row) {
        const merged = { ...(isObject(row.content) ? row.content : {}), [store.path]: next };
        await tx.update(t.pageSections).set({ content: merged, updatedAt: now }).where(where);
      } else {
        const [page] = await tx.select({ key: t.pages.key }).from(t.pages).where(eq(t.pages.key, store.page));
        if (!page) await tx.insert(t.pages).values({ key: store.page, createdAt: now, updatedAt: now });
        await tx.insert(t.pageSections).values({
          pageKey: store.page,
          key: store.section,
          kind: 'manual',
          content: { [store.path]: next },
          createdAt: now,
          updatedAt: now,
        });
      }
    } else {
      // The FAQ's rows: an item that was a row keeps it; the others are new rows; rows left over go.
      const kept = new Set<number>();
      for (const [i, it] of items.entries()) {
        const id = it.from !== null ? ids[it.from] : undefined;
        const row = next[i] as { question: { en: string; am?: string }; answer: { en: string; am?: string } };
        if (id !== undefined && !kept.has(id)) {
          kept.add(id);
          await tx
            .update(t.faqs)
            .set({ question: row.question, answer: row.answer, sort: i, updatedAt: now })
            .where(eq(t.faqs.id, id));
        } else {
          await tx.insert(t.faqs).values({
            pageKey: store.page,
            question: row.question,
            answer: row.answer,
            sort: i,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      const gone = ids.filter((id) => !kept.has(id));
      if (gone.length) await tx.delete(t.faqs).where(inArray(t.faqs.id, gone));
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'content_list.changed',
      entity: 'content_list',
      entityId: def.key,
      before: { items: before },
      after: { page: PAGES[def.page].label, list: def.title, count: next.length, items: next },
      ip: user.ip,
      at: now,
    });
    return 'saved' as const;
  });
  if (outcome === 'missing') {
    return invalid('A chosen photo is no longer in the media library: choose another.', { photo: 'missing' });
  }
  const title = def.title.charAt(0).toLowerCase() + def.title.slice(1);
  if (outcome === 'same') {
    return { ok: true, unchanged: true, message: `Nothing to publish: the website already shows ${title}.` };
  }
  revalidator(tagsOf(def));
  const n = items.length;
  return {
    ok: true,
    message: `Published on ${PAGES[def.page].label}: ${title} (${n} ${n === 1 ? def.item : def.items}).`,
  };
}

/** A group's key for a body (tests and the API's matrix). */
export type { ListBody, ListKey };
