// Insights & newsroom changes what the website shows (docs/qa/crm-content/README.md "What saves"). A Content Editor
// creates an article, writes it, uploads its cover and publishes it: /insights, its own page and Home's insights show
// it at once. A published article's title changes in place (same address); saving it as a draft takes it off the
// website again (its page answers 404). These tests add an article that the other browser tests' Insights and Home
// checks would see, so they run alone, after them (the `website-status` project), and remove the article, its photo
// and its file whatever happens (the audit events stay: the log is append-only).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { eq, inArray, like } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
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
  const user = await makeStaff(conn.db, 'content_editor', { name: `Content${tag()} Editor` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return context.newPage();
}
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return context.newPage();
}
const hydrated = (page: Page) =>
  page.waitForFunction(() => {
    const el = document.querySelector('.tabs2[aria-label="Editor"] button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });
const editor = (page: Page) => page.locator('aside[aria-label="Edit article"] > section').first();
const editorTab = (page: Page, name: string) => editor(page).getByRole('tab', { name }).click();

/** Deletes the test's articles (by title), their uploaded photos and files. */
async function cleanUp(marker: string) {
  const rows = await conn.db
    .select({ id: t.articles.id })
    .from(t.articles)
    .where(like(t.articles.title, `%${marker}%`));
  const ids = rows.map((r) => r.id);
  if (!ids.length) return;
  const photos = await conn.db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(like(t.media.pathname, 'articles/%'));
  const ours = photos.filter((m) => ids.some((id) => m.pathname.startsWith(`articles/${id}/`)));
  await conn.db.delete(t.articles).where(inArray(t.articles.id, ids));
  if (ours.length) {
    await conn.db.delete(t.media).where(
      inArray(
        t.media.id,
        ours.map((m) => m.id),
      ),
    );
    const root = resolve(ROOT, process.env.MEDIA_ROOT ?? './storage/media');
    for (const m of ours) {
      const file = join(root, ...m.pathname.split('/'));
      if (existsSync(file)) rmSync(file);
    }
  }
}

test('a Content Editor writes and publishes an article with a cover; the website shows it, then drops it again', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const marker = `E2E ${tag().toUpperCase()}`;
  const title = `Reading a payment plan ${marker}`;
  const edited = `Reading a payment plan, step by step ${marker}`;
  const lead = `Every off-plan home is paid in stages; this guide reads one plan line by line (${tag()}).`;
  const page = await signedIn(browser, baseURL!);
  try {
    await page.goto('/admin/content');
    await hydrated(page);

    // "+ New article": a draft, selected in the editor.
    await page.getByRole('button', { name: '+ New article' }).click();
    await expect(page.locator('.toast')).toHaveText('New draft created');
    await expect(editor(page).locator('h2.ct')).toHaveText('Untitled article');
    await expect(page.locator('section[aria-label="Articles"] .row.on')).toContainText('Untitled article');

    // The content, a cover photo (checked and stored by the server; alt text first), the lead paragraph.
    await editor(page).getByLabel('Title', { exact: true }).fill(title);
    await editor(page).getByLabel('Excerpt').fill('What each payment stage means, and when it falls due.');
    const jpeg = readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));
    await editor(page).getByLabel('New cover photo: description (alt text)').fill('Towers at dusk');
    const chooser = page.waitForEvent('filechooser');
    await editor(page)
      .getByRole('button', { name: /Upload cover/ })
      .click();
    await (await chooser).setFiles({ name: 'e2e-cover.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(page.locator('.toast')).toHaveText('Photo uploaded · save the article to use it');
    await expect(editor(page).locator('.cov.on img')).toHaveAttribute('src', /articles%2Fx\d+%2F/);
    await editorTab(page, 'Blocks & CTA');
    await editor(page).getByRole('button', { name: 'Edit block' }).first().click();
    await editor(page).getByLabel('Lead paragraph').fill(lead);
    await expect(editor(page).locator('.blk .bx').first()).toContainText('Every off-plan home is paid in stages');
    await editorTab(page, 'SEO');
    const slug = `reading-a-payment-plan-${marker.toLowerCase().replace(' ', '-')}`;
    await expect(editor(page).getByLabel('Page address')).toHaveValue(`/insights/${slug}`);

    // Published.
    await editorTab(page, 'Publishing');
    await editor(page).getByRole('button', { name: 'Published', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText('Published · live on the Insights page');
    await expect(editor(page).locator('.ch .cp')).toHaveText('Published');
    await expect(editor(page).getByText('Saved', { exact: true })).toBeVisible();

    // The website, at once: the Insights list, the article's page (title, lead, cover), Home's insights.
    const v = await visitor(browser);
    await v.goto('/insights');
    await expect(v.getByText(title).first()).toBeVisible();
    const res = await v.goto(`/insights/${slug}`);
    expect(res?.status()).toBe(200);
    await expect(v.locator('h1')).toHaveText(title);
    await expect(v.getByText(lead)).toBeVisible();
    await expect(v.locator(`img[src*="articles%2F"]`).first()).toBeAttached();
    await v.goto('/');
    await expect(v.getByText(title).first()).toBeAttached();

    // Edited in place: the same address, the new title.
    await page.reload();
    await hydrated(page);
    await page.locator('section[aria-label="Articles"] .row', { hasText: title }).click();
    await editor(page).getByLabel('Title', { exact: true }).fill(edited);
    await editor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText('Published · live on the Insights page');
    await v.goto(`/insights/${slug}`);
    await expect(v.locator('h1')).toHaveText(edited);
    await v.goto('/insights');
    await expect(v.getByText(edited).first()).toBeVisible();

    // Back to a draft: off the website, its page a 404.
    await editorTab(page, 'Publishing');
    await editor(page).getByRole('button', { name: 'Draft', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Save draft' }).click();
    await expect(page.locator('.toast')).toHaveText('Saved · taken off the Insights page');
    await v.goto('/insights');
    await expect(v.locator('h1').first()).toBeVisible();
    await expect(v.getByText(edited)).toHaveCount(0);
    const gone = await v.goto(`/insights/${slug}`);
    expect(gone?.status()).toBe(404);
    await v.goto('/');
    await expect(v.getByText(edited)).toHaveCount(0);
    await v.context().close();
  } finally {
    await cleanUp(marker);
    const left = await conn.db
      .select({ id: t.articles.id })
      .from(t.articles)
      .where(like(t.articles.title, `%${marker}%`));
    expect(left).toEqual([]);
    const [a01] = await conn.db
      .select({ featured: t.articles.featured })
      .from(t.articles)
      .where(eq(t.articles.id, 'a01'));
    expect(a01?.featured).toBe(true);
  }
});
