// "Publish changes" of Menu, about & careers: the page's drafts merged into what is stored, keeping what the editor
// doesn't show (Amharic, photos, stats, links). Pure: src/server/company/manage.ts writes the result; unit-tested in
// tests/unit/crm-company.test.ts.
import { isPlaceholder } from '@/lib/crm/company';

export type Content = Record<string, unknown>;
export const isObject = (v: unknown): v is Content => !!v && typeof v === 'object' && !Array.isArray(v);
export const list = (v: unknown): Content[] => (Array.isArray(v) ? v.filter(isObject) : []);
export const en = (v: unknown): string =>
  typeof v === 'string' ? v : isObject(v) && typeof v.en === 'string' ? v.en : '';

/** Same JSON value, whatever the key order (MySQL stores JSON objects with its own key order). */
export function sameJson(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : isObject(v)
        ? Object.fromEntries(
            Object.keys(v)
              .filter((k) => v[k] !== undefined)
              .sort()
              .map((k) => [k, canon(v[k])]),
          )
        : v;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/** A translatable value with new English: an L10n keeps its other languages; a plain string stays plain. */
export function withEnglish(stored: unknown, text: string): unknown {
  if (isObject(stored) && typeof stored.en === 'string') return stored.en === text ? stored : { ...stored, en: text };
  if (typeof stored === 'string') return text;
  return { en: text };
}

/** A manual figure as stored: the seed's numbers stay numbers; anything else is the text typed. */
function figureValue(stored: unknown, typed: string): unknown {
  if (stored !== undefined && stored !== null && String(stored) === typed) return stored;
  return /^\d{1,9}$/.test(typed) ? Number(typed) : typed;
}

/** About's figures with the page's switch and manual values. */
export function mergeFigures(
  stored: unknown,
  input: { auto: boolean; values: Partial<Record<string, string>> },
): { auto: boolean; values: Content } {
  const s = isObject(stored) ? stored : {};
  const values: Content = isObject(s.values) ? { ...s.values } : {};
  for (const [key, typed] of Object.entries(input.values)) {
    if (typed === undefined) continue;
    values[key] = figureValue(values[key], typed);
  }
  return { ...s, auto: input.auto, values };
}

/** A new year's link (the editor has no field for it): the Projects page. */
const NEW_YEAR_LINK = { href: '/projects', linkLabel: { en: 'See our projects' } };

/** The timeline with the page's years: stored years keep their photos, stats and links; added years are appended. */
export function mergeTimeline(
  stored: unknown,
  years: readonly { y: string; s: string; t: string; x: string }[],
): Content[] | null {
  const old = list(stored).filter((y) => typeof y.year === 'string' && y.year);
  if (years.length < old.length) return null;
  return years.map((y, i) => {
    const o = old[i];
    if (!o)
      return { year: y.y, label: { en: y.s }, title: { en: y.t }, text: { en: y.x }, stats: [], ...NEW_YEAR_LINK };
    return {
      ...o,
      year: y.y,
      label: withEnglish(o.label, y.s),
      title: withEnglish(o.title, y.t),
      text: withEnglish(o.text, y.x),
    };
  });
}

/** The leadership with the page's names: an empty name (or a bracketed one) is the "[Full name]" placeholder. */
export function mergeLeadership(stored: unknown, leaders: readonly { role: string; name: string }[]): Content[] | null {
  const old = list(stored);
  if (leaders.length !== old.length || leaders.some((l, i) => en(old[i]!.role) !== l.role)) return null;
  return old.map((o, i) => {
    const typed = leaders[i]!.name.trim();
    const name = isPlaceholder(typed)
      ? typeof o.name === 'string' && isPlaceholder(o.name)
        ? o.name
        : '[Full name]'
      : typed;
    return { ...o, name };
  });
}

/** The icon a new link gets, by the page it opens (the menu's own links use these). */
export const NEW_LINK_ICON: Record<string, string> = {
  props: 'building',
  projs: 'crane',
  ins: 'news',
  about: 'info',
  main: 'play',
};
