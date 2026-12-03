'use client';
// Lead capture & campaigns' content (design/CrmLeadGen.dc.html `main.content`), with the design's markup, classes and
// copy. The server page reads MySQL (src/server/lead-gen/screen.ts); this island keeps the design's interactions, each
// change a call to the CRM API (src/server/crm/lead-gen-api.ts) that writes and audits it:
// - a capture point is picked for the inspector (`?form=`, kept in the URL with history.replaceState) and switched on
//   or off (the website's form then refuses submissions);
// - the routing rules' switches (the Leads inbox's, POST /api/crm/routing); the default and duplicate rules are always on;
// - the campaigns table (the Marketing source report's figures and cost per qualified lead);
// - the UTM link builder with the controlled vocabulary, its QR code (generated on the server), "Copy link",
//   "Download QR" and "Save to campaign" (a short tracked link, /go/<code>, for one placement).
// Additions to the design, marked `data-qa-extra` (docs/qa/crm-lead-gen/README.md): the campaign editor with its
// monthly spend and costs (`?campaign=<id>|new`), the builder's placement and short-code fields, its campaign list and
// saved short link, the tracked links list with copy, QR, edit and archive (`?link=`, `?links=archived`), the status line.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type CSSProperties, type ReactNode } from 'react';
import {
  CAMPAIGN_OBJECTIVES,
  LINK_MEDIUMS,
  LINK_SOURCES,
  MONTH_PATTERN,
  PLACEMENTS,
  leadGenHref,
  monthLabel,
  utmSlug,
  type CampaignRow,
  type LeadGenAnswer,
  type LeadGenData,
  type LeadGenQuery,
  type LinkRow,
} from '@/lib/crm/lead-gen';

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
const HEAD: CSSProperties = { fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase' };
const MONO: CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' };
const INPUT_CASE: CSSProperties = { textTransform: 'none', letterSpacing: 0 };
const ERROR_TEXT: Record<number, string> = {
  401: 'Your session has ended: sign in again.',
  403: 'You don’t have access to do that.',
  404: 'This no longer exists: reload the page.',
  429: 'Too many requests: wait a moment and try again.',
};

const SOURCE_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  google: 'Google',
  whatsapp: 'WhatsApp',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  telegram: 'Telegram',
  x: 'X',
  website: 'Website',
  referral: 'Referral',
  email: 'Email',
  sms: 'SMS',
  radio_tv: 'Radio / TV',
  print_outdoor: 'Print / outdoor',
  partner: 'Partner',
  walk_in: 'Walk-in',
  phone: 'Phone',
  exhibition: 'Exhibition',
  other: 'Other',
};
const CHANNELS: [string, string][] = [
  ['paid_social', 'Paid social'],
  ['organic_social', 'Organic social'],
  ['lead_ads', 'Lead ads'],
  ['paid_search', 'Paid search'],
  ['organic_search', 'Organic search'],
  ['messaging', 'Messaging'],
  ['email', 'Email'],
  ['sms', 'SMS'],
  ['referral', 'Referral'],
  ['offline', 'Offline'],
  ['direct', 'Direct'],
  ['other', 'Other'],
];

async function send(url: string, body: unknown): Promise<LeadGenAnswer & { message: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const json = (await res.json().catch(() => null)) as LeadGenAnswer | null;
    if (json && (json.ok || json.message)) return { ...json, message: json.message ?? '' };
    return { ok: false, error: 'http', message: ERROR_TEXT[res.status] ?? 'Not saved: try again.' };
  } catch {
    return { ok: false, error: 'network', message: 'No connection: nothing was saved. Try again.' };
  }
}

/** Starts a file download from a same-origin URL. */
function download(href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

type CampaignDraft = CampaignRow['edit'];
const EMPTY_CAMPAIGN: CampaignDraft = {
  name: '',
  utm: '',
  platform: '',
  channel: '',
  channelLabel: '',
  projectId: '',
  objective: '',
  live: true,
  budget: '',
  startsOn: '',
  endsOn: '',
};

export function LeadGenView({ data }: { data: LeadGenData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const q = data.query;
  const go = (next: Partial<LeadGenQuery>, hash = '') =>
    startTransition(() => router.replace(leadGenHref({ ...q, ...next }, hash), { scroll: false }));
  const refresh = () => startTransition(() => router.refresh());

  // ── Status line ────────────────────────────────────────────────────────────────────────────────────────────
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (text: string, bad = false) => {
    clearTimeout(statusTimer.current);
    setStatus({ text, bad });
    statusTimer.current = setTimeout(() => setStatus(null), 4200);
  };
  useEffect(() => () => clearTimeout(statusTimer.current), []);

  // ── Capture points ───────────────────────────────────────────────────────────────────────────────────────
  const [sel, setSel] = useState(q.form);
  const [formOn, setFormOn] = useState<Record<string, boolean>>({});
  const [seenForms, setSeenForms] = useState(data.forms);
  if (seenForms !== data.forms) {
    // A switch keeps its new position until the refreshed server copy has it too.
    setSeenForms(data.forms);
    setFormOn((m) =>
      Object.fromEntries(Object.entries(m).filter(([k, on]) => data.forms.find((f) => f.key === k)?.on !== on)),
    );
  }
  const forms = data.forms.map((f) => ({ ...f, on: formOn[f.key] ?? f.on }));
  const cur = forms.find((f) => f.key === sel) ?? forms[0] ?? null;
  const pick = (key: (typeof forms)[number]['key']) => {
    setSel(key);
    const url = leadGenHref({ ...q, form: key });
    window.history.replaceState(window.history.state, '', url);
  };
  const toggleForm = async (key: string, on: boolean) => {
    setFormOn((m) => ({ ...m, [key]: !on }));
    const r = await send(`/api/crm/lead-capture/forms/${key}`, { enabled: !on });
    say(r.message, !r.ok);
    if (!r.ok) setFormOn((m) => ({ ...m, [key]: on }));
    else refresh();
  };

  // ── Routing rules ─────────────────────────────────────────────────────────────────────────────────────────
  const [ruleOn, setRuleOn] = useState<Record<string, boolean>>({});
  const [seenRules, setSeenRules] = useState(data.rules);
  if (seenRules !== data.rules) {
    setSeenRules(data.rules);
    setRuleOn((m) =>
      Object.fromEntries(Object.entries(m).filter(([k, on]) => data.rules.find((r) => r.key === k)?.on !== on)),
    );
  }
  const toggleRule = async (key: string, on: boolean) => {
    setRuleOn((m) => ({ ...m, [key]: !on }));
    const r = await send('/api/crm/routing', { key, enabled: !on });
    say(r.message, !r.ok);
    if (!r.ok) setRuleOn((m) => ({ ...m, [key]: on }));
    else refresh();
  };

  // ── Campaign editor (an addition) ───────────────────────────────────────────────────────────────────────────
  const editing = q.campaign === 'new' ? null : (data.campaigns.find((c) => String(c.id) === q.campaign) ?? null);
  const editorOpen = q.campaign === 'new' || editing !== null;
  const [draft, setDraft] = useState<CampaignDraft>(editing?.edit ?? EMPTY_CAMPAIGN);
  const [draftKey, setDraftKey] = useState(`${q.campaign}|${editing ? JSON.stringify(editing.edit) : ''}`);
  const nextKey = `${q.campaign}|${editing ? JSON.stringify(editing.edit) : ''}`;
  const [campaignErrors, setCampaignErrors] = useState<Record<string, string>>({});
  if (draftKey !== nextKey) {
    setDraftKey(nextKey);
    setDraft(editing?.edit ?? EMPTY_CAMPAIGN);
    setCampaignErrors({});
  }
  const [busy, setBusy] = useState(false);
  const saveCampaign = async () => {
    if (busy) return;
    setBusy(true);
    const body: Record<string, unknown> = { ...draft };
    if (editing) delete body.utm;
    const r = await send(editing ? `/api/crm/campaigns/${editing.id}` : '/api/crm/campaigns', body);
    setBusy(false);
    say(r.message, !r.ok);
    setCampaignErrors(r.ok ? {} : (r.errors ?? {}));
    if (r.ok && !editing && r.id) go({ campaign: String(r.id) }, '#ce-h');
    else if (r.ok) refresh();
  };
  const [spendDraft, setSpendDraft] = useState<Record<string, string>>({});
  const [newMonth, setNewMonth] = useState('');
  const [seenMonths, setSeenMonths] = useState(editing?.months);
  if (seenMonths !== editing?.months) {
    setSeenMonths(editing?.months);
    setSpendDraft({});
  }
  const saveSpend = async (month: string, amount: string) => {
    if (!editing) return;
    if (!MONTH_PATTERN.test(month)) {
      say('Pick a month.', true);
      return;
    }
    const r = await send(`/api/crm/campaigns/${editing.id}/spend`, { month, amount: amount.trim() });
    say(r.message, !r.ok);
    if (r.ok) {
      setNewMonth('');
      refresh();
    }
  };

  // ── UTM builder ────────────────────────────────────────────────────────────────────────────────────────────
  const firstCampaign = data.campaignOptions[0]?.name ?? '';
  const [b, setB] = useState({
    page: data.pages[0]?.value ?? '/',
    source: 'instagram',
    medium: 'paid_social',
    campaign: firstCampaign,
    content: '',
    placement: '',
    code: '',
  });
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<{ key: string; id: number; code: string; short: string } | null>(null);
  const [linkErrors, setLinkErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof b) => (e: { target: { value: string } }) => {
    setB((x) => ({ ...x, [k]: e.target.value }));
    setCopied(false);
    setLinkErrors({});
  };
  const typed = b.campaign.trim();
  const registered = data.campaignOptions.find(
    (c) => c.utm === typed || c.utm === utmSlug(typed) || c.name.toLowerCase() === typed.toLowerCase(),
  );
  const campaignSlug = registered?.utm ?? (utmSlug(typed) || 'campaign');
  const contentPart = b.content ? `&utm_content=${utmSlug(b.content)}` : '';
  const longLink = `${data.site}${b.page}?utm_source=${b.source}&utm_medium=${b.medium}&utm_campaign=${campaignSlug}${contentPart}`;
  const builderKey = JSON.stringify([b.page, b.source, b.medium, campaignSlug, utmSlug(b.content)]);
  const savedNow = saved && saved.key === builderKey ? saved : null;
  const qrText = savedNow ? savedNow.short : longLink;
  const [qr, setQr] = useState<{ text: string; size: number; cells: string } | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/crm/qr?text=${encodeURIComponent(qrText)}`);
        const json = (await res.json()) as { ok: boolean; size: number; cells: string };
        if (live && json.ok) setQr({ text: qrText, size: json.size, cells: json.cells });
      } catch {
        // the preview keeps the last code
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [qrText]);
  const copy = async () => {
    await copyText(savedNow ? savedNow.short : longLink);
    setCopied(true);
  };
  const downloadQr = () => {
    if (savedNow) download(`/api/crm/links/${savedNow.id}/qr`);
    else
      download(`/api/crm/qr?format=svg&name=${encodeURIComponent(campaignSlug)}&text=${encodeURIComponent(longLink)}`);
  };
  const saveLink = async () => {
    if (busy) return;
    setBusy(true);
    const r = await send('/api/crm/links', {
      page: b.page,
      source: b.source,
      medium: b.medium,
      campaign: b.campaign,
      content: b.content,
      placement: b.placement,
      code: b.code,
    });
    setBusy(false);
    say(r.message, !r.ok);
    setLinkErrors(r.ok ? {} : (r.errors ?? {}));
    if (r.ok && r.id && r.code && r.short) {
      setSaved({ key: builderKey, id: r.id, code: r.code, short: r.short });
      setB((x) => ({ ...x, code: '' }));
      refresh();
    }
  };
  const qrCells: ReactNode[] = [];
  if (qr)
    for (let i = 0; i < qr.cells.length; i++) qrCells.push(<i key={i} className={qr.cells[i] === '1' ? '' : 'w'}></i>);
  const qrStyle: CSSProperties | undefined = qr
    ? { gridTemplateColumns: `repeat(${qr.size}, minmax(0, 1fr))`, gap: 0, padding: '6px' }
    : undefined;

  // ── Tracked links (an addition) ───────────────────────────────────────────────────────────────────────────
  const editLink = data.links.find((l) => String(l.id) === q.link) ?? null;
  const [linkDraft, setLinkDraft] = useState({
    destination: editLink?.destination ?? '',
    placement: editLink?.placement ?? '',
  });
  const [linkDraftKey, setLinkDraftKey] = useState(`${q.link}|${editLink?.destination}|${editLink?.placement}`);
  const nextLinkKey = `${q.link}|${editLink?.destination}|${editLink?.placement}`;
  if (linkDraftKey !== nextLinkKey) {
    setLinkDraftKey(nextLinkKey);
    setLinkDraft({ destination: editLink?.destination ?? '', placement: editLink?.placement ?? '' });
  }
  const [copiedLink, setCopiedLink] = useState<number | null>(null);
  const updateLink = async (l: LinkRow, body: Record<string, unknown>) => {
    const r = await send(`/api/crm/links/${l.id}`, body);
    say(r.message, !r.ok);
    if (r.ok) {
      if ('archived' in body || q.link) go({ link: '' }, '#tl-h');
      else refresh();
    }
  };
  const pageOptions = (current: string) =>
    data.pages.some((p) => p.value === current) || !current
      ? data.pages
      : [{ value: current, label: current }, ...data.pages];

  const liveText =
    data.live.on === data.live.all
      ? 'All capture points live'
      : `${data.live.on} of ${data.live.all} capture points live`;
  const k = data.kpis;

  return (
    <main className="content" aria-busy={pending || undefined}>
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
          <span className="live">{liveText}</span>
          <h1 className="disp" style={{ margin: 0, fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: 400 }}>
            Lead capture &amp; campaigns
          </h1>
          <span className="sub" style={{ fontSize: '13px' }}>
            Every website CTA, ad and chat becomes a tracked lead — with source, campaign and property attached, no
            manual entry.
          </span>
        </div>
      </div>

      <div className="flow" aria-label="How a lead flows">
        <span className="fnode">
          Visitor<span>Facebook · Instagram · TikTok · Google · direct</span>
        </span>
        <span className="fline" aria-hidden="true"></span>
        <span className="fnode">
          Website CTA<span>form · WhatsApp · calculator</span>
        </span>
        <span className="fline l2" aria-hidden="true"></span>
        <span className="fnode">
          Lead created<span>GS-ID + UTM + property</span>
        </span>
        <span className="fline l3" aria-hidden="true"></span>
        <span className="fnode">
          Routed &amp; notified<span>rules below · in-app + email</span>
        </span>
        <span className="fline l4" aria-hidden="true"></span>
        <span className="fnode" style={{ borderColor: 'var(--k-D9AE5F)', color: 'var(--k-F3D48C)' }}>
          Agent follow-up<span>{k.sla}</span>
        </span>
      </div>

      <section className="kpis" aria-label="Capture performance, last 30 days">
        <div className="kpi">
          <span className="kl">Leads captured</span>
          <span className="kv">{k.leads}</span>
          <span className="sub">
            <span style={{ color: k.up ? 'var(--k-4BE39A)' : 'var(--k-FF9C9C)', fontWeight: 800 }}>{k.delta}</span> vs
            previous 30 days
          </span>
        </div>
        <div className="kpi" style={{ animationDelay: '.05s' }}>
          <span className="kl">Visitor → lead rate</span>
          <span className="kv">{k.rate}</span>
          <span className="sub">{k.sessions} · site analytics</span>
        </div>
        <div className="kpi" style={{ animationDelay: '.1s' }}>
          <span className="kl">Median first response</span>
          <span className="kv">{k.median}</span>
          <span className="sub">{k.sla} · first contact</span>
        </div>
        <div className="kpi" style={{ animationDelay: '.15s' }}>
          <span className="kl">Attributed by UTM</span>
          <span className="kv">{k.attributed}</span>
          <span className="sub">{k.direct}</span>
        </div>
        <div className="kpi" style={{ animationDelay: '.2s' }}>
          <span className="kl">Duplicates merged</span>
          <span className="kv">{k.duplicates}</span>
          <span className="sub">same phone or email within 30 days</span>
        </div>
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '999 1 560px' }} aria-labelledby="cp-h">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <h2 id="cp-h" className="ct">
                Capture points on the website
              </h2>
              <span className="sub">Select one to inspect its fields and routing · last 30 days</span>
            </div>
          </div>
          <div
            className="fm"
            style={{
              cursor: 'default',
              background: 'none',
              borderColor: 'transparent',
              paddingTop: 0,
              paddingBottom: 0,
            }}
            aria-hidden="true"
          >
            <span className="sub" style={HEAD}>
              Form · where it lives
            </span>
            <span className="sub hm" style={HEAD}>
              Routes to
            </span>
            <span className="sub" style={HEAD}>
              Leads
            </span>
            <span className="sub hm" style={HEAD}>
              Qual.
            </span>
            <span className="sub" style={HEAD}>
              On
            </span>
          </div>
          <div className="forms">
            {forms.map((f) => (
              <div key={f.key} className={'fm' + (cur && f.key === cur.key ? ' on' : '') + (f.on ? '' : ' off')}>
                <button type="button" className="pickbtn" onClick={() => pick(f.key)} aria-pressed={cur?.key === f.key}>
                  <strong style={{ fontSize: '13px' }}>{f.name}</strong>
                  <span className="sub">{f.where}</span>
                </button>
                <span className="sub hm" style={{ color: 'var(--k-C9D0E6)' }}>
                  {f.route}
                </span>
                <strong>{f.leads}</strong>
                <span className="hm">{f.qual}%</span>
                <button
                  type="button"
                  className={'tog' + (f.on ? ' on' : '')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleForm(f.key, f.on);
                  }}
                  aria-label={(f.on ? 'Pause ' : 'Activate ') + f.name}
                  aria-pressed={f.on}
                  disabled={!data.can.forms}
                ></button>
              </div>
            ))}
            {!forms.length && (
              <span className="sub" data-qa-extra="no-forms">
                No capture point matches “{q.q}”.
              </span>
            )}
          </div>
        </section>

        <section className="card" style={{ flex: '1 1 360px' }} aria-labelledby="fi-h">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
            <h2 id="fi-h" className="ct">
              {cur?.name ?? '—'}
            </h2>
            <span className="sub">{cur?.where ?? ''}</span>
          </div>
          <span className="lbl">Visible fields</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {(cur?.fields ?? []).map((x) => (
              <div key={`${cur?.key}-${x.n}`} className="fld" style={{ animationDelay: `${x.d}s` }}>
                <span>{x.n}</span>
                {x.r && <span className="req">Required</span>}
              </div>
            ))}
          </div>
          <span className="lbl">Captured automatically (hidden)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {[
              'property_id',
              'project_id',
              'utm_source',
              'utm_medium',
              'utm_campaign',
              'utm_content',
              'landing_page',
              'referrer',
              'language',
              'device',
            ].map((h) => (
              <span key={h} className="hid">
                {h}
              </span>
            ))}
          </div>
          <span className="lbl">On submit</span>
          <ul
            style={{
              margin: 0,
              padding: 0,
              listStyle: 'none',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              fontSize: '13px',
              color: 'var(--k-C9D0E6)',
            }}
          >
            <li style={{ display: 'flex', gap: '8px' }}>
              <span style={{ color: 'var(--k-4BE39A)' }}>✓</span>Create lead {data.next} · status New · source &amp;
              campaign attached
            </li>
            <li style={{ display: 'flex', gap: '8px' }}>
              <span style={{ color: 'var(--k-4BE39A)' }}>✓</span>Assign: {cur?.route ?? '—'} · in-app + email to agent
            </li>
            <li style={{ display: 'flex', gap: '8px' }}>
              <span style={{ color: 'var(--k-4BE39A)' }}>✓</span>Show confirmation with reference (EN / አማ)
            </li>
            <li style={{ display: 'flex', gap: '8px' }}>
              <span style={{ color: 'var(--k-4BE39A)' }}>✓</span>First step: “{cur?.task ?? '—'}” · SLA countdown in the
              inbox
            </li>
            <li style={{ display: 'flex', gap: '8px' }}>
              <span style={{ color: 'var(--k-4BE39A)' }}>✓</span>Validation, spam protection and consent stored
            </li>
          </ul>
          <a className="btn btn-ghost" href="/admin/website">
            Edit form copy in Website CMS
          </a>
        </section>
      </div>

      <section className="card" aria-labelledby="ru-h">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="ru-h" className="ct">
              Routing, SLA &amp; duplicate rules
            </h2>
            <span className="sub">Evaluated top to bottom · first match wins · every assignment is logged</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            disabled
            title="New rules are added with the development team for now"
          >
            + Add rule
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '10px' }}>
          {data.rules.map((r) => {
            const on = ruleOn[r.key] ?? r.on;
            return (
              <div key={r.key} className={'rule' + (on ? '' : ' off')}>
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', lineHeight: 1.6 }}
                >
                  <span>
                    <span className="kw">If</span>
                    {r.ifText}
                  </span>
                  <span>
                    <span className="kw">Then</span>
                    <span className="tok">{r.then}</span>
                  </span>
                </div>
                <button
                  type="button"
                  className={'tog' + (on ? ' on' : '')}
                  onClick={() => void toggleRule(r.key, on)}
                  aria-label={r.editable ? (on ? 'Disable rule: ' : 'Enable rule: ') + r.then : `Always on: ${r.then}`}
                  aria-pressed={on}
                  disabled={!r.editable || !data.can.routing}
                ></button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card" aria-labelledby="ca-h">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="ca-h" className="ct">
              Campaigns — from click to sale
            </h2>
            <span className="sub">Last 30 days · cost fields filled where ad spend is entered</span>
          </div>
          <a href="/admin/reports?report=source&by=campaign&period=30d" style={{ fontSize: '12px', fontWeight: 800 }}>
            Marketing source report →
          </a>
        </div>
        <div className="tw">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Campaign</th>
                <th scope="col">Channel</th>
                <th scope="col">Status</th>
                <th scope="col">Leads</th>
                <th scope="col" style={{ width: '18%' }}>
                  Qualified
                </th>
                <th scope="col">Visits</th>
                <th scope="col">Reserved</th>
                <th scope="col">Sold</th>
                <th scope="col">Cost / qualified</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <strong>{c.name}</strong>
                      <span className="sub" style={MONO}>
                        {c.utm}
                      </span>
                    </span>
                    <a
                      href={leadGenHref({ ...q, campaign: String(c.id) }, '#ce-h')}
                      onClick={(e) => {
                        e.preventDefault();
                        go({ campaign: String(c.id) }, '#ce-h');
                      }}
                      style={{ fontSize: '12px', fontWeight: 800 }}
                      aria-label={`${data.can.campaigns ? 'Edit' : 'Open'} ${c.name}: details, spend and costs`}
                      data-qa-extra="campaign-edit"
                    >
                      {data.can.campaigns ? 'Edit · spend' : 'Spend'}
                    </a>
                  </td>
                  <td style={{ color: 'var(--k-C9D0E6)' }}>{c.ch}</td>
                  <td>
                    <span className={c.pCls}>{c.status}</span>
                  </td>
                  <td>
                    <strong>{c.l}</strong>
                  </td>
                  <td>
                    <span style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <span style={{ width: '34px' }}>{c.q}</span>
                      <span style={{ flex: 1, minWidth: '60px' }}>
                        <span className="bar" style={{ display: 'block', width: `${c.w}%` }}></span>
                      </span>
                    </span>
                  </td>
                  <td>{c.v}</td>
                  <td>{c.r}</td>
                  <td>{c.s}</td>
                  <td style={{ color: 'var(--k-C9D0E6)' }}>{c.cpq}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.campaigns.length && (
            <span className="sub" data-qa-extra="no-campaigns" style={{ display: 'block', padding: '12px' }}>
              {data.filtered ? `No campaign matches “${q.q}”.` : 'No campaigns yet: add one with New campaign.'}
            </span>
          )}
        </div>
      </section>

      {editorOpen && (
        <section className="card" aria-labelledby="ce-h" data-qa-extra="campaign-editor">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <h2 id="ce-h" className="ct">
                {editing ? editing.name : 'New campaign'}
              </h2>
              <span className="sub">
                {editing
                  ? `UTM ${editing.utm} · ${editing.links} tracked link${editing.links === 1 ? '' : 's'} · last 30 days: ${editing.l} leads, ${editing.q} qualified · spend ${editing.spend} · cost per lead ${editing.cpl} · cost per qualified lead ${editing.cpq}`
                  : 'Links and reports pick campaigns from this list, so one campaign is never counted under two names'}
              </span>
            </div>
            <a
              className="btn btn-ghost"
              href={leadGenHref({ ...q, campaign: '' }, '#ca-h')}
              onClick={(e) => {
                e.preventDefault();
                go({ campaign: '' }, '#ca-h');
              }}
            >
              Close
            </a>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveCampaign();
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
          >
            <fieldset disabled={!data.can.campaigns} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
              <div
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}
              >
                <label className="lbl">
                  Name
                  <input
                    className="inp"
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    style={INPUT_CASE}
                    maxLength={160}
                    required
                  />
                  {campaignErrors.name && <span style={ERR}>{campaignErrors.name}</span>}
                </label>
                <label className="lbl">
                  UTM name (utm_campaign)
                  <input
                    className="inp"
                    type="text"
                    value={editing ? draft.utm : draft.utm || utmSlug(draft.name)}
                    onChange={(e) => setDraft({ ...draft, utm: e.target.value })}
                    readOnly={Boolean(editing)}
                    aria-describedby="ce-utm"
                    style={{ ...INPUT_CASE, ...MONO }}
                    maxLength={120}
                  />
                  <span id="ce-utm" className="sub" style={INPUT_CASE}>
                    {editing ? 'Fixed once saved, so reports never split' : 'Made from the name; fixed once saved'}
                  </span>
                  {campaignErrors.utm && <span style={ERR}>{campaignErrors.utm}</span>}
                </label>
                <label className="lbl">
                  Platform
                  <select
                    className="sel"
                    value={draft.platform}
                    onChange={(e) => setDraft({ ...draft, platform: e.target.value })}
                  >
                    <option value="">—</option>
                    {Object.entries(SOURCE_NAMES).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Channel
                  <select
                    className="sel"
                    value={draft.channel}
                    onChange={(e) => setDraft({ ...draft, channel: e.target.value })}
                  >
                    <option value="">—</option>
                    {CHANNELS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Channel shown in the table
                  <input
                    className="inp"
                    type="text"
                    value={draft.channelLabel}
                    placeholder="Instagram · Facebook Lead Ads"
                    onChange={(e) => setDraft({ ...draft, channelLabel: e.target.value })}
                    style={INPUT_CASE}
                    maxLength={80}
                  />
                </label>
                <label className="lbl">
                  Project
                  <select
                    className="sel"
                    value={draft.projectId}
                    onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}
                  >
                    <option value="">—</option>
                    {data.projects.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Objective
                  <select
                    className="sel"
                    value={draft.objective}
                    onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
                  >
                    <option value="">—</option>
                    {Object.entries(CAMPAIGN_OBJECTIVES).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lbl">
                  Status
                  <select
                    className="sel"
                    value={draft.live ? 'live' : 'paused'}
                    onChange={(e) => setDraft({ ...draft, live: e.target.value === 'live' })}
                  >
                    <option value="live">Live</option>
                    <option value="paused">Paused</option>
                  </select>
                </label>
                <label className="lbl">
                  Budget (ETB)
                  <input
                    className="inp"
                    type="text"
                    inputMode="numeric"
                    value={draft.budget}
                    onChange={(e) => setDraft({ ...draft, budget: e.target.value })}
                    style={INPUT_CASE}
                  />
                  {campaignErrors.budget && <span style={ERR}>{campaignErrors.budget}</span>}
                </label>
                <label className="lbl">
                  Starts
                  <input
                    className="inp"
                    type="date"
                    value={draft.startsOn}
                    onChange={(e) => setDraft({ ...draft, startsOn: e.target.value })}
                  />
                </label>
                <label className="lbl">
                  Ends
                  <input
                    className="inp"
                    type="date"
                    value={draft.endsOn}
                    onChange={(e) => setDraft({ ...draft, endsOn: e.target.value })}
                  />
                  {campaignErrors.endsOn && <span style={ERR}>{campaignErrors.endsOn}</span>}
                </label>
              </div>
            </fieldset>
            {data.can.campaigns && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-gold" disabled={busy}>
                  {editing ? 'Save campaign' : 'Add campaign'}
                </button>
              </div>
            )}
          </form>
          {editing && (
            <>
              <span className="lbl">Spend per month · cost per lead and per qualified lead</span>
              <div className="tw">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
                      <th scope="col">Spend (ETB)</th>
                      <th scope="col">Leads</th>
                      <th scope="col">Qualified</th>
                      <th scope="col">Cost / lead</th>
                      <th scope="col">Cost / qualified</th>
                      <th scope="col">
                        <span style={SR}>Save</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {editing.months.map((m) => {
                      const value = spendDraft[m.month] ?? (m.amount === null ? '' : String(m.amount));
                      return (
                        <tr key={m.month}>
                          <td>
                            <strong>{m.label}</strong>
                            {m.imported && <span className="sub"> · imported</span>}
                          </td>
                          <td>
                            <input
                              className="inp"
                              type="text"
                              inputMode="numeric"
                              aria-label={`Spend in ${m.label}, ETB`}
                              value={value}
                              disabled={!data.can.campaigns}
                              onChange={(e) => setSpendDraft({ ...spendDraft, [m.month]: e.target.value })}
                              style={{ ...INPUT_CASE, width: '140px' }}
                            />
                          </td>
                          <td>{m.leads}</td>
                          <td>{m.q}</td>
                          <td>{m.cpl}</td>
                          <td>{m.cpq}</td>
                          <td>
                            {data.can.campaigns && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                onClick={() => void saveSpend(m.month, value)}
                                aria-label={`Save the spend for ${m.label}`}
                              >
                                Save
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {data.can.campaigns && (
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label className="lbl">
                    Another month
                    <input
                      className="inp"
                      type="month"
                      value={newMonth}
                      onChange={(e) => setNewMonth(e.target.value)}
                    />
                  </label>
                  <label className="lbl">
                    Spend (ETB)
                    <input
                      className="inp"
                      type="text"
                      inputMode="numeric"
                      value={spendDraft.new ?? ''}
                      onChange={(e) => setSpendDraft({ ...spendDraft, new: e.target.value })}
                      style={INPUT_CASE}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void saveSpend(newMonth, spendDraft.new ?? '')}
                    disabled={!newMonth}
                  >
                    Add spend{newMonth && MONTH_PATTERN.test(newMonth) ? ` for ${monthLabel(newMonth)}` : ''}
                  </button>
                </div>
              )}
              <span className="sub" style={{ lineHeight: 1.6 }}>
                Leave a month empty to remove its spend. Costs use the same leads and spend as the Marketing source
                report (first touch).
              </span>
            </>
          )}
        </section>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '999 1 560px' }} aria-labelledby="ub-h">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="ub-h" className="ct">
              UTM link builder
            </h2>
            <span className="sub">
              Use for every ad, post, bio link and QR code so the CRM records the campaign without manual entry
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            <label className="lbl">
              Page
              <select className="sel" value={b.page} onChange={set('page')}>
                {data.pages.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="lbl">
              Source
              <select className="sel" value={b.source} onChange={set('source')}>
                {LINK_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="lbl">
              Medium
              <select className="sel" value={b.medium} onChange={set('medium')}>
                {LINK_MEDIUMS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="lbl">
              Campaign
              <input
                className="inp"
                type="text"
                value={b.campaign}
                onChange={set('campaign')}
                list="lg-campaigns"
                style={INPUT_CASE}
              />
              <datalist id="lg-campaigns" data-qa-extra="campaign-list">
                {data.campaignOptions.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.utm}
                  </option>
                ))}
              </datalist>
            </label>
            <label className="lbl">
              Content (optional)
              <input
                className="inp"
                type="text"
                placeholder="reel_terrace"
                value={b.content}
                onChange={set('content')}
                style={INPUT_CASE}
              />
            </label>
            <label className="lbl" data-qa-extra="placement">
              Placement
              <input
                className="inp"
                type="text"
                placeholder="TikTok bio"
                value={b.placement}
                onChange={set('placement')}
                list="lg-placements"
                maxLength={160}
                style={INPUT_CASE}
              />
              <datalist id="lg-placements">
                {PLACEMENTS.map((p) => (
                  <option key={p} value={p}></option>
                ))}
              </datalist>
              {linkErrors.placement && <span style={ERR}>{linkErrors.placement}</span>}
            </label>
            <label className="lbl" data-qa-extra="short-code">
              Short code (optional)
              <input
                className="inp"
                type="text"
                placeholder="made from the placement"
                value={b.code}
                onChange={set('code')}
                maxLength={40}
                style={{ ...INPUT_CASE, ...MONO }}
              />
              {linkErrors.code && <span style={ERR}>{linkErrors.code}</span>}
            </label>
          </div>
          {(typed && !registered) || linkErrors.campaign || linkErrors.page ? (
            <span style={ERR} data-qa-extra="campaign-hint" role="alert">
              {linkErrors.page ??
                (typed && !registered
                  ? `“${typed}” isn’t in the campaign list: pick one, or add it with New campaign before saving.`
                  : linkErrors.campaign)}
            </span>
          ) : null}
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="link" style={{ flex: '1 1 320px' }}>
              {data.site}
              {b.page}?utm_source=<b>{b.source}</b>&amp;utm_medium=<b>{b.medium}</b>&amp;utm_campaign=
              <b>{campaignSlug}</b>
              {contentPart}
            </div>
            <div className="qr" role="img" aria-label={`QR code for ${qr?.text ?? qrText}`} style={qrStyle}>
              {qrCells}
            </div>
          </div>
          {savedNow && (
            <div
              className="link"
              data-qa-extra="short-link"
              style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}
            >
              <span>
                Short link <b>{savedNow.short}</b>
              </span>
              <span className="sub" style={INPUT_CASE}>
                The QR code and “Copy link” use it, so every scan and click is counted
              </span>
            </div>
          )}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-gold" onClick={() => void copy()}>
              {copied ? 'Copied ✓' : 'Copy link'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={downloadQr}>
              Download QR
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void saveLink()}
              disabled={!data.can.campaigns || busy}
            >
              Save to campaign
            </button>
          </div>
        </section>

        <section className="card" style={{ flex: '1 1 340px' }} aria-labelledby="lm-h">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="lm-h" className="ct">
              Lead magnets
            </h2>
            <span className="sub">Offers that turn browsers into contacts · last 30 days</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
            <div className="mag">
              <span className="kl">Brochure downloads</span>
              <span className="kv" style={{ fontSize: '22px' }}>
                {data.magnets.brochure.n}
              </span>
              <span className="sub">gated · {data.magnets.brochure.qual}% qualified</span>
            </div>
            <div className="mag">
              <span className="kl">Payment plans sent</span>
              <span className="kv" style={{ fontSize: '22px' }}>
                {data.magnets.plans.n}
              </span>
              <span className="sub">calculator · {data.magnets.plans.qual}% qualified</span>
            </div>
            <div className="mag">
              <span className="kl">Price alerts</span>
              <span className="kv" style={{ fontSize: '22px' }}>
                {data.magnets.alerts}
              </span>
              <span className="sub">new-listing subscribers</span>
            </div>
            <div className="mag">
              <span className="kl">Waitlist joins</span>
              <span className="kv" style={{ fontSize: '22px' }}>
                {data.magnets.waitlist}
              </span>
              <span className="sub">reserved / sold units</span>
            </div>
          </div>
          <span className="sub" style={{ lineHeight: 1.6 }}>
            Live figures from the forms above: brochures, payment plans, alerts and waitlist joins.
          </span>
        </section>
      </div>

      <section className="card" aria-labelledby="tl-h" data-qa-extra="tracked-links">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="tl-h" className="ct">
              Tracked links &amp; QR codes
            </h2>
            <span className="sub">
              One short link per placement · every click on /go/… is counted · archived links keep redirecting, so
              printed QR codes never break
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} role="group" aria-label="Tracked links">
            <button
              type="button"
              className={'btn ' + (q.links === 'active' ? 'btn-gold' : 'btn-ghost')}
              aria-pressed={q.links === 'active'}
              onClick={() => go({ links: 'active', link: '' }, '#tl-h')}
            >
              Active · {data.activeCount}
            </button>
            <button
              type="button"
              className={'btn ' + (q.links === 'archived' ? 'btn-gold' : 'btn-ghost')}
              aria-pressed={q.links === 'archived'}
              onClick={() => go({ links: 'archived', link: '' }, '#tl-h')}
            >
              Archived · {data.archivedCount}
            </button>
          </div>
        </div>
        <div className="tw">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Placement · short link</th>
                <th scope="col">Campaign</th>
                <th scope="col">Source / medium</th>
                <th scope="col">Opens</th>
                <th scope="col">Clicks</th>
                <th scope="col">Leads</th>
                <th scope="col">Qualified</th>
                <th scope="col">
                  <span style={SR}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.links.map((l) => (
                <LinkRows
                  key={l.id}
                  l={l}
                  editing={editLink?.id === l.id}
                  canEdit={data.can.campaigns}
                  draft={linkDraft}
                  setDraft={setLinkDraft}
                  pages={pageOptions(linkDraft.destination || l.destination)}
                  copied={copiedLink === l.id}
                  onCopy={async () => {
                    await copyText(l.short);
                    setCopiedLink(l.id);
                    say(`Copied ${l.short}`);
                  }}
                  onEdit={() => go({ link: editLink?.id === l.id ? '' : String(l.id) })}
                  onSave={() =>
                    void updateLink(l, { destination: linkDraft.destination, placement: linkDraft.placement })
                  }
                  onArchive={() => void updateLink(l, { archived: !l.archived })}
                />
              ))}
            </tbody>
          </table>
          {!data.links.length && (
            <span className="sub" style={{ display: 'block', padding: '12px' }}>
              {data.filtered
                ? `No tracked link matches “${q.q}”.`
                : q.links === 'archived'
                  ? 'No archived links.'
                  : 'No tracked links yet: build one above and choose “Save to campaign”.'}
            </span>
          )}
        </div>
      </section>

      <div
        role="status"
        aria-live="polite"
        data-qa-extra="status"
        style={{
          position: 'fixed',
          right: '24px',
          bottom: '24px',
          zIndex: 40,
          maxWidth: 'min(420px, calc(100vw - 48px))',
          padding: status ? '12px 16px' : 0,
          borderRadius: '12px',
          background: 'var(--k-111A3A)',
          border: status ? `1px solid ${status.bad ? 'var(--k-FF9C9C)' : 'var(--k-D9AE5F)'}` : 0,
          color: 'var(--k-EDF0F7)',
          fontWeight: 700,
          fontSize: '13px',
          boxShadow: status ? '0 12px 40px rgb(var(--r-7-12-31) / .5)' : 'none',
        }}
      >
        {status?.text ?? ''}
      </div>
    </main>
  );
}

function LinkRows({
  l,
  editing,
  canEdit,
  draft,
  setDraft,
  pages,
  copied,
  onCopy,
  onEdit,
  onSave,
  onArchive,
}: {
  l: LinkRow;
  editing: boolean;
  canEdit: boolean;
  draft: { destination: string; placement: string };
  setDraft: (d: { destination: string; placement: string }) => void;
  pages: { value: string; label: string }[];
  copied: boolean;
  onCopy: () => void;
  onEdit: () => void;
  onSave: () => void;
  onArchive: () => void;
}) {
  return (
    <>
      <tr>
        <td>
          <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <strong>{l.placement || '—'}</strong>
            <span className="sub" style={MONO}>
              {l.short.replace(/^https?:\/\//, '')}
            </span>
          </span>
        </td>
        <td>
          <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span>{l.campaign}</span>
            {l.utmCampaign && (
              <span className="sub" style={MONO}>
                {l.utmCampaign}
              </span>
            )}
          </span>
        </td>
        <td style={{ color: 'var(--k-C9D0E6)', ...MONO, fontSize: '12px' }}>
          {l.source} / {l.medium}
          {l.content ? ` / ${l.content}` : ''}
        </td>
        <td style={{ color: 'var(--k-C9D0E6)' }}>{l.destinationLabel}</td>
        <td>
          <strong>{l.clicks}</strong>
        </td>
        <td>
          <strong>{l.leads}</strong>
        </td>
        <td>{l.qualified}</td>
        <td>
          <span style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={onCopy} aria-label={`Copy ${l.short}`}>
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
            <a
              className="btn btn-ghost"
              href={`/api/crm/links/${l.id}/qr`}
              download
              aria-label={`Download the QR code for /go/${l.code}`}
            >
              QR
            </a>
            {canEdit && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={onEdit}
                  aria-expanded={editing}
                  aria-label={`Edit /go/${l.code}`}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={onArchive}
                  aria-label={`${l.archived ? 'Restore' : 'Archive'} /go/${l.code}`}
                >
                  {l.archived ? 'Restore' : 'Archive'}
                </button>
              </>
            )}
          </span>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={8} style={{ whiteSpace: 'normal' }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSave();
              }}
              style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}
            >
              <label className="lbl" style={{ flex: '1 1 220px' }}>
                Opens
                <select
                  className="sel"
                  value={draft.destination}
                  onChange={(e) => setDraft({ ...draft, destination: e.target.value })}
                >
                  {pages.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="lbl" style={{ flex: '1 1 220px' }}>
                Placement
                <input
                  className="inp"
                  type="text"
                  value={draft.placement}
                  onChange={(e) => setDraft({ ...draft, placement: e.target.value })}
                  maxLength={160}
                  style={INPUT_CASE}
                />
              </label>
              <button type="submit" className="btn btn-gold">
                Save link
              </button>
              <button type="button" className="btn btn-ghost" onClick={onEdit}>
                Cancel
              </button>
              <span className="sub" style={{ flexBasis: '100%' }}>
                The short code, source, medium and campaign stay, since they are already posted or printed. Created{' '}
                {l.createdText}.
              </span>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
