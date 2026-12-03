// Website listings' pure parts: the URL state, the design's wording, the search result's words (shared with the
// property page's metadata), the readable address, and the upload checks that read a file's content.
import { describe, expect, it } from 'vitest';
import {
  bedsText,
  etbText,
  listingsHref,
  millions,
  parseListingsQuery,
  quarterOptions,
} from '../../src/lib/crm/listings';
import {
  clipText,
  listingIdFromSlug,
  listingPriceText,
  listingSeoDescription,
  listingSeoTitle,
  listingSlug,
} from '../../src/lib/site/listing-seo';
import { checkPlan, photoFormat, planKind } from '../../src/server/media/upload';

const file = (text: string) => ({ name: 'plan.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(text) });

describe('the URL', () => {
  it('reads and writes the type, the listing, the editor tab, the search, the page and "+ New listing"', () => {
    expect(
      parseListingsQuery({ type: 'villa', listing: 'gs-p-0301', tab: 'photos', q: ' CMC ', page: '2', new: '1' }),
    ).toEqual({ type: 'villa', listing: 'GS-P-0301', tab: 'photos', q: 'CMC', page: 2, add: true });
    expect(parseListingsQuery({ type: 'castle', listing: 'B-1204', tab: 'x', page: '-1' })).toEqual({
      type: 'all',
      listing: '',
      tab: 'details',
      q: '',
      page: 1,
      add: false,
    });
    expect(listingsHref()).toBe('/admin/listings');
    expect(listingsHref({ listing: 'GS-P-0142', tab: 'seo', type: 'apartment' })).toBe(
      '/admin/listings?type=apartment&listing=GS-P-0142&tab=seo',
    );
  });
});

describe('the design’s wording', () => {
  it('writes prices, beds and the completion quarters', () => {
    expect(millions(21_400_000)).toBe(21.4);
    expect(millions(48_000_000)).toBe(48);
    expect(millions(null)).toBeNull();
    expect(etbText(48)).toBe('48.0M');
    expect(etbText('21.45')).toBe('21.4M');
    expect(bedsText(3, 'apartment')).toBe('3 bed');
    expect(bedsText(0, 'studio')).toBe('Studio');
    expect(bedsText(null, 'office')).toBe('Open plan');
    expect(quarterOptions(new Date('2026-11-06T09:00:00Z'), 3)).toEqual([
      'Off-plan · Q4 2026',
      'Off-plan · Q1 2027',
      'Off-plan · Q2 2027',
    ]);
  });
});

describe('the search result and the readable address', () => {
  it('derives the title and description the property page and the CRM preview both show', () => {
    expect(listingPriceText(21_400_000, true)).toBe('21.4M');
    expect(listingPriceText(21_400_000, false)).toBe('Price on request');
    expect(listingSeoTitle({ unit: '3 bed apartment', area: 'Bole', priceText: '21.4M' })).toBe(
      '3 bed apartment in Bole · ETB 21.4M',
    );
    expect(listingSeoTitle({ unit: 'Studio', area: 'Sarbet', priceText: 'Price on request' })).toBe(
      'Studio in Sarbet · Price on request',
    );
    expect(listingSeoTitle({ seoTitle: ' Own title ', unit: 'x', area: 'y', priceText: '1.0M' })).toBe('Own title');
    expect(listingSeoDescription({ description: 'Short.' })).toBe('Short.');
    const long = 'word '.repeat(60);
    const clipped = listingSeoDescription({ description: long });
    expect(clipped.length).toBeLessThanOrEqual(160);
    expect(clipped.endsWith('…')).toBe(true);
    expect(clipText('a b c', 10)).toBe('a b c');
  });

  it('builds the slug from the title, the project and the ID’s digits, and reads the ID back from any slug', () => {
    expect(listingSlug('3 bed apartment', 'Bole Sky Residences', 'GS-P-0142')).toBe(
      '3-bed-apartment-bole-sky-residences-0142',
    );
    expect(listingSlug('Ground-floor shop!', 'Bole Sky Residences', 'GS-P-0601')).toBe(
      'ground-floor-shop-bole-sky-residences-0601',
    );
    expect(listingSlug('x'.repeat(300), 'P', 'GS-P-0802').length).toBeLessThanOrEqual(160);
    expect(listingIdFromSlug('3-bed-apartment-bole-sky-residences-0142')).toBe('GS-P-0142');
    expect(listingIdFromSlug('GS-P-0142')).toBe('GS-P-0142');
    expect(listingIdFromSlug('apartment')).toBeNull();
    expect(listingIdFromSlug('../etc-0142')).toBeNull();
  });
});

describe('upload checks by content', () => {
  it('knows a JPEG and a WebP by their first bytes, whatever the name', () => {
    expect(photoFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(photoFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toBe('webp');
    expect(photoFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(photoFormat(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
  });

  it('accepts a PDF or a clean SVG plan, and refuses scripts, handlers, outside links and entities', () => {
    expect(planKind({ name: 'x.svg', type: '', bytes: new TextEncoder().encode('%PDF-1.4\n') })).toBe('pdf');
    expect(planKind(file('<svg xmlns="http://www.w3.org/2000/svg"><rect/><use href="#a"/></svg>'))).toBe('svg');
    expect(planKind(file('<?xml version="1.0"?><!-- plan --><svg viewBox="0 0 1 1"></svg>'))).toBe('svg');
    expect(planKind(file('<svg><script>alert(1)</script></svg>'))).toBeNull();
    expect(planKind(file('<svg><rect onclick="x()"/></svg>'))).toBeNull();
    expect(planKind(file('<svg><a href="https://example.com">x</a></svg>'))).toBeNull();
    expect(planKind(file('<svg><a xlink:href="javascript:alert(1)">x</a></svg>'))).toBeNull();
    expect(planKind(file('<!DOCTYPE svg [<!ENTITY x "y">]><svg>&x;</svg>'))).toBeNull();
    expect(planKind(file('<svg><foreignObject><div/></foreignObject></svg>'))).toBeNull();
    expect(planKind(file('<html><svg></svg></html>'))).toBeNull();
    expect(checkPlan({ name: 'p.pdf', type: '', bytes: new Uint8Array(11 * 1024 * 1024) })).toMatchObject({
      ok: false,
      error: 'too_large',
    });
  });
});
