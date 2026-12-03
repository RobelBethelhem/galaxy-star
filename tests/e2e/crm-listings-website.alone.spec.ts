// Website listings change what the website shows (plan Phase 3 "Done when": a Content Editor edits and publishes a
// listing with no developer involved, and sees it live at once; the Content Editor cannot change unit status). These
// tests change GS-P-0143 (Bole Sky, 2 bed), which the other browser tests read, so they run alone, after them (the
// `website-status` project in playwright.config.ts), and put the listing back as they found it whatever happens.
// - A Content Editor uploads a photo, makes it the cover with its alt text, edits the title and description, and
//   publishes: the Properties grid, the property page (its title, description, cover and link preview) show it at once.
// - Unpublishing (the row's switch) hides it from the grid and its page answers 404; publishing brings it back.
// - The readable address (`/properties/<slug>`) leads to the listing.
// - The same Content Editor is refused a status change in Units & reservations.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie, type TestUser } from '../support/crm-auth';

const LISTING = 'GS-P-0143';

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
  const user = await makeStaff(conn.db, role, { name: `Listing${tag()} Editor` });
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
const editor = (page: Page) => page.locator('aside[aria-label="Edit listing"] > section').first();
const card = (page: Page) => page.locator('#results article.card').filter({ hasText: LISTING });

type Snapshot = {
  listing: typeof t.listings.$inferSelect;
  images: (typeof t.listingImages.$inferSelect & { alt: string })[];
};
async function snapshot(): Promise<Snapshot> {
  const [listing] = await conn.db.select().from(t.listings).where(eq(t.listings.id, LISTING));
  const rows = await conn.db
    .select({ image: t.listingImages, alt: t.media.alt })
    .from(t.listingImages)
    .innerJoin(t.media, eq(t.media.id, t.listingImages.mediaId))
    .where(eq(t.listingImages.listingId, LISTING))
    .orderBy(t.listingImages.sort);
  // The alt text the editor shows: the listing's label, else the photo's own.
  const images = rows.map((r) => ({ ...r.image, alt: r.image.caption?.en || r.alt?.en || '' }));
  return { listing: listing!, images };
}

/** Puts GS-P-0143 back through the CRM's own API (so the website is refreshed), then removes the test's uploads. */
async function restore(page: Page, before: Snapshot) {
  const res = await page.request.post(`/api/crm/listings/${LISTING}`, {
    data: {
      title: before.listing.title.en,
      desc: before.listing.description?.en ?? '',
      seoTitle: before.listing.seoTitle?.en ?? '',
      seoDescription: before.listing.seoDescription?.en ?? '',
      og: before.listing.ogMediaId ?? '',
      published: before.listing.published,
      photos: before.images.map((i) => ({ id: i.mediaId, alt: i.alt })),
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  // The labels and positions as they were.
  for (const i of before.images) {
    await conn.db
      .update(t.listingImages)
      .set({ caption: i.caption, objectPosition: i.objectPosition })
      // This listing's row only: the sample photos are shared, and GS-P-0142 has its own labels on the same media.
      .where(and(eq(t.listingImages.listingId, LISTING), eq(t.listingImages.mediaId, i.mediaId)));
  }
  await conn.db
    .update(t.listings)
    .set({
      seoSlug: before.listing.seoSlug,
      coverObjectPosition: before.listing.coverObjectPosition,
      lastEditedBy: before.listing.lastEditedBy,
    })
    .where(eq(t.listings.id, LISTING));
  const uploads = await conn.db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(eq(t.media.listingId, LISTING));
  const ours = uploads.filter((m) => m.pathname.startsWith('listings/'));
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

test('a Content Editor edits and publishes a listing, and the website shows it at once; unpublishing hides it', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await snapshot();
  expect(before.listing.published).toBe(true);
  const { page } = await signedIn(browser, baseURL!, 'content_editor');
  const title = `2 bed apartment E2E ${tag().toUpperCase()}`;
  const desc = `Bright 2 bed on floor 8 with an open kitchen and a balcony (${tag()}).`;
  try {
    await page.goto(`/admin/listings?listing=${LISTING}&tab=photos`);
    await hydrated(page);

    // A photo: chosen, checked and stored by the server, then made the cover with its alt text.
    // A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
    const jpeg = readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));
    const chooser = page.waitForEvent('filechooser');
    await editor(page)
      .getByRole('button', { name: /Upload photos/ })
      .click();
    await (await chooser).setFiles({ name: 'e2e-cover.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(page.locator('.toast')).toContainText('1 photo uploaded');
    const tiles = editor(page).locator('.ph');
    await expect(tiles).toHaveCount(before.images.length + 1);
    await tiles.last().getByRole('button', { name: 'Make cover' }).click();
    await editor(page)
      .getByLabel(/^Photo 1 · cover · new/)
      .fill('Lit residence and lawn at dusk');

    // The details.
    await editor(page).getByRole('tab', { name: 'Details' }).click();
    await editor(page).getByLabel('Listing title').fill(title);
    await editor(page).getByLabel('Description').fill(desc);
    await editor(page).getByRole('button', { name: 'Publish changes' }).click();
    await expect(page.locator('.toast')).toHaveText(
      `${LISTING} published · Properties page updated · logged in audit trail`,
    );
    await expect(editor(page).locator('> div').last().locator('.sub')).toHaveText('All changes published');

    // The website, at once: the grid, the property page (title, description, cover, link preview).
    const v = await visitor(browser);
    await v.goto('/properties');
    await expect(card(v)).toContainText(title);
    await v.goto(`/properties/${LISTING}`);
    await expect(v).toHaveTitle(`${title} in Bole · ETB 16.2M · Galaxy Star Real Estate`);
    await expect(v.locator('meta[name="description"]')).toHaveAttribute('content', desc);
    const cover = v.locator('.gal-main img').first();
    await expect(cover).toHaveAttribute('src', /listings%2Fgs-p-0143%2F/);
    await expect(cover).toHaveAttribute('alt', 'Lit residence and lawn at dusk');
    await expect(v.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/media\/listings\/gs-p-0143\//);
    // The readable address leads there.
    const slug = (await snapshot()).listing.seoSlug;
    expect(slug).toBe(`${title.toLowerCase().replaceAll(' ', '-')}-bole-sky-residences-0143`);
    await v.goto(`/properties/${slug}`);
    await expect(v).toHaveURL(new RegExp(`/properties/${LISTING}$`));

    // Unpublished with the row's switch: gone from the grid, its page a 404.
    await page.getByRole('button', { name: `Unpublish ${LISTING}` }).click();
    await expect(page.locator('.toast')).toHaveText(`${LISTING} hidden from the website`);
    await v.goto('/properties');
    await expect(v.locator('#results article.card').first()).toBeVisible();
    await expect(card(v)).toHaveCount(0);
    const gone = await v.goto(`/properties/${LISTING}`);
    expect(gone?.status()).toBe(404);
    // And back.
    await page.getByRole('button', { name: `Publish ${LISTING}` }).click();
    await expect(page.locator('.toast')).toHaveText(`${LISTING} published to the website`);
    await v.goto('/properties');
    await expect(card(v)).toContainText(title);
    await v.context().close();

    // The same Content Editor can't change a unit's status (Units & reservations).
    const [unit] = await conn.db
      .select({ id: t.units.id })
      .from(t.units)
      .innerJoin(t.listings, eq(t.listings.unitId, t.units.id))
      .where(eq(t.listings.id, LISTING));
    const res = await page.request.post(`/api/crm/inventory/units/${unit!.id}/sell`, { data: {} });
    expect(res.status()).toBe(403);
    const inventory = await page.goto('/admin/inventory');
    expect(new URL(inventory!.url()).pathname).toBe('/admin/forbidden');
  } finally {
    await restore(page, before);
    const after = await snapshot();
    expect(after.listing.title).toEqual(before.listing.title);
    expect(after.listing.published).toBe(before.listing.published);
    expect(after.images.map((i) => i.mediaId)).toEqual(before.images.map((i) => i.mediaId));
  }
});
