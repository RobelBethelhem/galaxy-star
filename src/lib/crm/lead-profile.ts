// What the customer profile renders (design/CrmLead.dc.html `renderVals()`), as the server builds it
// (src/server/leads/profile.ts) and the client island shows it (src/components/crm/lead/lead-profile.tsx). Pure and
// browser-safe: the view types, the option lists both sides share and the stepper's logic.
import type { LeadStage } from '@/server/db/schema/_shared';
import type { Fact } from './leads-view';

/** The stepper's seven steps (the design's `names`); "lost" is a state on top of them. */
export const STAGE_STEPS = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation', 'reserved', 'sold'] as const;
export type StepStage = (typeof STAGE_STEPS)[number];
export const STAGE_LABELS: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  site_visit: 'Site visit',
  negotiation: 'Negotiation',
  reserved: 'Reserved',
  sold: 'Sold',
  lost: 'Lost',
};
/** Stages the stepper may set; Reserved and Sold follow the unit's reservation or sale (Units & reservations). */
export const OPEN_STAGES = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation'] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];

/** The design's loss reasons ("Mark lost"); `leads.lost_reason` holds the key. */
export const LOST_REASONS = {
  budget: 'Budget too low',
  competitor: 'Bought elsewhere / competitor',
  location: 'Location not suitable',
  financing: 'Financing not available',
  no_response: 'No response after 5 attempts',
  timing: 'Timing — not buying now',
  other: 'Other',
} as const;
export type LostReason = keyof typeof LOST_REASONS;
export const lostReasonLabel = (key: string | null | undefined): string =>
  key ? ((LOST_REASONS as Record<string, string>)[key] ?? key) : '';

/** "Log activity" tabs: [kind, tab label, the button's word, placeholder] (the design's `tabDefs`). */
export const ACTIVITY_TABS = [
  ['note', 'Note', 'note', 'Add a sales note — what was discussed, objections, next step…'],
  ['call', 'Call log', 'call log', 'Call outcome, duration, what was agreed…'],
  ['whatsapp', 'WhatsApp', 'WhatsApp log', 'Paste or summarise the WhatsApp conversation…'],
  ['email', 'Email', 'email log', 'Subject and summary of the email sent…'],
  ['task', 'Task', 'task', 'Describe the task…'],
] as const;
export type ActivityKind = (typeof ACTIVITY_TABS)[number][0];
export const ACTIVITY_KINDS = ACTIVITY_TABS.map((t) => t[0]) as ActivityKind[];

/** "Add next action" chips (the design's `actions`) → task kinds. */
export const NEXT_ACTIONS = {
  call: 'Call customer',
  send_brochure: 'Send brochure',
  schedule_viewing: 'Schedule viewing',
  after_viewing: 'Follow up after viewing',
  payment_info: 'Send payment information',
} as const;
export type NextAction = keyof typeof NEXT_ACTIONS;

export const PRIORITY_LABELS = { high: 'High', medium: 'Medium', low: 'Low' } as const;
export type Priority = keyof typeof PRIORITY_LABELS;

/** What the follow-up card's buttons do: done, undo, or move the due time ("Tomorrow 18:00", "Next week"). */
export const TASK_ACTIONS = ['done', 'undo', 'tomorrow', 'week'] as const;
export type TaskAction = (typeof TASK_ACTIONS)[number];

/** One entry of the activity timeline: a CRM activity, or a step of the person's website journey (`web`). */
export type TimelineItem = {
  /** `a:<activity id>` · `w:<visitor event id>` · `j:<lead id>` (a stored journey without times). */
  id: string;
  title: string;
  /** "1 Nov, 09:12" or "just now". */
  when: string;
  /** "Selam T.", "System", "Website", "Facebook Lead Ad". */
  by: string;
  text: string;
  /** The dot: '' grey, 'g' gold, 'r' red, 'gr' green. */
  tone: '' | 'g' | 'r' | 'gr';
  web: boolean;
  /** ISO time, newest first. */
  at: string;
};

/** The "Next follow-up" card: the earliest open task (or the one just marked done). */
export type TaskView = {
  id: number;
  title: string;
  /** "Assigned to Yonas K. · created by system" */
  sub: string;
  /** "Overdue 1 day", "Tomorrow 18:00", "Mon 9 Nov", "Done". */
  due: string;
  late: boolean;
  done: boolean;
};

export type VisitView = { title: string; sub: string; status: string; pillCls: string; blue: boolean };

export type PropertyView = {
  title: string;
  sub: string;
  /** The unit's status as Units & reservations sets it (read-only here). */
  status: string | null;
  pillCls: string;
  href: string;
};

export type ReservationView = {
  unit: string;
  /** The unit in Units & reservations' URL (`?unit=`): its code, or `<project>:<code>` when the code is shared. */
  unitKey: string;
  until: string;
  startsOn: string;
  expiresOn: string;
  agent: string;
  expired: boolean;
};

export type LeadProfile = {
  id: string;
  name: string;
  ini: string;
  stage: LeadStage;
  /** The stage before it was lost (the stepper shows the steps up to it greyed). */
  lostFrom: StepStage;
  lostReason: string | null;
  priority: Priority;
  /** "GS-000123 · Diaspora buyer · Washington DC, USA · created 29 Oct 2026 from Facebook Lead Ad" */
  sub: string;
  contact: {
    phone: string;
    whatsapp: string;
    verified: boolean;
    email: string;
    prefers: string;
    language: string;
    timeZone: string;
    telHref: string | null;
    waHref: string | null;
    mailHref: string | null;
  };
  details: { company: string | null; purpose: string; budget: string };
  /** The agent select: '' · 'u:<id>' · 't:<id>'. */
  ownerValue: string;
  owners: { value: string; label: string }[];
  property: PropertyView | null;
  /** The unit a reservation would hold ("PH-1801"), for the Reservation card's copy. */
  unitCode: string | null;
  /** Its ID: "Confirm reservation" reserves it through Units & reservations' API (src/server/inventory/*). */
  unitId: string | null;
  attribution: {
    /** The design's five rows: Source, Campaign, First touch, Last touch, Pages viewed. */
    facts: Fact[];
    /** Additions (data-qa-extra): channel, ad or post, tracked link, latest source at the enquiry, referrer, device. */
    extra: Fact[];
    /** The `.utm` box: utm_source=…, landing=… */
    utm: Fact[];
    note: string;
    /** Each visit (session) with its source and pages viewed (addition). */
    visits: Fact[];
  };
  timeline: TimelineItem[];
  task: TaskView | null;
  visits: VisitView[];
  reservation: ReservationView | null;
  scheduleHref: string;
  inventoryHref: string;
  /** "Release reservation…": the reserved unit in Units & reservations with its release dialog open. */
  releaseHref: string | null;
  /** Date inputs' defaults (Addis Ababa days, YYYY-MM-DD): the next action (tomorrow), a reservation (today, +7). */
  dates: { tomorrow: string; today: string; inAWeek: string };
  perms: {
    /** Stages, lost, activities, tasks, priority (pipeline.edit on this lead). */
    edit: boolean;
    assign: boolean;
    reopen: boolean;
    /** Reserve the unit for this lead (`units.status`: Sales Manager and above, an agent on their own lead). */
    reserve: boolean;
  };
  /** leads.updated_at: a local change is shown until the server's copy moves on. */
  version: string;
};

/** What a successful action changes on screen until the refreshed server data arrives. */
export type ProfilePatch = Partial<
  Pick<LeadProfile, 'stage' | 'lostFrom' | 'lostReason' | 'priority' | 'ownerValue'>
> & {
  task?: TaskView | null;
};

export type ProfileResult =
  | { ok: true; message: string; patch?: ProfilePatch; events?: TimelineItem[] }
  | { ok: false; error: string; message?: string; errors?: Record<string, string> };

// ── The stepper (the design's `steps`, `stageName`, `stagePill`) ──────────────────────────────────────────────

export function stepIndex(stage: LeadStage, lostFrom: StepStage): number {
  return STAGE_STEPS.indexOf(stage === 'lost' ? lostFrom : stage);
}

export function stepsView(stage: LeadStage, lostFrom: StepStage) {
  const lost = stage === 'lost';
  const idx = stepIndex(stage, lostFrom);
  return STAGE_STEPS.map((key, i) => ({
    key,
    label: STAGE_LABELS[key],
    cur: !lost && i === idx ? 'step' : 'false',
    cls: 'stp' + (lost ? (i <= idx ? ' lost' : '') : i < idx ? ' done' : i === idx ? ' cur' : ''),
  }));
}

export function stagePill(stage: LeadStage, lostFrom: StepStage): [string, string] {
  if (stage === 'lost') return ['Lost', 'p p-lost'];
  const idx = stepIndex(stage, lostFrom);
  return [STAGE_LABELS[STAGE_STEPS[idx]!], idx >= 5 ? 'p p-res' : 'p p-neg'];
}
