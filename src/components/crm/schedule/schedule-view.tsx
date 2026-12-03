'use client';
// Follow-ups & visits' content (design/CrmSchedule.dc.html `main.content`), with the design's markup, classes and copy.
// The server page reads MySQL in the user's scope (src/server/visits/schedule.ts); this island keeps the design's
// interactions:
// - the week segment and the Agent filter live in the URL (`?week=`, `?agent=`): a change replaces it and the server
//   renders the week;
// - a card shows its visit in "Visit details" at once (`?visit=` follows without a reload); as in the design, the
//   selection stays when the week or the agent changes;
// - the status buttons: Scheduled ⇄ Confirmed save at once; Completed, No-show and Cancelled open the outcome form
//   (what happened, the lead's next step and stage), then save (POST /api/crm/visits/<id>/status);
// - "Reschedule" opens the time form (date, time, length, agent, "confirmed with the customer"), no double booking;
// - "Send reminder" opens WhatsApp with the reminder text and logs it; "Open lead" opens the profile;
// - "New site visit" (and CrmLead's "+ Schedule") opens the booking form in the drawer;
// - a follow-up's checkbox marks it done or not done through the customer profile's task endpoint.
// Each answer's `patch` shows at once (keyed to the visit's `updated_at`), then the page refreshes. Additions marked
// `data-qa-extra` (docs/qa/crm-schedule/README.md): the extra week buttons, the forms, the status and error lines,
// the reminders the agent got, empty notes.
import { useRouter } from 'next/navigation';
import { useState, useTransition, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { NEXT_ACTIONS, OPEN_STAGES, STAGE_LABELS, type NextAction, type OpenStage } from '@/lib/crm/lead-profile';
import {
  HOUR_LABELS,
  TASK_DUE_COLORS,
  VIDEO_CHANNELS,
  VISIT_LENGTHS,
  VISIT_STATUS_KEYS,
  VISIT_STATUS_LABELS,
  VISIT_STATUS_STYLE,
  VISIT_TYPE_OPTIONS,
  isClosing,
  lengthText,
  scheduleHref,
  visitorTime,
  type ScheduleData,
  type ScheduleQuery,
  type TaskItem,
  type VisitAnswer,
  type VisitDetail,
  type VisitPatch,
  type VisitStatusKey,
  type VisitTypeKey,
} from '@/lib/crm/schedule';

const ROW: CSSProperties = { display: 'flex', gap: '8px', flexWrap: 'wrap' };
const COL: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '10px' };
const TWO: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
  gap: '10px',
};
const FORM: CSSProperties = {
  ...COL,
  padding: '14px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-1C2850)',
};
const AREA: CSSProperties = {
  height: 'auto',
  minHeight: '72px',
  padding: '10px',
  resize: 'vertical',
  lineHeight: 1.45,
};
const ERR: CSSProperties = { color: 'var(--k-FF9C9C)', fontSize: '12px', fontWeight: 700 };
const CHECK: CSSProperties = { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', fontWeight: 700 };
const NOTES: CSSProperties = {
  padding: '12px 14px',
  borderRadius: '10px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-1C2850)',
  fontSize: '13px',
  lineHeight: '1.55',
  color: 'var(--k-C9D0E6)',
};
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This visit no longer exists.',
  429: 'Too many requests: wait a moment and try again.',
};
const DAY = 86_400_000;

/** An Addis date ("2026-11-02") `n` days on, skipping a Sunday (the sales gallery's day off). */
function dayAfter(iso: string, n: number): string {
  const d = new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY);
  if (d.getUTCDay() === 0) d.setTime(d.getTime() + DAY);
  return d.toISOString().slice(0, 10);
}

async function post(url: string, body: unknown): Promise<VisitAnswer> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const json = (await res.json().catch(() => null)) as VisitAnswer | null;
    if (json && (json.ok || json.message)) return json;
    return { ok: false, error: 'http', message: ERROR_TEXT[res.status] ?? 'Not saved: try again.' };
  } catch {
    return { ok: false, error: 'network', message: 'No connection: try again.' };
  }
}

type Form = { id: string; kind: 'outcome'; status: VisitStatusKey } | { id: string; kind: 'reschedule' } | null;
type Note = { id: string | null; text: string; error: boolean; errors?: Record<string, string> } | null;

export function ScheduleView({ data }: { data: ScheduleData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pending, setPending] = useState<Partial<ScheduleQuery> | null>(null);
  const [sel, setSel] = useState({ id: data.selected?.id ?? null, for: data.generatedAt });
  const [patches, setPatches] = useState<Record<string, { p: VisitPatch; base: string }>>({});
  const [form, setForm] = useState<Form>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const [ticks, setTicks] = useState<Record<number, { done: boolean; base: string }>>({});
  const [creating, setCreating] = useState({ open: !!data.create, for: data.query.create });

  // New server data: keep the local pick when the week still has it, else the server's selection.
  let selId = sel.id;
  if (sel.for !== data.generatedAt) {
    selId = sel.id && data.details[sel.id] ? sel.id : (data.selected?.id ?? null);
    setSel({ id: selId, for: data.generatedAt });
  }
  let createOpen = creating.open;
  if (creating.for !== data.query.create) {
    createOpen = !!data.create;
    setCreating({ open: createOpen, for: data.query.create });
  }

  const shown = { ...data.query, ...(navigating ? pending : null) };
  const go = (patch: Partial<ScheduleQuery>) => {
    setPending(patch);
    setForm(null);
    startTransition(() => router.replace(scheduleHref({ ...data.query, ...patch }), { scroll: false }));
  };
  const refresh = () => startTransition(() => router.refresh());

  const effective = (d: VisitDetail): VisitDetail => {
    const pt = patches[d.id];
    return pt && pt.base === d.version ? { ...d, ...pt.p } : d;
  };
  const statusOf = (id: string, status: VisitStatusKey, version: string) => {
    const pt = patches[id];
    return pt && pt.base === version && pt.p.status ? pt.p.status : status;
  };
  const picked = selId ? data.details[selId] : undefined;
  const cur = picked ? effective(picked) : null;

  const pick = (id: string) => {
    setSel({ id, for: data.generatedAt });
    setForm(null);
    setNote(null);
    setCreating({ open: false, for: data.query.create });
    window.history.replaceState(null, '', scheduleHref({ ...data.query, visit: id, create: '' }));
  };

  async function act(d: VisitDetail, url: string, body: unknown, onDone?: () => void) {
    setBusy(true);
    setNote(null);
    const answer = await post(url, body);
    setBusy(false);
    if (!answer.ok) {
      setNote({ id: d.id, text: answer.message, error: true, errors: answer.errors });
      return false;
    }
    if (answer.patch) setPatches((m) => ({ ...m, [d.id]: { p: answer.patch!, base: d.version } }));
    setNote({ id: d.id, text: answer.message, error: false });
    onDone?.();
    refresh();
    return true;
  }

  const setStatus = (d: VisitDetail, status: VisitStatusKey) => {
    if (!d.canEdit || busy || status === d.status) return;
    if (isClosing(status)) {
      setNote(null);
      setForm({ id: d.id, kind: 'outcome', status });
      return;
    }
    setForm(null);
    void act(d, `/api/crm/visits/${d.id}/status`, { status });
  };

  // ── Follow-up tasks: the local tick until the server's copy of the task moves on ──
  const isDone = (task: TaskItem) => {
    const tk = ticks[task.id];
    return tk && tk.base === task.version ? tk.done : task.done;
  };
  const [taskError, setTaskError] = useState<string | null>(null);
  async function toggle(task: TaskItem) {
    if (!task.canEdit) return;
    const done = !isDone(task);
    setTicks((m) => ({ ...m, [task.id]: { done, base: task.version } }));
    setTaskError(null);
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
      refresh();
    } catch (e) {
      setTicks((m) => {
        const next = { ...m };
        delete next[task.id];
        return next;
      });
      setTaskError(e instanceof Error ? e.message : 'The follow-up wasn’t saved: try again.');
    }
  }

  const sunday = data.days.length === 7;
  const busyMain = navigating || undefined;

  return (
    <main className="content" aria-busy={busyMain}>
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
          <h1 className="disp" style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}>
            Follow-ups &amp; site visits
          </h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Every visit is linked to a lead, a property and an agent · {data.visitCount} visit
            {data.visitCount === 1 ? '' : 's'} {data.week.phrase}
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="seg" role="group" aria-label="Week">
            {data.weeks.map((w) => (
              <button
                key={w.week}
                type="button"
                className={(shown.week || data.week.thisWeek) === w.week || (w.on && !navigating) ? 'on' : ''}
                aria-pressed={w.on ? 'true' : 'false'}
                onClick={() => !w.on && go({ week: w.week === data.week.thisWeek ? '' : w.week, visit: selId ?? '' })}
                {...(w.extra && { 'data-qa-extra': 'week' })}
              >
                {w.label}
              </button>
            ))}
          </div>
          <label
            style={{
              display: 'flex',
              gap: '8px',
              alignItems: 'center',
              fontSize: '12px',
              fontWeight: '700',
              color: 'var(--k-8690B0)',
            }}
          >
            Agent
            <select
              className="sel"
              style={{ width: 'auto' }}
              value={data.agentLocked ? '' : shown.agent}
              disabled={data.agentLocked}
              onChange={(e) => go({ agent: e.currentTarget.value, visit: selId ?? '' })}
            >
              <option value="">{data.agentLocked ? 'My visits' : 'All agents'}</option>
              {!data.agentLocked &&
                data.agents.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <section
          className="card"
          style={{ flex: '999 1 640px', padding: '0', overflow: 'hidden' }}
          aria-labelledby="cal-h"
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              padding: '16px 18px 6px',
              alignItems: 'center',
            }}
          >
            <h2 id="cal-h" className="ct">
              Site visit calendar
            </h2>
            <div className="legend" aria-label="Status legend">
              <span>
                <i style={{ background: 'var(--k-9FB0FF)' }}></i>Scheduled
              </span>
              <span>
                <i style={{ background: 'var(--k-4BE39A)' }}></i>Confirmed
              </span>
              <span>
                <i style={{ background: 'var(--k-7FD3F7)' }}></i>Completed
              </span>
              <span>
                <i style={{ background: 'var(--k-6A7396)' }}></i>Cancelled
              </span>
              <span>
                <i style={{ background: 'var(--k-FF9C9C)' }}></i>No-show
              </span>
            </div>
          </div>
          <div className="calw">
            <div
              className="cal"
              style={
                sunday ? { gridTemplateColumns: '48px repeat(7,minmax(120px,1fr))', minWidth: '940px' } : undefined
              }
            >
              <div style={{ borderBottom: '1px solid var(--k-1C2850)' }}></div>
              {data.days.map((d) => (
                <div key={d.date} className={d.today ? 'dh today' : 'dh'}>
                  <span>{d.dow}</span>
                  <b>{d.n}</b>
                </div>
              ))}
              <div className="hours">
                {HOUR_LABELS.map((h) => (
                  <span key={h.l} style={{ top: `${h.y}px` }}>
                    {h.l}
                  </span>
                ))}
              </div>
              {data.days.map((d) => (
                <div key={d.date} className="day">
                  {d.evs.map((e) => {
                    const status = statusOf(e.id, e.status, e.version);
                    const [fg, bg, bd] = VISIT_STATUS_STYLE[status];
                    const [lane, lanes] = e.lane;
                    const split =
                      lanes > 1
                        ? {
                            left: `calc(4px + (100% - 8px) * ${lane} / ${lanes})`,
                            right: `calc(4px + (100% - 8px) * ${lanes - lane - 1} / ${lanes})`,
                          }
                        : null;
                    return (
                      <button
                        key={e.id}
                        type="button"
                        className={`ev${e.id === selId ? ' on' : ''}${status === 'cancelled' ? ' cx' : ''}`}
                        onClick={() => pick(e.id)}
                        style={{
                          top: `${e.top}px`,
                          height: `${e.h}px`,
                          background: bg,
                          borderColor: bd,
                          animationDelay: `${e.d}s`,
                          ...split,
                        }}
                        aria-label={e.aria.replace(/[^,]+$/, ` ${VISIT_STATUS_LABELS[status]}`)}
                        aria-pressed={e.id === selId ? 'true' : 'false'}
                      >
                        <b>{e.who}</b>
                        <span>
                          {e.time} · {e.unit}
                        </span>
                        <span style={{ color: fg, fontWeight: '800' }}>{VISIT_STATUS_LABELS[status]}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>

        <aside className="card drawer" aria-labelledby="dv-h">
          {createOpen && data.create ? (
            <CreateVisit
              data={data}
              onCancel={() => {
                setCreating({ open: false, for: data.query.create });
                go({ create: '' });
              }}
              onDone={(href) => startTransition(() => router.replace(href, { scroll: false }))}
            />
          ) : cur ? (
            <Details
              d={cur}
              busy={busy}
              form={form && form.id === cur.id ? form : null}
              note={note && note.id === cur.id ? note : null}
              today={data.today}
              setStatus={(s) => setStatus(cur, s)}
              openReschedule={() => {
                setNote(null);
                setForm(form?.kind === 'reschedule' ? null : { id: cur.id, kind: 'reschedule' });
              }}
              closeForm={() => setForm(null)}
              agents={data.agents}
              submitOutcome={(body) => act(cur, `/api/crm/visits/${cur.id}/status`, body, () => setForm(null))}
              submitReschedule={(body) => act(cur, `/api/crm/visits/${cur.id}/reschedule`, body, () => setForm(null))}
              logReminder={() => {
                void fetch(`/api/crm/visits/${cur.id}/reminder`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: '{}',
                  keepalive: true,
                })
                  .then((r) => r.json())
                  .then((a: VisitAnswer) => {
                    setNote({ id: cur.id, text: a.message, error: !a.ok });
                    if (a.ok) refresh();
                  })
                  .catch(() => undefined);
              }}
            />
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
                <h2 id="dv-h" className="ct">
                  Visit details
                </h2>
              </div>
              <span className="sub" style={{ fontSize: '13px' }} data-qa-extra="empty">
                No visits {data.week.phrase}
                {data.query.agent || data.query.q ? ' in this view' : ''}.
                {data.canCreate ? ' Book one with “New site visit”.' : ''}
              </span>
            </>
          )}
        </aside>
      </div>

      <section className="card" aria-labelledby="fu-h">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="fu-h" className="ct">
              Follow-up tasks
            </h2>
            <span className="sub">Every active lead carries a next action · filter by agent, status and due date</span>
          </div>
          <div className="seg" role="tablist" aria-label="Due">
            {data.tasks.tabs.map((tab) => {
              const on = shown.tasks === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={on ? 'true' : 'false'}
                  className={on ? 'on' : ''}
                  onClick={() => go({ tasks: tab.key })}
                >
                  {tab.label} · {tab.n}
                </button>
              );
            })}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {data.tasks.items.map((task) => {
            const done = isDone(task);
            return (
              <div key={task.id} className={done ? 'fu done' : 'fu'}>
                <button
                  type="button"
                  className={done ? 'cb on' : 'cb'}
                  onClick={() => void toggle(task)}
                  aria-label={`${done ? 'Reopen: ' : 'Mark done: '}${task.title}`}
                  aria-disabled={task.canEdit ? undefined : 'true'}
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
                <span style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '0' }}>
                  <span style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="type">{task.type}</span>
                    <strong className="fut" style={{ fontSize: '13px' }}>
                      {task.title}
                    </strong>
                  </span>
                  <span className="sub">
                    <Go href={task.leadHref} style={{ fontWeight: '700' }}>
                      {task.lead}
                    </Go>{' '}
                    · {task.prop} · {task.agentName}
                  </span>
                </span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: '800',
                    color: done ? TASK_DUE_COLORS.done : TASK_DUE_COLORS[task.tab],
                    whiteSpace: 'nowrap',
                  }}
                >
                  {done ? 'Done' : task.due}
                </span>
              </div>
            );
          })}
          {data.tasks.items.length === 0 && (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--k-8690B0)', fontSize: '13px' }}>
              Nothing here — every lead in this view has a scheduled next action.
            </div>
          )}
          {taskError && (
            <span role="alert" style={ERR} data-qa-extra="task-error">
              {taskError}
            </span>
          )}
        </div>
      </section>
    </main>
  );
}

/** A link to another screen, kept as the design's `<a>` without href when the role can't open it. */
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
    <a className={className} style={style} aria-disabled="true" title="Your role can’t open this">
      {children}
    </a>
  );
}

// ── Visit details ─────────────────────────────────────────────────────────────────────────────────────────────

function Details({
  d,
  busy,
  form,
  note,
  today,
  agents,
  setStatus,
  openReschedule,
  closeForm,
  submitOutcome,
  submitReschedule,
  logReminder,
}: {
  d: VisitDetail;
  busy: boolean;
  form: Form;
  note: Note;
  today: string;
  agents: ScheduleData['agents'];
  setStatus: (s: VisitStatusKey) => void;
  openReschedule: () => void;
  closeForm: () => void;
  submitOutcome: (body: unknown) => Promise<boolean>;
  submitReschedule: (body: unknown) => Promise<boolean>;
  logReminder: () => void;
}) {
  const notes = [d.notes, d.outcome && (d.notes ? `Outcome: ${d.outcome}` : d.outcome)].filter(Boolean).join(' · ');
  const rescheduling = form?.kind === 'reschedule';
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <h2 id="dv-h" className="ct">
          Visit details
        </h2>
        <span className="sub">{d.id}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <strong className="disp" style={{ fontSize: '18px', fontWeight: '400' }}>
          {d.who}
        </strong>
        <span className="sub">Lead {d.leadId} · linked</span>
      </div>
      <dl className="kv">
        <dt>Property</dt>
        <dd>
          <Go href={d.unitHref}>{d.unit}</Go>
        </dd>
        <dt>Date</dt>
        <dd>{d.date}</dd>
        <dt>Time</dt>
        <dd>{d.time}</dd>
        <dt>Type</dt>
        <dd>{d.kind}</dd>
        <dt>Agent</dt>
        <dd style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span className={d.agentCls}>{d.agentIni}</span>
          {d.agentName}
        </dd>
      </dl>
      <span className="lbl">Status</span>
      <div className="stbtns" role="group" aria-label="Visit status">
        {VISIT_STATUS_KEYS.map((s) => {
          const on = s === d.status || (form?.kind === 'outcome' && form.status === s);
          return (
            <button
              key={s}
              type="button"
              className={on ? 'stb on' : 'stb'}
              style={{ color: VISIT_STATUS_STYLE[s][0] }}
              onClick={() => setStatus(s)}
              disabled={!d.canEdit || busy}
              aria-pressed={s === d.status ? 'true' : 'false'}
            >
              {VISIT_STATUS_LABELS[s]}
            </button>
          );
        })}
      </div>
      {form?.kind === 'outcome' && (
        <OutcomeForm
          key={`${d.id}:${form.status}`}
          d={d}
          status={form.status}
          today={today}
          busy={busy}
          errors={note?.errors}
          onCancel={closeForm}
          onSubmit={submitOutcome}
        />
      )}
      <span className="lbl">Notes</span>
      <div style={NOTES}>{notes || '—'}</div>
      <div style={ROW}>
        {d.waHref ? (
          <a className="btn btn-wa" href={d.waHref} target="_blank" rel="noopener noreferrer" onClick={logReminder}>
            Send reminder
          </a>
        ) : (
          <a
            className="btn btn-wa"
            aria-disabled="true"
            title={
              d.canEdit
                ? 'No WhatsApp number on this lead, or the visit is over'
                : 'Only the visit’s agent or a manager sends reminders'
            }
          >
            Send reminder
          </a>
        )}
        <Go className="btn btn-ghost" href={d.leadHref}>
          Open lead
        </Go>
        <a
          className="btn btn-ghost"
          href="#reschedule"
          role="button"
          aria-expanded={rescheduling ? 'true' : 'false'}
          aria-disabled={d.canEdit && d.status !== 'completed' ? undefined : 'true'}
          onClick={(e) => {
            e.preventDefault();
            if (d.canEdit && d.status !== 'completed') openReschedule();
          }}
          onKeyDown={(e) => {
            if (e.key !== ' ') return;
            e.preventDefault();
            if (d.canEdit && d.status !== 'completed') openReschedule();
          }}
        >
          Reschedule
        </a>
      </div>
      {rescheduling && (
        <RescheduleForm
          key={d.id}
          d={d}
          today={today}
          agents={agents}
          busy={busy}
          errors={note?.errors}
          onCancel={closeForm}
          onSubmit={submitReschedule}
        />
      )}
      {note && !(note.error && note.errors && form) && (
        <span
          className="sub"
          role={note.error ? 'alert' : 'status'}
          style={note.error ? ERR : { color: 'var(--k-4BE39A)', fontWeight: 700 }}
          data-qa-extra="note"
        >
          {note.text}
        </span>
      )}
      {d.reminders.map((r) => (
        <span key={r} className="sub" data-qa-extra="reminded">
          {r}
        </span>
      ))}
      <span className="sub">
        Reminders go to the agent 24 h and 2 h before, in the CRM and by email. Status changes are logged.
      </span>
    </>
  );
}

// ── The outcome form (Completed, No-show, Cancelled) ──────────────────────────────────────────────────────────

const OUTCOME_LABELS: Partial<Record<VisitStatusKey, [label: string, placeholder: string, required: boolean]>> = {
  completed: ['What happened?', 'Liked the terrace; wants the payment plan…', true],
  no_show: ['Note (optional)', 'No answer on the day…', false],
  cancelled: ['Why was it cancelled?', 'Customer travelling; rebook next week…', true],
};
const NEXT_DEFAULT: Partial<Record<VisitStatusKey, NextAction | ''>> = {
  completed: 'after_viewing',
  no_show: 'schedule_viewing',
  cancelled: '',
};

function OutcomeForm({
  d,
  status,
  today,
  busy,
  errors,
  onCancel,
  onSubmit,
}: {
  d: VisitDetail;
  status: VisitStatusKey;
  today: string;
  busy: boolean;
  errors?: Record<string, string>;
  onCancel: () => void;
  onSubmit: (body: unknown) => Promise<boolean>;
}) {
  const [label, placeholder, required] = OUTCOME_LABELS[status]!;
  const early = ['new', 'contacted', 'qualified'].includes(d.leadStage);
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState<NextAction | ''>(d.canEditLead ? (NEXT_DEFAULT[status] ?? '') : '');
  const [date, setDate] = useState(dayAfter(today, 1));
  const [time, setTime] = useState('10:00');
  const [stage, setStage] = useState<OpenStage | ''>(
    status === 'completed' && early && d.canEditLead ? 'site_visit' : '',
  );
  const [local, setLocal] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (required && !outcome.trim()) {
      setLocal(status === 'completed' ? 'Write what happened at the visit.' : 'Write why the visit was cancelled.');
      return;
    }
    setLocal(null);
    await onSubmit({
      status,
      outcome: outcome.trim(),
      next: next ? { kind: next, date, time } : null,
      stage: stage || null,
    });
  };
  const outcomeError = local ?? errors?.outcome;
  return (
    <form
      style={FORM}
      onSubmit={submit}
      aria-label={`Mark ${VISIT_STATUS_LABELS[status]}`}
      noValidate
      data-qa-extra="outcome"
    >
      <strong style={{ fontSize: '13px' }}>
        Mark {d.id} {VISIT_STATUS_LABELS[status]}
      </strong>
      <label className="lbl">
        {label}
        <textarea
          className="inp"
          style={AREA}
          value={outcome}
          maxLength={255}
          placeholder={placeholder}
          required={required}
          aria-invalid={outcomeError ? 'true' : undefined}
          aria-describedby={outcomeError ? 'oc-err' : undefined}
          onChange={(e) => setOutcome(e.currentTarget.value)}
        ></textarea>
      </label>
      {outcomeError && (
        <span id="oc-err" role="alert" style={ERR}>
          {outcomeError}
        </span>
      )}
      {d.canEditLead && (
        <>
          <label className="lbl">
            Next step for the lead
            <select className="sel" value={next} onChange={(e) => setNext(e.currentTarget.value as NextAction | '')}>
              <option value="">No follow-up</option>
              {(Object.keys(NEXT_ACTIONS) as NextAction[]).map((k) => (
                <option key={k} value={k}>
                  {NEXT_ACTIONS[k]}
                </option>
              ))}
            </select>
          </label>
          {next && (
            <div style={TWO}>
              <label className="lbl">
                Due
                <input
                  className="inp"
                  type="date"
                  value={date}
                  min={today}
                  onChange={(e) => setDate(e.currentTarget.value)}
                />
              </label>
              <label className="lbl">
                At
                <input
                  className="inp"
                  type="time"
                  step={900}
                  value={time}
                  onChange={(e) => setTime(e.currentTarget.value)}
                />
              </label>
            </div>
          )}
          {errors?.next && (
            <span role="alert" style={ERR}>
              {errors.next}
            </span>
          )}
          {status !== 'cancelled' && (
            <label className="lbl">
              Lead stage
              <select className="sel" value={stage} onChange={(e) => setStage(e.currentTarget.value as OpenStage | '')}>
                <option value="">Keep {STAGE_LABELS[d.leadStage as OpenStage] ?? d.leadStage}</option>
                {OPEN_STAGES.filter((s) => s !== d.leadStage).map((s) => (
                  <option key={s} value={s}>
                    Move to {STAGE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      <div style={ROW}>
        <button type="submit" className="btn btn-gold" disabled={busy}>
          {busy ? 'Saving…' : `Save · ${VISIT_STATUS_LABELS[status]}`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ── The reschedule form ───────────────────────────────────────────────────────────────────────────────────────

function RescheduleForm({
  d,
  today,
  agents,
  busy,
  errors,
  onCancel,
  onSubmit,
}: {
  d: VisitDetail;
  today: string;
  agents: ScheduleData['agents'];
  busy: boolean;
  errors?: Record<string, string>;
  onCancel: () => void;
  onSubmit: (body: unknown) => Promise<boolean>;
}) {
  const past = d.dateValue < today;
  const [date, setDate] = useState(past ? dayAfter(today, 1) : d.dateValue);
  const [time, setTime] = useState(d.timeValue);
  const [minutes, setMinutes] = useState(d.minutes);
  const [agent, setAgent] = useState(d.agent);
  const [confirmed, setConfirmed] = useState(false);
  const at =
    /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? new Date(`${date}T${time}:00+03:00`) : null;
  const local = at && !Number.isNaN(at.getTime()) ? visitorTime(at, d.timeZone) : null;
  const lengths = VISIT_LENGTHS.includes(minutes as (typeof VISIT_LENGTHS)[number])
    ? VISIT_LENGTHS
    : [...VISIT_LENGTHS, minutes].sort((a, b) => a - b);
  return (
    <form
      id="reschedule"
      style={FORM}
      aria-label={`Reschedule ${d.id}`}
      noValidate
      data-qa-extra="reschedule"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit({ date, time, minutes, agent, confirmed });
      }}
    >
      <strong style={{ fontSize: '13px' }}>Reschedule {d.id}</strong>
      <div style={TWO}>
        <label className="lbl">
          Date
          <input
            className="inp"
            type="date"
            value={date}
            min={today}
            onChange={(e) => setDate(e.currentTarget.value)}
            aria-invalid={errors?.when ? 'true' : undefined}
          />
        </label>
        <label className="lbl">
          Time (Addis)
          <input
            className="inp"
            type="time"
            step={900}
            value={time}
            onChange={(e) => setTime(e.currentTarget.value)}
            aria-invalid={errors?.when ? 'true' : undefined}
          />
        </label>
        <label className="lbl">
          Length
          <select className="sel" value={minutes} onChange={(e) => setMinutes(Number(e.currentTarget.value))}>
            {lengths.map((m) => (
              <option key={m} value={m}>
                {lengthText(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl">
          Agent
          <select
            className="sel"
            value={agent}
            disabled={!d.canReassign}
            onChange={(e) => setAgent(e.currentTarget.value)}
          >
            {!d.agent && <option value="">No agent yet</option>}
            {(d.canReassign ? agents : agents.filter((a) => a.value === d.agent)).map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
            {d.agent && !agents.some((a) => a.value === d.agent) && <option value={d.agent}>{d.agentName}</option>}
          </select>
        </label>
      </div>
      {local && <span className="sub">That is {local} for the customer.</span>}
      {errors?.when && (
        <span role="alert" style={ERR}>
          {errors.when}
        </span>
      )}
      <label style={CHECK}>
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} />
        Confirmed with the customer
      </label>
      <div style={ROW}>
        <button type="submit" className="btn btn-gold" disabled={busy}>
          {busy ? 'Saving…' : 'Save new time'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ── "New site visit" ──────────────────────────────────────────────────────────────────────────────────────────

function CreateVisit({
  data,
  onCancel,
  onDone,
}: {
  data: ScheduleData;
  onCancel: () => void;
  onDone: (href: string) => void;
}) {
  const c = data.create!;
  const [lead, setLead] = useState(
    c.defaults.lead ? (c.leads.find((l) => l.id === c.defaults.lead)?.label ?? c.defaults.lead) : '',
  );
  const [property, setProperty] = useState(c.defaults.property);
  const [type, setType] = useState<VisitTypeKey>('on_site');
  const [channel, setChannel] = useState('whatsapp');
  const [date, setDate] = useState(c.defaults.date);
  const [time, setTime] = useState(c.defaults.time);
  const [minutes, setMinutes] = useState(60);
  const [agent, setAgent] = useState(c.defaults.agent);
  const [notes, setNotes] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ message: string; errors?: Record<string, string> } | null>(null);
  const leadId = /GS-\d{6}/i.exec(lead)?.[0]?.toUpperCase() ?? '';
  const pickLead = (text: string) => {
    setLead(text);
    const id = /GS-\d{6}/i.exec(text)?.[0]?.toUpperCase();
    const l = id ? c.leads.find((x) => x.id === id) : undefined;
    if (l) {
      if (l.property) setProperty(l.property);
      if (l.agent && !c.agentFixed) setAgent(l.agent);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const a = await post('/api/crm/visits', {
      lead: leadId,
      property,
      type,
      channel: type === 'video' ? channel : null,
      date,
      time,
      minutes,
      agent,
      notes,
      confirmed,
    });
    setBusy(false);
    if (a.ok && a.href) {
      onDone(a.href);
      return;
    }
    setAnswer({ message: a.message, errors: a.ok ? undefined : a.errors });
  };
  const err = answer?.errors ?? {};
  return (
    <form style={COL} onSubmit={submit} noValidate aria-labelledby="dv-h" data-qa-extra="create">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <h2 id="dv-h" className="ct">
          New site visit
        </h2>
        <span className="sub">Linked to a lead, a property and an agent</span>
      </div>
      <label className="lbl">
        Lead
        <input
          className="inp"
          list="sv-leads"
          value={lead}
          placeholder="Name or ID (GS-000123)"
          onChange={(e) => pickLead(e.currentTarget.value)}
          aria-invalid={err.lead ? 'true' : undefined}
          required
        />
        <datalist id="sv-leads">
          {c.leads.map((l) => (
            <option key={l.id} value={l.label}></option>
          ))}
        </datalist>
      </label>
      {err.lead && (
        <span role="alert" style={ERR}>
          {err.lead}
        </span>
      )}
      <label className="lbl">
        Property
        <select
          className="sel"
          value={property}
          onChange={(e) => setProperty(e.currentTarget.value)}
          aria-invalid={err.property ? 'true' : undefined}
        >
          <option value="">No property (a call or a meeting)</option>
          {c.properties.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {err.property && (
        <span role="alert" style={ERR}>
          {err.property}
        </span>
      )}
      <div style={TWO}>
        <label className="lbl">
          Type
          <select className="sel" value={type} onChange={(e) => setType(e.currentTarget.value as VisitTypeKey)}>
            {(Object.keys(VISIT_TYPE_OPTIONS) as VisitTypeKey[]).map((k) => (
              <option key={k} value={k}>
                {VISIT_TYPE_OPTIONS[k]}
              </option>
            ))}
          </select>
        </label>
        {type === 'video' && (
          <label className="lbl">
            Call on
            <select className="sel" value={channel} onChange={(e) => setChannel(e.currentTarget.value)}>
              {Object.entries(VIDEO_CHANNELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="lbl">
          Date
          <input
            className="inp"
            type="date"
            value={date}
            min={data.today}
            onChange={(e) => setDate(e.currentTarget.value)}
            aria-invalid={err.when ? 'true' : undefined}
          />
        </label>
        <label className="lbl">
          Time (Addis)
          <input
            className="inp"
            type="time"
            step={900}
            value={time}
            onChange={(e) => setTime(e.currentTarget.value)}
            aria-invalid={err.when ? 'true' : undefined}
          />
        </label>
        <label className="lbl">
          Length
          <select className="sel" value={minutes} onChange={(e) => setMinutes(Number(e.currentTarget.value))}>
            {VISIT_LENGTHS.map((m) => (
              <option key={m} value={m}>
                {lengthText(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl">
          Agent
          <select
            className="sel"
            value={agent}
            disabled={c.agentFixed}
            onChange={(e) => setAgent(e.currentTarget.value)}
            aria-invalid={err.agent ? 'true' : undefined}
          >
            {!agent && <option value="">Choose…</option>}
            {c.agents.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(err.when || err.agent) && (
        <span role="alert" style={ERR}>
          {err.when ?? err.agent}
        </span>
      )}
      <label className="lbl">
        Notes
        <textarea
          className="inp"
          style={AREA}
          value={notes}
          maxLength={1000}
          placeholder="What to prepare, who attends…"
          onChange={(e) => setNotes(e.currentTarget.value)}
        ></textarea>
      </label>
      <label style={CHECK}>
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} />
        Confirmed with the customer
      </label>
      {answer && !answer.errors && (
        <span role="alert" style={ERR}>
          {answer.message}
        </span>
      )}
      <div style={ROW}>
        <button type="submit" className="btn btn-gold" disabled={busy}>
          {busy ? 'Booking…' : 'Book visit'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
