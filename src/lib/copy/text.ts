// The website's editable wording (CRM › Home & pages › "Page text"). The pages keep the design's copy in their
// markup; a wording published from the CRM replaces it wherever that exact text is shown, per language. Pure and
// client-safe: the lookup the JSX runtime (./jsx-runtime.ts) uses on every host element of the website.

export type CopyLocale = 'en' | 'am';
/** One language's published wordings: the design's text (trimmed) → the text shown instead. */
export type CopyMap = ReadonlyMap<string, string>;
/** The same as plain entries, for the browser (the layout passes them to the provider). */
export type CopyEntries = readonly (readonly [source: string, text: string])[];
/** site_settings `copy`: per language, the design's text → the published wording. */
export type CopyStore = Partial<Record<CopyLocale, Record<string, string>>>;

/** The attributes whose value is wording a visitor reads or hears. */
export const COPY_ATTRIBUTES = ['placeholder', 'aria-label', 'alt', 'title', 'aria-roledescription', 'label'] as const;

/** Elements whose text is never wording (code, styles, the document's own tags). */
export const COPY_SKIPPED_TAGS: ReadonlySet<string> = new Set([
  'html',
  'head',
  'body',
  'script',
  'style',
  'meta',
  'link',
]);

/** A string with a letter in it (any script): numbers, symbols and spaces alone are never wording. */
export const isWording = (s: string): boolean => /\p{L}/u.test(s);

/** The key of a text: trimmed, inner whitespace collapsed (as JSX collapses it). */
export const copyKey = (s: string): string => s.trim().replace(/\s+/g, ' ');

/** `text` as published, keeping the spaces around it; unchanged without a published wording. */
export function wordingOf(map: CopyMap, text: string): string {
  if (!map.size || !isWording(text)) return text;
  const to = map.get(copyKey(text));
  if (to === undefined) return text;
  const lead = /^\s*/.exec(text)![0];
  const trail = /\s*$/.exec(text)![0];
  return lead + to + (lead.length === text.length ? '' : trail);
}

/** The wordings one language shows: Amharic falls back to the English wording, then to the design's text. */
export function copyEntriesFor(store: CopyStore | null | undefined, locale: CopyLocale): CopyEntries {
  const en = store?.en ?? {};
  const own = locale === 'en' ? {} : (store?.[locale] ?? {});
  const merged = new Map<string, string>();
  for (const [k, v] of Object.entries(en)) if (typeof v === 'string' && v.trim()) merged.set(k, v);
  for (const [k, v] of Object.entries(own)) if (typeof v === 'string' && v.trim()) merged.set(k, v);
  return [...merged];
}
