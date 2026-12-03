// The About page's logic (About.dc.html renderVals(): `years`/`yr`, `values`, `vDays`, `vDoneText`, `applyTitle`), pure
// and client-safe: the page (/about), its islands and the unit tests (tests/unit/about.test.ts) share it. The page's
// data is read by src/server/queries/about.ts.
//
// What production adds to the design's rules:
// - the timeline opens on the current year (the design's `yr: 6` is 2026, the year it was drawn in), so it moves on
//   when the year does;
// - "Book a meeting" offers the next days the sales gallery meets (Monday to Saturday, six of them, from today in
//   Addis Ababa) instead of the design's fixed "Mon 2 Nov" … "Sat 7 Nov", the second one preselected;
// - the story's "Eight delivered projects later" counts the delivered projects, like the hero's figures.
import type { Weekday } from './diaspora-booking';

/** The design's value icons (About.dc.html `values[].icon`), by the key site_settings `about.values` stores. */
export const VALUE_ICONS: Record<string, string> = {
  'shield-check': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  'calendar-check': 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
  building: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6',
  ledger: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5',
};
export const DEFAULT_VALUE_ICON = 'shield-check';

/** The year the timeline opens on: the latest one not after `currentYear`, else the first. */
export function initialYearIndex(years: string[], currentYear: number): number {
  let index = 0;
  years.forEach((y, i) => {
    const n = Number.parseInt(y, 10);
    if (Number.isFinite(n) && n <= currentYear) index = i;
  });
  return index;
}

/** The timeline's year buttons: `tl-y`, `done` up to the chosen one, `on` for it (the design's `years[].cls`). */
export const yearClass = (i: number, chosen: number) => `tl-y${i <= chosen ? ' done' : ''}${i === chosen ? ' on' : ''}`;

/** Numbers below ten in words, as the design writes them ("Eight delivered projects"). */
const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

/** "Eight delivered projects later, that rule …" (the story's second paragraph); "That rule …" before the first. */
export function storyRuleSentence(delivered: number): string {
  const rest =
    'still shapes everything: titles are verified before a unit is listed, payment schedules are written into ' +
    'every contract, and buyers receive monthly construction updates until the day they collect their keys.';
  if (!(delivered >= 1)) return `That rule ${rest}`;
  const count = WORDS[delivered] ?? delivered.toLocaleString('en-US');
  return `${count} delivered project${delivered === 1 ? '' : 's'} later, that rule ${rest}`;
}

/** The hero's lead (and the page's description). */
export const heroLead = (founded: string | null) =>
  `${founded ? `Since ${founded} we have` : 'We have'} developed residences, villas and offices across Addis Ababa, ` +
  'with verified titles, written payment schedules and handover dates we keep.';

// ── Careers ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The application dialog's title (the design's `applyTitle`): "Apply · Sales advisor", or "Open application". */
export const applyTitle = (roleTitle: string | null) => (roleTitle ? `Apply · ${roleTitle}` : 'Open application');

// ── Book a meeting ──────────────────────────────────────────────────────────────────────────────────────────────

/** When the sales gallery meets visitors (page_sections `about` / `visit`). */
export type MeetingRules = { meetingDays: Weekday[]; daysShown: number };

/** A day button (`.day`): an Addis Ababa calendar day. */
export type MeetingDay = {
  /** "2026-11-03", the lead's `date`. */
  iso: string;
  /** "Tue" */
  dow: string;
  /** "3 Nov" */
  date: string;
};

/** The design's preselection: the second day. */
export const DEFAULT_MEETING_DAY = 1;

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;
/** East Africa Time, UTC+3 all year. */
const ADDIS_OFFSET = 3 * 3_600_000;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** The day buttons: the next `daysShown` days the gallery meets, from today in Addis Ababa. */
export function meetingDays(now: number, rules: MeetingRules): MeetingDay[] {
  const today = Math.floor((now + ADDIS_OFFSET) / DAY) * DAY;
  const days: MeetingDay[] = [];
  for (let i = 0; days.length < rules.daysShown && i < 62; i++) {
    const wall = new Date(today + i * DAY);
    const weekday = wall.getUTCDay();
    if (!rules.meetingDays.includes(WEEKDAYS[weekday]!)) continue;
    const [y, m, d] = [wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()];
    days.push({ iso: `${y}-${pad2(m + 1)}-${pad2(d)}`, dow: DOW[weekday]!, date: `${d} ${MONTHS[m]}` });
  }
  return days;
}

/**
 * The confirmation's sentence (the design's `vDoneText`): "We will confirm your visit on Tue 3 Nov about “buying a
 * home” on WhatsApp."
 */
export const meetingConfirmation = (video: boolean, day: MeetingDay, topicLabel: string) =>
  `We will confirm your ${video ? 'video call' : 'visit'} on ${day.dow} ${day.date} about “${topicLabel.toLowerCase()}” ` +
  'on WhatsApp.';
