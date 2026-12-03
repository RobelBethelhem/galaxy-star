// The media library (the owner's requirement: the website's photos as pictures with their names, in one place; a
// photo added there and then used; where each photo is used). It changes Home's walk-through, which other browser
// tests read, so it runs alone, after them (the `website-status` project), and puts everything back.
// - The sidebar's "Media library" opens the library: every photo with its description, file and where it is used.
// - A photo is added with its description; it is "Not used yet".
// - In Home & pages, a part's photo place opens the library as a panel ("Browse photos"): the photo is found by its
//   description and chosen with a click; the preview shows it at once, the website after "Publish".
// - The library then says where the photo is used; its description is changed there.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, like } from 'drizzle-orm';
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

const tag = () => randomBytes(3).toString('hex');
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

async function signedIn(browser: Browser, baseURL: string): Promise<Page> {
  const user = await makeStaff(conn.db, 'content_editor', { name: `Media${tag()} Editor` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1600, height: 1000 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  context.setDefaultTimeout(30_000);
  return context.newPage();
}

test('a photo added in the media library is chosen in Home & pages by its picture, and the library says where it is used', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const admin = await signedIn(browser, baseURL!);
  const siteContext = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await siteContext.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  const site = await siteContext.newPage();
  const walk = and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, 'walk'));
  const [before] = await conn.db.select().from(t.pageSections).where(walk);
  const scene3 = (before!.content as { scenes: string[] }).scenes[2]!;
  const mediaBefore = (
    await conn.db.select({ id: t.media.id }).from(t.media).where(like(t.media.pathname, 'pages/home/%'))
  ).map((m) => m.id);
  const id = tag();
  const description = `Show home living room, E2E ${id}`;
  try {
    // The sidebar's item opens the library.
    await admin.goto('/admin/website');
    await admin.locator('aside.side a.ni', { hasText: 'Media library' }).click();
    await expect(admin).toHaveURL(/\/admin\/media$/);
    await expect(admin.locator('aside.side a.ni.on')).toHaveText('Media library');
    await expect(admin.locator('header.top strong')).toContainText('Media library ·');
    // A photo with its name and where it is used (the advisors photo is on three pages).
    await admin.getByLabel('Find a photo').fill('gs-advisors');
    const advisors = admin.locator('[data-media]', { hasText: 'gs-advisors.jpg' });
    await expect(advisors.locator('[data-qa="media-uses"] strong')).toContainText('Used in');
    await expect(advisors.getByRole('link', { name: 'About us › Hero · Cover photo' })).toHaveAttribute(
      'href',
      '/admin/website',
    );
    await admin.getByLabel('Find a photo').fill('');

    // A photo added with its description: not used yet.
    const add = admin.locator('[data-qa="media-add"]');
    await add.getByRole('button', { name: 'Upload photo…' }).click();
    await expect(add.locator('[role="status"]')).toContainText('Describe the photo first');
    await add.getByLabel(/^What the photo shows/).fill(description);
    const chooser = admin.waitForEvent('filechooser');
    await add.getByRole('button', { name: 'Upload photo…' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'show-home.jpg',
      mimeType: 'image/jpeg',
      buffer: readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-enter.jpg')),
    });
    await expect(add.locator('[role="status"]')).toContainText('Added.');
    const tile = admin.locator('[data-media]').first();
    await expect(tile.getByLabel('Description')).toHaveValue(description);
    await expect(tile.locator('[data-qa="media-uses"]')).toContainText('Not used yet');
    const mediaId = (await tile.getAttribute('data-media'))!;
    const [uploaded] = await conn.db.select({ url: t.media.url }).from(t.media).where(eq(t.media.id, mediaId));

    // Home & pages: the walk-through's third scene, chosen in the library's panel by its picture.
    await admin.goto('/admin/website');
    await admin.frameLocator('iframe[title^="Preview of"]').locator('[data-gs-part="walk"]').first().waitFor();
    await admin.locator('.sec[data-part="walk"] .secbtn').click();
    const box = admin.locator('[data-qa="part-editor"] [data-photo="walk.scene3"]');
    await box.getByRole('button', { name: 'Browse photos' }).click();
    const picker = admin.getByRole('dialog', { name: 'Media library' });
    await picker.getByLabel('Find a photo').fill(`E2E ${id}`);
    await expect(picker.locator('[role="status"]')).toHaveText('1 photo');
    await expect(picker.locator('[data-media]')).toContainText('Not used yet');
    await picker.locator(`[data-media="${mediaId}"]`).click();
    await expect(picker).toHaveCount(0);
    await expect(box).toContainText('changed, not yet published');
    await expect(
      admin.frameLocator('iframe[title^="Preview of"]').locator('[data-gs-photo="walk.scene3"]'),
    ).toHaveAttribute('src', uploaded!.url);
    await admin
      .locator('header.top')
      .getByRole('button', { name: /^Publish \d+ changes?$/ })
      .click();
    await expect(admin.locator('header.top [data-qa-extra="status"]')).toHaveText('Published to the website: 1 photo.');
    await site.goto('/');
    const file = uploaded!.url.split('/').at(-1)!;
    await expect(
      site.locator(`#walk img[src*="${encodeURIComponent(file)}"], #walk img[src*="${file}"]`).first(),
    ).toBeAttached();

    // The library now says where it is used; its description is changed there.
    await admin.goto('/admin/media');
    await admin.getByLabel('Find a photo').fill(`E2E ${id}`);
    const used = admin.locator(`[data-media="${mediaId}"]`);
    await expect(used.locator('[data-qa="media-uses"] strong')).toHaveText('Used in 1 place');
    await expect(used.getByRole('link', { name: 'Home › Walk-through · Scene 03 · Gather' })).toBeVisible();
    await used.getByLabel('Description').fill(`${description}, by the window`);
    await used.getByRole('button', { name: 'Save description' }).click();
    await expect(used.locator('[role="status"]')).toHaveText('Saved: the website uses this description for the photo.');
    await site.goto('/');
    await expect(site.locator(`#walk img[alt="${description}, by the window"]`).first()).toBeAttached();
  } finally {
    // The walk-through as it was (through the API, so the website is refreshed), then the test's uploads removed.
    const res = await admin.request.post('/api/crm/website/home', { data: { photos: { 'walk.scene3': scene3 } } });
    expect(res.status(), await res.text()).toBe(200);
    await conn.db.update(t.pageSections).set({ content: before!.content }).where(walk);
    const now = await conn.db
      .select({ id: t.media.id, pathname: t.media.pathname })
      .from(t.media)
      .where(like(t.media.pathname, 'pages/home/%'));
    const ours = now.filter((m) => !mediaBefore.includes(m.id));
    if (ours.length) {
      await conn.db.delete(t.media).where(
        inArray(
          t.media.id,
          ours.map((m) => m.id),
        ),
      );
      const root = resolve(ROOT, process.env.MEDIA_ROOT ?? './storage/media');
      for (const m of ours) {
        const path = join(root, ...m.pathname.split('/'));
        if (existsSync(path)) rmSync(path);
      }
    }
    await admin.context().close();
    await siteContext.close();
  }
});
