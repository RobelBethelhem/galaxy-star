// Sites & locations, a stand-alone home and the Projects page's List view, through the screens (at the owner's
// request, 12 Nov 2026):
// - Sites & locations: a Sales Manager adds a site with its GPS location.
// - Website listings › "+ New listing" › "A stand-alone home": a villa at that site, made in one step; a photo; published.
// - The visitor finds the villa on the Properties page and opens its page; it is not on the Projects page and has no
//   project page; the site is an area of the Properties filters.
// - In the CRM its project is listed as a stand-alone home and can't be published on the Projects page.
// - The Projects page has Grid, List and Map, like the Properties page.
// It runs alone, after the other browser tests (it adds a home and an area to the website), and removes what it made.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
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
// A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
const PHOTO = () => readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));

async function signedIn(browser: Browser, baseURL: string, role: Role) {
  const user = await makeStaff(conn.db, role, { name: `Sites${tag()} Tester` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  context.setDefaultTimeout(30_000);
  return { page: await context.newPage(), user };
}
const hydrated = (page: Page, selector: string) =>
  page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    },
    selector,
    { timeout: 120_000 },
  );
/** A field of a CRM form by the first words of its label (a select's label also holds its options' text). */
const field = (box: Locator, label: string) =>
  box
    .locator('label')
    .filter({ hasText: new RegExp(`^${label}`) })
    .locator('select, input, textarea')
    .first();

test('a site added, a stand-alone villa at it on the website, and the Projects page as a list', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(420_000);
  const run = tag();
  const SITE = `Rehearsal Hills ${run}`;
  const HOME = `Hill villa ${run}`;
  const { page: crm } = await signedIn(browser, baseURL!, 'sales_manager');
  let siteId = '';
  let projectId = '';
  let listingId = '';

  try {
    // ── Sites & locations: a new site with its GPS location ─────────────────────────────────────────────────────
    await crm.goto('/admin/sites');
    await expect(crm.locator('aside.side a.ni.on')).toHaveText('Sites & locations');
    await hydrated(crm, 'main.content button');
    const list = crm.locator('section[aria-labelledby="st-h"]');
    const form = crm.locator('section[aria-labelledby="se-h"]');
    await expect(list.locator('tbody tr')).toHaveCount(10);
    await expect(list.locator('tr[data-site="cmc"]')).toContainText('CMC Townhomes, CMC Garden Villas');
    await list.getByRole('button', { name: '+ Add a site' }).click();
    await expect(form.locator('h2')).toHaveText('A new site');
    // Without a place on the map it is refused.
    await field(form, 'Site name').fill(SITE);
    await form.getByRole('button', { name: 'Add site' }).click();
    await expect(form.locator('[role="alert"]').first()).toHaveText(
      'Click the map where the site is, or type its GPS location.',
    );
    // A pair pasted from Google Maps fills both fields.
    await field(form, 'Latitude').fill('9.0512, 38.8621');
    await expect(field(form, 'Longitude')).toHaveValue('38.8621');
    await form.getByRole('button', { name: 'Add site' }).click();
    await expect(crm.locator('[data-qa="sites-status"]')).toHaveText(
      `${SITE} added: choose it as a project’s site in Projects.`,
    );
    const [site] = await conn.db.select().from(t.sites).where(eq(t.sites.name, SITE));
    siteId = site!.id;
    expect([Number(site!.lat), Number(site!.lng)]).toEqual([9.0512, 38.8621]);
    await expect(list.locator(`tr[data-site="${siteId}"]`)).toContainText('none yet');

    // ── Website listings: a stand-alone villa at the site ───────────────────────────────────────────────────────
    await crm.goto('/admin/listings?new=1');
    await hydrated(crm, 'section[data-qa-extra="new-listing"] button');
    const home = crm.locator('[data-qa="standalone-home"]');
    await home.getByRole('button', { name: '+ Add a stand-alone home' }).click();
    await home.getByRole('button', { name: 'Create stand-alone home' }).click();
    await expect(home.locator('[role="alert"]').first()).toHaveText(
      'Give the home a name (for example “Garden villa in Ayat”).',
    );
    await field(home, 'Home’s name').fill(HOME);
    await field(home, 'Home type').selectOption('villa');
    await field(home, 'Site').selectOption({ label: SITE });
    await field(home, 'Bedrooms').fill('4');
    await field(home, 'Bathrooms').fill('3');
    await field(home, 'Size').fill('320');
    await field(home, 'Price').fill('42.5');
    await home.getByRole('button', { name: 'Create stand-alone home' }).click();
    await expect(crm.locator('.toast')).toHaveText(
      new RegExp(`^${HOME} created as draft listing GS-P-\\d+ · add its photos, then publish it$`),
      { timeout: 60_000 },
    );
    const [project] = await conn.db.select().from(t.projects).where(eq(t.projects.name, HOME));
    projectId = project!.id;
    expect(project).toMatchObject({ standalone: true, published: false, siteId, area: SITE, type: 'villas' });
    const [unit] = await conn.db.select().from(t.units).where(eq(t.units.projectId, projectId));
    const [listing] = await conn.db.select().from(t.listings).where(eq(t.listings.unitId, unit!.id));
    listingId = listing!.id;

    // Its photo, then on the website.
    const editor = crm.locator('aside[aria-label="Edit listing"] > section').first();
    await editor.getByRole('tab', { name: 'Photos' }).click();
    const chooser = crm.waitForEvent('filechooser');
    await editor.getByRole('button', { name: /Upload photos/ }).click();
    await (await chooser).setFiles({ name: 'hill-villa.jpg', mimeType: 'image/jpeg', buffer: PHOTO() });
    await expect(crm.locator('.toast')).toContainText('1 photo uploaded', { timeout: 60_000 });
    await editor.getByLabel(/^Photo 1 · cover · new/).fill('The villa from its garden');
    // Its floor plan: the villa's own drawing, uploaded as its first plan (no ready-made layout, no room diagram).
    await editor.getByRole('tab', { name: 'Floor plans' }).click();
    const addPlan = editor.locator('[data-qa-extra="add-plan"]');
    const drawing = crm.waitForEvent('filechooser');
    await addPlan.getByRole('button', { name: 'Upload your drawing' }).click();
    await (await drawing).setFiles({ name: 'villa-plan.jpg', mimeType: 'image/jpeg', buffer: PHOTO() });
    await expect(crm.locator('.toast')).toHaveText(
      'Floor plan added with your drawing · the home’s page shows it now · logged in audit trail',
      { timeout: 60_000 },
    );
    await expect(editor.locator('[data-qa-extra="plan-drawing"] img')).toBeVisible();
    await expect(addPlan).toHaveCount(0);
    await expect(editor.getByRole('button', { name: 'Edit room labels' })).toBeHidden();
    await editor.getByRole('tab', { name: 'Visibility & SEO' }).click();
    await editor.getByRole('button', { name: 'Published on the website' }).click();
    await editor.getByRole('button', { name: 'Publish changes' }).click();
    await expect(crm.locator('.toast')).toHaveText(
      `${listingId} published · Properties page updated · logged in audit trail`,
      { timeout: 60_000 },
    );

    // ── The visitor ─────────────────────────────────────────────────────────────────────────────────────────────
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
    context.setDefaultTimeout(30_000);
    const site2 = await context.newPage();
    await site2.goto('/properties');
    await hydrated(site2, '#results .cimg-btn');
    const card = site2.locator('#results article.card').filter({ hasText: listingId });
    const more = site2.getByRole('button', { name: 'Show more homes' });
    for (let i = 0; i < 6 && !(await card.count()) && (await more.count()); i++) await more.click();
    await expect(card.locator('.cimg > .st')).toHaveText('Available');
    await expect(card.locator('span.price')).toHaveText('ETB 42.5M');
    await expect(card).toContainText(`${SITE}, Addis Ababa`);
    // The site is one of the areas to filter by.
    await expect(site2.locator('select.fsel option', { hasText: SITE })).toBeAttached();
    // Its own page.
    await site2.goto(`/properties/${listingId}`);
    await expect(site2.locator('h1')).toHaveText(HOME);
    await expect(site2.locator('.gal-main .st').first()).toHaveText('Available');
    await expect(site2.locator('main span.price').first()).toHaveText('ETB 42,500,000');
    // It is a home, not a project: not on the Projects page, and it has no project page.
    await site2.goto('/projects');
    await hydrated(site2, '#results .cimg-btn');
    await expect(site2.locator('#results')).not.toContainText(HOME);
    expect((await site2.request.get(`/projects/${project!.slug}`)).status()).toBe(404);

    // ── The Projects page: Grid, List and Map ───────────────────────────────────────────────────────────────────
    const views = site2.locator('.vt[aria-label="View"] button');
    await expect(views).toHaveText(['Grid', 'List', 'Map']);
    await expect(site2.locator('#results .res-grid')).toHaveCount(1);
    await site2.getByRole('button', { name: 'List', exact: true }).click();
    await expect(site2).toHaveURL(/[?&]view=list/);
    await expect(site2.locator('#results .res-list')).toHaveCount(1);
    await expect(site2.locator('#results .res-grid')).toHaveCount(0);
    const first = site2.locator('#results .res-list article.card').first();
    const photo = await first.locator('.cimg').boundingBox();
    const body = await first.locator('.cimg + div').boundingBox();
    // A row: the photo beside the text.
    expect(photo!.x + photo!.width).toBeLessThanOrEqual(body!.x + 1);
    await site2.goto('/projects?view=list');
    await expect(site2.locator('#results .res-list article.card').first()).toBeVisible();
    await context.close();

    // ── In the CRM: its project is a stand-alone home, with no page to publish ──────────────────────────────────
    await crm.goto(`/admin/projects?project=${project!.slug}&tab=overview`);
    await hydrated(crm, '.tabs2[aria-label="Editor"] button');
    await expect(crm.locator('section[aria-label="Projects"] button.row.on')).toContainText('Stand-alone home');
    const ed = crm.locator('aside[aria-label="Edit project"] > section').first();
    await expect(field(ed, 'Site')).toHaveValue(siteId);
    await expect(ed.getByRole('button', { name: 'Published on the Projects page' })).toBeDisabled();
    const refusedAnswer = await crm.request.post(`/api/crm/projects/${projectId}`, { data: { published: true } });
    expect(refusedAnswer.status()).toBe(409);
    // The site now has its home; a site in use can't be removed.
    await crm.goto('/admin/sites');
    await hydrated(crm, 'main.content button');
    await expect(crm.locator(`tr[data-site="${siteId}"]`)).toContainText(HOME);
    const inUse = await crm.request.post('/api/crm/sites', { data: { id: siteId, remove: true } });
    expect(inUse.status()).toBe(409);
  } finally {
    // What this test made is removed (the other browser tests count the homes, the projects and the areas), then a
    // change through the CRM refreshes the website's cached pages.
    if (projectId) {
      const units = (
        await conn.db.select({ id: t.units.id }).from(t.units).where(eq(t.units.projectId, projectId))
      ).map((u) => u.id);
      const listings = units.length
        ? (await conn.db.select({ id: t.listings.id }).from(t.listings).where(inArray(t.listings.unitId, units))).map(
            (l) => l.id,
          )
        : [];
      const photos = listings.length
        ? (
            await conn.db
              .select({ id: t.listingImages.mediaId })
              .from(t.listingImages)
              .where(inArray(t.listingImages.listingId, listings))
          ).map((p) => p.id)
        : [];
      if (listings.length) await conn.db.delete(t.listings).where(inArray(t.listings.id, listings));
      if (units.length) await conn.db.delete(t.units).where(inArray(t.units.id, units));
      await conn.db.delete(t.projects).where(eq(t.projects.id, projectId));
      if (photos.length) await conn.db.delete(t.media).where(inArray(t.media.id, photos));
    }
    if (siteId) await conn.db.delete(t.sites).where(eq(t.sites.id, siteId));
    // A unit without a listing hidden and shown again: nothing changes, and the website's cached pages are refreshed.
    const [spare] = await conn.db
      .select({ id: t.units.id })
      .from(t.units)
      .where(and(eq(t.units.projectId, 'summit'), eq(t.units.onWebsite, true)))
      .limit(1);
    for (const live of [false, true]) {
      await crm.request.post(`/api/crm/inventory/units/${spare!.id}/website`, { data: { live } });
    }
  }
});
