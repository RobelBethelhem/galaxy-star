'use client';
// Units & reservations' content (design/CrmInventory.dc.html `main.content`), with the design's markup, classes and
// copy. The server page reads MySQL in the user's scope (src/server/inventory/screen.ts); this island keeps the
// design's interactions, each status change a call to the CRM API (src/server/crm/inventory-api.ts) that writes the
// unit, its reservation or sale, the lead's stage and the audit trail, and refreshes the website:
// - a project tile filters the table by project (again: all projects), the chips by status, the top bar's search by
//   code, project or floor: all in the URL (`?project=`, `?status=`, `?q=`, `?page=`);
// - a row (or its code) selects the unit at once (`?unit=` follows without a reload: every unit on the page comes
//   with its details); its "On website" switch shows or hides it on the website;
// - "Status — drives the website": Reserved opens the reserve dialog (lead, dates, agent, notes); Available releases
//   a reservation (or, past its expiry, confirms the expiry) or returns a sold unit (with a reason); Sold marks the
//   unit sold; each through the design's confirmation dialog;
// - the reservation's box: "Open lead", "Extend 7 days";
// - each answer's change shows at once (the unit, the trail's new entry marked `new`, the sync line's flash), then the
//   page refreshes from the server.
// Additions to the design, marked `data-qa-extra` (docs/qa/crm-inventory/README.md): the dialogs' error lines, the
// unsell reason and the direct sale's buyer, "Confirm expiry", the past-expiry note, the pager and empty state, the
// screen-reader status, and "Add unit"'s bulk creation panel.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type CSSProperties, type InputHTMLAttributes } from 'react';
import {
  CSV_TEMPLATE,
  DEFAULT_PATTERN,
  PAGE_SIZE,
  PREVIEW_CTA,
  UNIT_STATUS_LABELS,
  UNIT_STATUS_PILLS,
  confirmText,
  inventoryHref,
  type AddMode,
  type AuditItem,
  type BulkAnswer,
  type BulkLine,
  type ConfirmKind,
  type InventoryAnswer,
  type InventoryData,
  type InventoryQuery,
  type UnitDetail,
  type UnitPatch,
  type UnitRow,
} from '@/lib/crm/inventory';

type Pending = '' | 'reserve' | ConfirmKind;
type ReserveForm = { lead: string; startsOn: string; expiresOn: string; agent: string; notes: string };

const SR: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
};
const ERR: CSSProperties = {
  color: 'var(--k-FF9C9C)',
  fontSize: '12px',
  fontWeight: 700,
  textTransform: 'none',
  letterSpacing: 0,
};
const ROW: CSSProperties = { display: 'flex', gap: '8px', justifyContent: 'flex-end' };
const NOCAPS: CSSProperties = { textTransform: 'none', letterSpacing: '0' };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This unit no longer exists.',
  429: 'Too many requests: wait a moment and try again.',
};

async function post<T extends { ok: boolean }>(
  url: string,
  body: unknown,
): Promise<T | { ok: false; error: string; message: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (json && (json.ok || json.message)) return json;
    return { ok: false, error: 'http', message: ERROR_TEXT[res.status] ?? 'Not saved: try again.' };
  } catch {
    return { ok: false, error: 'network', message: 'No connection: nothing was saved. Try again.' };
  }
}

const api = (unitId: string, action: string) => `/api/crm/inventory/units/${unitId}/${action}`;

export function InventoryView({ data }: { data: InventoryData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pendingQuery, setPendingQuery] = useState<Partial<InventoryQuery> | null>(null);
  const [sel, setSel] = useState({ id: data.selected, for: data.generatedAt });
  const [patches, setPatches] = useState<Record<string, { p: UnitPatch; base: string }>>({});
  const [added, setAdded] = useState<Record<string, AuditItem[]>>({});
  const [flash, setFlash] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; errors?: Record<string, string> } | null>(null);
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<ReserveForm | null>(null);
  const [reason, setReason] = useState('');
  const [buyer, setBuyer] = useState('');
  const firstField = useRef<HTMLSelectElement>(null);

  // New server data: keep the local pick when the page still has it, else the server's selection.
  let selId = sel.id;
  if (sel.for !== data.generatedAt) {
    selId = sel.id && data.details[sel.id] ? sel.id : data.selected;
    setSel({ id: selId, for: data.generatedAt });
  }
  const patched = (x: UnitDetail): UnitDetail => {
    const p = patches[x.id];
    return p && p.base === x.version ? { ...x, ...p.p } : x;
  };
  const detail = selId ? data.details[selId] : undefined;
  const cur: UnitDetail | null = detail ? patched(detail) : null;
  const rows: UnitRow[] = data.rows.map((r) => {
    const p = patches[r.id];
    return p && p.base === r.version
      ? { ...r, ...(p.p.status && { status: p.p.status }), ...(p.p.live !== undefined && { live: p.p.live }) }
      : r;
  });
  // The dialog CrmLead's "Release reservation…" opens (`?act=release`), on the unit it names.
  const [pending, setPendingState] = useState<{ kind: Pending; unit: string | null }>(() => ({
    kind:
      data.query.act === 'release' && cur?.status === 'reserved' && cur.reservation
        ? cur.reservation.expired && cur.can.expire
          ? 'expire'
          : 'release'
        : '',
    unit: data.selected,
  }));
  const pend: Pending = pending.unit === selId ? pending.kind : '';
  const setPending = (kind: Pending) => {
    setPendingState({ kind, unit: selId });
    setError(null);
  };

  useEffect(() => {
    if (pend === 'reserve' || pend === 'sold') firstField.current?.focus();
  }, [pend]);

  const shown = { ...data.query, ...(navigating ? pendingQuery : null) };
  /** The URL's own state: a picked unit has moved `?unit=` on since the server rendered `data.query`. */
  const urlQuery = (): InventoryQuery => ({ ...data.query, unit: cur?.key ?? data.query.unit, act: '' });
  const go = (patch: Partial<InventoryQuery>) => {
    setPendingQuery(patch);
    setPending('');
    startTransition(() => router.replace(inventoryHref({ ...urlQuery(), ...patch }), { scroll: false }));
  };
  const refresh = () => startTransition(() => router.refresh());

  const pick = (r: UnitRow) => {
    if (r.id === selId) return;
    setSel({ id: r.id, for: data.generatedAt });
    setPendingState({ kind: '', unit: r.id });
    setError(null);
    window.history.replaceState(null, '', inventoryHref({ ...data.query, unit: r.key, act: '' }));
  };

  /** Applies an answer: the unit at once, the trail's new entry, the sync line's flash, then the server's copy. */
  function done(unitId: string, version: string, json: Extract<InventoryAnswer, { ok: true }>) {
    if (json.unit) {
      const unit = json.unit;
      setPatches((all) => {
        const prev = all[unitId];
        const base = prev && prev.base === version ? prev.p : { id: unitId };
        return { ...all, [unitId]: { p: { ...base, ...unit }, base: version } };
      });
    }
    if (json.audit?.length) setAdded((all) => ({ ...all, [unitId]: [...json.audit!, ...(all[unitId] ?? [])] }));
    if (json.audit?.length) setFlash((f) => f + 1);
    setStatus(json.message);
    refresh();
  }

  async function act(action: string, body: unknown): Promise<boolean> {
    if (!cur || busy) return false;
    const unit = cur;
    setBusy(true);
    setError(null);
    const json = await post<InventoryAnswer>(api(unit.id, action), body);
    setBusy(false);
    if (!json.ok) {
      setError({ text: json.message, errors: 'errors' in json ? json.errors : undefined });
      return false;
    }
    done(unit.id, unit.version, json as Extract<InventoryAnswer, { ok: true }>);
    setPendingState({ kind: '', unit: unit.id });
    return true;
  }

  async function toggleWeb(r: UnitRow) {
    const live = !r.live;
    setPatches((all) => ({
      ...all,
      [r.id]: { p: { ...(all[r.id]?.base === r.version ? all[r.id]!.p : {}), id: r.id, live }, base: r.version },
    }));
    const json = await post<InventoryAnswer>(api(r.id, 'website'), { live });
    if (!json.ok) {
      setPatches((all) => ({ ...all, [r.id]: { p: { ...all[r.id]!.p, live: r.live }, base: r.version } }));
      setError({ text: json.message });
      setStatus(json.message);
      return;
    }
    done(r.id, r.version, json as Extract<InventoryAnswer, { ok: true }>);
  }

  // ── The reserve dialog's lists: the leads about this unit first, then its project's, then the rest ──
  const leads = cur
    ? [...data.leads].sort((a, b) => {
        const rank = (l: (typeof data.leads)[number]) =>
          cur.listingId && l.listingId === cur.listingId ? 0 : l.projectId === cur.projectId ? 1 : 2;
        return rank(a) - rank(b);
      })
    : data.leads;
  const agentFor = (leadId: string) => {
    const owner = data.leads.find((l) => l.value === leadId)?.ownerId;
    return data.agents.find((a) => a.value === `u:${owner}`)?.value ?? data.agents[0]?.value ?? '';
  };
  const openReserve = () => {
    const lead = leads[0]?.value ?? '';
    setForm({ lead, startsOn: data.dates.today, expiresOn: data.dates.inAWeek, agent: agentFor(lead), notes: '' });
    setPending('reserve');
  };
  const openConfirm = (kind: ConfirmKind) => {
    setReason('');
    setBuyer(kind === 'sold' && cur?.status === 'available' ? (leads[0]?.value ?? '') : '');
    setPending(kind);
  };

  const s = cur?.status;
  const res = cur?.reservation ?? null;
  const toAv = () => {
    if (!cur) return;
    if (s === 'reserved') openConfirm(res?.expired && cur.can.expire ? 'expire' : 'release');
    else if (s === 'sold') openConfirm('unsell');
  };
  const toRs = () => {
    if (s === 'available') openReserve();
  };
  const toSd = () => {
    if (s && s !== 'sold') openConfirm('sold');
  };
  const avDisabled =
    !cur || (s === 'reserved' ? !(cur.can.release || cur.can.expire) : s === 'sold' ? !cur.can.unsell : false);
  const rsDisabled = !cur || (s === 'available' && !cur.can.reserve);
  const sdDisabled = !cur || (s !== 'sold' && !cur.can.sell);
  const cm = pend && pend !== 'reserve' ? confirmText(pend, cur?.code ?? '') : null;
  const confirmChange = async () => {
    if (pend === 'release') await act('release', {});
    else if (pend === 'expire') await act('expire', {});
    else if (pend === 'sold') await act('sell', buyer ? { lead: buyer } : {});
    else if (pend === 'unsell') {
      if (!reason.trim())
        return setError({
          text: 'Give the reason: it is kept in the audit trail.',
          errors: { reason: 'Give the reason.' },
        });
      await act('unsell', { reason: reason.trim() });
    }
  };
  const confirmReserve = async () => {
    if (!form) return;
    await act('reserve', form);
  };

  const serverIds = new Set(cur?.audit.map((a) => a.id) ?? []);
  const fresh = cur ? (added[cur.id] ?? []).filter((a) => !serverIds.has(a.id)) : [];
  const audit = cur
    ? [...fresh.map((a) => ({ ...a, cls: 'au new' })), ...cur.audit.map((a) => ({ ...a, cls: 'au' }))]
    : [];
  const firstRow = (data.page - 1) * PAGE_SIZE + 1;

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
          <h1 className="disp" style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}>
            Properties &amp; reservations
          </h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            One central record per unit. Status set here is what the public website shows — no separate availability
            data.
          </span>
        </div>
        <span className={'sync' + (flash % 2 ? ' flash' : '')}>
          <i></i>Website in sync · {flash ? 'updated just now' : data.syncText}
        </span>
      </div>
      <p role="status" style={{ ...SR, margin: 0 }} data-qa-extra="status">
        {status}
      </p>

      {data.query.add && data.perms.create && <AddUnits data={data} mode={data.query.add} />}

      <div className="alertb" role="status">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9"></circle>
          <path d="M12 7v5l3 2"></path>
        </svg>
        {data.expiring} reservations expire in the next 7 days. Expired reservations return to Available automatically
        after a manager confirms.
        {data.pastExpiry > 0 && (
          <span data-qa-extra="past-expiry">
            {data.pastExpiry === 1 ? '1 is' : `${data.pastExpiry} are`} past the expiry date: awaiting a manager’s
            decision.
          </span>
        )}
      </div>

      <section
        aria-label="Projects"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '14px' }}
      >
        {data.projects.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className="proj"
            onClick={() => go({ project: shown.project === p.id ? '' : p.id, page: 1 })}
            aria-pressed={shown.project === p.id ? 'true' : 'false'}
            style={{
              textAlign: 'left',
              color: 'var(--k-EDF0F7)',
              fontFamily: 'Manrope, sans-serif',
              cursor: 'pointer',
              borderColor: shown.project === p.id ? 'var(--k-D9AE5F)' : 'var(--k-1C2850)',
              animationDelay: `${(i * 0.06).toFixed(2)}s`,
            }}
          >
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
              <strong style={{ fontSize: '14px' }}>{p.name}</strong>
              <span className="sub">{p.area}</span>
            </span>
            <span className="stack" aria-hidden="true">
              <span style={{ width: `${p.a}%`, background: 'var(--k-2FA86F)' }}></span>
              <span style={{ width: `${p.r}%`, background: 'var(--k-D39A2C)', animationDelay: '.15s' }}></span>
              <span style={{ width: `${p.s}%`, background: 'var(--k-4A5480)', animationDelay: '.3s' }}></span>
            </span>
            <span
              style={{ display: 'flex', gap: '12px', fontSize: '12px', color: 'var(--k-A3ACC6)', flexWrap: 'wrap' }}
            >
              <span>
                <strong style={{ color: 'var(--k-EDF0F7)' }}>{p.av}</strong> available
              </span>
              <span>
                <strong style={{ color: 'var(--k-EDF0F7)' }}>{p.rs}</strong> reserved
              </span>
              <span>
                <strong style={{ color: 'var(--k-EDF0F7)' }}>{p.sd}</strong> sold
              </span>
            </span>
            <span style={{ display: 'flex', gap: '12px', fontSize: '12px', color: 'var(--k-8690B0)' }}>
              <span>
                {p.leads} leads · {p.visits} visits (30 d)
              </span>
            </span>
          </button>
        ))}
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <section
          className="card"
          style={{ flex: '999 1 620px', padding: '0', overflow: 'hidden' }}
          aria-labelledby="u-h"
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              padding: '16px 18px 8px',
              alignItems: 'center',
            }}
          >
            <h2 id="u-h" className="ct">
              Units · {data.projName}
            </h2>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {data.filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={'chipv' + (shown.status === f.key ? ' on' : '')}
                  onClick={() => go({ status: f.key, page: 1 })}
                  aria-pressed={shown.status === f.key ? 'true' : 'false'}
                >
                  {f.label} · {f.n}
                </button>
              ))}
            </div>
          </div>
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Unit</th>
                  <th scope="col">Project</th>
                  <th scope="col">Type</th>
                  <th scope="col">Size</th>
                  <th scope="col">Price</th>
                  <th scope="col">Status</th>
                  <th scope="col">Views</th>
                  <th scope="col">Enquiries</th>
                  <th scope="col">Visits</th>
                  <th scope="col">On website</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className={u.id === selId ? 'on' : ''} onClick={() => pick(u)}>
                    <td>
                      <button
                        type="button"
                        className="rowbtn"
                        onClick={() => pick(u)}
                        aria-current={u.id === selId ? 'true' : undefined}
                      >
                        {u.code}
                      </button>
                    </td>
                    <td style={{ color: 'var(--k-C9D0E6)' }}>{u.proj}</td>
                    <td style={{ color: 'var(--k-C9D0E6)' }}>{u.type}</td>
                    <td>{u.m2} m²</td>
                    <td style={{ fontWeight: '800' }}>ETB {u.price}M</td>
                    <td>
                      <span className={UNIT_STATUS_PILLS[u.status]}>{UNIT_STATUS_LABELS[u.status]}</span>
                    </td>
                    <td>{u.views}</td>
                    <td>{u.enq}</td>
                    <td>{u.vis}</td>
                    <td>
                      <button
                        type="button"
                        className={'tog' + (u.live ? ' on' : '')}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleWeb(u);
                        }}
                        aria-label={(u.live ? 'Hide ' : 'Show ') + u.code + ' on website'}
                        aria-pressed={u.live ? 'true' : 'false'}
                        disabled={!data.perms.website}
                      ></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && (
            <span className="sub" style={{ padding: '14px 18px 18px', fontSize: '13px' }} data-qa-extra="empty">
              {data.total === 0 && !data.query.q && data.query.status === 'all'
                ? 'No units yet: add them with “Add unit”.'
                : 'No units match: clear the search or pick another status.'}
            </span>
          )}
          {data.pages > 1 && (
            <div
              style={{
                display: 'flex',
                gap: '8px',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                padding: '12px 18px 16px',
              }}
              data-qa-extra="pager"
            >
              <span className="sub">
                Showing {firstRow.toLocaleString('en')}–{(firstRow + data.rows.length - 1).toLocaleString('en')} of{' '}
                {data.total.toLocaleString('en')} units
              </span>
              <span style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={data.page <= 1}
                  onClick={() => go({ page: data.page - 1 })}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={data.page >= data.pages}
                  onClick={() => go({ page: data.page + 1 })}
                >
                  Next
                </button>
              </span>
            </div>
          )}
        </section>

        {cur && (
          <aside style={{ flex: '1 1 340px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <section className="card" aria-labelledby="sel-h">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                <h2 id="sel-h" className="ct">
                  {cur.code} · {cur.proj}
                </h2>
                <span className="sub">{cur.type}</span>
              </div>
              <span className="lbl">Status — drives the website</span>
              <div className="seg" role="group" aria-label="Unit status">
                <button
                  type="button"
                  className={'av' + (s === 'available' ? ' on' : '')}
                  onClick={toAv}
                  disabled={avDisabled}
                  aria-pressed={s === 'available' ? 'true' : 'false'}
                >
                  Available
                </button>
                <button
                  type="button"
                  className={'rs' + (s === 'reserved' ? ' on' : '')}
                  onClick={toRs}
                  disabled={rsDisabled}
                  aria-pressed={s === 'reserved' ? 'true' : 'false'}
                >
                  Reserved
                </button>
                <button
                  type="button"
                  className={'sd' + (s === 'sold' ? ' on' : '')}
                  onClick={toSd}
                  disabled={sdDisabled}
                  aria-pressed={s === 'sold' ? 'true' : 'false'}
                >
                  Sold
                </button>
              </div>

              {pend === 'reserve' && form && (
                <div
                  className="modal"
                  role="dialog"
                  aria-label="Reserve unit"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setPending('');
                  }}
                >
                  <strong style={{ fontSize: '14px' }}>Reserve {cur.code} against a lead</strong>
                  <label className="lbl">
                    Lead
                    <select
                      ref={firstField}
                      className="sel"
                      value={form.lead}
                      onChange={(e) => {
                        const lead = e.currentTarget.value;
                        setForm({ ...form, lead, agent: agentFor(lead) });
                      }}
                      aria-invalid={error?.errors?.lead ? 'true' : undefined}
                    >
                      {leads.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                    <label className="lbl">
                      Reserved on
                      <input
                        className="inp"
                        type="date"
                        value={form.startsOn}
                        min={data.dates.minStart}
                        max={data.dates.today}
                        onChange={(e) => setForm({ ...form, startsOn: e.currentTarget.value })}
                        aria-invalid={error?.errors?.startsOn ? 'true' : undefined}
                      />
                    </label>
                    <label className="lbl">
                      Expires
                      <input
                        className="inp"
                        type="date"
                        value={form.expiresOn}
                        min={data.dates.today}
                        onChange={(e) => setForm({ ...form, expiresOn: e.currentTarget.value })}
                        aria-invalid={error?.errors?.expiresOn ? 'true' : undefined}
                      />
                    </label>
                  </div>
                  <label className="lbl">
                    Responsible agent
                    <select
                      className="sel"
                      value={form.agent}
                      onChange={(e) => setForm({ ...form, agent: e.currentTarget.value })}
                    >
                      {data.agents.map((a) => (
                        <option key={a.value} value={a.value}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="lbl">
                    Notes
                    <input
                      className="inp"
                      type="text"
                      placeholder="Deposit reference, conditions…"
                      style={{ textTransform: 'none', letterSpacing: '0' }}
                      value={form.notes}
                      maxLength={500}
                      onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })}
                    />
                  </label>
                  {error && (
                    <span role="alert" style={ERR} data-qa-extra="error">
                      {error.text}
                    </span>
                  )}
                  <div style={ROW}>
                    <button type="button" className="btn btn-ghost" onClick={() => setPending('')}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={confirmReserve}
                      disabled={busy || !form.lead}
                    >
                      Confirm reservation
                    </button>
                  </div>
                </div>
              )}
              {cm && (
                <div
                  className="modal danger"
                  role="alertdialog"
                  aria-label="Confirm status change"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setPending('');
                  }}
                >
                  <strong style={{ fontSize: '14px' }}>{cm.title}</strong>
                  <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                    {cm.text}
                  </span>
                  {pend === 'unsell' && (
                    <label className="lbl" data-qa-extra="unsell-reason">
                      Reason
                      <input
                        className="inp"
                        type="text"
                        placeholder="What was the mistake?"
                        style={NOCAPS}
                        value={reason}
                        maxLength={255}
                        autoFocus
                        onChange={(e) => setReason(e.currentTarget.value)}
                        aria-invalid={error?.errors?.reason ? 'true' : undefined}
                      />
                    </label>
                  )}
                  {pend === 'sold' && s === 'available' && (
                    <label className="lbl" data-qa-extra="buyer">
                      Buyer
                      <select
                        ref={firstField}
                        className="sel"
                        value={buyer}
                        onChange={(e) => setBuyer(e.currentTarget.value)}
                      >
                        {data.perms.decide && <option value="">No lead in the CRM</option>}
                        {leads.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {error && (
                    <span role="alert" style={ERR} data-qa-extra="error">
                      {error.text}
                    </span>
                  )}
                  <div style={ROW}>
                    <button type="button" className="btn btn-ghost" onClick={() => setPending('')}>
                      Keep as is
                    </button>
                    <button type="button" className="btn btn-danger" onClick={confirmChange} disabled={busy}>
                      {cm.button}
                    </button>
                  </div>
                </div>
              )}

              {s === 'reserved' && res && pend === '' && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    padding: '14px',
                    borderRadius: '14px',
                    background: 'rgb(var(--r-247-194-90) / .06)',
                    border: '1px solid rgb(var(--r-247-194-90) / .3)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                    <strong style={{ fontSize: '13px' }}>Reserved for {res.lead}</strong>
                    <span style={{ color: 'var(--k-F7C25A)', fontWeight: '800', fontSize: '12px' }}>{res.left}</span>
                  </div>
                  <span className="sub">
                    {res.resDates} · agent {res.agent}
                  </span>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <a
                      className="btn btn-ghost"
                      href={res.leadHref ?? undefined}
                      aria-disabled={res.leadHref ? undefined : 'true'}
                      style={{ minHeight: '34px' }}
                    >
                      Open lead
                    </a>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: '34px' }}
                      onClick={() => void act('extend', { days: 7 })}
                      disabled={busy || !cur.can.extend}
                    >
                      Extend 7 days
                    </button>
                    {res.expired && cur.can.expire && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ minHeight: '34px' }}
                        onClick={() => openConfirm('expire')}
                        data-qa-extra="confirm-expiry"
                      >
                        Confirm expiry
                      </button>
                    )}
                  </div>
                  {error && pend === '' && (
                    <span role="alert" style={ERR} data-qa-extra="error">
                      {error.text}
                    </span>
                  )}
                </div>
              )}
              {error && pend === '' && !(s === 'reserved' && res) && (
                <span role="alert" style={ERR} data-qa-extra="error">
                  {error.text}
                </span>
              )}

              <span className="lbl">Live on the website</span>
              <div className="preview">
                <div className="art" aria-hidden="true">
                  <span className="tw2" style={{ left: '8%', width: '16%', height: '40%' }}></span>
                  <span className="tw2" style={{ left: '28%', width: '22%', height: '68%' }}></span>
                  <span className="tw2" style={{ left: '54%', width: '14%', height: '50%' }}></span>
                  <span className="tw2" style={{ left: '72%', width: '20%', height: '32%' }}></span>
                  <span className="ground"></span>
                </div>
                {s === 'available' && (
                  <span
                    className="st"
                    style={{ color: 'var(--k-4BE39A)', borderColor: 'rgb(var(--r-75-227-154) / .45)' }}
                  >
                    Available
                  </span>
                )}
                {s === 'reserved' && (
                  <span
                    className="st"
                    style={{ color: 'var(--k-F7C25A)', borderColor: 'rgb(var(--r-247-194-90) / .45)' }}
                  >
                    Reserved
                  </span>
                )}
                {s === 'sold' && (
                  <span
                    className="st"
                    style={{ color: 'var(--k-C3CAE2)', borderColor: 'rgb(var(--r-195-202-226) / .35)' }}
                  >
                    Sold
                  </span>
                )}
                <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <strong className="disp" style={{ fontSize: '15px', fontWeight: '500' }}>
                    {cur.proj} · {cur.code}
                  </strong>
                  <span className="sub">
                    {cur.type} · {cur.m2} m²
                  </span>
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="disp" style={{ color: 'var(--k-F3D48C)' }}>
                      ETB {cur.price}M
                    </span>
                    <span className="sub" style={{ fontWeight: '800' }}>
                      {PREVIEW_CTA[cur.status]}
                    </span>
                  </span>
                </div>
              </div>
              <a
                href={cur.publicHref ?? undefined}
                target="_blank"
                rel="noopener"
                style={{ fontSize: '12px', fontWeight: '800' }}
              >
                Open public page ↗
              </a>
            </section>

            <section className="card" aria-labelledby="au-h">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                <h2 id="au-h" className="ct">
                  Audit trail · {cur.code}
                </h2>
                <a href={data.links.fullLog} style={{ fontSize: '12px', fontWeight: '800' }}>
                  Full log →
                </a>
              </div>
              <div className="audit">
                {audit.map((a) => (
                  <div key={a.id} className={a.cls}>
                    <i></i>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <strong>{a.t}</strong>
                      <span className="sub">{a.s}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        )}
      </div>
    </main>
  );
}

// ── "Add unit": bulk creation (an addition; built from the screen's own classes) ──────────────────────────────

type GenForm = {
  project: string;
  type: string;
  building: string;
  floorFrom: string;
  floorTo: string;
  perFloor: string;
  pattern: string;
  size: string;
  price: string;
};

function AddUnits({ data, mode }: { data: InventoryData; mode: Exclude<AddMode, ''> }) {
  const router = useRouter();
  const [tab, setTab] = useState(mode);
  const first = data.bulkProjects.find((p) => p.id === data.query.project) ?? data.bulkProjects[0];
  const [gen, setGen] = useState<GenForm>(() => ({
    project: first?.id ?? '',
    type: first?.types[0]?.label ?? '',
    building: '',
    floorFrom: '1',
    floorTo: '1',
    perFloor: '1',
    pattern: DEFAULT_PATTERN,
    size: first?.types[0]?.size ?? '',
    price: first?.types[0]?.price ? String(first.types[0].price) : '',
  }));
  const [csv, setCsv] = useState('');
  const [answer, setAnswer] = useState<{
    lines: BulkLine[];
    valid: number;
    invalid: number;
    message: string;
    key: string;
  } | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const project = data.bulkProjects.find((p) => p.id === gen.project);
  const body = () =>
    tab === 'csv'
      ? { mode: 'csv' as const, csv }
      : {
          mode: 'generator' as const,
          ...gen,
          floorFrom: Number(gen.floorFrom),
          floorTo: Number(gen.floorTo),
          perFloor: Number(gen.perFloor),
        };
  const key = JSON.stringify(body());
  const ready = !!answer && answer.key === key && answer.invalid === 0 && answer.valid > 0;
  const addLabel = ready ? `Add ${answer.valid} unit${answer.valid === 1 ? '' : 's'}` : 'Add units';

  async function check() {
    setBusy(true);
    setNote(null);
    const json = await post<BulkAnswer>('/api/crm/inventory/units/preview', body());
    setBusy(false);
    if (!json.ok) {
      setAnswer(null);
      return setNote({ text: json.message, error: true });
    }
    const ok = json as Extract<BulkAnswer, { ok: true }>;
    setAnswer({ lines: ok.lines, valid: ok.valid, invalid: ok.invalid, message: ok.message, key });
    setNote({ text: ok.message, error: ok.invalid > 0 });
  }
  async function create() {
    setBusy(true);
    setNote(null);
    const json = await post<BulkAnswer>('/api/crm/inventory/units', body());
    setBusy(false);
    if (!json.ok) {
      const lines = 'lines' in json ? (json as { lines?: BulkLine[] }).lines : undefined;
      if (lines)
        setAnswer({ lines, valid: 0, invalid: lines.filter((l) => l.error).length, message: json.message, key });
      return setNote({ text: json.message, error: true });
    }
    setAnswer(null);
    setCsv('');
    setNote({ text: json.message, error: false });
    router.refresh();
  }
  const pickProject = (id: string) => {
    const p = data.bulkProjects.find((x) => x.id === id);
    const tp = p?.types[0];
    setGen({
      ...gen,
      project: id,
      type: tp?.label ?? '',
      size: tp?.size ?? '',
      price: tp?.price ? String(tp.price) : '',
    });
  };
  const pickType = (label: string) => {
    const tp = project?.types.find((x) => x.label === label);
    setGen({ ...gen, type: label, size: tp?.size ?? '', price: tp?.price ? String(tp.price) : '' });
  };
  const field = (k: keyof GenForm, label: string, extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <label className="lbl">
      {label}
      <input
        className="inp"
        style={NOCAPS}
        value={gen[k]}
        onChange={(e) => setGen({ ...gen, [k]: e.currentTarget.value })}
        {...extra}
      />
    </label>
  );
  const GRID: CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: '10px',
  };
  const shownLines = answer
    ? [...answer.lines.filter((l) => l.error), ...answer.lines.filter((l) => !l.error)].slice(0, 200)
    : [];

  return (
    <section className="card" aria-labelledby="add-h" data-qa-extra="add-units">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <h2 id="add-h" className="ct">
          Add units
        </h2>
        <a className="btn btn-ghost" href={inventoryHref({ ...data.query, add: '' })}>
          Close
        </a>
      </div>
      <span className="sub" style={{ fontSize: '13px' }}>
        New units start Available. Check the rows first: every row is added, or none, and each is recorded in the audit
        trail.
      </span>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }} role="group" aria-label="Add units from">
        {(
          [
            ['generator', 'Floors × units'],
            ['csv', 'CSV upload'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={'chipv' + (tab === k ? ' on' : '')}
            aria-pressed={tab === k ? 'true' : 'false'}
            onClick={() => {
              setTab(k);
              setAnswer(null);
              setNote(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'generator' ? (
        <div style={GRID}>
          <label className="lbl">
            Project
            <select className="sel" value={gen.project} onChange={(e) => pickProject(e.currentTarget.value)}>
              {data.bulkProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="lbl">
            Unit type
            <select className="sel" value={gen.type} onChange={(e) => pickType(e.currentTarget.value)}>
              {(project?.types ?? []).map((x) => (
                <option key={x.id} value={x.label}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          {field('building', 'Building', { placeholder: 'Tower B (optional)', maxLength: 60 })}
          {field('floorFrom', 'From floor', { type: 'number', min: -5, max: 200 })}
          {field('floorTo', 'To floor', { type: 'number', min: -5, max: 200 })}
          {field('perFloor', 'Units per floor', { type: 'number', min: 1, max: 99 })}
          {field('pattern', 'Code pattern', { maxLength: 40, 'aria-describedby': 'add-pattern' })}
          {field('size', 'Size (m²)', { inputMode: 'decimal' })}
          {field('price', 'Price (ETB)', { inputMode: 'numeric', placeholder: '12900000 or 12.9M' })}
          <span id="add-pattern" className="sub" style={{ gridColumn: '1 / -1' }}>
            {'{floor}'} is the floor and {'{n}'} the unit on it, both two digits: {DEFAULT_PATTERN} gives A-0101,
            A-0102… Size and price start from the unit type’s.
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <label className="lbl">
            CSV file
            <input
              className="inp"
              type="file"
              accept=".csv,text/csv"
              style={{ ...NOCAPS, paddingTop: '8px' }}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) setCsv(await file.text());
                setAnswer(null);
              }}
            />
          </label>
          <label className="lbl">
            Or paste the rows
            <textarea
              className="inp"
              rows={6}
              value={csv}
              onChange={(e) => setCsv(e.currentTarget.value)}
              placeholder={CSV_TEMPLATE.trim()}
              style={{
                ...NOCAPS,
                height: 'auto',
                minHeight: '120px',
                padding: '10px',
                fontFamily: 'ui-monospace, monospace',
                resize: 'vertical',
              }}
            />
          </label>
          <span className="sub">
            One row per unit: project (ID or name), code, unit_type, then building, floor, size_m2 and price_etb if
            known.{' '}
            <a download="units-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(CSV_TEMPLATE)}`}>
              Download the template
            </a>
          </span>
        </div>
      )}
      {note && (
        <span
          role={note.error ? 'alert' : 'status'}
          style={note.error ? ERR : { fontSize: '12px', fontWeight: 700, color: 'var(--k-4BE39A)' }}
        >
          {note.text}
        </span>
      )}
      {answer && (
        <div className="tw">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col">Unit</th>
                <th scope="col">Project</th>
                <th scope="col">Type</th>
                <th scope="col">Floor</th>
                <th scope="col">Size</th>
                <th scope="col">Price</th>
                <th scope="col">Check</th>
              </tr>
            </thead>
            <tbody>
              {shownLines.map((l) => (
                <tr key={l.line}>
                  <td>{l.line}</td>
                  <td style={{ fontWeight: 800 }}>{l.code || '—'}</td>
                  <td>{l.project || '—'}</td>
                  <td>{l.type || '—'}</td>
                  <td>{l.floor || '—'}</td>
                  <td>{l.size ? `${l.size} m²` : '—'}</td>
                  <td>{l.price || '—'}</td>
                  <td
                    style={
                      l.error
                        ? { ...ERR, whiteSpace: 'normal', minWidth: '220px' }
                        : { color: 'var(--k-4BE39A)', fontWeight: 800 }
                    }
                  >
                    {l.error ?? 'Ready'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {answer && answer.lines.length > shownLines.length && (
        <span className="sub">
          Showing {shownLines.length} of {answer.lines.length} rows (the ones to fix first).
        </span>
      )}
      <div style={{ ...ROW, alignItems: 'center', flexWrap: 'wrap' }}>
        {ready && (
          <span className="sub" style={{ marginRight: 'auto' }}>
            {`Nothing is added yet: look at the rows, then click “${addLabel}”.`}
          </span>
        )}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={check}
          disabled={busy || (tab === 'csv' && !csv.trim())}
        >
          Check rows
        </button>
        {/* Never a dead button: before the rows are checked (or after a change), it checks them. */}
        <button
          type="button"
          className="btn btn-gold"
          onClick={ready ? create : check}
          disabled={busy || (tab === 'csv' && !csv.trim())}
        >
          {addLabel}
        </button>
      </div>
    </section>
  );
}
