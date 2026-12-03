// Insights list (src/app/(site)/[locale]/insights/page.tsx, Insights.dc.html): the URL ⇄ state round trip (server
// render, history, back/forward, the menu's category links and #press / #subscribe), search, sort, "Load more", the
// links to the article pages, and both forms checked through the API response and the rows they store in the dev
// database (subscribers + the nurture lead of a new subscriber; media_requests).
import { desc, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import * as t from '../../src/server/db/schema';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

// Reduced motion: no smooth scrolling or reveals in the way of the clicks.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    [
      'header.hdr .menu-btn',
      '.cat-tabs button',
      '#results select',
      '#press .glowb .btn-gold',
      '#subscribe .btn-gold',
    ].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = '/insights') {
  await freshIp(page);
  await page.goto(path);
  await hydrated(page);
}

/** Clicks and returns the JSON the lead API answered. */
async function submitAndRead(page: Page, click: () => Promise<void>) {
  const response = page.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await click();
  const res = await response;
  return { status: res.status(), body: (await res.json()) as { ok: boolean; reference: string | null } };
}

const query = (page: Page) => new URL(page.url()).search;
const cards = (page: Page) => page.locator('#results article.card');
const titles = (page: Page) => cards(page).locator('h3');
const summary = (page: Page) => page.locator('#results h2');
const subSummary = (page: Page) => page.locator('#results h2 + .mini');
const featured = (page: Page) => page.locator('section[aria-labelledby="feat-h"]');
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const search = (page: Page) => page.locator('.qbox input');

const LATEST = [
  'Galaxy Star opens the launch list for Summit Park Residences',
  'Off-plan or ready to move? How to choose',
  'Buying from abroad: the diaspora checklist, step by step',
  'Sarbet Heights reaches floor 7',
  'How to verify a title deed in Addis Ababa before you pay',
  'Bole, CMC or Ayat? Where your budget goes further',
  'Paying in USD: how diaspora installment plans work',
  'Galaxy Plaza Megenagna completes basement and piling works',
  'Understanding construction-linked payment plans',
];

test.describe('the list lives in the URL', () => {
  test('a menu URL renders its state on the server', async ({ page, request }) => {
    // The HTML itself (before any script runs) has the category's results and no featured report.
    const html = await (await request.get('/insights?category=press')).text();
    expect(html).toMatch(/aria-live="polite">Press releases<\/h2>/);
    expect(html).toContain('3 pieces · newest first');
    expect(html).toMatch(/<button[^>]*aria-selected="true"[^>]*class="cat on"[^>]*>.*?Press releases/);
    expect(html).not.toContain('id="feat-h"');

    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await open(page, '/insights?category=press');
    await expect(summary(page)).toHaveText('Press releases');
    await expect(tab(page, 'Press releases')).toHaveAttribute('aria-selected', 'true');
    await expect(titles(page)).toHaveText([
      'Galaxy Star opens the launch list for Summit Park Residences',
      'Galaxy Plaza Megenagna completes basement and piling works',
      'CMC Garden Villas handed over four weeks early',
    ]);
    await expect(featured(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible();
    // Each tab counts its published articles matching the search.
    await expect(page.locator('.cat-tabs .n')).toHaveText(['13', '2', '3', '2', '3', '3']);
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([]);
  });

  test('the default page: the featured report, then the 9 newest of the other 12', async ({ page }) => {
    await open(page);
    await expect(featured(page).locator('h2')).toHaveText('Addis Ababa homes market: Q3 2026 review');
    await expect(featured(page).locator('.ameta span')).toHaveText([
      '28 Oct 2026',
      '7 min read',
      'Galaxy Star Research',
    ]);
    await expect(summary(page)).toHaveText('Latest');
    await expect(subSummary(page)).toHaveText('12 pieces · newest first');
    await expect(titles(page)).toHaveText(LATEST);
    await expect(cards(page).first().locator('.rule')).toHaveText(/Galaxy Star Communications\s*Read release →/);
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  });

  test('tabs and the sort are history entries; back and forward restore them', async ({ page }) => {
    await open(page);
    await tab(page, 'Buyer guides').click();
    await expect.poll(() => query(page)).toBe('?category=guides');
    await expect(summary(page)).toHaveText('Buyer guides');
    await expect(featured(page)).toHaveCount(0);
    await expect(titles(page)).toHaveText([
      'Off-plan or ready to move? How to choose',
      'How to verify a title deed in Addis Ababa before you pay',
      'Understanding construction-linked payment plans',
    ]);

    await page.locator('#results').getByLabel('Sort').selectOption({ label: 'Most read' });
    await expect.poll(() => query(page)).toBe('?category=guides&sort=read');
    await expect(subSummary(page)).toHaveText('3 pieces · most read first');
    await expect(titles(page)).toHaveText([
      'How to verify a title deed in Addis Ababa before you pay',
      'Off-plan or ready to move? How to choose',
      'Understanding construction-linked payment plans',
    ]);

    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('?category=guides');
    await expect(page.locator('#results').getByLabel('Sort')).toHaveValue('new');
    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('');
    await expect(featured(page)).toBeVisible();
    await expect(tab(page, 'All')).toHaveAttribute('aria-selected', 'true');
    await page.evaluate(() => history.forward());
    await expect(summary(page)).toHaveText('Buyer guides');

    // A shared link reloads in the same state; "Clear filters" keeps the sort.
    await page.goto('/insights?category=guides&sort=read');
    await hydrated(page);
    await expect(titles(page).first()).toHaveText('How to verify a title deed in Addis Ababa before you pay');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect.poll(() => query(page)).toBe('?sort=read');
    await expect(summary(page)).toHaveText('Latest');
    await expect(titles(page).first()).toHaveText('How to verify a title deed in Addis Ababa before you pay');
  });

  test('search filters as you type; the URL follows without new history entries', async ({ page }) => {
    await open(page);
    await tab(page, 'Buyer guides').click();
    await expect.poll(() => query(page)).toBe('?category=guides');
    await search(page).fill('title');
    await expect(summary(page)).toHaveText('Buyer guides · “title”');
    await expect(subSummary(page)).toHaveText('1 piece · newest first');
    await expect.poll(() => query(page)).toBe('?category=guides&q=title');
    // The other tabs count their matches ("title documents" in a press release).
    await expect(page.locator('.cat-tabs .n')).toHaveText(['2', '0', '1', '0', '0', '1']);
    // Typing replaced the entry: back goes to the page before the tab.
    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('');
    await expect(search(page)).toHaveValue('');
    await expect(featured(page)).toBeVisible();

    // A search with no match: the design's empty state; "Show all articles" clears it.
    await open(page, '/insights?q=mortgage');
    await expect(search(page)).toHaveValue('mortgage');
    await expect(summary(page)).toHaveText('All articles · “mortgage”');
    const empty = page.locator('#results .empty');
    await expect(empty.getByRole('heading')).toHaveText('Nothing on that yet.');
    await expect(empty.getByRole('link', { name: 'Subscribe' })).toHaveAttribute('href', '#subscribe');
    await empty.getByRole('button', { name: 'Show all articles' }).click();
    await expect.poll(() => query(page)).toBe('');
    await expect(search(page)).toHaveValue('');
    await expect(titles(page)).toHaveText(LATEST);
  });

  test('"Load more" shows 6 more and stays in the URL; a new tab starts again at 9', async ({ page }) => {
    await open(page);
    await expect(cards(page)).toHaveCount(9);
    await expect(page.locator('#results').getByText('Showing 9 of 12')).toBeVisible();
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect.poll(() => query(page)).toBe('?shown=15');
    await expect(cards(page)).toHaveCount(12);
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
    await expect(titles(page).last()).toHaveText('CMC Garden Villas handed over four weeks early');
    await page.reload();
    await hydrated(page);
    await expect(cards(page)).toHaveCount(12);
    // The sort keeps the cards shown; a tab resets them.
    await page.locator('#results').getByLabel('Sort').selectOption('read');
    await expect.poll(() => query(page)).toBe('?sort=read&shown=15');
    await expect(cards(page)).toHaveCount(12);
    await tab(page, 'Project news').click();
    await expect.poll(() => query(page)).toBe('?category=news&sort=read');
  });

  test('menu links reset the other filters; #press and #subscribe scroll to their sections', async ({ page }) => {
    await open(page, '/insights?q=title&sort=read&shown=15');
    const nav = page.locator('header.hdr .nav > div.nv').nth(2);
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Press releases' }).click();
    await expect.poll(() => query(page)).toBe('?category=press');
    await expect(summary(page)).toHaveText('Press releases');
    await expect(search(page)).toHaveValue('');
    await expect(page.locator('#results').getByLabel('Sort')).toHaveValue('new');

    await page.mouse.move(700, 600);
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Market reports' }).click();
    await expect.poll(() => query(page)).toBe('?category=market');
    await expect(titles(page)).toHaveText([
      'Addis Ababa homes market: Q3 2026 review',
      'Bole, CMC or Ayat? Where your budget goes further',
    ]);

    await page.mouse.move(700, 600);
    await nav.locator('a.nv-t').hover();
    await expect(nav.locator('.mega a', { hasText: 'Media kit' })).toHaveAttribute('href', '#press');
    await nav.locator('.mega a', { hasText: 'Media kit' }).click();
    await expect.poll(() => new URL(page.url()).hash).toBe('#press');
    await expect(page.locator('#press-h')).toBeInViewport();

    await page.locator('header.hdr').getByRole('link', { name: 'Get the monthly brief' }).click();
    await expect.poll(() => new URL(page.url()).hash).toBe('#subscribe');
    await expect(page.locator('#sub-h')).toBeInViewport();

    // From another page, the footer's "Press releases" and a menu link open the list in that state.
    await page.goto('/');
    await page.locator('footer').getByRole('link', { name: 'Press releases' }).click();
    await expect(page).toHaveURL(/\/insights\?category=press$/);
    await hydrated(page);
    await expect(summary(page)).toHaveText('Press releases');
  });

  test('the featured report, the cards and the press releases link to the article pages', async ({ page }) => {
    await open(page);
    await expect(featured(page).getByRole('link', { name: 'Read the report' })).toHaveAttribute(
      'href',
      '/insights/addis-ababa-homes-market-q3-2026-review',
    );
    await expect(featured(page).getByRole('link', { name: 'Get it monthly' })).toHaveAttribute('href', '#subscribe');
    const card = cards(page).filter({ hasText: 'How to verify a title deed' });
    const href = '/insights/how-to-verify-a-title-deed-in-addis-ababa-before-you-pay';
    for (const link of await card.getByRole('link').all()) await expect(link).toHaveAttribute('href', href);
    await expect(card.getByRole('link')).toHaveCount(3);
    await expect(card.getByRole('link', { name: /^Read article/ })).toBeVisible();
    await expect(page.locator('#press .prl a')).toHaveText(['Read', 'Read', 'Read']);
    await expect(page.locator('#press .prl a').first()).toHaveAttribute(
      'href',
      '/insights/galaxy-star-opens-the-launch-list-for-summit-park-residences',
    );
    await expect(page.locator('#press .prl .pd').first()).toHaveText('21Oct 2026');
    // The media contact stays a placeholder until the client supplies it.
    await expect(page.locator('#press aside .panel')).toHaveText(
      /Media contact\s*\[Name\] · Communications\s*\[press@email-address\]\s*\+251 \[00 000 0000\]/,
    );

    await open(page, '/am/insights');
    await expect(featured(page).getByRole('link', { name: 'Read the report' })).toHaveAttribute(
      'href',
      '/am/insights/addis-ababa-homes-market-q3-2026-review',
    );
    await expect(page.locator('header.hdr .nav.am')).toBeVisible();
    await expect(page).toHaveTitle(/Insights & newsroom/);
  });
});

test.describe('forms', () => {
  test('monthly brief: the design’s check, then a subscriber (and a nurture lead when new)', async ({ page }) => {
    await open(page);
    const form = page.locator('#subscribe');
    await form.getByRole('button', { name: 'Subscribe' }).click();
    await expect(form.locator('.err')).toHaveText('Enter an email or WhatsApp number.');
    await expect(form.getByLabel('Email or WhatsApp *')).toHaveClass('bad');

    const email = `brief-${Date.now()}@example.com`;
    await form.getByLabel('Email or WhatsApp *').fill(email);
    const topics = form.getByRole('group', { name: 'Topics' });
    await expect(topics.getByRole('button', { pressed: true })).toHaveText(['Market reports', 'Buyer guides']);
    await topics.getByRole('button', { name: 'Buyer guides' }).click();
    await topics.getByRole('button', { name: 'Press releases' }).click();
    await form.getByRole('group', { name: 'How often' }).getByRole('button', { name: 'Every new article' }).click();
    const { status, body } = await submitAndRead(page, () => form.getByRole('button', { name: 'Subscribe' }).click());
    expect(status).toBe(201);
    expect(body.reference).toMatch(/^GS-\d{6}$/);
    const done = form.getByRole('status');
    await expect(done.getByRole('heading')).toHaveText('You are subscribed.');
    await expect(done.locator('p')).toHaveText(
      'You will get every new article, covering market reports, press releases.',
    );

    const [sub] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.contact, email));
    expect(sub).toMatchObject({
      contactType: 'email',
      topics: ['market', 'press'],
      frequency: 'every_article',
      sourcePage: '/insights',
      language: 'en',
      unsubscribedAt: null,
    });
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
    expect(lead).toMatchObject({ captureForm: 'monthly_brief', email, assignedTeamId: 'marketing-nurture' });

    // Signing up again changes the preferences only: no new lead.
    await open(page, '/insights?category=guides');
    const again = page.locator('#subscribe');
    await again.getByLabel('Email or WhatsApp *').fill(email);
    const second = await submitAndRead(page, () => again.getByRole('button', { name: 'Subscribe' }).click());
    expect(second).toEqual({ status: 201, body: { ok: true, reference: null } });
    await expect(again.getByRole('status').locator('p')).toHaveText(
      'Your first monthly brief arrives at the start of next month, covering market reports, buyer guides.',
    );
    const [updated] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.contact, email));
    expect(updated).toMatchObject({ topics: ['market', 'guides'], frequency: 'monthly', sourcePage: '/insights' });
  });

  test('media kit: the design’s check, then a media request for Communications (no lead)', async ({ page }) => {
    await open(page);
    const kit = page.locator('#press .glowb');
    await kit.getByRole('button', { name: 'Send me the media kit' }).click();
    await expect(kit.locator('.err')).toHaveText('Enter a work email.');
    await expect(kit.getByLabel('Work email *')).toHaveClass('bad');
    await kit.getByLabel('Work email *').fill('not-an-email');
    await kit.getByRole('button', { name: 'Send me the media kit' }).click();
    await expect(kit.locator('.err')).toHaveText('Enter a work email.');

    const email = `press-${Date.now()}@publication.example`;
    await kit.getByLabel('Work email *').fill(email);
    const { status, body } = await submitAndRead(page, () =>
      kit.getByRole('button', { name: 'Send me the media kit' }).click(),
    );
    expect(status).toBe(201);
    expect(body).toEqual({ ok: true, reference: null });
    await expect(kit.getByRole('status')).toHaveText('Media kit link sent. It is valid for 7 days.');
    await expect(kit.getByLabel('Work email *')).toHaveCount(0);
    const [request] = await conn.db
      .select()
      .from(t.mediaRequests)
      .where(eq(t.mediaRequests.email, email))
      .orderBy(desc(t.mediaRequests.id));
    expect(request).toMatchObject({ email, status: 'waiting' });
  });

  test('a server error keeps the form and says why', async ({ page }) => {
    await open(page);
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
    );
    const form = page.locator('#subscribe');
    await form.getByLabel('Email or WhatsApp *').fill('0911 000 111');
    await form.getByRole('button', { name: 'Subscribe' }).click();
    await expect(form.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
    await expect(form.getByLabel('Email or WhatsApp *')).toHaveValue('0911 000 111');
  });
});
