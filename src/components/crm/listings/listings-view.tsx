'use client';
// Website listings' content (design/CrmListings.dc.html `main.content`), with the design's markup, classes and copy.
// The server page reads MySQL (src/server/listings/screen.ts); this island keeps the design's interactions, each change
// a call to the CRM API (src/server/crm/listings-api.ts) that writes the listing, audits it and refreshes the website:
// - the type tabs filter the list, the top bar's search narrows it: in the URL (`?type=`, `?q=`, `?page=`);
// - a row's title selects the listing at once (`?listing=` follows without a reload: every listing on the page comes
//   with its details); its star features it on Home, its switch publishes or hides it (the same flag as Units &
//   reservations' "On website");
// - the editor's tabs (`?tab=`): Details, Photos (upload, drag or "Move left" / "Make cover", alt text, remove),
//   Floor plans (the plans the website shows: room labels, the plan file), Visibility & SEO (the switches, SEO title
//   and description, link preview photo, the page address and the search result preview); every edit is a draft,
//   previewed live, until "Publish changes" (or "Discard"); the floor plans' changes are saved at once;
// - the website preview in either site theme; the toast with the server's answer.
// The unit's status is read-only here (plan §4 deviation 8; Req §6): Units & reservations changes it. Additions to the
// design, marked `data-qa-extra` (docs/qa/crm-listings/README.md): "+ New listing"'s unit picker, the facts note with
// its link to Units & reservations, the alt text fields, "Remove photo" and its confirmation, the upload status, the
// plan file line and the room labels editor, the location on the map (its project's), the SEO fields, the analytics card, error lines,
// the pager and empty state, the screen-reader status.
import { getImageProps } from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type CSSProperties, type ReactNode } from 'react';
import {
  EDITOR_TABS,
  LIMITS,
  PAGE_SIZE,
  PHOTO_MAX_BYTES,
  PLAN_MAX_BYTES,
  isDrawing,
  OWN_PLAN_PREFIX,
  STATUS_VIEW,
  VISIBILITY,
  bedsText,
  count,
  etbText,
  listingsHref,
  type EditorPhoto,
  type EditorTab,
  type ListingAnswer,
  type ListingChanges,
  type ListingDetail,
  type ListingPatch,
  type ListingRow,
  type ListingsData,
  type ListingsQuery,
  type Photo,
  type PlanAddAnswer,
  type PlanAnswer,
  type PlanTab,
  type StandaloneHome,
  type UploadAnswer,
  type VisibilityKey,
} from '@/lib/crm/listings';
import { LOAN_LIMITS } from '@/lib/loan';
import {
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  SITE_NAME,
  listingSeoDescription,
  listingSeoTitle,
  listingSlug,
} from '@/lib/site/listing-seo';

type Draft = Partial<{
  title: string;
  type: string;
  price: string;
  m2: string;
  compl: string;
  desc: string;
  amen: string[];
  published: boolean;
  featured: boolean;
  showOnMap: boolean;
  showPrice: boolean;
  allowCompare: boolean;
  /** The loan switch and its three terms as typed. */
  loanOn: boolean;
  loanDown: string;
  loanYears: string;
  loanRate: string;
  seoTitle: string;
  seoDescription: string;
  og: string;
  photos: EditorPhoto[];
}>;
type Problem = { text: string; fields: Record<string, string> };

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
const NOTE: CSSProperties = { textTransform: 'none', letterSpacing: 0, fontWeight: 600 };
const ROW: CSSProperties = { display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This listing no longer exists.',
  413: 'The file is too large.',
  415: 'Send the file as a form upload.',
  429: 'Too many requests: wait a moment and try again.',
};

type Answer = { ok: boolean; message?: string; error?: string; errors?: Record<string, string> };
async function send<T extends Answer>(
  url: string,
  body: unknown,
): Promise<T | (Answer & { ok: false; message: string })> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      ...(body instanceof FormData
        ? { body }
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
    const json = (await res.json().catch(() => null)) as T | null;
    if (json && (json.ok || json.message)) return json as T;
    return { ok: false, error: 'http', message: ERROR_TEXT[res.status] ?? 'Not saved: try again.' };
  } catch {
    return { ok: false, error: 'network', message: 'No connection: nothing was saved. Try again.' };
  }
}

/** next/image's optimised src/srcSet for a media file (the CRM's photos are the website's, at their sizes). */
function imgProps(photo: Photo | null | undefined, sizes: string) {
  if (!photo?.url) return {};
  const { props } = getImageProps({ src: photo.url, alt: '', fill: true, sizes, quality: 75 });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}

/** Asks the browser for files (no element left in the page). */
/** What "Replace plan (PDF or SVG)" offers, and what a plan's own drawing may be (a picture or an SVG). */
const PLAN_FILES = '.pdf,.svg,application/pdf,image/svg+xml';
const DRAWING_FILES = '.jpg,.jpeg,.png,.webp,.svg,image/jpeg,image/png,image/webp,image/svg+xml';
/** The drawing as the website shows it: on white in both themes. */
const DRAWING_BOX: CSSProperties = { background: '#fff', borderRadius: '12px', padding: '10px' };
const DRAWING_IMG: CSSProperties = {
  display: 'block',
  width: '100%',
  height: 'auto',
  maxHeight: '420px',
  objectFit: 'contain',
};
const SMALL_BUTTON: CSSProperties = { minHeight: '32px', padding: '0 10px' };

function chooseFiles(accept: string, multiple: boolean, onFiles: (files: File[]) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => onFiles([...(input.files ?? [])]);
  input.click();
}

const STAR = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"></path>
  </svg>
);

const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x!);
  return out;
};

export function ListingsView({ data }: { data: ListingsData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pendingQuery, setPendingQuery] = useState<Partial<ListingsQuery> | null>(null);
  const [sel, setSel] = useState({ id: data.selected, for: data.generatedAt });
  const [tab, setTab] = useState<EditorTab>(data.query.tab);
  const [patches, setPatches] = useState<Record<string, { p: ListingPatch; base: string }>>({});
  const [draft, setDraft] = useState<{ id: string | null; d: Draft }>({ id: null, d: {} });
  const [planPick, setPlanPick] = useState<{ id: string | null; i: number }>({ id: null, i: 0 });
  const [planOver, setPlanOver] = useState<{ for: string; v: Record<string, PlanTab> }>({ for: '', v: {} });
  const [pv, setPv] = useState<'dark' | 'light'>('dark');
  const [toast, setToastText] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [uploads, setUploads] = useState<{ left: number; failed: string[] }>({ left: 0, failed: [] });
  const [removing, setRemoving] = useState<string | null>(null);
  const [rooms, setRooms] = useState<{ key: string; list: { name: string; area: string }[] } | null>(null);
  /** "Add floor plan": the chosen layout ('' = the first offered). */
  const [layout, setLayout] = useState('');
  const [planFileConfirm, setPlanFileConfirm] = useState(false);
  /** "Remove floor plan" and "Delete listing" asked to confirm. */
  const [planRemoveConfirm, setPlanRemoveConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // New server data: keep the local pick when the page still has it, else the server's selection.
  let selId = sel.id;
  if (sel.for !== data.generatedAt) {
    selId = sel.id && data.details[sel.id] ? sel.id : data.selected;
    setSel({ id: selId, for: data.generatedAt });
  }
  const ro = !data.perms.edit;
  const base = selId ? data.details[selId] : undefined;
  const p0 = base ? patches[base.id] : undefined;
  const cur: ListingDetail | null = base ? (p0 && p0.base === base.version ? { ...base, ...p0.p } : base) : null;
  const d: Draft = cur && draft.id === cur.id ? draft.d : {};
  const dirty = Object.keys(d).length > 0;

  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const showToast = (text: string) => {
    setToastText(text);
    setStatus(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(''), 2600);
  };
  const refresh = () => startTransition(() => router.refresh());

  const shown = { ...data.query, ...(navigating ? pendingQuery : null) };
  /** The URL's own state: a picked listing or tab has moved it on since the server rendered `data.query`. */
  const urlQuery = (): ListingsQuery => ({ ...data.query, listing: selId ?? '', tab });
  const go = (patch: Partial<ListingsQuery>) => {
    setPendingQuery(patch);
    startTransition(() => router.replace(listingsHref({ ...urlQuery(), ...patch }), { scroll: false }));
  };
  const confirmDiscard = () =>
    !dirty || window.confirm(`Discard your unsaved changes to ${cur?.id ?? 'this listing'}?`);

  const pick = (id: string) => {
    if (id === selId || !confirmDiscard()) return;
    setSel({ id, for: data.generatedAt });
    setDraft({ id: null, d: {} });
    setPlanPick({ id, i: 0 });
    setProblem(null);
    setRemoving(null);
    setRooms(null);
    setPlanFileConfirm(false);
    window.history.replaceState(null, '', listingsHref({ ...data.query, listing: id, tab }));
  };
  const pickTab = (k: EditorTab) => {
    setTab(k);
    setRemoving(null);
    window.history.replaceState(null, '', listingsHref({ ...data.query, listing: selId ?? '', tab: k }));
  };

  // ── The editor's values: the listing, the server's answers not yet in its copy, the draft ──
  const title = d.title ?? cur?.title ?? '';
  const type = d.type ?? cur?.type ?? '';
  const priceStr = d.price ?? (cur?.price === null || cur?.price === undefined ? '' : String(cur.price));
  const m2Str = d.m2 ?? (cur?.m2 === null || cur?.m2 === undefined ? '' : String(cur.m2));
  const compl = d.compl ?? cur?.compl ?? '';
  const desc = d.desc ?? cur?.desc ?? '';
  const amen = d.amen ?? cur?.amen ?? [];
  const vis: Record<VisibilityKey, boolean> = {
    published: d.published ?? cur?.published ?? false,
    featured: d.featured ?? cur?.featured ?? false,
    showOnMap: d.showOnMap ?? cur?.showOnMap ?? true,
    showPrice: d.showPrice ?? cur?.showPrice ?? true,
    allowCompare: d.allowCompare ?? cur?.allowCompare ?? true,
  };
  const numText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const loanOn = d.loanOn ?? cur?.loan.on ?? false;
  const loanDown = d.loanDown ?? numText(cur?.loan.down);
  const loanYears = d.loanYears ?? numText(cur?.loan.years);
  const loanRate = d.loanRate ?? numText(cur?.loan.rate);
  const seoTitle = d.seoTitle ?? cur?.seoTitle ?? '';
  const seoDescription = d.seoDescription ?? cur?.seoDescription ?? '';
  const og = d.og ?? cur?.og ?? '';
  const photos = d.photos ?? cur?.photos ?? [];
  const priceTxt = vis.showPrice ? etbText(priceStr) : 'Price on request';
  const st = cur ? STATUS_VIEW[cur.status] : STATUS_VIEW.available;
  const slug =
    cur && d.title !== undefined && d.title.trim() !== cur.title
      ? listingSlug(d.title.trim() || 'listing', cur.projectName, cur.id)
      : (cur?.slug ?? '');
  const fieldError = (k: string) =>
    problem?.fields[k] ? (
      <span role="alert" style={ERR} data-qa-extra="error">
        {problem.fields[k]}
      </span>
    ) : null;

  const setF = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    if (!cur || ro) return;
    setDraft({ id: cur.id, d: { ...d, [key]: value } });
  };
  const setPhotos = (list: EditorPhoto[]) => {
    if (!cur || ro) return;
    const next: Draft = { ...d, photos: list };
    if (og && !list.some((p) => p.id === og)) next.og = '';
    setDraft({ id: cur.id, d: next });
  };

  // ── Rows: the server's, with the answers it doesn't have yet ──
  const rows: ListingRow[] = data.rows.map((r) => {
    const p = patches[r.id];
    if (!p || p.base !== r.version) return r;
    return {
      ...r,
      ...(p.p.title !== undefined && { title: `${p.p.title} · ${r.proj}`, unit: p.p.title }),
      ...(p.p.price !== undefined && { priceTxt: etbText(p.p.price) }),
      ...(p.p.photos && { img: p.p.photos[0] ?? null }),
      ...(p.p.published !== undefined && { published: p.p.published }),
      ...(p.p.featured !== undefined && { featured: p.p.featured }),
    };
  });

  const applyPatch = (id: string, version: string, patch: ListingPatch) =>
    setPatches((all) => {
      const prev = all[id];
      return { ...all, [id]: { p: { ...(prev && prev.base === version ? prev.p : {}), ...patch }, base: version } };
    });

  /** The row's switch and star: at once, then the server's answer (undone on a refusal). */
  async function toggle(r: ListingRow, field: 'published' | 'featured') {
    if (ro) return;
    const on = !r[field];
    const was = patches[r.id];
    applyPatch(r.id, r.version, { [field]: on });
    const json = await send<ListingAnswer>(
      `/api/crm/listings/${r.id}/${field === 'published' ? 'publish' : 'feature'}`,
      {
        [field]: on,
      },
    );
    if (!json.ok) {
      setPatches((all) => {
        const next = { ...all };
        if (was) next[r.id] = was;
        else delete next[r.id];
        return next;
      });
      showToast(json.message ?? 'Not saved: try again.');
      return;
    }
    showToast(json.message ?? '');
    refresh();
  }

  // ── "Publish changes" and "Discard" ──
  const discard = () => {
    setDraft({ id: null, d: {} });
    setProblem(null);
    setRemoving(null);
  };
  async function publish() {
    if (!cur || ro) return;
    if (!dirty) {
      return showToast(
        tab === 'plans'
          ? 'Nothing to publish: floor plan changes are saved as soon as you make them'
          : 'Nothing to publish',
      );
    }
    const changes: ListingChanges = {};
    const fields: Record<string, string> = {};
    if (d.title !== undefined) changes.title = d.title.trim();
    if (d.type !== undefined) changes.type = d.type;
    if (d.price !== undefined) {
      const n = Number(d.price);
      if (!d.price.trim() || !Number.isFinite(n) || n <= 0)
        fields.price = 'Enter the price in millions of birr (e.g. 21.4).';
      else changes.price = n;
    }
    if (d.m2 !== undefined) {
      const n = Number(d.m2);
      if (!d.m2.trim() || !Number.isFinite(n) || n <= 0) fields.m2 = 'Enter the size in m².';
      else changes.m2 = n;
    }
    if (d.compl !== undefined) changes.compl = d.compl;
    if (d.desc !== undefined) changes.desc = d.desc;
    if (d.amen !== undefined) changes.amen = d.amen;
    for (const [k] of VISIBILITY) if (d[k] !== undefined) changes[k] = d[k];
    if (d.loanOn !== undefined || d.loanDown !== undefined || d.loanYears !== undefined || d.loanRate !== undefined) {
      // The switch and its terms go together. Switched on, the three terms are needed.
      const term = (text: string, key: string, ok: (n: number) => boolean, message: string): number | null => {
        if (!text.trim() && !loanOn) return null;
        const n = Number(text);
        if (!text.trim() || !Number.isFinite(n) || !ok(n)) fields[key] = message;
        return Number.isFinite(n) ? n : null;
      };
      const within =
        ([min, max]: readonly [number, number], whole: boolean) =>
        (n: number) =>
          n >= min && n <= max && (!whole || Number.isInteger(n));
      changes.loan = {
        on: loanOn,
        down: term(
          loanDown,
          'loanDown',
          within(LOAN_LIMITS.minDown, true),
          `Enter the lowest down payment in percent (${LOAN_LIMITS.minDown[0]} to ${LOAN_LIMITS.minDown[1]}).`,
        ),
        years: term(
          loanYears,
          'loanYears',
          within(LOAN_LIMITS.years, true),
          `Enter the longest term in years (${LOAN_LIMITS.years[0]} to ${LOAN_LIMITS.years[1]}).`,
        ),
        rate: term(
          loanRate,
          'loanRate',
          within(LOAN_LIMITS.rate, false),
          `Enter the interest a year in percent (0 for none, ${LOAN_LIMITS.rate[1]} at most).`,
        ),
      };
    }
    if (d.seoTitle !== undefined) changes.seoTitle = d.seoTitle.trim();
    if (d.seoDescription !== undefined) changes.seoDescription = d.seoDescription.trim();
    if (d.og !== undefined) changes.og = d.og;
    if (d.photos) {
      changes.photos = d.photos.map((p) => ({ id: p.id, alt: p.alt.trim() }));
      for (const p of d.photos) if (!p.alt.trim()) fields[`photo:${p.id}`] = 'Describe this photo (alt text).';
    }
    if (Object.keys(fields).length) {
      const text = Object.keys(fields).some((k) => k.startsWith('photo:'))
        ? 'Every photo needs alt text: describe what it shows (Photos).'
        : Object.values(fields)[0]!;
      setProblem({ text, fields });
      setStatus(text);
      return;
    }
    setBusy(true);
    setProblem(null);
    const json = await send<ListingAnswer>(`/api/crm/listings/${cur.id}`, changes);
    setBusy(false);
    if (!json.ok) {
      setProblem({ text: json.message ?? 'Not saved: try again.', fields: json.errors ?? {} });
      showToast(json.message ?? 'Not saved: try again.');
      return;
    }
    const patch: ListingPatch = {
      ...(changes.title !== undefined && { title: changes.title, slug }),
      ...(changes.type !== undefined && { type: changes.type }),
      ...(changes.price !== undefined && { price: Math.round(changes.price * 10) / 10 }),
      ...(changes.m2 !== undefined && { m2: Math.round(changes.m2 * 10) / 10 }),
      ...(changes.compl !== undefined && { compl: changes.compl }),
      ...(changes.desc !== undefined && { desc: changes.desc.trim() }),
      ...(changes.amen !== undefined && { amen: changes.amen }),
      ...Object.fromEntries(VISIBILITY.filter(([k]) => changes[k] !== undefined).map(([k]) => [k, changes[k]])),
      ...(changes.loan && {
        loan: { ...changes.loan, rate: changes.loan.rate === null ? null : Math.round(changes.loan.rate * 100) / 100 },
      }),
      ...(changes.seoTitle !== undefined && { seoTitle: changes.seoTitle }),
      ...(changes.seoDescription !== undefined && { seoDescription: changes.seoDescription }),
      ...(d.og !== undefined || (d.photos && og !== cur.og) ? { og } : {}),
      ...(d.photos && { photos: d.photos.map((p) => ({ ...p, alt: p.alt.trim(), fresh: false })) }),
    };
    if (json.message !== 'Nothing to publish') applyPatch(cur.id, cur.version, patch);
    setDraft({ id: null, d: {} });
    showToast(json.message ?? '');
    refresh();
  }

  // ── Photos ──
  const moveLeft = (i: number) => i > 0 && setPhotos(moved(photos, i, i - 1));
  const makeCover = (i: number) => i > 0 && setPhotos(moved(photos, i, 0));
  const setAlt = (id: string, alt: string) => setPhotos(photos.map((p) => (p.id === id ? { ...p, alt } : p)));
  function upload() {
    if (!cur || ro) return;
    const listing = cur;
    const start = photos;
    chooseFiles('image/jpeg,image/webp,.jpg,.jpeg,.webp', true, async (files) => {
      if (!files.length) return;
      setUploads({ left: files.length, failed: [] });
      const added: EditorPhoto[] = [];
      const failed: string[] = [];
      for (const file of files) {
        if (file.size > PHOTO_MAX_BYTES) {
          failed.push(`${file.name}: this photo is over 40 MB.`);
        } else {
          const form = new FormData();
          form.append('file', file);
          const json = await send<UploadAnswer>(`/api/crm/listings/${listing.id}/photos`, form);
          if (json.ok) added.push((json as Extract<UploadAnswer, { ok: true }>).photo);
          else failed.push(`${file.name}: ${json.message}`);
        }
        setUploads((u) => ({ left: u.left - 1, failed }));
      }
      if (added.length) {
        setDraft((prev) => {
          const pd = prev.id === listing.id ? prev.d : {};
          return { id: listing.id, d: { ...pd, photos: [...(pd.photos ?? start), ...added] } };
        });
        showToast(
          `${added.length} photo${added.length === 1 ? '' : 's'} uploaded · add the alt text, then publish the changes`,
        );
      } else if (failed.length) showToast(failed[0]!);
      setUploads({ left: 0, failed });
    });
  }

  // ── Floor plans (saved at once) ──
  const group = cur ? data.plans[cur.planGroup] : undefined;
  const planTabs = (group?.tabs ?? []).map((t) => (planOver.for === data.generatedAt && planOver.v[t.key]) || t);
  const pi = Math.max(0, Math.min(planPick.id === selId ? planPick.i : 0, planTabs.length - 1));
  const plan: PlanTab | undefined = planTabs[pi];
  const planDone = (json: Extract<PlanAnswer, { ok: true }>) => {
    setPlanOver((o) => ({
      for: data.generatedAt,
      v: { ...(o.for === data.generatedAt ? o.v : {}), [json.plan.key]: json.plan },
    }));
    showToast(json.message);
    refresh();
  };
  function replacePlan(accept: string) {
    if (!cur || !plan || ro) return;
    const listing = cur.id;
    const key = plan.key;
    chooseFiles(accept, false, async ([file]) => {
      if (!file) return;
      if (file.size > PLAN_MAX_BYTES) return showToast('This plan is over 10 MB: upload a smaller file.');
      const form = new FormData();
      form.append('plan', key);
      form.append('file', file);
      setBusy(true);
      const json = await send<PlanAnswer>(`/api/crm/listings/${listing}/plans/file`, form);
      setBusy(false);
      if (!json.ok) return showToast(json.message ?? 'Not saved: try again.');
      planDone(json as Extract<PlanAnswer, { ok: true }>);
    });
  }
  async function removePlanFile() {
    if (!cur || !plan) return;
    setBusy(true);
    const json = await send<PlanAnswer>(`/api/crm/listings/${cur.id}/plans/file`, { plan: plan.key, remove: true });
    setBusy(false);
    setPlanFileConfirm(false);
    if (!json.ok) return showToast(json.message ?? 'Not saved: try again.');
    planDone(json as Extract<PlanAnswer, { ok: true }>);
  }
  async function saveRooms() {
    if (!cur || !rooms) return;
    setBusy(true);
    const json = await send<PlanAnswer>(`/api/crm/listings/${cur.id}/plans`, {
      plan: rooms.key,
      rooms: rooms.list.map((r) => ({ name: r.name.trim(), areaM2: Number(r.area) })),
    });
    setBusy(false);
    if (!json.ok) {
      setProblem({ text: json.message ?? 'Not saved: try again.', fields: json.errors ?? {} });
      return;
    }
    setRooms(null);
    setProblem(null);
    planDone(json as Extract<PlanAnswer, { ok: true }>);
  }
  /** "Add floor plan": the unit type's first plan, started from the chosen layout; the screen then shows it. */
  const layoutId = layout || data.layouts[0]?.id || '';
  async function addPlan() {
    if (!cur || ro || !layoutId) return;
    setBusy(true);
    const json = await send<PlanAddAnswer>(`/api/crm/listings/${cur.id}/plans/add`, { layout: layoutId });
    setBusy(false);
    showToast(json.message ?? 'Not added: try again.');
    if (json.ok) refresh();
  }
  /** "Remove floor plan": a plan made in the CRM goes; the unit type has none again. */
  async function removePlanNow() {
    if (!cur || !plan) return;
    setBusy(true);
    const json = await send<PlanAddAnswer>(`/api/crm/listings/${cur.id}/plans/remove`, { plan: plan.key });
    setBusy(false);
    setPlanRemoveConfirm(false);
    showToast(json.message ?? 'Not removed: try again.');
    if (json.ok) refresh();
  }
  /** "Delete listing": a listing nothing has happened in; the next one in the list is shown. */
  async function deleteNow() {
    if (!cur) return;
    setBusy(true);
    const json = await send<PlanAddAnswer>(`/api/crm/listings/${cur.id}/delete`, {});
    setBusy(false);
    setDeleting(false);
    showToast(json.message ?? 'Not deleted: try again.');
    if (json.ok) {
      setDraft({ id: null, d: {} });
      go({ listing: '' });
    }
  }
  /** "Upload your drawing" for a unit type without a plan: the drawing is the plan (no room diagram). */
  function addPlanDrawing() {
    if (!cur || ro) return;
    const listing = cur.id;
    chooseFiles(DRAWING_FILES, false, async ([file]) => {
      if (!file) return;
      if (file.size > PLAN_MAX_BYTES) return showToast('This drawing is over 10 MB: upload a smaller file.');
      const form = new FormData();
      form.append('file', file);
      setBusy(true);
      const json = await send<PlanAddAnswer>(`/api/crm/listings/${listing}/plans/add`, form);
      setBusy(false);
      showToast(json.message ?? 'Not added: try again.');
      if (json.ok) refresh();
    });
  }

  const firstRow = (data.page - 1) * PAGE_SIZE + 1;
  const stats = cur?.stats;
  const created = (id: string, message: string) => {
    showToast(message);
    setDraft({ id: null, d: {} });
    setTab('details');
    setSel({ id, for: data.generatedAt });
    startTransition(() => router.replace(listingsHref({ listing: id }), { scroll: false }));
  };

  return (
    <main className="content" aria-busy={navigating || undefined}>
      <div className="pgh">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">Synced with Units &amp; reservations</span>
          <h1>Website listings</h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Everything a buyer sees on the Properties page: photos, prices, floor plans, filters and badges. Status
            changes from reservations update here automatically.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <a className="btn btn-ghost" href="/properties" target="_blank" rel="noopener">
            View Properties page ↗
          </a>
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => confirmDiscard() && go({ add: true })}
            disabled={!data.perms.create}
          >
            + New listing
          </button>
        </div>
      </div>
      <p role="status" style={{ ...SR, margin: 0 }} data-qa-extra="status">
        {status}
      </p>

      {data.query.add && data.perms.create && (
        <NewListing
          data={data}
          onClose={() => go({ add: false })}
          onCreated={created}
          closeHref={listingsHref({ ...urlQuery(), add: false })}
        />
      )}

      <div className="kv2">
        <div>
          <b>{data.kpis.pub}</b>
          <span>Published on the website</span>
        </div>
        <div>
          <b>{data.kpis.feat}</b>
          <span>Featured on Home</span>
        </div>
        <div>
          <b>{data.kpis.enq === null ? '—' : count(data.kpis.enq)}</b>
          <span>Enquiries this month</span>
        </div>
        <div>
          <b>{count(data.kpis.cmp)}</b>
          <span>Times added to compare</span>
        </div>
        <div>
          <b>{count(data.kpis.saves)}</b>
          <span>Saved by visitors</span>
        </div>
      </div>
      <div className="tabs2" role="tablist" aria-label="Type">
        {data.tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={shown.type === t.key ? 'true' : 'false'}
            className={shown.type === t.key ? 'on' : ''}
            onClick={() => go({ type: t.key, page: 1 })}
          >
            {t.label}
            <span className="n">{t.n}</span>
          </button>
        ))}
      </div>
      <div className="split">
        <section className="l card" style={{ padding: '8px' }} aria-label="Listings">
          {rows.map((l) => (
            <div key={l.id} className={'row' + (l.id === selId ? ' on' : '')}>
              <span className="lrow" style={{ width: '100%' }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                <img className="thb" alt="" {...imgProps(l.img, '56px')} />
                <button
                  type="button"
                  onClick={() => pick(l.id)}
                  aria-label={`Edit ${l.unit} at ${l.proj}`}
                  aria-current={l.id === selId ? 'true' : undefined}
                  style={{
                    background: 'none',
                    border: '0',
                    padding: '0',
                    font: 'inherit',
                    color: 'inherit',
                    textAlign: 'left',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    minWidth: '0',
                  }}
                >
                  <strong
                    style={{ fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {l.title}
                  </strong>
                  <span className="sub">
                    {l.id} · {l.area} · ETB {l.priceTxt}
                  </span>
                </button>
                <span className="hm sub" style={{ lineHeight: '1.5' }}>
                  {count(l.views)} views · {l.saves} saves
                  <br />
                  {l.cmps} compares ·{' '}
                  <strong style={{ color: 'var(--k-F3D48C)' }}>{l.enq === null ? '—' : l.enq} enquiries</strong>
                </span>
                <span className={STATUS_VIEW[l.status].pill}>{STATUS_VIEW[l.status].label}</span>
                <button
                  type="button"
                  className={'star' + (l.featured ? ' on' : '')}
                  onClick={() => void toggle(l, 'featured')}
                  aria-pressed={l.featured ? 'true' : 'false'}
                  aria-label={(l.featured ? 'Remove from' : 'Feature on') + ' Home: ' + l.id}
                  disabled={ro}
                >
                  {STAR}
                </button>
                <button
                  type="button"
                  className={'sw2' + (l.published ? ' on' : '')}
                  onClick={() => void toggle(l, 'published')}
                  aria-pressed={l.published ? 'true' : 'false'}
                  aria-label={(l.published ? 'Unpublish ' : 'Publish ') + l.id}
                  disabled={ro}
                ></button>
              </span>
            </div>
          ))}
          {!rows.length && (
            <span className="sub" style={{ padding: '14px', fontSize: '13px' }} data-qa-extra="empty">
              {data.total === 0 && !data.query.q && data.query.type === 'all'
                ? 'No listings yet: add one with “+ New listing”.'
                : 'No listings match: clear the search or pick another type.'}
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
                padding: '10px 14px',
              }}
              data-qa-extra="pager"
            >
              <span className="sub">
                Showing {count(firstRow)}–{count(firstRow + data.rows.length - 1)} of {count(data.total)} listings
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
          <aside className="r" aria-label="Edit listing">
            <section className="card">
              <div className="ch">
                <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <h2 className="ct" style={{ fontSize: '16px' }}>
                    {title} · {cur.proj}
                  </h2>
                  <span className="sub">
                    {cur.id} · {cur.proj} · last edited {dirty ? 'now (unsaved)' : cur.edited}
                  </span>
                </span>
                <span className={st.pill}>{st.label}</span>
              </div>
              <div className="tabs2" role="tablist" aria-label="Editor">
                {EDITOR_TABS.map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k ? 'true' : 'false'}
                    className={tab === k ? 'on' : ''}
                    onClick={() => pickTab(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'details' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div className="fg">
                    <label className="f" style={{ gridColumn: '1 / -1' }}>
                      Listing title
                      <input
                        type="text"
                        value={title}
                        maxLength={LIMITS.title}
                        readOnly={ro}
                        aria-invalid={problem?.fields.title ? 'true' : undefined}
                        onChange={(e) => setF('title', e.currentTarget.value)}
                      />
                      {fieldError('title')}
                    </label>
                    <label className="f">
                      Type
                      <select value={type} disabled={ro} onChange={(e) => setF('type', e.currentTarget.value)}>
                        {cur.typeOptions.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </label>
                    <label className="f">
                      Area
                      <select value={cur.area} disabled aria-describedby="facts-note">
                        {cur.areaOptions.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </label>
                    <label className="f">
                      Price (ETB millions)
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={priceStr}
                        readOnly={ro}
                        aria-invalid={problem?.fields.price ? 'true' : undefined}
                        onChange={(e) => setF('price', e.currentTarget.value)}
                      />
                      {fieldError('price')}
                    </label>
                    <label className="f">
                      Status
                      <select value={st.value} disabled aria-describedby="facts-note">
                        <option value="av">Available</option>
                        <option value="rs">Reserved</option>
                        <option value="sd">Sold</option>
                      </select>
                    </label>
                    <label className="f">
                      Bedrooms
                      <input
                        type="number"
                        min="0"
                        max="8"
                        value={cur.beds ?? 0}
                        readOnly
                        aria-describedby="facts-note"
                      />
                    </label>
                    <label className="f">
                      Bathrooms
                      <input
                        type="number"
                        min="0"
                        max="8"
                        value={cur.baths ?? 0}
                        readOnly
                        aria-describedby="facts-note"
                      />
                    </label>
                    <label className="f">
                      Size (m²)
                      <input
                        type="number"
                        min="0"
                        value={m2Str}
                        readOnly={ro}
                        aria-invalid={problem?.fields.m2 ? 'true' : undefined}
                        onChange={(e) => setF('m2', e.currentTarget.value)}
                      />
                      {fieldError('m2')}
                    </label>
                    <label className="f">
                      Completion
                      <select value={compl} disabled={ro} onChange={(e) => setF('compl', e.currentTarget.value)}>
                        {cur.complOptions.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                      {fieldError('compl')}
                    </label>
                    <label className="f" style={{ gridColumn: '1 / -1' }}>
                      Description
                      <textarea
                        value={desc}
                        maxLength={LIMITS.description}
                        readOnly={ro}
                        onChange={(e) => setF('desc', e.currentTarget.value)}
                      ></textarea>
                    </label>
                  </div>
                  <span id="facts-note" className="sub" data-qa-extra="facts-note">
                    The status comes from Units &amp; reservations, where reservations and sales change it:{' '}
                    <a href={cur.unitHref}>open unit {cur.unitCode} ↗</a>. Bedrooms, bathrooms and the area come from
                    the unit type and the project (Projects).
                  </span>
                  <div
                    role="group"
                    aria-labelledby="loan-h"
                    data-qa-extra="loan"
                    style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
                  >
                    <div
                      style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <strong id="loan-h" style={{ fontSize: '13.5px' }}>
                          Can be bought with a loan
                        </strong>
                        <span className="sub">
                          The home’s page shows a loan calculator with these terms; visitors can download the schedule
                          (Excel or CSV)
                        </span>
                      </span>
                      <button
                        type="button"
                        className={'sw2' + (loanOn ? ' on' : '')}
                        onClick={() => setF('loanOn', !loanOn)}
                        aria-pressed={loanOn ? 'true' : 'false'}
                        aria-label="Can be bought with a loan"
                        disabled={ro}
                      ></button>
                    </div>
                    <div className="fg">
                      <label className="f">
                        Lowest down payment (%)
                        <input
                          type="number"
                          min={LOAN_LIMITS.minDown[0]}
                          max={LOAN_LIMITS.minDown[1]}
                          step="1"
                          value={loanDown}
                          placeholder="e.g. 30"
                          readOnly={ro}
                          aria-invalid={problem?.fields.loanDown ? 'true' : undefined}
                          onChange={(e) => setF('loanDown', e.currentTarget.value)}
                        />
                        {fieldError('loanDown')}
                      </label>
                      <label className="f">
                        Longest term (years)
                        <input
                          type="number"
                          min={LOAN_LIMITS.years[0]}
                          max={LOAN_LIMITS.years[1]}
                          step="1"
                          value={loanYears}
                          placeholder="e.g. 15"
                          readOnly={ro}
                          aria-invalid={problem?.fields.loanYears ? 'true' : undefined}
                          onChange={(e) => setF('loanYears', e.currentTarget.value)}
                        />
                        {fieldError('loanYears')}
                      </label>
                      <label className="f">
                        Interest a year (%)
                        <input
                          type="number"
                          min={LOAN_LIMITS.rate[0]}
                          max={LOAN_LIMITS.rate[1]}
                          step="0.01"
                          value={loanRate}
                          placeholder="0 = no interest"
                          readOnly={ro}
                          aria-invalid={problem?.fields.loanRate ? 'true' : undefined}
                          onChange={(e) => setF('loanRate', e.currentTarget.value)}
                        />
                        {fieldError('loanRate')}
                      </label>
                    </div>
                  </div>
                  <div className="f">
                    Amenities (become website filters)
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                      {cur.amenOptions.map((a) => {
                        const on = amen.includes(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            className={'cp' + (on ? ' on' : '')}
                            onClick={() => setF('amen', on ? amen.filter((z) => z !== a) : [...amen, a])}
                            aria-pressed={on ? 'true' : 'false'}
                            disabled={ro}
                          >
                            {a}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'photos' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
                    {photos.map((p, i) => (
                      <div
                        key={p.id}
                        className={'ph' + (i === 0 ? ' cv' : '')}
                        draggable={!ro}
                        onDragStart={(e) => {
                          setDragFrom(i);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          if (dragFrom !== null) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragFrom !== null && dragFrom !== i) setPhotos(moved(photos, dragFrom, i));
                          setDragFrom(null);
                        }}
                        onDragEnd={() => setDragFrom(null)}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                        <img
                          alt={p.alt || `Photo ${i + 1}`}
                          {...imgProps(p, '(max-width: 760px) 30vw, 160px')}
                          draggable={false}
                        />
                        {i === 0 && <span className="cb2">Cover</span>}
                        <span className="mv2">
                          <button
                            type="button"
                            onClick={() => moveLeft(i)}
                            aria-label="Move left"
                            disabled={ro || i === 0}
                          >
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              aria-hidden="true"
                            >
                              <path d="M15 6l-6 6 6 6"></path>
                            </svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => makeCover(i)}
                            aria-label="Make cover"
                            disabled={ro || i === 0}
                          >
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"></path>
                            </svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRemoving(p.id)}
                            aria-label={`Remove photo ${i + 1}`}
                            disabled={ro}
                            data-qa-extra="remove-photo"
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
                              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path>
                            </svg>
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                  {removing && photos.some((p) => p.id === removing) && (
                    <div
                      className="modal danger"
                      role="alertdialog"
                      aria-label="Remove photo"
                      data-qa-extra="remove-confirm"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRemoving(null);
                      }}
                    >
                      <strong style={{ fontSize: '14px' }}>
                        Remove photo {photos.findIndex((p) => p.id === removing) + 1} from {cur.id}?
                      </strong>
                      <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                        It leaves the website when you publish the changes. Discard brings it back until then.
                      </span>
                      <div style={ROW}>
                        <button type="button" className="btn btn-ghost" onClick={() => setRemoving(null)} autoFocus>
                          Keep photo
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() => {
                            setPhotos(photos.filter((p) => p.id !== removing));
                            setRemoving(null);
                          }}
                        >
                          Remove photo
                        </button>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    className="empty2"
                    style={{ cursor: 'pointer', font: 'inherit', background: 'none', width: '100%' }}
                    onClick={upload}
                    disabled={ro || uploads.left > 0}
                  >
                    + Upload photos (JPG or WebP, at least 1600 px wide)
                  </button>
                  {(uploads.left > 0 || uploads.failed.length > 0) && (
                    <span role="status" className="sub" data-qa-extra="uploads" style={{ display: 'grid', gap: '4px' }}>
                      {uploads.left > 0 && (
                        <span>
                          Uploading {uploads.left} photo{uploads.left === 1 ? '' : 's'}…
                        </span>
                      )}
                      {uploads.failed.map((f) => (
                        <span key={f} style={ERR}>
                          {f}
                        </span>
                      ))}
                    </span>
                  )}
                  <span className="sub">The first photo is the cover on cards, the map and the comparison table.</span>
                  {photos.length > 0 && (
                    <div data-qa-extra="alt-texts" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <span className="sub">
                        Alt text: what each photo shows, for screen readers and search engines (the property page’s
                        photo labels). Drag the photos, or use Move left and Make cover, to order them.
                      </span>
                      {photos.map((p, i) => (
                        <label className="f" key={p.id}>
                          Photo {i + 1}
                          {i === 0 ? ' · cover' : ''}
                          {p.fresh ? ' · new' : ''}
                          <input
                            type="text"
                            value={p.alt}
                            maxLength={LIMITS.alt}
                            placeholder="e.g. Living room with city view"
                            readOnly={ro}
                            aria-invalid={problem?.fields[`photo:${p.id}`] ? 'true' : undefined}
                            onChange={(e) => setAlt(p.id, e.currentTarget.value)}
                          />
                          {fieldError(`photo:${p.id}`)}
                        </label>
                      ))}
                    </div>
                  )}
                  {fieldError('photos')}
                </div>
              )}

              {tab === 'plans' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <span className="sub">
                    Plans shown on the website for {group?.name ?? cur.proj}. Buyers can switch between them in the
                    quick view.
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {planTabs.map((t, i) => (
                      <button
                        key={t.key}
                        type="button"
                        className={'cp' + (i === pi ? ' on' : '')}
                        onClick={() => {
                          setPlanPick({ id: selId, i });
                          setRooms(null);
                          setPlanFileConfirm(false);
                        }}
                        aria-pressed={i === pi ? 'true' : 'false'}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  {plan && isDrawing(plan.file) ? (
                    <div data-qa-extra="plan-drawing" style={DRAWING_BOX}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- the stored drawing, as the website shows it */}
                      <img
                        src={plan.file.url}
                        alt={'Floor plan drawing: ' + plan.label}
                        loading="lazy"
                        style={DRAWING_IMG}
                      />
                    </div>
                  ) : plan ? (
                    <div className="mplan" role="img" aria-label={'Floor plan: ' + plan.label}>
                      {plan.rooms.map((r, i) => (
                        <span key={i} style={{ gridColumn: r.column, gridRow: r.row }}>
                          {r.name}
                          <em>{r.areaM2} m²</em>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="sub" data-qa-extra="no-plans">
                      No floor plan is shown on the website for this home yet.
                    </span>
                  )}
                  {cur && !cur.hasPlan && !ro && (
                    <div className="modal" role="group" aria-label="Add a floor plan" data-qa-extra="add-plan">
                      <strong style={{ fontSize: '14px' }}>Add this home’s floor plan</strong>
                      <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                        Upload your own drawing and the home’s page shows it as the floor plan: a picture (JPG, PNG or
                        WebP, at least 600 px wide) or an SVG, up to 10 MB.
                      </span>
                      <div style={{ ...ROW, justifyContent: 'flex-start' }}>
                        <button type="button" className="btn btn-gold" onClick={addPlanDrawing} disabled={busy}>
                          Upload your drawing
                        </button>
                      </div>
                      {data.layouts.length > 0 && (
                        <>
                          <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                            No drawing at hand? Start from a ready-made room diagram instead: choose the layout closest
                            to the home, then set your own room names and sizes with “Edit room labels” (the website
                            shows the diagram at once).
                          </span>
                          <label className="f">
                            Layout to start from
                            <select value={layoutId} onChange={(e) => setLayout(e.currentTarget.value)}>
                              {data.layouts.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.name} · {l.rooms} rooms
                                </option>
                              ))}
                            </select>
                          </label>
                          <div style={{ ...ROW, justifyContent: 'flex-start' }}>
                            <button type="button" className="btn btn-ghost" onClick={addPlan} disabled={busy}>
                              Add floor plan
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  <div style={{ display: plan ? 'flex' : 'none', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => replacePlan(PLAN_FILES)}
                      disabled={ro || !plan || busy}
                    >
                      Replace plan (PDF or SVG)
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() =>
                        plan &&
                        setRooms({
                          key: plan.key,
                          list: plan.rooms.map((r) => ({ name: r.name, area: String(r.areaM2) })),
                        })
                      }
                      disabled={ro || !plan}
                      // A plan that is its drawing alone has no rooms to label.
                      {...(plan && !plan.rooms.length ? { style: { display: 'none' } } : {})}
                    >
                      Edit room labels
                    </button>
                  </div>
                  {plan && (
                    <span className="sub" data-qa-extra="plan-file">
                      {isDrawing(plan.file) ? (
                        <>
                          Your drawing (
                          <a href={plan.file.url} target="_blank" rel="noopener">
                            {plan.file.kind === 'image' ? 'picture' : 'SVG'} ·{' '}
                            {Math.max(1, Math.round(plan.file.bytes / 1024))} KB ↗
                          </a>
                          ) is shown on the home’s page in place of the room diagram.{' '}
                        </>
                      ) : plan.file ? (
                        <>
                          Approved plan:{' '}
                          <a href={plan.file.url} target="_blank" rel="noopener">
                            PDF · {Math.max(1, Math.round(plan.file.bytes / 1024))} KB ↗
                          </a>
                          , kept for staff. The website shows the room diagram above.{' '}
                        </>
                      ) : (
                        'No drawing yet: the website shows the room diagram above. '
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={SMALL_BUTTON}
                        onClick={() => replacePlan(DRAWING_FILES)}
                        disabled={ro || busy}
                      >
                        {isDrawing(plan.file) ? 'Replace drawing' : 'Upload your drawing'}
                      </button>
                      {plan.planId.startsWith(OWN_PLAN_PREFIX) && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={SMALL_BUTTON}
                            onClick={() => setPlanRemoveConfirm(true)}
                            disabled={ro || busy}
                          >
                            Remove floor plan
                          </button>
                        </>
                      )}
                      {plan.file && plan.rooms.length > 0 && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={SMALL_BUTTON}
                            onClick={() => setPlanFileConfirm(true)}
                            disabled={ro || busy}
                          >
                            Remove file
                          </button>
                        </>
                      )}
                    </span>
                  )}
                  {planRemoveConfirm && plan && (
                    <div
                      className="modal danger"
                      role="alertdialog"
                      aria-label="Remove floor plan"
                      data-qa-extra="plan-delete"
                    >
                      <strong style={{ fontSize: '14px' }}>Remove the floor plan of {plan.label}?</strong>
                      <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                        Its drawing or room diagram leaves the website for every home of this unit type. You can add
                        another straight after. This is recorded in the audit trail.
                      </span>
                      <div style={ROW}>
                        <button type="button" className="btn btn-ghost" onClick={() => setPlanRemoveConfirm(false)}>
                          Keep it
                        </button>
                        <button type="button" className="btn btn-danger" onClick={removePlanNow} disabled={busy}>
                          Remove floor plan
                        </button>
                      </div>
                    </div>
                  )}
                  {planFileConfirm && plan?.file && (
                    <div
                      className="modal danger"
                      role="alertdialog"
                      aria-label="Remove plan file"
                      data-qa-extra="plan-remove"
                    >
                      <strong style={{ fontSize: '14px' }}>Remove the plan file of {plan.label}?</strong>
                      <span className="sub" style={{ fontSize: '13px', lineHeight: '1.5' }}>
                        The room layout stays on the website. This is recorded in the audit trail.
                      </span>
                      <div style={ROW}>
                        <button type="button" className="btn btn-ghost" onClick={() => setPlanFileConfirm(false)}>
                          Keep it
                        </button>
                        <button type="button" className="btn btn-danger" onClick={removePlanFile} disabled={busy}>
                          Remove file
                        </button>
                      </div>
                    </div>
                  )}
                  {rooms && plan && rooms.key === plan.key && (
                    <div
                      className="modal"
                      role="dialog"
                      aria-label="Edit room labels"
                      data-qa-extra="rooms"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRooms(null);
                      }}
                    >
                      <strong style={{ fontSize: '14px' }}>Room labels · {plan.label}</strong>
                      <span className="sub">
                        The names and areas buyers see on the plan. A plan other unit types share is copied for this one
                        first.
                      </span>
                      {rooms.list.map((r, i) => (
                        <div
                          key={i}
                          style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 110px', gap: '8px' }}
                        >
                          <label className="f">
                            Room {i + 1}
                            <input
                              type="text"
                              value={r.name}
                              maxLength={LIMITS.roomName}
                              onChange={(e) => {
                                const name = e.currentTarget.value;
                                setRooms({ ...rooms, list: rooms.list.map((x, j) => (j === i ? { ...x, name } : x)) });
                              }}
                              aria-invalid={problem?.fields[`room:${i}`] ? 'true' : undefined}
                            />
                            {fieldError(`room:${i}`)}
                          </label>
                          <label className="f">
                            m²
                            <input
                              type="number"
                              min="0"
                              step="0.1"
                              value={r.area}
                              onChange={(e) => {
                                const area = e.currentTarget.value;
                                setRooms({ ...rooms, list: rooms.list.map((x, j) => (j === i ? { ...x, area } : x)) });
                              }}
                            />
                          </label>
                        </div>
                      ))}
                      <div style={ROW}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => {
                            setRooms(null);
                            setProblem(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button type="button" className="btn btn-gold" onClick={saveRooms} disabled={busy}>
                          Save room labels
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'seo' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {VISIBILITY.map(([k, t, line]) => (
                    <div
                      key={k}
                      style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <strong style={{ fontSize: '13.5px' }}>{t}</strong>
                        <span className="sub">{line}</span>
                      </span>
                      <button
                        type="button"
                        className={'sw2' + (vis[k] ? ' on' : '')}
                        onClick={() => setF(k, !vis[k])}
                        aria-pressed={vis[k] ? 'true' : 'false'}
                        aria-label={t}
                        disabled={ro}
                      ></button>
                    </div>
                  ))}
                  <div data-qa-extra="map-place" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <strong style={{ fontSize: '13.5px' }}>Location on the map</strong>
                    <span className="sub">
                      {cur.projectGps
                        ? `On the website’s map at ${cur.projectName}’s location.`
                        : `On the website’s map at the centre of ${cur.area} (approximate) until ${cur.projectName} has its location.`}{' '}
                      <a href={cur.projectHref} style={{ color: 'var(--k-D9AE5F)', fontWeight: 700 }}>
                        Set it in Projects › {cur.projectName} › Overview
                      </a>
                    </span>
                  </div>
                  <label className="f">
                    Page address
                    <input type="text" value={`/properties/${slug}`} readOnly />
                  </label>
                  <div data-qa-extra="seo-fields" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <label className="f">
                      <span>
                        SEO title{' '}
                        <span style={NOTE}>
                          ({seoTitle.length}/{SEO_TITLE_MAX})
                        </span>
                      </span>
                      <input
                        type="text"
                        value={seoTitle}
                        maxLength={SEO_TITLE_MAX}
                        placeholder={listingSeoTitle({ unit: title, area: cur.area, priceText: priceTxt })}
                        readOnly={ro}
                        aria-invalid={problem?.fields.seoTitle ? 'true' : undefined}
                        onChange={(e) => setF('seoTitle', e.currentTarget.value)}
                      />
                      {fieldError('seoTitle')}
                    </label>
                    <label className="f">
                      <span>
                        SEO description{' '}
                        <span style={NOTE}>
                          ({seoDescription.length}/{SEO_DESCRIPTION_MAX})
                        </span>
                      </span>
                      <textarea
                        value={seoDescription}
                        maxLength={SEO_DESCRIPTION_MAX}
                        placeholder={listingSeoDescription({ description: desc })}
                        readOnly={ro}
                        aria-invalid={problem?.fields.seoDescription ? 'true' : undefined}
                        onChange={(e) => setF('seoDescription', e.currentTarget.value)}
                      ></textarea>
                      {fieldError('seoDescription')}
                    </label>
                    <label className="f">
                      Link preview photo (Open Graph)
                      <select value={og} disabled={ro} onChange={(e) => setF('og', e.currentTarget.value)}>
                        <option value="">The cover (photo 1)</option>
                        {photos.map((p, i) => (
                          <option key={p.id} value={p.id}>
                            Photo {i + 1}
                            {p.alt ? `: ${p.alt}` : ''}
                          </option>
                        ))}
                      </select>
                      {fieldError('og')}
                    </label>
                    <span className="sub">
                      Empty fields use the title, area and price, and the description. The page address follows the
                      title and leads to {cur.publicHref}; earlier addresses keep working.
                    </span>
                  </div>
                  <div className="serp2" aria-label="Search result preview">
                    <span className="u">galaxystar.et › properties › {slug}</span>
                    <span className="t">
                      {listingSeoTitle({ seoTitle, unit: title, area: cur.area, priceText: priceTxt })} · {SITE_NAME}
                    </span>
                    <span className="d">{listingSeoDescription({ seoDescription, description: desc })}</span>
                  </div>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  gap: '10px',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  borderTop: '1px solid var(--k-1C2850)',
                  paddingTop: '14px',
                }}
              >
                <span className="sub">
                  {dirty
                    ? 'Unsaved changes · preview updates live'
                    : cur.published
                      ? 'All changes published'
                      : 'All changes saved · not on the website yet'}
                </span>
                <span style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn btn-ghost" onClick={discard} disabled={ro}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-gold" onClick={publish} disabled={ro || busy}>
                    Publish changes
                  </button>
                </span>
              </div>
              {problem && !rooms && (
                <span role="alert" style={ERR} data-qa-extra="error">
                  {problem.text}
                </span>
              )}
              {data.perms.remove && !cur.published && (
                <div
                  data-qa-extra="delete"
                  style={{
                    display: 'flex',
                    gap: '10px',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                  }}
                >
                  {deleting ? (
                    <>
                      <span className="sub" role="alert">
                        Delete {cur.id} for good? This can’t be undone.
                      </span>
                      <span style={{ display: 'flex', gap: '8px' }}>
                        <button type="button" className="btn btn-ghost" onClick={() => setDeleting(false)}>
                          Keep it
                        </button>
                        <button type="button" className="btn btn-gold" onClick={deleteNow} disabled={busy}>
                          Yes, delete it
                        </button>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="sub">
                        Made by mistake? A listing that is not on the website, with no enquiries or visits, can be
                        deleted; its unit stays.
                      </span>
                      <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)} disabled={busy}>
                        Delete listing
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>

            <section className="card" aria-labelledby="pv-h">
              <div className="ch">
                <h2 id="pv-h" className="ct">
                  Website preview
                </h2>
                <div className="seg" role="group" aria-label="Preview theme">
                  {(
                    [
                      ['dark', 'Dark site'],
                      ['light', 'Light site'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={pv === k ? 'on' : ''}
                      onClick={() => setPv(k)}
                      aria-pressed={pv === k ? 'true' : 'false'}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={'prevw' + (pv === 'light' ? ' lt' : '')}>
                <div className="bar">
                  <i></i>
                  <i></i>
                  <i></i>
                  <span>galaxystar.et/properties</span>
                </div>
                <div className="wcard">
                  <div className="wi">
                    {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                    <img alt="" {...imgProps(photos[0], '400px')} />
                    <span className="ws" style={{ color: st.color }}>
                      {st.label}
                    </span>
                  </div>
                  <div className="wb">
                    <span className="wp">ETB {priceTxt}</span>
                    <span style={{ fontSize: '12.5px', opacity: '.75' }}>
                      {bedsText(cur.beds, cur.category)} · {cur.baths ?? 0} bath · {m2Str} m² · {compl}
                    </span>
                    <strong style={{ fontSize: '14px' }}>
                      {title} · {cur.proj}
                    </strong>
                    <span style={{ fontSize: '12px', opacity: '.65' }}>
                      {cur.area}, Addis Ababa · {cur.id}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {stats && (
              <section className="card" aria-labelledby="an-h" data-qa-extra="analytics">
                <div className="ch">
                  <h2 id="an-h" className="ct">
                    Website analytics
                  </h2>
                  <span className="sub">{cur.id} · all time</span>
                </div>
                <div className="kv2">
                  <Figure n={count(stats.views)} label="Views" recent={stats.views30} />
                  <Figure n={count(stats.saves)} label="Saves" recent={stats.saves30} />
                  <Figure n={count(stats.cmps)} label="Added to compare" recent={stats.cmps30} />
                  <Figure n={stats.enq === null ? '—' : count(stats.enq)} label="Enquiries" recent={stats.enq30} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <span className="lbl">Enquiries by source</span>
                  {stats.sources === null ? (
                    <span className="sub">Lead details are outside your role (Properties &amp; projects only).</span>
                  ) : stats.sources.length ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {stats.sources.map((s) => (
                        <span key={s.label} className="cp">
                          {s.label} · {s.n}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="sub">No enquiries about this listing yet.</span>
                  )}
                </div>
                <span className="sub">
                  From the website’s own visit records (no third-party trackers) and the leads about this listing
                  {stats.enq !== null ? ' you can see' : ''}.
                </span>
              </section>
            )}
          </aside>
        )}
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

function Figure({ n, label, recent }: { n: ReactNode; label: string; recent: number | null }) {
  return (
    <div>
      <b>{n}</b>
      <span>
        {label}
        {recent === null ? '' : ` · ${count(recent)} in 30 days`}
      </span>
    </div>
  );
}

// ── "+ New listing": the unit picker (an addition; built from the screen's own classes) ───────────────────────

function NewListing({
  data,
  onClose,
  onCreated,
  closeHref,
}: {
  data: ListingsData;
  onClose: () => void;
  onCreated: (id: string, message: string) => void;
  closeHref: string;
}) {
  const [unit, setUnit] = useState(data.unitChoices[0]?.units[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    if (!unit) return;
    setBusy(true);
    setError('');
    const json = await send<ListingAnswer>('/api/crm/listings', { unit });
    setBusy(false);
    if (!json.ok) return setError(json.message ?? 'Not created: try again.');
    const ok = json as Extract<ListingAnswer, { ok: true }>;
    onCreated(ok.id!, ok.message);
  }
  const total = data.unitChoices.reduce((n, g) => n + g.units.length, 0);
  return (
    <section className="card" aria-labelledby="nl-h" data-qa-extra="new-listing">
      <div className="ch">
        <h2 id="nl-h" className="ct">
          New listing
        </h2>
        <a
          className="btn btn-ghost"
          href={closeHref}
          onClick={(e) => {
            e.preventDefault();
            onClose();
          }}
        >
          Close
        </a>
      </div>
      <span className="sub" style={{ fontSize: '13px' }}>
        A listing shows one unit on the website. Choose a unit that has none yet: the draft stays off the website until
        you publish it, with its title, photos and price.
      </span>
      {total ? (
        <label className="f">
          Unit
          <select value={unit} onChange={(e) => setUnit(e.currentTarget.value)}>
            {data.unitChoices.map((g) => (
              <optgroup key={g.project} label={g.project}>
                {g.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      ) : (
        <span className="sub">Every unit for sale has a listing. Add units in Units &amp; reservations first.</span>
      )}
      {error && (
        <span role="alert" style={ERR}>
          {error}
        </span>
      )}
      <div style={ROW}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-gold" onClick={create} disabled={busy || !unit}>
          Create draft listing
        </button>
      </div>
      <StandaloneHomeForm data={data} onCreated={onCreated} />
    </section>
  );
}

const HOME_TYPES: [string, string][] = [
  ['villa', 'Villa'],
  ['townhouse', 'Townhouse'],
  ['apartment', 'Apartment'],
  ['penthouse', 'Penthouse'],
  ['studio', 'Studio'],
  ['office', 'Office'],
  ['retail', 'Retail'],
];

/**
 * "A stand-alone home" (an addition at the owner's request, 12 Nov 2026): a home that is part of no project, such as a
 * single villa. One step makes the home with a project of its own (kept off the Projects page), its unit and its draft
 * listing (POST /api/crm/listings/standalone); its photos and publishing follow in the editor, as for any listing.
 */
function StandaloneHomeForm({
  data,
  onCreated,
}: {
  data: ListingsData;
  onCreated: (id: string, message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    name: '',
    category: 'villa',
    site: data.sites[0]?.id ?? '',
    bedrooms: '',
    bathrooms: '',
    m2: '',
    price: '',
    ready: 'ready',
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const set = (key: keyof typeof f, value: string) => setF({ ...f, [key]: value });
  const fieldError = (k: string) =>
    problem?.fields[k] ? (
      <span role="alert" style={ERR}>
        {problem.fields[k]}
      </span>
    ) : null;

  async function create() {
    const fields: Record<string, string> = {};
    const num = (v: string, key: string, message: string): number | null => {
      if (!v.trim()) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) fields[key] = message;
      return Number.isFinite(n) ? n : null;
    };
    if (!f.name.trim()) fields.name = 'Give the home a name (for example “Garden villa in Ayat”).';
    if (!f.site) fields.site = 'Choose the site the home is at.';
    const home: StandaloneHome = {
      name: f.name.trim(),
      category: f.category,
      site: f.site,
      bedrooms: num(f.bedrooms, 'bedrooms', 'Enter the number of bedrooms.'),
      bathrooms: num(f.bathrooms, 'bathrooms', 'Enter the number of bathrooms.'),
      m2: num(f.m2, 'm2', 'Enter the size in m².'),
      price: num(f.price, 'price', 'Enter the price in millions of birr (e.g. 21.4).'),
      ready: f.ready === 'ready',
    };
    if (Object.keys(fields).length) return setProblem({ text: Object.values(fields)[0]!, fields });
    setBusy(true);
    setProblem(null);
    const json = await send<ListingAnswer>('/api/crm/listings/standalone', home);
    setBusy(false);
    if (!json.ok) return setProblem({ text: json.message ?? 'Not created: try again.', fields: json.errors ?? {} });
    const ok = json as Extract<ListingAnswer, { ok: true }>;
    onCreated(ok.id!, ok.message);
  }

  return (
    <div
      role="group"
      aria-labelledby="sa-h"
      data-qa="standalone-home"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        borderTop: '1px solid var(--k-1C2850)',
        paddingTop: '14px',
      }}
    >
      <div
        style={{
          display: 'flex',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <strong id="sa-h" style={{ fontSize: '13.5px' }}>
            A stand-alone home
          </strong>
          <span className="sub">
            A home that is part of no project, such as a single villa: it gets its unit and its listing here in one
            step, and is not listed on the Projects page.
          </span>
        </span>
        {!open && (
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
            + Add a stand-alone home
          </button>
        )}
      </div>
      {open && (
        <>
          <div className="fg">
            <label className="f" style={{ gridColumn: '1 / -1' }}>
              Home’s name
              <input
                type="text"
                value={f.name}
                maxLength={160}
                placeholder="e.g. Garden villa in Ayat"
                aria-invalid={problem?.fields.name ? 'true' : undefined}
                onChange={(e) => set('name', e.currentTarget.value)}
              />
              {fieldError('name')}
            </label>
            <label className="f">
              Home type
              <select value={f.category} onChange={(e) => set('category', e.currentTarget.value)}>
                {HOME_TYPES.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="f">
              Site
              <select
                value={f.site}
                aria-invalid={problem?.fields.site ? 'true' : undefined}
                onChange={(e) => set('site', e.currentTarget.value)}
              >
                {!data.sites.length && <option value="">No site yet</option>}
                {data.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {fieldError('site')}
            </label>
            <label className="f">
              Bedrooms
              <input
                type="number"
                min="0"
                max="20"
                value={f.bedrooms}
                onChange={(e) => set('bedrooms', e.currentTarget.value)}
              />
              {fieldError('bedrooms')}
            </label>
            <label className="f">
              Bathrooms
              <input
                type="number"
                min="0"
                max="20"
                value={f.bathrooms}
                onChange={(e) => set('bathrooms', e.currentTarget.value)}
              />
              {fieldError('bathrooms')}
            </label>
            <label className="f">
              Size (m²)
              <input type="number" min="0" value={f.m2} onChange={(e) => set('m2', e.currentTarget.value)} />
              {fieldError('m2')}
            </label>
            <label className="f">
              Price (ETB millions)
              <input
                type="number"
                min="0"
                step="0.1"
                value={f.price}
                onChange={(e) => set('price', e.currentTarget.value)}
              />
              {fieldError('price')}
            </label>
            <label className="f">
              Completion
              <select value={f.ready} onChange={(e) => set('ready', e.currentTarget.value)}>
                <option value="ready">Ready to move</option>
                <option value="building">Under construction</option>
              </select>
            </label>
          </div>
          <span className="sub">
            Sites are managed in <a href="/admin/sites">Sites &amp; locations ↗</a>. The home’s location, sales team and
            payment plan are set afterwards in Projects, where it is listed as a stand-alone home.
          </span>
          {problem && !Object.keys(problem.fields).length && (
            <span role="alert" style={ERR}>
              {problem.text}
            </span>
          )}
          <div style={ROW}>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-gold" onClick={create} disabled={busy}>
              Create stand-alone home
            </button>
          </div>
        </>
      )}
    </div>
  );
}
