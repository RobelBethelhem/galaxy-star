// The Dashboard's pure helpers: periods in Addis Ababa time (src/lib/crm/period.ts) and its URL state, KPI wording and
// chart scale (src/lib/crm/dashboard.ts).
import { describe, expect, it } from 'vitest';
import {
  chartTop,
  countDelta,
  dashboardHref,
  etbShort,
  kpiText,
  parseDashboardQuery,
  percentDelta,
} from '../../src/lib/crm/dashboard';
import { endOfAddisDay, longDate, periodOf, quarterStart, trendWeeks, weekStart } from '../../src/lib/crm/period';

// Wednesday 4 November 2026, 14:30 in Addis Ababa (11:30 UTC).
const NOW = new Date('2026-11-04T11:30:00Z');
const addis = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');

describe('periods (Addis Ababa)', () => {
  it('starts Today at midnight and compares it with yesterday up to the same time', () => {
    const p = periodOf('today', NOW);
    expect(addis(p.start)).toBe('2026-11-04 00:00');
    expect(p.end).toEqual(NOW);
    expect(addis(p.prevStart)).toBe('2026-11-03 00:00');
    expect(addis(p.prevEnd)).toBe('2026-11-03 14:30');
    expect(p.title).toBe('Today');
  });

  it('counts 7 and 30 days with today, against the 7 and 30 days before', () => {
    const w = periodOf('7d', NOW);
    expect(addis(w.start)).toBe('2026-10-29 00:00');
    expect(addis(w.prevStart)).toBe('2026-10-22 00:00');
    expect(addis(w.prevEnd)).toBe('2026-10-28 14:30');
    const m = periodOf('30d', NOW);
    expect(addis(m.start)).toBe('2026-10-06 00:00');
    expect(addis(m.prevStart)).toBe('2026-09-06 00:00');
    expect(m.title).toBe('Last 30 days');
  });

  it('runs the quarter from its first day, against as far into the previous quarter', () => {
    const q = periodOf('quarter', NOW);
    expect(addis(q.start)).toBe('2026-10-01 00:00');
    expect(addis(q.prevStart)).toBe('2026-07-01 00:00');
    expect(addis(q.prevEnd)).toBe('2026-08-04 14:30');
    expect(q.title).toBe('This quarter');
    // January: the previous quarter is last year's fourth.
    expect(addis(quarterStart(new Date('2027-01-15T09:00:00Z'), 1))).toBe('2026-10-01 00:00');
    // 1 Jan 01:00 in Addis is still 31 Dec in UTC: the quarter follows Addis.
    expect(addis(quarterStart(new Date('2026-12-31T22:00:00Z')))).toBe('2027-01-01 00:00');
  });

  it('has Monday weeks, the 12 of the trend ending with this one', () => {
    expect(addis(weekStart(NOW))).toBe('2026-11-02 00:00');
    // Sunday 23:30 in Addis still belongs to the week that started on Monday.
    expect(addis(weekStart(new Date('2026-11-08T20:30:00Z')))).toBe('2026-11-02 00:00');
    const weeks = trendWeeks(NOW);
    expect(weeks).toHaveLength(12);
    expect(weeks.map((w) => w.label)).toEqual([
      '17 Aug',
      '24 Aug',
      '31 Aug',
      '7 Sep',
      '14 Sep',
      '21 Sep',
      '28 Sep',
      '5 Oct',
      '12 Oct',
      '19 Oct',
      '26 Oct',
      '2 Nov',
    ]);
    expect(addis(weeks[11]!.end)).toBe('2026-11-09 00:00');
    expect(addis(endOfAddisDay(NOW))).toBe('2026-11-05 00:00');
    expect(longDate(NOW)).toBe('Wednesday 4 November 2026');
  });
});

describe('the URL', () => {
  it('reads the range and the agent, ignoring anything else', () => {
    const id = '0b0c5b6e-0d3c-4f43-9a54-6a6d3f0f6d11';
    expect(parseDashboardQuery({ range: '7d', agent: `u:${id}` })).toEqual({ range: '7d', agent: `u:${id}` });
    expect(parseDashboardQuery({ range: 'year', agent: 'u:nope' })).toEqual({ range: '30d', agent: '' });
    expect(parseDashboardQuery(new URLSearchParams('range=quarter'))).toEqual({ range: 'quarter', agent: '' });
  });

  it('leaves the defaults out', () => {
    expect(dashboardHref()).toBe('/admin/dashboard');
    expect(dashboardHref({ range: '30d' })).toBe('/admin/dashboard');
    expect(dashboardHref({ range: 'today', agent: 'u:x' })).toBe('/admin/dashboard?range=today&agent=u%3Ax');
  });
});

describe('KPI wording', () => {
  it('writes money as the design does, short enough for the card', () => {
    expect(etbShort(1_420_000_000)).toBe('ETB 1.42B');
    expect(etbShort(204_400_000)).toBe('ETB 204M');
    expect(etbShort(58_500_000)).toBe('ETB 58.5M');
    expect(etbShort(0)).toBe('ETB 0.0M');
  });

  it('counts up, and shows "—" for a figure the role does not see', () => {
    expect(kpiText({ n: 214, kind: 'int' })).toBe('214');
    expect(kpiText({ n: 214, kind: 'int' }, 0.5)).toBe('107');
    expect(kpiText({ n: 1_420_000_000, kind: 'etb' }, 0)).toBe('ETB 0.0M');
    expect(kpiText({ n: null, kind: 'int' })).toBe('—');
  });

  it('compares with the previous period', () => {
    expect(percentDelta(214, 181)).toBe('+18%');
    expect(percentDelta(9, 10)).toBe('-10%');
    expect(percentDelta(5, 5)).toBe('+0%');
    expect(percentDelta(3, 0)).toBe('+3');
    expect(percentDelta(0, 0)).toBe('');
    expect(countDelta(9, 7)).toBe('+2');
    expect(countDelta(1, 3)).toBe('-2');
  });

  it('scales the chart to four equal steps that hold the busiest week (the design: 40 for 29)', () => {
    expect(chartTop(29)).toBe(40);
    expect(chartTop(0)).toBe(4);
    expect(chartTop(3)).toBe(4);
    expect(chartTop(10)).toBe(20);
    expect(chartTop(45)).toBe(80);
    expect(chartTop(170)).toBe(200);
  });
});
