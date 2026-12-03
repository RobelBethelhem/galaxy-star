// The Projects page's URL query (HANDOFF §6: "every filter lives in the URL"). The menu's links (`projs|s-uc` →
// /projects?status=under-construction, `projs|t-villas` → ?type=villas, `projs|a-CMC` → ?area=cmc; destinations.ts)
// and the page itself read and write the same keys with parseProjectFilters() and projectFiltersQuery(). Client-safe.
//
// Keys (all optional; the defaults are left out of the URL):
//   status     status tab: under-construction | ready-to-move | coming-soon | sold-out
//   area       area slug ("cmc", "old-airport"; slugify of the area name, as the menu links)
//   type       project type: apartments | villas | townhouses | mixed | commercial
//   handover   "ready" (ready now) | "2027" (handover 2027) | "2028" (2028 or later)
//   max        starting price below this many ETB millions ("From under 20M")
//   units      comma-separated unit types in the project: studio, 1-bed, 2-bed, 3-bed, 4-bed (4+ bed & penthouse),
//              office, retail
//   pay        "1": pay during construction (under construction or coming soon)
//   available  "1": has units available
//   sort       "handover" | "price" | "available" (default: featured)
//   view       "map" (default: grid)
import type { ProjectStatus, ProjectType } from '@/server/db/schema/_shared';
import { slugify } from '../slug';

/** The status tabs' URL values (HANDOFF §6) ↔ projects.status. */
export const STATUS_SLUGS: Record<ProjectStatus, string> = {
  under_construction: 'under-construction',
  ready_to_move: 'ready-to-move',
  coming_soon: 'coming-soon',
  sold_out: 'sold-out',
};

export const PROJECT_TYPE_KEYS = [
  'apartments',
  'villas',
  'townhouses',
  'mixed',
  'commercial',
] as const satisfies readonly ProjectType[];

/** "Unit types in the project" (Projects.dc.html `UCATS`), as the URL names them. */
export const UNIT_KEYS = ['studio', '1-bed', '2-bed', '3-bed', '4-bed', 'office', 'retail'] as const;
export type UnitKey = (typeof UNIT_KEYS)[number];

export type ProjectHandover = 'any' | 'ready' | '2027' | '2028';
export type ProjectSort = 'featured' | 'handover' | 'price' | 'available';
/** The design has Grid and Map; List (the Properties page's, at the owner's request, 12 Nov 2026) is an addition. */
export type ProjectView = 'grid' | 'list' | 'map';

/** Projects.dc.html's filter, sort and view state, as the URL carries it. */
export type ProjectFilters = {
  status: 'all' | ProjectStatus;
  /** Area slug; '' = all areas. */
  area: string;
  /** '' = all types. */
  type: '' | ProjectType;
  handover: ProjectHandover;
  /** Highest starting price, ETB millions; 0 = any. */
  max: number;
  /** In UNIT_KEYS order. */
  units: UnitKey[];
  pay: boolean;
  available: boolean;
  sort: ProjectSort;
  view: ProjectView;
};

export const DEFAULT_PROJECT_FILTERS: ProjectFilters = {
  status: 'all',
  area: '',
  type: '',
  handover: 'any',
  max: 0,
  units: [],
  pay: false,
  available: false,
  sort: 'featured',
  view: 'grid',
};

/** The filters only (what "Clear all" resets; sort and view stay). */
export const CLEARED_PROJECT_FILTERS: Omit<ProjectFilters, 'sort' | 'view'> = (({ sort: _s, view: _v, ...rest }) =>
  rest)(DEFAULT_PROJECT_FILTERS);

const HANDOVERS: ProjectHandover[] = ['ready', '2027', '2028'];
const SORTS: ProjectSort[] = ['handover', 'price', 'available'];

type QueryLike = { get(name: string): string | null };

/** The URL query → the page's state. Unknown or invalid values fall back to the defaults. */
export function parseProjectFilters(query: QueryLike): ProjectFilters {
  const status = query.get('status');
  const type = query.get('type');
  const handover = query.get('handover') as ProjectHandover | null;
  const max = Number(query.get('max') ?? '');
  const units = new Set((query.get('units') ?? '').split(',').map((s) => s.trim()));
  const sort = query.get('sort') as ProjectSort | null;
  return {
    status: (Object.keys(STATUS_SLUGS) as ProjectStatus[]).find((k) => STATUS_SLUGS[k] === status) ?? 'all',
    area: slugify(query.get('area') ?? ''),
    type: PROJECT_TYPE_KEYS.includes(type as ProjectType) ? (type as ProjectType) : '',
    handover: handover && HANDOVERS.includes(handover) ? handover : 'any',
    max: Number.isFinite(max) && max > 0 ? max : 0,
    units: UNIT_KEYS.filter((k) => units.has(k)),
    pay: query.get('pay') === '1',
    available: query.get('available') === '1',
    sort: sort && SORTS.includes(sort) ? sort : 'featured',
    view: query.get('view') === 'map' ? 'map' : query.get('view') === 'list' ? 'list' : 'grid',
  };
}

/** The page's state → its URL query, without "?" ('' for the defaults). The keys are always in the same order. */
export function projectFiltersQuery(f: ProjectFilters): string {
  const params = new URLSearchParams();
  if (f.status !== 'all') params.set('status', STATUS_SLUGS[f.status]);
  if (f.area) params.set('area', f.area);
  if (f.type) params.set('type', f.type);
  if (f.handover !== 'any') params.set('handover', f.handover);
  if (f.max) params.set('max', String(f.max));
  if (f.units.length) params.set('units', UNIT_KEYS.filter((k) => f.units.includes(k)).join(','));
  if (f.pay) params.set('pay', '1');
  if (f.available) params.set('available', '1');
  if (f.sort !== 'featured') params.set('sort', f.sort);
  if (f.view !== 'grid') params.set('view', f.view);
  return params.toString();
}

/** A project's own page (`projs|p-sarbet` → /projects/sarbet-heights). */
export const projectHref = (slug: string): string => `/projects/${slug}`;

/**
 * The project page opened where the design's buttons open its full-screen view: `enquire` (the enquiry panel, in the
 * project's default mode: register interest, launch list or similar projects) or `construction` (the Construction
 * tab, from the delivery record).
 */
export const projectSectionHref = (slug: string, section: 'enquire' | 'construction'): string =>
  `${projectHref(slug)}#${section}`;
