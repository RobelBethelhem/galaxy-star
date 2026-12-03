// Website listings (design/CrmListings.dc.html): the URL state, the view types the server page hands its island, the
// editor's draft and the design's wording ("ETB 21.4M", "3 bed", the status pills, the visibility switches). Pure and
// browser-safe: the server (src/server/listings/*) and the island share it.
//
// URL: `?type=apartment|villa|…` (a type tab), `listing=GS-P-0142` (the listing in the editor; Units & reservations
// links here), `tab=details|photos|plans|seo` (the editor's tab), `q=` (the top bar's search), `page=` (50 a page),
// `new=1` ("+ New listing": choose the unit).
import type { UnitStatusKey } from './inventory';

/** The type tabs (`CATS`): a listing's type is its unit type's category. */
export const LISTING_TYPES = [
  ['all', 'All'],
  ['apartment', 'Apartments'],
  ['villa', 'Villas'],
  ['townhouse', 'Townhouses'],
  ['penthouse', 'Penthouses'],
  ['studio', 'Studios'],
  ['office', 'Offices'],
  ['retail', 'Retail'],
] as const;
export type ListingType = (typeof LISTING_TYPES)[number][0];
export type ListingCategory = Exclude<ListingType, 'all'>;

/** The editor's tabs (`etabs`). */
export const EDITOR_TABS = [
  ['details', 'Details'],
  ['photos', 'Photos'],
  ['plans', 'Floor plans'],
  ['seo', 'Visibility & SEO'],
] as const;
export type EditorTab = (typeof EDITOR_TABS)[number][0];

/** The Details tab's lists, as the design has them (a listing's own value joins them when it isn't one). */
export const TYPE_OPTIONS = ['Apartment', 'Duplex', 'Penthouse', 'Studio', 'Villa', 'Townhouse', 'Office', 'Retail'];
export const AREA_OPTIONS = ['Bole', 'CMC', 'Ayat', 'Sarbet', 'Kazanchis', 'Lebu', 'Old Airport'];
/** "Amenities (become website filters)" (`AMEN`). */
export const AMENITIES = ['Parking', 'Lift', 'Backup power', 'Security', 'Garden', 'Pool', 'Gym', 'Terrace'];
export const READY = 'Ready to move';

/** The Visibility & SEO switches (`VIS`): the field each one sets, its title and its line. */
export const VISIBILITY = [
  ['published', 'Published on the website', 'Hidden listings keep their link for existing leads'],
  ['featured', 'Featured on Home', 'Shows in the Home property carousel'],
  ['showOnMap', 'Show on the map', 'Pin appears in Properties › Map view'],
  ['showPrice', 'Show price', 'Off shows “Price on request”'],
  ['allowCompare', 'Allow compare', 'Buyers can add it to the comparison table'],
] as const;
export type VisibilityKey = (typeof VISIBILITY)[number][0];

/** The status as the design shows it (`ST`): its select value, pill and the preview badge's colour. */
export const STATUS_VIEW: Record<
  UnitStatusKey,
  { value: 'av' | 'rs' | 'sd'; label: string; pill: string; color: string }
> = {
  available: { value: 'av', label: 'Available', pill: 'p p-av', color: '#4BE39A' },
  reserved: { value: 'rs', label: 'Reserved', pill: 'p p-rs', color: '#F7C25A' },
  sold: { value: 'sd', label: 'Sold', pill: 'p p-sd', color: '#FF9C9C' },
};

export const PAGE_SIZE = 50;
/** Field lengths the editor and the server both hold to. */
export const LIMITS = {
  title: 120,
  description: 2000,
  alt: 160,
  photos: 30,
  roomName: 40,
} as const;
/** Photos: "JPG or WebP, at least 1600 px wide", 40 MB at most (a camera original is often over 20 MB: 8 Nov 2026); floor plans: PDF or SVG, 10 MB at most. */
export const PHOTO_MAX_BYTES = 40 * 1024 * 1024;
export const PHOTO_MIN_WIDTH = 1600;
export const PLAN_MAX_BYTES = 10 * 1024 * 1024;

// ── URL state ──────────────────────────────────────────────────────────────────────────────────────────────────

export type ListingsQuery = {
  type: ListingType;
  /** The listing in the editor ('' = the first one listed). */
  listing: string;
  tab: EditorTab;
  q: string;
  page: number;
  /** "+ New listing": the unit picker is open. */
  add: boolean;
};

export const DEFAULT_LISTINGS_QUERY: ListingsQuery = {
  type: 'all',
  listing: '',
  tab: 'details',
  q: '',
  page: 1,
  add: false,
};

const LISTING_ID = /^GS-P-\d{4,8}$/;
export const validListingId = (id: string) => LISTING_ID.test(id);

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};

export function parseListingsQuery(p: Params): ListingsQuery {
  const type = read(p, 'type');
  const listing = read(p, 'listing').toUpperCase();
  const tab = read(p, 'tab');
  const page = Number(read(p, 'page'));
  return {
    type: LISTING_TYPES.some(([k]) => k === type) ? (type as ListingType) : 'all',
    listing: validListingId(listing) ? listing : '',
    tab: EDITOR_TABS.some(([k]) => k === tab) ? (tab as EditorTab) : 'details',
    q: read(p, 'q').slice(0, 80),
    page: Number.isInteger(page) && page > 1 && page < 10_000 ? page : 1,
    add: read(p, 'new') === '1',
  };
}

export function listingsSearch(q: Partial<ListingsQuery>): string {
  const full = { ...DEFAULT_LISTINGS_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.type !== 'all') out.set('type', full.type);
  if (full.listing) out.set('listing', full.listing);
  if (full.tab !== 'details') out.set('tab', full.tab);
  if (full.q) out.set('q', full.q);
  if (full.page > 1) out.set('page', String(full.page));
  if (full.add) out.set('new', '1');
  const s = out.toString();
  return s ? `?${s}` : '';
}

export const listingsHref = (q: Partial<ListingsQuery> = {}) => `/admin/listings${listingsSearch(q)}`;

// ── Wording ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Millions of birr with one decimal, as the price input takes it (21.4; 48), or null. */
export const millions = (etb: number | null | undefined) =>
  etb === null || etb === undefined ? null : Math.round(etb / 100_000) / 10;
/** The design's `ETB()`: "21.4M". */
export const etbText = (m: number | string | null | undefined) => `${(Number(m) || 0).toFixed(1)}M`;
/** The preview's `bedsTxt`: "3 bed", else "Open plan" (offices and shops) or "Studio". */
export const bedsText = (beds: number | string | null | undefined, category: string) =>
  Number(beds) ? `${Number(beds)} bed` : category === 'office' || category === 'retail' ? 'Open plan' : 'Studio';
/** "1,240" */
export const count = (n: number) => n.toLocaleString('en-US');

/** "Off-plan · Q1 2027": the next twelve quarters from `now`, for the Completion list. */
export function quarterOptions(now: Date, n = 12): string[] {
  const out: string[] = [];
  let y = now.getUTCFullYear();
  let q = Math.floor(now.getUTCMonth() / 3) + 1;
  for (let i = 0; i < n; i++) {
    out.push(`Off-plan · Q${q} ${y}`);
    q++;
    if (q > 4) {
      q = 1;
      y++;
    }
  }
  return out;
}

// ── View types (server → island) ──────────────────────────────────────────────────────────────────────────────

export type Photo = { url: string; width: number | null; height: number | null };

/** A photo in the editor: its media, the alt text the website uses (the listing's label, else the media's). */
export type EditorPhoto = Photo & {
  id: string;
  alt: string;
  /** Just uploaded: not on the website until "Publish changes". */
  fresh?: boolean;
};

export type ListingRow = {
  id: string;
  img: Photo | null;
  /** "3 bed apartment · Bole Sky Residences" */
  title: string;
  /** The editor's "Edit 3 bed apartment at Bole Sky Residences". */
  unit: string;
  proj: string;
  area: string;
  priceTxt: string;
  views: number;
  saves: number;
  cmps: number;
  /** Enquiries (leads about the listing) in the user's scope; null for a role without lead access. */
  enq: number | null;
  status: UnitStatusKey;
  published: boolean;
  featured: boolean;
  /** listings.updated_at: a local change holds until the server's copy moves on. */
  version: string;
};

export type PlanRoom = { name: string; areaM2: number; column: string; row: string };
/**
 * A plan's file. A picture (`image`: JPG, PNG or WebP, stored as WebP) or an SVG is the plan's own drawing: the website
 * shows it in place of the room diagram. A PDF is kept for staff.
 */
export type PlanFile = {
  url: string;
  kind: 'pdf' | 'svg' | 'image';
  bytes: number;
  width: number | null;
  height: number | null;
};
/** A plan made in the CRM (a unit type's own: "Add floor plan") has this prefix; the indicative plans don't. */
export const OWN_PLAN_PREFIX = 'fp-';
/** The website shows this file as the plan (a drawing), not the room diagram. */
export const isDrawing = (file: PlanFile | null): file is PlanFile & { kind: 'svg' | 'image' } =>
  !!file && file.kind !== 'pdf';
/** One floor plan the website shows for the listing (a unit type's, or one floor of it). */
export type PlanTab = {
  /** `<unit type id>:<sort>` (unit_type_floor_plans). */
  key: string;
  label: string;
  planId: string;
  rooms: PlanRoom[];
  file: PlanFile | null;
};
export type PlanGroup = { name: string; tabs: PlanTab[] };
/**
 * A layout a unit type's first floor plan can start from ("Add floor plan"): one of the indicative plans, with its
 * number of rooms ("2 bed · 9 rooms").
 */
export type PlanLayout = { id: string; name: string; rooms: number };

export type ListingStats = {
  views: number;
  saves: number;
  cmps: number;
  views30: number;
  saves30: number;
  cmps30: number;
  /** null: no lead access. */
  enq: number | null;
  enq30: number | null;
  /** Enquiries by their original source, most first. */
  sources: { label: string; n: number }[] | null;
};

export type ListingDetail = {
  id: string;
  version: string;
  unitId: string;
  unitCode: string;
  /** Units & reservations, on this listing's unit (status changes there: plan §4 deviation 8). */
  unitHref: string;
  projectId: string;
  /** "Bole Sky Residences" (the listing's own building name when it has one: "Bole Sky Penthouse"). */
  proj: string;
  /** The project's own name (the readable address's slug is built from it). */
  projectName: string;
  category: ListingCategory;
  title: string;
  type: string;
  typeOptions: string[];
  area: string;
  areaOptions: string[];
  /** Millions (21.4), or null. */
  price: number | null;
  status: UnitStatusKey;
  beds: number | null;
  baths: number | null;
  m2: number | null;
  compl: string;
  complOptions: string[];
  desc: string;
  amen: string[];
  amenOptions: string[];
  published: boolean;
  featured: boolean;
  showOnMap: boolean;
  /** Its project in the Projects editor (where its place on the website's map is set: the project's). */
  projectHref: string;
  /** Its project has its own GPS location (else the website shows it at the area's centre). */
  projectGps: boolean;
  showPrice: boolean;
  allowCompare: boolean;
  /** "Can be bought with a loan" and its terms (the property page's loan calculator; src/lib/loan.ts). */
  loan: ListingLoan;
  seoTitle: string;
  seoDescription: string;
  /** The link preview's photo ('' = the cover). */
  og: string;
  slug: string;
  publicHref: string;
  photos: EditorPhoto[];
  planGroup: string;
  /** Its unit type has a floor plan of its own (else "Add floor plan" starts one from a layout). */
  hasPlan: boolean;
  /** "2 days ago by Hana G." */
  edited: string;
  stats: ListingStats;
};

/** A unit without a listing, for "+ New listing". */
export type UnitChoice = { id: string; label: string };
export type UnitChoiceGroup = { project: string; units: UnitChoice[] };

export type ListingsData = {
  query: ListingsQuery;
  generatedAt: string;
  kpis: { pub: number; feat: number; enq: number | null; cmp: number; saves: number };
  tabs: { key: ListingType; label: string; n: number }[];
  rows: ListingRow[];
  total: number;
  page: number;
  pages: number;
  selected: string | null;
  details: Record<string, ListingDetail>;
  plans: Record<string, PlanGroup>;
  /** "Add floor plan": the layouts a plan can start from (empty for a role that can't edit). */
  layouts: PlanLayout[];
  perms: { edit: boolean; create: boolean; remove: boolean };
  /** "+ New listing": the units that have none yet (only with `?new=1`). */
  unitChoices: UnitChoiceGroup[];
  /** "A stand-alone home": the sites it can be at (only with `?new=1`). */
  sites: { id: string; name: string }[];
};

// ── The editor's draft and the API's answers ──────────────────────────────────────────────────────────────────

/**
 * A listing's loan: whether the home can be bought with one, the lowest down payment (percent of the price), the
 * longest term (years) and the interest a year (percent; 0 = interest-free installments). The terms are null until
 * staff enter them; switched on, all three are needed.
 */
export type ListingLoan = { on: boolean; down: number | null; years: number | null; rate: number | null };

/** POST /api/crm/listings/standalone: a home that is part of no project, made with a project of its own. */
export type StandaloneHome = {
  name: string;
  /** A unit category: apartment, villa, townhouse, penthouse, studio, office, retail. */
  category: string;
  /** The site's ID (Sites & locations). */
  site: string;
  bedrooms: number | null;
  bathrooms: number | null;
  m2: number | null;
  /** Millions of birr. */
  price: number | null;
  /** Ready to move (else under construction). */
  ready: boolean;
};

/** What "Publish changes" sends: only the fields that changed. */
export type ListingChanges = Partial<{
  title: string;
  type: string;
  /** Millions of birr. */
  price: number;
  m2: number;
  compl: string;
  desc: string;
  amen: string[];
  published: boolean;
  featured: boolean;
  showOnMap: boolean;
  showPrice: boolean;
  allowCompare: boolean;
  /** The loan switch and its terms, all four together. */
  loan: ListingLoan;
  seoTitle: string;
  seoDescription: string;
  og: string;
  /** The gallery in order (the first is the cover), each with its alt text. */
  photos: { id: string; alt: string }[];
}>;

export type ListingPatch = Partial<Omit<ListingDetail, 'id' | 'version' | 'stats'>>;
export type Refusal = { ok: false; error: string; message: string; errors?: Record<string, string> };
export type ListingAnswer = { ok: true; message: string; patch?: ListingPatch; id?: string } | Refusal;
export type UploadAnswer = { ok: true; message: string; photo: EditorPhoto } | Refusal;
export type PlanAnswer = { ok: true; message: string; plan: PlanTab } | Refusal;
/** "Add floor plan": the screen loads again to show the new plan. */
export type PlanAddAnswer = { ok: true; message: string } | Refusal;
