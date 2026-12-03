// What the Leads inbox renders (design/CrmLeads.dc.html `renderVals()`), as the server builds it
// (src/server/leads/inbox.ts) and the client island shows it (src/components/crm/leads/leads-inbox.tsx). Pure and
// browser-safe: types and the option lists both sides share.
import type { LeadChannel, LeadSource, LeadStage } from '@/server/db/schema/_shared';
import type { InboxTab } from './leads-query';

/** The SLA chip: `sla ok|warn|bad` and its text ("11 min left", "Breached 7 min", "Responded", "Auto nurture"). */
export type SlaView = { cls: string; text: string };

/** One row of the list (the design's `list` items). */
export type LeadRow = {
  id: string;
  name: string;
  ini: string;
  avCls: string;
  /** "GS-000131 · 4 min ago" */
  sub: string;
  srcLabel: string;
  srcCls: string;
  /** The original source in words, for the source chip's tooltip ("Instagram · paid social · bole-sky-oct"). */
  origin: string;
  interest: string;
  sla: SlaView;
  statusTxt: string;
  pCls: string;
  owner: string;
  /** leads.updated_at: a local change (patch) is shown until the server's copy moves on. */
  version: string;
};

export type Fact = { k: string; v: string };
export type JourneyKind = 'in' | 'f' | 'c' | 's' | 'ok';

/** The panel (the design's `d`). */
export type LeadDetail = {
  id: string;
  name: string;
  ini: string;
  avCls: string;
  where: string;
  lang: string;
  statusTxt: string;
  pCls: string;
  sla: SlaView;
  /** Full for the sales roles, masked otherwise (contactVisible). */
  phone: string;
  telHref: string | null;
  waHref: string | null;
  /** The owner select's value ('' · 'u:<id>' · 't:<id>') and the suggestion ("Hana G. · Bole Sky team"). */
  ownerVal: string;
  suggest: string;
  /** "Possible duplicate: Same phone as GS-000098 Tewodros A. (2025 enquiry, Ayat Townhomes)." */
  dup: { text: string; withId: string; withName: string; earlier: boolean } | null;
  /** "Captured on the website", or "Added in the CRM" for a staff-created lead. */
  heading: string;
  form: string;
  /** The design's nine facts (Source … Consent). */
  facts: Fact[];
  /** Where they came from, in detail (docs/lead-attribution.md §1): an addition to the design's facts. */
  origin: Fact[];
  visits: string;
  journey: { t: string; w: string; kind: JourneyKind }[];
  notes: { who: string; t: string }[];
  stage: LeadStage;
  /** May the user act on this lead's pipeline (log contact, qualify, notes)? */
  canEdit: boolean;
  version: string;
};

export type OwnerOption = { value: string; label: string };
export type RuleSwitch = { key: string; t: string; d: string; on: boolean };
export type TabView = { key: InboxTab; label: string; n: number };
export type InboxKpis = { newToday: string; unassigned: string; median: string; risk: string; conversion: string };
export type OptionGroup = { label: string; options: { value: string; label: string }[] };

export type InboxPerms = {
  assign: boolean;
  merge: boolean;
  routing: boolean;
  create: boolean;
  export: boolean;
  contactVisible: boolean;
};

export type InboxData = {
  rows: LeadRow[];
  /** Matching leads, when the list was cut at its limit. */
  total: number;
  tabs: TabView[];
  kpis: InboxKpis;
  detail: LeadDetail | null;
  rules: RuleSwitch[];
  owners: OwnerOption[];
  cameFrom: OptionGroup[];
  projects: OwnerOption[];
  perms: InboxPerms;
};

/** What a successful action changes on screen, until the refreshed server data arrives. */
export type LeadPatch = {
  row?: Partial<LeadRow>;
  detail?: Partial<LeadDetail>;
  /** Notes and next steps just saved, added after the panel's own. */
  notesAdded?: LeadDetail['notes'];
};

export type ActionResult =
  | { ok: true; message: string; id?: string; patch?: LeadPatch }
  | { ok: false; error: string; message?: string; errors?: Record<string, string> };

// ── Options both sides share ──────────────────────────────────────────────────────────────────────────────────

/** The design's "Next step" options; the server turns each into a task (src/server/leads/manage.ts). */
export const NEXT_STEPS = [
  'Call back today 16:00',
  'WhatsApp tomorrow 10:00',
  'Book a site visit',
  'Send payment plan',
  'Video call (diaspora)',
] as const;
export type NextStep = (typeof NEXT_STEPS)[number];

/**
 * "How did they hear about us?" for staff-created leads (docs/lead-attribution.md §5): the controlled vocabulary of
 * sources (no free-typed sources), each with its channel. Staff can't tell an ad from a post, so social platforms are
 * recorded as organic social.
 */
export const HEARD_OPTIONS = {
  walk_in: { label: 'Walk-in (sales gallery or site)', source: 'walk_in', channel: 'offline' },
  phone: { label: 'Phone call', source: 'phone', channel: 'offline' },
  exhibition: { label: 'Exhibition or event', source: 'exhibition', channel: 'offline' },
  referral: { label: 'Referred by a person', source: 'referral', channel: 'referral' },
  broker: { label: 'Broker or partner', source: 'partner', channel: 'referral' },
  billboard: { label: 'Billboard, brochure or print', source: 'print_outdoor', channel: 'offline' },
  radio_tv: { label: 'Radio or TV', source: 'radio_tv', channel: 'offline' },
  facebook: { label: 'Facebook', source: 'facebook', channel: 'organic_social' },
  instagram: { label: 'Instagram', source: 'instagram', channel: 'organic_social' },
  tiktok: { label: 'TikTok', source: 'tiktok', channel: 'organic_social' },
  linkedin: { label: 'LinkedIn', source: 'linkedin', channel: 'organic_social' },
  youtube: { label: 'YouTube', source: 'youtube', channel: 'organic_social' },
  x: { label: 'X (Twitter)', source: 'x', channel: 'organic_social' },
  telegram: { label: 'Telegram', source: 'telegram', channel: 'messaging' },
  whatsapp: { label: 'WhatsApp', source: 'whatsapp', channel: 'messaging' },
  google: { label: 'Google search', source: 'google', channel: 'organic_search' },
  website: { label: 'Our website', source: 'website', channel: 'direct' },
  email: { label: 'Email', source: 'email', channel: 'email' },
  sms: { label: 'Text message (SMS)', source: 'sms', channel: 'sms' },
  other: { label: 'Other (say where in the detail)', source: 'other', channel: 'other' },
} as const satisfies Record<string, { label: string; source: LeadSource; channel: LeadChannel }>;
export type HeardKey = keyof typeof HEARD_OPTIONS;

/** Field messages of the "New lead" form (server and client). */
export const NEW_LEAD_MSG = {
  name: 'Please enter their name.',
  contact: 'Enter a phone number or an email.',
  phone: 'Enter a number we can reach them on.',
  email: 'Enter a valid email.',
  heard: 'Choose how they heard about us.',
  detail: 'Keep the detail under 160 characters.',
} as const;
