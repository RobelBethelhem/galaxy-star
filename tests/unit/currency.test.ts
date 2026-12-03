// Display currencies (src/lib/currency.ts): the rates as written and the page's birr amounts in another currency.
import { describe, expect, it } from 'vitest';
import {
  amountFull,
  amountShort,
  convertPin,
  convertText,
  dayText,
  isCurrency,
  rateLine,
  roundRate,
  validRate,
} from '../../src/lib/currency';

describe('rates', () => {
  it('are written the way staff type them', () => {
    expect(rateLine({ code: 'USD', rate: 164 })).toBe('1 USD = ETB 164');
    expect(rateLine({ code: 'EUR', rate: 170.5 })).toBe('1 EUR = ETB 170.5');
    expect(rateLine({ code: 'GBP', rate: 1190.126 })).toBe('1 GBP = ETB 1,190.13');
    expect(rateLine({ code: 'KES', rate: 0.0061 })).toBe('1 KES = ETB 0.0061');
    expect(dayText('2026-11-02')).toBe('2 Nov 2026');
  });

  it('must be more than nothing and a known currency', () => {
    expect([validRate(164), validRate(0.0001), validRate(1_000_000)]).toEqual([true, true, true]);
    expect([validRate(0), validRate(-1), validRate(Number.NaN), validRate('164'), validRate(1_000_001)]).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(roundRate(164.123456)).toBe(164.1235);
    expect([isCurrency('USD'), isCurrency('ETB'), isCurrency('usd'), isCurrency('toString')]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});

describe('amounts', () => {
  it('in full and in short', () => {
    expect([amountFull(130_487.8), amountFull(899.4), amountFull(61.256)]).toEqual(['130,488', '899', '61.26']);
    expect([
      amountShort(1_306_000),
      amountShort(130_487),
      amountShort(3_805),
      amountShort(899.4),
      amountShort(4.5),
    ]).toEqual(['1.31M', '130K', '3.8K', '899', '4.5']);
    // No "1000K": the short form moves up a unit.
    expect([amountShort(999_600), amountShort(99_960)]).toEqual(['1M', '100K']);
  });
});

describe('convertText', () => {
  const usd = (text: string) => convertText(text, 'USD', 164);

  it('rewrites every shape of price the website shows', () => {
    // A card and the property page's price.
    expect(usd('ETB 21.4M')).toBe('≈ USD 130K');
    expect(usd('ETB 21,400,000')).toBe('≈ USD 130,488');
    // Sentences around an amount stay.
    expect(usd('From ETB 624K / month')).toBe('From ≈ USD 3.8K / month');
    expect(usd('or ETB 624,167 / month on the 24-month plan')).toBe('or ≈ USD 3,806 / month on the 24-month plan');
    expect(usd('168 m² · ETB 21.4M')).toBe('168 m² · ≈ USD 130K');
    expect(usd('12 × ETB 147,500 · quarterly')).toBe('12 × ≈ USD 899 · quarterly');
    expect(usd('Bole · From ETB 8.4M')).toBe('Bole · From ≈ USD 51.2K');
    expect(usd('Lowest entry price, from ETB 5.9M')).toBe('Lowest entry price, from ≈ USD 36K');
    // A range: both ends.
    expect(usd('Villas · ETB 10M – 20M · 3+ beds')).toBe('Villas · ≈ USD 61K – 122K · 3+ beds');
    // Two amounts in one text.
    expect(usd('ETB 1,770,000 then ETB 147,500')).toBe('≈ USD 10,793 then ≈ USD 899');
    // A large one stays readable.
    expect(usd('ETB 250M')).toBe('≈ USD 1.52M');
  });

  it('leaves what is not a birr amount', () => {
    for (const text of [
      'Price on request',
      'ETB on request',
      'Budget (ETB)',
      'Sample rate 1 USD = 140 ETB',
      'Rate 1 USD = 164 ETB',
      'USD 12,643',
      'Installments in ETB or USD for diaspora buyers',
      'Sold out',
      '3 bed · 168 m²',
      'ETB',
    ]) {
      expect(usd(text)).toBe(text);
    }
    // No rate: nothing is converted.
    expect(convertText('ETB 21.4M', 'USD', 0)).toBe('ETB 21.4M');
  });

  it('uses the rate it is given', () => {
    expect(convertText('ETB 21,400,000', 'EUR', 170)).toBe('≈ EUR 125,882');
    expect(convertText('ETB 21,400,000', 'KES', 0.5)).toBe('≈ KES 42,800,000');
  });

  it('converts a map pin’s bare price', () => {
    expect(convertPin('21.4M', 164)).toBe('130K');
    expect(convertPin('624K', 164)).toBe('3.8K');
    expect(convertPin('On request', 164)).toBe('On request');
    expect(convertPin('Bole Sky', 164)).toBe('Bole Sky');
  });
});
