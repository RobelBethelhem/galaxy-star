// The Properties page's URL query (HANDOFF §6: "every filter lives in the URL"). Home's search console builds it with
// propertiesQuery(); the Properties page reads and writes the full set with parsePropertyFilters() and
// propertyFiltersQuery(). Client-safe.
//
// Keys (all optional; the defaults are left out of the URL):
//   type        category tab: apartment | villa | townhouse | penthouse | studio | office | retail
//   area        area slug ("bole", "old-airport"; slugify of the area name, as the menu links)
//   q           the hero's free-text search
//   min/max     price range in ETB millions
//   beds        "studio", or the minimum bedrooms (1–5)
//   baths       minimum bathrooms (1–4)
//   size        minimum size in m²
//   completion  "ready" | "off-plan"
//   plan        "1": payment plan available
//   amenities   comma-separated amenity slugs ("pool,backup-power")
//   sold        "1": include sold homes
//   purpose     "commercial" (Home's search console tab): offices and retail only. "investment" and the default
//               "residence" do not narrow the listings and are left out.
//   sort        "price-asc" | "price-desc" | "size" (default: newest first)
//   view        "list" | "map" (default: grid)
import type { UnitCategory } from './listing-text';
import { slugify } from '../slug';

export type PropertySearch = {
  purpose?: 'residence' | 'investment' | 'commercial';
  area?: string;
  type?: string;
  beds?: number;
  min?: number;
  max?: number;
};

/** `{ area: 'bole', beds: 3 }` → `?area=bole&beds=3`; empty and default values are left out ('' when none). */
export function propertiesQuery(search: PropertySearch): string {
  const params = new URLSearchParams();
  if (search.area) params.set('area', search.area);
  if (search.type) params.set('type', search.type);
  if (search.beds) params.set('beds', String(search.beds));
  if (search.min) params.set('min', String(search.min));
  if (search.max) params.set('max', String(search.max));
  if (search.purpose && search.purpose !== 'residence') params.set('purpose', search.purpose);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** The category tabs' keys (Properties.dc.html `CATS`, without "all"). */
export const PROPERTY_TYPES = [
  'apartment',
  'villa',
  'townhouse',
  'penthouse',
  'studio',
  'office',
  'retail',
] as const satisfies readonly UnitCategory[];

/** The "More filters" amenities, in the design's order (Properties.dc.html `amenOpts`; CrmListings `AMEN`). */
export const PROPERTY_AMENITIES = [
  'Parking',
  'Lift',
  'Backup power',
  'Security',
  'Garden',
  'Pool',
  'Gym',
  'Terrace',
] as const;

export type PropertySort = 'new' | 'price-asc' | 'price-desc' | 'size';
export type PropertyView = 'grid' | 'list' | 'map';
export type PropertyCompletion = 'any' | 'ready' | 'off-plan';

/** Properties.dc.html's filter, sort and view state, as the URL carries it. */
export type PropertyFilters = {
  type: 'all' | UnitCategory;
  q: string;
  /** Area slug; '' = all areas. */
  area: string;
  /** ETB millions; 0 = open-ended. */
  min: number;
  max: number;
  /** -1 = any, 0 = studio, n = n or more bedrooms. */
  beds: number;
  /** 0 = any, n = n or more. */
  baths: number;
  /** Minimum m²; 0 = any. */
  size: number;
  completion: PropertyCompletion;
  plan: boolean;
  /** Amenity names (PROPERTY_AMENITIES), in that order. */
  amenities: string[];
  sold: boolean;
  commercial: boolean;
  sort: PropertySort;
  view: PropertyView;
};

export const DEFAULT_FILTERS: PropertyFilters = {
  type: 'all',
  q: '',
  area: '',
  min: 0,
  max: 0,
  beds: -1,
  baths: 0,
  size: 0,
  completion: 'any',
  plan: false,
  amenities: [],
  sold: false,
  commercial: false,
  sort: 'new',
  view: 'grid',
};

/** The filters only (what "Clear all" resets; sort and view stay). */
export const CLEARED_FILTERS: Omit<PropertyFilters, 'sort' | 'view'> = (({ sort: _s, view: _v, ...rest }) => rest)(
  DEFAULT_FILTERS,
);

const SORTS: PropertySort[] = ['new', 'price-asc', 'price-desc', 'size'];
const VIEWS: PropertyView[] = ['grid', 'list', 'map'];

type QueryLike = { get(name: string): string | null };

/** A positive number from the query, else 0. */
const positive = (v: string | null): number => {
  const n = v === null || v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const whole = (v: string | null, max: number): number => {
  const n = positive(v);
  return Number.isInteger(n) && n <= max ? n : 0;
};

/** Next.js `searchParams` (string or string[] values) → URLSearchParams (first value of each key). */
export function toSearchParams(query: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return params;
}

/** The URL query → the page's state. Unknown or invalid values fall back to the defaults. */
export function parsePropertyFilters(query: QueryLike): PropertyFilters {
  const type = query.get('type');
  const beds = query.get('beds');
  const completion = query.get('completion');
  const amenities = new Set((query.get('amenities') ?? '').split(',').map((s) => s.trim()));
  const sort = query.get('sort') as PropertySort | null;
  const view = query.get('view') as PropertyView | null;
  return {
    type: PROPERTY_TYPES.includes(type as (typeof PROPERTY_TYPES)[number]) ? (type as UnitCategory) : 'all',
    q: query.get('q') ?? '',
    area: slugify(query.get('area') ?? ''),
    min: positive(query.get('min')),
    max: positive(query.get('max')),
    beds: beds === 'studio' || beds === '0' ? 0 : whole(beds, 5) || -1,
    baths: whole(query.get('baths'), 4),
    size: positive(query.get('size')),
    completion: completion === 'ready' || completion === 'off-plan' ? completion : 'any',
    plan: query.get('plan') === '1',
    amenities: PROPERTY_AMENITIES.filter((a) => amenities.has(slugify(a))),
    sold: query.get('sold') === '1',
    commercial: query.get('purpose') === 'commercial',
    sort: sort && SORTS.includes(sort) ? sort : 'new',
    view: view && VIEWS.includes(view) ? view : 'grid',
  };
}

/** The page's state → its URL query, without "?" ('' for the defaults). The keys are always in the same order. */
export function propertyFiltersQuery(f: PropertyFilters): string {
  const params = new URLSearchParams();
  if (f.type !== 'all') params.set('type', f.type);
  if (f.area) params.set('area', f.area);
  if (f.q) params.set('q', f.q);
  if (f.min) params.set('min', String(f.min));
  if (f.max) params.set('max', String(f.max));
  if (f.beds >= 0) params.set('beds', f.beds === 0 ? 'studio' : String(f.beds));
  if (f.baths) params.set('baths', String(f.baths));
  if (f.size) params.set('size', String(f.size));
  if (f.completion !== 'any') params.set('completion', f.completion);
  if (f.plan) params.set('plan', '1');
  if (f.amenities.length) params.set('amenities', f.amenities.map(slugify).join(','));
  if (f.sold) params.set('sold', '1');
  if (f.commercial) params.set('purpose', 'commercial');
  if (f.sort !== 'new') params.set('sort', f.sort);
  if (f.view !== 'grid') params.set('view', f.view);
  return params.toString();
}
