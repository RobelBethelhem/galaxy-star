'use client';
// The Leads inbox's content (design/CrmLeads.dc.html `main.content`), with the design's markup, classes and copy.
// The server page (src/app/(crm-leads)/admin/leads/page.tsx) reads MySQL in the user's scope; this island keeps the
// design's interactions:
// - the source tabs, search, status and owner filters and the selected lead live in the URL (src/lib/crm/leads-query.ts):
//   a change replaces the URL and the server renders the new list (no page load);
// - the panel's actions call the CRM API (src/server/crm/leads-api.ts) and show its answer in the design's toast; the
//   change shows at once (a patch on the lead) and the refreshed server data replaces it.
// Additions to the design, marked `data-qa-extra` (docs/qa/crm-leads/README.md): the "Came from" filter, the lead's
// origin rows in "Captured on the website", the merge confirmation, the "New lead" form and "Open profile" (the
// customer profile, /admin/leads/<id>).
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useTransition, type CSSProperties, type FormEvent } from 'react';
import {
  cameFromPatch,
  cameFromValue,
  inboxHref,
  inboxSearch,
  type InboxQuery,
  type StatusFilter,
} from '@/lib/crm/leads-query';
import {
  HEARD_OPTIONS,
  NEW_LEAD_MSG,
  NEXT_STEPS,
  type ActionResult,
  type InboxData,
  type LeadDetail,
  type LeadPatch,
  type LeadRow,
  type NextStep,
  type RuleSwitch,
} from '@/lib/crm/leads-view';

/** The journey icons (the design's JI). */
const JI = {
  in: 'M5 12h14M13 6l6 6-6 6',
  f: 'M4 6h16M7 12h10M10 18h4',
  c: 'M9 4v16M15 4v16',
  s: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  ok: 'M5 12l5 5L20 7',
} as const;
const STATUS_OPTS: [StatusFilter, string][] = [
  ['open', 'Open'],
  ['nurture', 'Nurture'],
  ['all', 'All'],
];
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This lead no longer exists.',
  429: 'Too many requests: wait a moment and try again.',
};
const errorStyle: CSSProperties = {
  color: 'var(--k-FF9C9C)',
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: 0,
  textTransform: 'none',
};

type Patches = Record<string, { base: string; patch: LeadPatch }>;
const mergePatch = (a: LeadPatch | undefined, b: LeadPatch): LeadPatch => ({
  row: { ...a?.row, ...b.row },
  detail: { ...a?.detail, ...b.detail },
  notesAdded: [...(a?.notesAdded ?? []), ...(b.notesAdded ?? [])],
});

type NewLead = {
  name: string;
  phone: string;
  email: string;
  heard: string;
  detail: string;
  projectId: string;
  note: string;
};
const EMPTY_LEAD: NewLead = { name: '', phone: '', email: '', heard: '', detail: '', projectId: '', note: '' };

export function LeadsInbox({ data, query }: { data: InboxData; query: InboxQuery }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [q, setQ] = useState(query.q);
  const [picked, setPicked] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rules, setRules] = useState<RuleSwitch[]>(data.rules);
  const [noteVal, setNoteVal] = useState('');
  const [nextVal, setNextVal] = useState<NextStep>(NEXT_STEPS[0]);
  const [toast, setToast] = useState('');
  const [patches, setPatches] = useState<Patches>({});
  const [busy, setBusy] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [lead, setLead] = useState<NewLead>(EMPTY_LEAD);
  const [leadErrors, setLeadErrors] = useState<Record<string, string>>({});
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Server data wins once it arrives: the URL's search text, the switches, the lead on screen (React's "adjusting
  // state when a prop changes", during render).
  const shownId = data.detail?.id ?? null;
  const [seen, setSeen] = useState({ q: query.q, rules: data.rules, shownId });
  if (seen.q !== query.q || seen.rules !== data.rules || seen.shownId !== shownId) {
    setSeen({ q: query.q, rules: data.rules, shownId });
    if (seen.q !== query.q) setQ(query.q);
    if (seen.rules !== data.rules) setRules(data.rules);
    if (seen.shownId !== shownId) {
      setPicked(null);
      setNoteVal('');
      setMergeOpen(false);
    }
  }
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = (text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  };
  const go = (patch: Partial<InboxQuery>) =>
    startTransition(() => router.replace(inboxHref({ ...query, ...patch }), { scroll: false }));
  /** Filters keep the lead on screen (the design keeps its selection whatever the tab). */
  const filter = (patch: Partial<InboxQuery>) => go({ ...patch, lead: shownId });

  const withPatch = <T extends LeadRow | LeadDetail>(item: T, key: 'row' | 'detail'): T => {
    const p = patches[item.id];
    if (!p || p.base !== item.version) return item;
    const merged = { ...item, ...p.patch[key] } as T;
    if (key === 'detail' && p.patch.notesAdded?.length) {
      (merged as LeadDetail).notes = [...(item as LeadDetail).notes, ...p.patch.notesAdded];
    }
    return merged;
  };
  const rows = data.rows.map((r) => withPatch(r, 'row'));
  const d = data.detail ? withPatch(data.detail, 'detail') : null;
  const selectedId = picked ?? shownId;

  /** Calls a lead action; its patch shows at once, then the server's refreshed data replaces it. */
  async function act(
    path: string,
    body: unknown,
    target: { id: string; version: string } | null,
    optimistic?: LeadPatch,
  ) {
    const applyPatch = (patch: LeadPatch) =>
      target &&
      setPatches((all) => {
        const prev = all[target.id];
        return {
          ...all,
          [target.id]: {
            base: target.version,
            patch: mergePatch(prev?.base === target.version ? prev.patch : undefined, patch),
          },
        };
      });
    const before = target ? patches[target.id] : undefined;
    if (optimistic) applyPatch(optimistic);
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const json = (await res.json().catch(() => null)) as ActionResult | null;
      if (!res.ok || !json || !json.ok) {
        if (target) setPatches((all) => ({ ...all, [target.id]: before! }));
        if (!(json && !json.ok && json.errors))
          showToast(
            (json && !json.ok && json.message) || ERROR_TEXT[res.status] || 'Something went wrong: nothing was saved.',
          );
        return json;
      }
      if (json.patch) applyPatch(json.patch);
      showToast(json.message);
      startTransition(() => router.refresh());
      return json;
    } catch {
      if (target) setPatches((all) => ({ ...all, [target.id]: before! }));
      showToast('No connection: nothing was saved. Try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const exportCsv = async () => {
    try {
      const res = await fetch(`/api/crm/leads/export${inboxSearch({ ...query, lead: null, create: false })}`);
      if (!res.ok) return showToast(ERROR_TEXT[res.status] ?? 'The export failed. Try again.');
      const n = Number(res.headers.get('X-Lead-Count') ?? 0);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'leads.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      showToast(`Exported ${n} lead${n === 1 ? '' : 's'} to CSV`);
    } catch {
      showToast('No connection: the export failed. Try again.');
    }
  };

  const toggleRule = async (r: RuleSwitch) => {
    const next = !r.on;
    setRules((all) => all.map((x) => (x.key === r.key ? { ...x, on: next } : x)));
    const res = await fetch('/api/crm/routing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: r.key, enabled: next }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as ActionResult | null;
    if (!res?.ok || !json?.ok) {
      setRules((all) => all.map((x) => (x.key === r.key ? { ...x, on: r.on } : x)));
      showToast((json && !json.ok && json.message) || ERROR_TEXT[res?.status ?? 0] || 'The rule was not changed.');
    }
  };

  const submitLead = async (e: FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!lead.name.trim()) errors.name = NEW_LEAD_MSG.name;
    if (!lead.phone.trim() && !lead.email.trim()) errors.phone = NEW_LEAD_MSG.contact;
    if (!lead.heard) errors.heard = NEW_LEAD_MSG.heard;
    setLeadErrors(errors);
    if (Object.keys(errors).length) return;
    const json = await act('/api/crm/leads', lead, null);
    if (json && !json.ok && json.errors) setLeadErrors(json.errors);
    if (json?.ok && json.id) {
      setLead(EMPTY_LEAD);
      setLeadErrors({});
      go({ create: false, tab: 'all', lead: json.id });
    }
  };

  const k = data.kpis;
  const invalid = (key: string) =>
    leadErrors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `nl-${key}-e` } : {};
  const fieldError = (key: string) =>
    leadErrors[key] ? (
      <span id={`nl-${key}-e`} style={errorStyle}>
        {leadErrors[key]}
      </span>
    ) : null;
  const set = (key: keyof NewLead) => (e: { target: { value: string } }) =>
    setLead((l) => ({ ...l, [key]: e.target.value }));

  return (
    <main className="content" aria-busy={navigating || undefined}>
      <div className="pgh">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">Live · website forms</span>
          <h1>Leads inbox</h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Every enquiry from the website lands here with what the visitor was looking at. First response target: 15
            minutes.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={'btn btn-ghost' + (rulesOpen ? ' on' : '')}
            onClick={() => setRulesOpen(!rulesOpen)}
            aria-expanded={rulesOpen ? 'true' : 'false'}
          >
            Routing rules
          </button>
          <button type="button" className="btn btn-ghost" onClick={exportCsv} disabled={!data.perms.export}>
            Export CSV
          </button>
          <a className="btn btn-gold" href="/admin/pipeline">
            Open pipeline
          </a>
        </div>
      </div>

      <div className="kv2">
        <div>
          <b>{k.newToday}</b>
          <span>New today from the website</span>
        </div>
        <div>
          <b>{k.unassigned}</b>
          <span>Waiting for an owner</span>
        </div>
        <div>
          <b>{k.median}</b>
          <span>Median first response</span>
        </div>
        <div>
          <b>{k.risk}</b>
          <span>SLA at risk or breached</span>
        </div>
        <div>
          <b>{k.conversion}</b>
          <span>Visitor-to-lead conversion</span>
        </div>
      </div>

      {query.create && data.perms.create && (
        <section className="card" aria-labelledby="nl-h" id="new-lead" data-qa-extra="new-lead">
          <div className="ch">
            <h2 id="nl-h" className="ct">
              New lead
            </h2>
            <span className="sub">Walk-in, phone call, exhibition or referral: routed like a website enquiry</span>
          </div>
          <form noValidate onSubmit={submitLead} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="fg">
              <label className="f">
                Full name *
                <input value={lead.name} onChange={set('name')} autoComplete="off" {...invalid('name')} />
                {fieldError('name')}
              </label>
              <label className="f">
                Phone or WhatsApp
                <input type="tel" value={lead.phone} onChange={set('phone')} autoComplete="off" {...invalid('phone')} />
                {fieldError('phone')}
              </label>
              <label className="f">
                Email
                <input
                  type="email"
                  value={lead.email}
                  onChange={set('email')}
                  autoComplete="off"
                  {...invalid('email')}
                />
                {fieldError('email')}
              </label>
              <label className="f">
                Interested in
                <select value={lead.projectId} onChange={set('projectId')} {...invalid('projectId')}>
                  <option value="">Not sure yet</option>
                  {data.projects.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
                {fieldError('projectId')}
              </label>
            </div>
            <div className="fg">
              <label className="f">
                How did they hear about us? *
                <select value={lead.heard} onChange={set('heard')} {...invalid('heard')}>
                  <option value="">Choose…</option>
                  {Object.entries(HEARD_OPTIONS).map(([key, h]) => (
                    <option key={key} value={key}>
                      {h.label}
                    </option>
                  ))}
                </select>
                {fieldError('heard')}
              </label>
              <label className="f">
                Detail
                <input
                  value={lead.detail}
                  onChange={set('detail')}
                  placeholder="Referred by [Full name] · Billboard, Bole Road"
                  maxLength={160}
                  {...invalid('detail')}
                />
                {fieldError('detail')}
              </label>
            </div>
            <label className="f">
              Note
              <textarea
                value={lead.note}
                onChange={set('note')}
                placeholder="What are they looking for? Budget, timing…"
              />
            </label>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setLeadErrors({});
                  go({ create: false });
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-gold" disabled={busy}>
                Add lead
              </button>
            </div>
          </form>
        </section>
      )}

      {rulesOpen && (
        <section className="card" aria-labelledby="rules-h">
          <div className="ch">
            <h2 id="rules-h" className="ct">
              Routing rules
            </h2>
            <span className="sub">Applied the moment a form is submitted</span>
          </div>
          <div>
            {rules.map((r) => (
              <div className="rule2" key={r.key}>
                <button
                  type="button"
                  className={'sw2' + (r.on ? ' on' : '')}
                  onClick={() => toggleRule(r)}
                  aria-pressed={r.on ? 'true' : 'false'}
                  aria-label={(r.on ? 'Turn off: ' : 'Turn on: ') + r.t}
                  disabled={!data.perms.routing}
                ></button>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: '0' }}>
                  <strong>{r.t}</strong>
                  <span className="sub">{r.d}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="tabs2" role="tablist" aria-label="Lead source">
        {data.tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={query.tab === t.key ? 'true' : 'false'}
            className={query.tab === t.key ? 'on' : ''}
            onClick={() => filter({ tab: t.key })}
          >
            {t.label}
            <span className="n">{t.n}</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
        <label className="search" style={{ flex: '1 1 260px', maxWidth: '420px' }}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7"></circle>
            <path d="M20 20l-4-4"></path>
          </svg>
          <span className="sr">Filter leads</span>
          <input
            type="search"
            placeholder="Name, ID, listing or project"
            value={q}
            onChange={(e) => {
              const v = e.target.value;
              setQ(v);
              clearTimeout(searchTimer.current);
              searchTimer.current = setTimeout(() => filter({ q: v.trim() }), 300);
            }}
          />
        </label>
        <div className="seg" role="group" aria-label="Status">
          {STATUS_OPTS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={query.status === key ? 'on' : ''}
              onClick={() => filter({ status: key })}
              aria-pressed={query.status === key ? 'true' : 'false'}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="sub" style={{ display: 'flex', gap: '8px', alignItems: 'center', fontWeight: '700' }}>
          Owner
          <select className="sel" value={query.owner} onChange={(e) => filter({ owner: e.target.value })}>
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {data.owners.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label
          className="sub"
          style={{ display: 'flex', gap: '8px', alignItems: 'center', fontWeight: '700', whiteSpace: 'nowrap' }}
          data-qa-extra="came-from"
        >
          Came from
          <select className="sel" value={cameFromValue(query)} onChange={(e) => filter(cameFromPatch(e.target.value))}>
            <option value="">Any source</option>
            {data.cameFrom.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>

      <div className="split">
        <section className="l card" style={{ padding: '8px' }} aria-label="Leads">
          {rows.map((l) => (
            <button
              key={l.id}
              type="button"
              className={'row' + (l.id === selectedId ? ' on' : '')}
              onClick={() => {
                if (l.id === selectedId) return;
                setPicked(l.id);
                go({ lead: l.id });
              }}
              aria-pressed={l.id === selectedId ? 'true' : 'false'}
            >
              <span className="lrow" style={{ width: '100%' }}>
                <span className={l.avCls} style={{ width: '36px', height: '36px', fontSize: '12px' }}>
                  {l.ini}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' }}>
                  <strong
                    style={{ fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {l.name}
                  </strong>
                  <span className="sub">{l.sub}</span>
                </span>
                <span className="hm" style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}>
                  <span className={l.srcCls} style={{ alignSelf: 'flex-start' }} title={l.origin}>
                    {l.srcLabel}
                  </span>
                  <span className="sub" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {l.interest}
                  </span>
                </span>
                <span className={l.sla.cls}>{l.sla.text}</span>
                <span
                  className="hm"
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}
                >
                  <span className={l.pCls}>{l.statusTxt}</span>
                  <span className="sub">{l.owner}</span>
                </span>
              </span>
            </button>
          ))}
          {rows.length === 0 && <div className="empty2">No leads match these filters.</div>}
          {data.total > rows.length && (
            <p className="sub" style={{ margin: 0, padding: '12px 14px' }} data-qa-extra="list-limit">
              Showing the newest {rows.length} of {data.total} leads: search or filter to find the others.
            </p>
          )}
        </section>

        <aside className="r" aria-label="Lead details">
          {d && (
            <>
              <section className="card">
                <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                  <span className={d.avCls} style={{ width: '52px', height: '52px', fontSize: '16px' }}>
                    {d.ini}
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0', flex: '1' }}>
                    <strong style={{ fontSize: '18px' }}>{d.name}</strong>
                    <span className="sub">{`${d.id} · ${d.where} · ${d.lang}`}</span>
                    <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <span className={d.pCls}>{d.statusTxt}</span>
                      <span className={d.sla.cls}>{d.sla.text}</span>
                    </span>
                  </span>
                  {/* Lead score is not in R1 (plan §4 deviation 10): the slot stays, hidden. */}
                  <span
                    className="ring"
                    style={{ '--v': 0, visibility: 'hidden' } as CSSProperties}
                    title="Lead score"
                    aria-hidden="true"
                  >
                    <b></b>
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <a
                    className="btn btn-wa"
                    href={d.waHref ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-disabled={d.waHref ? undefined : 'true'}
                  >
                    WhatsApp
                  </a>
                  <a
                    className="btn btn-ghost"
                    href={d.telHref ?? undefined}
                    aria-disabled={d.telHref ? undefined : 'true'}
                  >
                    {`Call ${d.phone}`}
                  </a>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={!d.canEdit || busy}
                    onClick={() => act(`/api/crm/leads/${d.id}/contact`, {}, d)}
                  >
                    Log first contact
                  </button>
                  <button
                    type="button"
                    className="btn btn-gold"
                    disabled={!d.canEdit || busy}
                    onClick={() => act(`/api/crm/leads/${d.id}/qualify`, {}, d)}
                  >
                    Qualify → pipeline
                  </button>
                  <a className="btn btn-ghost" href={`/admin/leads/${d.id}`} data-qa-extra="profile">
                    Open profile
                  </a>
                </div>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <label className="f" style={{ flex: '1 1 180px' }}>
                    Owner
                    <select
                      value={d.ownerVal}
                      disabled={!data.perms.assign}
                      onChange={(e) =>
                        act(`/api/crm/leads/${d.id}/assign`, { owner: e.target.value }, d, {
                          detail: { ownerVal: e.target.value },
                        })
                      }
                    >
                      <option value="">Unassigned</option>
                      {data.owners.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="sub" style={{ paddingBottom: '12px' }}>
                    {'Suggested: '}
                    <strong className="t-gold" style={{ color: 'var(--k-F3D48C)' }}>
                      {d.suggest}
                    </strong>
                  </span>
                </div>
                {d.dup && (
                  <div
                    className="note2"
                    style={{
                      display: 'flex',
                      gap: '10px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>{d.dup.text}</span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!data.perms.merge || busy}
                      onClick={() => setMergeOpen(true)}
                      aria-expanded={mergeOpen ? 'true' : 'false'}
                    >
                      Merge records
                    </button>
                  </div>
                )}
                {d.dup && mergeOpen && (
                  <div
                    className="modal danger"
                    role="alertdialog"
                    aria-labelledby="mg-h"
                    aria-describedby="mg-d"
                    data-qa-extra="merge-confirm"
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setMergeOpen(false);
                    }}
                  >
                    <strong id="mg-h" style={{ fontSize: '14px' }}>
                      Merge {d.dup.withId} into {d.id}?
                    </strong>
                    <span id="mg-d" className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                      {d.id} stays. The other record’s notes, tasks, meetings, visits, reservations and website journey
                      move to it, and its original source becomes the earliest first touch of the two. This can’t be
                      undone.
                    </span>
                    <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                      {/* The safe choice has the focus. */}
                      <button type="button" className="btn btn-ghost" onClick={() => setMergeOpen(false)} autoFocus>
                        Keep both
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={async () => {
                          const res = await act(`/api/crm/leads/${d.id}/merge`, { with: d.dup!.withId }, d);
                          if (res?.ok) setMergeOpen(false);
                        }}
                      >
                        Merge records
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="card" aria-labelledby="cap-h">
                <div className="ch">
                  <h2 id="cap-h" className="ct">
                    {d.heading}
                  </h2>
                  <span className="cp g">{d.form}</span>
                </div>
                <dl className="kvl" style={{ margin: '0' }}>
                  {d.facts.map((f) => (
                    <Fragment key={f.k}>
                      <dt>{f.k}</dt>
                      <dd>{f.v}</dd>
                    </Fragment>
                  ))}
                  {d.origin.map((f) => (
                    <Fragment key={`o-${f.k}`}>
                      <dt data-qa-extra="origin">{f.k}</dt>
                      <dd data-qa-extra="origin">{f.v}</dd>
                    </Fragment>
                  ))}
                </dl>
              </section>

              <section className="card" aria-labelledby="jr-h">
                <div className="ch">
                  <h2 id="jr-h" className="ct">
                    Website journey
                  </h2>
                  <span className="sub">{d.visits}</span>
                </div>
                <ol className="tl2">
                  {d.journey.map((j, i) => (
                    <li key={i}>
                      <span className="d">
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d={JI[j.kind]}></path>
                        </svg>
                      </span>
                      <span className="t">
                        <strong>{j.t}</strong>
                        <span>{j.w}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>

              <section className="card" aria-labelledby="nt-h">
                <div className="ch">
                  <h2 id="nt-h" className="ct">
                    Notes &amp; next step
                  </h2>
                </div>
                {d.notes.map((n, i) => (
                  <div className="blk" key={i}>
                    <span className="bt">{n.who}</span>
                    <span className="bx">{n.t}</span>
                  </div>
                ))}
                <label className="f">
                  Add a note
                  <textarea
                    value={noteVal}
                    onChange={(e) => setNoteVal(e.target.value)}
                    placeholder="What did you learn? Budget, timing, who decides…"
                  ></textarea>
                </label>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label className="f" style={{ flex: '1 1 200px' }}>
                    Next step
                    <select value={nextVal} onChange={(e) => setNextVal(e.target.value as NextStep)}>
                      {NEXT_STEPS.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn btn-gold"
                    disabled={!d.canEdit || busy}
                    onClick={async () => {
                      const res = await act(`/api/crm/leads/${d.id}/notes`, { note: noteVal, next: nextVal }, d);
                      if (res?.ok) setNoteVal('');
                    }}
                  >
                    Save
                  </button>
                </div>
              </section>
            </>
          )}
        </aside>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}
