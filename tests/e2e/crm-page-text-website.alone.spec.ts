// "Page text" (Home & pages) changes the website's wording (the owner's requirement: every text of the website is
// managed from the CRM). This test rewords texts the other browser tests read, so it runs alone, after them (the
// `website-status` project in playwright.config.ts), and puts the wordings back as it found them whatever happens.
// - A Content Editor picks the Diaspora page, rewords a text of a Server Component in English and Amharic, a text
//   and a field's hint of a Client Component and the page's title, and publishes: `/diaspora` shows the English wordings at once and
//   `/am/diaspora` the Amharic one (and the English wording where there is no Amharic).
// - "Any other text": a project's name as the website shows it (a text from the database) is reworded the same way.
// - Emptying a wording and publishing shows the design's text again.
// (The page editor itself, where a part's texts are changed beside the preview: crm-page-editor.alone.spec.ts.)
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv } from '../../scripts/lib/env';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

let conn: Connection;
test.beforeAll(() => {
  loadEnv();
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});
test.describe.configure({ mode: 'serial' });

const tag = () => randomBytes(3).toString('hex');
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

async function signedIn(browser: Browser, baseURL: string): Promise<Page> {
  const user = await makeStaff(conn.db, 'content_editor', { name: `Text${tag()} Editor` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  // An action that cannot happen fails with its own message, not at the test's time limit.
  context.setDefaultTimeout(20_000);
  return context.newPage();
}
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  // An action that cannot happen fails with its own message, not at the test's time limit.
  context.setDefaultTimeout(20_000);
  return context.newPage();
}
const card = (page: Page) => page.locator('section[data-qa-extra="page-text"]');
/** The page editor is ready; "All texts of this page" is opened. */
const hydrated = async (page: Page) => {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-tool="texts"] > button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
  await page.locator('[data-tool="texts"] > button').click();
};
const row = (page: Page, text: string) => card(page).locator(`[data-text="${text}"]`);

/** Puts the wordings back: through the CRM's own API (so the website is refreshed), then the row exactly as it was. */
async function restore(page: Page, before: typeof t.siteSettings.$inferSelect | undefined, texts: string[]) {
  const res = await page.request.post('/api/crm/website/copy', {
    data: { changes: texts.map((text) => ({ text, en: '', am: '' })) },
  });
  expect(res.status(), await res.text()).toBe(200);
  if (before) {
    await conn.db
      .update(t.siteSettings)
      .set({ content: before.content, updatedBy: before.updatedBy, updatedAt: before.updatedAt })
      .where(eq(t.siteSettings.key, 'copy'));
  } else {
    await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
  }
}

test('a Content Editor rewords the Diaspora page in English and Amharic; the website shows it at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
  const page = await signedIn(browser, baseURL!);
  const id = tag();
  const SERVER_TEXT = 'From anywhere.'; // sections.tsx (a Server Component)
  const CLIENT_TEXT = 'Book consultation'; // booker.tsx (a Client Component): its submit button
  const HINT = 'Your name'; // the booker's name field
  const TITLE = 'Diaspora & Investment'; // the page's title (generateMetadata)
  const en = `Video tours, live ${id}`;
  const am = `የቀጥታ ቪዲዮ ጉብኝት ${id}`;
  const pick = `Book my call ${id}`;
  const hint = `Name as in your passport ${id}`;
  const title = `Diaspora desk ${id}`;
  try {
    // The website before: the design's texts.
    const site = await visitor(browser);
    await site.goto('/diaspora');
    await expect(site.getByText(SERVER_TEXT, { exact: true })).toBeVisible();
    await expect(site.getByRole('button', { name: CLIENT_TEXT, exact: true })).toBeVisible();

    await page.goto('/admin/website');
    await hydrated(page);
    await card(page).locator('select').selectOption('diaspora');
    await card(page).getByLabel('Find a text on any page').fill('from anywhere');
    await row(page, SERVER_TEXT).getByLabel('English').fill(en);
    await row(page, SERVER_TEXT).getByLabel('Amharic').fill(am);
    await expect(row(page, SERVER_TEXT)).toContainText('changed, not yet published');
    await card(page).getByLabel('Find a text on any page').fill(CLIENT_TEXT);
    await row(page, CLIENT_TEXT).getByLabel('English').fill(pick);
    await card(page).getByLabel('Find a text on any page').fill('');
    await card(page).locator('select').selectOption('diaspora');
    await card(page).getByLabel('Find a text on any page').fill(HINT);
    await row(page, HINT).getByLabel('English').fill(hint);
    await card(page).getByLabel('Find a text on any page').fill(TITLE);
    await row(page, TITLE).getByLabel('English').fill(title);

    await card(page).getByRole('button', { name: 'Publish 4 texts' }).click();
    await expect(card(page).locator('[data-qa-extra="status"]')).toHaveText('Published: 4 texts.');
    // The editor now shows them as reworded.
    await card(page).getByLabel('Find a text on any page').fill('from anywhere');
    await expect(row(page, SERVER_TEXT)).toContainText('reworded');
    await expect(row(page, SERVER_TEXT).getByLabel('English')).toHaveValue(en);

    // The website at once: English.
    await site.goto('/diaspora');
    await expect(site.getByText(en, { exact: true })).toBeVisible();
    await expect(site.getByText(SERVER_TEXT, { exact: true })).toHaveCount(0);
    await expect(site.getByRole('button', { name: pick, exact: true })).toBeVisible();
    await expect(site.getByPlaceholder(hint).first()).toBeAttached();
    await expect(site.getByPlaceholder(HINT, { exact: true })).toHaveCount(0);
    await expect(site).toHaveTitle(`${title} · Galaxy Star Real Estate`);
    // Amharic: its own wording, and the English wording where there is no Amharic one.
    await site.goto('/am/diaspora');
    await expect(site.getByText(am, { exact: true })).toBeVisible();
    await expect(site.getByRole('button', { name: pick, exact: true })).toBeVisible();
    // The language switch (a client-side navigation) brings the other language's wordings.
    await site.locator('header.hdr .lang button[aria-label="English"]').click();
    await expect(site).toHaveURL(/\/diaspora$/);
    await expect(site.getByText(en, { exact: true })).toBeVisible();

    // An emptied wording shows the design's text again.
    await row(page, SERVER_TEXT).getByLabel('English').fill('');
    await row(page, SERVER_TEXT).getByLabel('Amharic').fill('');
    await card(page).getByRole('button', { name: 'Publish 1 text' }).click();
    await expect(card(page).locator('[data-qa-extra="status"]')).toHaveText('Published: 1 text.');
    await site.goto('/diaspora');
    await expect(site.getByText(SERVER_TEXT, { exact: true })).toBeVisible();
    await expect(site.getByRole('button', { name: pick, exact: true })).toBeVisible();
  } finally {
    await restore(page, before, [SERVER_TEXT, CLIENT_TEXT, HINT, TITLE]);
    await page.context().close();
  }
});

test('"Any other text": a text typed as the website shows it is reworded too', async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
  const page = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  await site.goto('/projects/sarbet-heights');
  // The project's name comes from the database: no page lists it.
  const name = (await site.locator('h1').first().innerText()).trim();
  const reworded = `${name} · E2E ${tag()}`;
  expect(name).not.toBe('');
  try {
    await page.goto('/admin/website');
    await hydrated(page);
    await card(page).locator('select').selectOption('other');
    await card(page).getByLabel('A text that is not listed: type it exactly as the website shows it').fill(name);
    await card(page).getByRole('button', { name: 'Add this text' }).click();
    await row(page, name).getByLabel('English').fill(reworded);
    await card(page).getByRole('button', { name: 'Publish 1 text' }).click();
    await expect(card(page).locator('[data-qa-extra="status"]')).toHaveText('Published: 1 text.');

    await site.goto('/projects/sarbet-heights');
    await expect(site.locator('h1').first()).toHaveText(reworded);
  } finally {
    await restore(page, before, [name]);
    await page.context().close();
  }
  await site.goto('/projects/sarbet-heights');
  await expect(site.locator('h1').first()).toHaveText(name);
});
