// The controlled vocabulary of lead source attribution (docs/lead-attribution.md §3.2 and §4): which raw values mean
// which platform, which mediums mean which kind of channel, and the hosts of referring sites. Shared by the classifier
// (browser, intake, seed) and, later, the CrmLeadGen link builder. Everything is lower case.
import type { LeadChannel, LeadSource } from '@/server/db/schema/_shared';

/** What kind of place a source is; decides the channel together with the medium. */
export type SourceKind =
  | 'social'
  | 'search'
  | 'messaging'
  | 'email'
  | 'sms'
  | 'offline'
  | 'partner'
  | 'referral'
  | 'ai'
  | 'direct'
  | 'unknown';

/** A normalised source: the platform (a `lead_source`), its kind and, for `other`, which one it was. */
export type SourceInfo = { source: LeadSource; kind: SourceKind; detail: string | null };

/** The CrmLeadGen builder's source list: the design's six, plus LinkedIn, Telegram and X (CLAUDE.md, 4 Nov 2026). */
export const BUILDER_SOURCES = [
  'instagram',
  'facebook',
  'tiktok',
  'google',
  'whatsapp',
  'youtube',
  'linkedin',
  'telegram',
  'x',
] as const satisfies readonly LeadSource[];
/** The builder's medium list: the design's five, plus email, sms and referral (docs/lead-attribution.md §4). */
export const BUILDER_MEDIUMS = [
  'paid_social',
  'organic_social',
  'cpc',
  'qr',
  'bio_link',
  'email',
  'sms',
  'referral',
] as const;
/** Sources for offline placements (billboards, brochures, radio, TV) and partner links, with medium `qr` or `referral`. */
export const OFFLINE_SOURCES = ['print_outdoor', 'radio_tv', 'partner'] as const satisfies readonly LeadSource[];

/** The kind of each platform in `lead_source`. */
export const KIND_OF_SOURCE: Record<LeadSource, SourceKind> = {
  website: 'direct',
  facebook: 'social',
  instagram: 'social',
  tiktok: 'social',
  google: 'search',
  youtube: 'social',
  linkedin: 'social',
  whatsapp: 'messaging',
  referral: 'referral',
  walk_in: 'offline',
  phone: 'offline',
  exhibition: 'offline',
  other: 'unknown',
  telegram: 'messaging',
  x: 'social',
  email: 'email',
  sms: 'sms',
  radio_tv: 'offline',
  print_outdoor: 'offline',
  partner: 'partner',
};

/** Raw utm_source values (and hosts) that mean a `lead_source` platform: `fb`, `Facebook`, `facebook.com` → facebook. */
const SOURCE_ALIASES: Partial<Record<LeadSource, readonly string[]>> = {
  facebook: ['facebook', 'fb', 'meta', 'messenger', 'facebook.com', 'fb.com', 'fb.me', 'messenger.com'],
  instagram: ['instagram', 'ig', 'insta', 'instagram.com'],
  tiktok: ['tiktok', 'tik_tok', 'tik-tok', 'tt', 'tiktok.com'],
  google: ['google', 'google.com', 'adwords', 'googleads', 'google_ads', 'google-ads', 'gads'],
  youtube: ['youtube', 'yt', 'youtube.com', 'youtu.be'],
  linkedin: ['linkedin', 'li', 'lnkd', 'linkedin.com', 'lnkd.in'],
  whatsapp: ['whatsapp', 'wa', 'whatsapp.com', 'wa.me'],
  telegram: ['telegram', 'tg', 't.me', 'telegram.me', 'telegram.org'],
  x: ['x', 'twitter', 'tw', 'x.com', 'twitter.com', 't.co'],
  email: ['email', 'e-mail', 'e_mail'],
  sms: ['sms', 'text', 'text_message'],
  radio_tv: ['radio_tv', 'radio', 'tv', 'television'],
  print_outdoor: [
    'print_outdoor',
    'print',
    'billboard',
    'outdoor',
    'ooh',
    'flyer',
    'brochure',
    'poster',
    'magazine',
    'newspaper',
  ],
  partner: ['partner', 'broker', 'agent', 'affiliate'],
  referral: ['referral'],
  exhibition: ['exhibition', 'expo'],
  walk_in: ['walk_in', 'walk-in', 'walkin'],
  website: ['direct', '(direct)', 'website'],
};

/** Known places that are not a `lead_source` of their own: stored as `other` with the name in source_detail. */
const OTHER_SOURCES: Record<string, { kind: SourceKind; aliases: readonly string[] }> = {
  bing: { kind: 'search', aliases: ['bing', 'bing.com', 'microsoft', 'msn'] },
  duckduckgo: { kind: 'search', aliases: ['duckduckgo', 'ddg', 'duckduckgo.com'] },
  yahoo: { kind: 'search', aliases: ['yahoo', 'yahoo.com', 'search.yahoo.com'] },
  yandex: { kind: 'search', aliases: ['yandex', 'yandex.ru', 'yandex.com'] },
  baidu: { kind: 'search', aliases: ['baidu', 'baidu.com'] },
  ecosia: { kind: 'search', aliases: ['ecosia', 'ecosia.org'] },
  brave: { kind: 'search', aliases: ['brave', 'search.brave.com'] },
  snapchat: { kind: 'social', aliases: ['snapchat', 'snap', 'snapchat.com'] },
  pinterest: { kind: 'social', aliases: ['pinterest', 'pinterest.com'] },
  reddit: { kind: 'social', aliases: ['reddit', 'reddit.com'] },
  threads: { kind: 'social', aliases: ['threads', 'threads.net', 'threads.com'] },
  chatgpt: { kind: 'ai', aliases: ['chatgpt', 'chatgpt.com', 'chat.openai.com', 'openai'] },
  perplexity: { kind: 'ai', aliases: ['perplexity', 'perplexity.ai'] },
  gemini: { kind: 'ai', aliases: ['gemini', 'gemini.google.com'] },
  copilot: { kind: 'ai', aliases: ['copilot', 'copilot.microsoft.com'] },
  claude: { kind: 'ai', aliases: ['claude', 'claude.ai'] },
};

const ALIAS = new Map<string, SourceInfo>();
for (const [source, aliases] of Object.entries(SOURCE_ALIASES) as [LeadSource, string[]][]) {
  for (const a of aliases) ALIAS.set(a, { source, kind: KIND_OF_SOURCE[source], detail: null });
}
for (const [name, { kind, aliases }] of Object.entries(OTHER_SOURCES)) {
  for (const a of aliases) ALIAS.set(a, { source: 'other', kind, detail: name });
}

/** Lower case, without spaces at the ends, a protocol, `www.` or a path: "https://www.Facebook.com/x" → "facebook.com". */
export function cleanSourceValue(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .slice(0, 64);
}

/** A utm_source value → the platform. Hosts are matched like referrers; unknown values become `other` + the value. */
export function normalizeSource(raw: string | null | undefined): SourceInfo | null {
  const key = raw ? cleanSourceValue(raw) : '';
  if (!key) return null;
  const known = ALIAS.get(key);
  if (known) return known;
  if (key.includes('.')) {
    const host = classifyHost(key);
    if (host.kind !== 'referral') return host;
  }
  return { source: 'other', kind: 'unknown', detail: key };
}

/** The medium classes the channel rules use. */
export type MediumClass =
  | 'paid_social'
  | 'cpc'
  | 'paid'
  | 'organic_social'
  | 'bio_link'
  | 'qr'
  | 'email'
  | 'sms'
  | 'referral'
  | 'lead_ads'
  | 'offline'
  | 'organic'
  | 'none'
  | 'unknown';

const MEDIUM_ALIASES: Record<Exclude<MediumClass, 'unknown'>, readonly string[]> = {
  paid_social: ['paid_social', 'paidsocial', 'paid-social', 'social_paid', 'social-paid', 'paid social', 'social_ads'],
  cpc: ['cpc', 'ppc', 'paid_search', 'paidsearch', 'paid-search', 'sem'],
  paid: [
    'paid',
    'ads',
    'ad',
    'cpm',
    'cpv',
    'display',
    'banner',
    'sponsored',
    'paid_video',
    'video_ad',
    'retargeting',
    'remarketing',
  ],
  organic_social: [
    'organic_social',
    'organic-social',
    'social',
    'social_organic',
    'social-organic',
    'social_media',
    'social-media',
    'socialmedia',
    'social_network',
    'sm',
    'post',
    'story',
    'reel',
    'status',
  ],
  bio_link: ['bio_link', 'bio-link', 'biolink', 'bio', 'link_in_bio', 'linkinbio'],
  qr: ['qr', 'qrcode', 'qr_code', 'qr-code'],
  email: ['email', 'e-mail', 'e_mail', 'newsletter'],
  sms: ['sms', 'text'],
  referral: ['referral', 'referrer', 'affiliate', 'partner', 'share', 'shared'],
  lead_ads: ['lead_ads', 'lead_ad', 'leadads', 'lead-ads', 'lead_gen', 'leadgen', 'lead-gen', 'instant_form'],
  offline: [
    'offline',
    'print',
    'billboard',
    'outdoor',
    'ooh',
    'radio',
    'tv',
    'flyer',
    'brochure',
    'event',
    'exhibition',
    'vanity',
  ],
  organic: ['organic', 'seo', 'search', 'organic_search'],
  none: ['none', '(none)', 'direct', '(direct)', '(not set)'],
};
const MEDIUM = new Map<string, MediumClass>();
for (const [cls, aliases] of Object.entries(MEDIUM_ALIASES) as [MediumClass, string[]][]) {
  for (const a of aliases) MEDIUM.set(a, cls);
}

export function mediumClass(raw: string | null | undefined): MediumClass {
  const key = raw?.trim().toLowerCase();
  if (!key) return 'none';
  return MEDIUM.get(key) ?? 'unknown';
}

const isPaid = (m: MediumClass) => m === 'paid_social' || m === 'cpc' || m === 'paid';

/** Source + medium → channel (GA4's default channel grouping, plus messaging and offline; first rule that fits). */
export function channelFor(s: SourceInfo, m: MediumClass): LeadChannel {
  if (m === 'lead_ads') return 'lead_ads';
  if (m === 'email' || (s.kind === 'email' && !isPaid(m))) return 'email';
  if (m === 'sms' || s.kind === 'sms') return 'sms';
  if (m === 'qr' || m === 'offline' || s.kind === 'offline') return 'offline';
  if (m === 'paid_social') return 'paid_social';
  if (m === 'cpc' || m === 'paid') {
    if (s.kind === 'search') return 'paid_search';
    if (s.kind === 'social' || s.kind === 'messaging') return 'paid_social';
    return m === 'cpc' ? 'paid_search' : 'other';
  }
  if (s.kind === 'ai') return 'ai_referral';
  if (s.kind === 'messaging') return 'messaging';
  if (m === 'organic_social' || m === 'bio_link' || s.kind === 'social') return 'organic_social';
  if (s.kind === 'search') return 'organic_search';
  if (m === 'referral' || s.kind === 'referral' || s.kind === 'partner') return 'referral';
  if (s.kind === 'direct') return 'direct';
  return 'other';
}

// ── Referring hosts (§3.2 step 5) ────────────────────────────────────────────────────────────────────────────────
type HostRule = [domains: readonly string[], info: SourceInfo];
const info = (source: LeadSource, kind: SourceKind, detail: string | null = null): SourceInfo => ({
  source,
  kind,
  detail,
});

/** In order: AI assistants and webmail before the search engine that hosts them, then social, messaging, search. */
const HOST_RULES: HostRule[] = [
  [['chatgpt.com', 'chat.openai.com'], info('other', 'ai', 'chatgpt.com')],
  [['perplexity.ai'], info('other', 'ai', 'perplexity.ai')],
  [['gemini.google.com'], info('other', 'ai', 'gemini.google.com')],
  [['copilot.microsoft.com'], info('other', 'ai', 'copilot.microsoft.com')],
  [['claude.ai'], info('other', 'ai', 'claude.ai')],
  [['mail.google.com', 'com.google.android.gm'], info('email', 'email', 'gmail')],
  [['outlook.live.com', 'outlook.office.com', 'outlook.office365.com'], info('email', 'email', 'outlook')],
  [['mail.yahoo.com'], info('email', 'email', 'yahoo mail')],
  [
    ['facebook.com', 'fb.com', 'fb.me', 'messenger.com', 'com.facebook.katana', 'com.facebook.orca'],
    info('facebook', 'social'),
  ],
  [['instagram.com', 'com.instagram.android'], info('instagram', 'social')],
  [['tiktok.com', 'com.zhiliaoapp.musically', 'com.ss.android.ugc.trill'], info('tiktok', 'social')],
  [['linkedin.com', 'lnkd.in', 'com.linkedin.android'], info('linkedin', 'social')],
  [['t.co', 'x.com', 'twitter.com', 'com.twitter.android'], info('x', 'social')],
  [['youtube.com', 'youtu.be', 'com.google.android.youtube'], info('youtube', 'social')],
  [['snapchat.com'], info('other', 'social', 'snapchat')],
  [['pinterest.com'], info('other', 'social', 'pinterest')],
  [['reddit.com'], info('other', 'social', 'reddit')],
  [['threads.net', 'threads.com'], info('other', 'social', 'threads')],
  [['t.me', 'telegram.me', 'telegram.org', 'org.telegram.messenger'], info('telegram', 'messaging')],
  [['whatsapp.com', 'wa.me', 'com.whatsapp'], info('whatsapp', 'messaging')],
  [['com.google.android.googlequicksearchbox'], info('google', 'search')],
  [['bing.com'], info('other', 'search', 'bing')],
  [['duckduckgo.com'], info('other', 'search', 'duckduckgo')],
  [['search.yahoo.com', 'yahoo.com'], info('other', 'search', 'yahoo')],
  [['ecosia.org'], info('other', 'search', 'ecosia')],
  [['search.brave.com'], info('other', 'search', 'brave')],
  [['baidu.com'], info('other', 'search', 'baidu')],
  [['startpage.com'], info('other', 'search', 'startpage')],
  [['naver.com'], info('other', 'search', 'naver')],
];
/** google.com, google.com.et, google.co.uk… */
const GOOGLE = /(^|\.)google\.(com?\.)?[a-z]{2,3}$/;
/** yandex.ru, yandex.com… */
const YANDEX = /(^|\.)yandex\.[a-z]{2,3}$/;

const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** A referring host → the platform; any other site is a referral with its host as the detail. */
export function classifyHost(rawHost: string): SourceInfo {
  const host = rawHost.toLowerCase().replace(/^www\./, '');
  for (const [domains, i] of HOST_RULES) if (domains.some((d) => onDomain(host, d))) return i;
  if (GOOGLE.test(host)) return info('google', 'search');
  if (YANDEX.test(host)) return info('other', 'search', 'yandex');
  return info('referral', 'referral', host.slice(0, 160));
}

// ── In-app browsers (§3.2 step 4) ────────────────────────────────────────────────────────────────────────────────
export type InApp = 'instagram' | 'facebook' | 'tiktok' | 'linkedin' | 'snapchat' | 'telegram' | 'x';
/** Instagram first: its user agent can also carry Facebook's markers. */
export const IN_APP_BROWSERS: [InApp, RegExp, SourceInfo][] = [
  ['instagram', /\bInstagram\b/, info('instagram', 'social')],
  ['facebook', /\bFBAN\/|\bFBAV\/|\bFB_IAB\/|\bFBIOS\b|\bFB4A\b|\bMessengerForiOS\b/, info('facebook', 'social')],
  ['tiktok', /musical_ly|BytedanceWebview|\bTikTok\b/, info('tiktok', 'social')],
  ['linkedin', /LinkedInApp/, info('linkedin', 'social')],
  ['snapchat', /Snapchat/, info('other', 'social', 'snapchat')],
  ['telegram', /Telegram-Android\//, info('telegram', 'messaging')],
  ['x', /TwitterAndroid|Twitter for (?:iPhone|iPad|Android)/, info('x', 'social')],
];

/** Human labels for reports and the journey ("Landed from Instagram · paid social"). */
export const SOURCE_LABELS: Record<LeadSource, string> = {
  website: 'Website',
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  google: 'Google',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  whatsapp: 'WhatsApp',
  referral: 'Referral',
  walk_in: 'Walk-in',
  phone: 'Phone',
  exhibition: 'Exhibition',
  other: 'Other',
  telegram: 'Telegram',
  x: 'X',
  email: 'Email',
  sms: 'SMS',
  radio_tv: 'Radio / TV',
  print_outdoor: 'Print / outdoor',
  partner: 'Partner',
};
export const CHANNEL_LABELS: Record<LeadChannel, string> = {
  direct: 'direct',
  organic_search: 'organic search',
  paid_search: 'paid search',
  organic_social: 'organic social',
  paid_social: 'paid social',
  lead_ads: 'lead ads',
  messaging: 'messaging',
  email: 'email',
  sms: 'SMS',
  referral: 'referral',
  ai_referral: 'AI referral',
  offline: 'offline',
  other: 'other',
};
