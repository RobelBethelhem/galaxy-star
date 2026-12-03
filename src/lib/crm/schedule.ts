// Follow-ups & visits (design/CrmSchedule.dc.html): the URL state, the design's status colours and calendar geometry,
// the visit vocabulary and the view types the server page (src/server/visits/schedule.ts) hands the island
// (src/components/crm/schedule/schedule-view.tsx). Pure and browser-safe.
import { addisDate, addisDay, addisWeekday, hhmm } from './time';

const DAY = 86_400_000;
const ADDIS = 3 * 3_600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ── Statuses (Req §5.5: scheduled → confirmed → completed / cancelled / no-show) ─────────────────────────────────

export const VISIT_STATUS_KEYS = ['scheduled', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
export type VisitStatusKey = (typeof VISIT_STATUS_KEYS)[number];
/** The design's labels, in its order (the legend and the status buttons). "Scheduled" = requested, not confirmed. */
export const VISIT_STATUS_LABELS: Record<VisitStatusKey, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};
/** The design's `ST`: text colour, card background, card border. */
export const VISIT_STATUS_STYLE: Record<VisitStatusKey, [fg: string, bg: string, bd: string]> = {
  scheduled: ['var(--k-9FB0FF)', 'rgb(var(--r-159-176-255) / .14)', 'rgb(var(--r-159-176-255) / .45)'],
  confirmed: ['var(--k-4BE39A)', 'rgb(var(--r-75-227-154) / .12)', 'rgb(var(--r-75-227-154) / .45)'],
  completed: ['var(--k-7FD3F7)', 'rgb(var(--r-127-211-247) / .1)', 'rgb(var(--r-127-211-247) / .4)'],
  cancelled: ['var(--k-A3ACC6)', 'rgb(var(--r-106-115-150) / .16)', 'rgb(var(--r-106-115-150) / .5)'],
  no_show: ['var(--k-FF9C9C)', 'rgb(var(--r-255-156-156) / .1)', 'rgb(var(--r-255-156-156) / .45)'],
};
/** Still to happen: what the calendar can double-book and the reminders cover. */
export const PLANNED_STATUSES: readonly VisitStatusKey[] = ['scheduled', 'confirmed'];
/** The statuses that close a visit, each recorded with its outcome (the outcome form). */
export const CLOSING_STATUSES: readonly VisitStatusKey[] = ['completed', 'no_show', 'cancelled'];
export const isClosing = (s: VisitStatusKey) => CLOSING_STATUSES.includes(s);

/**
 * Why a status button is refused, or null when the move is allowed (the server checks it again):
 * - Scheduled ⇄ Confirmed while the visit is planned; either can close as Completed, No-show or Cancelled;
 * - Completed and No-show only once the visit has started;
 * - a Cancelled or No-show visit goes back to Scheduled or Confirmed only while its time is still ahead (otherwise:
 *   Reschedule); a Completed one is final.
 */
export function statusMoveError(
  id: string,
  from: VisitStatusKey,
  to: VisitStatusKey,
  startsAt: Date,
  now: Date,
): string | null {
  if (from === to) return null;
  if (from === 'completed') return `${id} is completed: its outcome is recorded.`;
  if ((to === 'completed' || to === 'no_show') && startsAt > now) {
    return `${id} hasn’t started yet: mark it ${VISIT_STATUS_LABELS[to]} once it has.`;
  }
  if ((from === 'cancelled' || from === 'no_show') && PLANNED_STATUSES.includes(to) && startsAt <= now) {
    return `${id} is in the past: reschedule it to a new time instead.`;
  }
  if ((from === 'cancelled' || from === 'no_show') && isClosing(to)) {
    return `${id} is already ${VISIT_STATUS_LABELS[from]}.`;
  }
  return null;
}

// ── Types and channels ────────────────────────────────────────────────────────────────────────────────────────

export const VISIT_TYPE_KEYS = ['on_site', 'sales_gallery', 'video', 'representative'] as const;
export type VisitTypeKey = (typeof VISIT_TYPE_KEYS)[number];
/** The create form's options. */
export const VISIT_TYPE_OPTIONS: Record<VisitTypeKey, string> = {
  on_site: 'In person',
  sales_gallery: 'At the sales gallery',
  video: 'Video call',
  representative: 'Representative · POA',
};
/** Video calls' channels (the Diaspora booker's "Call on", `whatsapp_video` stored as `whatsapp`). */
export const VIDEO_CHANNELS = { whatsapp: 'WhatsApp', zoom: 'Zoom', google_meet: 'Google Meet', phone: 'Phone call' };
export type VideoChannel = keyof typeof VIDEO_CHANNELS;
export const videoChannelOf = (v: string | null | undefined): VideoChannel | null =>
  v === 'whatsapp_video' ? 'whatsapp' : v && v in VIDEO_CHANNELS ? (v as VideoChannel) : null;

/** The detail's "Type", as the design words it: "In person", "Video · Zoom", "Representative · POA". */
export function typeText(type: VisitTypeKey, channel: string | null): string {
  if (type === 'video') {
    const c = videoChannelOf(channel);
    return c ? `Video · ${VIDEO_CHANNELS[c]}` : 'Video call';
  }
  return type === 'sales_gallery' ? 'Sales gallery' : VISIT_TYPE_OPTIONS[type];
}
/** The card's name: "Abel Girma (video)", "Abel Girma (rep.)". */
export const whoText = (name: string, type: VisitTypeKey) =>
  `${name}${type === 'video' ? ' (video)' : type === 'representative' ? ' (rep.)' : ''}`;

/** "Bole Sky Residences" → "Bole Sky", "Kazanchis Business Tower" → "Kazanchis" (the design's short project names). */
const GENERIC = new Set([
  'residences',
  'heights',
  'tower',
  'villas',
  'townhomes',
  'apartments',
  'business',
  'garden',
  'family',
  'hillside',
]);
export function shortProject(name: string): string {
  const words = name.trim().split(/\s+/);
  while (words.length > 1 && GENERIC.has(words.at(-1)!.toLowerCase())) words.pop();
  return words.join(' ');
}

/** Lengths offered by the forms, in minutes. */
export const VISIT_LENGTHS = [30, 45, 60, 90, 120] as const;
export const lengthText = (m: number) =>
  m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
export const MIN_LENGTH = 15;
export const MAX_LENGTH = 240;

// ── The calendar (the design's geometry: 09:00–19:00, 56 px an hour) ──────────────────────────────────────────

export const GRID_START_HOUR = 9;
export const GRID_END_HOUR = 19;
export const HOUR_PX = 56;
const GRID_PX = (GRID_END_HOUR - GRID_START_HOUR) * HOUR_PX;
/** The hour labels: 09:00 … 18:00 at the design's offsets. */
export const HOUR_LABELS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, i) => ({
  y: i * HOUR_PX + 1,
  l: `${String(GRID_START_HOUR + i).padStart(2, '0')}:00`,
}));
/**
 * A card's top and height: the design's `(start - 9) * 56 + 2` and `dur * 56 - 4`. A visit outside the grid's hours
 * stays inside the column (at its top or bottom edge); its card still says its real time.
 */
export function cardBox(at: Date, minutes: number): { top: number; h: number } {
  const start = ((((at.getTime() + ADDIS) % DAY) + DAY) % DAY) / 3_600_000;
  const h = Math.max(20, (minutes / 60) * HOUR_PX - 4);
  const top = Math.min(Math.max(2, (start - GRID_START_HOUR) * HOUR_PX + 2), GRID_PX - h - 2);
  return { top: Math.round(top * 100) / 100, h: Math.round(Math.min(h, GRID_PX - 4) * 100) / 100 };
}
/**
 * Side-by-side lanes for visits that overlap in one day column (the design's sample never overlaps; with every agent
 * shown, real days do): `[lane, lanes]` per visit, in the order given (sorted by start).
 */
export function lanesOf(items: { start: number; end: number }[]): [number, number][] {
  const out: [number, number][] = items.map(() => [0, 1]);
  let group: number[] = [];
  let groupEnd = -Infinity;
  const flush = () => {
    const ends: number[] = [];
    for (const i of group) {
      let lane = ends.findIndex((e) => e <= items[i]!.start);
      if (lane < 0) lane = ends.push(0) - 1;
      ends[lane] = items[i]!.end;
      out[i] = [lane, 0];
    }
    for (const i of group) out[i] = [out[i]![0], ends.length];
    group = [];
  };
  items.forEach((it, i) => {
    if (group.length && it.start >= groupEnd) flush();
    group.push(i);
    groupEnd = Math.max(groupEnd, it.end);
  });
  if (group.length) flush();
  return out;
}

/** "10:00–11:00" */
export const timeRange = (at: Date, minutes: number) =>
  `${hhmm(at)}–${hhmm(new Date(at.getTime() + minutes * 60_000))}`;

/** "26–31 Oct", "30 Nov–5 Dec": Monday to Saturday of the week starting `monday`. */
export function weekRange(monday: Date): string {
  const a = new Date(monday.getTime() + ADDIS);
  const b = new Date(monday.getTime() + 5 * DAY + ADDIS);
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
    : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]}–${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`;
}
/** Monday 00:00 (Addis) of the week `d` is in. */
export function mondayOf(d: Date): Date {
  return new Date((addisDay(d) - ((addisWeekday(d) + 6) % 7)) * DAY - ADDIS);
}
/** The design's week names relative to this week: "This week", "Last week", "Next week", else null. */
export function relativeWeek(monday: Date, now: Date): 'This week' | 'Last week' | 'Next week' | null {
  const diff = Math.round((monday.getTime() - mondayOf(now).getTime()) / (7 * DAY));
  return diff === 0 ? 'This week' : diff === -1 ? 'Last week' : diff === 1 ? 'Next week' : null;
}
/** "Mon 2 Nov 2026" (the detail's date). */
export function visitDate(d: Date): string {
  const l = new Date(d.getTime() + ADDIS);
  return `${DOW[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`;
}
export const dowOf = (d: Date) => DOW[addisWeekday(d)]!;
/** The Monday ("2026-11-02") of the week of an Addis date, or '' when malformed. */
export function weekKey(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) - ADDIS);
  if (Number.isNaN(d.getTime()) || addisDate(d) !== date) return '';
  return addisDate(mondayOf(d));
}

/**
 * The visitor's own time for a visit, as the design's Diaspora booking says it ("09:00 Toronto time"), from an IANA
 * zone; null when there is none (or it is Addis Ababa's).
 */
export function visitorTime(at: Date, zone: string | null | undefined): string | null {
  if (!zone || zone === 'Africa/Addis_Ababa') return null;
  try {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(at);
    // "09:00 Toronto time"; a zone without a city ("GMT") as it is: "14:00 GMT".
    return zone.includes('/') ? `${time} ${zone.split('/').at(-1)!.replace(/_/g, ' ')} time` : `${time} ${zone}`;
  } catch {
    return null;
  }
}

// ── Follow-up tasks ───────────────────────────────────────────────────────────────────────────────────────────

export const TASK_TABS = [
  ['over', 'Overdue'],
  ['today', 'Today'],
  ['up', 'Upcoming'],
  ['done', 'Done'],
] as const;
export type TaskTab = (typeof TASK_TABS)[number][0];
/** The design's task chips ("Call", "Payment info", "Viewing"…), by `tasks.kind`. */
export const TASK_TYPE_LABELS: Record<string, string> = {
  call: 'Call',
  send_brochure: 'Brochure',
  schedule_viewing: 'Viewing',
  after_viewing: 'After viewing',
  payment_info: 'Payment info',
  contract: 'Contract',
  other: 'Task',
};
export const TASK_DUE_COLORS: Record<TaskTab, string> = {
  over: 'var(--k-FF9C9C)',
  today: 'var(--k-F3D48C)',
  up: 'var(--k-A3ACC6)',
  done: 'var(--k-4BE39A)',
};

// ── URL state ─────────────────────────────────────────────────────────────────────────────────────────────────

export type ScheduleQuery = {
  /** The week's Monday ("2026-11-02"); '' = this week. */
  week: string;
  /** '' = all agents, or `u:<user id>`. */
  agent: string;
  /** The selected visit ("SV-2041"); '' = the week's first. */
  visit: string;
  tasks: TaskTab;
  q: string;
  /** The create form: "1" (empty) or a lead's ID (CrmLead's "+ Schedule": `?lead=GS-000123`). */
  create: string;
};
export const DEFAULT_SCHEDULE_QUERY: ScheduleQuery = {
  week: '',
  agent: '',
  visit: '',
  tasks: 'over',
  q: '',
  create: '',
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};

export function parseScheduleQuery(p: Params): ScheduleQuery {
  const agent = read(p, 'agent');
  const visit = read(p, 'visit').toUpperCase();
  const tasks = read(p, 'tasks');
  const lead = read(p, 'lead').toUpperCase();
  return {
    week: weekKey(read(p, 'week')),
    agent: /^u:[0-9a-f-]{36}$/.test(agent) ? agent : '',
    visit: /^SV-\d{1,10}$/.test(visit) ? visit : '',
    tasks: TASK_TABS.some(([k]) => k === tasks) ? (tasks as TaskTab) : 'over',
    q: read(p, 'q').slice(0, 80),
    create: /^GS-\d{6}$/.test(lead) ? lead : read(p, 'new') === '1' ? '1' : '',
  };
}

export function scheduleSearch(q: Partial<ScheduleQuery>): string {
  const full = { ...DEFAULT_SCHEDULE_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.week) out.set('week', full.week);
  if (full.agent) out.set('agent', full.agent);
  if (full.visit) out.set('visit', full.visit);
  if (full.tasks !== 'over') out.set('tasks', full.tasks);
  if (full.q) out.set('q', full.q);
  if (full.create === '1') out.set('new', '1');
  else if (full.create) out.set('lead', full.create);
  const s = out.toString();
  return s ? `?${s}` : '';
}
export const scheduleHref = (q: Partial<ScheduleQuery> = {}) => `/admin/schedule${scheduleSearch(q)}`;

// ── Views ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** One card of the calendar (the design's `e`). */
export type VisitCard = {
  id: string;
  status: VisitStatusKey;
  who: string;
  /** "10:00–11:00" */
  time: string;
  /** "Sarbet · B-0804" */
  unit: string;
  top: number;
  h: number;
  /** [lane, lanes] when visits overlap in the column. */
  lane: [number, number];
  /** The design's animation delay ("0.06"). */
  d: string;
  aria: string;
  /** site_visits.updated_at: a local change is shown until the server's copy moves on. */
  version: string;
};
export type DayView = { dow: string; n: number; today: boolean; date: string; evs: VisitCard[] };
export type AgentOption = { value: string; label: string };

/** The selected visit ("Visit details"). */
export type VisitDetail = {
  id: string;
  status: VisitStatusKey;
  who: string;
  leadId: string;
  /** The lead's profile, when the user may open it. */
  leadHref: string | null;
  leadName: string;
  leadStage: string;
  unit: string;
  unitHref: string | null;
  /** "Mon 2 Nov 2026" */
  date: string;
  /** "10:00–11:00 Addis time" (+ " · 09:00 Toronto time" for a visitor abroad) */
  time: string;
  kind: string;
  type: VisitTypeKey;
  agentIni: string;
  agentCls: string;
  agentName: string;
  /** `u:<id>` or ''. */
  agent: string;
  notes: string;
  outcome: string;
  /** ISO instant, Addis date ("2026-11-02"), start ("10:00"), length (min). */
  at: string;
  dateValue: string;
  timeValue: string;
  minutes: number;
  timeZone: string | null;
  /** The person may change it (status, outcome, reschedule): visits.edit on the visit. */
  canEdit: boolean;
  /** May pick another agent (Sales Manager and above). */
  canReassign: boolean;
  /** May add the lead's follow-up and move its stage (pipeline.edit on the lead). */
  canEditLead: boolean;
  /** "Send reminder": WhatsApp click-to-chat with the reminder text (full phone: the sales roles only). */
  waHref: string | null;
  /** The reminders the agent got ("Agent reminded 24 h before · Sun 1 Nov 10:00"). */
  reminders: string[];
  version: string;
};

export type TaskItem = {
  id: number;
  leadId: string;
  type: string;
  title: string;
  /** "Abel Girma · GS-000123" */
  lead: string;
  leadHref: string | null;
  prop: string;
  agentName: string;
  due: string;
  tab: Exclude<TaskTab, 'done'>;
  done: boolean;
  canEdit: boolean;
  version: string;
};

/** The create form's choices. */
export type CreateOptions = {
  leads: { id: string; label: string; property: string; agent: string }[];
  properties: { value: string; label: string }[];
  agents: AgentOption[];
  /** The agent can only book for themselves. */
  agentFixed: boolean;
  defaults: { lead: string; property: string; agent: string; date: string; time: string };
};

export type ScheduleData = {
  query: ScheduleQuery;
  /** This week's Monday, the shown week's, its name ("This week · 2–7 Nov") and the subtitle's ("this week"). */
  week: { key: string; label: string; phrase: string; prev: string; next: string; thisWeek: string };
  weeks: { label: string; week: string; on: boolean; extra: boolean }[];
  days: DayView[];
  visitCount: number;
  /** Roles that see every visit pick an agent; an agent sees their own (the select shows them, disabled). */
  agents: AgentOption[];
  agentLocked: boolean;
  selected: VisitDetail | null;
  /** Every visit of the week (and the selected one), by ID: a click on a card shows it at once. */
  details: Record<string, VisitDetail>;
  tasks: { tabs: { key: TaskTab; label: string; n: number }[]; items: TaskItem[] };
  canCreate: boolean;
  create: CreateOptions | null;
  /** The Addis date and time now (the forms' minimum). */
  today: string;
  generatedAt: string;
};

/** What the visit endpoints answer (`patch` is applied at once, keyed to the visit's `version`). */
export type VisitPatch = Partial<Pick<VisitDetail, 'status' | 'outcome' | 'agent' | 'at' | 'minutes'>> & { id: string };
export type VisitAnswer =
  | { ok: true; message: string; id?: string; href?: string; patch?: VisitPatch }
  | { ok: false; error: string; message: string; errors?: Record<string, string> };

export const formatHm = hhmm;
export const dayKey = addisDate;
