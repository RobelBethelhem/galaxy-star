// The Projects list (Projects.dc.html `renderVals()`): which projects match the filters, their order, the status tabs,
// the active-filter chips, and how cards, map pins and the compare table word a project. Pure and client-safe; the
// page's islands, src/server/queries/projects.ts and tests/unit/project-search.test.ts use it (and the project page,
// /projects/[slug], words its header the same way).
//
// The data comes from MySQL (src/server/queries/projects.ts): availability, "Units left" and starting prices from
// units.status (unit_type_availability, Req §6), never stored on the project.
import type { ProjectStatus, ProjectType } from '@/server/db/schema/_shared';
import type { MapPlace } from './geo';
import type { UnitCategory } from './listing-text';
import type { ProjectFilters, UnitKey } from './project-query';
import { etbShort, type SearchPhoto } from './property-search';

/** One unit type of a project with its availability, computed from its units. */
export type ProjectUnitType = {
  label: string;
  category: UnitCategory;
  bedrooms: number | null;
  total: number;
  available: number;
  /** Units sold; the rest of `total` − `available` are reserved. */
  sold: number;
  /** The cheapest available unit, whole ETB; null when none is available. */
  fromPriceEtb: number | null;
};

/**
 * What the website says when nothing is available: "Sold out" once every unit is sold; "No units left" while some
 * are only reserved (a reservation can be released and the home is available again), or when no unit is recorded.
 * (At the owner's request, 12 Nov 2026; the design said "Sold out" for both.)
 */
export const noneLeftText = (u: { total: number; sold: number }): string =>
  u.total > 0 && u.sold >= u.total ? 'Sold out' : 'No units left';

export type ProjectPaymentPlan = {
  downPaymentPercent: number;
  duringConstructionPercent: number;
  onHandoverPercent: number;
  installments: number;
  frequency: 'monthly' | 'quarterly';
};

/** One published project, as the list, its cards, map pins, compare table and spotlight need it. */
export type ProjectSummary = {
  id: string;
  slug: string;
  name: string;
  area: string;
  areaSlug: string;
  type: ProjectType;
  status: ProjectStatus;
  /** Construction progress, 0–100. */
  progress: number;
  /** "Q3 2027", "Jun 2025", "2029 (est.)" */
  handover: string;
  /** Handover as a sortable number (2027.3 = Q3 2027). */
  handoverSort: number;
  tagline: string;
  image: SearchPhoto | null;
  /**
   * Where it is on the street map (its GPS location, else its area's centre: `approx`) and the pin's label; null when
   * neither is known.
   */
  map: (MapPlace & { label: string }) | null;
  order: number;
  unitTypes: ProjectUnitType[];
  plan: ProjectPaymentPlan | null;
  parking: string | null;
  amenities: string[];
  /** Coming soon: the launch date (ISO), for "Launch Jan 2027". */
  launchAt: string | null;
};

// ── Wording (Projects.dc.html `ST`, `TYPES`, `decorate`) ────────────────────────────────────────────────────────
export const PROJECT_STATUS_TEXT: Record<ProjectStatus, [string, string]> = {
  under_construction: ['Under construction', 'st st-uc'],
  ready_to_move: ['Ready to move', 'st st-av'],
  coming_soon: ['Coming soon', 'st st-cs'],
  sold_out: ['Sold out', 'st st-sd'],
};

export const PROJECT_TYPE_LABEL: Record<ProjectType, string> = {
  apartments: 'Apartments',
  villas: 'Villas',
  townhouses: 'Townhouses',
  mixed: 'Mixed-use',
  commercial: 'Commercial',
};

/** Handed over: ready to move or sold out. */
export const isDelivered = (p: Pick<ProjectSummary, 'status'>): boolean =>
  p.status === 'ready_to_move' || p.status === 'sold_out';

export const totalUnits = (p: ProjectSummary): number => p.unitTypes.reduce((a, u) => a + u.total, 0);
export const availableUnits = (p: ProjectSummary): number => p.unitTypes.reduce((a, u) => a + u.available, 0);

/** The starting price in ETB millions: the cheapest available unit; 0 when nothing is available (`fromOf`). */
export function fromPrice(p: ProjectSummary): number {
  const prices = p.unitTypes.flatMap((u) => (u.available > 0 && u.fromPriceEtb ? [u.fromPriceEtb] : []));
  return prices.length ? Math.min(...prices) / 1_000_000 : 0;
}

/** The handover year of a project still to be delivered; 0 once delivered (`handY`). */
export const handoverYear = (p: ProjectSummary): number => (isDelivered(p) ? 0 : Math.floor(p.handoverSort));

/** "Unit types in the project" (`ucat`): a unit type's group. */
export function unitKeyOf(u: Pick<ProjectUnitType, 'category' | 'bedrooms'>): UnitKey {
  if (u.category === 'studio') return 'studio';
  if (u.category === 'office') return 'office';
  if (u.category === 'retail') return 'retail';
  if (u.category === 'penthouse') return '4-bed';
  const beds = u.bedrooms ?? 0;
  return beds >= 4 ? '4-bed' : beds === 3 ? '3-bed' : beds === 2 ? '2-bed' : beds === 1 ? '1-bed' : 'studio';
}

/** The "More filters" unit-type chips (`UCATS`). */
export const UNIT_KEY_LABEL: Record<UnitKey, string> = {
  studio: 'Studio',
  '1-bed': '1 bed',
  '2-bed': '2 bed',
  '3-bed': '3 bed',
  '4-bed': '4+ bed & penthouse',
  office: 'Office',
  retail: 'Retail',
};

/** Units sold across the project's unit types. */
export const soldUnits = (p: ProjectSummary): number => p.unitTypes.reduce((a, u) => a + u.sold, 0);

/**
 * "ETB 5.9M"; with nothing available, "Sold out" (a sold-out project, or every unit sold) or "No units left" (the
 * last ones are reserved): the cards' and compare table's "From".
 */
export function fromText(p: ProjectSummary): string {
  const from = fromPrice(p);
  if (from) return `ETB ${etbShort(from)}`;
  return p.status === 'sold_out' ? 'Sold out' : noneLeftText({ total: totalUnits(p), sold: soldUnits(p) });
}

/** "6 of 14", or "Sold out" for a sold-out project (`availTxt`). */
export const unitsLeftText = (p: ProjectSummary): string =>
  p.status === 'sold_out' ? 'Sold out' : `${availableUnits(p)} of ${totalUnits(p)}`;

/** The handover fact's key: "Delivered" or "Handover" (`handK`). */
export const handoverKey = (p: ProjectSummary): string => (isDelivered(p) ? 'Delivered' : 'Handover');

/** The card's and compare table's gold button (`ctaTxt`). */
export const projectCtaText = (p: Pick<ProjectSummary, 'status'>): string =>
  p.status === 'coming_soon' ? 'Join launch list' : p.status === 'sold_out' ? 'Similar projects' : 'Register interest';

/** "Jan 2027" in Addis Ababa time. */
export function monthYear(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Addis_Ababa', month: 'short', year: 'numeric' }).format(
    new Date(iso),
  );
}

/** The card's progress row (`progLabel`, `progTxt`). */
export function progressRow(p: ProjectSummary): { label: string; value: string } {
  if (p.status === 'coming_soon') {
    return { label: 'Registrations open', value: p.launchAt ? `Launch ${monthYear(p.launchAt)}` : p.handover };
  }
  if (p.status === 'under_construction') return { label: 'Construction progress', value: `${p.progress}%` };
  return { label: 'Completed & handed over', value: p.handover };
}

/** "Sarbet Heights, Sarbet — apartments" (the card photo's alt). */
export const projectPhotoAlt = (p: ProjectSummary): string =>
  `${p.name}, ${p.area} — ${PROJECT_TYPE_LABEL[p.type].toLowerCase()}`;

/** "1, 2 and 3 bed"; other unit types by name ("Studio, 1 bed and 2 bed"). */
export function unitTypesPhrase(types: Pick<ProjectUnitType, 'label'>[]): string {
  const labels = types.map((t) => t.label);
  const beds = labels.map((l) => /^(\d+) bed$/.exec(l)?.[1]);
  const words = beds.every((b) => b) ? beds.map(String) : labels;
  const list = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
  return beds.every((b) => b) && list ? `${list} bed` : list;
}

// ── Matching and order (`match`, `sorters`) ─────────────────────────────────────────────────────────────────────
/** What the filters can't read from the URL: this browser's saved projects. */
export type ProjectSearchContext = { saved: Record<string, boolean>; savedOnly: boolean };

/** Every filter, the status tab unless `ignoreStatus` (the tab counts). */
export function matchesProject(
  p: ProjectSummary,
  f: ProjectFilters,
  ctx: ProjectSearchContext,
  ignoreStatus = false,
): boolean {
  const year = handoverYear(p);
  const from = fromPrice(p);
  return (
    (ignoreStatus || f.status === 'all' || p.status === f.status) &&
    (!f.area || p.areaSlug === f.area) &&
    (!f.type || p.type === f.type) &&
    (f.handover === 'any' ||
      (f.handover === 'ready' ? p.status === 'ready_to_move' : f.handover === '2027' ? year === 2027 : year >= 2028)) &&
    (!f.max || (from > 0 && from <= f.max)) &&
    (!f.units.length || f.units.some((k) => p.unitTypes.some((u) => unitKeyOf(u) === k))) &&
    (!f.pay || p.status === 'under_construction' || p.status === 'coming_soon') &&
    (!f.available || availableUnits(p) > 0) &&
    (!ctx.savedOnly || !!ctx.saved[p.id])
  );
}

const SORTERS: Record<ProjectFilters['sort'], (a: ProjectSummary, b: ProjectSummary) => number> = {
  featured: (a, b) => a.order - b.order,
  handover: (a, b) =>
    (handoverYear(a) ? a.handoverSort : 0) - (handoverYear(b) ? b.handoverSort : 0) || a.order - b.order,
  price: (a, b) => (fromPrice(a) || 999) - (fromPrice(b) || 999),
  available: (a, b) => availableUnits(b) - availableUnits(a),
};

/** The matching projects in the chosen order (`res`; `projects` in featured order, the sort is stable). */
export function searchProjects(
  projects: ProjectSummary[],
  f: ProjectFilters,
  ctx: ProjectSearchContext,
): ProjectSummary[] {
  return projects.filter((p) => matchesProject(p, f, ctx)).sort(SORTERS[f.sort]);
}

/** The status tabs (`STT`): key, label and icon path. */
export const STATUS_TABS: [ProjectFilters['status'], string, string][] = [
  ['all', 'All projects', 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z'],
  ['under_construction', 'Under construction', 'M4 21V9h7v12M11 13h9v8M2 21h20M6 9V4l9 3M15 7v6'],
  ['ready_to_move', 'Ready to move', 'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z'],
  [
    'coming_soon',
    'Coming soon',
    'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  ],
  ['sold_out', 'Sold out', 'M5 12l5 5L20 7'],
];

/** "13 projects", "4 projects · Under construction" (`summary`). */
export const projectsSummary = (count: number, status: ProjectFilters['status']): string =>
  `${count}${count === 1 ? ' project' : ' projects'}${status !== 'all' ? ` · ${PROJECT_STATUS_TEXT[status][0]}` : ''}`;

// ── Active-filter chips (`chips`) ───────────────────────────────────────────────────────────────────────────────
export type ProjectChip = { key: string; label: string; clear: Partial<ProjectFilters> | 'savedOnly' };

const HANDOVER_CHIP: Record<Exclude<ProjectFilters['handover'], 'any'>, string> = {
  ready: 'Ready now',
  '2027': 'Handover 2027',
  '2028': 'Handover 2028+',
};

export function projectChips(
  f: ProjectFilters,
  ctx: Pick<ProjectSearchContext, 'savedOnly'>,
  areaName: (slug: string) => string,
): ProjectChip[] {
  const chips: ProjectChip[] = [];
  if (f.status !== 'all') {
    chips.push({ key: 'status', label: PROJECT_STATUS_TEXT[f.status][0], clear: { status: 'all' } });
  }
  if (f.area) chips.push({ key: 'area', label: areaName(f.area), clear: { area: '' } });
  if (f.type) chips.push({ key: 'type', label: PROJECT_TYPE_LABEL[f.type], clear: { type: '' } });
  if (f.handover !== 'any') {
    chips.push({ key: 'handover', label: HANDOVER_CHIP[f.handover], clear: { handover: 'any' } });
  }
  if (f.max) chips.push({ key: 'max', label: `From under ETB ${f.max}M`, clear: { max: 0 } });
  for (const k of f.units) {
    chips.push({ key: `units-${k}`, label: UNIT_KEY_LABEL[k], clear: { units: f.units.filter((x) => x !== k) } });
  }
  if (f.pay) chips.push({ key: 'pay', label: 'Pay during construction', clear: { pay: false } });
  if (f.available) chips.push({ key: 'available', label: 'Has units available', clear: { available: false } });
  if (ctx.savedOnly) chips.push({ key: 'saved', label: 'Saved projects', clear: 'savedOnly' });
  return chips;
}

/** "Villas · CMC", or "All projects, all areas" (`critText`). */
export const projectCriteriaText = (chips: ProjectChip[]): string =>
  chips.length ? chips.map((c) => c.label).join(' · ') : 'All projects, all areas';

/** The "More filters" badge (`moreCount`). */
export const moreProjectFiltersCount = (f: ProjectFilters): number =>
  f.units.length + (f.pay ? 1 : 0) + (f.available ? 1 : 0);

// ── Compare (`cmpRows`) ─────────────────────────────────────────────────────────────────────────────────────────
export type ProjectCompareRow = { label: string; cells: { value: string; best: boolean }[] };

/** The column with the best value: the lowest or highest of the positive values, the first on a tie (`best`). */
export function bestColumn(values: number[], lowest: boolean): number {
  const nums = values.filter((v) => v > 0);
  if (nums.length < 2) return -1;
  return values.indexOf(lowest ? Math.min(...nums) : Math.max(...nums));
}

/** "30% down + 12 months" (ready), "30 / 50 / 20" (off-plan), "—" (none). */
function planText(p: ProjectSummary): string {
  const plan = p.plan;
  if (!plan) return '—';
  if (p.status === 'ready_to_move') return `${plan.downPaymentPercent}% down + ${plan.installments} months`;
  return `${plan.downPaymentPercent} / ${plan.duringConstructionPercent} / ${plan.onHandoverPercent}`;
}

export function projectCompareRows(projects: ProjectSummary[], currentYear: number): ProjectCompareRow[] {
  const row = (label: string, values: string[], best = -1): ProjectCompareRow => ({
    label,
    cells: values.map((value, i) => ({ value, best: i === best })),
  });
  return [
    row(
      'Location',
      projects.map((p) => `${p.area}, Addis Ababa`),
    ),
    row(
      'Type',
      projects.map((p) => PROJECT_TYPE_LABEL[p.type]),
    ),
    row('Starting price', projects.map(fromText), bestColumn(projects.map(fromPrice), true)),
    row(
      'Handover',
      projects.map((p) => (handoverYear(p) ? p.handover : `Ready · ${p.handover}`)),
      // Delivered projects count as this year: sooner than any handover still to come.
      bestColumn(
        projects.map((p) => (handoverYear(p) ? p.handoverSort : currentYear)),
        true,
      ),
    ),
    row(
      'Progress',
      projects.map((p) => `${p.progress}%`),
    ),
    row('Units left', projects.map(unitsLeftText), bestColumn(projects.map(availableUnits), false)),
    row(
      'Unit types',
      projects.map((p) => p.unitTypes.map((u) => u.label).join(', ')),
    ),
    row('Payment plan', projects.map(planText)),
    row(
      'Parking',
      projects.map((p) => p.parking ?? '—'),
    ),
    row(
      'Highlights',
      projects.map((p) => p.amenities.slice(0, 4).join(', ')),
    ),
  ];
}

// ── The illustrative map (HANDOFF §12: positions in %, not coordinates) ─────────────────────────────────────────
/**
 * The area labels of the design's illustrative map (Projects.dc.html `areas`), drawn with its roads; the pins are the
 * projects' `map_position`.
 */
export const PROJECT_MAP_AREAS: [string, number, number][] = [
  ['Bole', 62, 66],
  ['CMC', 80, 47],
  ['Ayat', 89, 14],
  ['Sarbet', 31, 77],
  ['Kazanchis', 45, 30],
  ['Lebu', 24, 95],
  ['Old Airport', 17, 42],
  ['Megenagna', 70, 19],
  ['Summit', 92, 56],
  ['Gerji', 77, 73],
];

/** The area select's order (Projects.dc.html's options); other areas after them, alphabetically. */
const AREA_ORDER = [
  'Bole',
  'CMC',
  'Ayat',
  'Sarbet',
  'Summit',
  'Megenagna',
  'Kazanchis',
  'Lebu',
  'Old Airport',
  'Gerji',
];

export function orderProjectAreas(names: string[]): string[] {
  const rank = (n: string) => {
    const i = AREA_ORDER.indexOf(n);
    return i < 0 ? AREA_ORDER.length : i;
  };
  return [...new Set(names)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// ── Delivery record ─────────────────────────────────────────────────────────────────────────────────────────────
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Jun 2025" → 2025 × 12 + 5; null when it is not a month and year. */
function monthIndex(label: string): number | null {
  const m = /^([a-z]{3})[a-z]*\.? (\d{4})$/i.exec(label.trim());
  const month = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1;
  return m && month >= 0 ? Number(m[2]) * 12 + month : null;
}

/** Handed over on or before the promised month; a record whose dates can't be read counts by its result text. */
export function handedOverOnTime(r: { promised: string; handedOver: string; result: string }): boolean {
  const promised = monthIndex(r.promised);
  const handed = monthIndex(r.handedOver);
  if (promised !== null && handed !== null) return handed <= promised;
  return !/late|delay/i.test(r.result);
}

// ── Countdown ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Whole days left until `iso`, rounded up, never negative (`launchDays`). */
export const daysUntil = (iso: string, now: number): number =>
  Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86_400_000));
