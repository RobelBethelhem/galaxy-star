// The Diaspora booker's scheduling (src/lib/site/diaspora-booking.ts) reproduces Diaspora.dc.html's renderVals() for
// the design's own data (the cities, slots and call days the seed stores, scripts/seed-mappings.ts DIASPORA_SECTIONS)
// on the days the design shows: the day chips, every city's local slot times and dimmed slots, and the summary. Then
// what production adds: summer time, today's past slots, the visitor's zone, and what the lead records.
import { describe, expect, it } from 'vitest';
import { DIASPORA_SECTIONS } from '../../scripts/seed-mappings';
import {
  bookingDays,
  bookingSlots,
  bookingSummary,
  DEFAULT_DAY,
  DEFAULT_SLOT,
  matchZone,
  offsetMinutes,
  whereFields,
  type BookingRules,
  type BookingZone,
} from '@/lib/site/diaspora-booking';

const book = DIASPORA_SECTIONS.find((s) => s.key === 'book')!.content as unknown as BookingRules & {
  zones: BookingZone[];
};
const zones = book.zones;
const rules: BookingRules = { slots: book.slots, callDays: book.callDays, daysShown: book.daysShown };

/** The QA runner's frozen clock: Monday 2 Nov 2026, 12:00 in Addis Ababa. */
const QA_NOW = Date.parse('2026-11-02T09:00:00Z');

// Diaspora.dc.html renderVals()
const DESIGN_ZONES: [string, number][] = [
  ['Washington DC', -8],
  ['Toronto', -8],
  ['London', -3],
  ['Frankfurt', -2],
  ['Stockholm', -2],
  ['Dubai', 1],
  ['Addis Ababa', 0],
];
const DESIGN_ADDIS = [9, 11, 14, 16, 18, 20];
const DESIGN_DAYS = ['Mon 2 Nov', 'Tue 3 Nov', 'Wed 4 Nov', 'Thu 5 Nov', 'Sat 7 Nov'];
const pad = (h: number) => String(((h % 24) + 24) % 24).padStart(2, '0') + ':00';

describe('the design’s booker, on the design’s days', () => {
  const days = bookingDays(QA_NOW, rules);

  it('shows the design’s five day chips', () => {
    expect(days.map((d) => d.label)).toEqual(DESIGN_DAYS);
    expect(days.map((d) => d.iso)).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-07']);
  });

  it('shows every slot in each city’s time, dimmed outside 07:00–22:59, as the design computes it', () => {
    zones.forEach((zone, z) => {
      const [city, offset] = DESIGN_ZONES[z]!;
      expect(zone.city).toBe(city);
      for (const day of days) {
        const slots = bookingSlots(day, zone, rules, 0);
        expect(slots.map((s) => s.addis)).toEqual(DESIGN_ADDIS.map(pad));
        const localH = (h: number) => (((h + offset) % 24) + 24) % 24;
        expect(
          slots.map((s) => s.local),
          `${city} ${day.label}`,
        ).toEqual(DESIGN_ADDIS.map((h) => pad(localH(h))));
        expect(slots.map((s) => s.odd)).toEqual(DESIGN_ADDIS.map((h) => localH(h) < 7 || localH(h) > 22));
        // Every listed city is on Addis Ababa's day for every slot, so the summary's day is the chip's.
        expect(new Set(slots.map((s) => s.localDay))).toEqual(new Set([day.label]));
      }
    });
  });

  it('preselects tomorrow at 18:00 Addis, and words the summary as the design does', () => {
    const slot = bookingSlots(days[DEFAULT_DAY]!, zones[0]!, rules, QA_NOW)[DEFAULT_SLOT]!;
    expect(bookingSummary(slot, zones[0]!)).toBe('Tue 3 Nov, 10:00 Washington DC time (18:00 in Addis)');
    const london = bookingSlots(days[3]!, zones[2]!, rules, QA_NOW)[0]!;
    expect(bookingSummary(london, zones[2]!)).toBe('Thu 5 Nov, 06:00 London time (09:00 in Addis)');
    expect(london.odd).toBe(true);
  });

  it('offers today only from its next slot on', () => {
    const today = bookingSlots(days[0]!, zones[6]!, rules, QA_NOW);
    expect(today.map((s) => s.past)).toEqual([true, true, false, false, false, false]);
    expect(bookingSlots(days[1]!, zones[6]!, rules, QA_NOW).some((s) => s.past)).toBe(false);
    // 20:30 in Addis: no slot left today, so the chips start tomorrow.
    const evening = bookingDays(Date.parse('2026-11-02T17:30:00Z'), rules);
    expect(evening.map((d) => d.label)).toEqual(['Tue 3 Nov', 'Wed 4 Nov', 'Thu 5 Nov', 'Sat 7 Nov', 'Mon 9 Nov']);
    // Just after midnight in Addis Ababa (21:30 UTC the evening before), the chips start on the new Addis day.
    expect(bookingDays(Date.parse('2026-11-02T21:30:00Z'), rules)[0]!.iso).toBe('2026-11-03');
  });
});

describe('real time zones', () => {
  it('follows summer time: Washington DC is 7 hours behind Addis Ababa in July', () => {
    const july = bookingDays(Date.parse('2027-07-05T06:00:00Z'), rules);
    expect(july[0]!.label).toBe('Mon 5 Jul');
    const slots = bookingSlots(july[1]!, zones[0]!, rules, 0);
    expect(slots.map((s) => s.local)).toEqual(['02:00', '04:00', '07:00', '09:00', '11:00', '13:00']);
    expect(offsetMinutes(Date.parse('2027-07-05T06:00:00Z'), 'America/New_York')).toBe(-240);
    expect(offsetMinutes(QA_NOW, 'Africa/Addis_Ababa')).toBe(180);
  });

  it('names the visitor’s own day where it differs from Addis Ababa’s', () => {
    const la: BookingZone = {
      city: 'Los Angeles',
      label: 'Pacific Time',
      timeZone: 'America/Los_Angeles',
      country: 'US',
    };
    const slot = bookingSlots(bookingDays(QA_NOW, rules)[1]!, la, rules, 0)[0]!;
    expect(bookingSummary(slot, la)).toBe('Mon 2 Nov, 22:00 Los Angeles time (09:00 in Addis)');
  });

  it('preselects the visitor’s city: the same zone, else one with the same offsets all year', () => {
    expect(matchZone(zones, 'America/New_York', QA_NOW)).toBe(0);
    expect(matchZone(zones, 'America/Toronto', QA_NOW)).toBe(1);
    expect(matchZone(zones, 'Europe/London', QA_NOW)).toBe(2);
    expect(matchZone(zones, 'Europe/Stockholm', QA_NOW)).toBe(4);
    expect(matchZone(zones, 'Asia/Dubai', QA_NOW)).toBe(5);
    expect(matchZone(zones, 'Africa/Addis_Ababa', QA_NOW)).toBe(6);
    expect(matchZone(zones, 'America/Detroit', QA_NOW)).toBe(0);
    expect(matchZone(zones, 'Europe/Paris', QA_NOW)).toBe(3);
    expect(matchZone(zones, 'Europe/Dublin', QA_NOW)).toBe(2);
    expect(matchZone(zones, 'Africa/Nairobi', QA_NOW)).toBe(6);
    // No listed city keeps these offsets: the design's default stays.
    expect(matchZone(zones, 'America/Chicago', QA_NOW)).toBeNull();
    expect(matchZone(zones, 'UTC', QA_NOW)).toBeNull();
    expect(matchZone(zones, 'Not/AZone', QA_NOW)).toBeNull();
    expect(matchZone(zones, null, QA_NOW)).toBeNull();
  });

  it('records the city the visitor picked, else their own zone', () => {
    const [dc, , , frankfurt, , , addis] = zones;
    expect(whereFields(frankfurt!, true, 'Africa/Nairobi')).toEqual({
      timeZone: 'Europe/Berlin',
      city: 'Frankfurt',
      country: 'Germany',
    });
    expect(whereFields(dc!, false, 'America/New_York')).toEqual({
      timeZone: 'America/New_York',
      city: 'Washington DC',
      country: 'United States',
    });
    expect(whereFields(addis!, false, 'Africa/Nairobi')).toEqual({ timeZone: 'Africa/Nairobi' });
    expect(whereFields(dc!, false, 'America/Chicago')).toEqual({ timeZone: 'America/Chicago' });
    expect(whereFields(dc!, false, null)).toEqual({
      timeZone: 'America/New_York',
      city: 'Washington DC',
      country: 'United States',
    });
  });
});
