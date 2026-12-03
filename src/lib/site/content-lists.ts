// The website's card groups that the CRM manages as content (at the owner's request, 11 Nov 2026): a group of cards,
// steps or lines whose items are added, removed, put in order and edited in Home & pages, in the part they belong to
// ("How we work": the steps; "What we stand for": the value cards; "Why Galaxy Star": the reasons and the
// verification steps…). One registry describes each group: its fields, where it is stored, the design's own items
// (shown until a group is first published), and where its items are in the page (for the editor's preview).
// - The website's components read a group with `listItems()` (or their page's query does), so a published group
//   replaces the design's items and nothing else changes: with the design's items the markup is the design's.
// - The CRM reads and saves a group with src/server/website/lists.ts (POST /api/crm/website/lists).
// - The people of About › Leadership are not here: they have their own editor (src/lib/crm/people.ts).
// Pure and client-safe. Not wording for "Page text": these texts are edited as the items they belong to, so this file
// is left out of the catalogue (scripts/copy-catalogue.ts).
import { isSiteIcon } from './icons';
import type { LayoutPage } from './page-layout';

export type ListText = { en: string; am: string };
/**
 * A field of an item:
 * - `line` / `text`: one line, or a paragraph; `l10n` when it has a wording per language;
 * - `lines`: several short lines (one per line in the editor), per language;
 * - `icon`: one of the website's card icons (src/lib/site/icons.ts);
 * - `photo`: a photo of the media library (stored as its media id, under the field's key);
 * - `link`: an address the website may link (a page or anchor of the website, https, tel, mailto).
 */
export type ListField = {
  key: string;
  label: string;
  kind: 'line' | 'text' | 'lines' | 'icon' | 'photo' | 'link';
  l10n?: boolean;
  required?: boolean;
  /** Characters at most (each line, for `lines`). */
  max: number;
  hint?: string;
};
/** Where a group is stored: a site setting (the items), a page section's content (`path`: its key), or the FAQ rows. */
export type ListStore =
  | { kind: 'setting'; key: string }
  | { kind: 'section'; page: string; section: string; path: string }
  | { kind: 'faqs'; page: string };
/**
 * Where the items are in the page, inside their part: `items` selects them; `fields` gives, per field, the element
 * inside an item that shows it ('' = the item itself); `number`, `icon` and `photo` the elements that show the item's
 * number, icon (an <svg>) and photo (an <img>). `custom`: a group the preview draws its own way.
 */
export type ListPreview = {
  items: string;
  fields?: Record<string, string>;
  number?: { at: string; pad: number };
  icon?: string;
  photo?: string;
  custom?: 'ticker';
};
export type ContentList = {
  key: string;
  page: LayoutPage;
  /** The part of the page it belongs to (a key of PAGES[page].parts). */
  part: string;
  /** "The steps" (the editor's heading), "step" and "steps" (an item, the items). */
  title: string;
  item: string;
  items: string;
  fields: readonly ListField[];
  min: number;
  max: number;
  /** Something the owner should know when the number of items changes. */
  note?: string;
  store: ListStore;
  /** The stored key that holds an item's number ("01"), written in order when the group is published. */
  numbered?: string;
  /** The design's items, in the stored form: what the website shows until the group is first published. */
  defaults?: readonly Record<string, unknown>[];
  preview: ListPreview | null;
};

const en = (text: string) => ({ en: text });
const TITLE = (max = 60): ListField => ({
  key: 'title',
  label: 'Title',
  kind: 'line',
  l10n: true,
  required: true,
  max,
});
const TEXT = (max = 240): ListField => ({ key: 'text', label: 'Text', kind: 'text', l10n: true, max });
const ICON: ListField = { key: 'icon', label: 'Icon', kind: 'icon', max: 40 };

export const CONTENT_LISTS = [
  // ── About us ──
  {
    key: 'about.values',
    page: 'about',
    part: 'values',
    title: 'The value cards',
    item: 'value',
    items: 'values',
    fields: [ICON, TITLE(), TEXT()],
    min: 1,
    max: 8,
    store: { kind: 'setting', key: 'about.values' },
    numbered: 'number',
    preview: {
      items: '.vals > .val',
      fields: { title: 'b', text: '.t-body' },
      number: { at: '.vn', pad: 2 },
      icon: '.vi svg',
    },
  },
  {
    key: 'about.process',
    page: 'about',
    part: 'process',
    title: 'The steps',
    item: 'step',
    items: 'steps',
    fields: [TITLE(), TEXT()],
    min: 1,
    max: 9,
    note: 'The heading says how many steps there are (“Seven steps…”): change it in the texts below when you add or remove a step.',
    store: { kind: 'setting', key: 'about.process' },
    preview: { items: '.bsteps > div', fields: { title: 'b', text: '.t-body' } },
  },
  // ── Home ──
  {
    key: 'home.ticker',
    page: 'home',
    part: 'ticker',
    title: 'The neighbourhoods',
    item: 'name',
    items: 'names',
    fields: [{ key: 'name', label: 'Name', kind: 'line', required: true, max: 30 }],
    min: 2,
    max: 16,
    store: { kind: 'section', page: 'home', section: 'ticker', path: 'items' },
    defaults: ['BOLE', 'CMC', 'AYAT', 'SARBET', 'KAZANCHIS', 'LEBU', 'OLD AIRPORT', 'SUMMIT'].map((name) => ({ name })),
    preview: { items: '.mq > span', custom: 'ticker' },
  },
  {
    key: 'home.cards',
    page: 'home',
    part: 'why',
    title: 'The reason cards',
    item: 'card',
    items: 'cards',
    fields: [
      ICON,
      TITLE(),
      TEXT(),
      { key: 'link', label: 'Link text (optional)', kind: 'line', l10n: true, max: 40 },
      {
        key: 'href',
        label: 'Link address',
        kind: 'link',
        max: 200,
        hint: 'A page or a part of the website (like /projects or #delivered), or an https address',
      },
    ],
    min: 1,
    max: 8,
    store: { kind: 'section', page: 'home', section: 'why', path: 'cards' },
    defaults: [
      {
        icon: 'shield',
        title: en('Verified titles & permits'),
        text: en(
          'Title deed, building permit and encumbrance checks are done before a unit is listed. You receive copies before you pay.',
        ),
      },
      {
        icon: 'contract',
        title: en('Payment plans in writing'),
        text: en(
          'Every installment, date and amount is set out in your contract. No verbal promises, no surprises at handover.',
        ),
      },
      {
        icon: 'advisor',
        title: en('One named advisor'),
        text: en('The same person follows your enquiry from first message to site visit, reservation and handover.'),
      },
      {
        icon: 'keys',
        title: en('Delivered, not promised'),
        text: en('Completed projects are shown with real photography and handover dates.'),
        link: en('See delivered projects →'),
        href: '#delivered',
      },
    ],
    preview: { items: '.pill', fields: { title: 'h3', text: 'p', link: 'a.lnk' }, icon: '.ico svg' },
  },
  {
    key: 'home.steps',
    page: 'home',
    part: 'why',
    title: 'The verification steps',
    item: 'step',
    items: 'steps',
    fields: [TITLE(), TEXT()],
    min: 1,
    max: 8,
    store: { kind: 'section', page: 'home', section: 'why', path: 'steps' },
    defaults: [
      {
        title: en('Title deed check'),
        text: en('Ownership and encumbrances confirmed with the land administration office.'),
      },
      {
        title: en('Permit & plan review'),
        text: en('Building permit and approved plans matched to the exact unit you choose.'),
      },
      {
        title: en('Contract review'),
        text: en('Sale contract and payment schedule shared for review — with your lawyer if you wish.'),
      },
      {
        title: en('Registration & handover'),
        text: en('Keys, documents and registration completed together, on record.'),
      },
    ],
    preview: { items: 'ol > li', fields: { title: 'strong', text: '.t-muted' }, number: { at: '.disp', pad: 2 } },
  },
  {
    key: 'home.stories',
    page: 'home',
    part: 'delivered',
    title: 'The handover stories',
    item: 'story',
    items: 'stories',
    fields: [
      { key: 'story', label: 'The story', kind: 'text', l10n: true, required: true, max: 400 },
      { key: 'name', label: 'Client’s name', kind: 'line', max: 80 },
      {
        key: 'detail',
        label: 'Line under the name',
        kind: 'line',
        l10n: true,
        max: 80,
        hint: 'For example: Verified buyer · Sarbet Heights',
      },
      { key: 'initial', label: 'Initial (in the round badge)', kind: 'line', max: 3 },
    ],
    min: 1,
    max: 9,
    note: 'Publish only stories the client has approved in writing.',
    store: { kind: 'section', page: 'home', section: 'delivered', path: 'stories' },
    // HANDOFF §10: the design's placeholders, until approved testimonials exist.
    defaults: [
      {
        story: en('[Approved diaspora buyer story — e.g. reserving from Washington DC after a virtual tour.]'),
        name: '[Client name]',
        detail: en('Verified buyer · [Project]'),
        initial: '[A]',
      },
      {
        story: en('[Approved family handover story — e.g. keys received with title documents on the agreed date.]'),
        name: '[Client name]',
        detail: en('Verified buyer · [Project]'),
        initial: '[B]',
      },
      {
        story: en('[Approved investor story — e.g. why they chose an off-plan unit and how the payment plan worked.]'),
        name: '[Client name]',
        detail: en('Verified investor · [Project]'),
        initial: '[C]',
      },
    ],
    preview: {
      items: 'figure.quote',
      fields: { story: 'blockquote', name: 'figcaption strong', detail: 'figcaption .mini', initial: '.av' },
    },
  },
  // ── Diaspora & Investment ──
  {
    key: 'diaspora.features',
    page: 'diaspora',
    part: 'hero',
    title: 'The promises under the hero',
    item: 'promise',
    items: 'promises',
    fields: [ICON, TITLE(40), { key: 'text', label: 'Text', kind: 'line', l10n: true, max: 60 }],
    min: 1,
    max: 6,
    store: { kind: 'section', page: 'diaspora', section: 'hero', path: 'features' },
    defaults: [
      { icon: 'video', title: en('Live video tours'), text: en('WhatsApp, Zoom or Google Meet') },
      { icon: 'time', title: en('Your time zone'), text: en('Evening and weekend slots') },
      { icon: 'document-check', title: en('Documents on record'), text: en('Every step shared digitally') },
      { icon: 'representative', title: en('Representative support'), text: en('Power-of-attorney guidance') },
    ],
    preview: { items: '.feat', fields: { title: 'strong', text: '.mini' }, icon: '.ico svg' },
  },
  {
    key: 'diaspora.steps',
    page: 'diaspora',
    part: 'journey',
    title: 'The steps of the journey',
    item: 'step',
    items: 'steps',
    fields: [
      TITLE(),
      { key: 'text', label: 'What happens', kind: 'text', l10n: true, max: 400 },
      {
        key: 'receive',
        label: '“You receive” (one per line)',
        kind: 'lines',
        l10n: true,
        max: 60,
      },
    ],
    min: 2,
    max: 9,
    note:
      'The heading says how many steps there are (“Six steps…”): change it in the texts below when you add or remove ' +
      'a step. The preview shows the steps’ names at once; a step’s text and “You receive” after you publish.',
    store: { kind: 'section', page: 'diaspora', section: 'journey', path: 'steps' },
    preview: { items: '[role="tablist"] > button.step', fields: { title: 'strong' }, number: { at: '.num', pad: 1 } },
  },
  {
    key: 'diaspora.documents',
    page: 'diaspora',
    part: 'journey',
    title: '“Documents you may need”',
    item: 'document',
    items: 'documents',
    fields: [{ key: 'text', label: 'Document', kind: 'line', l10n: true, required: true, max: 140 }],
    min: 1,
    max: 10,
    store: { kind: 'section', page: 'diaspora', section: 'journey', path: 'documents' },
    defaults: [
      'Valid passport',
      'Ethiopian Origin ID (Yellow Card), if you hold foreign citizenship',
      'Power of attorney, if a representative signs for you',
      'Proof of transfer for payments sent from abroad',
    ].map((text) => ({ text: en(text) })),
    preview: { items: 'ul.t-ink2 > li', fields: { text: '' } },
  },
  {
    key: 'diaspora.paths',
    page: 'diaspora',
    part: 'paths',
    title: 'The investment cards',
    item: 'card',
    items: 'cards',
    fields: [
      { key: 'image', label: 'Photo', kind: 'photo', required: true, max: 36 },
      TITLE(),
      TEXT(),
      { key: 'cta', label: 'Link text', kind: 'line', l10n: true, required: true, max: 40 },
      {
        key: 'href',
        label: 'Link address',
        kind: 'link',
        required: true,
        max: 200,
        hint: 'A page of the website, like /properties?completion=ready',
      },
    ],
    min: 1,
    max: 6,
    store: { kind: 'section', page: 'diaspora', section: 'paths', path: 'items' },
    preview: { items: 'a.path', fields: { title: 'strong', text: 'p', cta: '.lnk' }, photo: '.cimg img' },
  },
  {
    key: 'diaspora.faq',
    page: 'diaspora',
    part: 'faq',
    title: 'The questions',
    item: 'question',
    items: 'questions',
    fields: [
      { key: 'question', label: 'Question', kind: 'line', l10n: true, required: true, max: 200 },
      { key: 'answer', label: 'Answer', kind: 'text', l10n: true, required: true, max: 1200 },
    ],
    min: 1,
    max: 20,
    store: { kind: 'faqs', page: 'diaspora' },
    preview: { items: '.faq', fields: { question: 'button', answer: 'p' } },
  },
] as const satisfies readonly ContentList[];

export type ListKey = (typeof CONTENT_LISTS)[number]['key'];
export const LIST_KEYS = CONTENT_LISTS.map((l) => l.key) as ListKey[];
export const LISTS = Object.fromEntries(CONTENT_LISTS.map((l) => [l.key, l])) as unknown as Record<
  ListKey,
  ContentList
>;
export const isListKey = (key: unknown): key is ListKey =>
  typeof key === 'string' && Object.prototype.hasOwnProperty.call(LISTS, key);
/** A part's groups, in the page's order. */
export const listsOf = (page: LayoutPage, part: string): ContentList[] =>
  CONTENT_LISTS.filter((l) => l.page === page && l.part === part);

// ── An item's values ──────────────────────────────────────────────────────────────────────────────────────────────
/** A field's value in the editor and on the wire: a text, a text per language, or a photo's media id (null: none). */
export type ListValue = string | ListText | null;
export type ListValues = Record<string, ListValue>;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const l10n = (v: unknown): ListText =>
  typeof v === 'string' ? { en: v, am: '' } : isObject(v) ? { en: str(v.en), am: str(v.am) } : { en: '', am: '' };

/** The stored items of a group: what was published, else the design's. */
export function storedItems(def: ContentList, content: unknown): Record<string, unknown>[] {
  const list = Array.isArray(content) ? content : (def.defaults ?? []);
  return list.filter(isObject);
}

/** A stored item's fields as values. */
export function itemValues(def: ContentList, item: Record<string, unknown>): ListValues {
  const out: ListValues = {};
  for (const f of def.fields) {
    const v = item[f.key];
    if (f.kind === 'photo') out[f.key] = str(v) || null;
    else if (f.kind === 'icon') out[f.key] = isSiteIcon(v) ? v : 'shield-check';
    else if (f.kind === 'lines') {
      const lines = (Array.isArray(v) ? v : []).map(l10n);
      out[f.key] = {
        en: lines.map((l) => l.en).join('\n'),
        am: lines
          .map((l) => l.am)
          .join('\n')
          .replace(/\n+$/, ''),
      };
    } else out[f.key] = f.l10n ? l10n(v) : str(v);
  }
  return out;
}

const linesOf = (text: string): string[] => text.split('\n').map((l) => l.trim());
/**
 * An item as it is stored: its fields, on top of what the item it was (`was`) holds besides them (a photo's position,
 * its own alt text; dropped when the photo is another one), with its number when the group is numbered.
 */
export function toStored(
  def: ContentList,
  values: ListValues,
  was: Record<string, unknown> | null,
  index: number,
): Record<string, unknown> {
  const known = new Set<string>(def.fields.map((f) => f.key));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(was ?? {})) if (!known.has(k)) out[k] = v;
  for (const f of def.fields) {
    const v = values[f.key];
    if (f.kind === 'photo') {
      const id = typeof v === 'string' && v ? v : null;
      if (id !== (str(was?.[f.key]) || null)) {
        delete out.imageAlt;
        delete out.objectPosition;
      }
      out[f.key] = id;
    } else if (f.kind === 'lines') {
      const t = l10n(v);
      const am = linesOf(t.am);
      out[f.key] = linesOf(t.en)
        .map((line, i) => (line ? (am[i] ? { en: line, am: am[i] } : { en: line }) : null))
        .filter((l) => l !== null);
    } else if (f.l10n) {
      const t = l10n(v);
      if (t.en || t.am || f.required) out[f.key] = t.am ? { en: t.en, am: t.am } : { en: t.en };
    } else if (str(v) || f.required || f.kind === 'icon') out[f.key] = str(v);
  }
  if (def.numbered) out[def.numbered] = String(index + 1).padStart(2, '0');
  return out;
}

/** A text of an item in a language: Amharic falls back to English. */
export const pickText = (value: ListValue | undefined, locale: string): string =>
  typeof value === 'string' ? value : value ? (locale === 'am' && value.am ? value.am : value.en) : '';

/** The items of a group as a page shows them in `locale`: every field a text (an icon's key, a link's address). */
export function listItems(def: ContentList, content: unknown, locale: string): Record<string, string>[] {
  return storedItems(def, content).map((item) => {
    const values = itemValues(def, item);
    return Object.fromEntries(def.fields.map((f) => [f.key, pickText(values[f.key], locale)]));
  });
}

/** An item's name in the editor and the audit log: its first text. */
export function itemName(def: ContentList, values: ListValues): string {
  for (const f of def.fields) {
    if (f.kind !== 'line' && f.kind !== 'text') continue;
    const text = pickText(values[f.key], 'en').trim();
    if (text) return text.length > 60 ? `${text.slice(0, 59)}…` : text;
  }
  return '';
}
