// Reporting periods in Addis Ababa time (UTC+3 all year): the Dashboard's date range (Today, 7 days, 30 days,
// Quarter) with the period it is compared with, and the Monday weeks of its trend chart. Pure and browser-safe;
// CrmReports uses the same periods.
//
//   const p = periodOf('30d', now);   // { start, end: now, prevStart, prevEnd, title: 'Last 30 days', … }
//   const weeks = trendWeeks(now);    // the 12 Monday weeks up to this one: { start, end, label: '17 Aug' }
import { addisDay, addisMidnight, addisWeekday, dayMonth } from './time';

const DAY = 86_400_000;
const ADDIS = 3 * 3_600_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The Dashboard's date range segment (the design's `ranges` and `rangeLabel`). */
export const RANGES = [
  { key: 'today', label: 'Today', title: 'Today' },
  { key: '7d', label: '7 days', title: 'Last 7 days' },
  { key: '30d', label: '30 days', title: 'Last 30 days' },
  { key: 'quarter', label: 'Quarter', title: 'This quarter' },
] as const;
export type RangeKey = (typeof RANGES)[number]['key'];
/** The design's default (`range: 2`). */
export const DEFAULT_RANGE: RangeKey = '30d';
export const RANGE_KEYS = RANGES.map((r) => r.key) as RangeKey[];

/** A stretch of time the figures count (./kpis.ts takes any span: the Dashboard's ranges, the Reports' periods). */
export type Span = {
  /** Midnight (Addis) of the period's first day. */
  start: Date;
  /** Now: a period runs to the present (a custom range: the end of its last day). */
  end: Date;
  /** The period it is compared with ("vs previous period"): as long, just before it. */
  prevStart: Date;
  prevEnd: Date;
  /** "Last 30 days" */
  title: string;
};

export type Period = Span & { range: RangeKey };

/** Midnight (Addis) of the first day of the calendar quarter `d` is in, `back` quarters earlier. */
export function quarterStart(d: Date, back = 0): Date {
  const l = new Date(d.getTime() + ADDIS);
  const q = l.getUTCFullYear() * 4 + Math.floor(l.getUTCMonth() / 3) - back;
  return new Date(Date.UTC(Math.floor(q / 4), (q % 4) * 3, 1) - ADDIS);
}

/**
 * The period a range covers, up to `now`: Today from midnight; 7 and 30 days = today and the 6 or 29 days before it;
 * the quarter from its first day. The previous period is as long and ends as far into it as `now` is into this one
 * (yesterday up to this time; the previous quarter's first weeks).
 */
export function periodOf(range: RangeKey, now = new Date()): Period {
  const title = RANGES.find((r) => r.key === range)!.title;
  if (range === 'quarter') {
    const start = quarterStart(now);
    const prevStart = quarterStart(now, 1);
    const prevEnd = new Date(Math.min(start.getTime(), prevStart.getTime() + (now.getTime() - start.getTime())));
    return { range, start, end: now, prevStart, prevEnd, title };
  }
  const days = range === 'today' ? 1 : range === '7d' ? 7 : 30;
  const start = new Date(addisMidnight(now).getTime() - (days - 1) * DAY);
  const shift = days * DAY;
  return {
    range,
    start,
    end: now,
    prevStart: new Date(start.getTime() - shift),
    prevEnd: new Date(now.getTime() - shift),
    title,
  };
}

/** Midnight (Addis) at the end of `now`'s day: "today" runs up to it. */
export const endOfAddisDay = (now: Date) => new Date(addisMidnight(now).getTime() + DAY);

/** Monday 00:00 (Addis) of the week `d` is in. */
export function weekStart(d: Date): Date {
  const sinceMonday = (addisWeekday(d) + 6) % 7;
  return new Date((addisDay(d) - sinceMonday) * DAY - ADDIS);
}

export type Week = { start: Date; end: Date; label: string };

/** The `count` Monday weeks up to the current one, oldest first ("Week of 17 Aug" … "2 Nov"). */
export function trendWeeks(now = new Date(), count = 12): Week[] {
  const last = weekStart(now).getTime();
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(last - (count - 1 - i) * 7 * DAY);
    return { start, end: new Date(start.getTime() + 7 * DAY), label: dayMonth(start, now) };
  });
}

/** "Wednesday 4 November 2026" (the Dashboard's date line). */
export function longDate(d: Date): string {
  const l = new Date(d.getTime() + ADDIS);
  return `${WEEKDAYS[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`;
}

// ── The Reports' periods (design/CrmReports.dc.html: Last 30 days · This quarter · Year to date · Custom range…) ──

export const REPORT_PERIODS = [
  { key: '30d', label: 'Last 30 days' },
  { key: 'quarter', label: 'This quarter' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'custom', label: 'Custom range…' },
] as const;
export type ReportPeriodKey = (typeof REPORT_PERIODS)[number]['key'];
export const REPORT_PERIOD_KEYS = REPORT_PERIODS.map((p) => p.key) as ReportPeriodKey[];

/** Midnight (Addis) of 1 January of the year `d` is in, `back` years earlier. */
export function yearStart(d: Date, back = 0): Date {
  const l = new Date(d.getTime() + ADDIS);
  return new Date(Date.UTC(l.getUTCFullYear() - back, 0, 1) - ADDIS);
}

/** Midnight (Addis) of "2026-11-03"; null when it isn't a real date. */
export function addisDateStart(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const at = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) - ADDIS);
  return new Date(at.getTime() + ADDIS).toISOString().slice(0, 10) === date ? at : null;
}

/**
 * A Reports period up to `now`: the last 30 days and this quarter as the Dashboard counts them; the year from 1
 * January; a custom range from the first day's midnight to the end of the last day (both inclusive, Addis days). The
 * previous span is as long, just before it. A custom range that isn't valid (missing, reversed) is the last 30 days.
 */
export function reportSpan(key: ReportPeriodKey, now = new Date(), from = '', to = ''): Span {
  if (key === '30d' || key === 'quarter') return periodOf(key, now);
  if (key === 'ytd') {
    const start = yearStart(now);
    const prevStart = yearStart(now, 1);
    const prevEnd = new Date(Math.min(start.getTime(), prevStart.getTime() + (now.getTime() - start.getTime())));
    return { start, end: now, prevStart, prevEnd, title: 'Year to date' };
  }
  const a = addisDateStart(from);
  const b = addisDateStart(to);
  if (!a || !b || b < a) return periodOf('30d', now);
  const end = new Date(b.getTime() + DAY - 1);
  const length = end.getTime() + 1 - a.getTime();
  return {
    start: a,
    end,
    prevStart: new Date(a.getTime() - length),
    prevEnd: new Date(a.getTime() - 1),
    title: `${dayMonth(a, now)} – ${dayMonth(b, now)}`,
  };
}
