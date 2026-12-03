// "Reports, roles & audit" (design/CrmReports.dc.html): its URL state, the seven reports as the design names them,
// and what the page renders, as the server builds it (src/server/reports/reports.ts) and the island shows it
// (src/components/crm/reports/reports-view.tsx). Pure and browser-safe.
//
//   /admin/reports?report=source&period=quarter&agent=u:<id>&project=bole&by=campaign&touch=last
//                  &au=user&q=liya&auFrom=2026-10-01&auTo=2026-10-31&aup=2
//
// Defaults are left out of the URL: the design's open report (Lost lead report), the last 30 days, every agent and
// project; the source report by source, first touch; the whole audit log, newest first.
import { REPORT_PERIOD_KEYS, type ReportPeriodKey } from './period';

/** The design's `reps`, in its order: title, description, dimension, measure and the fourth column's heading. */
export const REPORTS = [
  {
    key: 'leads',
    title: 'Lead report',
    desc: 'By date, status, source and agent',
    dim: 'Status',
    measure: 'Leads',
    extraHead: 'Agent with most',
  },
  {
    key: 'property',
    title: 'Property interest',
    desc: 'Leads and enquiries by property',
    dim: 'Property',
    measure: 'Enquiries',
    extraHead: 'Leads → visits',
  },
  {
    key: 'visits',
    title: 'Site visit report',
    desc: 'Scheduled, completed, cancelled',
    dim: 'Outcome',
    measure: 'Visits',
    extraHead: 'Top agent',
  },
  {
    key: 'reservations',
    title: 'Reservation report',
    desc: 'Active, expired, completed',
    dim: 'State',
    measure: 'Reservations',
    extraHead: 'Value',
  },
  {
    key: 'sales',
    title: 'Sales report',
    desc: 'By property, agent and period',
    dim: 'Agent',
    measure: 'Sales',
    extraHead: 'Value',
  },
  {
    key: 'source',
    title: 'Marketing source',
    desc: 'Leads by source and campaign',
    dim: 'Source',
    measure: 'Leads',
    extraHead: 'Qualified',
  },
  {
    key: 'lost',
    title: 'Lost lead report',
    desc: 'Lost leads with reason',
    dim: 'Loss reason',
    measure: 'Lost leads',
    extraHead: 'Most common stage',
  },
] as const;
export type ReportKey = (typeof REPORTS)[number]['key'];
export const REPORT_KEYS = REPORTS.map((r) => r.key) as ReportKey[];
/** The design opens on its seventh report (`rep: 6`). */
export const DEFAULT_REPORT: ReportKey = 'lost';
export const reportDef = (key: ReportKey) => REPORTS.find((r) => r.key === key)!;

/** The source report's grouping and attribution model (additions, docs/lead-attribution.md §6). */
export const SOURCE_GROUPINGS = [
  { key: 'source', label: 'Source', dim: 'Source' },
  { key: 'channel', label: 'Channel', dim: 'Channel' },
  { key: 'campaign', label: 'Campaign', dim: 'Campaign' },
] as const;
export type SourceGrouping = (typeof SOURCE_GROUPINGS)[number]['key'];
export const TOUCH_MODELS = [
  { key: 'first', label: 'First touch' },
  { key: 'last', label: 'Last touch' },
] as const;
export type TouchModel = (typeof TOUCH_MODELS)[number]['key'];

/** The audit log's filter buttons (the design's `auF`); the groups are AUDIT_ACTIONS' (src/server/audit.ts). */
export const AUDIT_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'assign', label: 'Assignments' },
  { key: 'status', label: 'Status' },
  { key: 'res', label: 'Reservations' },
  { key: 'user', label: 'Users & exports' },
] as const;
export type AuditFilter = (typeof AUDIT_FILTERS)[number]['key'];
/** Audit rows per page. */
export const AUDIT_PAGE_SIZE = 25;

export type ReportsQuery = {
  report: ReportKey;
  period: ReportPeriodKey;
  /** A custom range's first and last day (Addis, "2026-10-01"), inclusive. */
  from: string;
  to: string;
  /** '' every sales person · 'u:<user id>' one (roles that see every lead). */
  agent: string;
  /** '' every project · a project id. */
  project: string;
  by: SourceGrouping;
  touch: TouchModel;
  au: AuditFilter;
  /** The top bar's search: narrows the users table and the audit log. */
  q: string;
  auFrom: string;
  auTo: string;
  /** The audit log's page, from 1. */
  aup: number;
};

export const DEFAULT_REPORTS_QUERY: ReportsQuery = {
  report: DEFAULT_REPORT,
  period: '30d',
  from: '',
  to: '',
  agent: '',
  project: '',
  by: 'source',
  touch: 'first',
  au: 'all',
  q: '',
  auFrom: '',
  auTo: '',
  aup: 1,
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};
const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  (options as readonly string[]).includes(value) ? (value as T) : fallback;
const AGENT = /^u:[0-9a-f-]{36}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PROJECT = /^[a-z0-9-]{1,32}$/;

export function parseReportsQuery(p: Params): ReportsQuery {
  const d = DEFAULT_REPORTS_QUERY;
  const page = Number(read(p, 'aup'));
  const date = (key: string) => (DATE.test(read(p, key)) ? read(p, key) : '');
  return {
    report: pick(read(p, 'report'), REPORT_KEYS, d.report),
    period: pick(read(p, 'period'), REPORT_PERIOD_KEYS, d.period),
    from: date('from'),
    to: date('to'),
    agent: AGENT.test(read(p, 'agent')) ? read(p, 'agent') : '',
    project: PROJECT.test(read(p, 'project')) ? read(p, 'project') : '',
    by: pick(
      read(p, 'by'),
      SOURCE_GROUPINGS.map((g) => g.key),
      d.by,
    ),
    touch: pick(
      read(p, 'touch'),
      TOUCH_MODELS.map((m) => m.key),
      d.touch,
    ),
    au: pick(
      read(p, 'au'),
      AUDIT_FILTERS.map((f) => f.key),
      d.au,
    ),
    q: read(p, 'q').slice(0, 100),
    auFrom: date('auFrom'),
    auTo: date('auTo'),
    aup: Number.isInteger(page) && page > 1 && page < 100_000 ? page : 1,
  };
}

/** The query string of `q` (defaults left out), with a leading "?" when not empty. */
export function reportsSearch(q: Partial<ReportsQuery>): string {
  const full = { ...DEFAULT_REPORTS_QUERY, ...q };
  const out = new URLSearchParams();
  for (const key of Object.keys(DEFAULT_REPORTS_QUERY) as (keyof ReportsQuery)[]) {
    const v = full[key];
    if (v !== DEFAULT_REPORTS_QUERY[key] && v !== '') out.set(key, String(v));
  }
  // A custom range's dates only mean something with it.
  if (full.period !== 'custom') {
    out.delete('from');
    out.delete('to');
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}
export const reportsHref = (q: Partial<ReportsQuery> = {}) => `/admin/reports${reportsSearch(q)}`;

/** The report's filters (not the audit log's), as the CSV endpoint reads them. */
export function reportCsvHref(q: ReportsQuery): string {
  const { report, period, from, to, agent, project, by, touch } = q;
  return `/api/crm/reports/${report}/csv${reportsSearch({ period, from, to, agent, project, by, touch })}`;
}
/** The audit log's filters, as its CSV endpoint reads them. */
export function auditCsvHref(q: ReportsQuery): string {
  const { au, q: search, auFrom, auTo } = q;
  return `/api/crm/audit/export${reportsSearch({ au, q: search, auFrom, auTo })}`;
}

// ── What the page renders ─────────────────────────────────────────────────────────────────────────────────────

/** A report row as the design's chart and table show it (`rep.rows`): bar width and share in %, animation delay. */
export type BarRow = { label: string; v: number; extra: string; w: string; share: number; d: string };

/** The design's `rep` row maths: bar width against the largest value, share of the total, a staggered delay. */
export function barRows(rows: { label: string; v: number; extra: string }[]): { total: number; rows: BarRow[] } {
  const total = rows.reduce((a, r) => a + r.v, 0);
  const max = Math.max(0, ...rows.map((r) => r.v));
  return {
    total,
    rows: rows.map((r, i) => ({
      ...r,
      w: max ? ((r.v / max) * 100).toFixed(1) : '0.0',
      share: total ? Math.round((r.v / total) * 100) : 0,
      d: (i * 0.06).toFixed(2),
    })),
  };
}

/** One group of the source report's table from source to sales (an addition): counts, value and costs as text. */
export type FunnelRow = {
  label: string;
  leads: number;
  qualified: number;
  visits: number;
  reservations: number;
  sales: number;
  value: string;
  spend: string;
  cpl: string;
  cpql: string;
  cps: string;
};

export type ReportView = {
  key: ReportKey;
  title: string;
  dim: string;
  measure: string;
  extraHead: string;
  total: number;
  rows: BarRow[];
  /** Shown instead of bars when the report has no rows ("No sales in this period."). */
  empty: string | null;
  /** The source report: from source to sales, with spend and costs (docs/lead-attribution.md §6). */
  funnel: { rows: FunnelRow[]; total: FunnelRow; note: string | null } | null;
  /** "Last 30 days", "1 Oct – 31 Oct". */
  periodTitle: string;
};

export type Option = { value: string; label: string };

/** A cell of the permission matrix (the design's `L`): its class and word. */
export type MatrixCell = { cls: string; label: string };
export type MatrixView = { roles: string[]; rows: { name: string; cells: MatrixCell[] }[] };

export type UserRow = {
  id: string;
  name: string;
  ini: string;
  /** The avatar's colour (a CSS value). */
  color: string;
  email: string;
  role: string;
  /** "On" / "Off" and its pill. */
  twoStep: string;
  twoStepCls: string;
  /** "now", "4 min ago", "yesterday", "invited · link valid until 8 Nov", "not invited yet", "deactivated". */
  last: string;
  /** An account without a password: invited (link still valid), its invitation expired, or never invited. */
  state: 'active' | 'invited' | 'expired' | 'uninvited' | 'inactive';
  /** The signed-in person: no role change or deactivation of themself. */
  self: boolean;
  /** The only active Super Admin: can't be demoted or deactivated. */
  lastAdmin: boolean;
  twoFactorEnabled: boolean;
  teams: string;
  /** The IDs of the teams the person is in (the Team select shows one, or "several"). */
  teamIds: string[];
};

export type AuditRow = {
  id: number;
  /** "1 Nov 10:42" */
  when: string;
  who: string;
  act: string;
  pCls: string;
  rec: string;
  det: string;
};

export type ReportsData = {
  query: ReportsQuery;
  report: ReportView;
  reports: { key: ReportKey; title: string; desc: string }[];
  /** The Agent filter: every sales person, or the user alone (own records: disabled). */
  agents: Option[];
  agentFixed: boolean;
  projects: Option[];
  canExport: boolean;
  /** The users, roles and audit sections (Super Admin; null for everyone else). */
  admin: {
    matrix: MatrixView;
    users: UserRow[];
    activeCount: number;
    roles: Option[];
    teams: Option[];
    audit: { rows: AuditRow[]; total: number; page: number; pages: number };
    canManage: boolean;
  } | null;
};

export type UserActionResult =
  { ok: true; message: string } | { ok: false; error: string; message: string; errors?: Record<string, string> };

/**
 * The security checklist (the design's five items), as they stand: a check is `ok` only when the system really does
 * it. The design's backup times and UAT are deployment work (plan Phase 3 launch gate): pending until then.
 */
export const SECURITY_CHECKS: { title: string; sub: string; ok: boolean }[] = [
  {
    title: 'Demo credentials & autofill removed',
    sub: 'Checked on every build and after each deploy (pnpm security:check)',
    ok: true,
  },
  {
    title: 'Every API endpoint requires login + role',
    sub: 'Unauthorised requests return 401/403',
    ok: true,
  },
  {
    title: 'Customer data encrypted at rest',
    sub: 'Phone numbers masked for non-sales roles · disk encryption is set up with the production server',
    ok: false,
  },
  {
    title: 'Daily database backup · 02:00',
    sub: 'Not set up yet: the nightly backup and a restore drill come with the production server',
    ok: false,
  },
  {
    title: 'Separate UAT environment',
    sub: 'Planned: a staging stack on the VPS, test data never mixed with production',
    ok: false,
  },
];

/** The design's acceptance criteria (Req §13) and where each is met, with the real routes. */
export const CRITERIA: { t: string; where: string; href: string }[] = [
  { t: 'Website enquiry automatically creates a lead', where: 'Website · contact form → CRM · Leads', href: '/' },
  { t: 'Lead holds property/project and contact details', where: 'CRM · Lead profile', href: '/admin/leads' },
  {
    t: 'Authorized user can assign a lead to an agent',
    where: 'CRM · Pipeline (assign) · Lead profile',
    href: '/admin/pipeline',
  },
  {
    t: 'Lead moves through the defined sales stages',
    where: 'CRM · Pipeline · stage stepper',
    href: '/admin/pipeline',
  },
  { t: 'Agent can add notes and a next follow-up', where: 'CRM · Lead profile', href: '/admin/leads' },
  { t: 'System shows overdue and upcoming follow-ups', where: 'CRM · Dashboard · Follow-ups', href: '/admin/schedule' },
  {
    t: 'Site visit scheduled and linked to lead + property',
    where: 'CRM · Site visits',
    href: '/admin/schedule',
  },
  {
    t: 'Authorized user can reserve a property for a lead',
    where: 'CRM · Inventory · Lead profile',
    href: '/admin/inventory',
  },
  {
    t: 'Available / Reserved / Sold consistent on website',
    where: 'CRM · Inventory live preview',
    href: '/admin/inventory',
  },
  { t: 'Dashboard shows lead, visit and reservation KPIs', where: 'CRM · Dashboard', href: '/admin/dashboard' },
  { t: 'Lead source is captured', where: 'CRM · Lead capture (UTM + hidden fields)', href: '/admin/lead-capture' },
  { t: 'Role-based access to CRM data', where: 'CRM · Roles & permissions', href: '/admin/reports#ro-h' },
  {
    t: 'Production admin exposes no demo credentials',
    where: 'CRM · Security checklist',
    href: '/admin/reports#sec-h',
  },
  {
    t: 'All links, forms and CTAs tested before handover',
    where: 'CRM · Website CMS link check',
    href: '/admin/website',
  },
];
