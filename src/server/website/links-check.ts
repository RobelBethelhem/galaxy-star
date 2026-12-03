// Home & pages' "Links & CTAs check" (design/CrmWebsite.dc.html; Req §4.5 "validate every CTA"): "Run check now" crawls
// the public website from the running app itself, the way `pnpm links` (scripts/check-links.ts) does after a build:
// from `/` and `/am` through every internal link it finds (at most MAX_PAGES pages, MAX_MS in all), checking that each
// internal link answers 200 (directly or after redirects) and that each `#hash` names an element on the page it lands on
// (the project page's tab hashes excepted). External links, `tel:` and `mailto:` are not requested.
// "CTAs → CRM" counts the website's lead forms (CAPTURE_FORMS that create a lead) switched on in Lead capture &
// campaigns. The result is kept in site_settings `links_check` (the screen shows the last run); a run changes no
// content, so it is not audited. Website content & media edit.
import 'server-only';
import { eq } from 'drizzle-orm';
import { CAPTURE_FORMS } from '@/lib/capture-forms';
import type { LinksCheck } from '@/lib/crm/website';
import { PROJECT_TABS } from '@/lib/site/project-page';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, type Refused } from '@/server/leads/manage';

const START = ['/', '/am'];
const MAX_PAGES = 800;
const MAX_MS = 90_000;
const TAB_HASHES = new Set<string>(PROJECT_TABS.map(([, , hash]) => hash));
const isProjectPage = (path: string) => /^(\/am)?\/projects\/[^/?#]+$/.test(path);

type Page = { status: number; location: string | null; ids: Set<string>; links: string[] };

const decode = (v: string) =>
  v
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/** Every `<a href>` and `id` of a server-rendered page (scripts and templates left out). */
export function scanHtml(html: string): { ids: Set<string>; links: string[] } {
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<template\b[\s\S]*?<\/template>/gi, '');
  const ids = new Set<string>();
  const links: string[] = [];
  for (const m of body.matchAll(/<[a-zA-Z][^>]*?\sid="([^"]*)"/g)) ids.add(decode(m[1]!));
  for (const m of body.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)) links.push(decode(m[1]!));
  return { ids, links };
}

/** Crawls the website at `origin`. */
export async function crawl(origin: string, now = () => Date.now()): Promise<Omit<LinksCheck, 'at' | 'ctas'>> {
  const started = now();
  const pages = new Map<string, Page>();
  const load = async (path: string): Promise<Page> => {
    const known = pages.get(path);
    if (known) return known;
    let page: Page;
    try {
      const res = await fetch(origin + path, {
        redirect: 'manual',
        headers: { accept: 'text/html', 'x-links-check': '1' },
        signal: AbortSignal.timeout(20_000),
      });
      const type = res.headers.get('content-type') ?? '';
      const body = type.includes('text/html') ? await res.text() : (await res.arrayBuffer(), '');
      page = { status: res.status, location: res.headers.get('location'), ...scanHtml(body) };
    } catch {
      page = { status: 0, location: null, ids: new Set(), links: [] };
    }
    pages.set(path, page);
    return page;
  };
  const resolve = async (path: string) => {
    let current = path;
    let page = await load(current);
    for (let hops = 0; page.status >= 300 && page.status < 400 && page.location && hops < 5; hops++) {
      const next = new URL(page.location, origin + current);
      if (next.origin !== origin) break;
      current = next.pathname + next.search;
      page = await load(current);
    }
    return { path: current, page };
  };

  const broken = new Map<string, { from: string; href: string; reason: string }>();
  const queue = [...START];
  const queued = new Set(queue);
  let links = 0;
  let complete = true;
  while (queue.length) {
    if (now() - started > MAX_MS) {
      complete = false;
      break;
    }
    const from = queue.shift()!;
    const { page, path: landed } = await resolve(from);
    if (page.status !== 200) {
      if (START.includes(from))
        broken.set(`start ${from}`, { from: '(start)', href: from, reason: `HTTP ${page.status}` });
      continue;
    }
    for (const raw of page.links) {
      if (/^(tel:|mailto:|javascript:)/i.test(raw)) continue;
      let url: URL;
      try {
        url = new URL(raw, origin + landed);
      } catch {
        continue;
      }
      if (url.origin !== origin) continue;
      links++;
      const target = url.pathname + url.search;
      const hash = decodeURIComponent(url.hash.slice(1));
      const res = await resolve(target);
      if (res.page.status !== 200) {
        broken.set(`${landed} ${raw}`, {
          from: landed,
          href: raw,
          reason: res.page.status ? `HTTP ${res.page.status}` : 'no answer',
        });
        continue;
      }
      if (hash && !res.page.ids.has(hash) && !(isProjectPage(res.path) && TAB_HASHES.has(hash))) {
        broken.set(`${landed} ${raw}`, { from: landed, href: raw, reason: `no #${hash} on ${res.path}` });
      }
      const isPage = !/^\/(_next|media|api|fonts|brand)\//.test(url.pathname);
      if (isPage && !queued.has(res.path) && queued.size < MAX_PAGES) {
        queued.add(res.path);
        queue.push(res.path);
      }
    }
  }
  return { pages: queued.size, links, broken: [...broken.values()], complete, ms: now() - started };
}

/** The website's lead forms switched on, of all of them ("CTAs → CRM"). */
async function ctas(db: DbOrTx): Promise<[number, number]> {
  const leadForms = Object.entries(CAPTURE_FORMS)
    .filter(([, f]) => f.record === 'lead')
    .map(([k]) => k);
  const off = new Set(
    (await db.select({ key: t.formSettings.formKey, enabled: t.formSettings.enabled }).from(t.formSettings))
      .filter((r) => !r.enabled)
      .map((r) => r.key),
  );
  return [leadForms.filter((k) => !off.has(k)).length, leadForms.length];
}

/** The last run (site_settings `links_check`), or null. */
export async function lastLinksCheck(db: DbOrTx): Promise<LinksCheck | null> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, 'links_check'));
  const c = row?.content as Partial<LinksCheck> | undefined;
  return c && typeof c.at === 'string' && Array.isArray(c.broken) && Array.isArray(c.ctas) ? (c as LinksCheck) : null;
}

export type CheckOutcome = { ok: true; message: string; check: LinksCheck } | Refused;

/** "Run check now": crawls the website at `origin`, keeps the result, answers it. */
export async function runLinksCheck(
  db: Database,
  user: CrmUser,
  origin: string,
  at = new Date(),
): Promise<CheckOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const result = await crawl(origin);
  const check: LinksCheck = { ...result, at: at.toISOString(), ctas: await ctas(db) };
  await db
    .insert(t.siteSettings)
    .values({ key: 'links_check', content: check, updatedBy: user.actor.id, createdAt: at, updatedAt: at })
    .onDuplicateKeyUpdate({ set: { content: check, updatedBy: user.actor.id, updatedAt: at } });
  const n = check.broken.length;
  const message =
    `Checked ${check.links.toLocaleString('en-US')} links on ${check.pages} pages: ` +
    (n ? `${n} broken.` : 'no broken links.') +
    (check.complete ? '' : ' Stopped after 90 seconds: run it again to check the rest.');
  return { ok: true, message, check };
}
