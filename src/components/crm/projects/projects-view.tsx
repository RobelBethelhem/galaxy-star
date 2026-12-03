'use client';
// Projects' content (design/CrmProjects.dc.html `main.content`), with the design's markup, classes and copy. The server
// page reads MySQL (src/server/projects/screen.ts); this island keeps the design's interactions, each change a call to
// the CRM API (src/server/crm/projects-api.ts) that writes the project, audits it and refreshes the website:
// - the status tabs filter the list, the top bar's search narrows it, a row opens its project: in the URL (`?status=`,
//   `?q=`, `?project=`);
// - the editor's tabs (`?tab=`): Overview (name, status, handover, tagline, description, the three switches), Units &
//   pricing (the unit types' list prices; availability is computed from the units), Payment plan (it must total
//   100%), Construction (the slider, the building graphic, the milestones, "Post a site update" with its photos and
//   follower emails, the updates), Launch list or Waitlist & followers (the website's sign-ups in the user's scope,
//   "Send launch invitation" / "Message waitlist", "Export CSV"); every edit is a draft, previewed live, until "Publish
//   changes" (or "Discard"); a site update is posted at once;
// - the website preview in either site theme; the toast with the server's answer.
// A unit's status is never changed here (Req §6): Units & reservations does. Additions to the design, marked
// `data-qa-extra` (docs/qa/crm-projects/README.md): the facts block (area, type, floors, launch date, the location on
// the website's map with its GPS location, the photos: upload, order, cover, alt text, remove), the
// availability note and "+ Add unit type", the milestone list editor, the update's photos, the list's search, notes and
// message dialog, the preview's site theme, error lines, the screen-reader status.
import { getImageProps } from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type CSSProperties } from 'react';
import { GeoPicker } from '@/components/crm/geo-picker';
import { GPS_HINT, gpsHref, parseGpsPair, validGps, type Gps } from '@/lib/crm/gps';
import { areaCentre } from '@/lib/site/geo';
import {
  EDITOR_TABS,
  LIMITS,
  NEW_TEAM,
  PHOTO_MAX_BYTES,
  PROJECT_TYPE_KEYS,
  STATUS_VIEW,
  TYPE_LABEL,
  VISIBILITY,
  count,
  editorTabLabel,
  floorCells,
  floorsBuilt,
  floorsText,
  handoverText,
  leftText,
  milestoneDot,
  milestoneOfValue,
  planExample,
  previewProgress,
  progressText,
  projectsHref,
  statusOfValue,
  unitsText,
  type EditorTab,
  type GalleryPhoto,
  type MediaPhoto,
  type Milestone,
  type MilestoneValue,
  type Photo,
  type ProjectAnswer,
  type ProjectChanges,
  type ProjectDetail,
  type ProjectStatusKey,
  type ProjectTypeKey,
  type ProjectsData,
  type ProjectsQuery,
  type SiteUpdate,
  type UpdateAnswer,
  type UploadAnswer,
  type VisibilityKey,
} from '@/lib/crm/projects';

type Plan = { p0: number; p1: number; p2: number; n: number };
type Draft = Partial<{
  name: string;
  status: ProjectStatusKey;
  hand: string;
  tag: string;
  desc: string;
  area: string;
  type: ProjectTypeKey;
  floors: string;
  launchDate: string;
  /** The photos in order (the first is the cover), with their alt text. */
  gallery: GalleryPhoto[];
  published: boolean;
  spotlight: boolean;
  menu: boolean;
  /** Unit type ID → its list price in millions, as typed. */
  prices: Record<number, string>;
  plan: Plan;
  prog: number;
  milestones: Milestone[];
  pinLabel: string;
  /** The GPS location as typed. */
  lat: string;
  lng: string;
  /** The sales team's ID ('' = none, NEW_TEAM = a new one for this project). */
  team: string;
  /** The site's ID ('' = none: the area is typed). */
  site: string;
}>;
type Problem = { text: string; fields: Record<string, string> };
type NewType = { label: string; category: string; bedrooms: string; bathrooms: string; m2: string; price: string };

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
const ROW: CSSProperties = { display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' };
const COL: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '12px' };
// A photo tile and its cover badge: Website listings' `.ph` and `.cb2` (screens/listings.css, which this screen doesn't
// load), with the same values; the buttons are crm-ui.css's `.mv2`.
const PHOTO_TILE: CSSProperties = {
  position: 'relative',
  borderRadius: '12px',
  overflow: 'hidden',
  aspectRatio: '4 / 3',
  background: 'var(--k-111A3A)',
  borderWidth: '2px',
  borderStyle: 'solid',
  borderColor: 'transparent',
};
const COVER_BADGE: CSSProperties = {
  position: 'absolute',
  top: '6px',
  left: '6px',
  padding: '3px 7px',
  borderRadius: '999px',
  background: 'var(--k-D9AE5F)',
  color: 'var(--k-0A0F24)',
  font: '800 9.5px Manrope, sans-serif',
  letterSpacing: '.1em',
  textTransform: 'uppercase',
};
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This project no longer exists.',
  413: 'The file is too large.',
  415: 'Send the file as a form upload.',
  429: 'Too many requests: wait a moment and try again.',
};
const CATEGORIES = [
  ['apartment', 'Apartment'],
  ['studio', 'Studio'],
  ['penthouse', 'Penthouse'],
  ['villa', 'Villa'],
  ['townhouse', 'Townhouse'],
  ['office', 'Office'],
  ['retail', 'Retail'],
] as const;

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

/** next/image's optimised src/srcSet for a media file. */
function imgProps(photo: Photo | null | undefined, sizes: string) {
  if (!photo?.url) return {};
  const { props } = getImageProps({ src: photo.url, alt: '', fill: true, sizes, quality: 75 });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}

/** Asks the browser for files (no element left in the page). */
function chooseFiles(multiple: boolean, onFiles: (files: File[]) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/webp,.jpg,.jpeg,.webp';
  input.multiple = multiple;
  input.onchange = () => onFiles([...(input.files ?? [])]);
  input.click();
}

const pctOf = (v: string) => Math.max(0, Number(v) || 0);
const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x!);
  return out;
};
const millionsText = (v: number | null) => (v === null ? '' : String(v));

export function ProjectsView({ data }: { data: ProjectsData }) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const [pendingQuery, setPendingQuery] = useState<Partial<ProjectsQuery> | null>(null);
  const [tab, setTab] = useState<{ v: EditorTab; project: string | null }>({
    v: data.query.tab,
    project: data.selected?.id ?? null,
  });
  const [draft, setDraft] = useState<{ id: string | null; d: Draft; held?: string }>({ id: null, d: {} });
  const [upVal, setUpVal] = useState('');
  const [upPhotos, setUpPhotos] = useState<MediaPhoto[]>([]);
  const [notify, setNotify] = useState(true);
  const [posted, setPosted] = useState<Record<string, SiteUpdate[]>>({});
  const [pv, setPv] = useState<'dark' | 'light'>('dark');
  const [toast, setToastText] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [miles, setMiles] = useState<Milestone[] | null>(null);
  const [newType, setNewType] = useState<NewType | null>(null);
  const [compose, setCompose] = useState<{ subject: string; text: string } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** "Delete project" asks once more before it deletes. */
  const [deleting, setDeleting] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cur: ProjectDetail | null = data.selected;
  const ro = !data.perms.edit;
  // A published draft is held until the server's copy (the next render's data) has it.
  let d: Draft = cur && draft.id === cur.id ? draft.d : {};
  if (draft.held && draft.held !== data.generatedAt) {
    d = {};
    setDraft({ id: null, d: {} });
  }
  const held = !!draft.held && draft.held === data.generatedAt;
  const dirty = !held && Object.keys(d).length > 0;
  // The editor's tab: the URL's when another project opens, else the one picked here.
  let etab = tab.v;
  if ((cur?.id ?? null) !== tab.project) {
    etab = data.query.tab;
    setTab({ v: etab, project: cur?.id ?? null });
  }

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
  const urlQuery = (): ProjectsQuery => ({ ...data.query, project: cur?.slug ?? '', tab: etab });
  const go = (patch: Partial<ProjectsQuery>) => {
    setPendingQuery(patch);
    startTransition(() => router.replace(projectsHref({ ...urlQuery(), ...patch }), { scroll: false }));
  };
  const confirmDiscard = () =>
    !dirty || window.confirm(`Discard your unsaved changes to ${cur?.name ?? 'this project'}?`);
  const resetLocal = () => {
    setDraft({ id: null, d: {} });
    setUpVal('');
    setUpPhotos([]);
    setProblem(null);
    setMiles(null);
    setNewType(null);
    setCompose(null);
    setRemoving(null);
    setDeleting(false);
  };
  const pick = (slug: string) => {
    if (slug === cur?.slug || !confirmDiscard()) return;
    resetLocal();
    go({ project: slug, lq: '' });
  };
  const pickTab = (k: EditorTab) => {
    setTab({ v: k, project: cur?.id ?? null });
    setMiles(null);
    setNewType(null);
    setCompose(null);
    window.history.replaceState(null, '', projectsHref({ ...data.query, project: cur?.slug ?? '', tab: k }));
  };
  const setF = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    if (!cur || ro) return;
    setDraft({ id: cur.id, d: { ...d, [key]: value } });
  };
  /** A typed or pasted GPS number; a pasted pair ("9.0108, 38.7613", a Google Maps link) fills both fields. */
  const gpsInput = (k: 'lat' | 'lng', v: string) => {
    if (!cur || ro) return;
    const pair = parseGpsPair(v);
    if (pair) setDraft({ id: cur.id, d: { ...d, lat: String(pair.lat), lng: String(pair.lng) } });
    else setF(k, v);
  };
  const fieldError = (k: string) =>
    problem?.fields[k] ? (
      <span role="alert" style={ERR} data-qa-extra="error">
        {problem.fields[k]}
      </span>
    ) : null;

  // ── The editor's values: the project, then the draft ──
  const name = d.name ?? cur?.name ?? '';
  const st: ProjectStatusKey = d.status ?? cur?.status ?? 'under_construction';
  const stv = STATUS_VIEW[st];
  const hand = d.hand ?? cur?.hand ?? '';
  const tag = d.tag ?? cur?.tag ?? '';
  const desc = d.desc ?? cur?.desc ?? '';
  // Its site (Sites & locations): the site's name is its area, the site's point its place until it has its own.
  const site = d.site ?? cur?.site ?? '';
  const siteOf = data.siteOptions.find((o) => o.id === site) ?? null;
  const area = siteOf ? siteOf.name : (d.area ?? cur?.area ?? '');
  const typeKey = d.type ?? cur?.typeKey ?? 'apartments';
  const floorsStr = d.floors ?? String(cur?.floors ?? 1);
  const floors = Math.max(0, Math.min(200, Math.floor(Number(floorsStr) || 0)));
  const launchDate = d.launchDate ?? cur?.launchDate ?? '';
  const pinLabel = d.pinLabel ?? cur?.pinLabel ?? '';
  const team = d.team ?? cur?.team ?? '';
  const teamPeople = data.teamOptions.find((o) => o.id === team)?.people ?? '';
  const latStr = d.lat ?? (cur?.gps ? String(cur.gps.lat) : '');
  const lngStr = d.lng ?? (cur?.gps ? String(cur.gps.lng) : '');
  const gpsTyped: Gps | null = latStr.trim() && lngStr.trim() ? { lat: Number(latStr), lng: Number(lngStr) } : null;
  const gpsOk = !!gpsTyped && validGps(gpsTyped);
  const photos = d.gallery ?? cur?.gallery ?? [];
  const cover = d.gallery ? (d.gallery[0] ?? null) : (cur?.gallery[0] ?? cur?.img ?? null);
  const vis: Record<VisibilityKey, boolean> = {
    published: d.published ?? cur?.published ?? false,
    spotlight: d.spotlight ?? cur?.spotlight ?? false,
    menu: d.menu ?? cur?.menu ?? false,
  };
  const units = (cur?.units ?? []).map((u) => {
    const typed = d.prices?.[u.id];
    return {
      ...u,
      priceStr: typed ?? millionsText(u.price),
      priceN: typed !== undefined ? Number(typed) || 0 : u.price,
    };
  });
  const tot = units.reduce((a, u) => a + u.total, 0);
  const av = units.reduce((a, u) => a + u.avail, 0);
  // The website's "From": the lowest list price of a unit type with units available.
  const fromV = units.filter((u) => u.avail > 0 && (u.priceN ?? 0) > 0).map((u) => u.priceN!);
  const from = fromV.length ? Math.min(...fromV) : 0;
  const plan: Plan | null =
    d.plan ?? (cur?.plan ? { p0: cur.plan.p0, p1: cur.plan.p1, p2: cur.plan.p2, n: cur.plan.n } : null);
  const pay = plan ?? { p0: 0, p1: 0, p2: 0, n: 0 };
  const paySum = pay.p0 + pay.p1 + pay.p2;
  const payBad = !!plan && paySum !== 100;
  const exU = units.find((u) => (u.priceN ?? 0) > 0) ?? units[0];
  const prog = d.prog ?? cur?.prog ?? 0;
  const builtF = cur
    ? floorsBuilt(floors, cur.built, cur.prog, prog, d.prog !== undefined || d.floors !== undefined)
    : 0;
  const milestones = d.milestones ?? cur?.milestones ?? [];
  const isLaunch = cur?.status === 'coming_soon';
  const prv = previewProgress(st, prog, cur?.launch ?? null);
  const updates = cur
    ? [...(posted[cur.id] ?? []).filter((u) => !cur.updates.some((x) => x.id === u.id)), ...cur.updates]
    : [];
  const list = cur?.list;

  // ── "Publish changes" and "Discard" ──
  const discard = () => {
    setDraft({ id: null, d: {} });
    setProblem(null);
    setMiles(null);
    setRemoving(null);
  };
  async function publish() {
    if (!cur || ro) return;
    if (!dirty) return showToast('Nothing to publish');
    if (payBad) {
      pickTab('plan');
      return showToast('Fix the payment plan: it must total 100%');
    }
    const c: ProjectChanges = {};
    const fields: Record<string, string> = {};
    if (d.name !== undefined) c.name = d.name.trim();
    if (d.status !== undefined) c.status = d.status;
    if (d.hand !== undefined) c.hand = d.hand.trim();
    if (d.tag !== undefined) c.tag = d.tag.trim();
    if (d.desc !== undefined) c.desc = d.desc;
    if (d.site !== undefined) c.site = d.site;
    // With a site the area is the site's name (the server sets it); typed by hand only without one.
    if (d.area !== undefined && !site) c.area = d.area.trim();
    if (d.type !== undefined) c.type = d.type;
    if (d.floors !== undefined) {
      if (!(floors >= 1)) fields.floors = 'Enter the number of floors.';
      else c.floors = floors;
    }
    if (d.launchDate !== undefined) c.launchDate = d.launchDate;
    if (d.pinLabel !== undefined) c.pinLabel = d.pinLabel.trim();
    if (d.team !== undefined) c.team = d.team;
    if (d.lat !== undefined || d.lng !== undefined) {
      if (!latStr.trim() && !lngStr.trim()) c.gps = null;
      else if (!gpsTyped || !validGps(gpsTyped)) fields.gps = GPS_HINT;
      else c.gps = gpsTyped;
    }
    if (d.gallery) {
      c.gallery = d.gallery.map((p) => ({ id: p.id, alt: p.alt.trim() }));
      for (const p of d.gallery) if (!p.alt.trim()) fields[`photo:${p.id}`] = 'Describe this photo (alt text).';
    }
    for (const [k] of VISIBILITY) if (d[k] !== undefined) c[k] = d[k];
    if (d.prices) {
      c.prices = [];
      for (const [id, v] of Object.entries(d.prices)) {
        const n = Number(v);
        if (!v.trim() || !Number.isFinite(n) || n <= 0) fields[`price:${id}`] = 'Enter the price in millions of birr.';
        else c.prices.push({ id: Number(id), price: n });
      }
    }
    if (d.plan) c.plan = d.plan;
    if (d.prog !== undefined || d.floors !== undefined) {
      c.prog = prog;
      c.built = builtF;
    }
    if (d.milestones) {
      c.milestones = d.milestones.map((m) => ({
        id: m.id,
        label: m.label.trim(),
        status: milestoneOfValue(m.status),
        date: m.date.trim(),
      }));
      d.milestones.forEach((m, i) => {
        if (!m.label.trim()) fields[`milestone:${i}`] = 'Give the milestone a name.';
      });
    }
    if (Object.keys(fields).length) {
      const text = Object.keys(fields).some((k) => k.startsWith('photo:'))
        ? 'Every photo needs alt text: describe what it shows (Overview, Photos).'
        : Object.values(fields)[0]!;
      if (text.startsWith('Every photo') && etab !== 'overview') pickTab('overview');
      setProblem({ text, fields });
      setStatus(text);
      return;
    }
    setBusy(true);
    setProblem(null);
    const json = await send<ProjectAnswer>(`/api/crm/projects/${cur.id}`, c);
    setBusy(false);
    if (!json.ok) {
      if (json.errors?.plan) pickTab('plan');
      else if (Object.keys(json.errors ?? {}).some((k) => k === 'photos' || k.startsWith('photo:')))
        pickTab('overview');
      setProblem({ text: json.message ?? 'Not saved: try again.', fields: json.errors ?? {} });
      showToast(json.message ?? 'Not saved: try again.');
      return;
    }
    setDraft({ id: cur.id, d, held: data.generatedAt });
    showToast(json.message ?? '');
    // A draft takes its page address from its name when it first goes on the website: the editor follows it.
    const slug = (json as Extract<ProjectAnswer, { ok: true }>).slug;
    if (slug && slug !== cur.slug) go({ project: slug });
    else refresh();
  }

  // ── Photos (the cover; a site update's) ──
  function uploadPhotos(multiple: boolean, done: (photos: MediaPhoto[]) => void) {
    if (!cur || ro) return;
    const project = cur.id;
    chooseFiles(multiple, async (files) => {
      if (!files.length) return;
      const added: MediaPhoto[] = [];
      const failed: string[] = [];
      for (const [i, file] of files.entries()) {
        setUploading(`Uploading ${files.length === 1 ? 'the photo' : `photo ${i + 1} of ${files.length}`}…`);
        if (file.size > PHOTO_MAX_BYTES) {
          failed.push(`${file.name}: this photo is over 40 MB.`);
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        const json = await send<UploadAnswer>(`/api/crm/projects/${project}/photos`, form);
        if (json.ok) added.push((json as Extract<UploadAnswer, { ok: true }>).photo);
        else failed.push(`${file.name}: ${json.message}`);
      }
      setUploading(failed.length ? failed.join(' · ') : '');
      if (added.length) done(added);
      if (!added.length && failed[0]) showToast(failed[0]);
    });
  }

  // ── The photos (the first is the cover; saved with "Publish changes") ──
  const setPhotos = (list: GalleryPhoto[]) => setF('gallery', list);
  const moveLeft = (i: number) => i > 0 && setPhotos(moved(photos, i, i - 1));
  const makeCover = (i: number) => i > 0 && setPhotos(moved(photos, i, 0));
  const setAlt = (id: string, alt: string) => setPhotos(photos.map((p) => (p.id === id ? { ...p, alt } : p)));
  const addPhotos = () => {
    if (!cur) return;
    const project = cur.id;
    const start = photos;
    uploadPhotos(true, (added) => {
      setDraft((prev) => {
        const pd = prev.id === project ? prev.d : {};
        const fresh = added.map((p): GalleryPhoto => ({ ...p, alt: '', fresh: true }));
        return { id: project, d: { ...pd, gallery: [...(pd.gallery ?? start), ...fresh] } };
      });
      showToast(
        `${added.length} photo${added.length === 1 ? '' : 's'} uploaded · add the alt text, then publish the changes`,
      );
    });
  };

  // ── "Post a site update" (posted at once) ──
  async function postUpdate() {
    if (!cur || ro) return;
    const text = upVal.trim();
    if (!text) return showToast('Write the update first');
    setBusy(true);
    const json = await send<UpdateAnswer>(`/api/crm/projects/${cur.id}/updates`, {
      text,
      photos: upPhotos.map((p) => p.id),
      notify,
    });
    setBusy(false);
    if (!json.ok) return showToast(json.message ?? 'Not posted: try again.');
    const ok = json as Extract<UpdateAnswer, { ok: true }>;
    setPosted((all) => ({ ...all, [cur.id]: [ok.update, ...(all[cur.id] ?? [])] }));
    setUpVal('');
    setUpPhotos([]);
    showToast(ok.message);
    refresh();
  }

  // ── The list: "Send launch invitation" / "Message waitlist", "Export CSV" ──
  const openCompose = () => {
    if (!cur || !list) return;
    if (!data.perms.message) return showToast('Messages to a whole list are sent by sales managers and marketing.');
    setCompose(
      isLaunch
        ? {
            subject: `${cur.name}: your launch invitation`,
            text: `You are on the launch list for ${cur.name}${cur.launch ? `, launching ${cur.launch.replace(/^Launch /, '')}` : ''}. As a launch-list member you choose floors and views first and get the early-bird price. Reply to this email or call us to book your launch appointment.`,
          }
        : {
            subject: `${cur.name}: homes available again`,
            text: `You asked to hear about ${cur.name}. Homes are available again: reply to this email or call us to book a viewing.`,
          },
    );
  };
  async function sendMessage() {
    if (!cur || !compose) return;
    setBusy(true);
    const json = await send<Answer & { message: string }>(`/api/crm/projects/${cur.id}/message`, compose);
    setBusy(false);
    if (!json.ok) return showToast(json.message ?? 'Not sent: try again.');
    setCompose(null);
    showToast(json.message ?? '');
    refresh();
  }
  async function exportList() {
    if (!cur) return;
    if (!data.perms.export) return showToast('Exports of the people on a list are outside your role.');
    try {
      const res = await fetch(
        `/api/crm/projects/${cur.id}/list/csv${data.query.lq ? `?lq=${encodeURIComponent(data.query.lq)}` : ''}`,
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { message?: string } | null;
        return showToast(j?.message ?? ERROR_TEXT[res.status] ?? 'Not exported: try again.');
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'list.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Exported to CSV · ${res.headers.get('x-row-count') ?? '0'} rows · logged in audit trail`);
    } catch {
      showToast('No connection: try again.');
    }
  }

  // ── "+ New project", "+ Add unit type" ──
  async function newProject() {
    if (!data.perms.create || !confirmDiscard()) return;
    setBusy(true);
    const json = await send<ProjectAnswer>('/api/crm/projects', {});
    setBusy(false);
    if (!json.ok) return showToast(json.message ?? 'Not created: try again.');
    const slug = (json as Extract<ProjectAnswer, { ok: true }>).slug ?? '';
    resetLocal();
    showToast(json.message ?? '');
    go({ project: slug, tab: 'overview', status: 'all', lq: '' });
  }
  // ── "Delete project": a project that is not on the website and has no units (a draft made by mistake) ──
  async function removeProject() {
    if (!cur || !data.perms.remove) return;
    setBusy(true);
    const json = await send<ProjectAnswer>(`/api/crm/projects/${cur.id}/delete`, {});
    setBusy(false);
    setDeleting(false);
    if (!json.ok) {
      setProblem({ text: json.message ?? 'Not deleted: try again.', fields: {} });
      return showToast(json.message ?? 'Not deleted: try again.');
    }
    resetLocal();
    showToast(json.message ?? '');
    go({ project: '', tab: 'overview', lq: '' });
  }
  async function addType() {
    if (!cur || !newType) return;
    const num = (v: string) => (v.trim() ? Number(v) : null);
    setBusy(true);
    const json = await send<ProjectAnswer>(`/api/crm/projects/${cur.id}/unit-types`, {
      label: newType.label.trim(),
      category: newType.category,
      bedrooms: num(newType.bedrooms),
      bathrooms: num(newType.bathrooms),
      m2: num(newType.m2),
      price: num(newType.price),
    });
    setBusy(false);
    if (!json.ok) {
      setProblem({ text: json.message ?? 'Not saved: try again.', fields: json.errors ?? {} });
      return;
    }
    setNewType(null);
    setProblem(null);
    showToast(json.message ?? '');
    refresh();
  }

  // ── The milestone list editor (a draft like every edit) ──
  const editMiles = (list: Milestone[]) => setMiles(list);
  const moveMile = (i: number, by: number) => {
    if (!miles) return;
    const j = i + by;
    if (j < 0 || j >= miles.length) return;
    const next = miles.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    setMiles(next);
  };
  const setMs = (i: number, part: 'status' | 'date', value: string) =>
    setF(
      'milestones',
      milestones.map((m, k) => (k === i ? { ...m, [part]: part === 'status' ? (value as MilestoneValue) : value } : m)),
    );

  if (!cur) {
    return (
      <main className="content">
        <span className="sub" data-qa-extra="empty">
          No projects yet: add one with “+ New project”.
        </span>
      </main>
    );
  }

  return (
    <main className="content" aria-busy={navigating || undefined}>
      <div className="pgh">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">Live on the Projects page</span>
          <h1>Projects</h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Status, unit availability, payment plans, construction progress and site updates for every development.
            Buyers who follow a project are notified when you post.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <a className="btn btn-ghost" href="/projects" target="_blank" rel="noopener">
            View Projects page ↗
          </a>
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => void newProject()}
            disabled={!data.perms.create || busy}
          >
            + New project
          </button>
        </div>
      </div>
      <p role="status" style={{ ...SR, margin: 0 }} data-qa-extra="status">
        {status}
      </p>
      <div className="kv2">
        <div>
          <b>{data.kpis.uc}</b>
          <span>Under construction</span>
        </div>
        <div>
          <b>{count(data.kpis.avail)}</b>
          <span>Units available across projects</span>
        </div>
        <div>
          <b>{count(data.kpis.launch)}</b>
          <span>On launch lists</span>
        </div>
        <div>
          <b>{count(data.kpis.subs)}</b>
          <span>Following construction updates</span>
        </div>
        <div>
          <b>{data.kpis.onTime}</b>
          <span>Delivered on time (shown on the site)</span>
        </div>
      </div>
      <div className="tabs2" role="tablist" aria-label="Status">
        {data.tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={shown.status === t.key ? 'true' : 'false'}
            className={shown.status === t.key ? 'on' : ''}
            onClick={() => go({ status: t.key })}
          >
            {t.label}
            <span className="n">{t.n}</span>
          </button>
        ))}
      </div>
      <div className="split">
        <section className="l card" style={{ padding: '8px' }} aria-label="Projects">
          {data.rows.map((p) => {
            const on = p.id === cur.id;
            return (
              <button
                key={p.id}
                type="button"
                className={'row' + (on ? ' on' : '')}
                onClick={() => pick(p.slug)}
                aria-pressed={on ? 'true' : 'false'}
              >
                <span className="lrow" style={{ width: '100%' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                  <img className="thb" alt="" {...imgProps(p.img, '56px')} />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' }}>
                    <strong style={{ fontSize: '14px' }}>{p.name}</strong>
                    <span className="sub">
                      {p.standalone ? 'Stand-alone home · ' : p.published ? '' : 'Draft · '}
                      {p.area || 'No area yet'} · {p.type} · {handoverText(p.status, p.hand)}
                    </span>
                  </span>
                  <span className="hm" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <span className="sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{progressText(p.status, p.prog, p.launch)}</span>
                      <span>{leftText(p.status, p.avail, p.total)}</span>
                    </span>
                    <span
                      className={'meter' + (p.prog === 100 ? ' ok' : '')}
                      style={{ '--p': `${p.prog}%` } as CSSProperties}
                    >
                      <i></i>
                    </span>
                  </span>
                  <span className={STATUS_VIEW[p.status].pill}>{STATUS_VIEW[p.status].label}</span>
                </span>
              </button>
            );
          })}
          {!data.rows.length && (
            <span className="sub" style={{ padding: '14px', fontSize: '13px' }} data-qa-extra="empty">
              No projects match: clear the search or pick another status.
            </span>
          )}
        </section>

        <aside className="r" aria-label="Edit project">
          <section className="card">
            <div className="ch">
              <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <h2 className="ct" style={{ fontSize: '16px' }}>
                  {name}
                </h2>
                <span className="sub">
                  {area || 'No area yet'} · {TYPE_LABEL[typeKey]} · {unitsText(st, av, tot)}
                </span>
              </span>
              <span className={stv.pill}>{stv.label}</span>
            </div>
            <div className="tabs2" role="tablist" aria-label="Editor">
              {EDITOR_TABS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={etab === k ? 'true' : 'false'}
                  className={etab === k ? 'on' : ''}
                  onClick={() => pickTab(k)}
                >
                  {editorTabLabel(k, isLaunch)}
                </button>
              ))}
            </div>

            {etab === 'overview' && (
              <>
                <div className="fg">
                  <label className="f" style={{ gridColumn: '1 / -1' }}>
                    Project name
                    <input
                      type="text"
                      value={name}
                      maxLength={LIMITS.name}
                      readOnly={ro}
                      aria-invalid={problem?.fields.name ? 'true' : undefined}
                      onChange={(e) => setF('name', e.currentTarget.value)}
                    />
                    {fieldError('name')}
                  </label>
                  <label className="f">
                    Status
                    <select
                      value={stv.value}
                      disabled={ro}
                      onChange={(e) => setF('status', statusOfValue(e.currentTarget.value) ?? st)}
                    >
                      <option value="uc">Under construction</option>
                      <option value="rd">Ready to move</option>
                      <option value="cs">Coming soon</option>
                      <option value="so">Sold out</option>
                    </select>
                  </label>
                  <label className="f">
                    Handover
                    <input
                      type="text"
                      value={hand}
                      maxLength={LIMITS.handover}
                      readOnly={ro}
                      aria-invalid={problem?.fields.hand ? 'true' : undefined}
                      onChange={(e) => setF('hand', e.currentTarget.value)}
                    />
                    {fieldError('hand')}
                  </label>
                  <label className="f" style={{ gridColumn: '1 / -1' }}>
                    Tagline
                    <input
                      type="text"
                      value={tag}
                      maxLength={LIMITS.tagline}
                      readOnly={ro}
                      onChange={(e) => setF('tag', e.currentTarget.value)}
                    />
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
                  {VISIBILITY.map(([k, t, line]) => (
                    <div
                      key={k}
                      style={{
                        display: 'flex',
                        gap: '12px',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gridColumn: '1 / -1',
                      }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <strong style={{ fontSize: '13.5px' }}>{t}</strong>
                        <span className="sub">
                          {cur.standalone
                            ? 'A stand-alone home has no project page: it is on the Properties page (Website listings)'
                            : line}
                        </span>
                      </span>
                      <button
                        type="button"
                        className={'sw2' + (vis[k] ? ' on' : '')}
                        onClick={() => setF(k, !vis[k])}
                        aria-pressed={vis[k] ? 'true' : 'false'}
                        aria-label={t}
                        disabled={ro || cur.standalone}
                      ></button>
                    </div>
                  ))}
                </div>
                <div className="fg" data-qa-extra="facts">
                  <label className="f">
                    Site
                    <select
                      value={site}
                      disabled={ro}
                      aria-invalid={problem?.fields.site ? 'true' : undefined}
                      onChange={(e) => setF('site', e.currentTarget.value)}
                    >
                      <option value="">No site: type the area</option>
                      {data.siteOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                    <span className="sub">
                      Where it is: its area on the website and its place on the maps.{' '}
                      <a href="/admin/sites">Sites &amp; locations ↗</a>
                    </span>
                    {fieldError('site')}
                    {siteOf && fieldError('area')}
                  </label>
                  {!siteOf && (
                    <label className="f">
                      Area
                      <input
                        type="text"
                        list="pj-areas"
                        value={area}
                        maxLength={LIMITS.area}
                        readOnly={ro}
                        aria-invalid={problem?.fields.area ? 'true' : undefined}
                        onChange={(e) => setF('area', e.currentTarget.value)}
                      />
                      <datalist id="pj-areas">
                        {data.areaOptions.map((a) => (
                          <option key={a} value={a} />
                        ))}
                      </datalist>
                      {fieldError('area')}
                    </label>
                  )}
                  <label className="f">
                    Type
                    <select
                      value={typeKey}
                      disabled={ro}
                      onChange={(e) => setF('type', e.currentTarget.value as ProjectTypeKey)}
                    >
                      {PROJECT_TYPE_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {TYPE_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="f">
                    Floors
                    <input
                      type="number"
                      min="1"
                      max="200"
                      value={floorsStr}
                      readOnly={ro}
                      aria-invalid={problem?.fields.floors ? 'true' : undefined}
                      onChange={(e) => setF('floors', e.currentTarget.value)}
                    />
                    {fieldError('floors')}
                  </label>
                  <label className="f" style={{ gridColumn: '1 / -1' }}>
                    Sales team
                    <select
                      value={team}
                      disabled={ro}
                      aria-invalid={problem?.fields.team ? 'true' : undefined}
                      onChange={(e) => setF('team', e.currentTarget.value)}
                    >
                      <option value="">No team: its leads wait for a manager to assign them</option>
                      {data.teamOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {`${o.name} (${o.people || 'nobody yet'})`}
                        </option>
                      ))}
                      <option value={NEW_TEAM}>A new team for this project</option>
                    </select>
                    <span className="sub">
                      {team === NEW_TEAM
                        ? 'Publishing makes the team. Then put its people in it: Users, roles & audit › Team.'
                        : team
                          ? teamPeople
                            ? `New enquiries about this project go to ${teamPeople}, in turn (Leads › Routing rules).`
                            : 'Nobody is in this team yet: its leads wait for a manager. Add people in Users, roles & audit › Team.'
                          : 'With a team, new enquiries about this project go to its people in turn (Leads › Routing rules).'}
                    </span>
                    {fieldError('team')}
                  </label>
                  {st === 'coming_soon' && (
                    <label className="f">
                      Launch date
                      <input
                        type="date"
                        value={launchDate}
                        readOnly={ro}
                        onChange={(e) => setF('launchDate', e.currentTarget.value)}
                      />
                    </label>
                  )}
                  <div
                    role="group"
                    aria-labelledby="pj-map-h"
                    data-qa-extra="map-place"
                    style={{ ...COL, gridColumn: '1 / -1' }}
                  >
                    <span id="pj-map-h" className="f">
                      Location on the map
                    </span>
                    <span className="sub">
                      Click the map at the plot, or drag the pin: its place on the website’s maps (Projects, the project
                      page) and its homes’ on the Properties map. Zoom with the mouse wheel or a pinch.
                      {!gpsOk &&
                        area.trim() &&
                        (siteOf
                          ? ` Until it is set, the website shows it at its site, ${siteOf.name} (approximate).`
                          : areaCentre(area)
                            ? ` Until it is set, the website shows it at the centre of ${area.trim()} (approximate).`
                            : ' Until it is set (or it has a site), it is not on the website’s maps.')}
                    </span>
                    <GeoPicker
                      value={gpsOk ? gpsTyped : null}
                      centre={siteOf ? { lat: siteOf.lat, lng: siteOf.lng } : areaCentre(area)}
                      label={pinLabel.trim() || name || 'Project'}
                      others={data.pins
                        .filter((g) => g.id !== cur.id)
                        .map((g) => ({ id: g.id, label: g.label, lat: g.lat, lng: g.lng }))}
                      onPick={(g) => setDraft({ id: cur.id, d: { ...d, lat: String(g.lat), lng: String(g.lng) } })}
                      disabled={ro}
                    />
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: '10px',
                        alignItems: 'end',
                      }}
                    >
                      <label className="f">
                        Name on the map
                        <input
                          type="text"
                          value={pinLabel}
                          placeholder={name}
                          maxLength={LIMITS.pinLabel}
                          readOnly={ro}
                          onChange={(e) => setF('pinLabel', e.currentTarget.value)}
                        />
                      </label>
                      <label className="f">
                        Latitude (GPS)
                        <input
                          type="text"
                          inputMode="decimal"
                          value={latStr}
                          placeholder="9.0108"
                          readOnly={ro}
                          aria-invalid={problem?.fields.gps ? 'true' : undefined}
                          onChange={(e) => gpsInput('lat', e.currentTarget.value)}
                        />
                      </label>
                      <label className="f">
                        Longitude (GPS)
                        <input
                          type="text"
                          inputMode="decimal"
                          value={lngStr}
                          placeholder="38.7613"
                          readOnly={ro}
                          aria-invalid={problem?.fields.gps ? 'true' : undefined}
                          onChange={(e) => gpsInput('lng', e.currentTarget.value)}
                        />
                      </label>
                    </div>
                    {fieldError('gps')}
                    <span className="sub">
                      Or paste the numbers from Google Maps (right-click the place, click the numbers) into Latitude:
                      both fields fill.
                      {gpsOk && (
                        <>
                          {' '}
                          <a
                            href={gpsHref(gpsTyped!)}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: 'var(--k-D9AE5F)', fontWeight: 700 }}
                          >
                            Check on Google Maps
                          </a>
                        </>
                      )}
                    </span>
                    {gpsOk && !ro && (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setDraft({ id: cur.id, d: { ...d, lat: '', lng: '' } })}
                        >
                          Clear the location
                        </button>
                      </div>
                    )}
                  </div>
                  <div
                    role="group"
                    aria-labelledby="pj-photos-h"
                    data-qa-extra="photos"
                    style={{ ...COL, gridColumn: '1 / -1' }}
                  >
                    <span id="pj-photos-h" className="f">
                      Photos ({photos.length})
                    </span>
                    <span className="sub">
                      The first photo is the cover: the Projects page card, the launch spotlight and the top of the
                      project page. All of them are the project page’s gallery, in this order.
                    </span>
                    {photos.length > 0 && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))',
                          gap: '8px',
                        }}
                      >
                        {photos.map((p, i) => (
                          <div
                            key={p.id}
                            className="pj-ph"
                            style={{ ...PHOTO_TILE, ...(i === 0 && { borderColor: 'var(--k-D9AE5F)' }) }}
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
                              loading="lazy"
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                              {...imgProps(p, '160px')}
                              draggable={false}
                            />
                            {i === 0 && <span style={COVER_BADGE}>Cover</span>}
                            <span className="mv2" style={{ position: 'absolute', bottom: '6px', right: '6px' }}>
                              <button
                                type="button"
                                onClick={() => moveLeft(i)}
                                aria-label={`Move photo ${i + 1} left`}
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
                                aria-label={`Make photo ${i + 1} the cover`}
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
                    )}
                    {removing && photos.some((p) => p.id === removing) && (
                      <div
                        className="modal danger"
                        role="alertdialog"
                        aria-label="Remove photo"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setRemoving(null);
                        }}
                      >
                        <strong style={{ fontSize: '14px' }}>
                          Remove photo {photos.findIndex((p) => p.id === removing) + 1} from {cur.name}?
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
                      onClick={addPhotos}
                      disabled={ro || photos.length >= LIMITS.gallery}
                    >
                      + Upload photos (JPG or WebP, at least 1600 px wide)
                    </button>
                    {uploading && (
                      <span role="status" className="sub">
                        {uploading}
                      </span>
                    )}
                    {fieldError('photos')}
                    {fieldError('cover')}
                    {photos.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <span className="sub">
                          Alt text: what each photo shows, for screen readers and search engines (the project page’s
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
                              placeholder="e.g. Tower A at dusk from the park"
                              readOnly={ro}
                              aria-invalid={problem?.fields[`photo:${p.id}`] ? 'true' : undefined}
                              onChange={(e) => setAlt(p.id, e.currentTarget.value)}
                            />
                            {fieldError(`photo:${p.id}`)}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="sub" style={{ gridColumn: '1 / -1' }}>
                    The page: <a href={cur.publicHref}>{cur.publicHref} ↗</a>
                    {cur.published ? '' : ' (hidden until published)'} · last edited {cur.edited}
                  </span>
                </div>
              </>
            )}

            {etab === 'units' && (
              <div>
                <div className="ut2 th">
                  <span>Unit type</span>
                  <span>m²</span>
                  <span>From (ETB M)</span>
                  <span>Total</span>
                  <span>Available</span>
                </div>
                {units.map((u) => (
                  <div key={u.id} className="ut2">
                    <strong>{u.label}</strong>
                    <span>{u.m2 ?? '—'}</span>
                    <label>
                      <span className="sr">Price for {u.label}</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={u.priceStr}
                        readOnly={ro}
                        aria-invalid={problem?.fields[`price:${u.id}`] ? 'true' : undefined}
                        onChange={(e) => setF('prices', { ...(d.prices ?? {}), [u.id]: e.currentTarget.value })}
                      />
                    </label>
                    <span>{u.total}</span>
                    <label>
                      <span className="sr">Available {u.label}</span>
                      <input type="number" min="0" value={u.avail} readOnly aria-describedby="avail-note" />
                    </label>
                  </div>
                ))}
                <div className="sub" style={{ paddingTop: '10px' }}>
                  {av} of {tot} units available · from ETB {from ? `${from.toFixed(1)}M` : '—'}. Website cards show the
                  lowest available price and the units-left count.
                </div>
                <div data-qa-extra="units-extras" style={{ ...COL, paddingTop: '12px' }}>
                  {Object.keys(problem?.fields ?? {}).some((k) => k.startsWith('price:')) && (
                    <span role="alert" style={ERR}>
                      {Object.entries(problem!.fields).find(([k]) => k.startsWith('price:'))?.[1]}
                    </span>
                  )}
                  <span id="avail-note" className="sub">
                    Availability is counted from the units: reservations and sales in{' '}
                    <a href={cur.units[0]?.href ?? '/admin/inventory'}>Units &amp; reservations ↗</a> change it. A new
                    price applies to the unit type’s available units at its list price; units priced on their own in
                    Website listings keep theirs.
                  </span>
                  {newType ? (
                    <div className="modal" role="group" aria-label="Add a unit type">
                      <strong style={{ fontSize: '14px' }}>Add a unit type to {cur.name}</strong>
                      <div className="fg">
                        <label className="f">
                          Name
                          <input
                            type="text"
                            value={newType.label}
                            maxLength={LIMITS.unitTypeLabel}
                            placeholder="e.g. 2 bed"
                            onChange={(e) => setNewType({ ...newType, label: e.currentTarget.value })}
                            autoFocus
                          />
                          {fieldError('label')}
                        </label>
                        <label className="f">
                          Category
                          <select
                            value={newType.category}
                            onChange={(e) => setNewType({ ...newType, category: e.currentTarget.value })}
                          >
                            {CATEGORIES.map(([k, l]) => (
                              <option key={k} value={k}>
                                {l}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="f">
                          Bedrooms
                          <input
                            type="number"
                            min="0"
                            max="20"
                            value={newType.bedrooms}
                            onChange={(e) => setNewType({ ...newType, bedrooms: e.currentTarget.value })}
                          />
                        </label>
                        <label className="f">
                          Bathrooms
                          <input
                            type="number"
                            min="0"
                            max="20"
                            value={newType.bathrooms}
                            onChange={(e) => setNewType({ ...newType, bathrooms: e.currentTarget.value })}
                          />
                        </label>
                        <label className="f">
                          Size (m²)
                          <input
                            type="number"
                            min="0"
                            value={newType.m2}
                            onChange={(e) => setNewType({ ...newType, m2: e.currentTarget.value })}
                          />
                          {fieldError('m2')}
                        </label>
                        <label className="f">
                          List price (ETB M)
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            value={newType.price}
                            onChange={(e) => setNewType({ ...newType, price: e.currentTarget.value })}
                          />
                          {fieldError('price')}
                        </label>
                      </div>
                      {problem && !Object.keys(problem.fields).some((k) => k.startsWith('price:')) && (
                        <span role="alert" style={ERR}>
                          {problem.text}
                        </span>
                      )}
                      <div style={ROW}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => {
                            setNewType(null);
                            setProblem(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button type="button" className="btn btn-gold" onClick={addType} disabled={busy}>
                          Add unit type
                        </button>
                      </div>
                    </div>
                  ) : (
                    <span style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={!data.perms.create}
                        onClick={() =>
                          setNewType({
                            label: '',
                            category: 'apartment',
                            bedrooms: '',
                            bathrooms: '',
                            m2: '',
                            price: '',
                          })
                        }
                      >
                        + Add unit type
                      </button>
                      {data.perms.create && units.length > 0 && (
                        <a className="btn btn-ghost" href={cur.addUnitsHref}>
                          Add units in Units &amp; reservations ↗
                        </a>
                      )}
                    </span>
                  )}
                </div>
              </div>
            )}

            {etab === 'plan' && (
              <div style={COL}>
                <div className="fg">
                  {(
                    [
                      ['p0', 'Down payment %', 0, 100],
                      ['p1', 'During construction %', 0, 100],
                      ['p2', 'On handover %', 0, 100],
                      ['n', 'Installments', 1, 48],
                    ] as const
                  ).map(([k, label, min, max]) => (
                    <label key={k} className="f">
                      {label}
                      <input
                        type="number"
                        min={min}
                        max={max}
                        value={pay[k]}
                        readOnly={ro}
                        onChange={(e) => setF('plan', { ...pay, [k]: pctOf(e.currentTarget.value) })}
                      />
                    </label>
                  ))}
                </div>
                <div className="ppb" aria-hidden="true">
                  <div className="a" style={{ flex: `${pay.p0} 1 0` }}>
                    {pay.p0}% signing
                  </div>
                  <div className="b" style={{ flex: `${pay.p1} 1 0` }}>
                    {pay.p1}% · {pay.n} installments
                  </div>
                  <div className="c" style={{ flex: `${pay.p2} 1 0` }}>
                    {pay.p2}% handover
                  </div>
                </div>
                {payBad && (
                  <span className="sla bad" style={{ alignSelf: 'flex-start' }} role="alert">
                    The three parts add up to {paySum}% — they must total 100% before publishing.
                  </span>
                )}
                <span className="sub">
                  Example on the website ({exU?.label ?? '—'}):{' '}
                  {planExample(exU?.priceN ?? null, pay.p0, pay.p1, pay.p2, pay.n)}
                </span>
              </div>
            )}

            {etab === 'construction' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', gap: '18px', alignItems: 'flex-end' }}>
                  <div className="flr" aria-hidden="true">
                    {floorCells(floors, builtF, st === 'under_construction').map((c, i) => (
                      <i key={i} className={c}></i>
                    ))}
                  </div>
                  <label className="f" style={{ flex: '1' }}>
                    Overall progress · {prog}%
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={prog}
                      disabled={ro}
                      onChange={(e) => setF('prog', Number(e.currentTarget.value))}
                    />
                    <span className="sub" style={{ textTransform: 'none', letterSpacing: '0', fontWeight: '600' }}>
                      {floorsText(st, builtF, floors)}
                    </span>
                  </label>
                </div>
                <div>
                  {milestones.map((m, i) => (
                    <div key={m.id ?? `new-${i}`} className="ms">
                      <span className={milestoneDot(m.status)} aria-hidden="true"></span>
                      <strong>{m.label}</strong>
                      <label>
                        <span className="sr">Status of {m.label}</span>
                        <select
                          value={m.status}
                          disabled={ro}
                          onChange={(e) => setMs(i, 'status', e.currentTarget.value)}
                        >
                          <option value="d">Done</option>
                          <option value="n">In progress</option>
                          <option value="p">Planned</option>
                        </select>
                      </label>
                      <label>
                        <span className="sr">Date of {m.label}</span>
                        <input
                          type="text"
                          value={m.date}
                          maxLength={LIMITS.milestoneDate}
                          readOnly={ro}
                          onChange={(e) => setMs(i, 'date', e.currentTarget.value)}
                        />
                      </label>
                    </div>
                  ))}
                </div>
                <div data-qa-extra="milestones-extras" style={COL}>
                  {miles ? (
                    <div className="modal" role="group" aria-label="Edit the milestone list">
                      <strong style={{ fontSize: '14px' }}>Milestones of {name}</strong>
                      <span className="sub">
                        Rename, reorder, add or remove; mark them done in the list. The project page shows them in this
                        order.
                      </span>
                      {miles.map((m, i) => (
                        <div key={m.id ?? `n${i}`} style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
                          <label className="f" style={{ flex: '1' }}>
                            Milestone {i + 1}
                            <input
                              type="text"
                              value={m.label}
                              maxLength={LIMITS.milestoneLabel}
                              aria-invalid={problem?.fields[`milestone:${i}`] ? 'true' : undefined}
                              onChange={(e) => {
                                const label = e.currentTarget.value;
                                setMiles(miles.map((x, k) => (k === i ? { ...x, label } : x)));
                              }}
                            />
                            {fieldError(`milestone:${i}`)}
                          </label>
                          <button
                            type="button"
                            className="ib"
                            aria-label={`Move ${m.label || `milestone ${i + 1}`} up`}
                            disabled={i === 0}
                            onClick={() => moveMile(i, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="ib"
                            aria-label={`Move ${m.label || `milestone ${i + 1}`} down`}
                            disabled={i === miles.length - 1}
                            onClick={() => moveMile(i, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="ib"
                            aria-label={`Remove ${m.label || `milestone ${i + 1}`}`}
                            onClick={() => setMiles(miles.filter((_, k) => k !== i))}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      <div style={{ ...ROW, justifyContent: 'space-between' }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={miles.length >= LIMITS.milestones}
                          onClick={() => setMiles([...miles, { id: null, label: '', status: 'p', date: '' }])}
                        >
                          + Add milestone
                        </button>
                        <span style={ROW}>
                          <button type="button" className="btn btn-ghost" onClick={() => setMiles(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn-gold"
                            onClick={() => {
                              setF('milestones', miles);
                              setMiles(null);
                            }}
                          >
                            Keep these milestones
                          </button>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <span style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={ro}
                        onClick={() => editMiles(milestones)}
                      >
                        Edit milestone list
                      </button>
                      <span className="sub">
                        {cur.floors !== floors || d.prog !== undefined
                          ? `Floors built follow the slider: ${builtF} of ${floors}.`
                          : 'The slider sets the progress the website shows; the floors built follow it.'}
                      </span>
                    </span>
                  )}
                </div>
                <div
                  className="glowb2"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    padding: '14px',
                    borderRadius: '14px',
                    border: '1px solid rgb(var(--r-217-174-95) / .4)',
                    background: 'rgb(var(--r-217-174-95) / .05)',
                  }}
                >
                  <strong style={{ fontSize: '14px' }}>Post a site update</strong>
                  <label className="f">
                    What changed this month?
                    <textarea
                      value={upVal}
                      maxLength={LIMITS.update}
                      readOnly={ro}
                      onChange={(e) => setUpVal(e.currentTarget.value)}
                      placeholder="e.g. Floor 8 slab poured. Windows arriving on site next week."
                    ></textarea>
                  </label>
                  <div
                    data-qa-extra="update-photos"
                    style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    {upPhotos.map((p, i) => (
                      <span key={p.id} style={{ position: 'relative', display: 'inline-flex' }}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                        <img className="thb" alt={`Update photo ${i + 1}`} {...imgProps(p, '56px')} />
                        <button
                          type="button"
                          className="ib"
                          aria-label={`Remove update photo ${i + 1}`}
                          onClick={() => setUpPhotos(upPhotos.filter((x) => x.id !== p.id))}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={ro || upPhotos.length >= LIMITS.updatePhotos}
                      onClick={() =>
                        uploadPhotos(true, (photos) =>
                          setUpPhotos((now) => [...now, ...photos].slice(0, LIMITS.updatePhotos)),
                        )
                      }
                    >
                      + Add photos
                    </button>
                    <span className="sub">
                      {uploading || `Up to ${LIMITS.updatePhotos} photos, shown with the update`}
                    </span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <button
                        type="button"
                        className={'sw2' + (notify ? ' on' : '')}
                        onClick={() => setNotify(!notify)}
                        aria-pressed={notify ? 'true' : 'false'}
                        aria-label="Notify followers"
                        disabled={ro}
                      ></button>
                      <span className="sub">Send to {cur.followers.total} followers on WhatsApp and email</span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={() => void postUpdate()}
                      disabled={ro || busy}
                    >
                      Post update
                    </button>
                  </div>
                </div>
                <ol className="tl2">
                  {updates.map((u) => (
                    <li key={u.id}>
                      <span className="d">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M5 12l5 5L20 7"></path>
                        </svg>
                      </span>
                      <span className="t">
                        <strong>
                          {u.d}
                          {u.sent ? ` · ${u.sent}` : ''}
                        </strong>
                        <span>{u.t}</span>
                        {u.photos.length > 0 && (
                          <span
                            data-qa-extra="update-photos-list"
                            style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', paddingTop: '4px' }}
                          >
                            {u.photos.map((p, i) => (
                              // eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet
                              <img key={i} className="thb" alt={p.alt} loading="lazy" {...imgProps(p, '56px')} />
                            ))}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {etab === 'list' && list && (
              <div style={COL}>
                <div className="kv2">
                  <div>
                    <b>{count(list.count)}</b>
                    <span>{list.label}</span>
                  </div>
                  <div>
                    <b>{list.week}</b>
                    <span>Joined this week</span>
                  </div>
                  <div>
                    <b>{list.dia}</b>
                    <span>From the diaspora</span>
                  </div>
                </div>
                <div
                  data-qa-extra="list-search"
                  style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <label className="f" style={{ flex: '1', minWidth: '200px' }}>
                    <span className="sr">Search the list</span>
                    <input
                      type="search"
                      defaultValue={data.query.lq}
                      placeholder="Search names, emails, phone numbers, lead IDs"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') go({ lq: e.currentTarget.value.trim() });
                      }}
                    />
                  </label>
                </div>
                <div className="tw" style={{ overflowX: 'auto' }}>
                  <table className="tbl" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Interest</th>
                        <th>Budget</th>
                        <th>Joined</th>
                        <th>Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(list.rows ?? []).map((r) => (
                        <tr key={r.key}>
                          <td>
                            <strong>
                              {r.href ? (
                                <a href={r.href} data-qa-extra="lead-link">
                                  {r.n}
                                </a>
                              ) : (
                                r.n
                              )}
                            </strong>
                            <br />
                            <span className="sub">{r.where || '—'}</span>
                          </td>
                          <td>{r.i}</td>
                          <td>{r.b}</td>
                          <td>{r.d}</td>
                          <td>
                            <span className="cp">{r.s}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <span className="sub" data-qa-extra="list-note">
                  {list.rows === null
                    ? 'The people on this list are leads: your role doesn’t include lead details.'
                    : list.rows.length === 0
                      ? data.query.lq
                        ? 'Nobody on the list matches the search.'
                        : 'Nobody has signed up on the website yet.'
                      : `Showing ${list.rows.length} of ${list.shown} in your view, newest first; the CSV has them all.`}
                  {list.before ? ` ${count(list.before)} sign-ups from before this CRM are counted, not listed.` : ''}
                  {list.lastSent ? ` Last message: ${list.lastSent}.` : ''}
                </span>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-gold" onClick={openCompose} disabled={!data.perms.message}>
                    {isLaunch ? 'Send launch invitation' : 'Message waitlist'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void exportList()}
                    disabled={!data.perms.export}
                  >
                    Export CSV
                  </button>
                </div>
                {compose && (
                  <div
                    className="modal"
                    role="dialog"
                    aria-label={isLaunch ? 'Send launch invitation' : 'Message waitlist'}
                    data-qa-extra="compose"
                  >
                    <strong style={{ fontSize: '14px' }}>
                      {isLaunch ? 'Launch invitation' : 'Message the waitlist'} · {cur.name}
                    </strong>
                    <span className="sub">
                      Emailed to the {count(list.reach.email)} people with an email address
                      {list.reach.phone
                        ? `; ${count(list.reach.phone)} with a phone number only are in the CSV for WhatsApp`
                        : ''}
                      . The project page’s link is added.
                    </span>
                    <label className="f">
                      Subject
                      <input
                        type="text"
                        value={compose.subject}
                        maxLength={LIMITS.messageSubject}
                        onChange={(e) => setCompose({ ...compose, subject: e.currentTarget.value })}
                      />
                    </label>
                    <label className="f">
                      Message
                      <textarea
                        value={compose.text}
                        maxLength={LIMITS.message}
                        onChange={(e) => setCompose({ ...compose, text: e.currentTarget.value })}
                      ></textarea>
                    </label>
                    <div style={ROW}>
                      <button type="button" className="btn btn-ghost" onClick={() => setCompose(null)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-gold"
                        onClick={() => void sendMessage()}
                        disabled={busy || !compose.subject.trim() || !compose.text.trim() || !list.reach.email}
                      >
                        Send to {count(list.reach.email)}
                      </button>
                    </div>
                  </div>
                )}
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
                  : (d.published ?? cur.published)
                    ? 'All changes published'
                    : 'All changes saved · hidden until published'}
              </span>
              <span style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="btn btn-ghost" onClick={discard} disabled={ro}>
                  Discard
                </button>
                <button type="button" className="btn btn-gold" onClick={() => void publish()} disabled={ro || busy}>
                  Publish changes
                </button>
              </span>
            </div>
            {problem && !newType && (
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
                {tot > 0 ? (
                  <span className="sub">
                    {cur.standalone
                      ? 'A stand-alone home’s project is kept with its home.'
                      : `It has ${tot} unit${tot === 1 ? '' : 's'}, so it can’t be deleted. It stays hidden while it is not published.`}
                  </span>
                ) : deleting ? (
                  <>
                    <span className="sub" role="alert">
                      Delete {cur.name} for good? This can’t be undone.
                    </span>
                    <span style={{ display: 'flex', gap: '8px' }}>
                      <button type="button" className="btn btn-ghost" onClick={() => setDeleting(false)}>
                        Keep it
                      </button>
                      <button
                        type="button"
                        className="btn btn-gold"
                        onClick={() => void removeProject()}
                        disabled={busy}
                      >
                        Yes, delete it
                      </button>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="sub">
                      Made by mistake? A project that is not on the website and has no units can be deleted.
                    </span>
                    <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)} disabled={busy}>
                      Delete project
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
              <span className="sub">Projects page card</span>
              <div className="seg" role="group" aria-label="Preview theme" data-qa-extra="preview-theme">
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
                <span>galaxystar.et/projects</span>
              </div>
              <div className="wcard">
                <div className="wi">
                  {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                  <img alt="" {...imgProps(cover, '400px')} />
                  <span className="ws" style={{ color: stv.color }}>
                    {stv.label}
                  </span>
                </div>
                <div className="wb">
                  <strong style={{ fontSize: '16px' }}>{name}</strong>
                  <span style={{ fontSize: '12px', opacity: '.7' }}>{tag}</span>
                  <span
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '12px',
                      fontWeight: '700',
                      opacity: '.8',
                    }}
                  >
                    <span>{prv.label}</span>
                    <span>{prv.value}</span>
                  </span>
                  <span className="meter" style={{ '--p': `${prog}%` } as CSSProperties}>
                    <i></i>
                  </span>
                  <span style={{ display: 'flex', gap: '14px', fontSize: '12px' }}>
                    <span>
                      From <strong style={{ color: '#F3D48C' }}>{from ? `ETB ${from.toFixed(1)}M` : 'Sold out'}</strong>
                    </span>
                    <span>
                      Units left <strong>{st === 'sold_out' ? '0' : `${av} of ${tot}`}</strong>
                    </span>
                    <span>{hand}</span>
                  </span>
                </div>
              </div>
            </div>
          </section>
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
