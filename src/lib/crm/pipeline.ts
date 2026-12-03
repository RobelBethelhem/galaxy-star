// The Pipeline's URL state and what it renders (design/CrmPipeline.dc.html `renderVals()`), as the server builds it
// (src/server/leads/pipeline.ts) and the client island shows it (src/components/crm/pipeline/pipeline-board.tsx). Pure
// and browser-safe.
//
//   /admin/pipeline?view=list&owner=u:<id>&source=instagram&priority=high&due=over&saved=hot&q=bole&sort=value
//
// Defaults are left out of the URL (the board, every owner and source, any priority, every due date, "All leads",
// sorted by stage).
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import type { LeadChannel, LeadSource, LeadStage } from '@/server/db/schema/_shared';
import { LOST_REASONS, type LostReason, type Priority } from './lead-profile';
import type { OptionGroup, OwnerOption } from './leads-view';

const LEAD_SOURCES = Object.keys(SOURCE_LABELS) as LeadSource[];
const LEAD_CHANNELS = Object.keys(CHANNEL_LABELS) as LeadChannel[];

/** The board's eight columns (the design's `stages`): name, colour, hint, and the status pill of the list view. */
export const PIPELINE_STAGES = [
  { key: 'new', name: 'New', color: 'var(--k-9FB0FF)', hint: 'awaiting first action', pill: 'p p-new' },
  { key: 'contacted', name: 'Contacted', color: 'var(--k-7FD3F7)', hint: 'first contact made', pill: 'p p-con' },
  { key: 'qualified', name: 'Qualified', color: 'var(--k-C9A7FF)', hint: 'budget & need confirmed', pill: 'p p-qual' },
  {
    key: 'site_visit',
    name: 'Site visit',
    color: 'var(--k-F3D48C)',
    hint: 'viewing booked or done',
    pill: 'p p-visit',
  },
  { key: 'negotiation', name: 'Negotiation', color: 'var(--k-FFB38A)', hint: 'discussing terms', pill: 'p p-neg' },
  { key: 'reserved', name: 'Reserved', color: 'var(--k-F7C25A)', hint: 'unit held for lead', pill: 'p p-res' },
  { key: 'sold', name: 'Sold', color: 'var(--k-4BE39A)', hint: 'sale completed', pill: 'p p-sold' },
  { key: 'lost', name: 'Lost', color: 'var(--k-A3ACC6)', hint: 'reason captured', pill: 'p p-lost' },
] as const satisfies readonly { key: LeadStage; name: string; color: string; hint: string; pill: string }[];

export const STAGE_ORDER = PIPELINE_STAGES.map((s) => s.key) as LeadStage[];
export const stageIndex = (s: LeadStage) => STAGE_ORDER.indexOf(s);
export const stageName = (s: LeadStage) => PIPELINE_STAGES[stageIndex(s)]!.name;
/** The column after `s` (none after Lost). */
export const nextStage = (s: LeadStage): LeadStage | null => STAGE_ORDER[stageIndex(s) + 1] ?? null;

/** The design's saved views. */
export const SAVED_VIEWS = [
  ['all', 'All leads'],
  ['mine', 'My leads'],
  ['hot', 'High priority'],
  ['diaspora', 'Diaspora'],
  ['web', 'From website'],
] as const;
export type SavedView = (typeof SAVED_VIEWS)[number][0];
/** The design's "Follow-up due" segment. */
export const DUE_FILTERS = [
  ['all', 'All'],
  ['over', 'Overdue'],
  ['today', 'Today'],
  ['week', 'This week'],
] as const;
export type DueFilter = (typeof DUE_FILTERS)[number][0];
export const PRIORITY_NAMES: Record<Priority, 'High' | 'Medium' | 'Low'> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
/** The design's priority colours. */
export const PRIORITY_COLORS: Record<Priority, string> = {
  high: 'var(--k-FF9C9C)',
  medium: 'var(--k-F7C25A)',
  low: 'var(--k-9FB0FF)',
};
/** Not in the design's controls (an addition in the list view): stage order (the design's), and five more. */
export const PIPELINE_SORTS = {
  stage: 'Stage',
  newest: 'Newest first',
  oldest: 'Oldest first',
  due: 'Next follow-up',
  value: 'Highest value',
  name: 'Name A–Z',
} as const;
export type PipelineSort = keyof typeof PIPELINE_SORTS;

/** Where a card's follow-up stands: the design's `dueK` (overdue cards are `hot`). */
export type DueKind = 'over' | 'today' | 'week' | 'later';
export const DUE_COLORS: Record<DueKind, string> = {
  over: 'var(--k-FF9C9C)',
  today: 'var(--k-F3D48C)',
  week: 'var(--k-A3ACC6)',
  later: 'var(--k-A3ACC6)',
};

/** The card's word for a loss reason ("Lost · budget", "Lost · chose competitor", as the design writes them). */
export const LOST_SHORT: Record<LostReason, string> = {
  budget: 'budget',
  competitor: 'chose competitor',
  location: 'location',
  financing: 'financing',
  no_response: 'no response',
  timing: 'timing',
  other: 'other reason',
};
export const lostDue = (reason: string | null | undefined) =>
  `Lost · ${reason && reason in LOST_SHORT ? LOST_SHORT[reason as LostReason] : 'reason needed'}`;
export { LOST_REASONS };

export type PipelineQuery = {
  view: 'board' | 'list';
  q: string;
  /** '' every owner · 'none' no sales person · 'u:<user id>' a person. */
  owner: string;
  /** The "Came from" filter (the design's Source select): platform, channel or campaign. */
  source: LeadSource | '';
  channel: LeadChannel | '';
  campaign: string;
  priority: Priority | '';
  due: DueFilter;
  saved: SavedView;
  sort: PipelineSort;
};

export const DEFAULT_PIPELINE_QUERY: PipelineQuery = {
  view: 'board',
  q: '',
  owner: '',
  source: '',
  channel: '',
  campaign: '',
  priority: '',
  due: 'all',
  saved: 'all',
  sort: 'stage',
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};
const oneOf = <T extends string>(list: readonly T[], v: string, fallback: T): T =>
  (list as readonly string[]).includes(v) ? (v as T) : fallback;
const OWNER = /^(none|u:[0-9a-f-]{36})$/;

export function parsePipelineQuery(p: Params): PipelineQuery {
  const owner = read(p, 'owner');
  return {
    view: read(p, 'view') === 'list' ? 'list' : 'board',
    q: read(p, 'q').slice(0, 80),
    owner: OWNER.test(owner) ? owner : '',
    source: oneOf<LeadSource | ''>(LEAD_SOURCES, read(p, 'source'), ''),
    channel: oneOf<LeadChannel | ''>(LEAD_CHANNELS, read(p, 'channel'), ''),
    campaign: read(p, 'campaign').slice(0, 120),
    priority: oneOf<Priority | ''>(['high', 'medium', 'low'], read(p, 'priority'), ''),
    due: oneOf(
      DUE_FILTERS.map((d) => d[0]),
      read(p, 'due'),
      'all',
    ),
    saved: oneOf(
      SAVED_VIEWS.map((v) => v[0]),
      read(p, 'saved'),
      'all',
    ),
    sort: oneOf(Object.keys(PIPELINE_SORTS) as PipelineSort[], read(p, 'sort'), 'stage'),
  };
}

/** The query string (with "?", or '' when everything is the default). */
export function pipelineSearch(q: Partial<PipelineQuery>): string {
  const full = { ...DEFAULT_PIPELINE_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.view === 'list') out.set('view', 'list');
  if (full.q) out.set('q', full.q);
  if (full.owner) out.set('owner', full.owner);
  if (full.source) out.set('source', full.source);
  if (full.channel) out.set('channel', full.channel);
  if (full.campaign) out.set('campaign', full.campaign);
  if (full.priority) out.set('priority', full.priority);
  if (full.due !== 'all') out.set('due', full.due);
  if (full.saved !== 'all') out.set('saved', full.saved);
  if (full.sort !== 'stage') out.set('sort', full.sort);
  const s = out.toString();
  return s ? `?${s}` : '';
}
export const pipelineHref = (q: Partial<PipelineQuery> = {}) => `/admin/pipeline${pipelineSearch(q)}`;

/** One lead on the board and in the list (the design's decorated lead). */
export type PipelineCard = {
  id: string;
  name: string;
  /** The company, or where a buyer abroad lives ("Washington DC, USA"), as the design's sample shows it; else ''. */
  company: string;
  /** Full for the sales roles, masked otherwise (contactVisible). */
  phone: string;
  /** The interested property: "Bole Sky Penthouse", "Sarbet Heights · 2 bed". */
  prop: string;
  /** The original source's platform ("Facebook", "Walk-in") and how they came ("Diaspora Q4 · Lead Ad"). */
  src: string;
  camp: string;
  /** "Facebook · lead ads · diaspora_q4" (the source chip's tooltip). */
  origin: string;
  /** The deal's value in ETB: the sale, the reserved unit, the listing's unit, the unit type, else the budget. */
  value: number | null;
  purpose: string;
  /** The sales person's initials ("YK"), '' without one. */
  agent: string;
  agentName: string;
  avCls: string;
  stage: LeadStage;
  priority: Priority;
  /** "Overdue 1 day", "Today 16:30", "Expires 9 Nov", "Lost · budget", "No follow-up". */
  due: string;
  dueK: DueKind;
  /** The follow-up (or reservation expiry) the due text names, ISO; for the "Next follow-up" sort. */
  dueAt: string | null;
  createdAt: string;
  /** May the user move, lose or work on this lead (pipeline.edit on the record)? */
  canEdit: boolean;
  /** leads.updated_at: a local change is shown until the server's copy moves on. */
  version: string;
};

export type PipelinePerms = {
  /** Move cards and mark them lost (on their own leads for "Own records"). */
  edit: boolean;
  /** Assign a card's agent (leads.assign). */
  assign: boolean;
  /** Bulk assign and "Move to next stage" (pipeline.bulk). */
  bulk: boolean;
  export: boolean;
  create: boolean;
};

export type PipelineData = {
  cards: PipelineCard[];
  /** Matching leads when the list was cut at its limit (else cards.length). */
  total: number;
  /** "ETB 120.4M": the open and reserved deals in the user's scope, whatever the filters. */
  activeValue: string;
  /** The sales people (Agent filter, "Assign agent…", "Assign to…"), with their initials and avatar class. */
  agents: (OwnerOption & { ini: string; avCls: string })[];
  cameFrom: OptionGroup[];
  perms: PipelinePerms;
};

/** A card's change after an action, until the refreshed server data arrives. */
export type CardPatch = Partial<Pick<PipelineCard, 'stage' | 'agent' | 'agentName' | 'avCls' | 'due' | 'dueK'>>;

export type PipelineResult =
  | { ok: true; message: string; patch?: Record<string, CardPatch>; done?: string[] }
  | { ok: false; error: string; message?: string; errors?: Record<string, string> };

/** "ETB 21.4M", the design's money (`'ETB ' + sum.toFixed(1) + 'M'`). */
export const etbMillions = (etb: number) => `ETB ${(etb / 1_000_000).toFixed(1)}M`;
/** The list's Budget cell: "ETB 21.4M", "ETB 65M" (the design's `ETB {budget}M`), "—" without a value. */
export const budgetCell = (etb: number | null) => (etb ? `ETB ${Number((etb / 1_000_000).toFixed(1))}M` : '—');
