// Menu, about & careers change what the website shows (docs/qa/crm-company/README.md "Saving"): a Content Editor renames
// a dropdown link and hides a menu item, changes the founding year and a timeline year, switches a role off the site,
// publishes each tab, and the website's header, phone drawer, About page and careers list show it at once, in English
// and Amharic. Then the same editor puts everything back through the screen, and the database is as it was. These
// change the menu every page shows, so they run alone, after the other browser tests (`website-status` project), and
// afterAll writes the rows back directly if a step failed or timed out halfway.
// A second test uploads a new photo for the Properties photo card (alt text required), publishes it, sees it in the
// website's mega menu, puts the seed's photo back through the API and deletes the uploaded file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const SETTINGS = ['nav.phone_quick_links', 'about.figures', 'about.timeline', 'about.leadership'];

let conn: Connection;
/** The rows as they were, until the screen has put them back (then null). */
let pending: Snapshot | null = null;
/** Photos this file uploaded: their rows and files are deleted at the end. */
const uploaded: { id: string; pathname: string }[] = [];
test.beforeAll(() => {
  loadEnv();
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  // A step failed or timed out before the screen put everything back: write the rows back directly.
  if (pending) await restore(pending);
  if (uploaded.length) {
    await conn.db.delete(t.media).where(
      inArray(
        t.media.id,
        uploaded.map((m) => m.id),
      ),
    );
    const root = resolve(ROOT, process.env.MEDIA_ROOT ?? './storage/media');
    for (const m of uploaded) {
      const file = join(root, ...m.pathname.split('/'));
      if (existsSync(file)) rmSync(file);
    }
  }
  await conn?.close();
});
test.describe.configure({ mode: 'serial' });
// No step may wait for the whole test's time: a stuck one fails, and afterAll puts the rows back.
test.use({ actionTimeout: 30_000, navigationTimeout: 120_000 });

const tag = () => randomBytes(3).toString('hex');
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

type Snapshot = {
  menu: Omit<typeof t.menuItems.$inferSelect, 'createdAt' | 'updatedAt'>[];
  settings: { key: string; content: unknown }[];
  roles: { id: number; open: boolean }[];
};
async function snapshot(): Promise<Snapshot> {
  const [menu, settings, roles] = await Promise.all([
    conn.db.select().from(t.menuItems).orderBy(asc(t.menuItems.id)),
    conn.db
      .select({ key: t.siteSettings.key, content: t.siteSettings.content })
      .from(t.siteSettings)
      .where(inArray(t.siteSettings.key, SETTINGS))
      .orderBy(asc(t.siteSettings.key)),
    conn.db.select({ id: t.jobRoles.id, open: t.jobRoles.open }).from(t.jobRoles).orderBy(asc(t.jobRoles.id)),
  ]);
  return { menu: menu.map(({ createdAt: _c, updatedAt: _u, ...m }) => m), settings, roles };
}
/** Writes the snapshot back (only when a step failed before the screen put it back). */
async function restore(s: Snapshot) {
  await conn.db.transaction(async (tx) => {
    for (const m of s.menu) await tx.update(t.menuItems).set(m).where(eq(t.menuItems.id, m.id));
    for (const x of s.settings) {
      await tx.update(t.siteSettings).set({ content: x.content }).where(eq(t.siteSettings.key, x.key));
    }
    for (const r of s.roles) await tx.update(t.jobRoles).set({ open: r.open }).where(eq(t.jobRoles.id, r.id));
  });
}

async function contentEditor(browser: Browser, baseURL: string): Promise<Page> {
  const user = await makeStaff(conn.db, 'content_editor', { name: `Company${tag()} Editor` });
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
  page.waitForFunction(
    () => {
      const el = document.querySelector('.tabs2 button');
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    },
    undefined,
    { timeout: 120_000 },
  );
async function publish(crm: Page, toast: string) {
  await crm.getByRole('button', { name: 'Publish changes' }).click();
  await expect(crm.locator('.toast')).toHaveText(toast, { timeout: 30_000 });
  await expect(crm.locator('[data-qa-extra="not-saved"]')).toHaveCount(0);
}
const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** An image `src` that is `url`, directly or through next/image (`/_next/image?url=…`). */
const shows = (url: string) => new RegExp(`${escape(url)}|${escape(encodeURIComponent(url))}`);
/** The text input of the dropdown link labelled `label` in the editor. */
async function linkInput(crm: Page, label: string) {
  const i = await crm
    .locator('.lk')
    .evaluateAll(
      (rows, l) => rows.findIndex((r) => (r.querySelector('input') as HTMLInputElement | null)?.value === l),
      label,
    );
  expect(i).toBeGreaterThanOrEqual(0);
  return crm.locator('.lk').nth(i).locator('input').first();
}

test('menu, About and careers published in the CRM show on the website at once, then are put back', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const before = await snapshot();
  pending = before;
  const renamed = `Villas & gardens ${tag()}`;
  {
    // The website before: Insights in the header and the drawer (this also fills the page's cache).
    const site = await visitor(browser);
    await site.goto('/about');
    await expect(site.locator('.hdr .nav a[href="/insights"]')).toHaveCount(1);
    await expect(site.locator('.mlinks a[href="/insights"]')).toHaveCount(1);
    const founded = (await site.locator('.pj-stats b').first().textContent())!.trim();

    const crm = await contentEditor(browser, baseURL!);
    await crm.goto('/admin/company');
    await hydrated(crm);

    // ── Navigation: rename Properties › Villas, hide Insights ──
    await crm.getByRole('button', { name: /^Properties\b/ }).click();
    await (await linkInput(crm, 'Villas')).fill(renamed);
    await crm.getByRole('button', { name: 'Hide Insights' }).click();
    await publish(crm, 'Menu published · live on every page');

    // ── About page: the founding year, and the selected timeline year's short label and title ──
    await crm.getByRole('tab', { name: /^About page/ }).click();
    await crm.waitForURL(/[?&]tab=about/);
    const foundedInput = crm.getByRole('textbox', { name: 'Founded' });
    await expect(foundedInput).toHaveValue(founded);
    await foundedInput.fill('2016');
    const year = await crm.getByLabel('Year', { exact: true }).inputValue();
    const shortLabel = crm.getByLabel('Short label', { exact: true });
    const titleInput = crm.getByLabel('Title', { exact: true });
    const [oldShort, oldTitle] = [await shortLabel.inputValue(), await titleInput.inputValue()];
    await shortLabel.fill('E2E label');
    await titleInput.fill('E2E milestone title');
    await publish(crm, 'About page published');

    // ── Careers: the first open role off the site ──
    await crm.getByRole('tab', { name: /^Careers/ }).click();
    // The tab is in the URL: wait for that navigation to finish, or a click during it is lost under load.
    await crm.waitForURL(/[?&]tab=careers/);
    const roleSwitch = crm.locator('button.sw2[aria-pressed="true"]').first();
    const role = (await roleSwitch.getAttribute('aria-label'))!.replace(/^Close /, '');
    await roleSwitch.click();
    await publish(crm, 'Careers updated on the About page');

    // ── The website, at once ──
    await site.goto('/about');
    await expect(site.locator('.hdr .mega').filter({ hasText: renamed })).toHaveCount(1);
    await expect(site.locator('.hdr .nav a[href="/insights"]')).toHaveCount(0);
    await expect(site.locator('.mlinks a[href="/insights"]')).toHaveCount(0);
    await expect(site.locator('.pj-stats b').first()).toHaveText('2016');
    await site.getByRole('tab', { name: new RegExp(`${year}\\s*E2E label`) }).click();
    await expect(site.locator('.tl-card h3')).toHaveText('E2E milestone title');
    await expect(site.getByRole('button', { name: `Apply for ${role}` })).toHaveCount(0);
    await site.goto('/am/about');
    await expect(site.locator('.hdr .nav.am a[href="/am/insights"]')).toHaveCount(0);
    await expect(site.locator('.hdr .nav.am a')).toHaveCount(before.menu.filter((m) => m.visible).length - 1);
    await expect(site.locator('.pj-stats b').first()).toHaveText('2016');

    // ── Put everything back through the screen ──
    await crm.goto('/admin/company');
    await hydrated(crm);
    await crm.getByRole('button', { name: /^Properties\b/ }).click();
    await (await linkInput(crm, renamed)).fill('Villas');
    await crm.getByRole('button', { name: 'Show Insights' }).click();
    await publish(crm, 'Menu published · live on every page');
    await crm.getByRole('tab', { name: /^About page/ }).click();
    await crm.waitForURL(/[?&]tab=about/);
    await crm.getByRole('textbox', { name: 'Founded' }).fill(founded);
    await crm.getByLabel('Short label', { exact: true }).fill(oldShort);
    await crm.getByLabel('Title', { exact: true }).fill(oldTitle);
    await publish(crm, 'About page published');
    await crm.getByRole('tab', { name: /^Careers/ }).click();
    // The tab is in the URL: wait for that navigation to finish, or a click during it is lost under load.
    await crm.waitForURL(/[?&]tab=careers/);
    await crm.getByRole('button', { name: `Open ${role}` }).click();
    await publish(crm, 'Careers updated on the About page');

    const after = await snapshot();
    expect(after.menu.map(({ draft: _d, ...m }) => m)).toEqual(before.menu.map(({ draft: _d, ...m }) => m));
    expect(after.settings).toEqual(before.settings);
    expect(after.roles).toEqual(before.roles);
    pending = null;
    await site.goto('/about');
    await expect(site.locator('.hdr .nav a[href="/insights"]')).toHaveCount(1);
    await expect(site.locator('.hdr .mega').filter({ hasText: renamed })).toHaveCount(0);
    await expect(site.getByRole('button', { name: `Apply for ${role}` })).toHaveCount(1);
  }
});

test('a new photo card photo, uploaded with its alt text and published, shows in the mega menu, then is put back', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await snapshot();
  pending ??= before;
  const started = new Date(Date.now() - 1000);
  const alt = `E2E photo card ${tag()}`;
  const properties = before.menu.find((m) => (m.label as { en: string }).en === 'Properties')!;
  const [original] = await conn.db
    .select({ url: t.media.url })
    .from(t.media)
    .where(eq(t.media.id, properties.featureCard!.imageMediaId!));

  const crm = await contentEditor(browser, baseURL!);
  await crm.goto('/admin/company');
  await hydrated(crm);
  await crm.getByRole('button', { name: /^Properties\b/ }).click();
  await crm.locator('[data-qa-extra="card-photo"]').click();
  const form = crm.locator('[data-qa-extra="card-photo-form"]');
  // A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
  const jpeg = readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));
  await form.locator('input[type="file"]').setInputFiles({ name: 'card.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  // The alt text is required before uploading.
  await expect(form.getByRole('button', { name: 'Upload photo' })).toBeDisabled();
  await form.getByLabel('Alt text (required)').fill(alt);
  await form.getByRole('button', { name: 'Upload photo' }).click();
  await expect(crm.locator('.toast')).toHaveText('Photo uploaded · publish to show it in the menu');
  const media = (
    await conn.db
      .select()
      .from(t.media)
      .where(and(eq(t.media.folder, 'menu'), gte(t.media.createdAt, started)))
  ).find((m) => m.alt?.en === alt)!;
  expect(media).toMatchObject({ kind: 'image', mime: 'image/webp', width: 1920 });
  uploaded.push({ id: media.id, pathname: media.pathname });
  await expect(crm.locator('.mm .mf2 img')).toHaveAttribute('src', shows(media.url));

  // Published: the website's Properties mega menu shows it at once.
  await publish(crm, 'Menu published · live on every page');
  const [row] = await conn.db.select().from(t.menuItems).where(eq(t.menuItems.id, properties.id));
  expect(row!.featureCard).toEqual({ ...properties.featureCard, imageMediaId: media.id });
  const site = await visitor(browser);
  await site.goto('/about');
  const cardImage = site.locator('.hdr .mega[aria-label="Properties menu"] .mf img');
  await expect(cardImage).toHaveAttribute('src', shows(media.url));

  // Put the seed's photo back through the same API (the menu as stored before, its own photo).
  const body = {
    menu: [...before.menu]
      .sort((a, b) => a.sort - b.sort)
      .map((m) => ({
        id: m.id,
        label: (m.label as { en: string }).en,
        vis: m.visible,
        fk: m.featureCard?.kicker ?? '',
        ft: m.featureCard?.title ?? '',
        imageId: m.featureCard?.imageMediaId ?? null,
        cols:
          m.kind === 'dropdown'
            ? (m.columns ?? []).map((c) => ({
                links: c.links.map((l) => ({ label: l.label, sub: l.sub ?? '', to: '', href: l.href, icon: l.icon })),
              }))
            : [],
      })),
  };
  const res = await crm.request.post('/api/crm/company/publish', { data: body });
  expect(await res.json()).toMatchObject({ ok: true, message: 'Menu published · live on every page' });
  const after = await snapshot();
  expect(after.menu.map(({ draft: _d, ...m }) => m)).toEqual(before.menu.map(({ draft: _d, ...m }) => m));
  pending = null;
  await site.goto('/about');
  await expect(cardImage).toHaveAttribute('src', shows(original!.url));
});
