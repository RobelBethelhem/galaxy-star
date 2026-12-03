// Article page (src/app/(site)/[locale]/insights/[slug]/page.tsx, the article reader of Insights.dc.html): 404s and
// canonical slugs, the standalone reader (one h1, no chrome behind it, its metadata), the ways in (the list, Home,
// Diaspora, the menu card), the way back to the list with its query, the body blocks and in-article CTAs, the press
// boilerplate, the share links and "Copy link", the reading-progress bar, and the aside's monthly brief checked
// through the API response and the rows it stores in the dev database.
import { eq, ne } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv } from '../../scripts/lib/env';
import * as t from '../../src/server/db/schema';

loadEnv();
/** The canonical origin the page shares (SITE_URL, as the server renders it). */
const SITE = (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

// Reduced motion: no smooth scrolling in the way of the clicks (the progress bar's test turns it back on).
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const A01 = '/insights/addis-ababa-homes-market-q3-2026-review';
const A01_TITLE = 'Addis Ababa homes market: Q3 2026 review';
const P01 = '/insights/galaxy-star-opens-the-launch-list-for-summit-park-residences';
const G01 = '/insights/off-plan-or-ready-to-move-how-to-choose';
const D01 = '/insights/buying-from-abroad-the-diaspora-checklist-step-by-step';

/** Every island of the reader has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['.pv-bar a.icon-btn', '.pv-bar .fbtn', '.prose .rule .fbtn', '.rd-side .panel .btn'].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = A01) {
  await freshIp(page);
  await page.goto(path);
  await hydrated(page);
}

const meta = (html: string, property: string) =>
  new RegExp(`<meta (?:property|name)="${property}" content="([^"]*)"`).exec(html)?.[1];

test.describe('the page', () => {
  test('unknown and unpublished slugs are 404s; slugs are lower-case', async ({ request }) => {
    expect((await request.get('/insights/no-such-article')).status()).toBe(404);
    expect((await request.get('/am/insights/no-such-article')).status()).toBe(404);
    // The editorial queue (scheduled, in review, draft) has no page yet.
    const queued = await conn.db
      .select({ slug: t.articles.slug })
      .from(t.articles)
      .where(ne(t.articles.status, 'published'));
    expect(queued.length).toBeGreaterThan(0);
    for (const { slug } of queued) expect((await request.get(`/insights/${slug}`)).status(), slug).toBe(404);
    const res = await request.get('/insights/Addis-Ababa-Homes-Market-Q3-2026-Review', { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers().location).toBe(A01);
    const am = await request.get('/am/insights/Addis-Ababa-Homes-Market-Q3-2026-Review', { maxRedirects: 0 });
    expect(am.headers().location).toBe(`/am${A01}`);
  });

  test('the reader stands alone: one h1, its metadata, no chrome behind it', async ({ page, request }) => {
    const html = await (await request.get(A01)).text();
    expect(html).toContain(`<title>${A01_TITLE} · Galaxy Star`);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('class="hdr"');
    expect(meta(html, 'description')).toBe(
      'Where buyer demand moved this quarter, which home types sold fastest and what to watch before year-end.',
    );
    expect(meta(html, 'og:type')).toBe('article');
    expect(meta(html, 'og:url')).toBe(`${SITE}${A01}`);
    expect(meta(html, 'og:image')).toBe(`${SITE}/media/sample/gs-tower.jpg`);
    expect(meta(html, 'article:published_time')).toBe('2026-10-28T06:00:00.000Z');
    expect(html).toContain(`<link rel="canonical" href="${SITE}${A01}"/>`);

    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await open(page);
    await expect(page.locator('h1')).toHaveText(A01_TITLE);
    await expect(page.locator('header, footer, #mnav')).toHaveCount(0);
    await expect(page.getByRole('main')).toHaveClass('pv');
    // The sheet has focus, so the keyboard scrolls it (the document itself does not scroll).
    await expect(page.getByRole('main')).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect.poll(() => page.locator('.pv').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Back to insights' })).toBeFocused();

    await expect(page.locator('.pv-bar .mini')).toHaveText('Insights / Market report · 7 min read');
    await expect(page.locator('.pv-hero .kicker')).toHaveText('Market report');
    await expect(page.locator('.pv-hero .ameta span')).toHaveText([
      'Galaxy Star Research',
      '28 Oct 2026',
      '7 min read',
    ]);
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([]);
  });

  test('Amharic: the same reader under /am, its links too', async ({ page }) => {
    await open(page, `/am${A01}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'am');
    await expect(page.locator('h1')).toHaveText(A01_TITLE);
    await expect(page.getByRole('link', { name: 'Back to insights' })).toHaveAttribute('href', '/am/insights');
    await expect(page.getByRole('link', { name: 'Talk to an advisor' })).toHaveAttribute('href', '/am#contact');
    await expect(page.locator('.inl-cta a')).toHaveAttribute('href', '/am/projects?status=under-construction');
    await expect(page.locator('.sim .simc').first()).toHaveAttribute(
      'href',
      '/am/insights/bole-cmc-or-ayat-where-your-budget-goes-further',
    );
    await expect(page.locator('.pv-bar a[aria-label="Share on LinkedIn"]')).toHaveAttribute(
      'href',
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`${SITE}/am${A01}`)}`,
    );
  });
});

test.describe('content', () => {
  test('the body blocks from the database, the in-article CTA and "Keep reading"', async ({ page }) => {
    await open(page);
    const prose = page.locator('article.prose');
    await expect(prose.locator('p.lede')).toHaveCount(1);
    await expect(prose.locator('.kbox > div b')).toHaveText(['[00]%', '[00] days', '[00]%']);
    await expect(prose.locator('h2')).toHaveText([
      'Ready-to-move homes sold first',
      'Off-plan buyers want written schedules',
      'What to watch before year-end',
    ]);
    await expect(prose.locator('ul li')).toHaveCount(3);
    await expect(prose.locator('.rule .mini')).toHaveText('Published 28 Oct 2026 · Galaxy Star Research');
    // The aside: an advisor, then the category's page (a market report: properties).
    await expect(page.getByRole('link', { name: 'Talk to an advisor' })).toHaveAttribute('href', '/#contact');
    await expect(page.locator('.rd-side .btn-ghost.btn-sm').first()).toHaveText('Browse properties');
    await expect(page.locator('.rd-side .btn-ghost.btn-sm').first()).toHaveAttribute('href', '/properties');
    // Same category first, then the newest (the design's rule).
    await expect(page.locator('.sim .simc b')).toHaveText([
      'Bole, CMC or Ayat? Where your budget goes further',
      'Galaxy Star opens the launch list for Summit Park Residences',
      'Off-plan or ready to move? How to choose',
    ]);
    await expect(page.locator('.sim .simc .sub').first()).toHaveText('16 Sep 2026 · 5 min read');

    // The CTA's destination code is a real route.
    await prose.locator('.inl-cta').getByRole('link', { name: 'See projects under construction' }).click();
    await expect(page).toHaveURL(/\/projects\?status=under-construction$/);
    await expect(page.locator('#results h2')).toHaveText('4 projects · Under construction');
  });

  test('every in-article CTA of every published article resolves', async ({ page, request }) => {
    const rows = await conn.db
      .select({ slug: t.articles.slug, body: t.articles.body })
      .from(t.articles)
      .where(eq(t.articles.status, 'published'));
    const ctas = rows.flatMap((a) => a.body.en.flatMap((b) => (b.type === 'cta' ? [[a.slug, b.href] as const] : [])));
    expect(ctas).toHaveLength(13);
    for (const [slug, href] of ctas) {
      expect((await request.get(href)).status(), `${slug} → ${href}`).toBe(200);
    }
    await open(page, D01);
    await expect(page.locator('.inl-cta a')).toHaveAttribute('href', '/diaspora');
    await expect(page.locator('.rd-side .btn-ghost.btn-sm').first()).toHaveText('Diaspora & Investment');
  });

  test('an image block: the photo with its caption as alt text', async ({ page }) => {
    await open(page, G01);
    const figure = page.locator('article.prose figure');
    await expect(figure.locator('img')).toHaveAttribute(
      'alt',
      'A finished living room at a ready-to-move Galaxy Star home.',
    );
    await expect(figure.locator('figcaption')).toHaveText(
      'A finished living room at a ready-to-move Galaxy Star home.',
    );
    await expect(page.locator('article.prose ul')).toHaveCount(2);
  });

  test('a press release ends with the boilerplate: figures from the projects, the media contact', async ({ page }) => {
    await open(page, P01);
    const prose = page.locator('article.prose');
    await expect(prose.locator('blockquote')).toContainText('[Spokesperson name], [Title], Galaxy Star');
    await expect(prose.locator('h2').last()).toHaveText('About Galaxy Star');
    await expect(prose.locator(':scope > p').nth(-2)).toHaveText(
      'Galaxy Star Real Estate develops residential and commercial projects across Addis Ababa. Since 2017 it has ' +
        'delivered eight projects and handed over 532 homes, every one on or before the contract date.',
    );
    await expect(prose.locator(':scope > p').last()).toHaveText(
      'Media contact: [Name], Communications · [press@email-address] · +251 [00 000 0000]',
    );
    await expect(page.locator('.rd-side .btn-ghost.btn-sm').first()).toHaveText('See all projects');
    // Articles that are not press releases have none.
    await open(page, G01);
    await expect(page.locator('article.prose h2', { hasText: 'About Galaxy Star' })).toHaveCount(0);
  });
});

test.describe('ways in and back', () => {
  test('the list, Home, Diaspora and the menu card link to article pages that open', async ({ page, request }) => {
    const hrefs = new Set<string>();
    await page.goto('/insights');
    for (const a of await page.locator('#results .acard h3 a, .pj-feat .btn-gold, #press .prl a').all()) {
      hrefs.add((await a.getAttribute('href'))!);
    }
    // The Insights mega menu's card (`ins|r-a01`).
    const card = await page.locator('header.hdr .mega .mf[href^="/insights/"]').getAttribute('href');
    expect(card).toBe(A01);
    await page.goto('/');
    const home = await page
      .locator('#insights .card .lnk')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(home).toHaveLength(3);
    home.forEach((h) => hrefs.add(h!));
    await page.goto('/diaspora');
    const checklist = await page.getByRole('link', { name: 'Read the full diaspora checklist →' }).getAttribute('href');
    expect(checklist).toBe(D01);
    hrefs.add(checklist!);
    // The first nine cards, the featured report and the three press releases: every article but those past "Load
    // more".
    expect(hrefs.size).toBeGreaterThanOrEqual(11);
    for (const href of hrefs) {
      expect(href, href).toMatch(/^\/insights\/[a-z0-9-]+$/);
      expect((await request.get(href)).status(), href).toBe(200);
    }
  });

  test('from the list: back and close return to it with its query', async ({ page }) => {
    await freshIp(page);
    await page.goto('/insights?category=guides&sort=read');
    await expect(page.locator('#results h2')).toHaveText('Buyer guides');
    await page.locator('#results .acard h3 a').first().click();
    await expect(page).toHaveURL(/\/insights\/how-to-verify-a-title-deed-in-addis-ababa-before-you-pay$/);
    const entries = await page.evaluate(() => history.length);
    await hydrated(page);
    await page.getByRole('link', { name: 'Close article' }).click();
    await expect(page).toHaveURL(/\/insights\?category=guides&sort=read$/);
    await expect(page.locator('#results .mini').first()).toHaveText('3 pieces · most read first');
    // A step back in history, not a new entry.
    expect(await page.evaluate(() => history.length)).toBe(entries);

    await page.locator('#results .acard h3 a').nth(1).click();
    await hydrated(page);
    await page.getByRole('link', { name: 'Back to insights' }).click();
    await expect(page).toHaveURL(/\/insights\?category=guides&sort=read$/);
  });

  test('closed at once, before the page tagged its history entry: still a step back to the list', async ({ page }) => {
    await freshIp(page);
    await page.goto('/insights?category=press');
    // The list's islands have hydrated (it marks plain clicks on article links).
    await page.waitForFunction(() =>
      Object.keys(document.querySelector('.cat-tabs button')!).some((k) => k.startsWith('__reactProps')),
    );
    await page.locator('#results .acard h3 a').first().click();
    await expect(page).toHaveURL(/\/insights\/[a-z0-9-]+$/);
    await hydrated(page);
    // As a click in the moment between hydration and the page's effect: the entry untagged, the list's mark unread.
    const entries = await page.evaluate(() => {
      const { ['gs-insights-from-list']: list, ...rest } = (history.state ?? {}) as Record<string, unknown>;
      history.replaceState(rest, '');
      sessionStorage.setItem('gs-insights-open', JSON.stringify({ to: location.pathname, list, at: Date.now() }));
      return history.length;
    });
    await page.getByRole('link', { name: 'Close article' }).click();
    await expect(page).toHaveURL(/\/insights\?category=press$/);
    expect(await page.evaluate(() => history.length)).toBe(entries);
  });

  test('opened directly or from another article: back links to the list', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('link', { name: 'Back to insights' })).toHaveAttribute('href', '/insights');
    await page.locator('.sim .simc').first().click();
    await expect(page).toHaveURL(/\/insights\/bole-cmc-or-ayat-where-your-budget-goes-further$/);
    await hydrated(page);
    await expect(page.locator('h1')).toHaveText('Bole, CMC or Ayat? Where your budget goes further');
    await page.getByRole('link', { name: 'Close article' }).click();
    await expect(page).toHaveURL(/\/insights$/);
    await expect(page.locator('#results h2')).toHaveText('Latest');
  });
});

test.describe('sharing', () => {
  test('WhatsApp and LinkedIn share the canonical URL; "Copy link" copies it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page);
    const url = `${SITE}${A01}`;
    const wa = `https://wa.me/?text=${encodeURIComponent(`${A01_TITLE} — ${url}`)}`;
    await expect(page.locator('.pv-bar a[aria-label="Share on WhatsApp"]')).toHaveAttribute('href', wa);
    await expect(page.locator('.prose .rule a.btn-wa')).toHaveAttribute('href', wa);
    await expect(page.locator('.pv-bar a[aria-label="Share on LinkedIn"]')).toHaveAttribute(
      'href',
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
    );
    for (const a of await page.locator('.pv-bar .shr a[target="_blank"], .prose .rule a.btn-wa').all()) {
      await expect(a).toHaveAttribute('rel', 'noopener');
    }

    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.locator('.pv-bar .fbtn').click();
    // One confirmation for both buttons, as the design's `copied`.
    await expect(page.locator('.pv-bar .fbtn')).toHaveText('✓ Link copied');
    await expect(page.locator('.prose .rule .fbtn')).toHaveText('✓ Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  });

  test('on a phone, in Amharic: the footer’s "Copy link" copies the /am link', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `/am${A01}`);
    await page.locator('.prose .rule .fbtn').click();
    await expect(page.locator('.prose .rule .fbtn')).toHaveText('✓ Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${SITE}/am${A01}`);
  });
});

test.describe('reading progress', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('the bar follows the sheet’s own scroll, without moving the layout', async ({ page }) => {
    await open(page);
    const bar = page.locator('.rd-prog');
    const scaleX = () => bar.evaluate((el) => Number(getComputedStyle(el).scale.split(' ')[0]));
    await expect.poll(scaleX).toBe(0);
    const box = await bar.boundingBox();
    await page.locator('.pv').evaluate((el) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) / 2));
    await expect.poll(scaleX).toBeCloseTo(0.5, 1);
    await page.locator('.pv').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(scaleX).toBe(1);
    // Sticky under the bar (68 px), 3 px high, in the same place: only its scale changes.
    expect(await bar.boundingBox()).toMatchObject({ y: 68, height: 3, x: box!.x });
  });
});

test.describe('monthly brief', () => {
  test('the design’s check, then a subscriber from this article (and its nurture lead)', async ({ page }) => {
    await open(page);
    const panel = page.locator('.rd-side .panel');
    await panel.getByRole('button', { name: 'Subscribe' }).click();
    await expect(panel.locator('.err')).toHaveText('Enter an email or WhatsApp number.');
    await expect(panel.getByLabel('Email or WhatsApp')).toHaveClass('bad');
    await expect(panel.getByLabel('Email or WhatsApp')).toBeFocused();

    const email = `reader-${Date.now()}@example.com`;
    await panel.getByLabel('Email or WhatsApp').fill(email);
    const response = page.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
    await panel.getByRole('button', { name: 'Subscribe' }).click();
    const res = await response;
    const body = (await res.json()) as { ok: boolean; reference: string | null };
    expect(res.status()).toBe(201);
    expect(body.reference).toMatch(/^GS-\d{6}$/);
    await expect(panel.getByRole('status')).toHaveText('✓ Subscribed');
    await expect(panel.getByLabel('Email or WhatsApp')).toHaveCount(0);

    const [sub] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.contact, email));
    expect(sub).toMatchObject({
      contactType: 'email',
      topics: ['market', 'guides'],
      frequency: 'monthly',
      sourcePage: A01,
      sourceArticleId: 'a01',
      language: 'en',
    });
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
    expect(lead).toMatchObject({ captureForm: 'monthly_brief', email, assignedTeamId: 'marketing-nurture' });
    expect(lead!.formData).toMatchObject({ articleId: 'a01' });
  });
});
