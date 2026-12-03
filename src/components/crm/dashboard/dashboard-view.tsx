'use client';
// The Dashboard's content (design/CrmDashboard.dc.html `main.content`), with the design's markup, classes and copy.
// The server page (src/app/(crm-dashboard)/admin/dashboard/page.tsx) reads MySQL in the user's scope
// (src/server/reports/dashboard.ts); this island keeps the design's interactions:
// - the date range (and the Agent filter, an addition) live in the URL: a change replaces it and the server renders
//   the new figures;
// - the KPI figures count up as the design's do (not under reduced motion);
// - the trend chart's hover tooltip and its Chart / Table switch;
// - a follow-up's checkbox marks it done or not done through the customer profile's task endpoint
//   (POST /api/crm/leads/<id>/tasks/<task id>), audited there; the tick shows at once and is undone if refused;
// - "Live · updated …" counts from the server's render, and the page refreshes itself every minute.
// Additions marked `data-qa-extra` (docs/qa/crm-dashboard/README.md): the Agent filter, empty-card notes and a
// follow-up's error line. (The "View as" read-only banner is the CRM shell's, on every screen.)
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type CSSProperties, type ReactNode } from 'react';
import {
  chartTop,
  dashboardHref,
  kpiText,
  type DashboardData,
  type DashboardQuery,
  type FollowUp,
} from '@/lib/crm/dashboard';
import { RANGES } from '@/lib/crm/period';

const COL: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '4px' };
const MORE: CSSProperties = { fontSize: '12px', fontWeight: '800' };
const FILTER_LABEL: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '12px',
  color: 'var(--k-8690B0)',
  fontWeight: '700',
};
const EMPTY: CSSProperties = { margin: '0' };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This follow-up no longer exists.',
  429: 'Too many requests: wait a moment and try again.',
};
const REFRESH_MS = 60_000;

/** A link to another screen, shown disabled (no href) when the role can't open it. */
function Go({
  href,
  style,
  className,
  children,
}: {
  href: string | null;
  style?: CSSProperties;
  className?: string;
  children: ReactNode;
}) {
  return href ? (
    <a className={className} href={href} style={style}>
      {children}
    </a>
  ) : (
    <a className={className} style={style} aria-disabled="true" title="Your role can’t open this screen">
      {children}
    </a>
  );
}

const Shield = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path>
  </svg>
);

function updatedText(generatedAt: string, clock: number): string {
  const min = Math.max(0, Math.floor((clock - Date.parse(generatedAt)) / 60_000));
  return min < 1 ? 'Live · updated just now' : `Live · updated ${min} min ago`;
}

export function DashboardView({ data }: { data: DashboardData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pending, setPending] = useState<Partial<DashboardQuery> | null>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [hx, setHx] = useState(-1);
  const [p, setP] = useState(1);
  const [clock, setClock] = useState(() => Date.parse(data.generatedAt));
  const [ticks, setTicks] = useState<Record<number, { done: boolean; base: string }>>({});
  const [fuError, setFuError] = useState<string | null>(null);

  // The design's count-up: the figures rise from 0 over 1.4 s, eased (not under reduced motion).
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let start = 0;
    const step = (ts: number) => {
      start ||= ts;
      const x = Math.min(1, (ts - start) / 1400);
      setP(1 - Math.pow(1 - x, 3));
      if (x < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  // "Live": the age of the figures, and a fresh render every minute while the tab is visible.
  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 30_000);
    const refresh = setInterval(() => {
      if (document.visibilityState === 'visible') startTransition(() => router.refresh());
    }, REFRESH_MS);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [router]);

  const shown = { ...data.query, ...(navigating ? pending : null) };
  const go = (patch: Partial<DashboardQuery>) => {
    setPending(patch);
    startTransition(() => router.replace(dashboardHref({ ...data.query, ...patch }), { scroll: false }));
  };
  const rangeTitle = RANGES.find((r) => r.key === shown.range)!.title;
  const agentLabel = data.agents.find((a) => a.value === data.query.agent)?.label;

  // ── Follow-ups: the local tick until the server's copy of the task moves on ──
  const isDone = (task: FollowUp) => {
    const tk = ticks[task.id];
    return tk && tk.base === task.version ? tk.done : task.done;
  };
  // Open on the server minus open here: how the counts change with the local ticks.
  const shift = (pick: (task: FollowUp) => boolean) =>
    data.followUps.items.reduce((s, task) => s + (pick(task) ? (isDone(task) ? 0 : 1) - (task.done ? 0 : 1) : 0), 0);
  const overdueCount = data.followUps.overdue + shift((task) => task.late);
  const todayCount = data.followUps.today + shift((task) => !task.late && task.due.startsWith('Today'));

  async function toggle(task: FollowUp) {
    if (!task.canEdit) return;
    const done = !isDone(task);
    setTicks((m) => ({ ...m, [task.id]: { done, base: task.version } }));
    setFuError(null);
    try {
      const res = await fetch(`/api/crm/leads/${task.leadId}/tasks/${task.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: done ? 'done' : 'undo' }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      if (!res.ok || !body?.ok) {
        throw new Error(body?.message ?? ERROR_TEXT[res.status] ?? 'The follow-up wasn’t saved: try again.');
      }
      startTransition(() => router.refresh());
    } catch (e) {
      setTicks((m) => {
        const next = { ...m };
        delete next[task.id];
        return next;
      });
      setFuError(e instanceof Error ? e.message : 'The follow-up wasn’t saved: try again.');
    }
  }

  // ── The trend chart (the design's geometry, its scale from the data) ──
  const weeks = data.trend;
  const top = chartTop(Math.max(0, ...weeks.map((w) => w.n)));
  const span = Math.max(1, weeks.length - 1);
  const X = (i: number) => (i / span) * 100;
  const Y = (v: number) => 100 - (v / top) * 100;
  const pts = (vals: number[]) => vals.map((v, i) => `${X(i).toFixed(2)},${Y(v).toFixed(2)}`).join(' ');
  const last = weeks.at(-1) ?? { n: 0, q: 0, label: '' };
  const hw = hx >= 0 ? weeks[hx] : undefined;
  const hv = hw
    ? {
        x: X(hx),
        ny: Y(hw.n),
        qy: Y(hw.q),
        tx: Math.min(Math.max(X(hx) - 12, 0), 70),
        rate: hw.n ? Math.round((hw.q / hw.n) * 100) : 0,
      }
    : null;
  const grid = [top, (top * 3) / 4, top / 2, top / 4, 0];

  // ── Funnel, sources, top properties, inventory ──
  const all = data.funnel[0]?.v ?? 0;
  const funnel = data.funnel.map((f, i) => {
    const before = i ? data.funnel[i - 1]! : null;
    const conv = before && before.v ? `${Math.round((f.v / before.v) * 100)}%` : '';
    return {
      ...f,
      w: Math.max(2, all ? (f.v / all) * 100 : 0).toFixed(1),
      conv,
      full: !before
        ? 'all new enquiries'
        : conv
          ? `${conv} of ${before.label.toLowerCase()}`
          : `none at ${before.label.toLowerCase()}`,
      d: (i * 0.08).toFixed(2),
    };
  });
  const srcTotal = data.sources.reduce((s, r) => s + r.v, 0);
  const srcMax = data.sources[0]?.v ?? 0;
  const topMax = data.top[0]?.e ?? 0;
  const inv = data.inventory;
  const pct = (n: number) => (inv.total ? (n / inv.total) * 100 : 0).toFixed(1);
  const overdueKpi = (n: number | null) => (n === null ? null : Math.max(0, overdueCount - data.followUps.overdue + n));

  return (
    <main className="content" aria-busy={navigating || undefined}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '16px',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">{updatedText(data.generatedAt, clock)}</span>
          <h1 className="disp" style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}>
            Sales command center
          </h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            {data.dateText} · All projects{agentLabel ? ` · ${agentLabel}` : ''} · {rangeTitle}
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {data.agents.length > 0 && (
            <label data-qa-extra="agent-filter" style={FILTER_LABEL}>
              Agent
              <select className="sel" value={shown.agent} onChange={(e) => go({ agent: e.target.value })}>
                <option value="">All agents</option>
                {data.agents.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="seg" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                type="button"
                key={r.key}
                className={r.key === shown.range ? 'on' : ''}
                aria-pressed={r.key === shown.range}
                onClick={() => r.key !== shown.range && go({ range: r.key })}
              >
                {r.label}
              </button>
            ))}
          </div>
          <Go className="btn btn-ghost" href={data.links.reports}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14"></path>
            </svg>
            Export
          </Go>
        </div>
      </div>

      {data.banner && (
        <div className="banner" role="status">
          <Shield />
          {data.banner}
        </div>
      )}

      <nav
        aria-label="Answer in minutes"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}
      >
        <span
          className="sub"
          style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase', marginRight: '4px' }}
        >
          Answer in minutes
        </span>
        <a className="qchip" href="#kpis">
          How many leads?
        </a>
        <a className="qchip" href="#sources">
          Where from?
        </a>
        <a className="qchip" href="#top">
          Which properties?
        </a>
        <a className="qchip" href="#team">
          Who is following up?
        </a>
        <a className="qchip" href="#visits">
          Visits scheduled?
        </a>
        <a className="qchip" href="#inventory">
          Reserved &amp; sold?
        </a>
        <Go className="qchip" href={data.links.leadGen}>
          Which campaigns?
        </Go>
      </nav>

      <section id="kpis" className="kpis" aria-label="Key figures">
        {data.kpis.map((k, i) => {
          const n = k.key === 'overdue' ? overdueKpi(k.n) : k.n;
          const alert = k.key === 'overdue' ? !!n : k.alert;
          const cls = alert ? 'kpi alert' : 'kpi';
          const style = { animationDelay: `${(i * 0.05).toFixed(2)}s` };
          const body = (
            <>
              <span className="kl">{k.label}</span>
              <span className="kv" style={{ color: alert ? 'var(--k-FF9C9C)' : 'var(--k-EDF0F7)' }}>
                {kpiText({ n, kind: k.kind }, p)}
              </span>
              <span className="kd">
                <span className={k.delta.startsWith('-') ? 'down' : 'up'}>{k.delta}</span> {k.note}
              </span>
            </>
          );
          return k.href ? (
            <a key={k.key} className={cls} href={k.href} style={style}>
              {body}
            </a>
          ) : (
            <a key={k.key} className={cls} style={style} aria-disabled="true">
              {body}
            </a>
          );
        })}
      </section>

      <div className="g3">
        <section className="card span2" aria-labelledby="trend-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="trend-h" className="ct">
                New vs qualified leads
              </h2>
              <span className="sub">Weekly · last 12 weeks · all sources</span>
            </div>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12px', color: 'var(--k-C9D0E6)', fontWeight: '700' }}>
                <span className="sw" style={{ background: 'var(--k-B8873A)' }}></span>New leads
              </span>
              <span style={{ fontSize: '12px', color: 'var(--k-C9D0E6)', fontWeight: '700' }}>
                <span className="sw" style={{ background: 'var(--k-6F86F0)' }}></span>Qualified
              </span>
              <div className="seg" role="group" aria-label="View">
                <button
                  type="button"
                  className={view === 'chart' ? 'on' : ''}
                  aria-pressed={view === 'chart'}
                  onClick={() => setView('chart')}
                >
                  Chart
                </button>
                <button
                  type="button"
                  className={view === 'table' ? 'on' : ''}
                  aria-pressed={view === 'table'}
                  onClick={() => setView('table')}
                >
                  Table
                </button>
              </div>
            </div>
          </div>
          {view === 'chart' && (
            <div style={{ padding: '8px 80px 26px 0' }}>
              <div className="chart" onMouseLeave={() => setHx(-1)}>
                {grid.map((v, i) => (
                  <div
                    key={i}
                    className="gl"
                    style={
                      i === 4
                        ? { top: '100%', borderTop: '1px solid var(--k-26326A)' }
                        : { top: i ? `${i * 25}%` : '0' }
                    }
                  >
                    <span>{v}</span>
                  </div>
                ))}
                <div className="reveal">
                  <svg
                    width="100%"
                    height="100%"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    style={{ position: 'absolute', inset: '0', overflow: 'visible' }}
                    aria-hidden="true"
                  >
                    <polyline
                      points={pts(weeks.map((w) => w.n))}
                      fill="none"
                      stroke="#B8873A"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    ></polyline>
                    <polyline
                      points={pts(weeks.map((w) => w.q))}
                      fill="none"
                      stroke="#6F86F0"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    ></polyline>
                  </svg>
                  <span className="dl" style={{ top: `${Y(last.n).toFixed(1)}%` }}>
                    New {last.n}
                  </span>
                  <span className="dl" style={{ top: `${Y(last.q).toFixed(1)}%` }}>
                    Qualified {last.q}
                  </span>
                </div>
                {hv && hw && (
                  <>
                    <div className="xh" style={{ left: `${hv.x}%` }}></div>
                    <div
                      className="mk"
                      style={{ left: `${hv.x}%`, top: `${hv.ny}%`, background: 'var(--k-B8873A)' }}
                    ></div>
                    <div
                      className="mk"
                      style={{ left: `${hv.x}%`, top: `${hv.qy}%`, background: 'var(--k-6F86F0)' }}
                    ></div>
                    <div className="tip" style={{ left: `${hv.tx}%` }}>
                      <strong>Week of {hw.label}</strong>
                      <span>
                        <span className="sw" style={{ background: 'var(--k-B8873A)' }}></span>New leads · {hw.n}
                      </span>
                      <span>
                        <span className="sw" style={{ background: 'var(--k-6F86F0)' }}></span>Qualified · {hw.q} (
                        {hv.rate}%)
                      </span>
                    </div>
                  </>
                )}
                {weeks.map((_, i) => (
                  <div
                    key={i}
                    className="hit"
                    style={{
                      left: `${Math.max(0, X(i) - 100 / (2 * span)).toFixed(2)}%`,
                      width: `${(100 / span).toFixed(2)}%`,
                    }}
                    onMouseEnter={() => setHx(i)}
                  ></div>
                ))}
                <div
                  style={{
                    position: 'absolute',
                    left: '0',
                    right: '0',
                    top: 'calc(100% + 8px)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '11px',
                    color: 'var(--k-8690B0)',
                  }}
                >
                  {weeks
                    .filter((_, i) => i % 2 === 0)
                    .map((w) => (
                      <span key={w.label}>{w.label}</span>
                    ))}
                </div>
              </div>
            </div>
          )}
          {view === 'table' && (
            <div className="tw" style={{ maxHeight: '260px', overflowY: 'auto' }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Week of</th>
                    <th scope="col">New leads</th>
                    <th scope="col">Qualified</th>
                    <th scope="col">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((w) => (
                    <tr key={w.label}>
                      <td>{w.label}</td>
                      <td>{w.n}</td>
                      <td>{w.q}</td>
                      <td>{w.n ? Math.round((w.q / w.n) * 100) : 0}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="fun-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="fun-h" className="ct">
                Sales funnel
              </h2>
              <span className="sub">{rangeTitle} · stage-to-stage conversion</span>
            </div>
            <Go href={data.links.pipeline} style={MORE}>
              Pipeline →
            </Go>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', paddingTop: '6px' }}>
            {funnel.map((f) => (
              <div className="frow" key={f.label}>
                <span style={{ color: 'var(--k-C9D0E6)', fontWeight: '700' }}>{f.label}</span>
                <span className="ftrack">
                  <span
                    className="fbar"
                    style={{ width: `${f.w}%`, background: 'var(--k-B8873A)', animationDelay: `${f.d}s` }}
                  ></span>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <strong>{data.seesLeads ? f.v : '—'}</strong>{' '}
                  <span className="sub">{data.seesLeads ? f.conv : ''}</span>
                </span>
                <span className="tipb">
                  {f.label}: {f.v} leads · {f.full}
                </span>
              </div>
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              paddingTop: '12px',
              borderTop: '1px solid var(--k-1C2850)',
              fontSize: '12px',
              color: 'var(--k-A3ACC6)',
            }}
          >
            <span>
              Lost this period: <strong style={{ color: 'var(--k-EDF0F7)' }}>{data.seesLeads ? data.lost : '—'}</strong>
            </span>
            <Go href={data.links.reports} style={{ fontWeight: '800' }}>
              Loss reasons →
            </Go>
          </div>
        </section>
      </div>

      <div className="g3">
        <section id="sources" className="card" aria-labelledby="src-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="src-h" className="ct">
                Lead sources
              </h2>
              <span className="sub">{rangeTitle} · leads and qualified rate</span>
            </div>
            <Go href={data.links.leadGen} style={MORE}>
              Attribution →
            </Go>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {data.sources.map((s, i) => (
              <div className="frow" style={{ gridTemplateColumns: '96px minmax(0,1fr) 78px' }} key={s.label}>
                <span style={{ color: 'var(--k-C9D0E6)', fontWeight: '700' }}>{s.label}</span>
                <span className="ftrack">
                  <span
                    className="fbar"
                    style={{
                      width: `${(srcMax ? (s.v / srcMax) * 100 : 0).toFixed(1)}%`,
                      background: 'var(--k-6F86F0)',
                      animationDelay: `${(i * 0.06).toFixed(2)}s`,
                    }}
                  ></span>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <strong>{s.v}</strong> <span className="sub">· {s.v ? Math.round((s.q / s.v) * 100) : 0}%</span>
                </span>
                <span className="tipb">
                  {s.label}: {s.v} leads ({srcTotal ? Math.round((s.v / srcTotal) * 100) : 0}% of total) · {s.q}{' '}
                  qualified
                </span>
              </div>
            ))}
            {!data.sources.length && (
              <p className="sub" style={EMPTY} data-qa-extra="empty">
                No leads in this period.
              </p>
            )}
          </div>
        </section>

        <section className="card span2" aria-labelledby="rl-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="rl-h" className="ct">
                Recent leads
              </h2>
              <span className="sub">
                Website enquiries arrive here automatically with property, source and campaign
              </span>
            </div>
            <Go href={data.links.pipeline} style={MORE}>
              All leads →
            </Go>
          </div>
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Lead</th>
                  <th scope="col">Interested in</th>
                  <th scope="col">Source</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Status</th>
                  <th scope="col">Next follow-up</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <a
                        href={`/admin/leads/${l.id}`}
                        style={{ display: 'flex', flexDirection: 'column', gap: '2px', color: 'var(--k-EDF0F7)' }}
                      >
                        <strong>{l.name}</strong>
                        <span className="sub">
                          {l.id} · {l.when}
                        </span>
                      </a>
                    </td>
                    <td style={{ color: 'var(--k-C9D0E6)' }}>{l.prop}</td>
                    <td>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ fontWeight: '700' }}>{l.src}</span>
                        <span className="sub">{l.camp}</span>
                      </span>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                        <span className={l.avCls}>{l.ini}</span>
                        {l.agent}
                      </span>
                    </td>
                    <td>
                      <span className={l.stCls}>{l.status}</span>
                    </td>
                    <td style={{ color: l.dueColor, fontWeight: '700' }}>{l.due}</td>
                  </tr>
                ))}
                {!data.recent.length && (
                  <tr data-qa-extra="empty">
                    <td colSpan={6} className="sub">
                      No leads in your view yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="g3">
        <section className="card" aria-labelledby="fu-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="fu-h" className="ct">
                Follow-ups due
              </h2>
              <span className="sub">
                <span style={{ color: 'var(--k-FF9C9C)', fontWeight: '800' }}>{overdueCount} overdue</span> ·{' '}
                {todayCount} today
              </span>
            </div>
            <Go href={data.links.tasks} style={MORE}>
              All tasks →
            </Go>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {data.followUps.items.map((task) => {
              const done = isDone(task);
              return (
                <div className={done ? 'fu done' : 'fu'} key={task.id}>
                  <button
                    type="button"
                    className={done ? 'cb on' : 'cb'}
                    onClick={() => toggle(task)}
                    aria-label={`${done ? 'Mark not done: ' : 'Mark done: '}${task.title}`}
                    disabled={!task.canEdit}
                    title={task.canEdit ? undefined : 'Only the lead’s owner or a manager can tick this off'}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12l5 5L20 7"></path>
                    </svg>
                  </button>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1', minWidth: '0' }}>
                    <span className="fut" style={{ fontWeight: '700', fontSize: '13px' }}>
                      {task.title}
                    </span>
                    <span className="sub">
                      {task.who} · {task.agent}
                    </span>
                  </span>
                  <span className={done ? 'p p-ok' : task.late ? 'p p-late' : 'p p-visit'}>
                    {done ? 'Done' : task.due}
                  </span>
                </div>
              );
            })}
            {!data.followUps.items.length && (
              <p className="sub" style={EMPTY} data-qa-extra="empty">
                Nothing due in the next 7 days.
              </p>
            )}
            {fuError && (
              <p className="sub" role="alert" style={{ ...EMPTY, color: 'var(--k-FF9C9C)' }} data-qa-extra="error">
                {fuError}
              </p>
            )}
          </div>
        </section>

        <section id="visits" className="card" aria-labelledby="vs-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="vs-h" className="ct">
                Upcoming site visits
              </h2>
              <span className="sub">Next 7 days · linked to lead + property + agent</span>
            </div>
            <Go href={data.links.schedule} style={MORE}>
              Calendar →
            </Go>
          </div>
          <div>
            {data.visits.map((v) => (
              <div className="vis" key={v.id}>
                <span className="dateb">
                  <span>{v.dow}</span>
                  <b>{v.day}</b>
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: '1', minWidth: '0' }}>
                  <strong style={{ fontSize: '13px' }}>{v.who}</strong>
                  <span className="sub">
                    {v.time} · {v.prop}
                  </span>
                  <span className="sub">{v.agent}</span>
                </span>
                <span className={v.pCls}>{v.status}</span>
              </div>
            ))}
            {!data.visits.length && (
              <p className="sub" style={EMPTY} data-qa-extra="empty">
                No site visits planned in the next 7 days.
              </p>
            )}
          </div>
        </section>

        <section className="card" aria-labelledby="af-h">
          <div className="ch">
            <h2 id="af-h" className="ct">
              Live activity
            </h2>
            <span className="live">Streaming</span>
          </div>
          {/* Keyed by the newest entry: a new one replays the design's slide-in on the first line. */}
          <div className="feed" aria-live="polite" key={data.feed[0]?.id ?? 'none'}>
            {data.feed.map((a, i) => (
              <div className={i === 0 ? 'fi first' : 'fi'} key={a.id}>
                <i></i>
                <span>
                  <strong>{a.t}</strong>
                  <br />
                  <span className="sub">{a.s}</span>
                </span>
              </div>
            ))}
            {!data.feed.length && (
              <p className="sub" style={EMPTY} data-qa-extra="empty">
                No activity yet.
              </p>
            )}
          </div>
        </section>
      </div>

      <div className="g3">
        <section id="top" className="card span2" aria-labelledby="tp-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="tp-h" className="ct">
                Top performing properties
              </h2>
              <span className="sub">{rangeTitle} · by enquiries</span>
            </div>
            <Go href={data.links.inventory} style={MORE}>
              Inventory →
            </Go>
          </div>
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Property</th>
                  <th scope="col">Status</th>
                  <th scope="col">Enquiries</th>
                  <th scope="col" style={{ width: '30%' }}>
                    Share of enquiries
                  </th>
                  <th scope="col">Site visits</th>
                  <th scope="col">Reserved</th>
                </tr>
              </thead>
              <tbody>
                {data.top.map((row) => (
                  <tr key={row.key}>
                    <td>
                      <strong>{row.name}</strong>
                    </td>
                    <td>
                      <span className={row.pCls}>{row.status}</span>
                    </td>
                    <td>
                      <strong>{row.e}</strong>
                    </td>
                    <td>
                      <div
                        className="minibar"
                        style={{ width: `${(topMax ? (row.e / topMax) * 100 : 0).toFixed(1)}%` }}
                      ></div>
                    </td>
                    <td>{row.v}</td>
                    <td>{row.r}</td>
                  </tr>
                ))}
                {!data.top.length && (
                  <tr data-qa-extra="empty">
                    <td colSpan={6} className="sub">
                      No enquiries about a property in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section id="inventory" className="card" aria-labelledby="inv-h">
          <div className="ch">
            <div style={COL}>
              <h2 id="inv-h" className="ct">
                Inventory status
              </h2>
              <span className="sub">{inv.total} units · same record as the website</span>
            </div>
          </div>
          <div
            className="stack"
            role="img"
            aria-label={`${inv.available} available, ${inv.reserved} reserved, ${inv.sold} sold`}
          >
            <span style={{ width: `${pct(inv.available)}%`, background: 'var(--k-2FA86F)' }}></span>
            <span
              style={{ width: `${pct(inv.reserved)}%`, background: 'var(--k-D39A2C)', animationDelay: '.15s' }}
            ></span>
            <span style={{ width: `${pct(inv.sold)}%`, background: 'var(--k-4A5480)', animationDelay: '.3s' }}></span>
          </div>
          <div
            style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', fontSize: '12px' }}
          >
            {(
              [
                ['Available', 'var(--k-2FA86F)', inv.available],
                ['Reserved', 'var(--k-D39A2C)', inv.reserved],
                ['Sold', 'var(--k-4A5480)', inv.sold],
              ] as const
            ).map(([label, color, n]) => (
              <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }} key={label}>
                <span style={{ color: 'var(--k-A3ACC6)' }}>
                  <span
                    className="sw"
                    style={{ background: color, width: '8px', height: '8px', borderRadius: '2px' }}
                  ></span>
                  {label}
                </span>
                <strong style={{ fontSize: '18px' }}>{n}</strong>
              </span>
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              paddingTop: '12px',
              borderTop: '1px solid var(--k-1C2850)',
            }}
          >
            <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
              Latest properties
            </span>
            {data.latest.map((l) => (
              <div className="vis" key={l.id}>
                <span style={{ flex: '1' }}>
                  <strong style={{ fontSize: '13px' }}>{l.name}</strong>
                  <br />
                  <span className="sub">{l.sub}</span>
                </span>
                <span className={l.pCls}>{l.status}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section id="team" className="card" aria-labelledby="tm-h">
        <div className="ch">
          <div style={COL}>
            <h2 id="tm-h" className="ct">
              Who is following up?
            </h2>
            <span className="sub">Active leads, overdue tasks and visits per agent · this week</span>
          </div>
          <Go href={data.links.schedule} style={MORE}>
            Team schedule →
          </Go>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          {data.team.map((a) => (
            <div
              key={a.id}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                padding: '14px',
                borderRadius: '14px',
                background: 'var(--k-0A1028)',
                border: '1px solid var(--k-18224A)',
              }}
            >
              <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <span className={a.avCls} style={{ width: '34px', height: '34px' }}>
                  {a.ini}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <strong style={{ fontSize: '13px' }}>{a.name}</strong>
                  <span className="sub">{a.role}</span>
                </span>
              </span>
              <span
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: '6px',
                  fontSize: '11px',
                  color: 'var(--k-8690B0)',
                }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <strong style={{ fontSize: '16px', color: 'var(--k-EDF0F7)' }}>{a.leads}</strong>Leads
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <strong style={{ fontSize: '16px', color: a.od > 1 ? 'var(--k-FF9C9C)' : 'var(--k-EDF0F7)' }}>
                    {a.od}
                  </strong>
                  Overdue
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <strong style={{ fontSize: '16px', color: 'var(--k-EDF0F7)' }}>{a.vis}</strong>Visits
                </span>
              </span>
            </div>
          ))}
          {!data.team.length && (
            <p className="sub" style={EMPTY} data-qa-extra="empty">
              No sales people in your view.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
