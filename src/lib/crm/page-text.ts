// Home & pages' "Page text" (src/components/crm/website/page-text.tsx): the editor's types and limits, and how its
// list is put together from the website's texts (src/lib/copy/catalogue.generated.json, `pnpm copy:extract`) and the
// published wordings (site_settings `copy`). Pure and client-safe.
import { copyKey, type CopyStore } from '@/lib/copy/text';

export const COPY_LIMITS = { text: 600, wording: 1200, changes: 200 } as const;

/** One text's change: a language left out is not touched; an empty wording shows the design's text again. */
export type CopyChange = { text: string; en?: string | null; am?: string | null };

export type PageTextKind = 'text' | 'hint' | 'label' | 'image';
export type PageTextGroup = { name: string; texts: { text: string; kind: PageTextKind }[] };
export type PageTextPage = { id: string; label: string; groups: PageTextGroup[] };
/** The screen's data: the website's texts by page, and what is published. */
export type PageTextData = { pages: PageTextPage[]; store: CopyStore };

export const KIND_NOTE: Record<PageTextKind, string> = {
  text: '',
  hint: 'a field’s hint',
  label: 'read by screen readers',
  image: 'an image’s description',
};

/** The id of the page that lists the texts added by hand ("Any other text"). */
export const OTHER_PAGE = 'other';

/** The published texts no page lists: added by hand, or from a page since reworded in the code. */
export function otherTexts(data: PageTextData): string[] {
  const listed = new Set(data.pages.flatMap((p) => p.groups.flatMap((g) => g.texts.map((x) => x.text))));
  const published = new Set([...Object.keys(data.store.en ?? {}), ...Object.keys(data.store.am ?? {})]);
  return [...published].filter((x) => !listed.has(x)).sort((a, b) => a.localeCompare(b));
}

/** The pages a text is on (their labels), for "also on". */
export function pagesOf(data: PageTextData): Map<string, string[]> {
  const where = new Map<string, string[]>();
  for (const p of data.pages) {
    for (const g of p.groups) {
      for (const x of g.texts) {
        const list = where.get(x.text) ?? [];
        if (!list.includes(p.label)) list.push(p.label);
        where.set(x.text, list);
      }
    }
  }
  return where;
}

export type Draft = Record<string, { en?: string; am?: string }>;

/** The draft's entries that differ from what is published, as the API takes them. */
export function draftChanges(store: CopyStore, draft: Draft): CopyChange[] {
  const changes: CopyChange[] = [];
  for (const [text, d] of Object.entries(draft)) {
    const change: CopyChange = { text };
    for (const locale of ['en', 'am'] as const) {
      const typed = d[locale];
      if (typed === undefined) continue;
      const now = typed.trim();
      const before = store[locale]?.[text] ?? '';
      // English: the design's own text is no rewording.
      const value = locale === 'en' && copyKey(now) === text ? '' : now;
      if (value !== before) change[locale] = value;
    }
    if (change.en !== undefined || change.am !== undefined) changes.push(change);
  }
  return changes;
}

/** Does a text match the search (in the design's text or a wording)? */
export function matches(query: string, text: string, store: CopyStore, draft: Draft): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [text, draft[text]?.en, draft[text]?.am, store.en?.[text], store.am?.[text]].some((v) =>
    v?.toLowerCase().includes(q),
  );
}
