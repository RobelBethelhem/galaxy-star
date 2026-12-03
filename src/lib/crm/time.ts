// Times as the CRM designs write them, in Addis Ababa time (UTC+3 all year, no daylight saving time):
// "4 min ago", "Yesterday", "today 10:02", "10:09", "tomorrow 10:00", "Wed 5 Nov 10:00". Pure.

const MIN = 60_000;
const DAY = 86_400_000;
const ADDIS = 3 * 3_600_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const local = (d: Date) => new Date(d.getTime() + ADDIS);
/** Days since the epoch, in Addis Ababa. */
export const addisDay = (d: Date) => Math.floor((d.getTime() + ADDIS) / DAY);
/** "10:02" */
export const hhmm = (d: Date) => local(d).toISOString().slice(11, 16);
/** "5 Nov" (+ the year when it isn't `now`'s). */
export function dayMonth(d: Date, now = new Date()): string {
  const l = local(d);
  const year = l.getUTCFullYear() !== local(now).getUTCFullYear() ? ` ${l.getUTCFullYear()}` : '';
  return `${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]}${year}`;
}
/** Midnight in Addis Ababa of the day `d` is in, as a UTC instant. */
export const addisMidnight = (d: Date) => new Date(addisDay(d) * DAY - ADDIS);
/** `hh:mm` on the Addis Ababa day `days` after `now`'s. */
export const addisAt = (now: Date, days: number, time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return new Date(addisMidnight(now).getTime() + days * DAY + h * 3_600_000 + m * MIN);
};

/** The list's age of a lead: "Just now", "4 min ago", "2 h ago", "Yesterday", "3 days ago", "12 Oct". */
export function agoText(d: Date, now = new Date()): string {
  const min = Math.floor((now.getTime() - d.getTime()) / MIN);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const days = addisDay(now) - addisDay(d);
  if (days <= 0) return `${Math.floor(min / 60)} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return dayMonth(d, now);
}

/**
 * When a journey step happened: "today 10:02", or just "10:09" on the same day as the step before it, "yesterday
 * 18:40", "Monday 09:20", "12 Oct 09:20".
 */
export function whenText(d: Date, now = new Date(), previous?: Date | null): string {
  if (previous && addisDay(previous) === addisDay(d)) return hhmm(d);
  const days = addisDay(now) - addisDay(d);
  if (days === 0) return `today ${hhmm(d)}`;
  if (days === 1) return `yesterday ${hhmm(d)}`;
  if (days > 1 && days < 7) return `${WEEKDAYS[local(d).getUTCDay()]} ${hhmm(d)}`;
  return `${dayMonth(d, now)} ${hhmm(d)}`;
}

/** When a follow-up is due: "today 16:00", "tomorrow 10:00", "Wed 5 Nov 10:00". */
export function dueText(d: Date, now = new Date()): string {
  const days = addisDay(d) - addisDay(now);
  if (days === 0) return `today ${hhmm(d)}`;
  if (days === 1) return `tomorrow ${hhmm(d)}`;
  if (days === -1) return `yesterday ${hhmm(d)}`;
  return `${WEEKDAYS[local(d).getUTCDay()]!.slice(0, 3)} ${dayMonth(d, now)} ${hhmm(d)}`;
}

/** 0 = Sunday … 6 = Saturday, in Addis Ababa. */
export const addisWeekday = (d: Date) => local(d).getUTCDay();
/** "Tue 3 Nov" */
export const weekdayDate = (d: Date, now = new Date()) =>
  `${WEEKDAYS[addisWeekday(d)]!.slice(0, 3)} ${dayMonth(d, now)}`;
/** "2026-11-03" (the Addis Ababa calendar day, for a date input). */
export const addisDate = (d: Date) => local(d).toISOString().slice(0, 10);
/** An Addis Ababa date ("2026-11-03") and time ("18:00") as an instant; null when either is malformed. */
export function fromAddis(date: string, time: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m || !h) return null;
  const at = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +h[1]!, +h[2]!) - ADDIS);
  return addisDate(at) === date ? at : null;
}

/** "7 min", "3 h", "2 d": a duration in the coarsest unit that keeps it short. */
export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} d`;
}
