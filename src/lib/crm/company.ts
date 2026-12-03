// Menu, about & careers (design/CrmCompany.dc.html): the screen's view types, the design's fixed option lists and
// the URL's `?tab=`. Browser-safe (the island imports it); the data comes from src/server/company/screen.ts.

/** The section tabs (the design's `sec`: n, a, c, m) and their URL values. */
export const COMPANY_TABS = [
  ['n', 'navigation', 'Navigation'],
  ['a', 'about', 'About page'],
  ['c', 'careers', 'Careers'],
  ['m', 'meetings', 'Meetings'],
] as const;
export type CompanyTab = (typeof COMPANY_TABS)[number][0];

/** `?tab=careers` → 'c' (the bell's "Application · …" links here); anything else is the design's default, 'n'. */
export function parseCompanyTab(value: unknown): CompanyTab {
  const v = Array.isArray(value) ? value[0] : value;
  return COMPANY_TABS.find(([, slug]) => slug === v)?.[0] ?? 'n';
}
export const companyHref = (tab: CompanyTab) => {
  const slug = COMPANY_TABS.find(([k]) => k === tab)?.[1] ?? 'navigation';
  return slug === 'navigation' ? '/admin/company' : `/admin/company?tab=${slug}`;
};

/**
 * The "Opens" select of a dropdown link, verbatim from the design: destination codes (src/lib/destinations.ts) and
 * their labels. The server turns each code into its route to find the option a stored link's href is.
 */
export const OPENS_OPTIONS: readonly (readonly [code: string, label: string])[] = [
  ['props|', 'Properties · all'],
  ['props|t-apartment', 'Properties · Apartments'],
  ['props|t-villa', 'Properties · Villas'],
  ['props|t-townhouse', 'Properties · Townhouses'],
  ['props|t-penthouse', 'Properties · Penthouses'],
  ['props|t-office', 'Properties · Offices & retail'],
  ['props|a-Bole', 'Properties · Bole'],
  ['props|a-CMC', 'Properties · CMC'],
  ['props|a-Ayat', 'Properties · Ayat'],
  ['props|a-Sarbet', 'Properties · Sarbet'],
  ['projs|s-uc', 'Projects · Under construction'],
  ['projs|s-rd', 'Projects · Ready to move'],
  ['projs|s-cs', 'Projects · Coming soon'],
  ['projs|s-so', 'Projects · Sold out'],
  ['projs|p-sarbet', 'Project · Sarbet Heights'],
  ['projs|p-plaza', 'Project · Galaxy Plaza'],
  ['projs|p-lebu', 'Project · Lebu Hillside Villas'],
  ['projs|p-summit', 'Project · Summit Park'],
  ['projs|record', 'Projects · Delivery record'],
  ['ins|c-market', 'Insights · Market reports'],
  ['ins|c-guides', 'Insights · Buyer guides'],
  ['ins|c-diaspora', 'Insights · Diaspora'],
  ['ins|c-news', 'Insights · Project news'],
  ['ins|c-press', 'Insights · Press releases'],
  ['ins|press', 'Insights · Media kit'],
  ['ins|subscribe', 'Insights · Monthly brief'],
  ['about|top', 'About · top'],
  ['about|story', 'About · Our story'],
  ['about|team', 'About · Leadership'],
  ['about|process', 'About · How we build'],
  ['about|careers', 'About · Careers'],
  ['about|visit', 'About · Book a meeting'],
  ['main|walk', 'Home · Walk-through'],
  ['main|contact', 'Home · Contact'],
];

/** The phone drawer's quick-link choices, verbatim from the design; the selected ones are site_settings'. */
export const QUICK_OPTIONS = [
  'Villas',
  'Apartments',
  'Townhouses',
  'Under construction',
  'Coming soon',
  'Virtual walk-through',
  'Press releases',
  'Book a meeting',
] as const;

/**
 * Where each quick-link choice opens: the design's phone drawer (data/navigation.json `phoneQuickLinks`) for six of
 * them; Townhouses and Book a meeting open the same pages the menu's own links for them do.
 */
export const QUICK_DESTINATIONS: Record<(typeof QUICK_OPTIONS)[number], string> = {
  Villas: 'props|t-villa',
  Apartments: 'props|t-apartment',
  Townhouses: 'props|t-townhouse',
  'Under construction': 'projs|s-uc',
  'Coming soon': 'projs|s-cs',
  'Virtual walk-through': 'main|walk',
  'Press releases': 'ins|c-press',
  'Book a meeting': 'about|visit',
};

/** The quick links that are on, in the design's order. */
export const quickSelection = (on: Record<string, boolean>): (typeof QUICK_OPTIONS)[number][] =>
  QUICK_OPTIONS.filter((label) => on[label]);

/** The applications' stages (applications.stage) as the design's kanban names them (`STG`). */
export const APPLICATION_STAGE_KEYS = ['new', 'screening', 'interview', 'offer'] as const;
export const APPLICATION_STAGE_LABELS = ['New', 'Screening', 'Interview', 'Offer'] as const;

/** A bracketed placeholder ("[Full name]") is not a name yet (HANDOFF §10). */
export const isPlaceholder = (s: string) => !s.trim() || /^\[.*\]$/.test(s.trim());
/** "Sara Bekele" → "S. B." for a role that doesn't see the person; placeholders stay as they are. */
export const initials = (name: string) =>
  isPlaceholder(name)
    ? name
    : name
        .trim()
        .split(/\s+/)
        .map((w) => `${w[0]!.toUpperCase()}.`)
        .join(' ');

/** The design's advisor choices are people and the Diaspora desk; ours are the sales people a visit can go to. */
export type AdvisorOption = { value: string; label: string };

/** What a control that has no saving service yet answers instead of the design's toast (README "Unwired"). */
export const NOT_SAVED = 'Not saved: editing this arrives in a later release';

/** The design's toasts for "Publish changes" (`publishAll`), per part of the page the publish changed. */
export const PUBLISHED = {
  menu: 'Menu published · live on every page',
  about: 'About page published',
  careers: 'Careers updated on the About page',
} as const;
/** "+ Add role"'s toast (the design's): the role is a draft until "Publish changes". */
export const ROLE_ADDED = 'Draft role added · switch it on to show it on the About page';

// ── Views ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type MenuLinkView = {
  label: string;
  sub: string;
  /** An OPENS_OPTIONS code, '' when none matches. */ to: string;
  /** The stored route ('' for a new link): kept when `to` matches no option and nobody picked one. */
  href: string;
  /** The stored icon (src/lib/site/menu-icons.ts), kept on publish. */
  icon?: string;
};
export type MenuColView = { title: string; links: MenuLinkView[] };
/** A top-menu item (the design's MENU0 entry). */
export type MenuItemView = {
  id: number;
  label: string;
  kind: 'drop' | 'link';
  vis: boolean;
  /** The photo card's image URL. */
  img: string | null;
  /** The photo card's media ID (a new upload replaces it on publish). */
  imageId: string | null;
  /** The photo card's label and title. */
  fk: string;
  ft: string;
  cols: MenuColView[];
};

export type FigureKey = 'founded' | 'projectsDelivered' | 'homesHandedOver' | 'onTimeHandovers';
export type FigureView = {
  key: FigureKey;
  label: string;
  /** The figure calculated from Projects (the founding year has none: always manual). */
  auto: string | null;
  /** The manual figure (`about.figures.values`). */
  manual: string;
};

/** A timeline year (`about.timeline`): year, short label, title, text (English). */
export type YearView = { y: string; s: string; t: string; x: string };
/** A leadership role and the name ('' while it is the "[Full name]" placeholder). */
export type LeaderView = { role: string; name: string };
export type RoleView = { id: number; t: string; team: string; loc: string; type: string; n: number; on: boolean };
export type ApplicationView = {
  id: number;
  /** The applicant's name, initials only for the roles that don't see applicants' details. */
  n: string;
  role: string;
  /** "1 Nov" */
  d: string;
  /** Index in APPLICATION_STAGE_KEYS. */
  stage: number;
};
export type MeetingView = {
  id: number;
  /** The visitor (the lead's name; initials for a role without lead access). */
  n: string;
  /** GS-000122 */
  lead: string;
  topic: string;
  /** "Video call", "At the sales gallery" */
  type: string;
  /** "Thu 12 Nov · 17:00", the visitor's own time for a call abroad ("… · 14:00 GMT"). */
  when: string;
  /** `u:<id>` of the advisor (the visit's agent), '' = none. */
  adv: string;
  /** The advisor's name when the select has no option for it (a desk, or someone who no longer sells). */
  advLabel: string;
  ok: boolean;
  /** The visit on Follow-ups & visits: the one record of time, status and advisor (null: none yet). */
  visit: { id: string; at: string; date: string; time: string; minutes: number; href: string } | null;
};

export type CompanyData = {
  tab: CompanyTab;
  menu: MenuItemView[];
  /** QUICK_OPTIONS labels that are on (site_settings `nav.phone_quick_links`). */
  quick: string[];
  figures: { auto: boolean; list: FigureView[] };
  years: YearView[];
  leaders: LeaderView[];
  roles: RoleView[];
  applications: ApplicationView[];
  meetings: MeetingView[];
  advisors: AdvisorOption[];
  perms: {
    /** Website content: create & edit (the menu, About and careers editors). */
    edit: boolean;
    /** Confirm a meeting (its visit's status). */
    confirm: boolean;
    /** Give a meeting to another advisor (visits.manage). */
    reassign: boolean;
  };
};

// ── Publishing ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What "Publish changes" sends (POST /api/crm/company/publish): each part the page has a draft of, as the screen shows
 * it. The server (src/server/company/manage.ts) merges it into what is stored, so fields the editor doesn't show (the
 * Amharic labels, photos, stats, links) are kept.
 */
export type CompanyPublish = {
  /** Every top-menu item, in the new order. */
  menu?: MenuItemView[];
  /** The quick links that are on. */
  quick?: string[];
  figures?: { auto: boolean; values: Partial<Record<FigureKey, string>> };
  /** Every timeline year, the stored ones first (in order), then the added ones. */
  years?: YearView[];
  /** Every leadership role with its name ('' = the "[Full name]" placeholder). */
  leaders?: LeaderView[];
  /** The roles (a negative ID is a role added on the page). */
  roles?: RoleView[];
};

/** The publish body from the page's drafts (null / empty = unchanged, not sent). */
export function publishBody(
  data: Pick<CompanyData, 'figures' | 'leaders'>,
  drafts: {
    menu: MenuItemView[] | null;
    quick: Record<string, boolean> | null;
    auto: boolean | null;
    figures: Partial<Record<FigureKey, string>>;
    years: YearView[] | null;
    team: Record<string, string>;
    roles: RoleView[] | null;
  },
): CompanyPublish {
  const body: CompanyPublish = {};
  if (drafts.menu) body.menu = drafts.menu;
  if (drafts.quick) body.quick = quickSelection(drafts.quick);
  if (drafts.auto !== null || Object.keys(drafts.figures).length) {
    body.figures = {
      auto: drafts.auto ?? data.figures.auto,
      values: Object.fromEntries(data.figures.list.map((f) => [f.key, drafts.figures[f.key] ?? f.manual])),
    };
  }
  if (drafts.years) body.years = drafts.years;
  if (Object.keys(drafts.team).length) {
    body.leaders = data.leaders.map((l) => ({ role: l.role, name: drafts.team[l.role] ?? l.name }));
  }
  if (drafts.roles) body.roles = drafts.roles;
  return body;
}
