// The Properties search (Properties.dc.html `renderVals()`): which listings match the filters, their order, the
// active-filter chips, and how cards, pins and the compare table word a listing. Pure and client-safe; the page's
// islands and tests/unit/property-search.test.ts use it. The data comes from MySQL (src/server/queries/properties.ts):
// status from units.status, price/size from the unit, beds/baths from its unit type, completion and area from the
// project.
import type { MapPlace } from './geo';
import { CATEGORY_LABEL, bedsText, isCommercial, type UnitCategory } from './listing-text';
import type { PropertyFilters } from './property-query';
import type { UnitStatus } from '@/server/db/schema/_shared';

export type SearchPhoto = { url: string; width: number | null; height: number | null };

/** One published listing, as the search, its cards, map pins, quick view and compare table need it. */
export type SearchListing = {
  id: string;
  /** Card name: the listing's building or collection ("Bole Sky Penthouse"), else its project's. */
  name: string;
  /** The listing title ("3 bed apartment"). */
  unitName: string;
  category: UnitCategory;
  /** "Apartment", "Duplex"… (listings.type_label, else the category). */
  type: string;
  area: string;
  areaSlug: string;
  /** Whole ETB; null when the listing hides its price. */
  price: number | null;
  beds: number;
  baths: number;
  m2: number;
  status: UnitStatus;
  ready: boolean;
  /** "Ready to move" / "Off-plan · Q3 2027" */
  completion: string;
  /** Sold on its project's payment plan. */
  plan: boolean;
  amenities: string[];
  image: SearchPhoto | null;
  objectPosition: string;
  /** Cover first. */
  gallery: SearchPhoto[];
  /** Where it is on the street map (its project's place); null when it is not shown on the map. */
  map: MapPlace | null;
  order: number;
  description: string;
  allowCompare: boolean;
  /** Its floor-plan tabs (PropertiesSearchData.planGroups) and the one shown first. */
  plans: string;
  planIndex: number;
};

export type PlanRoom = { name: string; areaM2: number; column: string; row: string };
/**
 * A floor plan's own drawing (staff upload it in Website listings › Floor plans): a picture or an SVG. Where a plan
 * has one, the website shows it in place of the room diagram (18 Nov 2026, the owner's choice).
 */
export type PlanDrawing = { url: string; width: number | null; height: number | null; svg: boolean };
/** The plan's file as its drawing: a picture or an SVG (a PDF is kept for staff, not shown). */
export const planDrawing = (file: {
  url: string | null;
  mime: string | null;
  width: number | null;
  height: number | null;
}): PlanDrawing | null =>
  file.url && file.mime?.startsWith('image/')
    ? { url: file.url, width: file.width, height: file.height, svg: file.mime === 'image/svg+xml' }
    : null;
/** One floor-plan tab of the quick view: a unit type of the project, or one floor of a villa/townhouse. */
export type PlanTab = {
  label: string;
  /** The unit type the lead is attached to (unit_types.label). */
  unitType: string;
  floorPlanId: string;
  /** m² and whole ETB of the unit type; null for floors (the listing's own price, the plan's room total). */
  area: number | null;
  price: number | null;
};
export type PlanGroup = {
  /** "Floor plans · <name>" */
  name: string;
  /** Villas and townhouses: one plan per floor of the listing's own unit type. */
  floors: boolean;
  tabs: PlanTab[];
};

export type PropertiesSearchData = {
  listings: SearchListing[];
  planGroups: Record<string, PlanGroup>;
  floorPlans: Record<string, PlanRoom[]>;
  /** The plans that have their own drawing, by floor plan ID. */
  floorPlanDrawings: Record<string, PlanDrawing>;
  /** The areas with published listings, in the design's order (the select and the map labels). */
  areas: { name: string; slug: string }[];
};

/** What the search can't read from the URL: the visitor's saved homes (this browser). */
export type SearchContext = { saved: Record<string, boolean>; savedOnly: boolean };

const isResidential = (l: SearchListing) => !isCommercial(l.category);
const millions = (etb: number) => etb / 1_000_000;

/** Properties.dc.html `match`: every filter, the category tab unless `ignoreType` (the tab counts). */
export function matches(l: SearchListing, f: PropertyFilters, ctx: SearchContext, ignoreType = false): boolean {
  const q = f.q.trim().toLowerCase();
  const price = l.price === null ? null : millions(l.price);
  return (
    (ignoreType || f.type === 'all' || l.category === f.type) &&
    (!f.area || l.areaSlug === f.area) &&
    (!q || `${l.name} ${l.unitName} ${l.area} ${l.id} ${l.type} ${l.category}`.toLowerCase().includes(q)) &&
    (price === null ? !f.min && !f.max : price >= f.min && (!f.max || price <= f.max)) &&
    (f.beds < 0 || (isResidential(l) && (f.beds === 0 ? l.beds === 0 : l.beds >= f.beds))) &&
    (!f.baths || l.baths >= f.baths) &&
    (!f.size || l.m2 >= f.size) &&
    (f.completion === 'any' || (f.completion === 'ready' ? l.ready : !l.ready)) &&
    (!f.plan || l.plan) &&
    f.amenities.every((a) => l.amenities.includes(a)) &&
    (f.sold || l.status !== 'sold') &&
    (!f.commercial || isCommercial(l.category)) &&
    (!ctx.savedOnly || !!ctx.saved[l.id])
  );
}

const byPrice = (dir: 1 | -1) => (a: SearchListing, b: SearchListing) => {
  if (a.price === null || b.price === null) return (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0);
  return dir * (a.price - b.price);
};
const SORTERS: Record<PropertyFilters['sort'], (a: SearchListing, b: SearchListing) => number> = {
  new: (a, b) => a.order - b.order,
  'price-asc': byPrice(1),
  'price-desc': byPrice(-1),
  size: (a, b) => b.m2 - a.m2,
};

/** The matching listings in the chosen order (Properties.dc.html `res`). */
export function searchListings(listings: SearchListing[], f: PropertyFilters, ctx: SearchContext): SearchListing[] {
  return listings.filter((l) => matches(l, f, ctx)).sort(SORTERS[f.sort]);
}

/** The category tabs (Properties.dc.html `CATS`): key, label and icon path. */
export const TYPE_TABS: [PropertyFilters['type'], string, string][] = [
  ['all', 'All', 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z'],
  [
    'apartment',
    'Apartments',
    'M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3',
  ],
  ['villa', 'Villas', 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  ['townhouse', 'Townhouses', 'M2 21V10l5-4 5 4v11M12 21V10l5-4 5 4v11M2 21h20M6 14h2M16 14h2'],
  ['penthouse', 'Penthouses', 'M4 21V9l8-5 8 5v12M4 21h16M9 21v-5h6v5'],
  ['studio', 'Studios', 'M3 7h18v14H3zM3 11h18M8 7V4h8v3'],
  ['office', 'Offices', 'M3 21V3h12v18M15 8h6v13M3 21h18M7 7h4M7 11h4M7 15h4'],
  ['retail', 'Retail', 'M3 9l2-5h14l2 5M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8'],
];

/** "Apartments", or "All" (Properties.dc.html `catLabel`). */
export const typeTabLabel = (type: PropertyFilters['type']): string =>
  (TYPE_TABS.find(([k]) => k === type) ?? TYPE_TABS[0]!)[1];

/** Properties.dc.html `ETB`: millions → "21.4M", below a million "624K". */
export function etbShort(m: number): string {
  return m >= 1 ? `${m.toFixed(1)}M` : `${Math.round(m * 1000)}K`;
}

/** "21.4M" (the cards print "ETB 21.4M"); null when the price is hidden. */
export const priceText = (l: SearchListing): string | null => (l.price === null ? null : etbShort(millions(l.price)));

/** "ETB 21.4M", or CrmListings' "Price on request" for a hidden price. */
export const priceLabel = (l: SearchListing): string => {
  const p = priceText(l);
  return p ? `ETB ${p}` : 'Price on request';
};

/**
 * Properties.dc.html `monthly`: homes on a payment plan show the monthly instalment of the design's 24-month plan
 * (30 % down, the rest over 24 months; Property.dc.html calls it "the 24-month plan"); otherwise "Sold" or "Cash or
 * bank finance".
 */
export function monthlyText(l: SearchListing): string {
  // In millions first, as the design computes it (the rounding of e.g. 31.8M × 0.7 / 24 depends on it).
  if (l.plan)
    return l.price === null ? 'Payment plan available' : `From ETB ${etbShort((millions(l.price) * 0.7) / 24)} / month`;
  return l.status === 'sold' ? 'Sold' : 'Cash or bank finance';
}

/** "3 bed", "Studio", "Open plan" (Properties.dc.html `bedsTxt`). */
export const listingBeds = (l: SearchListing): string => bedsText(l.category, l.beds);

/** The type the cards show when no label is stored. */
export const typeLabelOf = (category: UnitCategory, label: string | null): string => label ?? CATEGORY_LABEL[category];

export const STATUS_TEXT: Record<UnitStatus, [string, string]> = {
  available: ['Available', 'st st-av'],
  reserved: ['Reserved', 'st st-rs'],
  sold: ['Sold', 'st st-sd'],
};

/** The card's gold button (Properties.dc.html `ctaTxt`). */
export const ctaText = (l: SearchListing): string =>
  l.status === 'available' ? 'Enquire' : l.status === 'reserved' ? 'Join waitlist' : 'Similar homes';

// ── Active-filter chips (Properties.dc.html `chips`) ───────────────────────────────────────────────────────────
export type FilterChip = { key: string; label: string; clear: Partial<PropertyFilters> | 'savedOnly' };

export function filterChips(
  f: PropertyFilters,
  ctx: Pick<SearchContext, 'savedOnly'>,
  areaName: (slug: string) => string,
): FilterChip[] {
  const chips: FilterChip[] = [];
  const q = f.q.trim();
  if (f.type !== 'all') chips.push({ key: 'type', label: typeTabLabel(f.type), clear: { type: 'all' } });
  if (q) chips.push({ key: 'q', label: `“${q}”`, clear: { q: '' } });
  if (f.area) chips.push({ key: 'area', label: areaName(f.area), clear: { area: '' } });
  if (f.min || f.max) {
    const label = f.min && f.max ? `ETB ${f.min}M – ${f.max}M` : f.min ? `From ETB ${f.min}M` : `Up to ETB ${f.max}M`;
    chips.push({ key: 'price', label, clear: { min: 0, max: 0 } });
  }
  if (f.beds >= 0) chips.push({ key: 'beds', label: f.beds === 0 ? 'Studio' : `${f.beds}+ beds`, clear: { beds: -1 } });
  if (f.baths) chips.push({ key: 'baths', label: `${f.baths}+ baths`, clear: { baths: 0 } });
  if (f.size) chips.push({ key: 'size', label: `${f.size}+ m²`, clear: { size: 0 } });
  if (f.completion !== 'any') {
    const label = f.completion === 'ready' ? 'Ready to move' : 'Off-plan';
    chips.push({ key: 'completion', label, clear: { completion: 'any' } });
  }
  if (f.plan) chips.push({ key: 'plan', label: 'Payment plan', clear: { plan: false } });
  for (const a of f.amenities) {
    chips.push({ key: `amenity-${a}`, label: a, clear: { amenities: f.amenities.filter((x) => x !== a) } });
  }
  if (f.sold) chips.push({ key: 'sold', label: 'Including sold', clear: { sold: false } });
  // Home's search console "Commercial" tab (not a control of this page): removable like any other filter.
  if (f.commercial) chips.push({ key: 'commercial', label: 'Commercial', clear: { commercial: false } });
  if (ctx.savedOnly) chips.push({ key: 'saved', label: 'Saved homes', clear: 'savedOnly' });
  return chips;
}

/** "Villas · Bole · 3+ beds", or "All homes, all areas" (Properties.dc.html `critText`). */
export const criteriaText = (chips: FilterChip[]): string =>
  chips.length ? chips.map((c) => c.label).join(' · ') : 'All homes, all areas';

/** The "More filters" badge (Properties.dc.html `moreCount`). */
export const moreFiltersCount = (f: PropertyFilters): number =>
  (f.baths ? 1 : 0) +
  (f.size ? 1 : 0) +
  (f.completion !== 'any' ? 1 : 0) +
  (f.plan ? 1 : 0) +
  f.amenities.length +
  (f.sold ? 1 : 0);

/** "17 homes match · Villas" (Properties.dc.html `summary`). */
export const resultsSummary = (count: number, type: PropertyFilters['type']): string =>
  `${count}${count === 1 ? ' home matches' : ' homes match'}${type !== 'all' ? ` · ${typeTabLabel(type)}` : ''}`;

// ── Compare (Properties.dc.html `cmpRows`) ──────────────────────────────────────────────────────────────────────
export type CompareRow = { label: string; cells: { value: string; best: boolean }[] };

/** The indexes holding the best value (lowest or highest of the positive values), or none when all are equal. */
export function bestOf(values: number[], lowest: boolean): number[] {
  const nums = values.filter((v) => v > 0);
  if (nums.length < 2) return [];
  const best = lowest ? Math.min(...nums) : Math.max(...nums);
  if (nums.every((v) => v === best)) return [];
  return values.flatMap((v, i) => (v === best ? [i] : []));
}

export function compareRows(homes: SearchListing[]): CompareRow[] {
  const live = (l: SearchListing) => l.status !== 'sold' && l.price !== null;
  const row = (label: string, values: string[], best: number[] = []): CompareRow => ({
    label,
    cells: values.map((value, i) => ({ value, best: best.includes(i) })),
  });
  return [
    row(
      'Price',
      homes.map(priceLabel),
      bestOf(
        homes.map((l) => (live(l) ? l.price! : 0)),
        true,
      ),
    ),
    row(
      'Price per m²',
      homes.map((l) =>
        l.price === null ? 'On request' : `ETB ${Math.round((millions(l.price) * 1e6) / l.m2 / 1000)}K`,
      ),
      bestOf(
        homes.map((l) => (live(l) ? millions(l.price!) / l.m2 : 0)),
        true,
      ),
    ),
    row('Monthly', homes.map(monthlyText)),
    row(
      'Type',
      homes.map((l) => l.type),
    ),
    row(
      'Bedrooms',
      homes.map(listingBeds),
      bestOf(
        homes.map((l) => (isResidential(l) ? l.beds : 0)),
        false,
      ),
    ),
    row(
      'Bathrooms',
      homes.map((l) => String(l.baths)),
      bestOf(
        homes.map((l) => l.baths),
        false,
      ),
    ),
    row(
      'Size',
      homes.map((l) => `${l.m2} m²`),
      bestOf(
        homes.map((l) => l.m2),
        false,
      ),
    ),
    row(
      'Location',
      homes.map((l) => `${l.area}, Addis Ababa`),
    ),
    row(
      'Completion',
      homes.map((l) => l.completion),
    ),
    row(
      'Payment plan',
      homes.map((l) => (l.plan ? 'Available' : 'On request')),
    ),
    row(
      'Amenities',
      homes.map((l) => l.amenities.join(', ')),
      bestOf(
        homes.map((l) => l.amenities.length),
        false,
      ),
    ),
  ];
}

// ── The illustrative map (HANDOFF §12: positions in %, not coordinates) ─────────────────────────────────────────
/** The design's area labels on its illustrative map (Properties.dc.html `areaLabels`); also the areas' order. */
export const MAP_AREAS: [string, number, number][] = [
  ['Bole', 60, 66],
  ['CMC', 80, 48],
  ['Ayat', 90, 14],
  ['Sarbet', 31, 77],
  ['Kazanchis', 47, 30],
  ['Lebu', 24, 94],
  ['Old Airport', 17, 42],
];

/** Areas in the design's order (MAP_AREAS); others after them, alphabetically. */
export function orderAreas(names: string[]): string[] {
  const rank = (n: string) => {
    const i = MAP_AREAS.findIndex(([a]) => a === n);
    return i < 0 ? MAP_AREAS.length : i;
  };
  return [...new Set(names)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// ── Viewing days (Properties.dc.html `dayList`: six days from today, tomorrow preselected) ──────────────────────
export type ViewingDay = { dow: string; date: string; iso: string };

/** The next `count` days from `now` in Addis Ababa time: "Mon" / "2 Nov" / "2026-11-02". */
export function viewingDays(now: Date, count = 6): ViewingDay[] {
  const zone = 'Africa/Addis_Ababa';
  const part = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...opts }).format(d);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getTime() + i * 86_400_000);
    const iso = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    return { dow: part(d, { weekday: 'short' }), date: part(d, { day: 'numeric', month: 'short' }), iso };
  });
}
