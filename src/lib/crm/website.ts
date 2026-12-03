// Home & pages (the page editor, `/admin/website`): the view types src/server/website/screen.ts loads and the draft the
// island (src/components/crm/website/website-view.tsx, page-editor.tsx) holds until "Publish". Browser-safe.
//
// A page is its parts (src/lib/site/page-layout.ts): each can be hidden where the page allows it, its texts reworded
// per language (src/lib/copy), and parts added after it. Home also has its hero copy, its search title and description
// and Home's link preview. Every page's fixed photos are `PHOTO_SLOTS` (page_sections content; pages.seo).
import { listChanges, type ListBody, type ListItemView, type ListsData } from '@/lib/crm/lists';
import { peopleBody, peopleChanged, type PeopleBody, type PersonView } from '@/lib/crm/people';
import type { ListKey } from '@/lib/site/content-lists';
import { sameHero, type HeroCopy, type Lang } from '@/lib/site/home-hero';
import {
  LAYOUT_PAGES,
  PAGES,
  hideableKeys,
  type AddedPart,
  type LayoutPage,
  type PageLayout,
} from '@/lib/site/page-layout';
import type { SocialLinks } from '@/lib/site/social';
import { draftChanges as textChanges, type CopyChange, type Draft, type PageTextData } from './page-text';

export type { HeroCopy, Lang } from '@/lib/site/home-hero';

/** A photo of the media library (public, approved for the website). */
export type LibraryPhoto = {
  id: string;
  url: string;
  alt: string;
  name: string;
  width: number | null;
  height: number | null;
  /** Where it is used on the website ("Home › Walk-through · Scene 01"); empty when nowhere yet. */
  uses: string[];
  /** Uploaded as a person's portrait (it may be small): offered for portraits only. */
  portrait?: boolean;
};
/** A person's portrait may be smaller than a page's photo (it is shown in a 76 px round frame). */
export const PORTRAIT_MIN_WIDTH = 400;

/**
 * The website's fixed photos: the places a page shows a photo that is not a home's, a project's or an article's own.
 * Each is a field of the page's section (page_sections `content`: `section` and the `path` in it), shown in a part
 * of the page (`part`: a key of PAGES[page].parts, src/lib/site/page-layout.ts), where the page editor offers it.
 * `seo.image` is Home's link preview (pages.seo): it has no section and no part.
 * (The leadership's portraits are not here: each is its person's own, src/lib/crm/people.ts. Nor are the photos of
 * a card group's cards, like Diaspora's investment cards: each is its card's own, src/lib/site/content-lists.ts.)
 */
export const PHOTO_SLOTS = [
  { key: 'hero.image', label: 'Main photo', page: 'home', part: 'hero', section: 'hero', path: ['image'] },
  { key: 'hero.inset', label: 'Small photo (interior)', page: 'home', part: 'hero', section: 'hero', path: ['inset'] },
  { key: 'hero.thumb', label: 'Card thumbnail', page: 'home', part: 'hero', section: 'hero', path: ['thumb'] },
  { key: 'walk.scene1', label: 'Scene 01 · Arrive', page: 'home', part: 'walk', section: 'walk', path: ['scenes', 0] },
  { key: 'walk.scene2', label: 'Scene 02 · Enter', page: 'home', part: 'walk', section: 'walk', path: ['scenes', 1] },
  { key: 'walk.scene3', label: 'Scene 03 · Gather', page: 'home', part: 'walk', section: 'walk', path: ['scenes', 2] },
  { key: 'walk.scene4', label: 'Scene 04 · Rest', page: 'home', part: 'walk', section: 'walk', path: ['scenes', 3] },
  {
    key: 'walk.backdrop',
    label: 'Last scene · keys backdrop',
    page: 'home',
    part: 'walk',
    section: 'walk',
    path: ['backdrop'],
  },
  { key: 'band.image', label: 'Photo', page: 'home', part: 'band', section: 'band', path: ['image'] },
  { key: 'contact.image', label: 'Advisors photo', page: 'home', part: 'contact', section: 'contact', path: ['image'] },
  { key: 'seo.image', label: 'Share image (link preview)', page: 'home', part: null, section: null, path: [] },
  // The other pages' fixed photos (the Properties and Projects covers at the owner's request, 8 Nov 2026; the rest
  // with the page editor, 10 Nov 2026).
  { key: 'properties.cover', label: 'Cover photo', page: 'properties', part: 'hero', section: 'hero', path: ['image'] },
  { key: 'projects.cover', label: 'Cover photo', page: 'projects', part: 'hero', section: 'hero', path: ['image'] },
  { key: 'diaspora.hero', label: 'Cover photo', page: 'diaspora', part: 'hero', section: 'hero', path: ['image'] },
  { key: 'diaspora.book', label: 'Advisors photo', page: 'diaspora', part: 'book', section: 'book', path: ['image'] },
  {
    key: 'diaspora.handover',
    label: 'Photo',
    page: 'diaspora',
    part: 'handover',
    section: 'handover',
    path: ['image'],
  },
  { key: 'about.hero', label: 'Cover photo', page: 'about', part: 'hero', section: 'hero', path: ['image'] },
  { key: 'about.story', label: 'Photo', page: 'about', part: 'story', section: 'story', path: ['image'] },
  { key: 'insights.hero', label: 'Cover photo', page: 'insights', part: 'hero', section: 'hero', path: ['image'] },
] as const satisfies readonly {
  key: string;
  label: string;
  page: LayoutPage;
  part: string | null;
  section: string | null;
  path: readonly (string | number)[];
}[];
export type PhotoSlot = (typeof PHOTO_SLOTS)[number]['key'];
export const PHOTO_SLOT_KEYS = PHOTO_SLOTS.map((s) => s.key) as PhotoSlot[];
/** The pages with fixed photos other than Home. */
export const PHOTO_PAGES = [...new Set(PHOTO_SLOTS.map((s) => s.page))];
/** A part's fixed photos. */
export const photoSlotsOf = (page: LayoutPage, part: string) =>
  PHOTO_SLOTS.filter((s) => s.page === page && s.part === part);

/**
 * Where a part's other photos come from (a home's, a project's, an article's, the menu's): the screen that manages
 * them, by "<page>.<part>". The page editor says so under the part's own photos.
 */
export const PHOTO_SOURCES: Record<string, { what: string; where: string; href: string }[]> = {
  'home.hero': [{ what: 'The featured home’s card', where: 'Website listings', href: '/admin/listings' }],
  'home.properties': [{ what: 'The homes’ photos', where: 'Website listings', href: '/admin/listings' }],
  'home.delivered': [{ what: 'The projects’ photos', where: 'Projects', href: '/admin/projects' }],
  'home.insights': [{ what: 'The articles’ covers', where: 'Insights & newsroom', href: '/admin/content' }],
  'properties.results': [{ what: 'The homes’ photos', where: 'Website listings', href: '/admin/listings' }],
  'property.gallery': [{ what: 'The home’s photos', where: 'Website listings', href: '/admin/listings' }],
  'property.body': [{ what: 'The home’s floor plans', where: 'Website listings', href: '/admin/listings' }],
  'property.related': [
    { what: 'The homes’ photos', where: 'Website listings', href: '/admin/listings' },
    { what: 'the projects’ photos', where: 'Projects', href: '/admin/projects' },
  ],
  'projects.featured': [{ what: 'The project’s cover', where: 'Projects', href: '/admin/projects' }],
  'projects.results': [{ what: 'The projects’ covers', where: 'Projects', href: '/admin/projects' }],
  'project.hero': [{ what: 'The project’s cover', where: 'Projects', href: '/admin/projects' }],
  'project.body': [{ what: 'The project’s gallery and site updates', where: 'Projects', href: '/admin/projects' }],
  'insights.featured': [{ what: 'The article’s cover', where: 'Insights & newsroom', href: '/admin/content' }],
  'insights.results': [{ what: 'The articles’ covers', where: 'Insights & newsroom', href: '/admin/content' }],
  'article.hero': [{ what: 'The article’s cover', where: 'Insights & newsroom', href: '/admin/content' }],
  'article.body': [{ what: 'The article’s images', where: 'Insights & newsroom', href: '/admin/content' }],
  'article.more': [{ what: 'The articles’ covers', where: 'Insights & newsroom', href: '/admin/content' }],
  'about.story': [{ what: 'The timeline’s photos', where: 'Menu, about & careers', href: '/admin/company' }],
  '@header': [{ what: 'The menu’s photo card', where: 'Menu, about & careers', href: '/admin/company' }],
};

/** Home's parts the earlier API hides by name (POST /api/crm/website/home `sections`; the editor uses the layout API). */
export const HIDEABLE_SECTIONS = ['ticker', 'why', 'properties', 'delivered', 'plan', 'insights'] as const;
export type HideableSection = (typeof HIDEABLE_SECTIONS)[number];

/** The contact details the website shows (site_settings `contact`; placeholders until saved). */
export type ContactDetails = { phone: string; whatsapp: string; address: string; hours: string };

/** A run of "Run check now" (site_settings `links_check`): pages crawled, internal links checked, the broken ones. */
export type LinksCheck = {
  at: string;
  pages: number;
  links: number;
  broken: { from: string; href: string; reason: string }[];
  /** The website's lead forms switched on, of all of them ("CTAs → CRM"). */
  ctas: [number, number];
  /** False when the run stopped at its time limit. */
  complete: boolean;
  ms: number;
};

/** A media file as the screen shows it. */
export type SlotPhoto = {
  id: string;
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
  /** Uploaded as a person's portrait (it may be small): offered for portraits only. */
  portrait?: boolean;
};

export type WebsiteData = {
  /** Home's hero as the website shows it (published copy, else messages/{en,am}.json "Home"). */
  hero: Record<Lang, HeroCopy>;
  /** Home's search title and description as the website serves them (pages.seo `home`, else the site's defaults). */
  seo: Record<Lang, [string, string]>;
  /** Drafts not yet published: Home's page sections and SEO (`draft` / `seo_draft`). */
  unpublished: number;
  /** The photo in each of the website’s fixed photo places (every page’s). */
  photos: Record<PhotoSlot, SlotPhoto | null>;
  /** The media library's photos to pick from. */
  library: LibraryPhoto[];
  /** The people of About › Leadership, in the page's order (src/lib/crm/people.ts). */
  people: PersonView[];
  /** The website's card groups (src/lib/site/content-lists.ts): each group's items as published (else the design's). */
  lists: ListsData;
  /** Home's sections the website shows (false = hidden). */
  visible: Record<HideableSection, boolean>;
  /** The last "Run check now" (null: never run; the card shows the design's sample). */
  linksCheck: LinksCheck | null;
  /** "Footer & social links": the accounts behind Home's footer icons (none until saved). */
  social: SocialLinks;
  /** "WhatsApp & phone numbers": the contact details as the website shows them. */
  contact: ContactDetails;
  /** The page editor: each page's hidden and added parts as published. */
  layouts: Record<LayoutPage, PageLayout>;
  /** The home, project and article the editor previews their pages with (null: none is published). */
  samples: { property: string | null; project: string | null; article: string | null };
  /** "Page text": the website's texts by page and the published wordings. */
  pageText: PageTextData;
  /** May publish (Website content & media: create & edit, not during "View as"). */
  canEdit: boolean;
  /** A fingerprint of Home's published content (changes when the server's copy changes). */
  version: string;
  collections: {
    trust: { n: number; awaiting: number };
    testimonials: { drafts: number; approved: number };
    delivered: number;
    insights: { published: number; drafts: number };
    faqs: { en: number; am: number };
    media: { n: number; notApproved: number };
  };
};

/** The editor's draft: what was changed since the page loaded, compared with the server's copy by draftChanges. */
export type WebsiteDraft = {
  data: WebsiteData;
  hero: Record<Lang, HeroCopy>;
  seo: Record<Lang, [string, string]>;
  photos: Record<PhotoSlot, SlotPhoto | null>;
  /** Per page, a part's key → hidden (true) or shown (false), where it was switched. */
  hidden: Partial<Record<LayoutPage, Record<string, boolean>>>;
  /** Per page, its added parts as edited (every added part of the page, once one was added, changed or removed). */
  added: Partial<Record<LayoutPage, AddedPart[]>>;
  /** The website's wordings typed (the design's text → the wording per language). */
  texts: Draft;
  /** The people of About › Leadership as edited (null: as published). */
  people?: PersonView[] | null;
  /** The card groups as edited (a group not touched is not here). */
  lists?: Partial<Record<ListKey, ListItemView[]>>;
};

/** POST /api/crm/website/home's body: only what differs from what the website shows. */
export type PublishBody = {
  hero?: Partial<Record<Lang, HeroCopy>>;
  seo?: Partial<Record<Lang, { title: string; description: string }>>;
  photos?: Partial<Record<PhotoSlot, string | null>>;
  sections?: Partial<Record<HideableSection, boolean>>;
};
/** POST /api/crm/website/layout's body for one page. */
export type LayoutBody = {
  page: LayoutPage;
  hidden?: Record<string, boolean>;
  added?: AddedPart[];
  removed?: string[];
};

const bare = ({ key, type, after, copy, href, image, visible }: AddedPart): AddedPart => ({
  key,
  type,
  after,
  copy: { en: { ...copy.en }, am: { ...copy.am } },
  href,
  image,
  visible,
});
const sameAdded = (a: AddedPart, b: AddedPart) => JSON.stringify(bare(a)) === JSON.stringify(bare(b));

/** A page's parts as the draft has them: hidden keys and added parts (the draft's, else the published ones). */
export function draftLayout(s: Pick<WebsiteDraft, 'data' | 'hidden' | 'added'>, page: LayoutPage) {
  const published = s.data.layouts[page];
  const switched = s.hidden[page] ?? {};
  const hidden = new Set(published.hidden);
  for (const [key, hide] of Object.entries(switched)) {
    if (hide) hidden.add(key);
    else hidden.delete(key);
  }
  return { hidden, added: s.added[page] ?? published.added.map(bare) };
}

/**
 * What "Publish N changes" sends: Home's own content (`body`, POST /api/crm/website/home), each page's parts hidden,
 * shown, added, changed or removed (`layouts`, POST /api/crm/website/layout), the wordings that differ from the
 * published ones (`texts`, POST /api/crm/website/copy), and how many changes that is.
 */
export function draftChanges(s: WebsiteDraft): {
  body: PublishBody;
  layouts: LayoutBody[];
  texts: CopyChange[];
  /** The people of Leadership, when they differ (POST /api/crm/website/people): one change. */
  people: PeopleBody | null;
  /** The card groups that differ (POST /api/crm/website/lists, one call and one change each). */
  lists: ListBody[];
  count: number;
} {
  const body: PublishBody = {};
  let count = 0;
  for (const lang of ['en', 'am'] as const) {
    if (!sameHero(s.hero[lang], s.data.hero[lang])) {
      (body.hero ??= {})[lang] = s.hero[lang];
      count++;
    }
    const [title, description] = s.seo[lang];
    if (title !== s.data.seo[lang][0] || description !== s.data.seo[lang][1]) {
      (body.seo ??= {})[lang] = { title, description };
      count++;
    }
  }
  for (const { key } of PHOTO_SLOTS) {
    if ((s.photos[key]?.id ?? null) !== (s.data.photos[key]?.id ?? null)) {
      (body.photos ??= {})[key] = s.photos[key]?.id ?? null;
      count++;
    }
  }
  const layouts: LayoutBody[] = [];
  for (const page of LAYOUT_PAGES) {
    const published = s.data.layouts[page];
    const change: LayoutBody = { page };
    const hideable = new Set(hideableKeys(page));
    for (const [key, hide] of Object.entries(s.hidden[page] ?? {})) {
      if (hideable.has(key) && hide !== published.hidden.includes(key)) (change.hidden ??= {})[key] = hide;
    }
    const draft = s.added[page];
    if (draft && PAGES[page].canAdd) {
      const before = new Map(published.added.map((a) => [a.key, a]));
      for (const a of draft) {
        const was = before.get(a.key);
        if (!was || !sameAdded(was, a)) (change.added ??= []).push(bare(a));
      }
      const kept = new Set(draft.map((a) => a.key));
      for (const key of before.keys()) if (!kept.has(key)) (change.removed ??= []).push(key);
    }
    const n = Object.keys(change.hidden ?? {}).length + (change.added?.length ?? 0) + (change.removed?.length ?? 0);
    if (n) {
      layouts.push(change);
      count += n;
    }
  }
  const texts = textChanges(s.data.pageText.store, s.texts);
  const people = s.people && peopleChanged(s.people, s.data.people) ? peopleBody(s.people) : null;
  const lists = listChanges(s.lists, s.data.lists);
  return { body, layouts, texts, people, lists, count: count + texts.length + (people ? 1 : 0) + lists.length };
}
