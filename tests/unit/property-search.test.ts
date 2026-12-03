// The Properties search logic (src/lib/site/property-search.ts, property-query.ts) reproduces Properties.dc.html's
// renderVals() on the design's own 18 listings (data/listings.json, the records the seed stores): matching, the tab
// counts, the order, the wording of cards and the compare table, the chips, and the URL ⇄ state round trip.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeOf } from '@/lib/site/geo';
import type { UnitCategory } from '@/lib/site/listing-text';
import {
  DEFAULT_FILTERS,
  parsePropertyFilters,
  propertiesQuery,
  propertyFiltersQuery,
  toSearchParams,
  type PropertyFilters,
} from '@/lib/site/property-query';
import {
  compareRows,
  criteriaText,
  filterChips,
  matches,
  monthlyText,
  moreFiltersCount,
  orderAreas,
  priceLabel,
  resultsSummary,
  searchListings,
  TYPE_TABS,
  viewingDays,
  type SearchListing,
} from '@/lib/site/property-search';
import { slugify } from '@/lib/slug';
import type { UnitStatus } from '@/server/db/schema/_shared';

type JListing = {
  id: string;
  title: string;
  project: string;
  category: UnitCategory;
  typeLabel: string;
  area: string;
  priceEtbMillions: number;
  bedrooms: number;
  bathrooms: number;
  sizeM2: number;
  status: UnitStatus;
  readyToMove: boolean;
  completion: string;
  paymentPlanAvailable: boolean;
  amenities: string[];
  map: { xPercent: number; yPercent: number };
  sortOrder: number;
  description: string;
};
const json = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', 'listings.json'), 'utf8'),
) as { listings: JListing[] };

/** The design's listings as the server query returns them (price in whole ETB, as units.price_etb). */
const LISTINGS: SearchListing[] = json.listings.map((l) => ({
  id: l.id,
  name: l.project,
  unitName: l.title,
  category: l.category,
  type: l.typeLabel,
  area: l.area,
  areaSlug: slugify(l.area),
  price: Math.round(l.priceEtbMillions * 1_000_000),
  beds: l.bedrooms,
  baths: l.bathrooms,
  m2: l.sizeM2,
  status: l.status,
  ready: l.readyToMove,
  completion: l.completion,
  plan: l.paymentPlanAvailable,
  amenities: l.amenities,
  image: null,
  objectPosition: 'center',
  gallery: [],
  map: placeOf({ lat: null, lng: null, area: l.area }),
  order: l.sortOrder,
  description: l.description,
  allowCompare: true,
  plans: '',
  planIndex: 0,
}));
const byId = (id: string) => LISTINGS.find((l) => l.id === id)!;
const NO_SAVED = { saved: {}, savedOnly: false };
const f = (patch: Partial<PropertyFilters> = {}): PropertyFilters => ({ ...DEFAULT_FILTERS, ...patch });
const ids = (list: SearchListing[]) => list.map((l) => l.id);

describe('Properties search', () => {
  it('shows the 17 homes for sale, newest first, as the design does', () => {
    const res = searchListings(LISTINGS, f(), NO_SAVED);
    expect(res).toHaveLength(17);
    expect(ids(res).slice(0, 9)).toEqual([
      'GS-P-0701',
      'GS-P-0151',
      'GS-P-0207',
      'GS-P-0142',
      'GS-P-0208',
      'GS-P-0143',
      'GS-P-0209',
      'GS-P-0150',
      'GS-P-0302',
    ]);
    expect(resultsSummary(res.length, 'all')).toBe('17 homes match');
  });

  it('counts each category tab with the other filters (cats[].n)', () => {
    const counts = (filters: PropertyFilters) =>
      TYPE_TABS.map(
        ([key]) =>
          LISTINGS.filter((l) => (key === 'all' || l.category === key) && matches(l, filters, NO_SAVED, true)).length,
      );
    expect(counts(f())).toEqual([17, 7, 3, 2, 1, 1, 2, 1]);
    expect(counts(f({ type: 'villa', area: 'cmc' }))).toEqual([3, 0, 2, 1, 0, 0, 0, 0]);
    expect(counts(f({ sold: true }))).toEqual([18, 8, 3, 2, 1, 1, 2, 1]);
  });

  it('applies every filter as renderVals() match() does', () => {
    const search = (patch: Partial<PropertyFilters>) => ids(searchListings(LISTINGS, f(patch), NO_SAVED));
    expect(search({ type: 'villa' })).toEqual(['GS-P-0701', 'GS-P-0302', 'GS-P-0301']);
    expect(search({ area: 'old-airport' })).toEqual(['GS-P-0801']);
    expect(search({ q: '  gs-p-0142 ' })).toEqual(['GS-P-0142']);
    expect(search({ q: 'duplex' })).toEqual(['GS-P-0150']);
    expect(search({ beds: 0 })).toEqual(['GS-P-0209']); // studio: offices and shops have 0 beds but never match
    expect(search({ beds: 5 })).toEqual(['GS-P-0701', 'GS-P-0151', 'GS-P-0302']);
    expect(search({ min: 50 })).toEqual(['GS-P-0701', 'GS-P-0151', 'GS-P-0302', 'GS-P-0501']);
    expect(search({ min: 10, max: 15 })).toEqual(['GS-P-0207', 'GS-P-0402']);
    expect(search({ completion: 'off-plan', baths: 3 })).toEqual(['GS-P-0701', 'GS-P-0151', 'GS-P-0310']);
    expect(search({ amenities: ['Pool', 'Gym'] })).toEqual(['GS-P-0151']);
    expect(search({ plan: true, type: 'office' })).toEqual(['GS-P-0502']);
    expect(search({ commercial: true })).toEqual(['GS-P-0501', 'GS-P-0502', 'GS-P-0601']);
    expect(search({ q: 'Gondar' })).toEqual([]);
    const saved = searchListings(LISTINGS, f(), { saved: { 'GS-P-0302': true, 'GS-P-0143': false }, savedOnly: true });
    expect(ids(saved)).toEqual(['GS-P-0302']);
  });

  it('sorts by price and size, the same way as the design', () => {
    const sorted = (sort: PropertyFilters['sort']) => ids(searchListings(LISTINGS, f({ sort }), NO_SAVED));
    expect(sorted('price-asc').slice(0, 3)).toEqual(['GS-P-0209', 'GS-P-0208', 'GS-P-0402']);
    expect(sorted('price-desc').slice(0, 3)).toEqual(['GS-P-0501', 'GS-P-0302', 'GS-P-0151']);
    expect(sorted('size').slice(0, 2)).toEqual(['GS-P-0302', 'GS-P-0501']);
  });

  it('words prices and the 24-month plan as the cards show them', () => {
    expect(priceLabel(byId('GS-P-0142'))).toBe('ETB 21.4M');
    expect(monthlyText(byId('GS-P-0142'))).toBe('From ETB 624K / month');
    // The design rounds in millions: 31.8 × 0.7 / 24 = 0.92749… → 927K (not 928K).
    expect(monthlyText(byId('GS-P-0150'))).toBe('From ETB 927K / month');
    expect(monthlyText(byId('GS-P-0151'))).toBe('From ETB 1.7M / month');
    expect(monthlyText(byId('GS-P-0501'))).toBe('Cash or bank finance');
    expect(monthlyText(byId('GS-P-0401'))).toBe('Sold');
    expect(priceLabel({ ...byId('GS-P-0142'), price: null })).toBe('Price on request');
  });

  it('builds the chips, the criteria line and the "More filters" count', () => {
    const filters = f({ type: 'apartment', area: 'bole', min: 10, max: 30, beds: 2, sold: true, amenities: ['Gym'] });
    const chips = filterChips(filters, { savedOnly: true }, () => 'Bole');
    expect(chips.map((c) => c.label)).toEqual([
      'Apartments',
      'Bole',
      'ETB 10M – 30M',
      '2+ beds',
      'Gym',
      'Including sold',
      'Saved homes',
    ]);
    expect(criteriaText(chips)).toBe(
      'Apartments · Bole · ETB 10M – 30M · 2+ beds · Gym · Including sold · Saved homes',
    );
    expect(criteriaText([])).toBe('All homes, all areas');
    expect(moreFiltersCount(filters)).toBe(2);
    expect(filterChips(f({ max: 20 }), NO_SAVED, (s) => s)[0]!.label).toBe('Up to ETB 20M');
  });

  it('compares homes with ★ on the best value of each row (cmpRows)', () => {
    const rows = compareRows([byId('GS-P-0701'), byId('GS-P-0151'), byId('GS-P-0207')]);
    const row = (label: string) => rows.find((r) => r.label === label)!;
    expect(rows.map((r) => r.label)).toEqual([
      'Price',
      'Price per m²',
      'Monthly',
      'Type',
      'Bedrooms',
      'Bathrooms',
      'Size',
      'Location',
      'Completion',
      'Payment plan',
      'Amenities',
    ]);
    expect(row('Price').cells.map((c) => [c.value, c.best])).toEqual([
      ['ETB 54.0M', false],
      ['ETB 58.5M', false],
      ['ETB 12.9M', true],
    ]);
    expect(row('Price per m²').cells.map((c) => c.value)).toEqual(['ETB 142K', 'ETB 198K', 'ETB 115K']);
    expect(row('Bedrooms').cells.map((c) => c.best)).toEqual([true, true, false]);
    expect(row('Size').cells.map((c) => c.best)).toEqual([true, false, false]);
    expect(row('Monthly').cells.some((c) => c.best)).toBe(false);
    // A sold home never wins on price.
    const withSold = compareRows([byId('GS-P-0401'), byId('GS-P-0402')]);
    expect(withSold[0]!.cells.map((c) => c.best)).toEqual([false, false]);
  });

  it('offers six viewing days from today in Addis Ababa', () => {
    const days = viewingDays(new Date('2026-11-02T09:00:00Z'));
    expect(days.map((d) => `${d.dow} ${d.date}`)).toEqual([
      'Mon 2 Nov',
      'Tue 3 Nov',
      'Wed 4 Nov',
      'Thu 5 Nov',
      'Fri 6 Nov',
      'Sat 7 Nov',
    ]);
    expect(days[1]!.iso).toBe('2026-11-03');
    // 22:30 UTC is already the next day in Addis Ababa (UTC+3).
    expect(viewingDays(new Date('2026-11-02T22:30:00Z'))[0]!.iso).toBe('2026-11-03');
  });

  it('orders areas as the design (its map labels), others after', () => {
    expect(orderAreas(['Lebu', 'Megenagna', 'Bole', 'Old Airport', 'CMC', 'Bole'])).toEqual([
      'Bole',
      'CMC',
      'Lebu',
      'Old Airport',
      'Megenagna',
    ]);
  });
});

describe('Properties URL query', () => {
  it('round-trips every filter, the sort and the view', () => {
    const state = f({
      type: 'townhouse',
      area: 'old-airport',
      q: 'garden view',
      min: 5,
      max: 30,
      beds: 0,
      baths: 2,
      size: 150,
      completion: 'off-plan',
      plan: true,
      amenities: ['Backup power', 'Pool'],
      sold: true,
      commercial: true,
      sort: 'price-desc',
      view: 'map',
    });
    const query = propertyFiltersQuery(state);
    expect(query).toBe(
      'type=townhouse&area=old-airport&q=garden+view&min=5&max=30&beds=studio&baths=2&size=150&completion=off-plan' +
        '&plan=1&amenities=backup-power%2Cpool&sold=1&purpose=commercial&sort=price-desc&view=map',
    );
    expect(parsePropertyFilters(new URLSearchParams(query))).toEqual(state);
    expect(propertyFiltersQuery(DEFAULT_FILTERS)).toBe('');
  });

  it("reads Home's search console links and the menu's", () => {
    const home = propertiesQuery({
      purpose: 'investment',
      area: 'old-airport',
      type: 'villa',
      beds: 3,
      min: 10,
      max: 20,
    });
    expect(parsePropertyFilters(new URLSearchParams(home.slice(1)))).toEqual(
      f({ area: 'old-airport', type: 'villa', beds: 3, min: 10, max: 20 }),
    );
    expect(parsePropertyFilters(new URLSearchParams('type=villa'))).toEqual(f({ type: 'villa' }));
    expect(parsePropertyFilters(toSearchParams({ area: 'Bole', beds: ['2', '4'] }))).toEqual(
      f({ area: 'bole', beds: 2 }),
    );
  });

  it('ignores unknown and invalid values', () => {
    expect(
      parsePropertyFilters(
        new URLSearchParams('type=castle&beds=9&baths=-1&min=abc&size=0&completion=soon&amenities=moat&sort=x&view=3d'),
      ),
    ).toEqual(DEFAULT_FILTERS);
  });
});
