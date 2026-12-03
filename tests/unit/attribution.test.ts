// Lead source attribution (docs/lead-attribution.md §3.2): the versioned classifier, its controlled vocabulary, the
// session rules, the bot filter, the tracked-link redirect target and the journey wording.
import { describe, expect, it } from 'vitest';
import {
  CLASSIFIER_VERSION,
  campaignKey,
  classify,
  inAppOf,
  referrerHostOf,
  signalsFromUrl,
  type Signals,
} from '@/lib/attribution/classify';
import { SESSION_TIMEOUT_MS, continuesSession, sessionKey, type StoredSession } from '@/lib/attribution/session';
import { channelFor, classifyHost, mediumClass, normalizeSource } from '@/lib/attribution/vocabulary';
import { isAutomated, isAutomatedUserAgent } from '@/server/attribution/bots';
import { isSitePath, trackedDestination } from '@/server/attribution/go';
import { arrivalText, pageLabel } from '@/server/attribution/journey';
import { earliestTouchpoint } from '@/server/attribution/lead';
import { clampTime, entityOfPath, normalizeLinkCode } from '@/server/attribution/record';

const UA = {
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  instagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 302.0.0.23.114 (iPhone14,2; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 521470935)',
  facebookIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBDV/iPhone14,2;FBMD/iPhone;FBSN/iOS;FBSV/17.0;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]',
  facebookAndroid:
    'Mozilla/5.0 (Linux; Android 13; SM-S901B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.6045.66 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/441.0.0.23.105;]',
  tiktok:
    'Mozilla/5.0 (Linux; Android 12; SM-A525F Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/115.0.5790.166 Mobile Safari/537.36 trill_310303 JsSdk/1.0 NetType/WIFI Channel/googleplay AppName/musical_ly app_version/31.3.3 ByteLocale/en Region/ET BytedanceWebview/d8a21c6',
  linkedin:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.6',
  snapchat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.55.0.47 (like Safari/8617.1.17.10.12, panda)',
  telegram:
    'Mozilla/5.0 (Linux; Android 13; SM-A525F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Mobile Safari/537.36 Telegram-Android/10.2.5 (Samsung SM-A525F; Android 13; SDK 33; HIGH)',
  cubot:
    'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
};

type Expected = {
  source: string;
  channel: string;
  rule?: string;
  campaign?: string | null;
  sourceDetail?: string | null;
};
const cases: [name: string, signals: Signals, expected: Expected][] = [
  // 1. Tracked links win over everything.
  [
    'TikTok bio tracked link',
    {
      link: { id: 3, source: 'tiktok', medium: 'bio_link', campaign: 'sarbet_offplan', placement: 'TikTok bio' },
      utm: { source: 'tiktok', medium: 'bio_link', campaign: 'sarbet_offplan' },
      userAgent: UA.tiktok,
    },
    {
      source: 'tiktok',
      channel: 'organic_social',
      rule: 'link',
      campaign: 'sarbet_offplan',
      sourceDetail: 'TikTok bio',
    },
  ],
  [
    'billboard QR tracked link',
    { link: { source: 'print_outdoor', medium: 'qr', campaign: 'sky_living_q4', placement: 'Billboard · [location]' } },
    { source: 'print_outdoor', channel: 'offline', rule: 'link', sourceDetail: 'Billboard · [location]' },
  ],
  [
    'a tracked link beats other UTM tags in the URL',
    {
      link: { source: 'telegram', medium: 'organic_social', placement: 'Telegram channel post' },
      utm: { source: 'google' },
    },
    { source: 'telegram', channel: 'messaging', rule: 'link' },
  ],
  [
    'an agent link',
    { link: { source: 'partner', medium: 'referral', placement: 'Agent link · [Full name]' } },
    { source: 'partner', channel: 'referral', sourceDetail: 'Agent link · [Full name]' },
  ],
  // 2. UTM tags, through the controlled vocabulary.
  [
    'Instagram paid social',
    { utm: { source: 'instagram', medium: 'paid_social', campaign: 'bole-sky-oct' } },
    { source: 'instagram', channel: 'paid_social', rule: 'utm', campaign: 'bole-sky-oct' },
  ],
  [
    'Facebook ad (capitalised, fbclid too)',
    { utm: { source: 'Facebook', medium: 'paid_social', campaign: 'Diaspora Q4' }, clickIds: { fbclid: 'IwAR0abc' } },
    { source: 'facebook', channel: 'paid_social', rule: 'utm', campaign: 'diaspora_q4' },
  ],
  ['fb alias', { utm: { source: 'fb', medium: 'social' } }, { source: 'facebook', channel: 'organic_social' }],
  ['facebook.com alias', { utm: { source: 'facebook.com' } }, { source: 'facebook', channel: 'organic_social' }],
  [
    'l.facebook.com host',
    { utm: { source: 'https://l.facebook.com/' } },
    { source: 'facebook', channel: 'organic_social' },
  ],
  ['ig alias', { utm: { source: 'IG', medium: 'story' } }, { source: 'instagram', channel: 'organic_social' }],
  [
    'Google Ads',
    { utm: { source: 'google', medium: 'cpc', campaign: 'summit-launch' } },
    { source: 'google', channel: 'paid_search' },
  ],
  [
    'Google organic (sample lead)',
    { utm: { source: 'google', medium: 'organic' } },
    { source: 'google', channel: 'organic_search' },
  ],
  [
    'LinkedIn organic (sample lead)',
    { utm: { source: 'linkedin', medium: 'organic' } },
    { source: 'linkedin', channel: 'organic_social' },
  ],
  [
    'WhatsApp referral (sample lead)',
    { utm: { source: 'whatsapp', medium: 'referral' } },
    { source: 'whatsapp', channel: 'messaging' },
  ],
  ['Telegram post', { utm: { source: 'tg', medium: 'organic_social' } }, { source: 'telegram', channel: 'messaging' }],
  [
    'Telegram ad',
    { utm: { source: 'telegram', medium: 'paid_social' } },
    { source: 'telegram', channel: 'paid_social' },
  ],
  [
    'YouTube video ad (sample lead)',
    { utm: { source: 'youtube', medium: 'paid_video' } },
    { source: 'youtube', channel: 'paid_social' },
  ],
  ['X / Twitter', { utm: { source: 'twitter', medium: 'cpc' } }, { source: 'x', channel: 'paid_social' }],
  [
    'TikTok bio link',
    { utm: { source: 'tiktok', medium: 'bio_link' } },
    { source: 'tiktok', channel: 'organic_social' },
  ],
  ['lead ads', { utm: { source: 'facebook', medium: 'lead_ads' } }, { source: 'facebook', channel: 'lead_ads' }],
  ['email', { utm: { source: 'email', medium: 'email' } }, { source: 'email', channel: 'email' }],
  [
    'newsletter by medium',
    { utm: { source: 'newsletter', medium: 'email' } },
    { source: 'other', channel: 'email', sourceDetail: 'newsletter' },
  ],
  ['sms', { utm: { source: 'sms', medium: 'sms' } }, { source: 'sms', channel: 'sms' }],
  ['radio vanity address', { utm: { source: 'radio', medium: 'offline' } }, { source: 'radio_tv', channel: 'offline' }],
  ['QR on a flyer', { utm: { source: 'flyer', medium: 'qr' } }, { source: 'print_outdoor', channel: 'offline' }],
  [
    'Bing Ads',
    { utm: { source: 'bing', medium: 'cpc' } },
    { source: 'other', channel: 'paid_search', sourceDetail: 'bing' },
  ],
  [
    'an unknown source',
    { utm: { source: 'newsletter' } },
    { source: 'other', channel: 'other', sourceDetail: 'newsletter' },
  ],
  [
    'a partner site by host',
    { utm: { source: 'example-partner.com', medium: 'referral' } },
    { source: 'other', channel: 'referral' },
  ],
  [
    'a medium without a source',
    { utm: { medium: 'qr', campaign: 'open_house_nov' } },
    { source: 'other', channel: 'offline' },
  ],
  [
    'a medium without a source, in Instagram',
    { utm: { medium: 'paid_social' }, userAgent: UA.instagram },
    { source: 'instagram', channel: 'paid_social', rule: 'utm' },
  ],
  [
    'utm_source=direct is no campaign',
    { utm: { source: 'direct', medium: 'none' } },
    { source: 'website', channel: 'direct', rule: 'direct' },
  ],
  [
    'the UTM tag decides even in another app',
    { utm: { source: 'facebook', medium: 'paid_social' }, userAgent: UA.instagram },
    { source: 'facebook', channel: 'paid_social' },
  ],
  // 3. Ad click IDs.
  [
    'Instagram in-app + fbclid, no UTM (§11)',
    { clickIds: { fbclid: 'PAZXh0bgNhZW0' }, userAgent: UA.instagram },
    { source: 'instagram', channel: 'organic_social', rule: 'click_id' },
  ],
  [
    'fbclid + Instagram referrer',
    { clickIds: { fbclid: 'x' }, referrer: 'https://l.instagram.com/' },
    { source: 'instagram', channel: 'organic_social', rule: 'click_id' },
  ],
  [
    'fbclid alone',
    { clickIds: { fbclid: 'x' }, userAgent: UA.chrome },
    { source: 'facebook', channel: 'organic_social', rule: 'click_id' },
  ],
  ['gclid', { clickIds: { gclid: 'Cj0KCQ' } }, { source: 'google', channel: 'paid_search', rule: 'click_id' }],
  ['gbraid', { clickIds: { gbraid: 'x' } }, { source: 'google', channel: 'paid_search' }],
  ['wbraid', { clickIds: { wbraid: 'x' } }, { source: 'google', channel: 'paid_search' }],
  ['msclkid', { clickIds: { msclkid: 'x' } }, { source: 'other', channel: 'paid_search', sourceDetail: 'bing' }],
  ['ttclid', { clickIds: { ttclid: 'x' }, userAgent: UA.tiktok }, { source: 'tiktok', channel: 'paid_social' }],
  ['li_fat_id', { clickIds: { li_fat_id: 'x' } }, { source: 'linkedin', channel: 'paid_social' }],
  ['twclid', { clickIds: { twclid: 'x' } }, { source: 'x', channel: 'paid_social' }],
  ['gclid before fbclid', { clickIds: { fbclid: 'a', gclid: 'b' } }, { source: 'google', channel: 'paid_search' }],
  // 4. In-app browsers.
  ['Instagram in-app', { userAgent: UA.instagram }, { source: 'instagram', channel: 'organic_social', rule: 'in_app' }],
  [
    'Facebook in-app (iOS)',
    { userAgent: UA.facebookIos },
    { source: 'facebook', channel: 'organic_social', rule: 'in_app' },
  ],
  ['Facebook in-app (Android)', { userAgent: UA.facebookAndroid }, { source: 'facebook', channel: 'organic_social' }],
  ['TikTok in-app', { userAgent: UA.tiktok }, { source: 'tiktok', channel: 'organic_social' }],
  ['LinkedIn in-app', { userAgent: UA.linkedin }, { source: 'linkedin', channel: 'organic_social' }],
  [
    'Snapchat in-app',
    { userAgent: UA.snapchat },
    { source: 'other', channel: 'organic_social', sourceDetail: 'snapchat' },
  ],
  ['Telegram in-app (Android)', { userAgent: UA.telegram }, { source: 'telegram', channel: 'messaging' }],
  [
    'the app beats its referrer',
    { userAgent: UA.instagram, referrer: 'https://l.facebook.com/' },
    { source: 'instagram', channel: 'organic_social', rule: 'in_app' },
  ],
  // 5. Referrers.
  [
    'l.facebook.com',
    { referrer: 'https://l.facebook.com/', userAgent: UA.chrome },
    { source: 'facebook', channel: 'organic_social', rule: 'referrer' },
  ],
  ['lm.facebook.com', { referrer: 'https://lm.facebook.com/' }, { source: 'facebook', channel: 'organic_social' }],
  ['m.facebook.com', { referrer: 'https://m.facebook.com/' }, { source: 'facebook', channel: 'organic_social' }],
  ['instagram.com', { referrer: 'https://www.instagram.com/' }, { source: 'instagram', channel: 'organic_social' }],
  ['tiktok.com', { referrer: 'https://www.tiktok.com/' }, { source: 'tiktok', channel: 'organic_social' }],
  ['lnkd.in', { referrer: 'https://lnkd.in/abc' }, { source: 'linkedin', channel: 'organic_social' }],
  ['t.co', { referrer: 'https://t.co/xyz' }, { source: 'x', channel: 'organic_social' }],
  ['youtube.com', { referrer: 'https://m.youtube.com/' }, { source: 'youtube', channel: 'organic_social' }],
  ['t.me', { referrer: 'https://t.me/' }, { source: 'telegram', channel: 'messaging' }],
  ['web.whatsapp.com', { referrer: 'https://web.whatsapp.com/' }, { source: 'whatsapp', channel: 'messaging' }],
  [
    'google.com',
    { referrer: 'https://www.google.com/' },
    { source: 'google', channel: 'organic_search', rule: 'referrer' },
  ],
  ['google.com.et', { referrer: 'https://www.google.com.et/' }, { source: 'google', channel: 'organic_search' }],
  ['google.co.uk', { referrer: 'https://google.co.uk/' }, { source: 'google', channel: 'organic_search' }],
  [
    'bing.com',
    { referrer: 'https://www.bing.com/' },
    { source: 'other', channel: 'organic_search', sourceDetail: 'bing' },
  ],
  [
    'duckduckgo.com',
    { referrer: 'https://duckduckgo.com/' },
    { source: 'other', channel: 'organic_search', sourceDetail: 'duckduckgo' },
  ],
  [
    'the Google app',
    { referrer: 'android-app://com.google.android.googlequicksearchbox/' },
    { source: 'google', channel: 'organic_search' },
  ],
  [
    'chatgpt.com',
    { referrer: 'https://chatgpt.com/' },
    { source: 'other', channel: 'ai_referral', sourceDetail: 'chatgpt.com' },
  ],
  [
    'perplexity.ai',
    { referrer: 'https://www.perplexity.ai/' },
    { source: 'other', channel: 'ai_referral', sourceDetail: 'perplexity.ai' },
  ],
  [
    'gemini.google.com is AI, not search',
    { referrer: 'https://gemini.google.com/' },
    { source: 'other', channel: 'ai_referral' },
  ],
  ['Gmail on the web', { referrer: 'https://mail.google.com/' }, { source: 'email', channel: 'email' }],
  ['the Gmail app', { referrer: 'android-app://com.google.android.gm/' }, { source: 'email', channel: 'email' }],
  [
    'the Telegram app',
    { referrer: 'android-app://org.telegram.messenger/' },
    { source: 'telegram', channel: 'messaging' },
  ],
  [
    'any other site',
    { referrer: 'https://www.addis-news.example/story?id=4' },
    { source: 'referral', channel: 'referral', sourceDetail: 'addis-news.example' },
  ],
  [
    'our own site is not a referrer',
    { referrer: 'https://galaxystar.example/properties', siteHosts: ['galaxystar.example'] },
    { source: 'website', channel: 'direct' },
  ],
  // 6. Nothing.
  ['direct', {}, { source: 'website', channel: 'direct', rule: 'direct' }],
  [
    'direct in Safari (Telegram/WhatsApp send no referrer)',
    { userAgent: UA.iphoneSafari },
    { source: 'website', channel: 'direct' },
  ],
];

describe('classify (docs/lead-attribution.md §3.2)', () => {
  it.each(cases)('%s', (_name, signals, expected) => {
    expect(classify(signals)).toMatchObject(expected);
  });

  it('keeps the raw values and the classifier version', () => {
    const c = classify({
      utm: {
        source: ' Instagram ',
        medium: 'Paid_Social',
        campaign: 'Bole Sky Oct',
        content: 'Reel_Terrace',
        term: 'Bole apartments',
      },
      clickIds: { fbclid: 'IwAR0abc' },
      referrer: 'https://l.instagram.com/',
      userAgent: UA.instagram,
    });
    expect(c).toMatchObject({
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole_sky_oct',
      content: 'reel_terrace',
      term: 'Bole apartments',
      medium: 'paid_social',
      utm: {
        source: 'Instagram',
        medium: 'Paid_Social',
        campaign: 'Bole Sky Oct',
        content: 'Reel_Terrace',
        term: 'Bole apartments',
      },
      clickIdType: 'fbclid',
      clickId: 'IwAR0abc',
      referrerHost: 'l.instagram.com',
      inApp: 'instagram',
      version: CLASSIFIER_VERSION,
    });
    expect(CLASSIFIER_VERSION).toBe(1);
  });

  it('is deterministic', () => {
    for (const [, signals] of cases) expect(classify(signals)).toEqual(classify(signals));
  });
});

describe('controlled vocabulary', () => {
  it.each([
    ['fb', 'facebook'],
    ['Facebook', 'facebook'],
    ['facebook.com', 'facebook'],
    ['https://www.facebook.com/groups/x', 'facebook'],
    ['m.facebook.com', 'facebook'],
    ['ig', 'instagram'],
    ['Instagram', 'instagram'],
    ['tt', 'tiktok'],
    ['TikTok', 'tiktok'],
    ['youtu.be', 'youtube'],
    ['li', 'linkedin'],
    ['lnkd.in', 'linkedin'],
    ['wa', 'whatsapp'],
    ['wa.me', 'whatsapp'],
    ['tg', 'telegram'],
    ['t.me', 'telegram'],
    ['twitter', 'x'],
    ['x.com', 'x'],
    ['adwords', 'google'],
    ['google.com.et', 'google'],
    ['billboard', 'print_outdoor'],
    ['radio', 'radio_tv'],
    ['broker', 'partner'],
    ['e-mail', 'email'],
  ])('%s → %s', (raw, source) => {
    expect(normalizeSource(raw)?.source).toBe(source);
  });

  it('keeps unknown values as the detail of "other"', () => {
    expect(normalizeSource('Spring Expo Flyer 2')).toEqual({
      source: 'other',
      kind: 'unknown',
      detail: 'spring expo flyer 2',
    });
    expect(normalizeSource('')).toBeNull();
    expect(normalizeSource(null)).toBeNull();
  });

  it.each([
    ['paid_social', 'paid_social'],
    ['Paid-Social', 'paid_social'],
    ['cpc', 'cpc'],
    ['PPC', 'cpc'],
    ['paid_video', 'paid'],
    ['organic_social', 'organic_social'],
    ['social', 'organic_social'],
    ['bio_link', 'bio_link'],
    ['qr', 'qr'],
    ['email', 'email'],
    ['sms', 'sms'],
    ['referral', 'referral'],
    ['leadgen', 'lead_ads'],
    ['organic', 'organic'],
    ['(none)', 'none'],
    ['', 'none'],
    ['weird', 'unknown'],
  ])('medium %s → %s', (raw, cls) => {
    expect(mediumClass(raw)).toBe(cls);
  });

  it('maps sources and mediums to channels', () => {
    const fb = normalizeSource('facebook')!;
    expect(channelFor(fb, 'paid_social')).toBe('paid_social');
    expect(channelFor(fb, 'none')).toBe('organic_social');
    expect(channelFor(fb, 'qr')).toBe('offline');
    expect(channelFor(normalizeSource('google')!, 'cpc')).toBe('paid_search');
    expect(channelFor(normalizeSource('whatsapp')!, 'organic_social')).toBe('messaging');
    expect(channelFor(normalizeSource('website')!, 'none')).toBe('direct');
  });

  it('classifies hosts by domain, not by substring', () => {
    expect(classifyHost('notfacebook.com').source).toBe('referral');
    expect(classifyHost('business.facebook.com').source).toBe('facebook');
    expect(classifyHost('google.example.com').source).toBe('referral');
  });

  it('matches campaigns like the CrmLeadGen builder slugs them', () => {
    expect(campaignKey('Sky Living Q4')).toBe('sky_living_q4');
    expect(campaignKey('sky-living-q4')).toBe('sky_living_q4');
    expect(campaignKey(' Sky_Living  Q4 ')).toBe('sky_living_q4');
  });
});

describe('signals', () => {
  it('reads UTM tags and click IDs from a path, a URL or a query', () => {
    expect(signalsFromUrl('/properties?utm_source=ig&utm_medium=paid_social&fbclid=abc#x')).toEqual({
      utm: { source: 'ig', medium: 'paid_social' },
      clickIds: { fbclid: 'abc' },
    });
    expect(signalsFromUrl('https://galaxystar.example/?gclid=1')).toEqual({ utm: null, clickIds: { gclid: '1' } });
    expect(signalsFromUrl('/')).toEqual({ utm: null, clickIds: null });
    expect(signalsFromUrl(null)).toEqual({ utm: null, clickIds: null });
  });

  it('reads the referring host', () => {
    expect(referrerHostOf('https://www.Google.com/search?q=x')).toBe('google.com');
    expect(referrerHostOf('l.instagram.com')).toBe('l.instagram.com');
    expect(referrerHostOf('http://localhost:3000/x', ['localhost:3000'])).toBeNull();
    expect(referrerHostOf('')).toBeNull();
    expect(referrerHostOf('not a url :::')).toBeNull();
  });

  it('recognises in-app browsers', () => {
    expect(inAppOf(UA.instagram)).toBe('instagram');
    expect(inAppOf(UA.facebookIos)).toBe('facebook');
    expect(inAppOf(UA.tiktok)).toBe('tiktok');
    expect(inAppOf(UA.chrome)).toBeNull();
    expect(inAppOf(null)).toBeNull();
  });
});

describe('sessions (30 minutes, or a new source)', () => {
  const touch = { s: 'a'.repeat(32), at: 0, lp: '/' };
  const prev: StoredSession = {
    id: 'a'.repeat(32),
    last: 1_000_000,
    key: 'google|organic_search||',
    sent: true,
    touch,
  };
  const at = (ms: number) => prev.last + ms;

  it('keys a visit by source, channel, campaign and content; direct is empty', () => {
    expect(sessionKey(classify({ utm: { source: 'ig', medium: 'paid_social', campaign: 'x' } }))).toBe(
      'instagram|paid_social|x|',
    );
    expect(sessionKey(classify({}))).toBe('');
  });

  it('continues within 30 minutes of activity', () => {
    expect(continuesSession(prev, '', at(SESSION_TIMEOUT_MS))).toBe(true);
    expect(continuesSession(prev, prev.key, at(60_000))).toBe(true);
  });

  it('starts a new session after 30 minutes without activity', () => {
    expect(continuesSession(prev, '', at(SESSION_TIMEOUT_MS + 1))).toBe(false);
  });

  it('starts a new session for another source or campaign, and for every tracked-link click', () => {
    expect(continuesSession(prev, 'instagram|paid_social|x|', at(60_000))).toBe(false);
    expect(continuesSession(prev, prev.key, at(60_000), true)).toBe(false);
    expect(continuesSession(null, '', at(0))).toBe(false);
  });

  it('survives a clock that moved back', () => {
    expect(continuesSession(prev, '', prev.last - 5_000)).toBe(true);
  });
});

describe('bots and prefetches', () => {
  it.each([
    'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'WhatsApp/2.23.20.0 A',
    'TelegramBot (like TwitterBot)',
    'Twitterbot/1.0',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36',
    'curl/8.4.0',
    'python-requests/2.31.0',
    '',
  ])('filters %s', (ua) => {
    expect(isAutomatedUserAgent(ua)).toBe(true);
  });

  it.each([UA.chrome, UA.iphoneSafari, UA.instagram, UA.facebookAndroid, UA.tiktok, UA.telegram, UA.cubot])(
    'lets people through: %s',
    (ua) => {
      expect(isAutomatedUserAgent(ua)).toBe(false);
    },
  );

  it('filters prefetches and prerenders', () => {
    expect(isAutomated(new Headers({ 'user-agent': UA.chrome, purpose: 'prefetch' }))).toBe(true);
    expect(isAutomated(new Headers({ 'user-agent': UA.chrome, 'sec-purpose': 'prefetch;prerender' }))).toBe(true);
    expect(isAutomated(new Headers({ 'user-agent': UA.chrome }))).toBe(false);
  });
});

describe('tracked links', () => {
  const link = {
    destination: '/projects/sarbet-heights',
    utmSource: 'tiktok',
    utmMedium: 'bio_link',
    utmContent: 'tiktok_bio',
    campaign: 'sarbet_offplan',
  };

  it('redirects to the destination with its UTM tags, in the short link’s locale', () => {
    expect(trackedDestination(link, 'en')).toBe(
      '/projects/sarbet-heights?utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan&utm_content=tiktok_bio',
    );
    expect(trackedDestination(link, 'am')).toMatch(/^\/am\/projects\/sarbet-heights\?utm_source=tiktok/);
    expect(trackedDestination({ ...link, destination: '/' }, 'am')).toMatch(/^\/am\?utm_source=/);
    expect(trackedDestination({ ...link, destination: '/am/diaspora' }, 'en')).toMatch(/^\/am\/diaspora\?/);
  });

  it('keeps the destination’s own query and hash; the link’s tags replace any old ones', () => {
    expect(
      trackedDestination({ ...link, destination: '/properties?type=villa&utm_source=old#map', utmContent: null }, 'en'),
    ).toBe('/properties?type=villa&utm_source=tiktok&utm_medium=bio_link&utm_campaign=sarbet_offplan#map');
  });

  it('only ever opens this site', () => {
    expect(isSitePath('/projects')).toBe(true);
    expect(isSitePath('//evil.example')).toBe(false);
    expect(isSitePath('/\\evil.example')).toBe(false);
    expect(isSitePath('https://evil.example')).toBe(false);
    expect(trackedDestination({ ...link, destination: 'https://evil.example/' }, 'en')).toMatch(/^\/\?utm_source=/);
  });

  it('normalises codes', () => {
    expect(normalizeLinkCode(' TikTok-Bio ')).toBe('tiktok-bio');
    expect(normalizeLinkCode('a b')).toBeNull();
    expect(normalizeLinkCode('../x')).toBeNull();
    expect(normalizeLinkCode('x'.repeat(49))).toBeNull();
  });
});

describe('journey helpers', () => {
  it('names pages as the CrmLeads journey does', () => {
    expect(pageLabel('/')).toBe('Home');
    expect(pageLabel('/am')).toBe('Home');
    expect(pageLabel('/properties?type=villa')).toBe('Properties');
    expect(pageLabel('/am/properties/GS-P-0142')).toBe('Property page');
    expect(pageLabel('/projects/sarbet-heights')).toBe('Project page');
    expect(pageLabel('/insights/x')).toBe('Insights');
  });

  it('describes how a visit started', () => {
    const tp = {
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      sourceDetail: null,
      term: null,
      trackedLinkId: null,
    } as const;
    expect(arrivalText(tp, true)).toBe('Clicked an Instagram ad · bole-sky-oct');
    expect(arrivalText({ ...tp, source: 'website', channel: 'direct', campaign: null }, false)).toBe(
      'Came back directly',
    );
    expect(
      arrivalText(
        {
          ...tp,
          source: 'print_outdoor',
          channel: 'offline',
          sourceDetail: 'Billboard · [location]',
          trackedLinkId: 7,
          campaign: null,
        },
        true,
      ),
    ).toBe('Scanned a QR code · Billboard · [location]');
    expect(arrivalText({ ...tp, source: 'whatsapp', channel: 'messaging', campaign: null }, true)).toBe(
      'Opened a link shared on WhatsApp',
    );
  });

  it('reads the entity a page is about', () => {
    expect(entityOfPath('/properties/gs-p-0142')).toEqual({ listing: 'GS-P-0142' });
    expect(entityOfPath('/am/projects/sarbet-heights')).toEqual({ project: 'sarbet-heights' });
    expect(entityOfPath('/insights/some-article')).toEqual({ article: 'some-article' });
    expect(entityOfPath('/properties')).toEqual({});
  });

  it('keeps browser times within now and the retention period', () => {
    const now = new Date('2026-11-04T10:00:00Z');
    expect(clampTime(now.getTime() + 60_000, now)).toEqual(now);
    expect(clampTime(now.getTime() - 1000, now).getTime()).toBe(now.getTime() - 1000);
    expect(clampTime(0, now).getTime()).toBe(now.getTime() - 400 * 86_400_000);
  });

  it('takes the earliest touchpoint as the original (also when merging leads)', () => {
    const rows = [
      { id: 5, occurredAt: new Date('2026-11-03T10:00:00Z') },
      { id: 9, occurredAt: new Date('2026-10-30T10:00:00Z') },
      { id: 2, occurredAt: new Date('2026-10-30T10:00:00Z') },
    ];
    expect(earliestTouchpoint(rows)?.id).toBe(2);
    expect(earliestTouchpoint([])).toBeNull();
  });
});
