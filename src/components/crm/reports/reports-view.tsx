'use client';
// The content of "Reports, roles & audit" (design/CrmReports.dc.html `main.content`), with the design's markup,
// classes and copy. The server page reads MySQL in the user's scope (src/server/reports/reports.ts); this island
// keeps the design's interactions:
// - the report list, period, agent and project live in the URL: a change replaces it and the server renders the new
//   figures (the bars grow again, as the design's even/odd blocks make them);
// - "Export CSV" downloads the report as filtered (GET /api/crm/reports/<report>/csv, audited) and says "CSV ready ✓";
// - the matrix highlights the role picked (the design's default: Sales Agent);
// - the users table changes a role at once, and its additions deactivate, reactivate, reset 2-step login or resend
//   an invitation (POST /api/crm/users/<id>/…, Super Admin, audited);
// - the audit log's group buttons, and its additions: date range, pages and CSV (GET /api/crm/audit/export).
// Additions marked `data-qa-extra` (docs/qa/crm-reports/README.md): the custom range's dates, the source report's
// grouping and attribution and its table from source to sales, empty notes, the users' actions and status line, the
// audit log's tools and pages. PDF and weekly email are not in this release (plan §4 deviation 10): shown disabled.
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type CSSProperties, type ReactNode } from 'react';
import { REPORT_PERIODS, type ReportPeriodKey } from '@/lib/crm/period';
import {
  AUDIT_FILTERS,
  AUDIT_PAGE_SIZE,
  CRITERIA,
  SECURITY_CHECKS,
  SOURCE_GROUPINGS,
  TOUCH_MODELS,
  auditCsvHref,
  reportCsvHref,
  reportsHref,
  type ReportsData,
  type ReportsQuery,
  type UserActionResult,
  type UserRow,
} from '@/lib/crm/reports';
import { addisDate } from '@/lib/crm/time';

const SR: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
};
const ROW: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '12px',
  flexWrap: 'wrap',
  alignItems: 'center',
};
const TOOLS: CSSProperties = { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' };
const NOTE: CSSProperties = { margin: '0' };
const SMALL_BTN: CSSProperties = { minHeight: '36px', fontSize: '12px' };
const DATE_LABEL: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  fontSize: '12px',
  fontWeight: '700',
  color: 'var(--k-8690B0)',
};
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  429: 'Too many requests: wait a moment and try again.',
};
const DAY = 86_400_000;

const Tick = ({ ok }: { ok: boolean }) => (
  <span
    className="tick"
    role="img"
    aria-label={ok ? 'Done' : 'Not yet'}
    style={
      ok
        ? undefined
        : {
            background: 'rgb(var(--r-247-194-90) / .14)',
            color: 'var(--k-F7C25A)',
            borderColor: 'rgb(var(--r-247-194-90) / .45)',
          }
    }
  >
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ok ? 'M5 12l5 5L20 7' : 'M12 6v7M12 18h.01'}></path>
    </svg>
  </span>
);

/** Downloads a CSV from a CRM endpoint (the server's file name), or throws the reason it was refused. */
async function download(href: string): Promise<void> {
  const res = await fetch(href);
  if (!res.ok || !res.headers.get('content-type')?.startsWith('text/csv')) {
    throw new Error(ERROR_TEXT[res.status] ?? 'The export didn’t work: try again.');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'galaxy-star.csv';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ReportsView({ data }: { data: ReportsData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pending, setPending] = useState<Partial<ReportsQuery> | null>(null);
  const [csv, setCsv] = useState<{ key: string; error: string | null } | null>(null);
  const [role, setRole] = useState(3);
  const [base, setBase] = useState(data.query);
  // A new server render (another URL) is the truth again: drop the optimistic choice and the CSV state.
  if (base !== data.query) {
    setBase(data.query);
    setPending(null);
  }
  const shown: ReportsQuery = { ...data.query, ...pending };
  const report = data.report;
  const csvKey = reportCsvHref(data.query);

  const go = (change: Partial<ReportsQuery>) => {
    setPending({ ...pending, ...change });
    startTransition(() => router.replace(reportsHref({ ...shown, ...change }), { scroll: false }));
  };

  async function exportCsv() {
    setCsv(null);
    try {
      await download(csvKey);
      setCsv({ key: csvKey, error: null });
    } catch (e) {
      setCsv({ key: csvKey, error: e instanceof Error ? e.message : 'The export didn’t work: try again.' });
    }
  }
  const csvReady = csv?.key === csvKey && !csv.error;

  const today = addisDate(new Date());
  const pickPeriod = (period: ReportPeriodKey) => {
    if (period !== 'custom') return go({ period });
    // The custom range starts as the last 30 days; its dates (an addition) change it.
    go({
      period,
      from: shown.from || addisDate(new Date(Date.now() - 29 * DAY)),
      to: shown.to || today,
    });
  };

  return (
    <main className="content" aria-busy={navigating || undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h1 className="disp" style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}>
          Reports, roles &amp; audit
        </h1>
        <span className="sub" style={{ fontSize: '13px' }}>
          Seven standard reports, role-based access to every CRM function, and a trail of every important change.
        </span>
      </div>

      <section className="card" aria-labelledby="rp-h">
        <div style={ROW}>
          <h2 id="rp-h" className="ct">
            Reports
          </h2>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex' }}>
              <span style={SR}>Period</span>
              <select
                className="sel"
                value={shown.period}
                onChange={(e) => pickPeriod(e.target.value as ReportPeriodKey)}
              >
                {REPORT_PERIODS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {shown.period === 'custom' && (
              <span data-qa-extra="custom-range" style={TOOLS}>
                <label style={DATE_LABEL}>
                  From
                  <input
                    className="sel"
                    type="date"
                    value={shown.from}
                    max={shown.to || today}
                    onChange={(e) => e.target.value && go({ from: e.target.value })}
                  />
                </label>
                <label style={DATE_LABEL}>
                  To
                  <input
                    className="sel"
                    type="date"
                    value={shown.to}
                    min={shown.from}
                    onChange={(e) => e.target.value && go({ to: e.target.value })}
                  />
                </label>
              </span>
            )}
            <label style={{ display: 'inline-flex' }}>
              <span style={SR}>Agent</span>
              <select
                className="sel"
                value={shown.agent}
                disabled={data.agentFixed}
                title={data.agentFixed ? 'Your role sees your own records only' : undefined}
                onChange={(e) => go({ agent: e.target.value })}
              >
                {data.agentFixed ? (
                  <option value="">{data.agents[0]?.label}</option>
                ) : (
                  <>
                    <option value="">All agents</option>
                    {data.agents.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </label>
            <label style={{ display: 'inline-flex' }}>
              <span style={SR}>Project</span>
              <select className="sel" value={shown.project} onChange={(e) => go({ project: e.target.value })}>
                <option value="">All projects</option>
                {data.projects.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={exportCsv}
              disabled={!data.canExport || navigating}
            >
              {csvReady ? 'CSV ready ✓' : 'Export CSV'}
            </button>
            <button type="button" className="btn btn-ghost" disabled title="Not in this release: reports export as CSV">
              PDF
            </button>
            <button type="button" className="btn btn-ghost" disabled title="Not in this release: reports export as CSV">
              Email weekly
            </button>
          </div>
        </div>
        {csv?.error && csv.key === csvKey && (
          <p className="sub" role="alert" data-qa-extra="csv-error" style={{ ...NOTE, color: 'var(--k-FF9C9C)' }}>
            {csv.error}
          </p>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
          <nav className="rl" aria-label="Report list" style={{ flex: '1 1 220px' }}>
            {data.reports.map((r) => (
              <button
                type="button"
                key={r.key}
                className={r.key === shown.report ? 'rb on' : 'rb'}
                aria-pressed={r.key === shown.report}
                onClick={() => r.key !== shown.report && go({ report: r.key })}
              >
                {r.title}
                <span>{r.desc}</span>
              </button>
            ))}
          </nav>
          <div style={{ flex: '3 1 520px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Keyed by the report and its filters, so the bars grow again as the design's even/odd blocks make them. */}
            <div key={csvKey} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '10px',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                }}
              >
                <strong style={{ fontSize: '16px' }}>{report.title}</strong>
                <span className="sub">
                  {report.measure} · total {report.total}
                </span>
              </div>
              {report.key === 'source' && (
                <div data-qa-extra="source-options" style={TOOLS}>
                  <label style={DATE_LABEL}>
                    Group by
                    <select
                      className="sel"
                      value={shown.by}
                      onChange={(e) => go({ by: e.target.value as ReportsQuery['by'] })}
                    >
                      {SOURCE_GROUPINGS.map((g) => (
                        <option key={g.key} value={g.key}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={DATE_LABEL}>
                    Attribution
                    <select
                      className="sel"
                      value={shown.touch}
                      onChange={(e) => go({ touch: e.target.value as ReportsQuery['touch'] })}
                    >
                      {TOUCH_MODELS.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {report.empty && (
                <p className="sub" data-qa-extra="report-empty" style={NOTE}>
                  {report.empty}
                </p>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {report.rows.map((b) => (
                  <div className="brow" key={b.label}>
                    <span style={{ color: 'var(--k-C9D0E6)', fontWeight: '700' }}>{b.label}</span>
                    <span className="btrack">
                      <span className="bfill" style={{ width: `${b.w}%`, animationDelay: `${b.d}s` }}></span>
                    </span>
                    <strong style={{ textAlign: 'right' }}>{b.v}</strong>
                    <span className="tip">
                      {b.label}: {b.v} ({b.share}%) · {b.extra}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="tw">
              <table className="tbl">
                <caption style={{ textAlign: 'left', padding: '0 0 8px', fontSize: '12px', color: 'var(--k-8690B0)' }}>
                  Table view · {report.title}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{report.dim}</th>
                    <th scope="col">{report.measure}</th>
                    <th scope="col">Share</th>
                    <th scope="col">{report.extraHead}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((b) => (
                    <tr key={b.label}>
                      <td>{b.label}</td>
                      <td>
                        <strong>{b.v}</strong>
                      </td>
                      <td>{b.share}%</td>
                      <td style={{ color: 'var(--k-C9D0E6)' }}>{b.extra}</td>
                    </tr>
                  ))}
                  {!report.rows.length && (
                    <tr data-qa-extra="table-empty">
                      <td colSpan={4} style={{ color: 'var(--k-8690B0)' }}>
                        {report.empty}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {report.funnel && (
              <div className="tw" data-qa-extra="source-funnel">
                <table className="tbl">
                  <caption
                    style={{ textAlign: 'left', padding: '0 0 8px', fontSize: '12px', color: 'var(--k-8690B0)' }}
                  >
                    From {report.dim.toLowerCase()} to sales ·{' '}
                    {TOUCH_MODELS.find((m) => m.key === shown.touch)?.label.toLowerCase()} · {report.periodTitle}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{report.dim}</th>
                      <th scope="col">Leads</th>
                      <th scope="col">Qualified</th>
                      <th scope="col">Site visits</th>
                      <th scope="col">Reservations</th>
                      <th scope="col">Sales</th>
                      <th scope="col">Sales value</th>
                      <th scope="col">Spend</th>
                      <th scope="col">Per lead</th>
                      <th scope="col">Per qualified lead</th>
                      <th scope="col">Per sale</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...report.funnel.rows, report.funnel.total].map((f, i, all) => {
                      const cell = (v: ReactNode) => (i === all.length - 1 ? <strong>{v}</strong> : v);
                      return (
                        <tr key={f.label}>
                          <td>{cell(f.label)}</td>
                          {[
                            f.leads,
                            f.qualified,
                            f.visits,
                            f.reservations,
                            f.sales,
                            f.value,
                            f.spend,
                            f.cpl,
                            f.cpql,
                            f.cps,
                          ].map((v, j) => (
                            <td key={j}>{cell(v)}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {report.funnel.note && (
                  <p className="sub" style={{ margin: '8px 0 0' }}>
                    {report.funnel.note}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {data.admin && <AdminSections data={data} admin={data.admin} role={role} setRole={setRole} go={go} />}
    </main>
  );
}

type Admin = NonNullable<ReportsData['admin']>;

function AdminSections({
  data,
  admin,
  role,
  setRole,
  go,
}: {
  data: ReportsData;
  admin: Admin;
  role: number;
  setRole: (i: number) => void;
  go: (change: Partial<ReportsQuery>) => void;
}) {
  const q = data.query;
  const audit = admin.audit;
  const [csv, setCsv] = useState<{ key: string; error: string | null } | null>(null);
  const csvKey = auditCsvHref(q);
  const first = audit.total ? (audit.page - 1) * AUDIT_PAGE_SIZE + 1 : 0;
  const last = Math.min(audit.total, audit.page * AUDIT_PAGE_SIZE);

  // A search from the top bar: bring its results (the users and the audit log) into view.
  useEffect(() => {
    if (q.q) document.getElementById('us-h')?.scrollIntoView({ block: 'start' });
  }, [q.q]);

  async function exportAudit() {
    setCsv({ key: csvKey, error: null });
    try {
      await download(csvKey);
    } catch (e) {
      setCsv({ key: csvKey, error: e instanceof Error ? e.message : 'The export didn’t work: try again.' });
    }
  }

  return (
    <>
      <section className="card" aria-labelledby="ro-h">
        <div style={ROW}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="ro-h" className="ct">
              Roles &amp; permissions
            </h2>
            <span className="sub">
              Select a role to highlight its access · enforced on every screen and API endpoint
            </span>
          </div>
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
            <span className="acc full">
              <i></i>Full
            </span>
            <span className="acc edit">
              <i></i>Create &amp; edit
            </span>
            <span className="acc own">
              <i></i>Own records
            </span>
            <span className="acc view">
              <i></i>View only
            </span>
            <span className="acc none">
              <i></i>No access
            </span>
          </div>
        </div>
        <div className="tw">
          <table className="tbl mx">
            <thead>
              <tr>
                <th scope="col">Module</th>
                {admin.matrix.roles.map((name, i) => (
                  <th scope="col" key={name}>
                    <button
                      type="button"
                      className={i === role ? 'on' : ''}
                      onClick={() => setRole(i)}
                      aria-pressed={i === role}
                    >
                      {name}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {admin.matrix.rows.map((m) => (
                <tr key={m.name}>
                  <td style={{ fontWeight: '800' }}>{m.name}</td>
                  {m.cells.map((c, i) => (
                    <td className={i === role ? 'hl' : ''} key={i}>
                      <span className={c.cls}>
                        <i></i>
                        {c.label}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <Users admin={admin} />

        <section className="card" style={{ flex: '2 1 360px' }} aria-labelledby="sec-h">
          <h2 id="sec-h" className="ct">
            Security &amp; production readiness
          </h2>
          <div>
            {SECURITY_CHECKS.map((c, i) => (
              <div
                className="chk"
                key={c.title}
                style={i ? { animationDelay: `${(i * 0.05).toFixed(2)}s` } : undefined}
              >
                <Tick ok={c.ok} />
                <span>
                  <strong>{c.title}</strong>
                  <br />
                  <span className="sub">{c.sub}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '3 1 560px' }} aria-labelledby="au-h">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            <h2 id="au-h" className="ct">
              Audit log
            </h2>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {AUDIT_FILTERS.map((f) => (
                <button
                  type="button"
                  key={f.key}
                  className={`btn ${f.key === q.au ? 'btn-gold' : 'btn-ghost'}`}
                  aria-pressed={f.key === q.au}
                  onClick={() => f.key !== q.au && go({ au: f.key, aup: 1 })}
                  style={{ minHeight: '34px' }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div data-qa-extra="audit-tools" style={{ ...TOOLS, justifyContent: 'space-between' }}>
            <span style={TOOLS}>
              <label style={DATE_LABEL}>
                From
                <input
                  className="sel"
                  type="date"
                  value={q.auFrom}
                  max={q.auTo || undefined}
                  onChange={(e) => go({ auFrom: e.target.value, aup: 1 })}
                />
              </label>
              <label style={DATE_LABEL}>
                To
                <input
                  className="sel"
                  type="date"
                  value={q.auTo}
                  min={q.auFrom || undefined}
                  onChange={(e) => go({ auTo: e.target.value, aup: 1 })}
                />
              </label>
              {q.q && (
                <span className="sub">
                  Search: “{q.q}” ·{' '}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={SMALL_BTN}
                    onClick={() => go({ q: '', aup: 1 })}
                  >
                    Clear
                  </button>
                </span>
              )}
            </span>
            <span style={TOOLS}>
              <span className="sub" role="status">
                {audit.total ? `${first}–${last} of ${audit.total}` : 'No events'}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={SMALL_BTN}
                onClick={exportAudit}
                disabled={!audit.total}
              >
                Export CSV
              </button>
            </span>
          </div>
          {csv?.error && csv.key === csvKey && (
            <p
              className="sub"
              role="alert"
              data-qa-extra="audit-csv-error"
              style={{ ...NOTE, color: 'var(--k-FF9C9C)' }}
            >
              {csv.error}
            </p>
          )}
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">User</th>
                  <th scope="col">Action</th>
                  <th scope="col">Record</th>
                  <th scope="col">Detail</th>
                </tr>
              </thead>
              <tbody>
                {audit.rows.map((a) => (
                  <tr key={a.id}>
                    <td style={{ color: 'var(--k-8690B0)' }}>{a.when}</td>
                    <td>
                      <strong>{a.who}</strong>
                    </td>
                    <td>
                      <span className={a.pCls}>{a.act}</span>
                    </td>
                    <td style={{ fontWeight: '800' }}>{a.rec}</td>
                    <td style={{ color: 'var(--k-C9D0E6)', whiteSpace: 'normal', minWidth: '220px' }}>{a.det}</td>
                  </tr>
                ))}
                {!audit.rows.length && (
                  <tr data-qa-extra="audit-empty">
                    <td colSpan={5} style={{ color: 'var(--k-8690B0)' }}>
                      No events match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {audit.pages > 1 && (
            <nav
              aria-label="Audit log pages"
              data-qa-extra="audit-pages"
              style={{ ...TOOLS, justifyContent: 'flex-end' }}
            >
              <button
                type="button"
                className="btn btn-ghost"
                style={SMALL_BTN}
                disabled={audit.page <= 1}
                onClick={() => go({ aup: audit.page - 1 })}
              >
                ← Newer
              </button>
              <span className="sub">
                Page {audit.page} of {audit.pages}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={SMALL_BTN}
                disabled={audit.page >= audit.pages}
                onClick={() => go({ aup: audit.page + 1 })}
              >
                Older →
              </button>
            </nav>
          )}
        </section>

        <section className="card" style={{ flex: '2 1 360px' }} aria-labelledby="ac-h">
          <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
            <div
              className="ring"
              style={{ '--v': 100 } as CSSProperties}
              role="img"
              aria-label={`${CRITERIA.length} of ${CRITERIA.length} acceptance criteria covered`}
            >
              <b>
                {CRITERIA.length}/{CRITERIA.length}
              </b>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <h2 id="ac-h" className="ct">
                Acceptance criteria covered
              </h2>
              <span className="sub" style={{ lineHeight: '1.5' }}>
                Each item from the requirements maps to a screen in this design. Tested in UAT before handover.
              </span>
            </div>
          </div>
          <div>
            {CRITERIA.map((c, i) => (
              <div className="chk" key={c.t} style={{ animationDelay: `${(i * 0.03).toFixed(2)}s` }}>
                <Tick ok />
                <span>
                  <strong style={{ fontSize: '12px' }}>
                    {i + 1}. {c.t}
                  </strong>
                  <br />
                  <a href={c.href} className="sub" style={{ color: 'var(--k-A3ACC6)' }}>
                    {c.where} →
                  </a>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

/** The users table: the design's columns, the role select live; account actions as an addition. */
function Users({ admin }: { admin: Admin }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [base, setBase] = useState(admin.users);
  if (base !== admin.users) {
    setBase(admin.users);
    setRoles({});
  }

  async function act(u: UserRow, path: string, body?: unknown, undo?: () => void) {
    setBusy(u.id);
    setConfirm(null);
    setStatus(null);
    try {
      const res = await fetch(`/api/crm/users/${u.id}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const r = (await res.json().catch(() => null)) as UserActionResult | null;
      setStatus({ ok: !!r?.ok, message: r?.message ?? ERROR_TEXT[res.status] ?? 'That didn’t work: try again.' });
      if (!r?.ok) undo?.();
      startTransition(() => router.refresh());
    } catch {
      undo?.();
      setStatus({ ok: false, message: 'That didn’t work: check your connection and try again.' });
    } finally {
      setBusy(null);
    }
  }

  const label = (role: string) => admin.roles.find((r) => r.value === role)?.label ?? role;

  return (
    <section className="card" style={{ flex: '3 1 560px' }} aria-labelledby="us-h">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <h2 id="us-h" className="ct">
          Users
        </h2>
        <span className="sub">
          {admin.activeCount} active · 2-step login required for Super Admins and Sales Managers
        </span>
      </div>
      {status && (
        <p
          className="sub"
          role={status.ok ? 'status' : 'alert'}
          data-qa-extra="users-status"
          style={{ ...NOTE, color: status.ok ? 'var(--k-4BE39A)' : 'var(--k-FF9C9C)', fontWeight: '700' }}
        >
          {status.message}
        </p>
      )}
      <div className="tw">
        <table className="tbl">
          <thead>
            <tr>
              <th scope="col">User</th>
              <th scope="col">Role</th>
              <th scope="col">2-step login</th>
              <th scope="col">Last active</th>
              <th scope="col" data-qa-extra="users-actions">
                <span style={SR}>Account</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {admin.users.map((u) => {
              const role = roles[u.id] ?? u.role;
              const locked = u.self || u.lastAdmin || u.state === 'inactive' || !admin.canManage;
              const why = u.self
                ? 'You cannot change your own role'
                : u.lastAdmin
                  ? 'Keep at least one active Super Admin'
                  : u.state === 'inactive'
                    ? 'Reactivate the account first'
                    : undefined;
              return (
                <tr key={u.id} style={u.state === 'inactive' ? { opacity: 0.6 } : undefined}>
                  <td>
                    <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span className="av" style={{ background: u.color }}>
                        {u.ini}
                      </span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <strong>{u.name}</strong>
                        <span className="sub">{u.email}</span>
                      </span>
                    </span>
                  </td>
                  <td>
                    <label style={{ display: 'inline-flex' }}>
                      <span style={SR}>Role for {u.name}</span>
                      <select
                        className="sel"
                        value={role}
                        disabled={locked || busy === u.id}
                        title={why}
                        onChange={(e) => {
                          const next = e.target.value;
                          const before = role;
                          setRoles({ ...roles, [u.id]: next });
                          act(u, 'role', { role: next }, () => setRoles((r) => ({ ...r, [u.id]: before })));
                        }}
                      >
                        {admin.roles.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </td>
                  <td>
                    <span className={u.twoStepCls}>{u.twoStep}</span>
                  </td>
                  <td style={{ color: 'var(--k-C9D0E6)' }}>{u.last}</td>
                  <td data-qa-extra="users-actions">
                    {admin.canManage && (
                      <span style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap', alignItems: 'center' }}>
                        {confirm === u.id ? (
                          <>
                            <span className="sub">Deactivate {u.name}?</span>
                            <button
                              type="button"
                              className="btn btn-gold"
                              style={SMALL_BTN}
                              onClick={() => act(u, 'deactivate')}
                            >
                              Deactivate
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={SMALL_BTN}
                              onClick={() => setConfirm(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            {u.state !== 'inactive' && (
                              <label style={{ display: 'inline-flex' }}>
                                <span style={SR}>Team for {u.name}</span>
                                <select
                                  className="sel"
                                  value={u.teamIds.length > 1 ? '*' : (u.teamIds[0] ?? '')}
                                  disabled={busy === u.id}
                                  title="A sales team’s people take its projects’ new leads in turn"
                                  onChange={(e) => act(u, 'team', { teamId: e.target.value || null })}
                                >
                                  {u.teamIds.length > 1 && (
                                    <option value="*" disabled>
                                      {u.teamIds.length} teams
                                    </option>
                                  )}
                                  <option value="">No team</option>
                                  {admin.teams.map((x) => (
                                    <option key={x.value} value={x.value}>
                                      {x.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            {(u.state === 'invited' || u.state === 'expired' || u.state === 'uninvited') && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={SMALL_BTN}
                                disabled={busy === u.id}
                                onClick={() => act(u, 'invite')}
                              >
                                {u.state === 'uninvited' ? 'Send invite' : 'Resend invite'}
                              </button>
                            )}
                            {u.twoFactorEnabled && u.state !== 'inactive' && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={SMALL_BTN}
                                disabled={busy === u.id}
                                onClick={() => act(u, 'two-factor/reset')}
                                title="For a lost phone: removes their authenticator and signs them out"
                              >
                                Reset 2-step
                              </button>
                            )}
                            {u.state === 'inactive' ? (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={SMALL_BTN}
                                disabled={busy === u.id}
                                onClick={() => act(u, 'reactivate')}
                              >
                                Reactivate
                              </button>
                            ) : (
                              !u.self &&
                              !u.lastAdmin && (
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  style={SMALL_BTN}
                                  disabled={busy === u.id}
                                  onClick={() => setConfirm(u.id)}
                                  aria-label={`Deactivate ${u.name} (${label(role)})`}
                                >
                                  Deactivate
                                </button>
                              )
                            )}
                          </>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {!admin.users.length && (
              <tr data-qa-extra="users-empty">
                <td colSpan={5} style={{ color: 'var(--k-8690B0)' }}>
                  No users match the search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
