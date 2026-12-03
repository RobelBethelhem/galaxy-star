'use client';
// Insights & newsroom (design/CrmContent.dc.html `main.content`): the section tabs (articles, subscribers, media kit
// requests); the article list with its status and category filters; the editor (content, blocks & CTA, SEO with length
// checks, publishing with the workflow, Amharic and monthly-brief switches and the article's figures) with its live
// card preview; the subscribers' topics, newest sign-ups, growth and the monthly brief; the media kit requests, files
// and media contact. Data: src/server/content/screen.ts.
//
// The editor is a draft in this page, as the design's: every edit shows at once in the editor and the card preview,
// "Discard" drops it. "+ New article", "Save draft" / "Save & schedule" / "Publish changes", the photo uploads and the
// subscribers' "Export CSV" go to /api/crm/articles and /api/crm/subscribers (src/server/content/manage.ts), and the
// design's toast shows the server's answer; "Schedule the brief" goes to /api/crm/brief (src/server/content/brief.ts).
// Additions (`data-qa-extra`): a block's "Edit block" button and its text field, the cover upload with its alt text, a
// refusal's status line under the control. The media kit still has no service: its buttons say so in a status line
// (`data-qa-extra="not-saved"`) instead of the design's toasts (CLAUDE.md: no fake toasts).
// docs/qa/crm-content/README.md lists them.
import { getImageProps } from 'next/image';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import {
  ADD_BLOCKS,
  AUTHORS,
  BLOCK_LABELS,
  CATEGORY_FILTERS,
  CONTENT_CATS,
  CONTENT_ST,
  STATUS_FILTERS,
  TITLE_SUFFIX,
  WORKFLOW,
  blockPreview,
  blockText,
  dateText,
  newBlock,
  readMinutesOf,
  slugOf,
  wordCount,
  type ContentArticle,
  type ContentBlock,
  type ContentCat,
  type ContentData,
  type ContentPhoto,
  type ContentSt,
} from '@/lib/crm/content';

type Sec = 'a' | 's' | 'm';
type ETab = 'c' | 'b' | 's' | 'p';
type Draft = Partial<{
  title: string;
  cat: ContentCat;
  author: string;
  excerpt: string;
  img: ContentPhoto | null;
  feat: boolean;
  blocks: ContentBlock[];
  ctaBtn: string;
  ctaTo: string;
  mt: string;
  md: string;
  st: ContentSt;
  date: string;
  time: string;
  am: boolean;
  brief: boolean;
}>;
/** Where a status line shows: under the control that was used. */
type Slot = 'head' | 'editor' | 'subs' | 'brief' | 'requests' | 'kit';
type Notice = { at: Slot; text: string } | null;

const NOT_SAVED = {
  send: 'Not sent: sending the media kit arrives in a later release.',
  replace: 'Not uploaded: replacing media kit files arrives in a later release.',
};

const fmt = (n: number) => n.toLocaleString('en-US');
const orDash = (n: number | null) => (n === null ? '—' : fmt(n));

function imgProps(photo: ContentPhoto | null | undefined, sizes: string) {
  if (!photo?.url) return {};
  const { props } = getImageProps({ src: photo.url, alt: '', fill: true, sizes, quality: 75 });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}

/** What the API answers. */
type Answer = { ok: boolean; message: string; error?: string; [k: string]: unknown };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This article no longer exists.',
  413: 'The file is too large.',
  429: 'Too many requests: wait a moment and try again.',
};
async function send(url: string, body: unknown): Promise<Answer> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      ...(body instanceof FormData
        ? { body }
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
    const json = (await res.json().catch(() => null)) as Answer | null;
    if (json && (json.ok || json.message)) return json;
    return { ok: false, error: 'http', message: ERROR_TEXT[res.status] ?? 'Not saved: try again.' };
  } catch {
    return { ok: false, error: 'network', message: 'No connection: nothing was saved. Try again.' };
  }
}

/** Asks the browser for a file (no element left in the page). */
function chooseFile(accept: string, onFile: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  };
  input.click();
}
const PHOTO_TYPES = 'image/jpeg,image/webp,.jpg,.jpeg,.webp';

/** The draft's fields as the API takes them (only what changed). */
function changesOf(d: Draft): Record<string, unknown> {
  const { img, ...rest } = d;
  return { ...rest, ...(img !== undefined && { cover: img?.id ?? null }) };
}

/** A status line under a control: a refusal's reason, or a control that has no service yet (not in the design). */
function NoticeLine({ notice, at }: { notice: Notice; at: Slot }): ReactNode {
  if (notice?.at !== at) return null;
  return (
    <span
      role="status"
      data-qa-extra="not-saved"
      className="sub"
      style={{ color: 'var(--k-F7C25A)', fontWeight: 700, lineHeight: 1.5 }}
    >
      {notice.text}
    </span>
  );
}

const Pencil = () => (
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
    <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"></path>
  </svg>
);
const ArrowUp = () => (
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
    <path d="M6 15l6-6 6 6"></path>
  </svg>
);
const Cross = () => (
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
    <path d="M6 6l12 12M18 6L6 18"></path>
  </svg>
);

/** The design's media kit files (no table yet: still the design's sample, docs/qa/crm-content/README.md). */
const KIT = [
  ['Logo pack', 'SVG and PNG · dark and light'],
  ['Project photography', '42 approved images'],
  ['Company fact sheet', 'PDF · updated Oct 2026'],
  ['Leadership bios', 'PDF · 6 profiles'],
];

export function ContentView({ data }: { data: ContentData }) {
  const [sec, setSec] = useState<Sec>('a');
  const [st, setSt] = useState<'all' | ContentSt>('all');
  const [catF, setCatF] = useState<'' | ContentCat>('');
  const [sel, setSel] = useState<string | null>(data.selected);
  const [etab, setEtab] = useState<ETab>('c');
  const [draft, setDraftState] = useState<Draft>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [toast, setToastText] = useState('');
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();
  const router = useRouter();
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const ALL = data.articles;
  const a0: ContentArticle | undefined = ALL.find((x) => x.id === sel) ?? ALL[0];
  const say = (at: Slot, text: string) => setNotice({ at, text });
  /** The design's toast, with the server's answer. */
  const showToast = (text: string) => {
    setToastText(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(''), 2600);
  };

  async function newArticle() {
    if (busy) return;
    setBusy(true);
    const json = await send('/api/crm/articles', {});
    setBusy(false);
    if (!json.ok) return say('head', json.message);
    setNotice(null);
    showToast(json.message);
    startTransition(() => {
      setSel(String(json.id));
      setDraftState({});
      setEtab('c');
      setSt('all');
      setCatF('');
      router.refresh();
    });
  }

  async function save() {
    if (!a0 || busy) return;
    setBusy(true);
    const json = await send(`/api/crm/articles/${a0.id}`, { ...changesOf(draft), version: a0.version });
    setBusy(false);
    if (!json.ok) return say('editor', json.message);
    setNotice(null);
    showToast(json.message);
    // The draft stays until the saved article arrives with the refreshed page.
    startTransition(() => {
      setDraftState({});
      router.refresh();
    });
  }

  /** Uploads a photo for the draft (the cover, or an image block's); `alt` is its description. */
  function uploadPhoto(alt: string, done: (photo: ContentPhoto) => void) {
    if (!a0 || busy) return;
    if (!alt.trim())
      return say('editor', 'Describe the photo first (alt text): it is read out to people who can’t see it.');
    const id = a0.id;
    chooseFile(PHOTO_TYPES, async (file) => {
      const form = new FormData();
      form.append('file', file);
      form.append('alt', alt.trim());
      setBusy(true);
      const json = await send(`/api/crm/articles/${id}/photos`, form);
      setBusy(false);
      if (!json.ok) return say('editor', json.message);
      setNotice(null);
      done(json.photo as ContentPhoto);
      showToast(json.message);
    });
  }

  async function scheduleBrief() {
    if (busy) return;
    setBusy(true);
    const json = await send('/api/crm/brief', {});
    setBusy(false);
    if (!json.ok) return say('brief', json.message);
    setNotice(null);
    showToast(json.message);
    startTransition(() => router.refresh());
  }

  async function exportSubs() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/crm/subscribers/csv');
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as Answer | null;
        say('subs', json?.message ?? ERROR_TEXT[res.status] ?? 'Not exported: try again.');
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'subscribers.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const n = Number(res.headers.get('x-row-count') ?? 0);
      setNotice(null);
      showToast(`Exported ${fmt(n)} subscriber${n === 1 ? '' : 's'} to CSV`);
    } catch {
      say('subs', 'No connection: nothing was exported. Try again.');
    } finally {
      setBusy(false);
    }
  }
  const setD = (patch: Draft) => {
    setDraftState((d) => ({ ...d, ...patch }));
    if (notice?.at === 'editor') setNotice(null);
  };

  // Newest first; a new draft without a date at the top.
  const dateKey = (x: ContentArticle) => x.date || '9999';
  const list = ALL.filter((x) => (st === 'all' || x.st === st) && (!catF || x.cat === catF)).sort((a, b) =>
    dateKey(a) < dateKey(b) ? 1 : dateKey(a) > dateKey(b) ? -1 : 0,
  );
  const subsTotal = fmt(data.subs.total);
  const sections: [Sec, string, string | number][] = [
    ['a', 'Articles', ALL.length],
    ['s', 'Subscribers', subsTotal],
    ['m', 'Media kit requests', data.media.length],
  ];

  return (
    <main className="content">
      <div className="pgh">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">Live on the Insights page</span>
          <h1>Insights &amp; newsroom</h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Articles, press releases, the monthly brief and media requests. Every article can carry a call to action
            that links into Properties or Projects with a filter applied.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <a className="btn btn-ghost" href="/insights">
            View Insights page ↗
          </a>
          <button type="button" className="btn btn-gold" onClick={newArticle} aria-busy={busy || undefined}>
            + New article
          </button>
          <NoticeLine notice={notice} at="head" />
        </div>
      </div>
      <div className="tabs2" role="tablist" aria-label="Section">
        {sections.map(([k, label, n]) => (
          <button
            type="button"
            role="tab"
            aria-selected={sec === k}
            className={sec === k ? 'on' : ''}
            onClick={() => setSec(k)}
            key={k}
          >
            {label}
            <span className="n">{n}</span>
          </button>
        ))}
      </div>

      {sec === 'a' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="seg" role="group" aria-label="Status">
              {STATUS_FILTERS.map(([k, label]) => (
                <button type="button" className={st === k ? 'on' : ''} onClick={() => setSt(k)} key={k}>
                  {label + ' ' + ALL.filter((x) => k === 'all' || x.st === k).length}
                </button>
              ))}
            </div>
            <label className="sub" style={{ display: 'flex', gap: '8px', alignItems: 'center', fontWeight: '700' }}>
              Category
              <select className="sel" value={catF} onChange={(ev) => setCatF(ev.target.value as '' | ContentCat)}>
                <option value="">All categories</option>
                {CATEGORY_FILTERS.map(([v, label]) => (
                  <option value={v} key={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="split">
            <section className="l card" style={{ padding: '8px' }} aria-label="Articles">
              {list.map((x) => {
                const on = x.id === a0?.id;
                return (
                  <button
                    type="button"
                    className={'row' + (on ? ' on' : '')}
                    onClick={() => {
                      setSel(x.id);
                      setDraftState({});
                      if (notice?.at === 'editor') setNotice(null);
                    }}
                    aria-pressed={on}
                    key={x.id}
                  >
                    <span className="lrow" style={{ width: '100%' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                      <img className="thb" alt="" {...imgProps(x.img, '56px')} />
                      <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' }}>
                        <strong style={{ fontSize: '14px', lineHeight: '1.35' }}>{x.title}</strong>
                        <span className="sub">
                          {CONTENT_CATS[x.cat]} · {dateText(x.date)} · {x.author}
                        </span>
                      </span>
                      <span className="hm sub" style={{ textAlign: 'right', lineHeight: '1.5' }}>
                        {fmt(x.views)} views
                        <br />
                        <strong style={{ color: 'var(--k-F3D48C)' }}>{orDash(x.leads)} leads</strong>
                      </span>
                      <span className={CONTENT_ST[x.st][1]}>{CONTENT_ST[x.st][0]}</span>
                    </span>
                  </button>
                );
              })}
            </section>
            {a0 && (
              <Editor
                key={a0.id}
                a0={a0}
                draft={draft}
                setD={setD}
                etab={etab}
                setEtab={setEtab}
                data={data}
                notice={notice}
                onDiscard={() => {
                  setDraftState({});
                  setNotice(null);
                }}
                onSave={save}
                onUpload={uploadPhoto}
                busy={busy}
                canEdit={data.perms.edit}
              />
            )}
          </div>
        </div>
      )}

      {sec === 's' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="kv2">
            {data.subs.topics.map((x) => (
              <div key={x.label}>
                <b>{fmt(x.n)}</b>
                <span>{x.label}</span>
              </div>
            ))}
          </div>
          <div className="split">
            <section className="l card">
              <div className="ch">
                <h2 className="ct">Recent subscribers</h2>
                <button type="button" className="btn btn-ghost" onClick={exportSubs} aria-busy={busy || undefined}>
                  Export CSV
                </button>
              </div>
              <NoticeLine notice={notice} at="subs" />
              <div className="tw" style={{ overflowX: 'auto' }}>
                <table className="tbl" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Contact</th>
                      <th>Topics</th>
                      <th>Frequency</th>
                      <th>Signed up on</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.subs.recent.map((r, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{r.c}</strong>
                        </td>
                        <td>{r.t}</td>
                        <td>{r.f}</td>
                        <td>{r.p}</td>
                        <td>{r.d}</td>
                      </tr>
                    ))}
                    {!data.subs.recent.length && (
                      <tr data-qa-extra="empty">
                        <td colSpan={5} className="sub">
                          No subscribers yet: sign-ups from the website&apos;s monthly brief form appear here.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            <aside className="r">
              <section className="card">
                <div className="ch">
                  <h2 className="ct">Growth</h2>
                  <span className="sub">New subscribers per month</span>
                </div>
                <div
                  className="bar2"
                  aria-label={`Subscribers per month, ${monthName(data.subs.growthFrom)} to ${monthName(data.subs.growthTo)}`}
                >
                  {data.subs.growth.map((g) => (
                    <i style={{ height: `${g.h}%` }} title={g.label} key={g.label}></i>
                  ))}
                </div>
                <div className="sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{data.subs.growthFrom}</span>
                  <span>{data.subs.growthTo}</span>
                </div>
              </section>
              <section className="card">
                <div className="ch">
                  <h2 className="ct">Monthly brief · {data.brief.month}</h2>
                  <span className={data.brief.scheduled ? 'cp bl' : 'cp'}>
                    {data.brief.scheduled ? 'Scheduled' : 'Draft'}
                  </span>
                </div>
                <span className="sub" style={{ lineHeight: '1.6' }}>
                  {data.brief.included} articles selected · goes to {subsTotal} subscribers on {data.brief.when}.
                </span>
                <button type="button" className="btn btn-gold" onClick={scheduleBrief} aria-busy={busy || undefined}>
                  Schedule the brief
                </button>
                <NoticeLine notice={notice} at="brief" />
              </section>
            </aside>
          </div>
        </div>
      )}

      {sec === 'm' && (
        <div className="split">
          <section className="l card">
            <div className="ch">
              <h2 className="ct">Media kit requests</h2>
              <span className="sub">From the press room on the Insights page</span>
            </div>
            <NoticeLine notice={notice} at="requests" />
            <div className="tw" style={{ overflowX: 'auto' }}>
              <table className="tbl" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Requester</th>
                    <th>Publication</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>
                      <span className="sr">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.media.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <strong>{m.n}</strong>
                        <br />
                        <span className="sub">{m.e}</span>
                      </td>
                      <td>{m.pub}</td>
                      <td>{m.d}</td>
                      <td>
                        <span className={m.sent ? 'cp ok' : 'cp am'}>{m.sent ? 'Sent' : 'Waiting'}</span>
                      </td>
                      <td>
                        <button type="button" className="btn btn-ghost" onClick={() => say('requests', NOT_SAVED.send)}>
                          {m.sent ? 'Resend' : 'Send kit'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!data.media.length && (
                    <tr data-qa-extra="empty">
                      <td colSpan={5} className="sub">
                        No media kit requests yet: requests from the Insights page&apos;s press room appear here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <aside className="r">
            <section className="card">
              <div className="ch">
                <h2 className="ct">Media kit files</h2>
              </div>
              {KIT.map(([n, d]) => (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 0',
                    borderBottom: '1px solid var(--k-1C2850)',
                  }}
                  key={n}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <strong style={{ fontSize: '13.5px' }}>{n}</strong>
                    <span className="sub">{d}</span>
                  </span>
                  <button type="button" className="btn btn-ghost" onClick={() => say('kit', NOT_SAVED.replace)}>
                    Replace
                  </button>
                </div>
              ))}
              <NoticeLine notice={notice} at="kit" />
              <label className="f">
                Media contact shown on the site
                <input type="text" value={data.mediaContact} readOnly />
              </label>
            </section>
          </aside>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

const MONTHS_LONG: Record<string, string> = {
  Jan: 'January',
  Feb: 'February',
  Mar: 'March',
  Apr: 'April',
  May: 'May',
  Jun: 'June',
  Jul: 'July',
  Aug: 'August',
  Sep: 'September',
  Oct: 'October',
  Nov: 'November',
  Dec: 'December',
};
const monthName = (short: string) => MONTHS_LONG[short] ?? short;

/** The label of a block's text field (an addition: the design's blocks have no editor). */
const BLOCK_HINTS: Record<ContentBlock['kind'], string> = {
  lead: 'Lead paragraph',
  paragraph: 'Paragraph',
  heading: 'Heading',
  quote: 'Quote',
  list: 'List: one item a line',
  key_figures: 'Key figures: one “value | label” a line',
  image: 'Caption: also the photo’s description (alt text)',
  cta: 'Text before the button (its text and link are set below)',
};

function Editor({
  a0,
  draft,
  setD,
  etab,
  setEtab,
  data,
  notice,
  onDiscard,
  onSave,
  onUpload,
  busy,
  canEdit,
}: {
  a0: ContentArticle;
  draft: Draft;
  setD: (patch: Draft) => void;
  etab: ETab;
  setEtab: (t: ETab) => void;
  data: ContentData;
  notice: Notice;
  onDiscard: () => void;
  onSave: () => void;
  onUpload: (alt: string, done: (photo: ContentPhoto) => void) => void;
  busy: boolean;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [coverAlt, setCoverAlt] = useState('');
  const e0 = { ...a0, ...draft };
  const dirty = Object.keys(draft).length > 0;
  // The editor's "Call to action inside the article" is the body's first CTA block.
  const firstCta = e0.blocks.findIndex((b) => b.kind === 'cta');
  const blocks = e0.blocks.map((b, i) => (i === firstCta ? { ...b, button: e0.ctaBtn, href: e0.ctaTo } : b));
  const words = blocks.reduce((n, b) => n + wordCount(blockText(b)), 0);
  const readMin = draft.blocks ? readMinutesOf(null, words) : readMinutesOf(a0.readMinutes, words);
  // A published article keeps its address; a draft's follows its title (the design's derivation).
  const slugShort = a0.slugFixed ? a0.slug : slugOf(e0.title);
  const slug = '/insights/' + slugShort;
  const setBlock = (i: number, patch: Partial<ContentBlock>) =>
    setD({ blocks: e0.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const mt = draft.mt ?? (a0.seoTitle || e0.title) + TITLE_SUFFIX;
  const md = draft.md ?? (a0.seoDescription || e0.excerpt);
  const catLabel = CONTENT_CATS[e0.cat];
  const [stTxt, stCls] = CONTENT_ST[e0.st];
  const dt = dateText(e0.date);
  const saveTxt = e0.st === 'pub' ? 'Publish changes' : e0.st === 'sched' ? 'Save & schedule' : 'Save draft';
  const subsTotal = fmt(data.subs.total);

  // The cover choices: eight of the articles' covers (the design's eight tiles), the article's own among them.
  const own = e0.img;
  const covers = data.covers.slice(0, 8);
  if (own && !covers.some((c) => c.url === own.url)) covers.splice(Math.min(covers.length, 7), 1, own);
  const authors = e0.author && !AUTHORS.includes(e0.author) ? [...AUTHORS, e0.author] : AUTHORS;
  const ctaOptions = data.ctaOptions.some(([v]) => v === e0.ctaTo)
    ? data.ctaOptions
    : [...data.ctaOptions, [e0.ctaTo, e0.ctaTo || 'No call to action'] as [string, string]];
  const setF =
    (k: 'title' | 'cat' | 'author' | 'excerpt' | 'ctaBtn' | 'ctaTo' | 'mt' | 'md' | 'date' | 'time') =>
    (ev: { target: { value: string } }) =>
      setD({ [k]: ev.target.value });
  const tabs: [ETab, string][] = [
    ['c', 'Content'],
    ['b', 'Blocks & CTA'],
    ['s', 'SEO'],
    ['p', 'Publishing'],
  ];

  return (
    <aside className="r" aria-label="Edit article">
      <section className="card">
        <div className="ch">
          <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}>
            <h2 className="ct" style={{ fontSize: '16px', lineHeight: '1.35' }}>
              {e0.title}
            </h2>
            <span className="sub">
              {catLabel} · {words + ' words · ' + blocks.length + ' blocks'}
            </span>
          </span>
          <span className={stCls}>{stTxt}</span>
        </div>
        <div className="tabs2" role="tablist" aria-label="Editor">
          {tabs.map(([k, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={etab === k}
              className={etab === k ? 'on' : ''}
              onClick={() => setEtab(k)}
              key={k}
            >
              {label}
            </button>
          ))}
        </div>
        {etab === 'c' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <label className="f">
              Title
              <input type="text" value={e0.title} onChange={setF('title')} />
            </label>
            <div className="fg">
              <label className="f">
                Category
                <select value={e0.cat} onChange={setF('cat')}>
                  {Object.entries(CONTENT_CATS).map(([v, label]) => (
                    <option value={v} key={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="f">
                Author
                <select value={e0.author} onChange={setF('author')}>
                  {authors.map((au) => (
                    <option key={au}>{au}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="f">
              Excerpt
              <textarea value={e0.excerpt} onChange={setF('excerpt')}></textarea>
            </label>
            <div className="f">
              Cover image
              <div className="covs" style={{ marginTop: '4px' }}>
                {covers.map((c, i) => {
                  const on = c.url === own?.url;
                  return (
                    <button
                      type="button"
                      className={'cov' + (on ? ' on' : '')}
                      onClick={() => setD({ img: c })}
                      aria-pressed={on}
                      aria-label={'Use cover photo ' + (i + 1)}
                      key={c.url}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                      <img alt="" {...imgProps(c, '(max-width: 760px) 25vw, 100px')} />
                    </button>
                  );
                })}
              </div>
            </div>
            {canEdit && (
              <div data-qa-extra="cover-upload" className="fg" style={{ alignItems: 'end' }}>
                <label className="f">
                  New cover photo: description (alt text)
                  <input type="text" value={coverAlt} maxLength={200} onChange={(ev) => setCoverAlt(ev.target.value)} />
                </label>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onUpload(coverAlt, (photo) => setD({ img: photo }))}
                  aria-busy={busy || undefined}
                >
                  Upload cover (JPG or WebP)
                </button>
              </div>
            )}
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <strong style={{ fontSize: '13.5px' }}>Featured on the Insights page</strong>
                <span className="sub">Replaces the current featured report</span>
              </span>
              <button
                type="button"
                className={'sw2' + (e0.feat ? ' on' : '')}
                onClick={() => setD({ feat: !e0.feat })}
                aria-pressed={e0.feat}
                aria-label="Featured"
              ></button>
            </div>
          </div>
        )}
        {etab === 'b' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {blocks.map((b, i) => (
              <Fragment key={i}>
                <div className="blk">
                  <span className="bt">{BLOCK_LABELS[b.kind]}</span>
                  <span className="bx">{blockPreview(blockText(b))}</span>
                  <span className="mv2">
                    {canEdit && (
                      <button
                        type="button"
                        data-qa-extra="edit-block"
                        onClick={() => setEditing(editing === i ? null : i)}
                        aria-label="Edit block"
                        aria-expanded={editing === i}
                      >
                        <Pencil />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (!i) return;
                        const next = e0.blocks.slice();
                        [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                        setEditing(null);
                        setD({ blocks: next });
                      }}
                      aria-label="Move up"
                    >
                      <ArrowUp />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(null);
                        setD({ blocks: e0.blocks.filter((_, j) => j !== i) });
                      }}
                      aria-label="Delete block"
                    >
                      <Cross />
                    </button>
                  </span>
                </div>
                {editing === i && (
                  <div data-qa-extra="block-edit" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <label className="f">
                      {BLOCK_HINTS[b.kind]}
                      <textarea
                        value={b.src}
                        rows={b.kind === 'heading' ? 2 : 6}
                        onChange={(ev) => setBlock(i, { src: ev.target.value })}
                      ></textarea>
                    </label>
                    {b.kind === 'image' && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() =>
                          onUpload(b.src.endsWith('— click to edit') ? '' : b.src, (photo) =>
                            setBlock(i, { mediaId: photo.id }),
                          )
                        }
                        aria-busy={busy || undefined}
                      >
                        {b.mediaId ? 'Replace photo' : 'Upload photo'} (JPG or WebP)
                      </button>
                    )}
                  </div>
                )}
              </Fragment>
            ))}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', paddingTop: '6px' }}>
              <span className="sub" style={{ alignSelf: 'center' }}>
                Add:
              </span>
              {ADD_BLOCKS.map(([label, kind]) => (
                <button
                  type="button"
                  className="cp"
                  onClick={() => {
                    setD({ blocks: e0.blocks.concat([newBlock(kind, { button: e0.ctaBtn, href: e0.ctaTo })]) });
                    setEditing(e0.blocks.length);
                  }}
                  key={label}
                >
                  + {label}
                </button>
              ))}
            </div>
            <div className="note2" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <strong style={{ fontSize: '13px' }}>Call to action inside the article</strong>
              <div className="fg">
                <label className="f">
                  Button text
                  <input type="text" value={e0.ctaBtn} onChange={setF('ctaBtn')} />
                </label>
                <label className="f">
                  Links to
                  <select value={e0.ctaTo} onChange={setF('ctaTo')}>
                    {ctaOptions.map(([v, label]) => (
                      <option value={v} key={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <span className="sub">
                Clicks are tracked: {fmt(a0.ctaClicksMonth)} clicks · {orDash(a0.leadsMonth)} leads this month.
              </span>
            </div>
          </div>
        )}
        {etab === 's' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <label className="f">
              Page address
              <input type="text" value={slug} readOnly />
            </label>
            <label className="f">
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                Search title <span className={'cnt2' + (mt.length > 60 ? ' bad' : '')}>{mt.length} / 60</span>
              </span>
              <input type="text" value={mt} onChange={setF('mt')} />
            </label>
            <label className="f">
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                Search description <span className={'cnt2' + (md.length > 155 ? ' bad' : '')}>{md.length} / 155</span>
              </span>
              <textarea value={md} onChange={setF('md')}></textarea>
            </label>
            <div className="serp2" aria-label="Search result preview">
              <span className="u">galaxystar.et › insights › {slugShort}</span>
              <span className="t">{mt}</span>
              <span className="d">{md}</span>
            </div>
          </div>
        )}
        {etab === 'p' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="f">
              Workflow
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                {WORKFLOW.map(([k, label]) => (
                  <button
                    type="button"
                    className={'cp' + (e0.st === k ? ' on' : '')}
                    onClick={() => setD({ st: k })}
                    aria-pressed={e0.st === k}
                    key={k}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="fg">
              <label className="f">
                Publish date
                <input type="date" value={e0.date} onChange={setF('date')} />
              </label>
              <label className="f">
                Time
                <input type="time" value={e0.time} onChange={setF('time')} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <strong style={{ fontSize: '13.5px' }}>Amharic version</strong>
                <span className="sub">
                  {e0.am
                    ? 'Translation ready · published at /am/'
                    : 'Missing · the English version shows on the Amharic site'}
                </span>
              </span>
              <button
                type="button"
                className={'sw2' + (e0.am ? ' on' : '')}
                onClick={() => setD({ am: !e0.am })}
                aria-pressed={e0.am}
                aria-label="Amharic version ready"
              ></button>
            </div>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <strong style={{ fontSize: '13.5px' }}>Include in the next monthly brief</strong>
                <span className="sub">Goes to {subsTotal} subscribers</span>
              </span>
              <button
                type="button"
                className={'sw2' + (e0.brief ? ' on' : '')}
                onClick={() => setD({ brief: !e0.brief })}
                aria-pressed={e0.brief}
                aria-label="Include in monthly brief"
              ></button>
            </div>
            <div className="kv2">
              <div>
                <b>{fmt(a0.views)}</b>
                <span>Views</span>
              </div>
              <div>
                <b>—</b>
                <span>Avg. read time</span>
              </div>
              <div>
                <b>{fmt(a0.ctaClicks)}</b>
                <span>CTA clicks</span>
              </div>
              <div>
                <b>{orDash(a0.leads)}</b>
                <span>Leads</span>
              </div>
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
          <span className="sub">{dirty ? 'Unsaved changes' : 'Saved'}</span>
          <span style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn btn-ghost" onClick={onDiscard}>
              Discard
            </button>
            <button type="button" className="btn btn-gold" onClick={onSave} aria-busy={busy || undefined}>
              {saveTxt}
            </button>
          </span>
        </div>
        <NoticeLine notice={notice} at="editor" />
      </section>
      <section className="card" aria-labelledby="apv-h">
        <div className="ch">
          <h2 id="apv-h" className="ct">
            Card preview
          </h2>
          <span className="sub">Insights grid</span>
        </div>
        <div className="prevw">
          <div className="bar">
            <i></i>
            <i></i>
            <i></i>
            <span>galaxystar.et/insights</span>
          </div>
          <div className="wcard">
            <div className="wi">
              {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
              <img alt="" {...imgProps(e0.img, '(max-width: 760px) 90vw, 400px')} />
              <span className="ws" style={{ color: '#F3D48C' }}>
                {catLabel}
              </span>
            </div>
            <div className="wb">
              <span style={{ fontSize: '11.5px', fontWeight: '700', opacity: '.6' }}>
                {dt} · {readMin} min read
              </span>
              <strong style={{ fontSize: '15px', lineHeight: '1.35' }}>{e0.title}</strong>
              <span style={{ fontSize: '12.5px', lineHeight: '1.6', opacity: '.75' }}>{e0.excerpt}</span>
            </div>
          </div>
        </div>
      </section>
    </aside>
  );
}
