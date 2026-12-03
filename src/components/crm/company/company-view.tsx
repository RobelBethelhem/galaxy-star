'use client';
// Menu, about & careers (design/CrmCompany.dc.html): the page's content, with the design's markup and interactions.
// - Navigation: the top menu (order, visibility, the selected item's dropdown links and photo card) with its live
//   dropdown preview, and the phone drawer's quick links.
// - About page: the headline figures ("Calculate from Projects"), the timeline years, the leadership names.
// - Careers: the open roles with their applicant counts, the applications in their four stages.
// - Meetings: the website's meeting requests, each its visit on Follow-ups & visits.
// Data: src/server/company/screen.ts. The editors are a draft on this page, as in the design, until "Publish changes"
// (POST /api/crm/company/publish: every part with a draft, src/server/company/manage.ts), which updates the website at
// once; its toast is the API's answer. "Move to …" saves at once (…/applications/<id>/stage). The meetings save through
// their visits: "Confirm" is the visit's status change (POST /api/crm/visits/<id>/status), the advisor select gives the
// visit to another sales person (…/reschedule, same time), "Reschedule" opens the visit on Follow-ups & visits. A
// refusal shows an honest status line (`data-qa-extra="not-saved"`) instead of the design's toast
// (docs/qa/crm-company/README.md "Saving").
import { getImageProps } from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type CSSProperties } from 'react';
import {
  APPLICATION_STAGE_KEYS,
  APPLICATION_STAGE_LABELS,
  COMPANY_TABS,
  OPENS_OPTIONS,
  QUICK_OPTIONS,
  ROLE_ADDED,
  companyHref,
  publishBody,
  type CompanyData,
  type CompanyTab,
  type FigureKey,
  type MeetingView,
  type MenuItemView,
  type RoleView,
  type YearView,
} from '@/lib/crm/company';

const COL: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '16px' };
const ROW_PICK: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  font: 'inherit',
  color: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
};
const AUTO_FIG: CSSProperties = {
  minHeight: '42px',
  display: 'flex',
  alignItems: 'center',
  padding: '0 12px',
  borderRadius: '10px',
  border: '1px dashed var(--k-26326A)',
  color: 'var(--k-EDF0F7)',
  font: '600 14px Manrope, sans-serif',
  letterSpacing: 0,
  textTransform: 'none',
};
const LEADER_ROW: CSSProperties = {
  display: 'flex',
  gap: '12px',
  alignItems: 'center',
  padding: '6px 0',
  borderBottom: '1px solid var(--k-1C2850)',
};
const LEADER_INPUT: CSSProperties = {
  minHeight: '34px',
  padding: '4px 10px',
  borderRadius: '8px',
  border: '1px solid var(--k-26326A)',
  background: 'var(--k-111A3A)',
  color: 'var(--k-EDF0F7)',
  font: '600 13px Manrope, sans-serif',
  width: '100%',
};
/** The photo card's "Change photo" button, over the preview's photo (an approved addition: no layout change). */
const PHOTO_CHIP: CSSProperties = { position: 'absolute', top: '8px', right: '8px', width: '32px', height: '32px' };
const PHOTO_FORM: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' };
/** The honest status line of a control that doesn't save yet (an approved addition). */
const NOTICE: CSSProperties = { margin: 0, color: 'var(--k-F3D48C)', fontWeight: 700 };

type NoticeAt = 'top' | 'apps' | 'meetings' | 'photo';
type MeetPatch = { ok?: boolean; adv?: string };
type Drafts = Parameters<typeof publishBody>[1];

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** A module-level clock read (the React purity lint refuses Date.now() in a component, even in a handler). */
const isPast = (iso: string) => Date.parse(iso) < Date.now();

function imgProps(url: string | null) {
  if (!url) return {};
  const { props } = getImageProps({ src: url, alt: '', fill: true, sizes: '220px', quality: 75 });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}

const ChevronUp = () => (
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
const ChevronDown = () => (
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
    <path d="M6 9l6 6 6-6"></path>
  </svg>
);

export function CompanyView({ data }: { data: CompanyData }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sec, setSec] = useState<CompanyTab>(data.tab);
  // The design's state: drafts of the menu, quick links, figures, years, names and roles (null = the database's).
  const [menuDraft, setMenuDraft] = useState<MenuItemView[] | null>(null);
  const [item, setItem] = useState(0);
  const [quickDraft, setQuickDraft] = useState<Record<string, boolean> | null>(null);
  const [autoDraft, setAutoDraft] = useState<boolean | null>(null);
  const [figDraft, setFigDraft] = useState<Partial<Record<FigureKey, string>>>({});
  const [yr, setYr] = useState(5);
  const [yearsDraft, setYearsDraft] = useState<YearView[] | null>(null);
  const [team, setTeam] = useState<Record<string, string>>({});
  const [rolesDraft, setRolesDraft] = useState<RoleView[] | null>(null);
  const [meets, setMeets] = useState<Record<number, MeetPatch>>({});
  const [moved, setMoved] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoAlt, setPhotoAlt] = useState('');
  // After a publish, the drafts it sent are dropped when the refreshed data arrives (no flash of the old values
  // meanwhile); a draft edited again since then stays. A moved application keeps its stage until the data agrees.
  const [synced, setSynced] = useState(data);
  const [sent, setSent] = useState<Drafts | null>(null);
  if (synced !== data) {
    setSynced(data);
    const stageOf = new Map(data.applications.map((a) => [a.id, a.stage]));
    setMoved(Object.fromEntries(Object.entries(moved).filter(([id, stage]) => stageOf.get(Number(id)) !== stage)));
    if (sent) {
      setSent(null);
      if (menuDraft === sent.menu) setMenuDraft(null);
      if (quickDraft === sent.quick) setQuickDraft(null);
      if (autoDraft === sent.auto) setAutoDraft(null);
      if (figDraft === sent.figures) setFigDraft({});
      if (yearsDraft === sent.years) setYearsDraft(null);
      if (team === sent.team) setTeam({});
      if (rolesDraft === sent.roles) setRolesDraft(null);
    }
  }
  const [notice, setNotice] = useState<{ at: NoticeAt; text: string } | null>(null);
  const [toast, setToastText] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const ro = !data.perms.edit;
  const showToast = (text: string) => {
    setToastText(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(''), 2600);
  };
  const notSaved = (at: NoticeAt, text: string) => setNotice({ at, text });
  const noticeLine = (at: NoticeAt) =>
    notice?.at === at ? (
      <p className="sub" role="status" style={NOTICE} data-qa-extra="not-saved">
        {notice.text}
      </p>
    ) : null;

  const pickSec = (k: CompanyTab) => {
    setSec(k);
    setNotice(null);
    window.history.replaceState(null, '', companyHref(k));
  };

  // ── Navigation ──
  const menu = menuDraft ?? data.menu;
  const mi = Math.max(0, Math.min(item, menu.length - 1));
  const cur = menu[mi];
  const setMenu = (fn: (m: MenuItemView[]) => void) => {
    if (ro) return;
    const m = clone(menu);
    fn(m);
    setMenuDraft(m);
  };
  const quickOn = quickDraft ?? Object.fromEntries(data.quick.map((q) => [q, true]));

  // ── About page ──
  const auto = autoDraft ?? data.figures.auto;
  const years = yearsDraft ?? data.years;
  const yi = Math.max(0, Math.min(yr, years.length - 1));
  const year = years[yi];
  const setYear = (k: keyof YearView) => (ev: { target: { value: string } }) => {
    if (ro) return;
    const a = years.map((y) => ({ ...y }));
    a[yi]![k] = ev.target.value;
    setYearsDraft(a);
  };

  // ── Careers ──
  const roles = rolesDraft ?? data.roles;
  const apps = data.applications.map((a) => (moved[a.id] === undefined ? a : { ...a, stage: moved[a.id]! }));

  // ── Meetings ──
  const meetOf = (m: MeetingView) => {
    const p = meets[m.id] ?? {};
    return { ok: p.ok ?? m.ok, adv: p.adv ?? m.adv };
  };
  const refresh = () => startTransition(() => router.refresh());
  const post = async (url: string, body: unknown) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return ((await res.json().catch(() => null)) ?? { ok: false }) as { ok: boolean; message?: string };
    } catch {
      return { ok: false, message: 'Not saved: the CRM could not be reached. Try again.' };
    }
  };
  const confirmMeeting = async (m: MeetingView) => {
    const { ok } = meetOf(m);
    if (ok) {
      // The time is the visit's: Follow-ups & visits reschedules it (and keeps the advisor free of double bookings).
      if (m.visit) window.location.assign(m.visit.href);
      else notSaved('meetings', 'Not saved: this meeting has no visit on Follow-ups & visits to reschedule.');
      return;
    }
    if (!m.visit) {
      notSaved('meetings', 'Not saved: this meeting has no visit on Follow-ups & visits to confirm.');
      return;
    }
    setBusy(m.id);
    setNotice(null);
    const r = await post(`/api/crm/visits/${m.visit.id}/status`, { status: 'confirmed' });
    setBusy(null);
    if (!r.ok) {
      notSaved('meetings', r.message ? `Not saved: ${r.message}` : 'Not saved: try again.');
      return;
    }
    setMeets((s) => ({ ...s, [m.id]: { ...s[m.id], ok: true } }));
    showToast(r.message ?? 'Confirmed');
    refresh();
  };
  const setAdvisor = async (m: MeetingView, value: string) => {
    if (!value.startsWith('u:') || !m.visit) {
      notSaved(
        'meetings',
        m.visit
          ? 'Not saved: a meeting goes to a sales person; leaving it unassigned arrives in a later release.'
          : 'Not saved: this meeting has no visit on Follow-ups & visits to assign.',
      );
      return;
    }
    const { ok, adv } = meetOf(m);
    if (value === adv) return;
    if (isPast(m.visit.at)) {
      notSaved('meetings', 'Not saved: this meeting’s time has passed; reschedule it in Follow-ups & visits first.');
      return;
    }
    setBusy(m.id);
    setNotice(null);
    const r = await post(`/api/crm/visits/${m.visit.id}/reschedule`, {
      date: m.visit.date,
      time: m.visit.time,
      minutes: m.visit.minutes,
      agent: value,
      confirmed: ok,
    });
    setBusy(null);
    if (!r.ok) {
      notSaved('meetings', r.message ? `Not saved: ${r.message}` : 'Not saved: try again.');
      return;
    }
    setMeets((s) => ({ ...s, [m.id]: { ...s[m.id], adv: value } }));
    showToast(r.message ?? 'Saved');
    refresh();
  };

  const publish = async () => {
    setPublishing(true);
    setNotice(null);
    const drafts: Drafts = {
      menu: menuDraft,
      quick: quickDraft,
      auto: autoDraft,
      figures: figDraft,
      years: yearsDraft,
      team,
      roles: rolesDraft,
    };
    const r = await post('/api/crm/company/publish', publishBody(data, drafts));
    setPublishing(false);
    if (!r.ok) {
      notSaved('top', r.message ? `Not saved: ${r.message}` : 'Not saved: try again.');
      return;
    }
    showToast(r.message ?? 'Saved');
    setSent(drafts);
    refresh();
  };
  /** Uploads the photo card's new photo (media library, alt text required); "Publish changes" puts it in the menu. */
  const uploadPhoto = async () => {
    if (!cur || !photoFile) return;
    const target = cur.id;
    setPublishing(true);
    setNotice(null);
    const form = new FormData();
    form.append('file', photoFile);
    form.append('alt', photoAlt);
    let r: { ok: boolean; message?: string; photo?: { id: string; url: string } };
    try {
      const res = await fetch(`/api/crm/company/menu/${target}/photo`, { method: 'POST', body: form });
      r = ((await res.json().catch(() => null)) ?? { ok: false }) as typeof r;
    } catch {
      r = { ok: false, message: 'the CRM could not be reached. Try again.' };
    }
    setPublishing(false);
    const photo = r.photo;
    if (!r.ok || !photo) {
      notSaved('photo', `Not saved: ${r.message ?? 'try again.'}`);
      return;
    }
    setMenu((a) => {
      const m = a.find((x) => x.id === target);
      if (m) {
        m.img = photo.url;
        m.imageId = photo.id;
      }
    });
    setPhotoOpen(false);
    setPhotoFile(null);
    setPhotoAlt('');
    showToast(r.message ?? 'Photo uploaded');
  };
  const moveApp = async (id: number, name: string, to: number) => {
    setBusy(-id);
    setNotice(null);
    const r = await post(`/api/crm/company/applications/${id}/stage`, { stage: APPLICATION_STAGE_KEYS[to] });
    setBusy(null);
    if (!r.ok) {
      notSaved('apps', r.message ? `Not saved: ${r.message}` : `Not saved: ${name} stays where it was. Try again.`);
      return;
    }
    setMoved((m) => ({ ...m, [id]: to }));
    showToast(r.message ?? `${name} moved to ${APPLICATION_STAGE_LABELS[to]}`);
    refresh();
  };

  const tabCount: Record<CompanyTab, string | number> = {
    n: `${menu.filter((m) => m.vis).length} items`,
    a: `${years.length} years`,
    c: `${apps.length} applicants`,
    m: data.meetings.length,
  };

  return (
    <main className="content" aria-busy={refreshing || undefined}>
      <div className="pgh">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="live">Live on every page</span>
          <h1>Menu, about &amp; careers</h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            The site menu and its dropdowns, the About page, open roles and applications, and meetings booked from the
            website.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <a className="btn btn-ghost" href="/about" target="_blank" rel="noopener">
            View About page ↗
          </a>
          <button type="button" className="btn btn-gold" onClick={() => void publish()} disabled={ro || publishing}>
            Publish changes
          </button>
        </div>
      </div>
      {noticeLine('top')}
      <div className="tabs2" role="tablist" aria-label="Section">
        {COMPANY_TABS.map(([k, , label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={sec === k ? 'true' : 'false'}
            className={sec === k ? 'on' : ''}
            onClick={() => pickSec(k)}
          >
            {label}
            <span className="n">{tabCount[k]}</span>
          </button>
        ))}
      </div>

      {sec === 'n' && (
        <div className="split">
          <section className="l" style={COL}>
            <div className="card">
              <div className="ch">
                <h2 className="ct">Top menu</h2>
                <span className="sub">Order, visibility and dropdowns · same on every page</span>
              </div>
              {menu.map((m, i) => {
                const links = m.cols.reduce((a, c) => a + c.links.length, 0);
                return (
                  <div key={m.id} className={'row' + (i === mi ? ' on' : '')} style={{ cursor: 'default' }}>
                    <span className="mv2">
                      <button
                        type="button"
                        aria-label={`Move ${m.label} left`}
                        disabled={ro}
                        onClick={() => {
                          if (!i) return;
                          setMenu((a) => {
                            [a[i - 1], a[i]] = [a[i]!, a[i - 1]!];
                          });
                          setItem(i - 1);
                        }}
                      >
                        <ChevronUp />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${m.label} right`}
                        disabled={ro}
                        onClick={() => {
                          if (i === menu.length - 1) return;
                          setMenu((a) => {
                            [a[i + 1], a[i]] = [a[i]!, a[i + 1]!];
                          });
                          setItem(i + 1);
                        }}
                      >
                        <ChevronDown />
                      </button>
                    </span>
                    <button type="button" onClick={() => setItem(i)} style={ROW_PICK}>
                      <strong style={{ fontSize: '14px' }}>{m.label}</strong>
                      <span className="sub">
                        {m.kind === 'drop' ? `${links} links in ${m.cols.length} columns + photo card` : 'Single link'}
                      </span>
                    </button>
                    <span className={m.kind === 'drop' ? 'cp g' : 'cp'}>{m.kind === 'drop' ? 'Dropdown' : 'Link'}</span>
                    <button
                      type="button"
                      className={'sw2' + (m.vis ? ' on' : '')}
                      aria-pressed={m.vis ? 'true' : 'false'}
                      aria-label={(m.vis ? 'Hide ' : 'Show ') + m.label}
                      disabled={ro}
                      onClick={() =>
                        setMenu((a) => {
                          a[i]!.vis = !a[i]!.vis;
                        })
                      }
                    ></button>
                  </div>
                );
              })}
            </div>
            <div className="card">
              <div className="ch">
                <h2 className="ct">Phone menu quick links</h2>
                <span className="sub">Shown under the main links in the side drawer</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {QUICK_OPTIONS.map((label) => (
                  <button
                    key={label}
                    type="button"
                    className={'cp' + (quickOn[label] ? ' on' : '')}
                    aria-pressed={quickOn[label] ? 'true' : 'false'}
                    disabled={ro}
                    onClick={() => setQuickDraft({ ...quickOn, [label]: !quickOn[label] })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </section>
          {cur && (
            <aside className="r">
              <section className="card">
                <div className="ch">
                  <h2 className="ct">
                    {cur.label} · {cur.kind === 'drop' ? 'dropdown' : 'link'}
                  </h2>
                </div>
                <label className="f">
                  Menu label
                  <input
                    type="text"
                    value={cur.label}
                    readOnly={ro}
                    onChange={(ev) =>
                      setMenu((a) => {
                        a[mi]!.label = ev.target.value;
                      })
                    }
                  />
                </label>
                {cur.kind === 'drop' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {cur.cols.map((c, ci) => (
                      <div key={ci} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <strong
                          className="sub"
                          style={{ fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase' }}
                        >
                          {c.title}
                        </strong>
                        {c.links.map((l, li) => (
                          <div key={li} className="lk">
                            <label>
                              <span className="sr">Label</span>
                              <input
                                type="text"
                                value={l.label}
                                readOnly={ro}
                                onChange={(ev) =>
                                  setMenu((a) => {
                                    a[mi]!.cols[ci]!.links[li]!.label = ev.target.value;
                                  })
                                }
                              />
                            </label>
                            <label>
                              <span className="sr">Description</span>
                              <input
                                type="text"
                                value={l.sub}
                                readOnly={ro}
                                onChange={(ev) =>
                                  setMenu((a) => {
                                    a[mi]!.cols[ci]!.links[li]!.sub = ev.target.value;
                                  })
                                }
                              />
                            </label>
                            <label>
                              <span className="sr">Opens</span>
                              <select
                                value={l.to}
                                disabled={ro}
                                onChange={(ev) =>
                                  setMenu((a) => {
                                    a[mi]!.cols[ci]!.links[li]!.to = ev.target.value;
                                  })
                                }
                              >
                                {OPENS_OPTIONS.map(([code, label]) => (
                                  <option key={code} value={code}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button
                              type="button"
                              className="ib"
                              aria-label={`Remove ${l.label}`}
                              style={{ width: '32px', height: '32px' }}
                              disabled={ro}
                              onClick={() =>
                                setMenu((a) => {
                                  a[mi]!.cols[ci]!.links.splice(li, 1);
                                })
                              }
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
                                <path d="M6 6l12 12M18 6L6 18"></path>
                              </svg>
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="cp"
                          style={{ alignSelf: 'flex-start', marginTop: '4px' }}
                          disabled={ro}
                          onClick={() =>
                            setMenu((a) => {
                              a[mi]!.cols[ci]!.links.push({
                                label: 'New link',
                                sub: 'Short description',
                                to: 'props|',
                                href: '',
                              });
                            })
                          }
                        >
                          + Add link
                        </button>
                      </div>
                    ))}
                    <div className="fg">
                      <label className="f">
                        Photo card title
                        <input
                          type="text"
                          value={cur.ft}
                          readOnly={ro}
                          onChange={(ev) =>
                            setMenu((a) => {
                              a[mi]!.ft = ev.target.value;
                            })
                          }
                        />
                      </label>
                      <label className="f">
                        Photo card label
                        <input
                          type="text"
                          value={cur.fk}
                          readOnly={ro}
                          onChange={(ev) =>
                            setMenu((a) => {
                              a[mi]!.fk = ev.target.value;
                            })
                          }
                        />
                      </label>
                    </div>
                  </div>
                )}
                {cur.kind !== 'drop' && (
                  <span className="sub">A single link. Turn it into a dropdown to add sub-links and a photo card.</span>
                )}
              </section>
              {cur.kind === 'drop' && (
                <section className="card">
                  <div className="ch">
                    <h2 className="ct">Dropdown preview</h2>
                    <span className="sub">Desktop, on hover</span>
                  </div>
                  <div className="mm">
                    {cur.cols.map((c, ci) => (
                      <div key={ci}>
                        <h6>{c.title}</h6>
                        {c.links.map((l, li) => (
                          <a key={li} href="#preview" onClick={(e) => e.preventDefault()}>
                            {l.label}
                            <small>{l.sub}</small>
                          </a>
                        ))}
                      </div>
                    ))}
                    <div className="mf2">
                      {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                      <img alt="" {...imgProps(cur.img)} />
                      <span>{cur.fk}</span>
                      <b>{cur.ft}</b>
                      {!ro && (
                        <button
                          type="button"
                          className="ib"
                          style={PHOTO_CHIP}
                          data-qa-extra="card-photo"
                          aria-label="Change the photo card’s photo"
                          aria-expanded={photoOpen ? 'true' : 'false'}
                          onClick={() => {
                            setPhotoOpen(!photoOpen);
                            setNotice(null);
                          }}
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
                            <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"></path>
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                  {photoOpen && !ro && (
                    <div style={PHOTO_FORM} data-qa-extra="card-photo-form">
                      <label className="f">
                        New photo · JPG or WebP, at least 1600 px wide
                        <input
                          type="file"
                          accept="image/jpeg,image/webp"
                          onChange={(ev) => setPhotoFile(ev.target.files?.[0] ?? null)}
                        />
                      </label>
                      <label className="f">
                        Alt text (required)
                        <input
                          type="text"
                          value={photoAlt}
                          maxLength={160}
                          placeholder="What the photo shows"
                          onChange={(ev) => setPhotoAlt(ev.target.value)}
                        />
                      </label>
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-gold"
                          disabled={!photoFile || photoAlt.trim().length < 3 || publishing}
                          onClick={() => void uploadPhoto()}
                        >
                          Upload photo
                        </button>
                        <button type="button" className="btn btn-ghost" onClick={() => setPhotoOpen(false)}>
                          Cancel
                        </button>
                      </div>
                      {noticeLine('photo')}
                    </div>
                  )}
                </section>
              )}
            </aside>
          )}
        </div>
      )}

      {sec === 'a' && (
        <div className="split">
          <section className="l" style={COL}>
            <div className="card">
              <div className="ch">
                <h2 className="ct">Headline figures</h2>
                <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                  <span className="sub">Calculate from Projects</span>
                  <button
                    type="button"
                    className={'sw2' + (auto ? ' on' : '')}
                    aria-pressed={auto ? 'true' : 'false'}
                    aria-label="Calculate figures from Projects"
                    disabled={ro}
                    onClick={() => setAutoDraft(!auto)}
                  ></button>
                </span>
              </div>
              <div className="fg">
                {data.figures.list.map((f) => {
                  const calc = auto && f.key !== 'founded';
                  const v = calc ? (f.auto ?? '') : (figDraft[f.key] ?? f.manual);
                  return (
                    <div key={f.key} className="f">
                      {f.label}
                      {calc && <span style={AUTO_FIG}>{v} · auto</span>}
                      {!calc && (
                        <input
                          type="text"
                          value={v}
                          aria-label={f.label}
                          readOnly={ro}
                          onChange={(ev) => setFigDraft({ ...figDraft, [f.key]: ev.target.value })}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              <span className="sub">
                {auto
                  ? 'Projects delivered, homes handed over and on-time handovers update automatically when a project is marked Ready or Sold out.'
                  : 'Manual figures: remember to update them after each handover.'}
              </span>
            </div>
            <div className="card">
              <div className="ch">
                <h2 className="ct">Timeline</h2>
                <button
                  type="button"
                  className="cp"
                  disabled={ro}
                  onClick={() => {
                    setYearsDraft(
                      years.concat([{ y: '2028', s: 'Next', t: 'New milestone', x: 'Describe what happened.' }]),
                    );
                    setYr(years.length);
                  }}
                >
                  + Add year
                </button>
              </div>
              <div className="yr" role="tablist" aria-label="Timeline year">
                {years.map((y, i) => (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={i === yi ? 'true' : 'false'}
                    className={i === yi ? 'on' : ''}
                    onClick={() => setYr(i)}
                  >
                    {y.y}
                  </button>
                ))}
              </div>
              <div className="fg">
                <label className="f">
                  Year
                  <input type="text" value={year?.y ?? ''} readOnly={ro} onChange={setYear('y')} />
                </label>
                <label className="f">
                  Short label
                  <input type="text" value={year?.s ?? ''} readOnly={ro} onChange={setYear('s')} />
                </label>
                <label className="f" style={{ gridColumn: '1 / -1' }}>
                  Title
                  <input type="text" value={year?.t ?? ''} readOnly={ro} onChange={setYear('t')} />
                </label>
                <label className="f" style={{ gridColumn: '1 / -1' }}>
                  Text
                  <textarea value={year?.x ?? ''} readOnly={ro} onChange={setYear('x')}></textarea>
                </label>
              </div>
            </div>
          </section>
          <aside className="r">
            <section className="card">
              <div className="ch">
                <h2 className="ct">Leadership</h2>
                <span className="sub">Names and photos appear when filled</span>
              </div>
              {data.leaders.map((l) => {
                const name = team[l.role] ?? l.name;
                return (
                  <div key={l.role} style={LEADER_ROW}>
                    <span className="mono2" aria-hidden="true">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="8" r="4"></circle>
                        <path d="M4 21v-1a7 7 0 0 1 14 0v1"></path>
                      </svg>
                    </span>
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span className="sub" style={{ fontWeight: 800, color: 'var(--k-F3D48C)' }}>
                        {l.role}
                      </span>
                      <label>
                        <span className="sr">Name for {l.role}</span>
                        <input
                          type="text"
                          value={name}
                          placeholder="[Full name]"
                          style={LEADER_INPUT}
                          readOnly={ro}
                          onChange={(ev) => setTeam({ ...team, [l.role]: ev.target.value })}
                        />
                      </label>
                    </span>
                    <span className={name ? 'cp ok' : 'cp am'}>{name ? 'Ready' : 'Placeholder'}</span>
                  </div>
                );
              })}
            </section>
          </aside>
        </div>
      )}

      {sec === 'c' && (
        <div style={COL}>
          <section className="card">
            <div className="ch">
              <h2 className="ct">Open roles</h2>
              <button
                type="button"
                className="btn btn-gold"
                disabled={ro}
                onClick={() => {
                  setRolesDraft(
                    roles.concat([
                      {
                        id: -roles.length - 1,
                        t: 'New role',
                        team: 'Team',
                        loc: 'Addis Ababa',
                        type: 'Full-time',
                        n: 0,
                        on: false,
                      },
                    ]),
                  );
                  showToast(ROLE_ADDED);
                }}
              >
                + Add role
              </button>
            </div>
            <div className="tw" style={{ overflowX: 'auto' }}>
              <table className="tbl" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Team</th>
                    <th>Location</th>
                    <th>Type</th>
                    <th>Applicants</th>
                    <th>On the site</th>
                  </tr>
                </thead>
                <tbody>
                  {roles.map((r, i) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.t}</strong>
                      </td>
                      <td>{r.team}</td>
                      <td>{r.loc}</td>
                      <td>{r.type}</td>
                      <td>{r.n}</td>
                      <td>
                        <button
                          type="button"
                          className={'sw2' + (r.on ? ' on' : '')}
                          aria-pressed={r.on ? 'true' : 'false'}
                          aria-label={(r.on ? 'Close ' : 'Open ') + r.t}
                          disabled={ro}
                          onClick={() => setRolesDraft(roles.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                        ></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card">
            <div className="ch">
              <h2 className="ct">Applications</h2>
              <span className="sub">From the About page · move candidates through the stages</span>
            </div>
            {noticeLine('apps')}
            <div className="kan">
              {APPLICATION_STAGE_LABELS.map((label, si) => {
                const cards = apps.filter((a) => a.stage === si);
                return (
                  <div key={label} className="kc">
                    <div className="kh">
                      <span>{label}</span>
                      <span>{cards.length}</span>
                    </div>
                    {cards.map((c) => (
                      <div key={c.id} className="ki">
                        <strong>{c.n}</strong>
                        <span className="sub">
                          {c.role} · {c.d}
                        </span>
                        {si < 3 && (
                          <button
                            type="button"
                            className="cp"
                            style={{ alignSelf: 'flex-start' }}
                            disabled={ro || busy === -c.id}
                            onClick={() => void moveApp(c.id, c.n, si + 1)}
                          >
                            Move to {APPLICATION_STAGE_LABELS[si + 1]} →
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {sec === 'm' && (
        <section className="card">
          <div className="ch">
            <h2 className="ct">Meetings booked on the website</h2>
            <span className="sub">About › Book a meeting · Diaspora › Consultation</span>
          </div>
          {noticeLine('meetings')}
          <div className="tw" style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Visitor</th>
                  <th>Topic</th>
                  <th>Type</th>
                  <th>When</th>
                  <th>Advisor</th>
                  <th>Status</th>
                  <th>
                    <span className="sr">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.meetings.map((m) => {
                  const { ok, adv } = meetOf(m);
                  return (
                    <tr key={m.id}>
                      <td>
                        <strong>{m.n}</strong>
                        <br />
                        <span className="sub">{m.lead}</span>
                      </td>
                      <td>{m.topic}</td>
                      <td>{m.type}</td>
                      <td>{m.when}</td>
                      <td>
                        <label>
                          <span className="sr">Advisor for {m.n}</span>
                          <select
                            className="sel"
                            value={adv || (m.advLabel ? 'other' : '')}
                            disabled={!data.perms.reassign || busy === m.id}
                            onChange={(ev) => void setAdvisor(m, ev.target.value)}
                          >
                            <option value="">Unassigned</option>
                            {data.advisors.map((a) => (
                              <option key={a.value} value={a.value}>
                                {a.label}
                              </option>
                            ))}
                            {m.advLabel && <option value={adv || 'other'}>{m.advLabel}</option>}
                          </select>
                        </label>
                      </td>
                      <td>
                        <span className={ok ? 'cp ok' : 'cp am'}>{ok ? 'Confirmed' : 'Requested'}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={(!ok && !data.perms.confirm) || busy === m.id}
                          onClick={() => void confirmMeeting(m)}
                        >
                          {ok ? 'Reschedule' : 'Confirm'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!data.meetings.length && (
                  <tr data-qa-extra="empty">
                    <td colSpan={7} className="sub">
                      No meetings booked on the website yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}
