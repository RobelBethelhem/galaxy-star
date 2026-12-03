// Lead capture & campaigns (design/CrmLeadGen.dc.html): the URL state, the capture-point inventory's words, the UTM
// builder's maths and the view types. Pure and browser-safe (the island and the server share it).
//
//   ?form=<form key>       the capture point in the inspector (default: the first row, the design's `sel: 0`)
//   ?campaign=<id>|new     the campaign editor (an addition: "New campaign" and a campaign's name open it)
//   ?link=<id>             the tracked link being edited (an addition)
//   ?links=archived        the tracked links list's archived tab (default: active)
//   ?q=                    the top bar's search ("Search forms, campaigns, UTM…"): narrows the three lists
import { BUILDER_MEDIUMS, BUILDER_SOURCES, OFFLINE_SOURCES } from '@/lib/attribution/vocabulary';
import type { CaptureFormKey } from '@/lib/capture-forms';

// ── The capture points (the design's `forms0`) ──────────────────────────────────────────────────────────────────

/** A website form as the inventory shows it: where it lives, its visible fields ([label, required]) and first task. */
export type FormFacts = { where: string; fields: [string, boolean][]; task: string };

/**
 * The website forms that create a lead (or a subscriber with its nurture lead): the Home contact form first (the
 * design's first row, "Property enquiry", has its fields), then the design's order. Labels are
 * the registry's (src/lib/capture-forms.ts: one label set for CrmLeads and CrmLeadGen, plan §4 deviation 9); fields
 * and required flags are the forms' own (src/server/leads/forms.ts).
 */
export const FORM_INVENTORY = {
  general_enquiry: {
    where: 'Home contact',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Email', false],
      ['Interested property', false],
      ['Budget', false],
      ['Purpose', false],
      ['Message', false],
      ['Consent', true],
    ],
    task: 'Call within 15 min',
  },
  request_info: {
    where: 'Property pages · quick view · compare',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Email', false],
      ['Message', false],
    ],
    task: 'Call within 15 min',
  },
  book_viewing: {
    where: 'Property pages · quick view',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Preferred day', true],
      ['Preferred time', false],
    ],
    task: 'Confirm viewing time',
  },
  brochure: {
    where: 'Property pages · quick view · project pages',
    fields: [
      ['Full name', false],
      ['Phone / WhatsApp or email', true],
    ],
    task: 'Send brochure + call',
  },
  payment_plan: {
    where: 'Quick view · project payment plan',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
    ],
    task: 'Call about payment schedule',
  },
  plan_to_whatsapp: {
    where: 'Home calculator',
    fields: [
      ['WhatsApp number', true],
      ['Selected home, down payment and term', true],
    ],
    task: 'Call about payment schedule',
  },
  diaspora_consultation: {
    where: 'Diaspora page',
    fields: [
      ['Full name', true],
      ['WhatsApp', true],
      ['City / time zone', true],
      ['Slot', true],
      ['Channel', false],
      ['Budget', false],
    ],
    task: 'Prepare shortlist for call',
  },
  price_alert: {
    where: 'Home · available now',
    fields: [
      ['WhatsApp or email', true],
      ['Frequency', false],
    ],
    task: 'Add to new-listing broadcast',
  },
  waitlist: {
    where: 'Reserved & sold cards',
    fields: [
      ['Full name', true],
      ['Phone', true],
    ],
    task: 'Offer similar units',
  },
  site_visit: {
    where: 'Project pages · enquiry panel',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Preferred day', true],
    ],
    task: 'Confirm visit time',
  },
  register_interest: {
    where: 'Project pages · enquiry panel',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
    ],
    task: 'Call within 15 min',
  },
  launch_list: {
    where: 'Projects page · coming-soon projects',
    fields: [
      ['Full name', true],
      ['WhatsApp or email', true],
      ['Areas', false],
      ['Home types', false],
    ],
    task: 'Add to launch broadcast',
  },
  similar_projects: {
    where: 'Sold-out project pages',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
    ],
    task: 'Suggest similar projects',
  },
  resale: {
    where: 'Sold-out project pages',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
    ],
    task: 'Check resale units',
  },
  save_search: {
    where: 'Properties page',
    fields: [
      ['WhatsApp or email', true],
      ['Frequency', true],
    ],
    task: 'Send matching homes',
  },
  brief: {
    where: 'Properties page',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Brief', false],
    ],
    task: 'Prepare a shortlist',
  },
  meeting: {
    where: 'About · visit us',
    fields: [
      ['Full name', true],
      ['Phone / WhatsApp', true],
      ['Topic', true],
      ['Meeting type', true],
      ['Day', true],
    ],
    task: 'Confirm the meeting',
  },
  monthly_brief: {
    where: 'Insights · footer',
    fields: [
      ['WhatsApp or email', true],
      ['Topics', false],
      ['Frequency', true],
    ],
    task: 'Add to the monthly brief',
  },
} as const satisfies Partial<Record<CaptureFormKey, FormFacts>>;

export type InventoryForm = keyof typeof FORM_INVENTORY;
export const INVENTORY_FORMS = Object.keys(FORM_INVENTORY) as InventoryForm[];
export const isInventoryForm = (v: unknown): v is InventoryForm =>
  typeof v === 'string' && Object.hasOwn(FORM_INVENTORY, v);

// ── URL state ──────────────────────────────────────────────────────────────────────────────────────────────────

export type LeadGenQuery = {
  form: InventoryForm;
  /** '' (closed), 'new', or a campaign's ID. */
  campaign: string;
  /** '' or a tracked link's ID. */
  link: string;
  links: 'active' | 'archived';
  q: string;
};
export const DEFAULT_FORM: InventoryForm = 'general_enquiry';

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export function parseLeadGenQuery(params: Params): LeadGenQuery {
  const form = one(params.form);
  const campaign = one(params.campaign);
  const link = one(params.link);
  return {
    form: isInventoryForm(form) ? form : DEFAULT_FORM,
    campaign: campaign === 'new' || /^\d{1,9}$/.test(campaign) ? campaign : '',
    link: /^\d{1,9}$/.test(link) ? link : '',
    links: one(params.links) === 'archived' ? 'archived' : 'active',
    q: one(params.q).trim().slice(0, 80),
  };
}

export function leadGenHref(q: Partial<LeadGenQuery>, hash = ''): string {
  const p = new URLSearchParams();
  if (q.form && q.form !== DEFAULT_FORM) p.set('form', q.form);
  if (q.campaign) p.set('campaign', q.campaign);
  if (q.link) p.set('link', q.link);
  if (q.links === 'archived') p.set('links', 'archived');
  if (q.q) p.set('q', q.q);
  const s = p.toString();
  return `/admin/lead-capture${s ? `?${s}` : ''}${hash}`;
}

// ── The UTM builder ───────────────────────────────────────────────────────────────────────────────────────────

/** The builder's sources: the design's six, then LinkedIn, Telegram and X; then the offline and partner sources. */
export const LINK_SOURCES = [...BUILDER_SOURCES, ...OFFLINE_SOURCES] as const;
export type LinkSource = (typeof LINK_SOURCES)[number];
export const LINK_MEDIUMS = BUILDER_MEDIUMS;
export type LinkMedium = (typeof LINK_MEDIUMS)[number];

/** The placements of docs/lead-attribution.md §4 (a suggestion list: a placement is free text, e.g. "Billboard · Bole Road"). */
export const PLACEMENTS = [
  'TikTok bio',
  'Instagram bio',
  'Facebook post',
  'Instagram post',
  'TikTok video',
  'LinkedIn post',
  'Telegram channel post',
  'WhatsApp status',
  'WhatsApp group',
  'X post',
  'YouTube video',
  'Email newsletter',
  'SMS',
  'Billboard · [location]',
  'Brochure QR',
  'Sales gallery QR',
  'Exhibition QR',
  'Radio · [station]',
  'TV · [channel]',
  'Agent link · [Full name]',
] as const;

/** The design's `slug`: "Sky Living Nov" → "sky_living_nov". */
export const utmSlug = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** A short code: lower case letters, digits, "-" and "_" (src/server/attribution/record.ts `normalizeLinkCode`). */
export const codeOf = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 40);
export const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/;

/** The builder's link: the page with its UTM tags, as the design builds it (`link`). */
export function utmQuery(b: { source: string; medium: string; campaign: string; content: string }): string {
  return (
    `?utm_source=${b.source}&utm_medium=${b.medium}&utm_campaign=${utmSlug(b.campaign) || 'campaign'}` +
    (b.content ? `&utm_content=${utmSlug(b.content)}` : '')
  );
}

// ── Money ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** "ETB 41,200" (a cost per lead), "—" without a figure. */
export const etbText = (etb: number | null) =>
  etb === null || !Number.isFinite(etb) ? '—' : `ETB ${Math.round(etb).toLocaleString('en-US')}`;
/** Spend ÷ count, rounded as the source report's CSV rounds it; null without spend or without a count. */
export const costPer = (spend: number | null, n: number) => (spend === null || !n ? null : Math.round(spend / n));
/** "2026-10" → "Oct 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
}
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

// ── Campaign vocabulary ─────────────────────────────────────────────────────────────────────────────────────────

export const CAMPAIGN_OBJECTIVES = {
  leads: 'Leads',
  awareness: 'Awareness',
  traffic: 'Traffic',
  site_visits: 'Site visits',
  launch: 'Launch',
} as const;
export type CampaignObjective = keyof typeof CAMPAIGN_OBJECTIVES;

// ── View types ─────────────────────────────────────────────────────────────────────────────────────────────────

export type FormRow = {
  key: InventoryForm;
  name: string;
  where: string;
  route: string;
  leads: number;
  qual: number;
  on: boolean;
  fields: { n: string; r: boolean; d: string }[];
  task: string;
};

export type RuleRow = { key: string; ifText: string; then: string; on: boolean; editable: boolean };

export type SpendMonth = {
  month: string;
  label: string;
  amount: number | null;
  /** True when an import (the ad platform's figure) is used instead of the hand entry. */
  imported: boolean;
  leads: number;
  q: number;
  cpl: string;
  cpq: string;
};

export type CampaignRow = {
  id: number;
  name: string;
  utm: string;
  ch: string;
  status: 'Live' | 'Paused';
  pCls: string;
  l: number;
  q: number;
  w: string;
  v: number;
  r: number;
  s: number;
  /** "ETB 41,200", or "—" without spend. */
  cpq: string;
  cpl: string;
  spend: string;
  /** The editor's fields. */
  edit: {
    name: string;
    utm: string;
    platform: string;
    channel: string;
    channelLabel: string;
    projectId: string;
    objective: string;
    live: boolean;
    budget: string;
    startsOn: string;
    endsOn: string;
  };
  months: SpendMonth[];
  links: number;
};

export type LinkRow = {
  id: number;
  code: string;
  /** The short link, absolute: "https://galaxystar.et/go/tiktok-bio". */
  short: string;
  placement: string;
  destination: string;
  destinationLabel: string;
  campaignId: number | null;
  campaign: string;
  utmCampaign: string | null;
  source: string;
  medium: string;
  content: string;
  /** The landing page with the UTM tags, absolute. */
  url: string;
  clicks: number;
  leads: number;
  qualified: number;
  archived: boolean;
  createdText: string;
};

export type LeadGenKpis = {
  leads: string;
  delta: string;
  up: boolean;
  rate: string;
  sessions: string;
  median: string;
  sla: string;
  attributed: string;
  direct: string;
  duplicates: string;
};

export type Magnets = {
  brochure: { n: number; qual: number };
  plans: { n: number; qual: number };
  alerts: number;
  waitlist: number;
};

export type Option = { value: string; label: string };

export type LeadGenData = {
  query: LeadGenQuery;
  can: { forms: boolean; routing: boolean; campaigns: boolean };
  live: { on: number; all: number };
  kpis: LeadGenKpis;
  forms: FormRow[];
  /** The next lead's reference ("GS-000129"). */
  next: string;
  rules: RuleRow[];
  campaigns: CampaignRow[];
  links: LinkRow[];
  archivedCount: number;
  activeCount: number;
  magnets: Magnets;
  pages: Option[];
  projects: Option[];
  campaignOptions: { id: number; utm: string; name: string }[];
  /** The site's origin, "https://galaxystar.et" (SITE_URL). */
  site: string;
  /** Text matched by the search (forms, campaigns, links), for "No match" lines. */
  filtered: boolean;
};

/** What a write answers. */
export type LeadGenAnswer = {
  ok: boolean;
  message?: string;
  error?: string;
  errors?: Record<string, string>;
  id?: number;
  code?: string;
  short?: string;
};
