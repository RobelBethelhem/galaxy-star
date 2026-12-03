// The website's card groups in Home & pages (src/lib/site/content-lists.ts): what the editor shows and sends.
// Client-safe.
import {
  LISTS,
  LIST_KEYS,
  type ContentList,
  type ListKey,
  type ListText,
  type ListValue,
  type ListValues,
} from '@/lib/site/content-lists';

/** A photo a field shows (a media file as the screens show it). */
export type ListPhoto = { id: string; url: string; alt: string; width: number | null; height: number | null };
/**
 * An item in the editor: `from` is its place in the published group (null: added here), so what the stored item
 * holds besides its fields is kept; `photos` are its photo fields' files (the values hold their ids).
 */
export type ListItemView = {
  key: string;
  from: number | null;
  values: ListValues;
  photos: Record<string, ListPhoto | null>;
};
export type ListsData = Record<ListKey, ListItemView[]>;
/** POST /api/crm/website/lists's body: one group, all its items in order. */
export type ListBody = { list: ListKey; items: { from: number | null; values: ListValues }[] };

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const cleanLines = (s: string) => s.split('\n').map(clean).filter(Boolean).join('\n');
/** Lines tidied in place: an empty line stays (it keeps the following lines beside their English ones). */
const alignedLines = (s: string) => s.split('\n').map(clean).join('\n').trimEnd();
/** A value as it would be stored: trimmed, spaces collapsed, empty lines dropped. */
export function normalValue(def: ContentList, key: string, value: ListValue | undefined): ListValue {
  const field = def.fields.find((f) => f.key === key);
  if (!field) return null;
  if (field.kind === 'photo') return typeof value === 'string' && value ? value : null;
  const tidy = field.kind === 'lines' ? cleanLines : clean;
  if (field.l10n) {
    const t: ListText =
      value && typeof value === 'object' ? value : { en: typeof value === 'string' ? value : '', am: '' };
    // Amharic lines keep their place beside the English ones (an untranslated line stays an empty line).
    const am = field.kind === 'lines' ? alignedLines(t.am ?? '') : tidy(t.am ?? '');
    return { en: tidy(t.en ?? ''), am };
  }
  return typeof value === 'string' ? tidy(value) : '';
}
export const normalValues = (def: ContentList, values: ListValues): ListValues =>
  Object.fromEntries(def.fields.map((f) => [f.key, normalValue(def, f.key, values[f.key])]));

export const listBody = (key: ListKey, items: readonly ListItemView[]): ListBody => ({
  list: key,
  items: items.map((it) => ({ from: it.from, values: normalValues(LISTS[key], it.values) })),
});
/** Does the editor's group differ from the published one (an item's text, photo, the order, the number)? */
export function listChanged(key: ListKey, draft: readonly ListItemView[], published: readonly ListItemView[]): boolean {
  const values = (items: readonly ListItemView[]) => JSON.stringify(listBody(key, items).items.map((it) => it.values));
  return values(draft) !== values(published);
}
/** The groups that differ from the website, as the bodies to send. */
export function listChanges(
  draft: Partial<Record<ListKey, ListItemView[]>> | undefined,
  published: ListsData,
): ListBody[] {
  if (!draft) return [];
  return LIST_KEYS.flatMap((key) => {
    const items = draft[key];
    return items && listChanged(key, items, published[key] ?? []) ? [listBody(key, items)] : [];
  });
}
