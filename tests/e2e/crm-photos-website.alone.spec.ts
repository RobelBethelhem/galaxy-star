// Photos changed in the CRM reach the website at once (the owner's demo: staff change the photos of Projects and
// Properties and see them on the website). These tests change GS-P-0208 (Sarbet Heights, 3 bed) and Sarbet Heights'
// photos, which the other browser tests read, so they run alone, after them (the `website-status` project in
// playwright.config.ts), and put everything back as they found it whatever happens (Summit Park Residences, with the
// owner's real photos, is never touched).
// - Website listings: a Content Editor uploads a photo and makes it the cover, publishes: the Properties grid's card
//   and the property page show it; the old cover moved back in front: both show that again, the upload second.
// - Projects: the same Content Editor uploads a photo, makes it the cover with its alt text, removes another and
//   publishes: the Projects page's card, the project page's header and gallery (English and Amharic) show it; the old
//   cover moved back in front: the card shows it again, the gallery has the upload second.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const LISTING = 'GS-P-0208';
const PROJECT = 'sarbet';
const SLUG = 'sarbet-heights';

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
/** A media URL as next/image's src carries it (`/_next/image?url=%2Fmedia%2F…`). */
const srcOf = (url: string) => new RegExp(encodeURIComponent(url).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
// A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
const JPEG = () => readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));

async function signedIn(browser: Browser, baseURL: string, role: Role): Promise<Page> {
  const user = await makeStaff(conn.db, role, { name: `Photos${tag()} Editor` });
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

/** Deletes the test's uploads (rows and files): media of the record that were not there before. */
async function removeUploads(where: ReturnType<typeof eq>, keep: string[]) {
  const uploads = await conn.db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(and(where, keep.length ? notInArray(t.media.id, keep) : undefined));
  if (!uploads.length) return;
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

// ── Website listings ──────────────────────────────────────────────────────────────────────────────────────────────

const listingEditor = (page: Page) => page.locator('aside[aria-label="Edit listing"] > section').first();
const listingCard = (page: Page) => page.locator('#results article.card').filter({ hasText: LISTING });

async function listingSnapshot() {
  const [listing] = await conn.db.select().from(t.listings).where(eq(t.listings.id, LISTING));
  const images = await conn.db
    .select({ image: t.listingImages, alt: t.media.alt, url: t.media.url })
    .from(t.listingImages)
    .innerJoin(t.media, eq(t.media.id, t.listingImages.mediaId))
    .where(eq(t.listingImages.listingId, LISTING))
    .orderBy(asc(t.listingImages.sort));
  const own = await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.listingId, LISTING));
  return { listing: listing!, images, own: own.map((m) => m.id) };
}

test('a photo uploaded and reordered in Website listings shows on the Properties page and the property page', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await listingSnapshot();
  expect(before.listing.published).toBe(true);
  expect(before.images.length).toBeGreaterThan(1);
  const oldCover = before.images[0]!.url;
  const page = await signedIn(browser, baseURL!, 'content_editor');
  const alt = `Entrance court at dusk (${tag()})`;
  try {
    await page.goto(`/admin/listings?listing=${LISTING}&tab=photos`);
    await hydrated(page);
    const chooser = page.waitForEvent('filechooser');
    await listingEditor(page)
      .getByRole('button', { name: /Upload photos/ })
      .click();
    await (await chooser).setFiles({ name: 'e2e-listing.jpg', mimeType: 'image/jpeg', buffer: JPEG() });
    await expect(page.locator('.toast')).toContainText('1 photo uploaded');
    const tiles = listingEditor(page).locator('.ph');
    await expect(tiles).toHaveCount(before.images.length + 1);
    await tiles.last().getByRole('button', { name: 'Make cover' }).click();
    await listingEditor(page)
      .getByLabel(/^Photo 1 · cover · new/)
      .fill(alt);
    await listingEditor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText(
      `${LISTING} published · Properties page updated · logged in audit trail`,
    );
    const [upload] = await conn.db
      .select({ url: t.media.url })
      .from(t.media)
      .where(and(eq(t.media.listingId, LISTING), eq(t.media.folder, 'listings')));
    expect(upload!.url).toMatch(/^\/media\/listings\/gs-p-0208\//);

    // The website, at once: the grid's card and the property page.
    const v = await visitor(browser);
    await v.goto('/properties');
    await expect(listingCard(v).locator('.cimg img')).toHaveAttribute('src', srcOf(upload!.url));
    await v.goto(`/properties/${LISTING}`);
    await expect(v.locator('.gal-main img').first()).toHaveAttribute('src', srcOf(upload!.url));
    await expect(v.locator('.gal-main img').first()).toHaveAttribute('alt', alt);

    // Reordered: the old cover back in front ("Make cover" on photo 2). The first toast gone first: the second one has
    // the same words; the database has the new cover before the website is read.
    await expect(listingEditor(page).locator('> div').last().locator('.sub')).toHaveText('All changes published');
    await expect(page.locator('.toast')).toHaveCount(0);
    await tiles.nth(1).getByRole('button', { name: 'Make cover' }).click();
    await expect(listingEditor(page).locator('.ph img').first()).toHaveAttribute('src', srcOf(oldCover));
    await listingEditor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText(
      `${LISTING} published · Properties page updated · logged in audit trail`,
    );
    await expect.poll(async () => (await listingSnapshot()).listing.coverMediaId).toBe(before.listing.coverMediaId);
    await v.goto('/properties');
    await expect(listingCard(v).locator('.cimg img')).toHaveAttribute('src', srcOf(oldCover));
    await v.goto(`/properties/${LISTING}`);
    await expect(v.locator('.gal-main img').first()).toHaveAttribute('src', srcOf(oldCover));
    // The thumbnails are the photos after the first.
    await expect(v.locator('.gal-thumbs img').first()).toHaveAttribute('src', srcOf(upload!.url));
    await v.context().close();
  } finally {
    // Back as it was, through the CRM's own API (so the website is refreshed), then the upload removed.
    const res = await page.request.post(`/api/crm/listings/${LISTING}`, {
      data: {
        photos: before.images.map((i) => ({ id: i.image.mediaId, alt: i.image.caption?.en || i.alt?.en || '' })),
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    for (const i of before.images) {
      await conn.db
        .update(t.listingImages)
        .set({ caption: i.image.caption, objectPosition: i.image.objectPosition })
        .where(and(eq(t.listingImages.listingId, LISTING), eq(t.listingImages.mediaId, i.image.mediaId)));
    }
    await conn.db
      .update(t.listings)
      .set({
        coverMediaId: before.listing.coverMediaId,
        coverObjectPosition: before.listing.coverObjectPosition,
        ogMediaId: before.listing.ogMediaId,
        lastEditedBy: before.listing.lastEditedBy,
        updatedAt: before.listing.updatedAt,
      })
      .where(eq(t.listings.id, LISTING));
    await removeUploads(eq(t.media.listingId, LISTING), before.own);
    await page.context().close();
    const after = await listingSnapshot();
    expect(after.images.map((i) => i.image.mediaId)).toEqual(before.images.map((i) => i.image.mediaId));
    expect(after.listing.coverMediaId).toBe(before.listing.coverMediaId);
    expect(after.own).toEqual(before.own);
  }
});

// ── Projects ──────────────────────────────────────────────────────────────────────────────────────────────────────

const projectEditor = (page: Page) => page.locator('aside[aria-label="Edit project"] > section').first();
const projectCard = (page: Page) => page.locator('article.card').filter({ hasText: 'Sarbet Heights' }).first();

async function projectSnapshot() {
  const [project] = await conn.db.select().from(t.projects).where(eq(t.projects.id, PROJECT));
  const gallery = await conn.db
    .select({ id: t.media.id, url: t.media.url, alt: t.media.alt })
    .from(t.projectImages)
    .innerJoin(t.media, eq(t.media.id, t.projectImages.mediaId))
    .where(eq(t.projectImages.projectId, PROJECT))
    .orderBy(asc(t.projectImages.sort));
  const own = await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.projectId, PROJECT));
  return { project: project!, gallery, own: own.map((m) => m.id) };
}

test('photos changed in Projects show on the Projects page and the project page at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await projectSnapshot();
  expect(before.project.published).toBe(true);
  expect(before.gallery[0]!.id).toBe(before.project.coverMediaId);
  const n = before.gallery.length;
  const oldCover = before.gallery[0]!.url;
  const removed = before.gallery[1]!.url; // photo 3 once the upload is the cover
  const page = await signedIn(browser, baseURL!, 'content_editor');
  const alt = `Sarbet Heights from the street at dusk (${tag()})`;
  try {
    await page.goto(`/admin/projects?project=${SLUG}&tab=overview`);
    await hydrated(page);
    const photos = projectEditor(page).locator('[data-qa-extra="photos"]');
    const tiles = photos.locator('.pj-ph');
    await expect(tiles).toHaveCount(n);
    await expect(photos.locator('.pj-ph img').first()).toHaveAttribute('src', srcOf(oldCover));

    // Upload, make it the cover with its alt text, remove photo 3.
    const chooser = page.waitForEvent('filechooser');
    await photos.getByRole('button', { name: /Upload photos/ }).click();
    await (await chooser).setFiles({ name: 'e2e-project.jpg', mimeType: 'image/jpeg', buffer: JPEG() });
    await expect(page.locator('.toast')).toHaveText('1 photo uploaded · add the alt text, then publish the changes');
    await expect(tiles).toHaveCount(n + 1);
    await photos.getByRole('button', { name: `Make photo ${n + 1} the cover` }).click();
    await photos.getByLabel(/^Photo 1 · cover · new/).fill(alt);
    await photos.getByRole('button', { name: 'Remove photo 3' }).click();
    await photos.getByRole('alertdialog').getByRole('button', { name: 'Remove photo' }).click();
    await expect(tiles).toHaveCount(n);
    // The live preview's card has the new cover already.
    const [upload] = await conn.db
      .select({ url: t.media.url })
      .from(t.media)
      .where(and(eq(t.media.projectId, PROJECT), eq(t.media.folder, 'projects')));
    expect(upload!.url).toMatch(/^\/media\/projects\/sarbet\//);
    await expect(page.locator('.prevw .wi img')).toHaveAttribute('src', srcOf(upload!.url));
    await projectEditor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText('Sarbet Heights published · Projects page updated');
    await expect(projectEditor(page).locator('> div').last().locator('.sub')).toHaveText('All changes published');

    // The website, at once: the Projects page's card, the project page's header and gallery, in both languages.
    const v = await visitor(browser);
    await v.goto('/projects');
    await expect(projectCard(v).locator('.cimg img')).toHaveAttribute('src', srcOf(upload!.url));
    await v.goto(`/projects/${SLUG}`);
    await expect(v.locator('.pv-hero img').first()).toHaveAttribute('src', srcOf(upload!.url));
    const gallery = v.locator('.pj-gal .g img');
    await expect(gallery).toHaveCount(n);
    await expect(gallery.first()).toHaveAttribute('src', srcOf(upload!.url));
    await expect(gallery.first()).toHaveAttribute('alt', alt);
    await expect(gallery.nth(1)).toHaveAttribute('src', srcOf(oldCover));
    for (const src of await gallery.evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''))) {
      expect(src).not.toMatch(srcOf(removed));
    }
    await v.goto(`/am/projects/${SLUG}`);
    await expect(v.locator('.pj-gal .g img').first()).toHaveAttribute('src', srcOf(upload!.url));

    // Reordered: the old cover back in front ("Move photo 2 left"). The first toast gone first: the second one has
    // the same words; the database has the new cover before the website is read.
    await expect(page.locator('.toast')).toHaveCount(0);
    await photos.getByRole('button', { name: 'Move photo 2 left' }).click();
    await expect(photos.locator('.pj-ph img').first()).toHaveAttribute('src', srcOf(oldCover));
    await projectEditor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText('Sarbet Heights published · Projects page updated');
    await expect.poll(async () => (await projectSnapshot()).project.coverMediaId).toBe(before.project.coverMediaId);
    await v.goto('/projects');
    await expect(projectCard(v).locator('.cimg img')).toHaveAttribute('src', srcOf(oldCover));
    await v.goto(`/projects/${SLUG}`);
    await expect(v.locator('.pv-hero img').first()).toHaveAttribute('src', srcOf(oldCover));
    await expect(v.locator('.pj-gal .g img').nth(1)).toHaveAttribute('src', srcOf(upload!.url));
    await v.context().close();
  } finally {
    // Back as it was: the gallery's rows (the removed sample photo can't be added back through the editor, which only
    // adds the project's own uploads), the cover and the alt text, the upload removed; then two changes of the tagline
    // through the CRM's own API, so the website is refreshed after the restore; then the tagline and the edit time.
    await conn.db.transaction(async (tx) => {
      await tx.delete(t.projectImages).where(eq(t.projectImages.projectId, PROJECT));
      await tx
        .insert(t.projectImages)
        .values(before.gallery.map((g, sort) => ({ projectId: PROJECT, mediaId: g.id, sort })));
      await tx.update(t.projects).set({ coverMediaId: before.project.coverMediaId }).where(eq(t.projects.id, PROJECT));
      for (const g of before.gallery) await tx.update(t.media).set({ alt: g.alt }).where(eq(t.media.id, g.id));
    });
    await removeUploads(eq(t.media.projectId, PROJECT), before.own);
    const tagline = before.project.tagline?.en ?? '';
    for (const text of [`${tagline} ·`, tagline]) {
      const res = await page.request.post(`/api/crm/projects/${PROJECT}`, { data: { tag: text } });
      expect(res.status(), await res.text()).toBe(200);
    }
    await conn.db
      .update(t.projects)
      .set({ tagline: before.project.tagline, updatedAt: before.project.updatedAt })
      .where(eq(t.projects.id, PROJECT));
    await page.context().close();
    const after = await projectSnapshot();
    expect(after.gallery.map((g) => g.id)).toEqual(before.gallery.map((g) => g.id));
    expect(after.gallery.map((g) => g.alt)).toEqual(before.gallery.map((g) => g.alt));
    expect(after.project.coverMediaId).toBe(before.project.coverMediaId);
    expect(after.project.tagline).toEqual(before.project.tagline);
    expect(after.project.updatedAt).toEqual(before.project.updatedAt);
    expect(after.own).toEqual(before.own);
  }
});
