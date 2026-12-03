// The Dashboard's URL state and what it renders (design/CrmDashboard.dc.html `renderVals()`), as the server builds it
// (src/server/reports/dashboard.ts) and the client island shows it (src/components/crm/dashboard/dashboard-view.tsx).
// Pure and browser-safe.
//
//   /admin/dashboard?range=7d&agent=u:<user id>
//
// Defaults are left out of the URL (the design's "30 days", every sales person).
import { DEFAULT_RANGE, RANGE_KEYS, type RangeKey } from './period';

export type DashboardQuery = {
  range: RangeKey;
  /** '' every sales person · 'u:<user id>' one (an addition: roles that see every lead). */
  agent: string;
};

export const DEFAULT_DASHBOARD_QUERY: DashboardQuery = { range: DEFAULT_RANGE, agent: '' };

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};
const AGENT = /^u:[0-9a-f-]{36}$/;

export function parseDashboardQuery(p: Params): DashboardQuery {
  const range = read(p, 'range');
  const agent = read(p, 'agent');
  return {
    range: (RANGE_KEYS as string[]).includes(range) ? (range as RangeKey) : DEFAULT_RANGE,
    agent: AGENT.test(agent) ? agent : '',
  };
}

export function dashboardHref(q: Partial<DashboardQuery> = {}): string {
  const full = { ...DEFAULT_DASHBOARD_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.range !== DEFAULT_RANGE) out.set('range', full.range);
  if (full.agent) out.set('agent', full.agent);
  const s = out.toString();
  return `/admin/dashboard${s ? `?${s}` : ''}`;
}

// ── What the page renders ─────────────────────────────────────────────────────────────────────────────────────

/** One KPI card. `n` counts up from 0 as the design's do (null: a figure the role doesn't see, shown as "—"). */
export type KpiView = {
  key: 'properties' | 'new' | 'qualified' | 'visits' | 'reservations' | 'sales' | 'pipeline' | 'overdue';
  label: string;
  n: number | null;
  /** How `n` is written: a count, or money ("ETB 204.4M", "ETB 1.42B"). */
  kind: 'int' | 'etb';
  /** "+18%", "-5%", "+2", or ''. */
  delta: string;
  note: string;
  /** Null when the role can't open the screen it points to. */
  href: string | null;
  alert: boolean;
};

/** One week of the trend chart: leads that came in that week, and how many of them reached Qualified. */
export type TrendWeek = { label: string; n: number; q: number };
/** A funnel stage: the period's leads that reached it. */
export type FunnelRow = { label: string; v: number };
/** A source of the period's leads: how many, and how many reached Qualified. */
export type SourceRow = { label: string; v: number; q: number };

export type RecentLead = {
  id: string;
  name: string;
  /** "12 min ago" */
  when: string;
  prop: string;
  src: string;
  camp: string;
  agent: string;
  ini: string;
  avCls: string;
  status: string;
  stCls: string;
  /** "Today 16:30", "Overdue 1 day", "Lost · budget", "No follow-up". */
  due: string;
  dueColor: string;
};

export type FollowUp = {
  id: number;
  leadId: string;
  title: string;
  /** "Abel Girma · GS-000123" */
  who: string;
  agent: string;
  /** "Overdue 1 day", "Today 16:30", "Tomorrow 10:00" (as if open: a done one shows "Done"). */
  due: string;
  late: boolean;
  done: boolean;
  /** May the user tick it (pipeline.edit on the lead)? */
  canEdit: boolean;
  /** tasks.updated_at: a local tick is shown until the server's copy moves on. */
  version: string;
};

export type VisitRow = {
  id: string;
  dow: string;
  day: string;
  /** "10:00", "18:00 · video" */
  time: string;
  who: string;
  prop: string;
  agent: string;
  status: string;
  pCls: string;
};

export type FeedItem = { id: string; t: string; s: string };

export type TopProperty = {
  key: string;
  name: string;
  status: string;
  pCls: string;
  /** Enquiries, site visits and reservations in the period. */
  e: number;
  v: number;
  r: number;
};

export type InventoryView = { total: number; available: number; reserved: number; sold: number };
export type LatestProperty = { id: string; name: string; sub: string; status: string; pCls: string };

export type TeamMember = {
  id: string;
  name: string;
  ini: string;
  avCls: string;
  role: string;
  /** Active leads (New … Reserved), overdue follow-ups, and site visits this week. */
  leads: number;
  od: number;
  vis: number;
};

/** Where the cards link; null when the role can't open that screen (the link is shown disabled). */
export type DashboardLinks = {
  pipeline: string | null;
  reports: string | null;
  leadGen: string | null;
  inventory: string | null;
  schedule: string | null;
  /** "All tasks →": every open follow-up (the Pipeline's list by next follow-up, until CrmSchedule is ported). */
  tasks: string | null;
};

export type DashboardData = {
  query: DashboardQuery;
  /** ISO; "Live · updated just now" counts from it. */
  generatedAt: string;
  /** "Wednesday 4 November 2026" */
  dateText: string;
  /** "Last 30 days" */
  rangeTitle: string;
  /** The design's banner for the role in effect (null for Super Admin and Sales Manager). */
  banner: string | null;
  kpis: KpiView[];
  trend: TrendWeek[];
  funnel: FunnelRow[];
  lost: number;
  /** Does the role see leads at all? (A Content Editor doesn't: the funnel shows "—".) */
  seesLeads: boolean;
  sources: SourceRow[];
  recent: RecentLead[];
  followUps: { items: FollowUp[]; overdue: number; today: number };
  visits: VisitRow[];
  feed: FeedItem[];
  top: TopProperty[];
  inventory: InventoryView;
  latest: LatestProperty[];
  team: TeamMember[];
  /** The Agent filter's people ('u:<id>'); empty when the role sees only its own leads (no filter shown). */
  agents: { value: string; label: string }[];
  links: DashboardLinks;
};

// ── Formatting and chart geometry (the design's helpers) ──────────────────────────────────────────────────────

/**
 * A KPI's money, short enough for its card: "ETB 1.42B" from a billion (the design's pipeline value), "ETB 204M" from
 * 100 million, else "ETB 58.5M".
 */
export function etbShort(etb: number): string {
  if (etb >= 1_000_000_000) return `ETB ${(etb / 1_000_000_000).toFixed(2)}B`;
  if (etb >= 100_000_000) return `ETB ${Math.round(etb / 1_000_000)}M`;
  return `ETB ${(etb / 1_000_000).toFixed(1)}M`;
}

/** A KPI's value as written, `p` of the way through its count-up (1 = the figure itself). */
export function kpiText(k: Pick<KpiView, 'n' | 'kind'>, p = 1): string {
  if (k.n === null) return '—';
  const v = p >= 1 ? k.n : k.n * p;
  return k.kind === 'etb' ? etbShort(v) : String(Math.round(v));
}

/** "+18%" / "-5%" against the previous period ('' with nothing to compare; "+3" when it had none). */
export function percentDelta(now: number, before: number): string {
  if (before === 0) return now > 0 ? `+${now}` : '';
  const d = Math.round(((now - before) / before) * 100);
  return `${d < 0 ? '' : '+'}${d}%`;
}

/** "+2" / "-1" / "+0" */
export const countDelta = (now: number, before: number) => `${now - before < 0 ? '' : '+'}${now - before}`;

/** The chart's top gridline: the smallest of 4 × (1, 2, 5, 10, 20, 50 …) that holds the largest week (the design: 40). */
export function chartTop(max: number): number {
  for (let mag = 1; ; mag *= 10) {
    for (const s of [1, 2, 2.5, 5]) {
      const step = s * mag;
      if (Number.isInteger(step) && step * 4 >= max) return step * 4;
    }
  }
}
