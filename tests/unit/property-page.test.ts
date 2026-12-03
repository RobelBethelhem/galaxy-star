// The property page's rules (src/lib/site/property-page.ts) against Property.dc.html's renderVals(): the price and
// monthly figures, the unit card and plan wording, floors, the type badges, and the related cards, which must give the
// design's three for GS-P-0142 from the design's own 18 listings (data/listings.json, as the seed stores them).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UnitCategory } from '@/lib/site/listing-text';
import {
  amenityIconFor,
  bedsFact,
  etbFull,
  etbMillions,
  floorText,
  monthlyEtb,
  planAria,
  priceFull,
  relatedFacts,
  relatedListings,
  typeStatus,
  unitCardLine,
  type RelatedCandidate,
} from '@/lib/site/property-page';
import { HOME_FEATURED, LISTING_UNITS, PUBLISHED_OVERRIDES } from '../../scripts/seed-mappings';

type JListing = {
  id: string;
  project: string;
  category: UnitCategory;
  area: string;
  status: 'available' | 'reserved' | 'sold';
  sortOrder: number;
  crm: { published: boolean };
};
const listings = (
  JSON.parse(readFileSync(join(import.meta.dirname, '../../docs/design-handoff/data/listings.json'), 'utf8')) as {
    listings: JListing[];
  }
).listings;

/** The published listings as the property page's query ranks them (seed: project, featured on Home, order). */
const candidates: RelatedCandidate[] = listings
  .filter((l) => l.crm.published || PUBLISHED_OVERRIDES.includes(l.id))
  .map((l) => ({
    id: l.id,
    projectId: LISTING_UNITS[l.id]!.project,
    name: l.project,
    area: l.area,
    category: l.category,
    status: l.status,
    featured: HOME_FEATURED.includes(l.id),
    order: l.sortOrder,
  }));
const byId = (id: string) => candidates.find((c) => c.id === id)!;

describe('prices (Property.dc.html fmt, u.monthly, x.short)', () => {
  it('words the design’s four Bole Sky units', () => {
    expect(etbFull(21_400_000)).toBe('ETB 21,400,000');
    expect(monthlyEtb(21_400_000)).toBe(624_167);
    expect(etbFull(monthlyEtb(16_200_000))).toBe('ETB 472,500');
    expect(etbFull(monthlyEtb(31_800_000))).toBe('ETB 927,500');
    expect(etbMillions(58_500_000)).toBe('58.5M');
    expect(unitCardLine({ m2: 168, price: 21_400_000 })).toBe('168 m² · ETB 21.4M');
    expect(unitCardLine({ m2: 95, price: null })).toBe('95 m² · Price on request');
    expect(priceFull({ price: null })).toBe('Price on request');
  });
});

describe('facts', () => {
  it('floors: "of" the project’s floors; a duplex spans two', () => {
    expect(floorText(12, '3 bed', 18)).toBe('12 of 18');
    expect(floorText(15, '4 bed duplex', 18)).toBe('15–16 of 18');
    expect(floorText(18, 'Penthouse', 18)).toBe('18 of 18');
    expect(floorText(null, '4 bed villa', 2)).toBeNull();
    expect(floorText(3, '3 bed', null)).toBe('3');
  });

  it('bedrooms: a number for homes, "Studio" and "Open plan" otherwise', () => {
    expect(bedsFact('apartment', 3)).toBe('3');
    expect(bedsFact('penthouse', 5)).toBe('5');
    expect(bedsFact('studio', 0)).toBe('Studio');
    expect(bedsFact('retail', 0)).toBe('Open plan');
  });

  it('a unit type is Available while any unit is, else Reserved, else Sold (units.status)', () => {
    expect(typeStatus({ available: 4, reserved: 0 })).toBe('available');
    expect(typeStatus({ available: 0, reserved: 1 })).toBe('reserved');
    expect(typeStatus({ available: 0, reserved: 0 })).toBe('sold');
  });

  it('describes the plan as the design does', () => {
    const plan = { label: 'Ground floor', floorPlanId: 'vg', m2: 216, rooms: [], drawing: null };
    expect(planAria({ name: '3 bed', m2: 168 }, { ...plan, label: '3 bed', m2: 138 }, false)).toBe(
      'Indicative floor plan of the 3 bed unit, 168 square metres',
    );
    expect(planAria({ name: '4 bed villa', m2: 320 }, plan, true)).toBe(
      'Indicative floor plan of the 4 bed villa unit, ground floor, 216 square metres',
    );
  });

  it('picks the design’s icons for amenity names, a tick otherwise', () => {
    expect(
      ['Security', 'Backup power', 'Lifts', 'Underground parking', 'Gym', 'Rooftop terrace', 'Play area'].map(
        amenityIconFor,
      ),
    ).toEqual(['shield', 'bolt', 'lift', 'parking', 'gym', 'sun', 'person']);
    expect(amenityIconFor('Private pool')).toBe('check');
  });
});

describe('related properties & projects', () => {
  it('gives the design’s three for GS-P-0142, in its order', () => {
    expect(relatedListings(byId('GS-P-0142'), candidates).map((l) => l.id)).toEqual([
      'GS-P-0151', // Bole Sky Penthouse: same area
      'GS-P-0207', // Sarbet Heights: same type, featured
      'GS-P-0301', // CMC Garden Villas: featured (reserved: "Join the waitlist")
    ]);
  });

  it('never shows the page’s own property, a sold home, two of one property, or another use', () => {
    for (const current of candidates) {
      const related = relatedListings(current, candidates);
      expect(related.length).toBeLessThanOrEqual(3);
      expect(related.every((l) => l.status !== 'sold')).toBe(true);
      expect(related.some((l) => l.projectId === current.projectId && l.name === current.name)).toBe(false);
      expect(new Set(related.map((l) => `${l.projectId}|${l.name}`)).size).toBe(related.length);
      const commercial = (c: UnitCategory) => c === 'office' || c === 'retail';
      expect(related.every((l) => commercial(l.category) === commercial(current.category))).toBe(true);
    }
  });

  it('words a card as the design does', () => {
    expect(relatedFacts('penthouse', 5, 296, 'Off-plan · Q1 2027')).toBe('5 bed · 296 m² · Off-plan Q1 2027');
    expect(relatedFacts('villa', 4, 320, 'Ready to move')).toBe('4 bed · 320 m² · Ready to move');
  });
});
