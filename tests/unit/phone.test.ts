// Phone normalisation for the lead intake: Ethiopian numbers in every common form, international numbers, the Home
// contact form's country-code select, and numbers that can't be reached.
import { describe, expect, it } from 'vitest';
import { countryName, normalizePhone } from '../../src/server/leads/phone';

describe('normalizePhone', () => {
  it.each([
    '0911234567',
    '911234567',
    '+251911234567',
    '251911234567',
    '00251911234567',
    '+251 91 123 4567',
    '09-11-23-45-67',
    '(0911) 234 567',
  ])('reads %s as an Ethiopian mobile', (text) => {
    expect(normalizePhone(text)).toEqual({ e164: '+251911234567', country: 'ET' });
  });

  it('reads Safaricom (07…) and Addis landline (011…) numbers', () => {
    expect(normalizePhone('0711234567')?.e164).toBe('+251711234567');
    expect(normalizePhone('011 123 4567')?.e164).toBe('+251111234567');
  });

  it.each([
    ['+1 202 555 0143', '+12025550143', 'US'],
    ['+1 416 555 2210', '+14165552210', 'CA'],
    ['+44 7700 900123', '+447700900123', null],
    ['0044 7700 900123', '+447700900123', null],
    ['+971 50 123 4567', '+971501234567', 'AE'],
  ])('keeps international number %s', (text, e164, country) => {
    const n = normalizePhone(text);
    expect(n?.e164).toBe(e164);
    if (country) expect(n?.country).toBe(country);
  });

  it('uses the picked country code for numbers without one', () => {
    expect(normalizePhone('202 555 0143', '+1')?.e164).toBe('+12025550143');
    expect(normalizePhone('07700 900123', '+44')?.e164).toBe('+447700900123');
    expect(normalizePhone('0911234567', '+251')?.e164).toBe('+251911234567');
    // A number typed with its own country code wins over the select.
    expect(normalizePhone('+251 911 234 567', '+1')?.e164).toBe('+251911234567');
  });

  it.each(['', 'abc', '12345', '+251 91 123', '091123456789012345678'])('rejects %j', (text) => {
    expect(normalizePhone(text)).toBeNull();
  });
});

describe('countryName', () => {
  it('names countries in English', () => {
    expect(countryName('ET')).toBe('Ethiopia');
    expect(countryName('AE')).toBe('United Arab Emirates');
    expect(countryName(null)).toBeNull();
  });
});
