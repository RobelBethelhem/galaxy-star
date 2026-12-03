// `pnpm links`: the link check of the public website (Req §4.5 "validate every CTA", docs/plan.md Phase 1 "the link
// crawl of both locales finds 0 broken links"). Starts the production build (the standalone server, like `pnpm
// perf`; run `pnpm build` first) or uses LINKS_BASE_URL, then crawls from every page in scripts/perf/pages.ts (both
// locales) through every internal link it finds, and checks that:
// - every internal link answers 200, directly or through a redirect that ends on a 200 (listed);
// - every `#hash` names an element on the page it lands on (`id`), except the project page's tab hashes, which choose
//   a tab and name no element (docs/porting.md "Sheets that become pages").
// External links (wa.me, LinkedIn…), `tel:` and `mailto:` are listed, not requested. Exits 1 on a broken link.
import { parseDocument } from 'htmlparser2';
import { PUBLIC_PAGES } from './perf/pages.ts';
import { startServer, type RunningServer } from './lib/server.ts';
import { PROJECT_TABS } from '../src/lib/site/project-page.ts';

type Page = { status: number; location: string | null; ids: Set<string>; links: string[] };
type Problem = { from: string; href: string; reason: string };

const MAX_PAGES = 3000;
const TAB_HASHES = new Set(PROJECT_TABS.map(([, , hash]) => hash));
const isProjectPage = (path: string) => /^(\/am)?\/projects\/[^/?#]+$/.test(path);

/** Element attributes of every `<a href>` and `id` in a document. */
function scan(html: string): { ids: Set<string>; links: string[] } {
  const ids = new Set<string>();
  const links: string[] = [];
  const walk = (nodes: unknown[]) => {
    for (const n of nodes as {
      type?: string;
      name?: string;
      attribs?: Record<string, string>;
      children?: unknown[];
    }[]) {
      if (n.attribs) {
        if (n.attribs.id) ids.add(n.attribs.id);
        if (n.name === 'a' && n.attribs.href !== undefined) links.push(n.attribs.href);
      }
      // Skip <template>/<script> content: Next.js's payloads are not links on the page.
      if (n.children && n.name !== 'script' && n.name !== 'template') walk(n.children);
    }
  };
  walk(parseDocument(html).children);
  return { ids, links };
}

let server: RunningServer | null = null;
let origin = process.env.LINKS_BASE_URL?.replace(/\/$/, '') ?? '';
const pages = new Map<string, Page>();

/** GET a path (no redirect following) and remember what it holds. */
async function load(path: string): Promise<Page> {
  const known = pages.get(path);
  if (known) return known;
  const res = await fetch(origin + path, { redirect: 'manual', headers: { accept: 'text/html' } });
  const type = res.headers.get('content-type') ?? '';
  const body = type.includes('text/html') ? await res.text() : (await res.arrayBuffer(), '');
  const page: Page = { status: res.status, location: res.headers.get('location'), ...scan(body) };
  pages.set(path, page);
  return page;
}

/** Follows redirects (up to 5) from a path; the final path and page. */
async function resolve(path: string): Promise<{ path: string; page: Page; redirects: string[] }> {
  const redirects: string[] = [];
  let current = path;
  let page = await load(current);
  while (page.status >= 300 && page.status < 400 && page.location && redirects.length < 5) {
    const next = new URL(page.location, origin + current);
    if (next.origin !== origin) break;
    redirects.push(`${current} → ${next.pathname}${next.search}`);
    current = next.pathname + next.search;
    page = await load(current);
  }
  return { path: current, page, redirects };
}

try {
  if (!origin) {
    server = await startServer({ port: 3104 });
    origin = server.origin;
  }
  const problems: Problem[] = [];
  const redirectsSeen = new Set<string>();
  const external = new Set<string>();
  const queue = [...PUBLIC_PAGES];
  const queued = new Set(queue);
  let checkedLinks = 0;
  const hashTargets = new Set<string>();

  while (queue.length) {
    const from = queue.shift()!;
    const { page, path: landed } = await resolve(from);
    if (page.status !== 200) continue; // reported where it was linked from (or below, for the start pages)
    for (const raw of page.links) {
      checkedLinks++;
      if (/^(tel:|mailto:|javascript:)/i.test(raw)) continue;
      const url = new URL(raw, origin + landed);
      if (url.origin !== origin) {
        external.add(url.origin + url.pathname);
        continue;
      }
      const target = url.pathname + url.search;
      const hash = decodeURIComponent(url.hash.slice(1));
      const res = await resolve(target);
      res.redirects.forEach((r) => redirectsSeen.add(r));
      if (res.page.status !== 200) {
        problems.push({ from: landed, href: raw, reason: `HTTP ${res.page.status}` });
        continue;
      }
      if (hash) hashTargets.add(`${res.path}#${hash}`);
      if (hash && !res.page.ids.has(hash) && !(isProjectPage(res.path) && TAB_HASHES.has(hash))) {
        problems.push({ from: landed, href: raw, reason: `no element #${hash} on ${res.path}` });
      }
      const isPage = !/^\/(_next|media|api|fonts|brand)\//.test(url.pathname);
      if (isPage && !queued.has(res.path) && queued.size < MAX_PAGES) {
        queued.add(res.path);
        queue.push(res.path);
      }
    }
  }

  for (const start of PUBLIC_PAGES) {
    const { page } = await resolve(start);
    if (page.status !== 200) problems.push({ from: '(start)', href: start, reason: `HTTP ${page.status}` });
  }

  const unique = [...new Map(problems.map((p) => [`${p.from} ${p.href} ${p.reason}`, p])).values()];
  console.log(
    `Crawled ${queued.size} pages from ${PUBLIC_PAGES.length} start pages; ${checkedLinks} links checked, ` +
      `${hashTargets.size} distinct #hash targets.`,
  );
  if (redirectsSeen.size) {
    console.log(`Redirects (${redirectsSeen.size}):`);
    for (const r of [...redirectsSeen].sort()) console.log(`  ${r}`);
  }
  console.log(`External links (not requested): ${[...external].sort().join(', ') || 'none'}`);
  if (unique.length) {
    console.log(`\n✗ ${unique.length} broken link(s):`);
    for (const p of unique) console.log(`  ${p.from}: ${p.href} (${p.reason})`);
    process.exitCode = 1;
  } else console.log('\n✓ No broken links: every internal link answers 200 and every #hash has its target.');
} finally {
  await server?.stop();
}
