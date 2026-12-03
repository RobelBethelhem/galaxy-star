// The Leads inbox's URL state (/admin/leads): the source tab, search, status, owner, the attribution filters, the sort,
// the selected lead and the "New lead" form. Pure: the server page parses it, the client island writes it.
//
//   /admin/leads?tab=prop&q=bole&status=all&owner=u:<id>&source=instagram&lead=GS-000131
//
// Defaults are left out of the URL (status=open, tab=all, sort=newest).
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { INBOX_GROUPS, type InboxGroup } from '@/lib/capture-forms';
import type { LeadChannel, LeadSource } from '@/server/db/schema/_shared';

// The enum values, from the browser-safe label maps (the schema module pulls in Drizzle).
const LEAD_SOURCES = Object.keys(SOURCE_LABELS) as LeadSource[];
const LEAD_CHANNELS = Object.keys(CHANNEL_LABELS) as LeadChannel[];

/** The design's status segment: Open (new or contacted, not in nurture), Nurture (the nurture desk), All. */
export const STATUS_FILTERS = ['open', 'nurture', 'all'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
/** Not in the design's controls: newest first (the design's order), oldest first, most urgent first. */
export const SORTS = ['newest', 'oldest', 'sla'] as const;
export type InboxSort = (typeof SORTS)[number];
export type InboxTab = 'all' | InboxGroup;

export type InboxQuery = {
  tab: InboxTab;
  q: string;
  status: StatusFilter;
  /** '' anyone · 'none' unassigned · 'u:<user id>' a person · 't:<team id>' a desk or team. */
  owner: string;
  /** The original source (platform), its channel and campaign (docs/lead-attribution.md §1). */
  source: LeadSource | '';
  channel: LeadChannel | '';
  campaign: string;
  sort: InboxSort;
  /** The lead shown in the panel. */
  lead: string | null;
  /** The "New lead" form is open. */
  create: boolean;
};

export const DEFAULT_QUERY: InboxQuery = {
  tab: 'all',
  q: '',
  status: 'open',
  owner: '',
  source: '',
  channel: '',
  campaign: '',
  sort: 'newest',
  lead: null,
  create: false,
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};
const oneOf = <T extends string>(list: readonly T[], v: string, fallback: T): T =>
  (list as readonly string[]).includes(v) ? (v as T) : fallback;

export const LEAD_ID = /^GS-\d{6}$/;
const OWNER = /^(none|u:[0-9a-f-]{36}|t:[a-z0-9-]{1,32})$/;

export function parseInboxQuery(p: Params): InboxQuery {
  const lead = read(p, 'lead').toUpperCase();
  const owner = read(p, 'owner');
  return {
    tab: oneOf<InboxTab>(['all', ...(Object.keys(INBOX_GROUPS) as InboxGroup[])], read(p, 'tab'), 'all'),
    q: read(p, 'q').slice(0, 80),
    status: oneOf(STATUS_FILTERS, read(p, 'status'), 'open'),
    owner: OWNER.test(owner) ? owner : '',
    source: oneOf<LeadSource | ''>(LEAD_SOURCES, read(p, 'source'), ''),
    channel: oneOf<LeadChannel | ''>(LEAD_CHANNELS, read(p, 'channel'), ''),
    campaign: read(p, 'campaign').slice(0, 120),
    sort: oneOf(SORTS, read(p, 'sort'), 'newest'),
    lead: LEAD_ID.test(lead) ? lead : null,
    create: read(p, 'new') === '1',
  };
}

/** The query string (with "?", or '' when everything is the default). */
export function inboxSearch(q: Partial<InboxQuery>): string {
  const full = { ...DEFAULT_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.tab !== 'all') out.set('tab', full.tab);
  if (full.q) out.set('q', full.q);
  if (full.status !== 'open') out.set('status', full.status);
  if (full.owner) out.set('owner', full.owner);
  if (full.source) out.set('source', full.source);
  if (full.channel) out.set('channel', full.channel);
  if (full.campaign) out.set('campaign', full.campaign);
  if (full.sort !== 'newest') out.set('sort', full.sort);
  if (full.lead) out.set('lead', full.lead);
  if (full.create) out.set('new', '1');
  const s = out.toString();
  return s ? `?${s}` : '';
}

export const inboxHref = (q: Partial<InboxQuery> = {}) => `/admin/leads${inboxSearch(q)}`;

/** The "Came from" filter (one select for the three attribution filters): `source:instagram`, `channel:…`, `campaign:…`. */
export function cameFromValue(q: Pick<InboxQuery, 'source' | 'channel' | 'campaign'>): string {
  if (q.source) return `source:${q.source}`;
  if (q.channel) return `channel:${q.channel}`;
  if (q.campaign) return `campaign:${q.campaign}`;
  return '';
}
export function cameFromPatch(value: string): Pick<InboxQuery, 'source' | 'channel' | 'campaign'> {
  const [kind, ...rest] = value.split(':');
  const v = rest.join(':');
  return {
    source: kind === 'source' ? oneOf<LeadSource | ''>(LEAD_SOURCES, v, '') : '',
    channel: kind === 'channel' ? oneOf<LeadChannel | ''>(LEAD_CHANNELS, v, '') : '',
    campaign: kind === 'campaign' ? v.slice(0, 120) : '',
  };
}
