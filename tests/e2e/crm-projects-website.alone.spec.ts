// Projects change what the website shows (plan Phase 3 "Done when": a Content Editor edits and publishes a project with
// no developer involved, and sees it live at once; the Content Editor cannot change unit status). These tests change
// CMC Townhomes, which the other browser tests read, so they run alone, after them (the `website-status` project in
// playwright.config.ts), and put the project back as they found it whatever happens.
// - A Content Editor edits the tagline and moves the construction slider, publishes: the Projects page's card and the
//   project page show it at once.
// - The same Content Editor posts a site update with a photo: the project page's Construction tab shows it at once.
// - The same Content Editor is refused a unit status change in Units & reservations.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

const PROJECT = 'cmctown';
const SLUG = 'cmc-townhomes';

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

async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<{ page: Page; user: TestUser }> {
  const user = await makeStaff(conn.db, role, { name: `Project${tag()} Editor` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  return { page: await context.newPage(), user };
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
const editor = (page: Page) => page.locator('aside[aria-label="Edit project"] > section').first();
const card = (page: Page) => page.locator('article.card').filter({ hasText: 'CMC Townhomes' }).first();

type Snapshot = { project: typeof t.projects.$inferSelect; updates: number[] };
async function snapshot(): Promise<Snapshot> {
  const [project] = await conn.db.select().from(t.projects).where(eq(t.projects.id, PROJECT));
  const updates = await conn.db
    .select({ id: t.siteUpdates.id })
    .from(t.siteUpdates)
    .where(eq(t.siteUpdates.projectId, PROJECT));
  return { project: project!, updates: updates.map((u) => u.id) };
}

/**
 * Puts CMC Townhomes back: the test's site updates and uploads removed, then the fields through the CRM's own API (so
 * the website is refreshed after the removal too).
 */
async function restore(page: Page, before: Snapshot) {
  const last = Math.max(0, ...before.updates);
  await conn.db.delete(t.siteUpdates).where(and(eq(t.siteUpdates.projectId, PROJECT), gt(t.siteUpdates.id, last)));
  const uploads = await conn.db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(and(eq(t.media.projectId, PROJECT), eq(t.media.folder, 'projects')));
  if (uploads.length) {
    await conn.db.delete(t.media).where(
      inArray(
        t.media.id,
        uploads.map((m) => m.id),
      ),
    );
    const root = resolve(ROOT, process.env.MEDIA_ROOT ?? './storage/media');
    for (const m of uploads) {
      const file = join(root, ...m.pathname.split('/'));
      if (existsSync(file)) rmSync(file);
    }
  }
  const p = before.project;
  // A change of its own first, so that restoring the fields always refreshes the website (the removals included).
  await page.request.post(`/api/crm/projects/${PROJECT}`, { data: { tag: `${p.tagline?.en ?? ''} ·` } });
  const res = await page.request.post(`/api/crm/projects/${PROJECT}`, {
    data: { tag: p.tagline?.en ?? '', prog: p.progressPercent, built: p.floorsStructurallyComplete },
  });
  expect(res.status(), await res.text()).toBe(200);
  await conn.db
    .update(t.projects)
    .set({ tagline: p.tagline, updatedAt: p.updatedAt })
    .where(eq(t.projects.id, PROJECT));
}

test('a Content Editor edits and publishes a project and posts a site update; the website shows both at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await snapshot();
  expect(before.project.published).toBe(true);
  const { page } = await signedIn(browser, baseURL!, 'content_editor');
  const tagline = `Three-level townhouses with private gardens (${tag()})`;
  const text = `Roofing complete on block B. Gardens planted on 12 homes (${tag()}).`;
  try {
    await page.goto(`/admin/projects?project=${SLUG}&tab=overview`);
    await hydrated(page);
    await expect(editor(page).locator('h2.ct')).toHaveText('CMC Townhomes');

    // The overview and the construction slider, published together.
    await editor(page).getByLabel('Tagline').fill(tagline);
    await editor(page).getByRole('tab', { name: 'Construction' }).click();
    // Construction is the default tab: the URL drops `tab=`.
    await expect.poll(() => new URL(page.url()).search).toBe('?project=cmc-townhomes');
    await editor(page).locator('input[type="range"]').fill('72');
    await expect(editor(page).locator('label.f', { hasText: 'Overall progress' })).toContainText('72%');
    await expect(page.locator('section[aria-labelledby="pv-h"]')).toContainText(tagline);
    await editor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText('CMC Townhomes published · Projects page updated');
    await expect(editor(page).locator('> div').last().locator('.sub')).toHaveText('All changes published');

    // The website, at once: the Projects page's card and the project page.
    const v = await visitor(browser);
    await v.goto('/projects');
    await expect(card(v)).toContainText(tagline);
    await expect(card(v).locator('.prow b')).toHaveText('72%');
    await v.goto(`/projects/${SLUG}`);
    await expect(v.locator('.pv')).toContainText(tagline);

    // A site update with a photo, posted at once.
    // A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
    const jpeg = readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));
    const chooser = page.waitForEvent('filechooser');
    await editor(page).getByRole('button', { name: '+ Add photos' }).click();
    await (await chooser).setFiles({ name: 'e2e-roof.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(editor(page).locator('img[alt="Update photo 1"]')).toBeVisible();
    await editor(page).getByLabel('What changed this month?').fill(text);
    await editor(page).getByRole('button', { name: 'Post update' }).click();
    await expect(page.locator('.toast')).toHaveText(/^Posted to the project page/);
    await expect(editor(page).locator('ol.tl2 li').first()).toContainText(text);

    // A new document (from the same page, a hash-only change would just scroll).
    await v.goto('about:blank');
    await v.goto(`/projects/${SLUG}#construction`);
    const update = v.locator('.upd').first();
    await expect(update).toContainText(text);
    await expect(update.locator('[data-qa-extra="update-photos"] img')).toHaveAttribute('src', /projects%2Fcmctown%2F/);
    await v.context().close();

    // The same Content Editor can't change a unit's status (Units & reservations).
    const [unit] = await conn.db
      .select({ id: t.units.id })
      .from(t.units)
      .where(and(eq(t.units.projectId, PROJECT), eq(t.units.status, 'available')))
      .limit(1);
    const res = await page.request.post(`/api/crm/inventory/units/${unit!.id}/sell`, { data: {} });
    expect(res.status()).toBe(403);
    const inventory = await page.goto('/admin/inventory');
    expect(new URL(inventory!.url()).pathname).toBe('/admin/forbidden');
  } finally {
    await restore(page, before);
    const after = await snapshot();
    expect(after.project.tagline).toEqual(before.project.tagline);
    expect(after.project.progressPercent).toBe(before.project.progressPercent);
    expect(after.updates).toEqual(before.updates);
  }
});
