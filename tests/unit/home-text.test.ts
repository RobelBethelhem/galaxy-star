// Home's wording rules reproduce Main.dc.html's sample cards from the seeded data (listing → unit type → project),
// the search console builds the Properties query, and the design-CSS loader keeps both backdrop-filter declarations.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bathsText,
  bedsText,
  completionOf,
  homePlanText,
  homeTag,
  priceMillions,
  typeText,
  type UnitCategory,
} from '@/lib/site/listing-text';
import { propertiesQuery } from '@/lib/site/property-query';
import type { ProjectStatus, UnitStatus } from '@/server/db/schema/_shared';

type Sample = {
  category: UnitCategory;
  unitType: string;
  beds: number;
  baths: number;
  price: number;
  status: UnitStatus;
  project: [ProjectStatus, string, number | null];
  listingHandover?: string;
};
/** The six homes as the seed stores them (seed-mappings LISTING_UNITS, data/projects.json). */
const SAMPLES: Record<string, Sample> = {
  'GS-P-0142': {
    category: 'apartment',
    unitType: '3 bed',
    beds: 3,
    baths: 2,
    price: 21_400_000,
    status: 'available',
    project: ['ready_to_move', 'Jun 2025', 50],
  },
  'GS-P-0301': {
    category: 'villa',
    unitType: '4 bed villa',
    beds: 4,
    baths: 4,
    price: 48_000_000,
    status: 'reserved',
    project: ['ready_to_move', 'Mar 2025', 50],
  },
  'GS-P-0207': {
    category: 'apartment',
    unitType: '2 bed',
    beds: 2,
    baths: 2,
    price: 12_900_000,
    status: 'available',
    project: ['under_construction', 'Q3 2027', 30],
  },
  'GS-P-0501': {
    category: 'office',
    unitType: 'Office floor',
    beds: 0,
    baths: 2,
    price: 65_000_000,
    status: 'available',
    project: ['ready_to_move', 'Nov 2024', 40],
  },
  'GS-P-0401': {
    category: 'apartment',
    unitType: '3 bed',
    beds: 3,
    baths: 2,
    price: 14_600_000,
    status: 'sold',
    project: ['ready_to_move', 'Apr 2024', 50],
  },
  'GS-P-0151': {
    category: 'penthouse',
    unitType: 'Penthouse',
    beds: 5,
    baths: 5,
    price: 58_500_000,
    status: 'available',
    project: ['ready_to_move', 'Jun 2025', 50],
    listingHandover: 'Q1 2027',
  },
};

/** Main.dc.html `homes`: type, beds, baths, price, tag, plan. */
const DESIGN: Record<string, [string, string, string, string, string, string]> = {
  'GS-P-0142': ['Apartment', '3 bed', '2 bath', '21.4M', 'Ready to move', 'Payment plan available'],
  'GS-P-0301': ['Villa', '4 bed', '4 bath', '48.0M', 'Ready to move', 'Reserved'],
  'GS-P-0207': ['Apartment', '2 bed', '2 bath', '12.9M', 'Off-plan · Q3 2027', 'From 30% down'],
  'GS-P-0501': ['Office floor', 'Open plan', '2 WC', '65.0M', 'Commercial', 'Lease or buy'],
  'GS-P-0401': ['Apartment', '3 bed', '2 bath', '14.6M', 'Ready to move', 'Sold'],
  // The design's sample says "From 40% down"; Bole Sky's payment plan is 50 % down (docs/qa/home/README.md).
  'GS-P-0151': ['Penthouse', '5 bed', '5 bath', '58.5M', 'Off-plan · Q1 2027', 'From 50% down'],
};

describe('Home card wording', () => {
  for (const [id, s] of Object.entries(SAMPLES)) {
    it(`${id} reads as the design's card`, () => {
      const completion = completionOf(s.project[0], s.project[1], s.listingHandover ?? null);
      expect([
        typeText(s.category, s.unitType),
        bedsText(s.category, s.beds),
        bathsText(s.category, s.baths),
        priceMillions(s.price),
        homeTag(s.category, completion),
        homePlanText(s.status, s.category, completion, s.project[2]),
      ]).toEqual(DESIGN[id]);
    });
  }

  it('words studios and homes without a payment plan', () => {
    expect(bedsText('studio', 0)).toBe('Studio');
    expect(homePlanText('available', 'apartment', { ready: true, label: 'Ready to move' }, null)).toBe(
      'Cash or bank finance',
    );
  });
});

describe('propertiesQuery', () => {
  it('puts only the chosen filters in the query, in a stable order', () => {
    expect(propertiesQuery({ purpose: 'residence' })).toBe('');
    expect(propertiesQuery({ area: 'bole', type: 'villa', beds: 3, min: 10, max: 20, purpose: 'investment' })).toBe(
      '?area=bole&type=villa&beds=3&min=10&max=20&purpose=investment',
    );
    expect(propertiesQuery({ beds: 0, min: 40, max: 0 })).toBe('?min=40');
  });
});

describe('design CSS loader (scripts/build/css-prefix-order-loader.cjs)', () => {
  const loader = createRequire(import.meta.url)('../../scripts/build/css-prefix-order-loader.cjs') as (
    s: string,
  ) => string;

  it('puts the -webkit- twin first when both declarations carry the same value', () => {
    expect(loader('.a{color:red;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}')).toBe(
      '.a{color:red;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}',
    );
    expect(loader('.b{backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(4px)}')).toBe(
      '.b{backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(4px)}',
    );
    expect(loader('.c{-webkit-mask:x;mask:x}')).toBe('.c{-webkit-mask:x;mask:x}');
  });

  it('reorders every such pair in gs-web.css and changes nothing else', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'styles', 'site', 'gs-web.css'), 'utf8');
    const out = loader(css);
    expect(out).toHaveLength(css.length);
    expect(out.match(/backdrop-filter:[^;{}]*;\s*-webkit-backdrop-filter/g)).toBeNull();
    expect(out.match(/-webkit-backdrop-filter:[^;{}]*;\s*backdrop-filter/g)).toHaveLength(12);
    const sorted = (s: string) => s.split(/[;{}]/).sort().join('\n');
    expect(sorted(out)).toBe(sorted(css));
  });
});
