// Projects (design/CrmProjects.dc.html): the URL state, the view types the server page hands its island, the editor's
// draft and the design's wording (the status pills and colours, "48% built", "6 / 14 left", the payment plan's
// example, the floors line, the milestone dots). Pure and browser-safe: the server (src/server/projects/*) and the
// island share it.
//
// URL: `?status=under-construction|ready-to-move|coming-soon|sold-out` (a status tab), `project=<slug>` (the project in
// the editor), `tab=overview|units|plan|construction|list` (the editor's tab; the design opens on Construction), `q=`
// (the top bar's search).
import type { SiteOption } from './sites';
import type { Gps } from './gps';

export const PROJECT_STATUS_KEYS = ['under_construction', 'ready_to_move', 'coming_soon', 'sold_out'] as const;
export type ProjectStatusKey = (typeof PROJECT_STATUS_KEYS)[number];
export const PROJECT_TYPE_KEYS = ['apartments', 'villas', 'townhouses', 'mixed', 'commercial'] as const;
export type ProjectTypeKey = (typeof PROJECT_TYPE_KEYS)[number];

/** The design's `ST`: the select's value, the pill's label and class, the preview badge's colour; the URL's slug. */
export const STATUS_VIEW: Record<
  ProjectStatusKey,
  { value: 'uc' | 'rd' | 'cs' | 'so'; label: string; pill: string; color: string; slug: string }
> = {
  under_construction: {
    value: 'uc',
    label: 'Under construction',
    pill: 'cp bl',
    color: '#9FB0FF',
    slug: 'under-construction',
  },
  ready_to_move: { value: 'rd', label: 'Ready to move', pill: 'cp ok', color: '#4BE39A', slug: 'ready-to-move' },
  coming_soon: { value: 'cs', label: 'Coming soon', pill: 'cp g', color: '#F3D48C', slug: 'coming-soon' },
  sold_out: { value: 'so', label: 'Sold out', pill: 'cp rd', color: '#FF9C9C', slug: 'sold-out' },
};
export const statusOfValue = (v: string): ProjectStatusKey | null =>
  PROJECT_STATUS_KEYS.find((k) => STATUS_VIEW[k].value === v) ?? null;

/** The design's type words (the list's "Sarbet · Apartments"). */
export const TYPE_LABEL: Record<ProjectTypeKey, string> = {
  apartments: 'Apartments',
  villas: 'Villas',
  townhouses: 'Townhouses',
  mixed: 'Mixed-use',
  commercial: 'Commercial',
};

/** The status tabs (`tabs`). */
export const STATUS_TABS = [
  ['all', 'All'],
  ['under_construction', 'Under construction'],
  ['ready_to_move', 'Ready to move'],
  ['coming_soon', 'Coming soon'],
  ['sold_out', 'Sold out'],
] as const;
export type StatusTab = (typeof STATUS_TABS)[number][0];

/** The editor's tabs (`etabs`); the last one is "Launch list" for a coming-soon project. */
export const EDITOR_TABS = ['overview', 'units', 'plan', 'construction', 'list'] as const;
export type EditorTab = (typeof EDITOR_TABS)[number];
export const editorTabLabel = (tab: EditorTab, comingSoon: boolean) =>
  ({
    overview: 'Overview',
    units: 'Units & pricing',
    plan: 'Payment plan',
    construction: 'Construction',
    list: comingSoon ? 'Launch list' : 'Waitlist & followers',
  })[tab];

/** The Overview's switches (`vis`): the field each one sets, its title and its line. */
export const VISIBILITY = [
  ['published', 'Published on the Projects page', 'Draft projects stay hidden'],
  ['spotlight', 'Launch spotlight', 'Large banner at the top of the Projects page'],
  ['menu', 'Featured in the Projects menu', 'Shows under “Featured” in the site menu'],
] as const;
export type VisibilityKey = (typeof VISIBILITY)[number][0];

/** A milestone's status as the design's select has it. */
export const MILESTONE_VALUES = { done: 'd', in_progress: 'n', planned: 'p' } as const;
export type MilestoneStatusKey = keyof typeof MILESTONE_VALUES;
export type MilestoneValue = (typeof MILESTONE_VALUES)[MilestoneStatusKey];
export const milestoneOfValue = (v: string): MilestoneStatusKey =>
  v === 'd' ? 'done' : v === 'n' ? 'in_progress' : 'planned';
/** The design's dot: `dt`, `dt d` (done), `dt n` (in progress). */
export const milestoneDot = (v: MilestoneValue) => 'dt' + (v === 'd' ? ' d' : v === 'n' ? ' n' : '');

/** Field lengths the editor and the server both hold to. */
export const LIMITS = {
  name: 160,
  area: 80,
  handover: 40,
  tagline: 160,
  description: 2000,
  milestones: 20,
  milestoneLabel: 60,
  milestoneDate: 40,
  update: 1000,
  updatePhotos: 6,
  unitTypeLabel: 60,
  messageSubject: 120,
  message: 4000,
  /** The project page's gallery (Summit Park Residences has 44). */
  gallery: 60,
  /** A photo's alt text (Website listings' limit). */
  alt: 160,
  /** The pin's text on the Projects page's map ("Bole Sky"). */
  pinLabel: 40,
} as const;
/** The Sales team field's "A new team for this project". */
export const NEW_TEAM = '+new';
/** Photos: JPG or WebP, at least 1600 px wide, 40 MB at most (Website listings' rules). */
export const PHOTO_MAX_BYTES = 40 * 1024 * 1024;
/** The list of a project's launch-list or waitlist sign-ups shown at a time (the CSV has them all). */
export const LIST_ROWS = 50;

// ── URL state ──────────────────────────────────────────────────────────────────────────────────────────────────

export type ProjectsQuery = {
  status: StatusTab;
  /** The project in the editor (its slug; '' = the design's default, else the first listed). */
  project: string;
  tab: EditorTab;
  q: string;
  /** The launch list's or waitlist's search (`?lq=`). */
  lq: string;
};

export const DEFAULT_PROJECTS_QUERY: ProjectsQuery = {
  status: 'all',
  project: '',
  tab: 'construction',
  q: '',
  lq: '',
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/;
export const validSlug = (s: string) => SLUG.test(s);

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};

export function parseProjectsQuery(p: Params): ProjectsQuery {
  const status = read(p, 'status');
  const project = read(p, 'project').toLowerCase();
  const tab = read(p, 'tab');
  return {
    status: PROJECT_STATUS_KEYS.find((k) => STATUS_VIEW[k].slug === status) ?? 'all',
    project: validSlug(project) ? project : '',
    tab: (EDITOR_TABS as readonly string[]).includes(tab) ? (tab as EditorTab) : 'construction',
    q: read(p, 'q').slice(0, 80),
    lq: read(p, 'lq').slice(0, 80),
  };
}

export function projectsSearch(q: Partial<ProjectsQuery>): string {
  const full = { ...DEFAULT_PROJECTS_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.status !== 'all') out.set('status', STATUS_VIEW[full.status].slug);
  if (full.project) out.set('project', full.project);
  if (full.tab !== 'construction') out.set('tab', full.tab);
  if (full.q) out.set('q', full.q);
  if (full.lq) out.set('lq', full.lq);
  const s = out.toString();
  return s ? `?${s}` : '';
}

export const projectsHref = (q: Partial<ProjectsQuery> = {}) => `/admin/projects${projectsSearch(q)}`;

// ── Wording ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Millions of birr with one decimal (12.9; 54), or null. */
export const millions = (etb: number | null | undefined) =>
  etb === null || etb === undefined ? null : Math.round(etb / 100_000) / 10;
/** "1,240" */
export const count = (n: number) => n.toLocaleString('en-US');

/** The list's "Handover Q3 2027" / "Delivered Jun 2025". */
export const handoverText = (status: ProjectStatusKey, hand: string) =>
  (status === 'ready_to_move' || status === 'sold_out' ? 'Delivered ' : 'Handover ') + hand;

/** The list's progress line: "48% built", or the launch month for a coming-soon project. */
export const progressText = (status: ProjectStatusKey, prog: number, launch: string | null) =>
  status === 'coming_soon' ? (launch ? `Launch ${launch}` : 'Launch date to be set') : `${prog}% built`;

/** "14 / 96 left", or "Sold out". */
export const leftText = (status: ProjectStatusKey, avail: number, total: number) =>
  status === 'sold_out' ? 'Sold out' : `${avail} / ${total} left`;

/** The editor's header: "96 units · 38 available" (`unitsTxt`). */
export const unitsText = (status: ProjectStatusKey, avail: number, total: number) =>
  `${total} units · ${status === 'sold_out' ? 'sold out' : `${avail} available`}`;

/** The preview's progress row (`progLabel`, `progShow`). */
export function previewProgress(
  status: ProjectStatusKey,
  prog: number,
  launch: string | null,
): { label: string; value: string } {
  if (status === 'coming_soon') return { label: 'Registrations open', value: launch ? `Launch ${launch}` : '—' };
  return { label: status === 'under_construction' ? 'Construction progress' : 'Completed', value: `${prog}%` };
}

/**
 * The building graphic's floors built (`builtF`): all of them at 100%; the stored count until the slider moves; then
 * in step with the slider (from the stored ratio, else the design's "structure from 20% to 90%").
 */
export function floorsBuilt(floors: number, stored: number, storedProg: number, prog: number, moved: boolean): number {
  if (prog >= 100) return floors;
  if (!moved) return Math.min(stored, floors);
  if (stored && storedProg) return Math.min(floors, Math.round((stored * prog) / storedProg));
  return Math.min(floors, Math.round((floors * Math.max(0, prog - 20)) / 70));
}

/** The building graphic: one `i` per floor (`d` built, `n` the floor in work), bottom first. */
export const floorCells = (floors: number, built: number, underConstruction: boolean) =>
  Array.from({ length: floors }, (_, i) => (i < built ? 'd' : i === built && underConstruction ? 'n' : ''));

/** "7 of 12 floors structurally complete", "3 of 3 levels complete", "Pre-construction". */
export const floorsText = (status: ProjectStatusKey, built: number, floors: number) =>
  status === 'coming_soon'
    ? 'Pre-construction'
    : `${built} of ${floors}${floors > 3 ? ' floors structurally complete' : ' levels complete'}`;

/** The payment plan's example (`exTxt`): "ETB 1,770,000 down, then 8 × ETB 368,750, 20% at handover". */
export function planExample(priceM: number | null, p0: number, p1: number, p2: number, n: number): string {
  if (!priceM) return 'Not for sale';
  const fmt = (v: number) => Math.round(v).toLocaleString('en-US');
  return `ETB ${fmt(priceM * p0 * 10_000)} down, then ${n} × ETB ${fmt((priceM * p1 * 10_000) / (n || 1))}, ${p2}% at handover`;
}

/** "ETB 10–12M", "ETB 14M", or "—" (a sign-up's budget). */
export function budgetText(min: number | null, max: number | null): string {
  const m = (v: number) => {
    const x = Math.round(v / 100_000) / 10;
    return Number.isInteger(x) ? String(x) : x.toFixed(1);
  };
  if (min && max && min !== max) return `ETB ${m(min)}–${m(max)}M`;
  if (min || max) return `ETB ${m((max || min)!)}M`;
  return '—';
}

/** The handover's sort key from its text: "Q3 2027" → 2027.3, "Jun 2025" → 2025.2, "2029 (est.)" → 2029.2. */
export function handoverSortOf(label: string): number | null {
  const q = /\bQ([1-4])\s*(\d{4})\b/i.exec(label);
  if (q) return Number(q[2]) + Number(q[1]) / 10;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const m = /\b([A-Za-z]{3})[a-z]*\.?\s+(\d{4})\b/.exec(label);
  const month = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1;
  if (m && month >= 0) return Number(m[2]) + (Math.floor(month / 3) + 1) / 10;
  const y = /\b(\d{4})\b/.exec(label);
  return y ? Number(y[1]) + 0.2 : null;
}

/** "summit-park-residences" */
export const slugOf = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || 'project';

// ── View types (server → island) ──────────────────────────────────────────────────────────────────────────────

export type Photo = { url: string; width: number | null; height: number | null };
export type MediaPhoto = Photo & { id: string };
/** A photo of the project's gallery in the editor (the first is the cover). */
export type GalleryPhoto = MediaPhoto & {
  alt: string;
  /** Just uploaded: not on the website until "Publish changes". */
  fresh?: boolean;
};

export type ProjectRow = {
  id: string;
  slug: string;
  name: string;
  img: Photo | null;
  area: string;
  type: string;
  status: ProjectStatusKey;
  hand: string;
  prog: number;
  /** "Launch Jan 2027" (coming soon), else null. */
  launch: string | null;
  avail: number;
  total: number;
  published: boolean;
  /** A stand-alone home's own project (it has no page; the list says so instead of "Draft"). */
  standalone: boolean;
};

export type UnitTypeRow = {
  id: number;
  label: string;
  m2: number | null;
  /** The unit type's list price in millions (the "From (ETB M)" input), or null. */
  price: number | null;
  /** The lowest price of its available units, in millions (the website's "From"), or null. */
  from: number | null;
  total: number;
  avail: number;
  /** Units & reservations, on this project and unit type's units. */
  href: string;
};

export type PaymentPlan = { p0: number; p1: number; p2: number; n: number; frequency: 'monthly' | 'quarterly' };

export type Milestone = { id: number | null; label: string; status: MilestoneValue; date: string };

export type SiteUpdate = {
  id: number;
  /** "Oct 2026" */
  d: string;
  t: string;
  photos: (Photo & { alt: string })[];
  /** "Emailed to 12 followers", "Not sent to followers"… (null for updates from before this CRM). */
  sent: string | null;
};

export type ListKind = 'launch' | 'waitlist' | 'followers';
export type ListRow = {
  key: string;
  /** The person's name (or their contact, masked for roles that don't see contact details). */
  n: string;
  where: string;
  i: string;
  b: string;
  d: string;
  s: string;
  /** The lead's profile, when the row is a lead the user may open. */
  href: string | null;
};
export type ListView = {
  kind: ListKind;
  count: number;
  label: string;
  week: number;
  /** "38%", or "—" when the list is empty. */
  dia: string;
  /** null: the user's role has no access to the people (Content Editor). */
  rows: ListRow[] | null;
  /** All the rows in the user's scope (the table shows LIST_ROWS of them). */
  shown: number;
  /** Sign-ups recorded before this CRM (counted, not listed). */
  before: number;
  /** "Send launch invitation" / "Message waitlist": who has an email address, who only a phone number. */
  reach: { email: number; phone: number };
  /** The last message sent to this list ("7 Nov by Selam T."), or null. */
  lastSent: string | null;
};

export type ProjectDetail = {
  id: string;
  slug: string;
  version: string;
  name: string;
  area: string;
  typeKey: ProjectTypeKey;
  type: string;
  status: ProjectStatusKey;
  hand: string;
  tag: string;
  desc: string;
  img: MediaPhoto | null;
  /**
   * The project's photos in order, with their alt text: the cover first (also when it is not in the gallery yet), then
   * the project page's gallery (project_images).
   */
  gallery: GalleryPhoto[];
  published: boolean;
  spotlight: boolean;
  menu: boolean;
  units: UnitTypeRow[];
  plan: PaymentPlan | null;
  prog: number;
  floors: number;
  built: number;
  milestones: Milestone[];
  updates: SiteUpdate[];
  /** Followers who still get updates: in all, and those with an email address (who are emailed). */
  followers: { total: number; email: number };
  /** "Launch Jan 2027" for a coming-soon project with a date. */
  launch: string | null;
  /** The launch day (YYYY-MM-DD), or ''. */
  launchDate: string;
  /** The pin's text on the Projects page's map ('' = the name). */
  pinLabel: string;
  /** Its GPS location: its place on the website's street map (and its homes'), or null (its area's centre). */
  gps: Gps | null;
  /** Its sales team's ID ('' = none): Leads' routing gives its enquiries to the team's people in turn. */
  team: string;
  /** Its site's ID ('' = none: its area is typed by hand). Sites & locations. */
  site: string;
  /**
   * A stand-alone home (Website listings' "A stand-alone home"): the project holds that one home and has no page of
   * its own, so it can't be published on the Projects page.
   */
  standalone: boolean;
  list: ListView;
  publicHref: string;
  /** Units & reservations' "Add unit" for this project (the generator: src/server/inventory/bulk.ts). */
  addUnitsHref: string;
  /** "2 days ago by Hana G." */
  edited: string;
};

export type ProjectsData = {
  query: ProjectsQuery;
  generatedAt: string;
  kpis: { uc: number; avail: number; launch: number; subs: number; onTime: string };
  tabs: { key: StatusTab; label: string; n: number }[];
  rows: ProjectRow[];
  selected: ProjectDetail | null;
  /** `remove`: "Delete project", for a project nothing has happened in (the matrix's Full column). */
  perms: { edit: boolean; create: boolean; remove: boolean; message: boolean; export: boolean };
  /** The areas the projects are in (the Area field's suggestions). */
  areaOptions: string[];
  /** The project sales teams, with the people who take their leads ("Hana G., Liya A."; '' = nobody yet). */
  teamOptions: { id: string; name: string; people: string }[];
  /** The sites a project can be at (Sites & locations), each with its point on the map. */
  siteOptions: SiteOption[];
  /** Every project's place on the website's street map (the location map's other places). */
  pins: { id: string; label: string; lat: number; lng: number }[];
};

// ── The editor's changes and the API's answers ────────────────────────────────────────────────────────────────

/** What "Publish changes" sends: only what changed. */
export type ProjectChanges = Partial<{
  name: string;
  status: ProjectStatusKey;
  hand: string;
  tag: string;
  desc: string;
  area: string;
  type: ProjectTypeKey;
  floors: number;
  /** A coming-soon project's launch day (YYYY-MM-DD; '' = none). */
  launchDate: string;
  cover: string;
  /** The photos in order with their alt text: the first is the cover, all of them the project page's gallery. */
  gallery: { id: string; alt: string }[];
  published: boolean;
  spotlight: boolean;
  menu: boolean;
  /** Unit types' list prices in millions, by unit type ID. */
  prices: { id: number; price: number }[];
  plan: { p0: number; p1: number; p2: number; n: number };
  prog: number;
  built: number;
  milestones: { id: number | null; label: string; status: MilestoneStatusKey; date: string }[];
  /** The pin's text ('' = the name). */
  pinLabel: string;
  /** The GPS location; null clears it. */
  gps: Gps | null;
  /** The sales team's ID; '' = none; `NEW_TEAM` = a new team named after the project. */
  team: string;
  /** The site's ID ('' = none): the project takes the site's name as its area. */
  site: string;
}>;

export type Refusal = { ok: false; error: string; message: string; errors?: Record<string, string> };
export type ProjectAnswer = { ok: true; message: string; slug?: string } | Refusal;
export type UploadAnswer = { ok: true; message: string; photo: MediaPhoto } | Refusal;
export type UpdateAnswer = { ok: true; message: string; update: SiteUpdate } | Refusal;
