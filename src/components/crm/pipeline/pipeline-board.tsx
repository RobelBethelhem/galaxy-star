'use client';
// The Pipeline's content (design/CrmPipeline.dc.html `main.content`), with the design's markup, classes and copy. The
// server page (src/app/(crm-pipeline)/admin/pipeline/page.tsx) reads MySQL in the user's scope; this island keeps the
// design's interactions, each one a call to the CRM API whose answer shows in the design's toast:
// - the view, filters, saved views and the list's sort live in the URL (src/lib/crm/pipeline.ts): a change replaces
//   the URL and the server renders the new cards;
// - a card moves by its → button, by drag and drop between columns (pointer events, mouse and pen), or with the
//   keyboard (← and → on a focused card); the server decides (src/server/leads/stage.ts): the open stages move either
//   way, Reserved and Sold are refused (they follow the unit), Lost opens the customer profile's lost dialog (a reason
//   is required);
// - the list view selects rows for the bulk bar: "Assign to…", "Move to next stage", "Export selected".
// The change shows at once (a patch on the card, keyed to its `updated_at`) until the refreshed server data replaces it.
// Additions to the design, marked `data-qa-extra` (docs/qa/crm-pipeline/README.md): the lost dialog, the "Came from"
// groups in the Source select, the list's sort, the keyboard hint, the limit note and the list's empty row.
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { cameFromPatch, cameFromValue } from '@/lib/crm/leads-query';
import {
  DUE_COLORS,
  DUE_FILTERS,
  LOST_REASONS,
  PIPELINE_SORTS,
  PIPELINE_STAGES,
  PRIORITY_COLORS,
  PRIORITY_NAMES,
  SAVED_VIEWS,
  STAGE_ORDER,
  budgetCell,
  etbMillions,
  nextStage,
  pipelineHref,
  stageIndex,
  stageName,
  type CardPatch,
  type PipelineCard,
  type PipelineData,
  type PipelineQuery,
  type PipelineResult,
  type PipelineSort,
} from '@/lib/crm/pipeline';
import type { LostReason, Priority } from '@/lib/crm/lead-profile';
import type { LeadStage } from '@/server/db/schema/_shared';

/** The design's visually hidden labels (its stylesheet has no `.sr` class). */
const SR: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
};
const FILTER_LABEL: CSSProperties = {
  display: 'flex',
  gap: '8px',
  alignItems: 'center',
  fontSize: '12px',
  fontWeight: '700',
  color: 'var(--k-8690B0)',
};
// The customer profile's lost dialog (CrmLead.dc.html `.modal`, `.lbl`, `.btn-danger`), whose rules the Pipeline's
// stylesheet doesn't have: the same declarations, inline.
const MODAL: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  padding: '16px',
  borderRadius: '14px',
  border: '1px solid var(--k-D9AE5F)',
  background: 'var(--k-101A40)',
  cursor: 'auto',
};
const LBL: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  font: '800 10px Manrope, sans-serif',
  letterSpacing: '.14em',
  textTransform: 'uppercase',
  color: 'var(--k-8690B0)',
  flex: '1 1 240px',
};
const DANGER: CSSProperties = {
  background: 'rgb(var(--r-255-138-138) / .08)',
  borderColor: 'rgb(var(--r-255-138-138) / .4)',
  color: 'var(--k-FF9C9C)',
};
const DROP: CSSProperties = { outline: '2px dashed var(--k-D9AE5F)', outlineOffset: '-2px' };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This lead no longer exists (it may have been merged).',
  429: 'Too many requests: wait a moment and try again.',
};
const OPEN = new Set<LeadStage>(['new', 'contacted', 'qualified', 'site_visit', 'negotiation']);
const KBD_HINT = 'pl-kbd';

type Patches = Record<string, { base: string; patch: CardPatch }>;
type Toast = { text: string; error: boolean; key: number };
type Losing = { id: string; reason: LostReason | ''; err: boolean };
type Drag = { id: string; over: LeadStage | null };

const newestFirst = (a: PipelineCard, b: PipelineCard) =>
  b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);

export function PipelineBoard({ data, query }: { data: PipelineData; query: PipelineQuery }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [patches, setPatches] = useState<Patches>({});
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast | null>(null);
  const [losing, setLosing] = useState<Losing | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lostSelect = useRef<HTMLSelectElement>(null);
  const board = useRef<HTMLDivElement>(null);
  /** The card to focus once it has re-rendered (a keyboard move takes it to another column), until `until`. */
  const focusAfter = useRef<{ id: string; until: number } | null>(null);
  const dragging = useRef<{
    card: PipelineCard;
    el: HTMLElement;
    pointerId: number;
    x: number;
    y: number;
    active: boolean;
    over: LeadStage | null;
    timer?: ReturnType<typeof setInterval>;
  } | null>(null);
  const justDragged = useRef(false);

  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const losingId = losing?.id;
  useEffect(() => {
    if (losingId) lostSelect.current?.focus();
  }, [losingId]);
  useEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    if (Date.now() > f.until) {
      focusAfter.current = null;
      return;
    }
    const el = document.querySelector<HTMLElement>(`[data-lead="${f.id}"]`);
    if (el && document.activeElement !== el) el.focus();
  });

  const say = (text: string, error = false) => {
    setToast((t) => ({ text, error, key: (t?.key ?? 0) + 1 }));
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };
  const go = (patch: Partial<PipelineQuery>) =>
    startTransition(() => router.replace(pipelineHref({ ...query, ...patch }), { scroll: false }));

  // Cards with their local changes (dropped once the server's copy of the lead moves on).
  const cards = data.cards.map((c) => {
    const p = patches[c.id];
    return p && p.base === c.version ? { ...c, ...p.patch } : c;
  });
  const byId = new Map(cards.map((c) => [c.id, c]));
  const agentOf = (value: string) => data.agents.find((a) => a.value === value);
  const selIds = cards.filter((c) => sel[c.id]).map((c) => c.id);

  function applyPatches(next: Record<string, CardPatch>) {
    setPatches((all) => {
      const out = { ...all };
      for (const [id, patch] of Object.entries(next)) {
        const card = data.cards.find((c) => c.id === id);
        if (!card) continue;
        const prev = all[id];
        out[id] = { base: card.version, patch: { ...(prev?.base === card.version ? prev.patch : {}), ...patch } };
      }
      return out;
    });
  }

  /**
   * Calls an action: `optimistic` shows at once and is undone on a refusal; the server's `patch` (or `success` built
   * from its `done` IDs) shows until the refreshed data arrives.
   */
  async function act(
    path: string,
    body: unknown,
    opts: {
      optimistic?: Record<string, CardPatch>;
      success?: (json: PipelineResult & { ok: true }) => Record<string, CardPatch>;
    } = {},
  ): Promise<PipelineResult | null> {
    const before = patches;
    if (opts.optimistic) applyPatches(opts.optimistic);
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const json = (await res.json().catch(() => null)) as PipelineResult | null;
      if (!res.ok || !json || !json.ok) {
        setPatches(before);
        if (!(json && !json.ok && json.error === 'reason_required')) {
          say(
            (json && !json.ok && json.message) || ERROR_TEXT[res.status] || 'Something went wrong: nothing was saved.',
            true,
          );
        }
        return json ?? { ok: false, error: 'network' };
      }
      const patch = opts.success ? opts.success(json) : (json.patch as Record<string, CardPatch> | undefined);
      if (patch) applyPatches(patch);
      say(json.message);
      startTransition(() => router.refresh());
      return json;
    } catch {
      setPatches(before);
      say('No connection: nothing was saved. Try again.', true);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** Moves a card to a stage: Lost asks for a reason first; open stages move at once (undone if refused). */
  async function move(card: PipelineCard, to: LeadStage, reason?: LostReason) {
    if (to === card.stage || busy) return;
    if (!card.canEdit) return say(ERROR_TEXT[403]!, true);
    if (to === 'lost' && !reason) {
      setLosing({ id: card.id, reason: '', err: false });
      return;
    }
    const optimistic = OPEN.has(to) && OPEN.has(card.stage) ? { [card.id]: { stage: to } } : undefined;
    const res = await act(
      '/api/crm/pipeline/move',
      { id: card.id, stage: to, ...(reason && { reason }) },
      { optimistic },
    );
    if (res && !res.ok && res.error === 'reason_required') setLosing({ id: card.id, reason: '', err: true });
    else if (res?.ok && to === 'lost') setLosing(null);
  }

  const confirmLost = (card: PipelineCard) => {
    if (!losing?.reason) return setLosing({ id: card.id, reason: '', err: true });
    void move(card, 'lost', losing.reason);
  };

  const assignOne = (card: PipelineCard, value: string) => {
    const a = agentOf(value);
    if (!a) return;
    void act(
      `/api/crm/leads/${card.id}/assign`,
      { owner: value },
      { success: () => ({ [card.id]: { agent: a.ini, agentName: a.label, avCls: a.avCls } }) },
    );
  };
  const bulkAssign = async (value: string) => {
    const a = agentOf(value);
    if (!a || !selIds.length) return;
    const res = await act(
      '/api/crm/pipeline/assign',
      { ids: selIds, owner: value },
      {
        success: (json) =>
          Object.fromEntries((json.done ?? []).map((id) => [id, { agent: a.ini, agentName: a.label, avCls: a.avCls }])),
      },
    );
    if (res?.ok) setSel({});
  };
  const bulkAdvance = async () => {
    if (!selIds.length) return;
    const res = await act('/api/crm/pipeline/advance', { ids: selIds });
    if (res?.ok) setSel({});
  };
  const exportSelected = async () => {
    try {
      const res = await fetch(`/api/crm/pipeline/export?ids=${encodeURIComponent(selIds.join(','))}`);
      if (!res.ok) return say(ERROR_TEXT[res.status] ?? 'The export failed. Try again.', true);
      const n = Number(res.headers.get('X-Lead-Count') ?? 0);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'pipeline.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      say(`Exported ${n} lead${n === 1 ? '' : 's'} to CSV`);
    } catch {
      say('No connection: the export failed. Try again.', true);
    }
  };

  // ── Drag and drop (pointer events: mouse and pen; touch scrolls the board, the buttons move cards) ──

  /** The column under the pointer, by the columns' boxes (the dragged card itself covers what is under it). */
  const columnAt = (x: number): LeadStage | null => {
    for (const col of board.current?.querySelectorAll<HTMLElement>('section.col[data-stage]') ?? []) {
      const r = col.getBoundingClientRect();
      if (x >= r.left && x <= r.right) return col.dataset.stage as LeadStage;
    }
    return null;
  };
  const endDrag = (drop: boolean) => {
    const d = dragging.current;
    dragging.current = null;
    if (!d) return;
    clearInterval(d.timer);
    if (!d.active) return;
    if (d.el.hasPointerCapture(d.pointerId)) d.el.releasePointerCapture(d.pointerId);
    Object.assign(d.el.style, { transform: '', transition: '', zIndex: '', boxShadow: '', cursor: '' });
    if (board.current) board.current.style.userSelect = '';
    setDrag(null);
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
    if (drop && d.over && d.over !== d.card.stage) void move(d.card, d.over);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragging.current?.active) endDrag(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const onPointerDown = (e: PointerEvent<HTMLElement>, card: PipelineCard) => {
    if (e.button !== 0 || e.pointerType === 'touch' || !card.canEdit || busy || losing?.id === card.id) return;
    if ((e.target as Element).closest('button, select, input, label, textarea')) return;
    dragging.current = {
      card,
      el: e.currentTarget,
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      active: false,
      over: null,
    };
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = dragging.current;
    if (!d || d.pointerId !== e.pointerId) return;
    // Released outside the card before a drag began: forget the press.
    if (e.buttons === 0) return endDrag(false);
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.active) {
      if (Math.hypot(dx, dy) < 6) return;
      d.active = true;
      d.el.setPointerCapture(e.pointerId);
      window.getSelection()?.removeAllRanges();
      if (board.current) board.current.style.userSelect = 'none';
      Object.assign(d.el.style, {
        transition: 'none',
        zIndex: '30',
        cursor: 'grabbing',
        boxShadow: '0 24px 50px -20px rgb(var(--r-0-0-0) / .8)',
      });
    }
    d.el.style.transform = `translate(${dx}px, ${dy}px) rotate(1.5deg)`;
    const over = columnAt(e.clientX);
    if (over !== d.over || !drag) {
      d.over = over;
      setDrag({ id: d.card.id, over });
    }
    // Near the board's edges, scroll it (eight columns are wider than the screen).
    clearInterval(d.timer);
    const r = board.current?.getBoundingClientRect();
    const step = r ? (e.clientX > r.right - 60 ? 14 : e.clientX < r.left + 60 ? -14 : 0) : 0;
    if (step && board.current) {
      const el = board.current;
      d.timer = setInterval(() => {
        el.scrollLeft += step;
        const now = dragging.current;
        if (now) {
          now.over = columnAt(e.clientX);
          setDrag({ id: now.card.id, over: now.over });
        }
      }, 16);
    }
  };

  // ── Keyboard: ← and → on a focused card move it to the previous or next stage ──
  const onCardKey = (e: ReactKeyboardEvent<HTMLElement>, card: PipelineCard) => {
    if (e.target !== e.currentTarget || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const to = STAGE_ORDER[stageIndex(card.stage) + (e.key === 'ArrowRight' ? 1 : -1)];
    if (!to) return;
    // Keep the focus on the card wherever it lands (the move, or the refusal that puts it back).
    const keep = () => (focusAfter.current = { id: card.id, until: Date.now() + 1500 });
    keep();
    void move(card, to).finally(keep);
  };

  const shown = cards.length;
  const cols = PIPELINE_STAGES.map((s) => {
    const items = cards.filter((c) => c.stage === s.key).sort(newestFirst);
    const sum = items.reduce((a, c) => a + (c.value ?? 0), 0);
    return { ...s, items, value: etbMillions(sum) };
  });

  const card = (l: PipelineCard) => {
    const lost = l.stage === 'lost';
    const open = l.stage !== 'sold' && !lost;
    const next = nextStage(l.stage);
    const dialog = losing?.id === l.id;
    return (
      <article
        key={l.id}
        className={l.dueK === 'over' ? 'lc hot' : 'lc'}
        data-lead={l.id}
        tabIndex={0}
        aria-describedby={l.canEdit ? KBD_HINT : undefined}
        onKeyDown={(e) => onCardKey(e, l)}
        onPointerDown={(e) => onPointerDown(e, l)}
        onPointerMove={onPointerMove}
        onPointerUp={() => endDrag(true)}
        onPointerCancel={() => endDrag(false)}
        onLostPointerCapture={() => dragging.current?.active && endDrag(true)}
        onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          if (justDragged.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={l.canEdit ? { cursor: 'grab' } : undefined}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
          <span className="sub" style={{ fontWeight: '800' }}>
            {l.id}
          </span>
          <span className="pri" style={{ color: PRIORITY_COLORS[l.priority] }}>
            <i style={{ background: PRIORITY_COLORS[l.priority] }}></i>
            {PRIORITY_NAMES[l.priority]}
          </span>
        </div>
        <a
          href={`/admin/leads/${l.id}`}
          draggable={false}
          style={{ color: 'var(--k-EDF0F7)', display: 'flex', flexDirection: 'column', gap: '3px' }}
        >
          <strong style={{ fontSize: '14px' }}>{l.name}</strong>
          <span className="sub">{l.company}</span>
        </a>
        <span style={{ fontSize: '12px', color: 'var(--k-C9D0E6)' }}>{l.prop}</span>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="src" title={l.origin}>
            {l.src}
          </span>
          <span className="sub">{l.camp}</span>
        </div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            paddingTop: '10px',
            borderTop: '1px solid var(--k-1C2850)',
          }}
        >
          {l.agent ? (
            <span
              style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', fontSize: '12px', fontWeight: '700' }}
            >
              <span className={l.avCls} title={l.agentName}>
                {l.agent}
              </span>
              <span style={{ color: DUE_COLORS[l.dueK] }}>{l.due}</span>
            </span>
          ) : (
            // position: relative keeps the hidden label inside the board's scroll box (in a column beyond the screen, the
            // design's absolute span would widen the page).
            <label style={{ display: 'inline-flex', position: 'relative' }}>
              <span style={SR}>Assign agent</span>
              <select
                className="asg"
                value=""
                disabled={!data.perms.assign || busy}
                onChange={(e) => assignOne(l, e.target.value)}
              >
                <option value="">Assign agent…</option>
                {data.agents.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span style={{ display: 'inline-flex', gap: '6px' }}>
            {open && (
              <button
                type="button"
                className="mini-btn x"
                onClick={() => move(l, 'lost')}
                aria-label={`Mark ${l.name} as lost`}
                disabled={!l.canEdit}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18"></path>
                </svg>
              </button>
            )}
            {open && next && (
              <button
                type="button"
                className="mini-btn"
                onClick={() => move(l, next)}
                aria-label={`Move ${l.name} to ${stageName(next)}`}
                disabled={!l.canEdit}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14M13 6l6 6-6 6"></path>
                </svg>
              </button>
            )}
          </span>
        </div>
        {dialog && (
          <div
            className="modal"
            role="dialog"
            aria-label="Mark lead as lost"
            data-qa-extra="lost-dialog"
            style={MODAL}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setLosing(null);
            }}
          >
            <strong style={{ fontSize: '14px' }}>Mark {l.name} as lost?</strong>
            <span className="sub">
              A loss reason is required for the Lost Lead report. This is logged in the audit trail and can be reopened
              by a Sales Manager.
            </span>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label className="lbl" style={LBL}>
                Loss reason *
                <select
                  ref={lostSelect}
                  className="sel"
                  value={losing.reason}
                  onChange={(e) => setLosing({ id: l.id, reason: e.target.value as LostReason | '', err: false })}
                  aria-invalid={losing.err || undefined}
                  aria-describedby={losing.err ? `lost-e-${l.id}` : undefined}
                >
                  <option value="">Choose a reason…</option>
                  {Object.entries(LOST_REASONS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn btn-ghost" onClick={() => setLosing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                style={DANGER}
                onClick={() => confirmLost(l)}
                disabled={busy}
              >
                Confirm lost
              </button>
            </div>
            {losing.err && (
              <span id={`lost-e-${l.id}`} style={{ color: 'var(--k-FF9C9C)', fontSize: '12px', fontWeight: '700' }}>
                Choose a loss reason to continue.
              </span>
            )}
          </div>
        )}
      </article>
    );
  };

  const toastEl = toast && (
    <div className="toast" role={toast.error ? 'alert' : 'status'} key={toast.key}>
      {toast.error ? (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#FF9C9C"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 7v6M12 17h.01"></path>
        </svg>
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#4BE39A"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12l5 5L20 7"></path>
        </svg>
      )}
      {toast.text}
    </div>
  );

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
          <span className="live">Website forms connected</span>
          <h1 className="disp" style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}>
            Leads &amp; pipeline
          </h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            {shown} leads shown · {data.activeValue} active pipeline · formerly “Client inquiries” — all past inquiries
            migrated
          </span>
        </div>
        <div className="seg" role="group" aria-label="View">
          <button
            type="button"
            className={query.view === 'board' ? 'on' : ''}
            onClick={() => go({ view: 'board' })}
            aria-pressed={query.view === 'board'}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="5" height="16" rx="1"></rect>
              <rect x="10" y="4" width="5" height="10" rx="1"></rect>
              <rect x="17" y="4" width="4" height="13" rx="1"></rect>
            </svg>
            Pipeline
          </button>
          <button
            type="button"
            className={query.view === 'list' ? 'on' : ''}
            onClick={() => go({ view: 'list' })}
            aria-pressed={query.view === 'list'}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"></path>
            </svg>
            List
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
        <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
          Saved views
        </span>
        {SAVED_VIEWS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={id === query.saved ? 'chipv on' : 'chipv'}
            onClick={() => go({ saved: id })}
            aria-pressed={id === query.saved}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        className="card"
        style={{ padding: '14px 16px', flexDirection: 'row', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}
      >
        <label style={FILTER_LABEL}>
          Agent
          <select className="sel" value={query.owner} onChange={(e) => go({ owner: e.target.value })}>
            <option value="">All agents</option>
            {data.agents.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
            <option value="none">Unassigned</option>
          </select>
        </label>
        <label style={FILTER_LABEL}>
          Source
          <select className="sel" value={cameFromValue(query)} onChange={(e) => go(cameFromPatch(e.target.value))}>
            <option value="">All sources</option>
            {data.cameFrom.map((g) => (
              <optgroup key={g.label} label={g.label} data-qa-extra="came-from">
                {g.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label style={FILTER_LABEL}>
          Priority
          <select
            className="sel"
            value={query.priority}
            onChange={(e) => go({ priority: e.target.value as Priority | '' })}
          >
            <option value="">Any</option>
            {(['high', 'medium', 'low'] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_NAMES[p]}
              </option>
            ))}
          </select>
        </label>
        {query.view === 'list' && (
          <label style={FILTER_LABEL} data-qa-extra="sort">
            Sort
            <select className="sel" value={query.sort} onChange={(e) => go({ sort: e.target.value as PipelineSort })}>
              {(Object.keys(PIPELINE_SORTS) as PipelineSort[]).map((s) => (
                <option key={s} value={s}>
                  {PIPELINE_SORTS[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="seg" role="group" aria-label="Follow-up due" style={{ marginLeft: 'auto' }}>
          {DUE_FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={id === query.due ? 'on' : ''}
              onClick={() => go({ due: id })}
              aria-pressed={id === query.due}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {data.total > cards.length && (
        <p className="sub" style={{ margin: 0 }} data-qa-extra="limit">
          Showing the first {cards.length} of {data.total} leads: narrow them with the filters or the search.
        </p>
      )}
      <p id={KBD_HINT} style={{ ...SR, margin: 0 }} data-qa-extra="kbd-hint">
        Drag a card to another stage, or focus it and press the left or right arrow key to move it to the previous or
        next stage.
      </p>

      {query.view === 'board' && (
        <div className="board" role="region" aria-label="Pipeline board" tabIndex={0} ref={board}>
          {cols.map((c) => (
            <section
              key={c.key}
              className="col"
              aria-label={c.name}
              data-stage={c.key}
              style={drag && drag.over === c.key && byId.get(drag.id)?.stage !== c.key ? DROP : undefined}
            >
              <div className="colh" style={{ borderColor: c.color }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '14px' }}>{c.name}</strong>
                  <span style={{ font: '800 12px Manrope, sans-serif', color: c.color }}>{c.items.length}</span>
                </div>
                <span className="sub">
                  {c.value} · {c.hint}
                </span>
              </div>
              {c.items.map(card)}
            </section>
          ))}
        </div>
      )}

      {query.view === 'list' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {selIds.length > 0 && (
            <div className="bulk" role="region" aria-label="Bulk actions">
              <strong style={{ fontSize: '13px' }}>{selIds.length} selected</strong>
              <label style={{ display: 'inline-flex' }}>
                <span style={SR}>Assign selected</span>
                <select
                  className="sel"
                  value=""
                  disabled={!data.perms.bulk || busy}
                  onChange={(e) => bulkAssign(e.target.value)}
                >
                  <option value="">Assign to…</option>
                  {data.agents.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn btn-ghost" onClick={bulkAdvance} disabled={!data.perms.bulk || busy}>
                Move to next stage
              </button>
              <button type="button" className="btn btn-ghost" onClick={exportSelected} disabled={!data.perms.export}>
                Export selected
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setSel({})} style={{ marginLeft: 'auto' }}>
                Clear
              </button>
            </div>
          )}
          <div className="card" style={{ padding: '0', overflow: 'hidden' }}>
            <div className="tw">
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">
                      <span style={SR}>Select</span>
                    </th>
                    <th scope="col">Lead ID</th>
                    <th scope="col">Name / contact</th>
                    <th scope="col">Company</th>
                    <th scope="col">Source · campaign</th>
                    <th scope="col">Interested property</th>
                    <th scope="col">Budget</th>
                    <th scope="col">Purpose</th>
                    <th scope="col">Agent</th>
                    <th scope="col">Status</th>
                    <th scope="col">Priority</th>
                    <th scope="col">Next follow-up</th>
                  </tr>
                </thead>
                <tbody>
                  {cards.map((l) => {
                    const checked = !!sel[l.id];
                    const stage = PIPELINE_STAGES[stageIndex(l.stage)]!;
                    return (
                      <tr key={l.id} className={checked ? 'sel' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            className="ck"
                            checked={checked}
                            onChange={() => setSel((s) => ({ ...s, [l.id]: !s[l.id] }))}
                            aria-label={`Select ${l.name}`}
                          />
                        </td>
                        <td style={{ fontWeight: '800', color: 'var(--k-A3ACC6)' }}>{l.id}</td>
                        <td>
                          <a
                            href={`/admin/leads/${l.id}`}
                            style={{ display: 'flex', flexDirection: 'column', gap: '2px', color: 'var(--k-EDF0F7)' }}
                          >
                            <strong>{l.name}</strong>
                            <span className="sub">{l.phone}</span>
                          </a>
                        </td>
                        <td style={{ color: 'var(--k-C9D0E6)' }}>{l.company || '—'}</td>
                        <td>
                          <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }} title={l.origin}>
                            <strong>{l.src}</strong>
                            <span className="sub">{l.camp}</span>
                          </span>
                        </td>
                        <td style={{ color: 'var(--k-C9D0E6)' }}>{l.prop}</td>
                        <td>{budgetCell(l.value)}</td>
                        <td style={{ color: 'var(--k-C9D0E6)' }}>{l.purpose}</td>
                        <td>
                          <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                            <span className={l.agent ? l.avCls : 'av a0'} title={l.agentName || 'Unassigned'}>
                              {l.agent || '—'}
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className={stage.pill}>{stage.name}</span>
                        </td>
                        <td>
                          <span className="pri" style={{ color: PRIORITY_COLORS[l.priority] }}>
                            <i style={{ background: PRIORITY_COLORS[l.priority] }}></i>
                            {PRIORITY_NAMES[l.priority]}
                          </span>
                        </td>
                        <td style={{ color: DUE_COLORS[l.dueK], fontWeight: '700' }}>{l.due}</td>
                      </tr>
                    );
                  })}
                  {!cards.length && (
                    <tr data-qa-extra="empty">
                      <td colSpan={12} className="sub">
                        No leads match these filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {/* The design's toast is a child of the `.crm` root, after `.main` (only ever shown after hydration). */}
      {toastEl && typeof document !== 'undefined'
        ? createPortal(toastEl, document.querySelector('.crm') ?? document.body)
        : null}
    </main>
  );
}
