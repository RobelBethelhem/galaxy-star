// The Diaspora page's consultation booker (Diaspora.dc.html `#book`: `zones`, `addis`, `dayList`, `localH`, `slots`,
// `summary`) with real dates and time zones. Pure and client-safe: the booker island calls it with its clock, the
// unit tests (tests/unit/diaspora-booking.test.ts) with fixed instants.
//
// The design's rules, kept as they are:
// - the desk's call slots are fixed Addis Ababa times (09:00 … 20:00); "Where are you?" picks a city, and every slot
//   shows in that city's time with the Addis Ababa time under it ("10:00" / "18:00 Addis");
// - a slot before 07:00 or after 22:59 in the visitor's time is dimmed (`tslot off`) but can still be chosen;
// - the day chips are the next days the desk takes calls ("Mon 2 Nov"); the second day at the fifth slot (18:00
//   Addis) and the first city (Washington DC) are preselected;
// - the summary reads "Tue 3 Nov, 10:00 Washington DC time (18:00 in Addis)".
// What production adds: each city's offset comes from its IANA zone on the chosen day (the design's fixed offsets,
// Washington DC −8 … Dubai +1, are November's), today is offered only while one of its slots is still ahead and its
// past slots can't be chosen, and the summary names the visitor's own day (the same as Addis Ababa's for every city
// the desk lists).

/** A city of "Where are you?" (page_sections `diaspora` / `book`). */
export type BookingZone = {
  city: string;
  /** The option's zone name: "Washington DC · Eastern Time". */
  label: string;
  /** IANA time zone, sent with the lead. */
  timeZone: string;
  country: string;
};

export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

/** When the desk takes calls: its slots in Addis Ababa time ("HH:MM"), its weekdays and how many days the chips show. */
export type BookingRules = { slots: string[]; callDays: Weekday[]; daysShown: number };

/** A day chip: an Addis Ababa calendar day. */
export type BookingDay = {
  /** "2026-11-03", the lead's `date`. */
  iso: string;
  /** "Tue 3 Nov" */
  label: string;
  /** Its midnight in Addis Ababa, as epoch milliseconds. */
  start: number;
};

/** A time slot of one day, in one city's time. */
export type BookingSlot = {
  /** "18:00", Addis Ababa time: the lead's `time`. */
  addis: string;
  /** "10:00", the city's time. */
  local: string;
  /** The city's day for the slot, "Tue 3 Nov". */
  localDay: string;
  /** Before 07:00 or after 22:59 in the city's time: dimmed (the design's `odd`). */
  odd: boolean;
  /** Already started (today only): not offered. */
  past: boolean;
  /** The instant, epoch milliseconds. */
  at: number;
};

export const ADDIS_ZONE = 'Africa/Addis_Ababa';
/** The design's preselection: Washington DC, the second day, the fifth slot (18:00 Addis). */
export const DEFAULT_ZONE = 0;
export const DEFAULT_DAY = 1;
export const DEFAULT_SLOT = 4;

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60_000;
const DAY = 86_400_000;
/** East Africa Time, UTC+3 all year (no summer time). */
const ADDIS_OFFSET = 3 * 3_600_000;

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "Tue 3 Nov" for a calendar day (month 1–12). */
const dayLabel = (year: number, month: number, day: number) =>
  `${DOW[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day} ${MONTHS[month - 1]}`;
/** "18:00" → minutes after midnight. */
const minutesOf = (hhmm: string) => {
  const [h = '0', m = '0'] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
};

type WallClock = { year: number; month: number; day: number; hour: number; minute: number };
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day and time an instant shows in a time zone. */
function wallClock(at: number, timeZone: string): WallClock {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  const parts: Record<string, number> = {};
  for (const p of f.formatToParts(at)) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
  };
}

/** A time zone's offset from UTC at an instant, in minutes (+180 for Addis Ababa). */
export function offsetMinutes(at: number, timeZone: string): number {
  const w = wallClock(at, timeZone);
  return Math.round(
    (Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(at / MINUTE) * MINUTE) / MINUTE,
  );
}

/**
 * The day chips: the next `daysShown` days the desk takes calls, from today in Addis Ababa. Today counts only while
 * one of its slots is still ahead.
 */
export function bookingDays(now: number, rules: BookingRules): BookingDay[] {
  const today = Math.floor((now + ADDIS_OFFSET) / DAY) * DAY - ADDIS_OFFSET;
  const days: BookingDay[] = [];
  for (let i = 0; days.length < rules.daysShown && i < 62; i++) {
    const start = today + i * DAY;
    const wall = new Date(start + ADDIS_OFFSET);
    if (!rules.callDays.includes(WEEKDAYS[wall.getUTCDay()]!)) continue;
    if (i === 0 && !rules.slots.some((s) => start + minutesOf(s) * MINUTE > now)) continue;
    const [y, m, d] = [wall.getUTCFullYear(), wall.getUTCMonth() + 1, wall.getUTCDate()];
    days.push({ iso: `${y}-${pad2(m)}-${pad2(d)}`, label: dayLabel(y, m, d), start });
  }
  return days;
}

/** One day's slots in a city's time (the design's `slots`). */
export function bookingSlots(day: BookingDay, zone: BookingZone, rules: BookingRules, now: number): BookingSlot[] {
  return rules.slots.map((addis) => {
    const at = day.start + minutesOf(addis) * MINUTE;
    const w = wallClock(at, zone.timeZone);
    return {
      addis,
      local: `${pad2(w.hour)}:${pad2(w.minute)}`,
      localDay: dayLabel(w.year, w.month, w.day),
      odd: w.hour < 7 || w.hour > 22,
      past: at <= now,
      at,
    };
  });
}

/** "Tue 3 Nov, 10:00 Washington DC time (18:00 in Addis)" (the design's `summary`). */
export const bookingSummary = (slot: BookingSlot, zone: BookingZone) =>
  `${slot.localDay}, ${slot.local} ${zone.city} time (${slot.addis} in Addis)`;

/** The visitor's IANA time zone, as the browser reports it (null when it doesn't). */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The city to preselect for a visitor's time zone: the city in that zone, else the first city whose zone keeps the
 * same UTC offsets all year (Paris → Frankfurt, Nairobi → Addis Ababa), else none (the design's default stays).
 */
export function matchZone(zones: BookingZone[], visitor: string | null, now: number): number | null {
  if (!visitor) return null;
  const exact = zones.findIndex((z) => z.timeZone === visitor);
  if (exact >= 0) return exact;
  const year = new Date(now).getUTCFullYear();
  const probes = [now, Date.UTC(year, 0, 15, 12), Date.UTC(year, 6, 15, 12)];
  try {
    const signature = (tz: string) => probes.map((at) => offsetMinutes(at, tz)).join();
    const mine = signature(visitor);
    const i = zones.findIndex((z) => signature(z.timeZone) === mine);
    return i >= 0 ? i : null;
  } catch {
    return null;
  }
}

/**
 * Where the lead says the visitor is: the city they picked (with its zone and country); or, when they left the
 * preselected city and it isn't their own zone (a default, or a city matched by offset), their own zone only.
 */
export function whereFields(
  zone: BookingZone,
  picked: boolean,
  visitor: string | null,
): { timeZone: string; city?: string; country?: string } {
  if (picked || !visitor || visitor === zone.timeZone) {
    return { timeZone: zone.timeZone, city: zone.city, country: zone.country };
  }
  return { timeZone: visitor };
}
