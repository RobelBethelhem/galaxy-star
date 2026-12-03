// The lead source classifier (docs/lead-attribution.md §3.2): where one visit came from. A pure function, shared by
// the browser (to decide when a new session starts), the server (touchpoints, POST /api/t and the lead intake) and the
// seed. The first rule that matches wins:
//   1. tracked link (/go/<code>)  2. UTM tags  3. ad click ID  4. in-app browser  5. referrer host  6. direct
// Raw values are returned alongside, so a touchpoint keeps them and history can be reclassified when the rules change:
// bump CLASSIFIER_VERSION with every rule change.
import type { LeadChannel, LeadSource } from '@/server/db/schema/_shared';
import type { Utm } from '@/server/db/schema/sales';
import {
  IN_APP_BROWSERS,
  channelFor,
  classifyHost,
  mediumClass,
  normalizeSource,
  type InApp,
  type SourceInfo,
} from './vocabulary';

export const CLASSIFIER_VERSION = 1;

/** Ad click IDs (§3.2 step 3), in the order they are tried. */
export const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'msclkid', 'ttclid', 'li_fat_id', 'twclid', 'fbclid'] as const;
export type ClickIdType = (typeof CLICK_IDS)[number];

const CLICK_SOURCE: Record<ClickIdType, [SourceInfo, LeadChannel]> = {
  gclid: [{ source: 'google', kind: 'search', detail: null }, 'paid_search'],
  gbraid: [{ source: 'google', kind: 'search', detail: null }, 'paid_search'],
  wbraid: [{ source: 'google', kind: 'search', detail: null }, 'paid_search'],
  msclkid: [{ source: 'other', kind: 'search', detail: 'bing' }, 'paid_search'],
  ttclid: [{ source: 'tiktok', kind: 'social', detail: null }, 'paid_social'],
  li_fat_id: [{ source: 'linkedin', kind: 'social', detail: null }, 'paid_social'],
  twclid: [{ source: 'x', kind: 'social', detail: null }, 'paid_social'],
  // Meta adds fbclid to ordinary post links too: on its own it means organic social, from Facebook or Instagram.
  fbclid: [{ source: 'facebook', kind: 'social', detail: null }, 'organic_social'],
};

/** A tracked link as stored (campaign_links + its campaign's utm_campaign). */
export type TrackedLink = {
  id?: number | null;
  source: string;
  medium: string;
  campaign?: string | null;
  content?: string | null;
  placement?: string | null;
};

/** What a visit carries. Every field is optional: an empty object is a direct visit. */
export type Signals = {
  link?: TrackedLink | null;
  utm?: Utm | null;
  /** Click ID parameters of the landing URL, by name. */
  clickIds?: Partial<Record<ClickIdType, string>> | null;
  userAgent?: string | null;
  /** The referring URL (or just its host). Our own site's referrers must be left out by the caller, or listed here: */
  referrer?: string | null;
  siteHosts?: readonly string[];
};

export type Rule = 'link' | 'utm' | 'click_id' | 'in_app' | 'referrer' | 'direct';

export type Classification = {
  source: LeadSource;
  channel: LeadChannel;
  campaign: string | null;
  content: string | null;
  term: string | null;
  /** The placement, referring host, or the unknown/other source's name. */
  sourceDetail: string | null;
  /** utm_medium or the tracked link's medium, lower case. */
  medium: string | null;
  /** The UTM tags as they arrived (trimmed, at most 120 characters each). */
  utm: Utm | null;
  clickIdType: ClickIdType | null;
  clickId: string | null;
  referrerHost: string | null;
  inApp: InApp | null;
  trackedLinkId: number | null;
  rule: Rule;
  version: number;
};

const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'] as const;
const clip = (v: string | null | undefined, n = 120) => {
  const t = v?.trim();
  return t ? t.slice(0, n) : null;
};
/** Campaign names compare in lower case, with spaces as underscores ("Sky Living Q4" → "sky_living_q4"). */
export const normalizeCampaign = (v: string | null | undefined): string | null =>
  clip(v)?.toLowerCase().replace(/\s+/g, '_') ?? null;
/** The key a campaign is matched on (the CrmLeadGen builder's slug): "bole-sky oct" and "Bole_Sky_Oct" are one. */
export const campaignKey = (v: string): string =>
  v
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** The UTM tags and click IDs of a URL or query string (path + query, a full URL, or "?a=b"). */
export function signalsFromUrl(url: string | null | undefined): Pick<Signals, 'utm' | 'clickIds'> {
  if (!url) return { utm: null, clickIds: null };
  const at = url.indexOf('?');
  const q = new URLSearchParams(at >= 0 ? url.slice(at + 1).replace(/#.*$/, '') : '');
  const utm: Utm = {};
  for (const k of UTM_KEYS) {
    const v = clip(q.get(`utm_${k}`));
    if (v) utm[k] = v;
  }
  const clickIds: Partial<Record<ClickIdType, string>> = {};
  for (const k of CLICK_IDS) {
    const v = clip(q.get(k), 255);
    if (v) clickIds[k] = v;
  }
  return {
    utm: Object.keys(utm).length ? utm : null,
    clickIds: Object.keys(clickIds).length ? clickIds : null,
  };
}

/** The host of a referrer (URL or host), lower case without `www.`; null when it is empty or our own site. */
export function referrerHostOf(referrer: string | null | undefined, siteHosts: readonly string[] = []): string | null {
  const raw = referrer?.trim();
  if (!raw) return null;
  let host: string;
  try {
    host = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? new URL(raw).hostname : raw.split(/[/?#:]/)[0]!;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  const own = siteHosts.map((h) =>
    h
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/:\d+$/, ''),
  );
  return own.includes(host) ? null : host.slice(0, 255);
}

export function inAppOf(userAgent: string | null | undefined): InApp | null {
  if (!userAgent) return null;
  return IN_APP_BROWSERS.find(([, re]) => re.test(userAgent))?.[0] ?? null;
}

/** Classifies one visit. */
export function classify(s: Signals): Classification {
  const utm = cleanUtm(s.utm);
  const clickIdType = CLICK_IDS.find((k) => s.clickIds?.[k]) ?? null;
  const referrerHost = referrerHostOf(s.referrer, s.siteHosts);
  const inApp = inAppOf(s.userAgent);
  const base = {
    campaign: null,
    content: null,
    term: null,
    sourceDetail: null,
    medium: null,
    utm,
    clickIdType,
    clickId: clickIdType ? clip(s.clickIds![clickIdType], 255) : null,
    referrerHost,
    inApp,
    trackedLinkId: null,
    version: CLASSIFIER_VERSION,
  };

  // 1. A tracked link: its own source, medium and campaign; the placement is the detail.
  const link = s.link;
  const linkSource = link ? normalizeSource(link.source) : null;
  if (link && linkSource) {
    const medium = clip(link.medium, 64)?.toLowerCase() ?? null;
    return {
      ...base,
      source: linkSource.source,
      channel: channelFor(linkSource, mediumClass(medium)),
      campaign: normalizeCampaign(link.campaign),
      content: clip(link.content)?.toLowerCase() ?? null,
      sourceDetail: clip(link.placement, 160) ?? linkSource.detail,
      medium,
      trackedLinkId: link.id ?? null,
      rule: 'link',
    };
  }

  // 2. UTM tags (utm_source=direct with no medium is no campaign at all).
  if (utm && (utm.source || utm.medium)) {
    const medium = utm.medium?.toLowerCase() ?? null;
    const cls = mediumClass(medium);
    let src = normalizeSource(utm.source);
    if (!src) {
      // A medium without a source: the click ID, in-app browser or referrer says which platform.
      src = clickIdType ? CLICK_SOURCE[clickIdType][0] : null;
      src ??= inApp ? IN_APP_BROWSERS.find(([k]) => k === inApp)![2] : null;
      src ??= referrerHost ? classifyHost(referrerHost) : null;
      src ??= { source: 'other', kind: 'unknown', detail: null };
    }
    if (src.kind !== 'direct' || (cls !== 'none' && cls !== 'unknown')) {
      // The tag decides: utm_source=facebook seen in Instagram's in-app browser stays Facebook.
      return {
        ...base,
        source: src.source,
        channel: channelFor(src, cls),
        campaign: normalizeCampaign(utm.campaign),
        content: clip(utm.content)?.toLowerCase() ?? null,
        term: clip(utm.term),
        sourceDetail: src.detail,
        medium,
        rule: 'utm',
      };
    }
  }

  // 3. Ad click IDs. fbclid: Instagram when the referrer or the in-app browser says so, else Facebook.
  if (clickIdType) {
    const [platform, channel] = CLICK_SOURCE[clickIdType];
    const instagram = clickIdType === 'fbclid' && (inApp === 'instagram' || hostIs(referrerHost, 'instagram'));
    const src: SourceInfo = instagram ? { source: 'instagram', kind: 'social', detail: null } : platform;
    return { ...base, source: src.source, channel, sourceDetail: src.detail, rule: 'click_id' };
  }

  // 4. In-app browsers: these apps often hide the referrer, so the user agent is the evidence.
  if (inApp) {
    const src = IN_APP_BROWSERS.find(([k]) => k === inApp)![2];
    return {
      ...base,
      source: src.source,
      channel: src.kind === 'messaging' ? 'messaging' : 'organic_social',
      sourceDetail: src.detail,
      rule: 'in_app',
    };
  }

  // 5. The referring site.
  if (referrerHost) {
    const src = classifyHost(referrerHost);
    return {
      ...base,
      source: src.source,
      channel: channelFor(src, 'none'),
      sourceDetail: src.detail,
      rule: 'referrer',
    };
  }

  // 6. Nothing: a direct visit (Telegram and WhatsApp usually send no referrer: their links must be tracked links).
  return { ...base, source: 'website', channel: 'direct', rule: 'direct' };
}

function hostIs(host: string | null, platform: LeadSource): boolean {
  return host !== null && classifyHost(host).source === platform;
}

function cleanUtm(utm: Utm | null | undefined): Utm | null {
  if (!utm) return null;
  const out: Utm = {};
  for (const k of UTM_KEYS) {
    const v = clip(utm[k]);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** Whether a classification carries a source of its own (anything but a direct visit). */
export const hasSource = (c: Pick<Classification, 'rule'>): boolean => c.rule !== 'direct';
