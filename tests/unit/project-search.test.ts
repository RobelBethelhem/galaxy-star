// The Projects list logic (src/lib/site/project-search.ts, project-query.ts) reproduces Projects.dc.html's
// renderVals() on the design's own 13 projects (data/projects.json, the records the seed stores, with the availability
// the seeded units give): matching, the status-tab counts, the order, the wording of cards and the compare table, the
// chips, the hero figures' inputs, and the URL ⇄ state round trip (including the menu's links).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { destinationToHref } from '@/lib/destinations';
import { placeOf } from '@/lib/site/geo';
import type { UnitCategory } from '@/lib/site/listing-text';
import {
  DEFAULT_PROJECT_FILTERS,
  parseProjectFilters,
  projectFiltersQuery,
  type ProjectFilters,
} from '@/lib/site/project-query';
import {
  availableUnits,
  bestColumn,
  daysUntil,
  fromText,
  noneLeftText,
  handedOverOnTime,
  matchesProject,
  moreProjectFiltersCount,
  orderProjectAreas,
  progressRow,
  projectChips,
  projectCompareRows,
  projectCriteriaText,
  projectCtaText,
  projectsSummary,
  searchProjects,
  STATUS_TABS,
  totalUnits,
  unitKeyOf,
  unitsLeftText,
  unitTypesPhrase,
  type ProjectSummary,
} from '@/lib/site/project-search';
import { slugify } from '@/lib/slug';
import type { ProjectStatus, ProjectType } from '@/server/db/schema/_shared';

type JProject = {
  id: string;
  name: string;
  area: string;
  type: ProjectType;
  status: ProjectStatus;
  progressPercent: number;
  handover: string;
  handoverSortKey: number;
  tagline: string;
  amenities: string[];
  parking: string;
  map: { xPercent: number; yPercent: number; pinLabel: string };
  sortOrder: number;
  unitTypes: { label: string; fromPriceEtbMillions: number; totalUnits: number; availableUnits: number }[];
  paymentPlan: ProjectSummary['plan'];
  deliveryRecord: { promised: string; handedOver: string; result: string } | null;
};
const json = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', 'projects.json'), 'utf8'),
) as { projects: JProject[] };

/** The unit type's category and bedrooms, as the seed stores them (scripts/seed.ts `categoryFor`). */
function unitOf(projectType: ProjectType, label: string): { category: UnitCategory; bedrooms: number | null } {
  const beds = /(\d+) bed/i.exec(label)?.[1];
  const bedrooms = beds ? Number(beds) : null;
  if (/^studio/i.test(label)) return { category: 'studio', bedrooms: 0 };
  if (/office/i.test(label)) return { category: 'office', bedrooms: 0 };
  if (/retail|shop/i.test(label)) return { category: 'retail', bedrooms: 0 };
  if (/penthouse/i.test(label)) return { category: 'penthouse', bedrooms };
  if (projectType === 'villas') return { category: 'villa', bedrooms };
  if (projectType === 'townhouses') return { category: 'townhouse', bedrooms };
  return { category: 'apartment', bedrooms };
}

/** The design's projects as the server query returns them (the cheapest available unit at the type's price). */
const PROJECTS: ProjectSummary[] = json.projects.map((p) => ({
  id: p.id,
  slug: slugify(p.name),
  name: p.name,
  area: p.area,
  areaSlug: slugify(p.area),
  type: p.type,
  status: p.status,
  progress: p.progressPercent,
  handover: p.handover,
  handoverSort: p.handoverSortKey,
  tagline: p.tagline,
  image: null,
  map: { ...placeOf({ lat: null, lng: null, area: p.area })!, label: p.map.pinLabel },
  order: p.sortOrder,
  unitTypes: p.unitTypes.map((u) => ({
    label: u.label,
    ...unitOf(p.type, u.label),
    total: u.totalUnits,
    available: u.availableUnits,
    // The design's data has no reservations: what is not available is sold.
    sold: u.totalUnits - u.availableUnits,
    fromPriceEtb: u.availableUnits && u.fromPriceEtbMillions ? Math.round(u.fromPriceEtbMillions * 1e6) : null,
  })),
  plan: p.paymentPlan,
  parking: p.parking,
  amenities: p.amenities,
  launchAt: p.id === 'summit' ? '2027-01-20T00:00:00.000Z' : null,
}));
const byId = (id: string) => PROJECTS.find((p) => p.id === id)!;

const NONE = { saved: {}, savedOnly: false };
const filters = (patch: Partial<ProjectFilters>): ProjectFilters => ({ ...DEFAULT_PROJECT_FILTERS, ...patch });
const ids = (patch: Partial<ProjectFilters>, ctx = NONE) =>
  searchProjects(PROJECTS, filters(patch), ctx).map((p) => p.id);

describe('Projects list', () => {
  it('shows the 13 projects in the featured order', () => {
    expect(ids({})).toEqual([
      'summit',
      'sarbet',
      'plaza',
      'cmctown',
      'lebu',
      'bole',
      'cmcvilla',
      'ayattown',
      'oldair',
      'kaz',
      'ayat',
      'gerji',
      'atlas',
    ]);
    expect(projectsSummary(13, 'all')).toBe('13 projects');
    expect(projectsSummary(1, 'coming_soon')).toBe('1 project · Coming soon');
  });

  it('counts each status tab with the other filters (stTabs[].n)', () => {
    const counts = (f: ProjectFilters) =>
      STATUS_TABS.map(
        ([k]) => PROJECTS.filter((p) => (k === 'all' || p.status === k) && matchesProject(p, f, NONE, true)).length,
      );
    expect(counts(filters({}))).toEqual([13, 4, 6, 1, 2]);
    expect(counts(filters({ status: 'ready_to_move', type: 'apartments' }))).toEqual([7, 1, 3, 1, 2]);
  });

  it('applies every filter as renderVals() match() does', () => {
    expect(ids({ status: 'under_construction' })).toEqual(['sarbet', 'plaza', 'cmctown', 'lebu']);
    expect(ids({ type: 'villas' })).toEqual(['lebu', 'cmcvilla']);
    expect(ids({ area: 'cmc' })).toEqual(['cmctown', 'cmcvilla']);
    expect(ids({ area: 'old-airport' })).toEqual(['oldair']);
    expect(ids({ handover: 'ready' })).toEqual(['bole', 'cmcvilla', 'ayattown', 'oldair', 'kaz', 'ayat']);
    expect(ids({ handover: '2027' })).toEqual(['sarbet', 'cmctown', 'lebu']);
    expect(ids({ handover: '2028' })).toEqual(['summit', 'plaza']);
    // The starting price is the cheapest *available* unit: sold-out projects never match a price.
    expect(ids({ max: 10 })).toEqual(['summit', 'sarbet', 'plaza']);
    expect(ids({ units: ['studio'] })).toEqual(['sarbet']);
    expect(ids({ units: ['office', 'retail'] })).toEqual(['plaza', 'bole', 'kaz']);
    expect(ids({ units: ['4-bed'] })).toEqual(['lebu', 'bole', 'cmcvilla', 'ayattown', 'atlas']);
    expect(ids({ pay: true })).toEqual(['summit', 'sarbet', 'plaza', 'cmctown', 'lebu']);
    expect(ids({ available: true })).toHaveLength(11);
    expect(ids({ available: true })).not.toContain('gerji');
    expect(ids({}, { saved: { lebu: true, kaz: false }, savedOnly: true })).toEqual(['lebu']);
    expect(ids({ type: 'commercial', area: 'bole' })).toEqual([]);
  });

  it('sorts by handover, starting price and units available, as the design does', () => {
    expect(ids({ sort: 'handover' })).toEqual([
      'bole',
      'cmcvilla',
      'ayattown',
      'oldair',
      'kaz',
      'ayat',
      'gerji',
      'atlas',
      'cmctown',
      'sarbet',
      'lebu',
      'plaza',
      'summit',
    ]);
    expect(ids({ sort: 'price' })).toEqual([
      'sarbet',
      'summit',
      'plaza',
      'ayat',
      'oldair',
      'bole',
      'kaz',
      'ayattown',
      'cmctown',
      'lebu',
      'cmcvilla',
      'gerji',
      'atlas',
    ]);
    expect(ids({ sort: 'available' }).slice(0, 4)).toEqual(['summit', 'plaza', 'sarbet', 'lebu']);
  });

  it('words the cards as the design does', () => {
    const sarbet = byId('sarbet');
    expect([fromText(sarbet), unitsLeftText(sarbet), progressRow(sarbet)]).toEqual([
      'ETB 5.9M',
      '38 of 96',
      { label: 'Construction progress', value: '48%' },
    ]);
    expect(progressRow(byId('summit'))).toEqual({ label: 'Registrations open', value: 'Launch Jan 2027' });
    expect(progressRow(byId('bole'))).toEqual({ label: 'Completed & handed over', value: 'Jun 2025' });
    // CMC Garden Villas: the 4 bed villas are gone, so it starts at the 5 bed villa.
    expect(fromText(byId('cmcvilla'))).toBe('ETB 62.0M');
    expect([fromText(byId('gerji')), unitsLeftText(byId('gerji'))]).toEqual(['Sold out', 'Sold out']);
    // Nothing available but the last units only reserved: not sold out (a reservation can be released).
    const bole = byId('bole');
    const held = {
      ...bole,
      unitTypes: bole.unitTypes.map((u) => ({ ...u, available: 0, sold: u.total - 1, fromPriceEtb: null })),
    };
    expect(fromText(held)).toBe('No units left');
    expect(fromText({ ...held, unitTypes: held.unitTypes.map((u) => ({ ...u, sold: u.total })) })).toBe('Sold out');
    // A project staff marked Sold out says so whatever its units.
    expect(fromText({ ...held, status: 'sold_out' })).toBe('Sold out');
    expect(noneLeftText({ total: 0, sold: 0 })).toBe('No units left');
    expect(['summit', 'sarbet', 'gerji'].map((id) => projectCtaText(byId(id)))).toEqual([
      'Join launch list',
      'Register interest',
      'Similar projects',
    ]);
    expect(unitTypesPhrase(byId('summit').unitTypes)).toBe('1, 2 and 3 bed');
    expect(unitTypesPhrase(byId('sarbet').unitTypes)).toBe('Studio, 1 bed and 2 bed');
    expect(unitTypesPhrase(byId('lebu').unitTypes)).toBe('5 bed villa');
  });

  it('groups unit types as the design’s ucat() does', () => {
    const keys = (id: string) => byId(id).unitTypes.map(unitKeyOf);
    expect(keys('sarbet')).toEqual(['studio', '1-bed', '2-bed']);
    expect(keys('bole')).toEqual(['2-bed', '3-bed', '4-bed', '4-bed', 'retail']);
    expect(keys('cmctown')).toEqual(['3-bed']);
    expect(keys('kaz')).toEqual(['office', 'office']);
  });

  it('computes the hero figures’ inputs: 8 delivered, 532 homes, 8 of 8 on time', () => {
    const delivered = PROJECTS.filter((p) => p.status === 'ready_to_move' || p.status === 'sold_out');
    expect(delivered).toHaveLength(8);
    expect(delivered.filter((p) => p.type !== 'commercial').reduce((a, p) => a + totalUnits(p), 0)).toBe(532);
    expect(PROJECTS.filter((p) => p.status === 'under_construction')).toHaveLength(4);
    const records = json.projects.flatMap((p) => (p.deliveryRecord ? [p.deliveryRecord] : []));
    expect(records.filter(handedOverOnTime)).toHaveLength(8);
    expect(handedOverOnTime({ promised: 'Jun 2025', handedOver: 'Aug 2025', result: '2 months late' })).toBe(false);
    expect(handedOverOnTime({ promised: 'Q2 2025', handedOver: 'June', result: 'On time' })).toBe(true);
    expect(availableUnits(byId('summit'))).toBe(160);
  });

  it('builds the chips, the criteria line and the "More filters" count', () => {
    const f = filters({
      status: 'under_construction',
      area: 'cmc',
      type: 'townhouses',
      handover: '2028',
      max: 30,
      units: ['3-bed', 'office'],
      pay: true,
      available: true,
    });
    const chips = projectChips(f, { savedOnly: true }, (slug) => (slug === 'cmc' ? 'CMC' : slug));
    expect(chips.map((c) => c.label)).toEqual([
      'Under construction',
      'CMC',
      'Townhouses',
      'Handover 2028+',
      'From under ETB 30M',
      '3 bed',
      'Office',
      'Pay during construction',
      'Has units available',
      'Saved projects',
    ]);
    expect(chips.find((c) => c.label === '3 bed')!.clear).toEqual({ units: ['office'] });
    expect(projectCriteriaText(chips.slice(0, 2))).toBe('Under construction · CMC');
    expect(projectCriteriaText([])).toBe('All projects, all areas');
    expect(moreProjectFiltersCount(f)).toBe(4);
  });

  it('compares projects with ★ on the best value of a row (cmpRows)', () => {
    const rows = projectCompareRows([byId('sarbet'), byId('plaza'), byId('bole')], 2026);
    const row = (label: string) => rows.find((r) => r.label === label)!;
    expect(rows.map((r) => r.label)).toEqual([
      'Location',
      'Type',
      'Starting price',
      'Handover',
      'Progress',
      'Units left',
      'Unit types',
      'Payment plan',
      'Parking',
      'Highlights',
    ]);
    const best = (label: string) => row(label).cells.findIndex((c) => c.best);
    expect(row('Starting price').cells.map((c) => c.value)).toEqual(['ETB 5.9M', 'ETB 9.8M', 'ETB 16.2M']);
    expect(best('Starting price')).toBe(0);
    expect(row('Handover').cells.map((c) => c.value)).toEqual(['Q3 2027', 'Q2 2028', 'Ready · Jun 2025']);
    expect(best('Handover')).toBe(2);
    expect(best('Units left')).toBe(1);
    expect(row('Payment plan').cells.map((c) => c.value)).toEqual([
      '30 / 50 / 20',
      '20 / 60 / 20',
      '50% down + 12 months',
    ]);
    expect(row('Highlights').cells[0]!.value).toBe('Lift, Rooftop terrace, Co-working lounge, Parking');
    // Fewer than two values to compare: no star; a tie: the first.
    expect(bestColumn([0, 12], true)).toBe(-1);
    expect(bestColumn([5, 5], true)).toBe(0);
  });

  it('orders the areas as the design’s select, others after', () => {
    expect(orderProjectAreas(['Gerji', 'Bole', 'Megenagna', 'Adama', 'CMC'])).toEqual([
      'Bole',
      'CMC',
      'Megenagna',
      'Gerji',
      'Adama',
    ]);
  });

  it('counts the days to the launch, rounded up (launchDays)', () => {
    const launch = '2027-01-20T00:00:00.000Z';
    expect(daysUntil(launch, Date.parse('2026-11-02T09:00:00Z'))).toBe(79);
    expect(daysUntil(launch, Date.parse('2027-01-19T23:00:00Z'))).toBe(1);
    expect(daysUntil(launch, Date.parse('2027-02-01T00:00:00Z'))).toBe(0);
  });
});

describe('Projects URL query', () => {
  it('round-trips every filter, the sort and the view', () => {
    const full: ProjectFilters = {
      status: 'under_construction',
      area: 'old-airport',
      type: 'villas',
      handover: '2028',
      max: 20,
      units: ['studio', '2-bed'],
      pay: true,
      available: true,
      sort: 'price',
      view: 'map',
    };
    const qs = projectFiltersQuery(full);
    expect(decodeURIComponent(qs)).toBe(
      'status=under-construction&area=old-airport&type=villas&handover=2028&max=20&units=studio,2-bed&pay=1&available=1&sort=price&view=map',
    );
    expect(parseProjectFilters(new URLSearchParams(qs))).toEqual(full);
    expect(projectFiltersQuery(DEFAULT_PROJECT_FILTERS)).toBe('');
    expect(parseProjectFilters(new URLSearchParams(''))).toEqual(DEFAULT_PROJECT_FILTERS);
    // Unit types are kept in the design's order whatever the URL's.
    expect(parseProjectFilters(new URLSearchParams('units=retail,1-bed')).units).toEqual(['1-bed', 'retail']);
  });

  it('reads the menu’s destination links (HANDOFF §6)', () => {
    const lookups = { projectSlug: (id: string) => byId(id)?.slug, articleSlug: () => undefined };
    const parse = (code: string) => {
      const href = destinationToHref(code, lookups);
      return parseProjectFilters(new URL(href, 'http://x').searchParams);
    };
    expect(parse('projs|s-uc')).toEqual(filters({ status: 'under_construction' }));
    expect(parse('projs|s-rd')).toEqual(filters({ status: 'ready_to_move' }));
    expect(parse('projs|s-cs')).toEqual(filters({ status: 'coming_soon' }));
    expect(parse('projs|s-so')).toEqual(filters({ status: 'sold_out' }));
    expect(parse('projs|t-villas')).toEqual(filters({ type: 'villas' }));
    expect(parse('projs|a-CMC')).toEqual(filters({ area: 'cmc' }));
    expect(destinationToHref('projs|p-sarbet', lookups)).toBe('/projects/sarbet-heights');
    expect(destinationToHref('projs|record', lookups)).toBe('/projects#record');
  });

  it('ignores unknown and invalid values', () => {
    expect(
      parseProjectFilters(
        new URLSearchParams('status=uc&type=villa&handover=2030&max=-4&units=5-bed&pay=yes&sort=name&view=table'),
      ),
    ).toEqual(DEFAULT_PROJECT_FILTERS);
    // Grid (the default), List (the Properties page's, an addition) and Map.
    expect(['grid', 'list', 'map', ''].map((v) => parseProjectFilters(new URLSearchParams(`view=${v}`)).view)).toEqual([
      'grid',
      'list',
      'map',
      'grid',
    ]);
    expect(parseProjectFilters(new URLSearchParams('area=Old Airport')).area).toBe('old-airport');
  });
});
