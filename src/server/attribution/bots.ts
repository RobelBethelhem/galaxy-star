// Requests that are not a person visiting (docs/lead-attribution.md §3.3): crawlers, link-preview fetchers (WhatsApp,
// Telegram, Facebook… fetch a link to draw its preview, which must not count as a click), monitoring and audit tools
// (Lighthouse, PageSpeed), HTTP libraries, headless browsers, and prefetches/prerenders. Their visits, events and
// tracked-link clicks are not recorded. Automation that uses an ordinary browser user agent (Playwright's devices) is
// not filtered: navigator.webdriver is deliberately not a criterion.
import 'server-only';

const AUTOMATED_UA = new RegExp(
  [
    // "bot", but not the phone brand Cubot
    '(?<!cu)bot\\b',
    '(?<!cu)bot/',
    'crawl',
    'spider',
    'slurp',
    'mediapartners',
    'facebookexternalhit',
    'facebookcatalog',
    'meta-externalagent',
    'whatsapp/',
    'telegrambot',
    'skypeuripreview',
    'embedly',
    'bingpreview',
    'yandex',
    'baiduspider',
    'petalbot',
    'bytespider',
    'chatgpt-user',
    'oai-searchbot',
    'claude-web',
    'perplexity',
    'headlesschrome',
    'phantomjs',
    'lighthouse',
    'pagespeed',
    'gtmetrix',
    'pingdom',
    'uptime',
    'statuscake',
    'python-',
    'aiohttp',
    'httpx',
    'curl/',
    'wget/',
    'go-http-client',
    'okhttp',
    'java/',
    'libwww',
    'axios/',
    'node-fetch',
    'undici',
    'postman',
    'insomnia',
  ].join('|'),
  'i',
);

export function isAutomatedUserAgent(userAgent: string | null | undefined): boolean {
  const ua = userAgent?.trim();
  return !ua || AUTOMATED_UA.test(ua);
}

/** A bot, or a prefetch/prerender (`Purpose: prefetch`, `Sec-Purpose: prefetch;prerender`). */
export function isAutomated(headers: Headers): boolean {
  if (isAutomatedUserAgent(headers.get('user-agent'))) return true;
  const purpose = [headers.get('purpose'), headers.get('sec-purpose'), headers.get('x-purpose'), headers.get('x-moz')]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return /prefetch|prerender|preview/.test(purpose);
}
