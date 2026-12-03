'use client';
// The customer profile's content (design/CrmLead.dc.html `main.content`), with the design's markup, classes and copy.
// The server page (src/app/(crm-lead)/admin/leads/[id]/page.tsx) reads the lead in the user's scope; this island keeps
// the design's interactions, each one a call to the CRM API (src/server/crm/lead-api.ts) whose answer shows at once
// (the change, and the new timeline entry marked `new` as the design marks it) until the refreshed server data
// replaces it. "Confirm reservation" reserves the lead's unit through Units & reservations' API (units.status changes
// only in src/server/inventory/*); "Release reservation…" opens that unit there, with its release dialog.
// Additions to the design, marked `data-qa-extra` (docs/qa/crm-lead/README.md): the attribution's extra rows and its
// visits, the timeline filter, the reservation note, the error line and the screen-reader status.
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useTransition, type CSSProperties } from 'react';
import {
  ACTIVITY_TABS,
  LOST_REASONS,
  NEXT_ACTIONS,
  OPEN_STAGES,
  PRIORITY_LABELS,
  stagePill,
  stepsView,
  type ActivityKind,
  type LeadProfile,
  type LostReason,
  type NextAction,
  type Priority,
  type ProfilePatch,
  type ProfileResult,
  type StepStage,
  type TaskAction,
  type TaskView,
  type TimelineItem,
} from '@/lib/crm/lead-profile';

/** The design's visually hidden labels (CrmLead's stylesheet has no `.sr` class). */
const SR: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
};
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This lead no longer exists (it may have been merged).',
  429: 'Too many requests: wait a moment and try again.',
};
const ROW: CSSProperties = {
  display: 'flex',
  gap: '10px',
  alignItems: 'center',
  padding: '12px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
};
const BLUE: CSSProperties = { color: 'var(--k-9FB0FF)', borderColor: 'rgb(var(--r-159-176-255) / .35)' };
const NEXT_KEYS = Object.keys(NEXT_ACTIONS) as NextAction[];
type Show = 'all' | 'crm' | 'web';

type Local = { base: string; patch: ProfilePatch; added: TimelineItem[] };

export function LeadProfileView({ data }: { data: LeadProfile }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [local, setLocal] = useState<Local>({ base: data.version, patch: {}, added: [] });
  const [held, setHeld] = useState<TaskView | null>(null);
  const [lostOpen, setLostOpen] = useState(false);
  const [reason, setReason] = useState<LostReason | ''>('');
  const [reasonErr, setReasonErr] = useState(false);
  const [resOpen, setResOpen] = useState(false);
  // The reserve dialog (Units & reservations' API: src/server/inventory/transitions.ts `reserveUnit`).
  const agentOptions = data.owners.filter((o) => o.value.startsWith('u:'));
  const [resForm, setResForm] = useState(() => ({
    startsOn: data.dates.today,
    expiresOn: data.dates.inAWeek,
    agent: data.ownerValue.startsWith('u:') ? data.ownerValue : (agentOptions[0]?.value ?? ''),
    notes: '',
  }));
  const [tab, setTab] = useState<ActivityKind>('note');
  const [note, setNote] = useState('');
  const [action, setAction] = useState<NextAction>('call');
  const [date, setDate] = useState(data.dates.tomorrow);
  const [time, setTime] = useState('18:00');
  const [show, setShow] = useState<Show>('all');
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState('');
  const [status, setStatus] = useState('');
  // Entries on screen when the page opened; later ones are the design's `ev new`.
  const [seenIds] = useState(() => new Set(data.timeline.map((e) => e.id)));
  const lostSelect = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (lostOpen) lostSelect.current?.focus();
  }, [lostOpen]);

  // A local change holds until the server's copy of the lead moves on.
  const live = local.base === data.version ? local : { base: data.version, patch: {}, added: [] };
  const p = { ...data, ...live.patch };
  const serverIds = new Set(data.timeline.map((e) => e.id));
  const timeline = [...live.added.filter((e) => !serverIds.has(e.id)), ...data.timeline];
  const task = held ?? (live.patch.task !== undefined ? live.patch.task : data.task);
  const lost = p.stage === 'lost';
  const [stageName, stagePillCls] = stagePill(p.stage, p.lostFrom);
  const steps = stepsView(p.stage, p.lostFrom);
  const tabDef = ACTIVITY_TABS.find((t) => t[0] === tab)!;
  const hasWeb = timeline.some((e) => e.web);
  const shown = timeline.filter((e) => show === 'all' || (show === 'web') === e.web);

  function apply(patch: ProfilePatch | undefined, events: TimelineItem[] | undefined) {
    setLocal((cur) => {
      const base = cur.base === data.version ? cur : { base: data.version, patch: {}, added: [] };
      return { base: data.version, patch: { ...base.patch, ...patch }, added: [...(events ?? []), ...base.added] };
    });
  }

  /** Calls an action; `optimistic` shows at once and is undone on a refusal. */
  async function act(path: string, body: unknown, opts: { optimistic?: ProfilePatch; ownPatch?: boolean } = {}) {
    const before = live;
    if (opts.optimistic) apply(opts.optimistic, undefined);
    setBusy(true);
    setAlert('');
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const json = (await res.json().catch(() => null)) as ProfileResult | null;
      if (!res.ok || !json || !json.ok) {
        setLocal(before);
        const message =
          (json && !json.ok && json.message) || ERROR_TEXT[res.status] || 'Something went wrong: nothing was saved.';
        if (json && !json.ok && json.error === 'reason_required') setReasonErr(true);
        else setAlert(message);
        return null;
      }
      apply(opts.ownPatch === false ? undefined : json.patch, json.events);
      setStatus(json.message);
      startTransition(() => router.refresh());
      return json;
    } catch {
      setLocal(before);
      setAlert('No connection: nothing was saved. Try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const base = `/api/crm/leads/${p.id}`;
  const pick = (key: StepStage) => {
    if (!p.perms.edit || busy || (key === p.stage && !lost)) return;
    const open = (OPEN_STAGES as readonly string[]).includes(key) && !lost;
    void act(`${base}/stage`, { stage: key }, open ? { optimistic: { stage: key } } : {});
  };
  const confirmReserve = async () => {
    if (!p.unitId) return;
    const res = await act(`/api/crm/inventory/units/${p.unitId}/reserve`, { lead: p.id, ...resForm });
    if (res) setResOpen(false);
  };
  const confirmLost = async () => {
    if (!reason) return setReasonErr(true);
    const res = await act(`${base}/lost`, { reason });
    if (res) setLostOpen(false);
  };
  const saveActivity = async () => {
    if (!note.trim()) return;
    const res = await act(`${base}/activities`, { kind: tab, text: note.trim() });
    if (res) {
      setNote('');
      if (tab === 'task') setHeld(null);
    }
  };
  const taskAction = async (t: TaskView, a: TaskAction) => {
    const res = await act(`${base}/tasks/${t.id}`, { action: a });
    if (!res) return;
    const next = res.patch?.task ?? null;
    // A task marked done stays on the card (with "Undo") until the page is reloaded, as the design keeps it.
    setHeld(a === 'done' && next ? next : null);
  };
  const addTask = async () => {
    const res = await act(`${base}/tasks`, { kind: action, date, time });
    if (res) setHeld(null);
  };

  return (
    <main className="content" aria-busy={refreshing || undefined}>
      {alert && (
        <div className="alert warn" role="alert" data-qa-extra="alert">
          {alert}
        </div>
      )}
      <p role="status" style={{ ...SR, margin: 0 }} data-qa-extra="status">
        {status}
      </p>
      <div className="card" style={{ gap: '18px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '16px',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', gap: '16px', alignItems: 'center', minWidth: '0' }}>
            <span
              style={{
                width: '60px',
                height: '60px',
                borderRadius: '18px',
                flex: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                font: '500 18px Unbounded, sans-serif',
                color: 'var(--k-0A0F24)',
                background: 'linear-gradient(135deg, var(--k-F3D48C), var(--k-B98E4A))',
              }}
            >
              {p.ini}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '0' }}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <h1 className="disp" style={{ margin: '0', fontSize: '24px', fontWeight: '400' }}>
                  {p.name}
                </h1>
                <span className={stagePillCls}>{stageName}</span>
                {p.priority === 'high' && <span className="p p-late">High priority</span>}
              </div>
              <span className="sub" style={{ fontSize: '13px' }}>
                {p.sub}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <a
              className="btn btn-ghost"
              href={p.contact.telHref ?? undefined}
              aria-disabled={p.contact.telHref ? undefined : 'true'}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"></path>
              </svg>
              Call
            </a>
            <a
              className="btn btn-wa"
              href={p.contact.waHref ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={p.contact.waHref ? undefined : 'true'}
            >
              WhatsApp
            </a>
            <a
              className="btn btn-ghost"
              href={p.contact.mailHref ?? undefined}
              aria-disabled={p.contact.mailHref ? undefined : 'true'}
            >
              Email
            </a>
            <a className="btn btn-ghost" href={p.scheduleHref}>
              Schedule visit
            </a>
            <button
              type="button"
              className="btn btn-gold"
              onClick={() => setResOpen(!p.reservation)}
              aria-expanded={resOpen ? 'true' : 'false'}
            >
              Reserve property
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setLostOpen(true)}
              disabled={!p.perms.edit || lost}
            >
              Mark lost
            </button>
          </div>
        </div>
        <nav aria-label="Sales stage" className="steps">
          {steps.map((s) => (
            <button
              key={s.key}
              type="button"
              className={s.cls}
              onClick={() => pick(s.key)}
              aria-current={s.cur === 'step' ? 'step' : 'false'}
              disabled={!p.perms.edit}
            >
              <span className="bar"></span>
              {s.label}
            </button>
          ))}
        </nav>
        {lostOpen && (
          <div
            className="modal"
            role="dialog"
            aria-label="Mark lead as lost"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setLostOpen(false);
                setReasonErr(false);
              }
            }}
          >
            <strong style={{ fontSize: '14px' }}>Mark {p.name} as lost?</strong>
            <span className="sub">
              A loss reason is required for the Lost Lead report. This is logged in the audit trail and can be reopened
              by a Sales Manager.
            </span>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label className="lbl" style={{ flex: '1 1 240px' }}>
                Loss reason *
                <select
                  ref={lostSelect}
                  className="sel"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value as LostReason | '');
                    setReasonErr(false);
                  }}
                  aria-invalid={reasonErr || undefined}
                  aria-describedby={reasonErr ? 'lost-e' : undefined}
                >
                  <option value="">Choose a reason…</option>
                  {Object.entries(LOST_REASONS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setLostOpen(false);
                  setReasonErr(false);
                }}
              >
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmLost} disabled={busy}>
                Confirm lost
              </button>
            </div>
            {reasonErr && (
              <span id="lost-e" style={{ color: 'var(--k-FF9C9C)', fontSize: '12px', fontWeight: '700' }}>
                Choose a loss reason to continue.
              </span>
            )}
          </div>
        )}
      </div>

      <div className="g3">
        <div className="colL">
          <section className="card" aria-labelledby="c-h">
            <h2 id="c-h" className="ct">
              Contact
            </h2>
            <dl className="kv" style={{ margin: '0' }}>
              <dt>Phone</dt>
              <dd>{p.contact.phone}</dd>
              <dt>WhatsApp</dt>
              <dd>
                {p.contact.verified ? `${p.contact.whatsapp} ` : p.contact.whatsapp}
                {p.contact.verified && (
                  <span className="p p-ok" style={{ marginLeft: '4px' }}>
                    Verified
                  </span>
                )}
              </dd>
              <dt>Email</dt>
              <dd>{p.contact.email}</dd>
              <dt>Prefers</dt>
              <dd>{p.contact.prefers}</dd>
              <dt>Language</dt>
              <dd>{p.contact.language}</dd>
              <dt>Time zone</dt>
              <dd>{p.contact.timeZone}</dd>
            </dl>
          </section>
          <section className="card" aria-labelledby="d-h">
            <h2 id="d-h" className="ct">
              Lead details
            </h2>
            <dl className="kv" style={{ margin: '0' }}>
              <dt>Company</dt>
              <dd style={p.details.company ? undefined : { color: 'var(--k-8690B0)' }}>{p.details.company ?? '—'}</dd>
              <dt>Purpose</dt>
              <dd>{p.details.purpose}</dd>
              <dt>Budget</dt>
              <dd>{p.details.budget}</dd>
              <dt>Agent</dt>
              <dd>
                <label style={{ display: 'block' }}>
                  <span style={SR}>Assigned agent</span>
                  <select
                    className="sel"
                    value={p.ownerValue}
                    disabled={!p.perms.assign || busy}
                    onChange={(e) =>
                      act(
                        `${base}/assign`,
                        { owner: e.target.value },
                        { optimistic: { ownerValue: e.target.value }, ownPatch: false },
                      )
                    }
                  >
                    {p.owners.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </dd>
              <dt>Priority</dt>
              <dd>
                <label style={{ display: 'block' }}>
                  <span style={SR}>Priority</span>
                  <select
                    className="sel"
                    value={p.priority}
                    disabled={!p.perms.edit || busy}
                    onChange={(e) =>
                      act(
                        `${base}/priority`,
                        { priority: e.target.value },
                        { optimistic: { priority: e.target.value as Priority } },
                      )
                    }
                  >
                    {(Object.keys(PRIORITY_LABELS) as Priority[]).map((k) => (
                      <option key={k} value={k}>
                        {PRIORITY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
              </dd>
            </dl>
            <span className="lbl">Interested property</span>
            {p.property ? (
              <a className="prop" href={p.property.href}>
                <span className="thumb" aria-hidden="true">
                  <i style={{ left: '6px', width: '14px', height: '34px' }}></i>
                  <i style={{ left: '23px', width: '18px', height: '48px' }}></i>
                  <i style={{ left: '44px', width: '14px', height: '28px' }}></i>
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0', flex: '1' }}>
                  <strong style={{ fontSize: '13px' }}>{p.property.title}</strong>
                  <span className="sub">{p.property.sub}</span>
                </span>
                {p.property.status && <span className={p.property.pillCls}>{p.property.status}</span>}
              </a>
            ) : (
              <span className="sub" style={{ fontSize: '13px' }}>
                No property chosen yet.
              </span>
            )}
          </section>
          <section className="card" aria-labelledby="a-h">
            <h2 id="a-h" className="ct">
              Source &amp; attribution
            </h2>
            <dl className="kv" style={{ margin: '0' }}>
              {p.attribution.facts.map((f) => (
                <Fragment key={f.k}>
                  <dt>{f.k}</dt>
                  <dd>{f.v}</dd>
                </Fragment>
              ))}
              {p.attribution.extra.map((f) => (
                <Fragment key={`x-${f.k}`}>
                  <dt data-qa-extra="origin">{f.k}</dt>
                  <dd data-qa-extra="origin">{f.v}</dd>
                </Fragment>
              ))}
            </dl>
            <div className="utm">
              {p.attribution.utm.map((u, i) => (
                <Fragment key={u.k}>
                  {i > 0 && <br />}
                  {`${u.k}=`}
                  <b>{u.v}</b>
                </Fragment>
              ))}
            </div>
            <span className="sub">{p.attribution.note}</span>
            {p.attribution.visits.length > 0 && (
              <>
                <span className="lbl" data-qa-extra="visits">
                  Visits
                </span>
                <dl className="kv" style={{ margin: '0' }} data-qa-extra="visits">
                  {p.attribution.visits.map((v) => (
                    <Fragment key={v.k}>
                      <dt>{v.k}</dt>
                      <dd>{v.v}</dd>
                    </Fragment>
                  ))}
                </dl>
              </>
            )}
          </section>
        </div>

        <div className="colC">
          <section className="card" aria-labelledby="log-h">
            <h2 id="log-h" className="ct">
              Log activity
            </h2>
            <div className="tabs" role="tablist" aria-label="Activity type">
              {ACTIVITY_TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={id === tab ? 'true' : 'false'}
                  className={id === tab ? 'on' : ''}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="lbl">
              <span style={SR}>Activity text</span>
              <textarea
                className="inp"
                placeholder={tabDef[3]}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={2000}
                style={{ textTransform: 'none', letterSpacing: '0', fontWeight: '500' }}
              ></textarea>
            </label>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              <span className="sub">Visible to Sales Manager and assigned agent</span>
              <button type="button" className="btn btn-gold" onClick={saveActivity} disabled={!p.perms.edit || busy}>
                Save {tabDef[2]}
              </button>
            </div>
          </section>
          <section className="card" aria-labelledby="tl-h">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
              <h2 id="tl-h" className="ct">
                Activity timeline
              </h2>
              <span className="sub">{`${shown.length} events · newest first`}</span>
            </div>
            {hasWeb && (
              <div className="chips" role="group" aria-label="Show in the timeline" data-qa-extra="timeline-filter">
                {(
                  [
                    ['all', 'Everything'],
                    ['crm', 'Sales activity'],
                    ['web', 'Website journey'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={'chip' + (show === key ? ' on' : '')}
                    aria-pressed={show === key ? 'true' : 'false'}
                    onClick={() => setShow(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <ol className="tl" style={{ listStyle: 'none', margin: '0' }}>
              {shown.map((e) => (
                <li key={e.id} className={'ev' + (seenIds.has(e.id) ? '' : ' new')}>
                  <span className={'dot' + (e.tone ? ` ${e.tone}` : '')} aria-hidden="true">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="12" r="6"></circle>
                    </svg>
                  </span>
                  <span style={{ display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '13px' }}>{e.title}</strong>
                    <span className="sub">{`${e.when} · ${e.by}`}</span>
                  </span>
                  <div className="body">{e.text}</div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className="colR">
          <section className="card" aria-labelledby="nf-h">
            <h2 id="nf-h" className="ct">
              Next follow-up
            </h2>
            {task ? (
              <div className={task.late ? 'task' : 'task ok'}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                  <strong style={{ fontSize: '13px' }}>{task.title}</strong>
                  <span className={task.done ? 'p p-ok' : task.late ? 'p p-late' : 'p p-res'}>{task.due}</span>
                </div>
                <span className="sub">{task.sub}</span>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => taskAction(task, task.done ? 'undo' : 'done')}
                    style={{ minHeight: '36px' }}
                    disabled={!p.perms.edit || busy}
                  >
                    {task.done ? 'Undo' : 'Mark done'}
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => taskAction(task, 'tomorrow')}
                    disabled={!p.perms.edit || busy}
                  >
                    Tomorrow 18:00
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => taskAction(task, 'week')}
                    disabled={!p.perms.edit || busy}
                  >
                    Next week
                  </button>
                </div>
              </div>
            ) : (
              <div className="task ok">
                <strong style={{ fontSize: '13px' }}>No follow-up planned</strong>
                <span className="sub">Add the next action below, so the lead isn’t forgotten.</span>
              </div>
            )}
            <span className="lbl">Add next action</span>
            <div className="chips">
              {NEXT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={'chip' + (key === action ? ' on' : '')}
                  aria-pressed={key === action ? 'true' : 'false'}
                  onClick={() => setAction(key)}
                >
                  {NEXT_ACTIONS[key]}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
              <label className="lbl">
                Date
                <input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className="lbl">
                Time
                <input className="inp" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
            </div>
            <button type="button" className="btn btn-ghost" onClick={addTask} disabled={!p.perms.edit || busy}>
              Add “{NEXT_ACTIONS[action]}” task
            </button>
          </section>

          <section className="card" aria-labelledby="sv-h">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
              <h2 id="sv-h" className="ct">
                Site visits
              </h2>
              <a href={p.scheduleHref} style={{ fontSize: '12px', fontWeight: '800' }}>
                + Schedule
              </a>
            </div>
            {p.visits.map((v, i) => (
              <div key={i} style={ROW}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: '1' }}>
                  <strong style={{ fontSize: '13px' }}>{v.title}</strong>
                  <span className="sub">{v.sub}</span>
                </span>
                <span className={v.pillCls} style={v.blue ? BLUE : undefined}>
                  {v.status}
                </span>
              </div>
            ))}
            {!p.visits.length && (
              <span className="sub" style={{ fontSize: '13px' }}>
                No site visits yet.
              </span>
            )}
          </section>

          <section className="card" aria-labelledby="rs-h">
            <h2 id="rs-h" className="ct">
              Reservation
            </h2>
            {!resOpen && !p.reservation && (
              <span className="sub" style={{ fontSize: '13px' }}>
                No reservation yet. Reserving holds {p.unitCode ?? 'a unit'} for this lead and switches the website to
                “Reserved”.
              </span>
            )}
            {resOpen && !p.reservation && (
              <div
                className="modal"
                role="dialog"
                aria-label="Reserve property"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setResOpen(false);
                }}
              >
                <strong style={{ fontSize: '14px' }}>
                  Reserve {p.unitCode ?? 'a unit'} for {p.name}
                </strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                  <label className="lbl">
                    Reserved on
                    <input
                      className="inp"
                      type="date"
                      value={resForm.startsOn}
                      max={p.dates.today}
                      onChange={(e) => setResForm({ ...resForm, startsOn: e.currentTarget.value })}
                    />
                  </label>
                  <label className="lbl">
                    Expires
                    <input
                      className="inp"
                      type="date"
                      value={resForm.expiresOn}
                      min={p.dates.today}
                      onChange={(e) => setResForm({ ...resForm, expiresOn: e.currentTarget.value })}
                    />
                  </label>
                </div>
                <label className="lbl">
                  Responsible agent
                  <select
                    className="sel"
                    value={resForm.agent}
                    onChange={(e) => setResForm({ ...resForm, agent: e.currentTarget.value })}
                  >
                    {agentOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label.split(' · ')[0]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Notes
                  <input
                    className="inp"
                    type="text"
                    placeholder="Deposit received by bank transfer…"
                    style={{ textTransform: 'none', letterSpacing: '0' }}
                    value={resForm.notes}
                    maxLength={500}
                    onChange={(e) => setResForm({ ...resForm, notes: e.currentTarget.value })}
                  />
                </label>
                {!p.unitId && (
                  <span className="sub" data-qa-extra="reserve-note">
                    {p.name} asked about a project, not a unit yet: choose the unit in{' '}
                    <a href={p.inventoryHref}>Units &amp; reservations</a>.
                  </span>
                )}
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-ghost" onClick={() => setResOpen(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-gold"
                    onClick={confirmReserve}
                    disabled={busy || !p.unitId || !p.perms.reserve}
                  >
                    Confirm reservation
                  </button>
                </div>
              </div>
            )}
            {p.reservation && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className={p.reservation.expired ? 'alert warn' : 'alert ok'}>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    style={{ flex: 'none' }}
                  >
                    <path d="M5 12l5 5L20 7"></path>
                  </svg>
                  {p.reservation.expired
                    ? `${p.reservation.unit}’s reservation expired on ${p.reservation.until}: awaiting a manager’s decision. The website still shows “Reserved”.`
                    : `${p.reservation.unit} reserved until ${p.reservation.until}. The public website now shows “Reserved”.`}
                </div>
                <dl className="kv" style={{ margin: '0' }}>
                  <dt>Reserved on</dt>
                  <dd>{p.reservation.startsOn}</dd>
                  <dt>Expires</dt>
                  <dd>{p.reservation.expiresOn}</dd>
                  <dt>Agent</dt>
                  <dd>{p.reservation.agent}</dd>
                </dl>
                <a className="btn btn-danger" href={p.releaseHref ?? p.inventoryHref}>
                  Release reservation…
                </a>
              </div>
            )}
          </section>

          {lost && (
            <section className="card" aria-labelledby="oc-h">
              <h2 id="oc-h" className="ct">
                Outcome
              </h2>
              <div className="alert warn">Lost · {p.lostReason}. Included in the Lost Lead report.</div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => act(`${base}/reopen`, {})}
                disabled={!p.perms.reopen || busy}
                title={p.perms.reopen ? undefined : 'A Sales Manager can reopen this lead'}
              >
                Reopen lead
              </button>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
