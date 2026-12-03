// /go/<code> and /am/go/<code>: the short tracked links of CrmLeadGen (docs/lead-attribution.md §4).
// - A known code (archived ones too: printed QR codes outlive their campaigns) → 302 to the link's destination, in the
//   locale of the short link, with the link's UTM tags; the click is counted in link_clicks_daily (not for bots,
//   prefetches, HEAD requests, or more than 60 a minute from one address).
// - The redirect sets `gs_go=<code>` (first-party, 10 minutes, readable by the page): the capture on the landing page
//   reads and clears it, so the new session is classified as that tracked link (placement, link ID). Without it (JS
//   off, cookie blocked) the UTM tags still classify the visit by source, medium and campaign.
// - An unknown or malformed code → 302 to the home page of that locale, without attribution: the visitor still lands
//   on the site, and the visit is direct.
// Never cached: every click must reach the server.
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import * as t from '@/server/db/schema';
import { clientIp } from '@/server/leads/http';
import type { Database } from '@/server/leads/db';
import { hitRateLimit } from '@/server/leads/rate-limit';
import { isAutomated } from './bots';
import { addisDay, normalizeLinkCode } from './record';

export const GO_COOKIE = 'gs_go';
export const GO_COOKIE_MAX_AGE = 600;
const CLICK_LIMITS = [{ window: 'minute', limit: 60, ms: 60_000 }] as const;

/** A path on this site (no scheme, no "//host"): the only destinations a tracked link may open. */
export const isSitePath = (path: string): boolean => /^\/(?![/\\])/.test(path) && !/[\s\\]/.test(path);

/** The destination with the link's UTM tags (they replace any already there), in the short link's locale. */
export function trackedDestination(
  link: {
    destination: string;
    utmSource: string;
    utmMedium: string;
    utmContent: string | null;
    campaign: string | null;
  },
  locale: Locale,
): string {
  const dest = isSitePath(link.destination) ? link.destination : '/';
  const hashAt = dest.indexOf('#');
  const hash = hashAt >= 0 ? dest.slice(hashAt) : '';
  const beforeHash = hashAt >= 0 ? dest.slice(0, hashAt) : dest;
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash;
  const q = new URLSearchParams(queryAt >= 0 ? beforeHash.slice(queryAt + 1) : '');
  q.set('utm_source', link.utmSource);
  q.set('utm_medium', link.utmMedium);
  if (link.campaign) q.set('utm_campaign', link.campaign);
  else q.delete('utm_campaign');
  if (link.utmContent) q.set('utm_content', link.utmContent);
  else q.delete('utm_content');
  return `${localizeHref(path || '/', locale)}?${q.toString()}${hash}`;
}

function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  if (cookie) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 302, headers });
}

export async function handleGo(db: Database, request: Request, rawCode: string, locale: Locale): Promise<Response> {
  const home = localizeHref('/', locale);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawCode);
  } catch {
    decoded = ''; // a malformed escape ("%E0%A4") is no code
  }
  const code = normalizeLinkCode(decoded);
  if (!code) return redirect(home);
  const [link] = await db
    .select({
      id: t.campaignLinks.id,
      destination: t.campaignLinks.destination,
      utmSource: t.campaignLinks.utmSource,
      utmMedium: t.campaignLinks.utmMedium,
      utmContent: t.campaignLinks.utmContent,
      campaign: t.campaigns.utmCampaign,
    })
    .from(t.campaignLinks)
    .leftJoin(t.campaigns, eq(t.campaigns.id, t.campaignLinks.campaignId))
    .where(eq(t.campaignLinks.code, code))
    .limit(1);
  if (!link) return redirect(home);

  if (request.method === 'GET' && !isAutomated(request.headers)) {
    try {
      const now = new Date();
      const limit = await hitRateLimit(db, clientIp(request.headers), String(link.id), now, CLICK_LIMITS, 'go');
      if (!limit.limited) {
        await db
          .insert(t.linkClicksDaily)
          .values({ linkId: link.id, day: addisDay(now), clicks: 1 })
          .onDuplicateKeyUpdate({ set: { clicks: sql`${t.linkClicksDaily.clicks} + 1` } });
      }
    } catch (e) {
      // Counting must never break the redirect.
      console.error('[go] click not counted', e);
    }
  }

  const secure =
    request.headers.get('x-forwarded-proto') === 'https' || new URL(request.url).protocol === 'https:'
      ? '; Secure'
      : '';
  const cookie = `${GO_COOKIE}=${code}; Path=/; Max-Age=${GO_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  return redirect(trackedDestination(link, locale), cookie);
}
