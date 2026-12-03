// Each website page's chrome variant, as its design file has it (Main, Properties, Property, Projects, Diaspora,
// Insights, About .dc.html). The header, drawer and motion settings differ slightly per page; SitePage takes one of
// these keys and accepts overrides for anything else.

/** A top-level menu section (`NAVCUR` in the designs): marks the header item `cur` + `aria-current="page"`. */
export type NavSection = 'props' | 'projs' | 'dia' | 'ins' | 'about';

/** Top-level route → section, for marking the current item. */
export const SECTION_ROUTES: Record<NavSection, string> = {
  props: '/properties',
  projs: '/projects',
  dia: '/diaspora',
  ins: '/insights',
  about: '/about',
};

export type ChromeLinkSpec = { href: string; label: string };

export type FooterSpec =
  /** Home's footer: big logo, three link columns, photo credits. */
  | { variant: 'main' }
  /** Properties, Projects, Insights, About: logo + one line; `note` is the page's sample-data line. */
  | { variant: 'compact'; note: string }
  /** Diaspora: a single row of links. */
  | { variant: 'plain' }
  /** Property: no footer (its mobile action bar `div.mbar` belongs to the page). */
  | { variant: 'none' };

export type MotionOptions = {
  /** Lenis `anchors.offset`: −84 on most pages, −150 under the sticky filter bars of Properties and Projects. */
  anchorOffset: number;
  /** Reveal `.frame` images too (Main, Property, Diaspora), not only `.reveal`. */
  frames: boolean;
  /** The root's pointer effects: View cursor, magnetic buttons, hero tilt (Main only). */
  pointer: boolean;
};

export type ChromePreset = {
  /** The page's English route, used to shorten links to its own sections to `#hash` (as the designs do). */
  path: string;
  current?: NavSection;
  /** The header's primary button (`a.btn-book`). `magnetic`: `data-magnetic="1"` (Main only). */
  cta: ChromeLinkSpec & { magnetic?: boolean };
  /** The drawer's two buttons (gold, WhatsApp) and its contact line. */
  drawer: { primary: ChromeLinkSpec; whatsapp: ChromeLinkSpec; note: 'gallery' | 'diaspora' };
  footer: FooterSpec;
  /** The floating WhatsApp button `a.fab` and the View cursor `div.cursor-view` (Main only). */
  fab: boolean;
  cursor: boolean;
  motion: MotionOptions;
};

export const CHROME_PRESETS = {
  home: {
    path: '/',
    cta: { href: '#contact', label: 'Book a viewing', magnetic: true },
    drawer: {
      primary: { href: '#contact', label: 'Book a viewing' },
      whatsapp: { href: '#contact', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'main' },
    fab: true,
    cursor: true,
    motion: { anchorOffset: -84, frames: true, pointer: true },
  },
  properties: {
    path: '/properties',
    current: 'props',
    cta: { href: '#request', label: 'Book a viewing' },
    drawer: {
      primary: { href: '#request', label: 'Book a viewing' },
      whatsapp: { href: '#request', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'compact', note: 'Listings and prices are sample data' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -150, frames: false, pointer: false },
  },
  property: {
    path: '/properties/[id]',
    current: 'props',
    cta: { href: '#enquire', label: 'Book a viewing' },
    drawer: {
      primary: { href: '#enquire', label: 'Book a viewing' },
      whatsapp: { href: '#enquire', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'none' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -84, frames: true, pointer: false },
  },
  projects: {
    path: '/projects',
    current: 'projs',
    cta: { href: '#launch', label: 'Launch list' },
    drawer: {
      primary: { href: '#launch', label: 'Join the launch list' },
      whatsapp: { href: '#launch', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'compact', note: 'Projects, dates and prices are sample data' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -150, frames: false, pointer: false },
  },
  diaspora: {
    path: '/diaspora',
    current: 'dia',
    cta: { href: '#book', label: 'Book a consultation' },
    drawer: {
      primary: { href: '#book', label: 'Book a consultation' },
      whatsapp: { href: '#book', label: 'WhatsApp the diaspora desk' },
      note: 'diaspora',
    },
    footer: { variant: 'plain' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -84, frames: true, pointer: false },
  },
  insights: {
    path: '/insights',
    current: 'ins',
    cta: { href: '#subscribe', label: 'Get the monthly brief' },
    drawer: {
      primary: { href: '#subscribe', label: 'Get the monthly brief' },
      whatsapp: { href: '/#contact', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'compact', note: 'Articles and releases are sample content' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -84, frames: false, pointer: false },
  },
  about: {
    path: '/about',
    current: 'about',
    cta: { href: '#visit', label: 'Book a meeting' },
    drawer: {
      primary: { href: '#visit', label: 'Book a meeting' },
      whatsapp: { href: '#visit', label: 'WhatsApp an advisor' },
      note: 'gallery',
    },
    footer: { variant: 'compact', note: 'Company figures and milestones are sample data' },
    fab: false,
    cursor: false,
    motion: { anchorOffset: -84, frames: false, pointer: false },
  },
} as const satisfies Record<string, ChromePreset>;

export type ChromePage = keyof typeof CHROME_PRESETS;
