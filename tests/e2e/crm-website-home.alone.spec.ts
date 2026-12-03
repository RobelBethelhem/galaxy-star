// Home & pages change what the website's Home shows (the owner's requirement: every edit on the CRM's website screens
// really saves and shows on the website, photos included). This test changes Home, which the other browser tests read,
// so it runs alone, after them (the `website-status` project in playwright.config.ts), and puts Home back as it found it
// whatever happens.
// - A Content Editor edits the hero's kicker in English and in Amharic, uploads a new main hero photo with its alt text,
//   and publishes: `/` shows the English kicker and the new photo with its alt text at once, `/am` the Amharic kicker.
// - The same editor saves a WhatsApp number in "WhatsApp & phone numbers": Home's contact section shows it at once.
// - It links the Facebook icon in "Footer & social links": Home's footer links it at once.
// - "Run check now" crawls the website (the dev server: every page compiles on its first request) and the card shows the
//   run instead of the design's sample; the stored result is removed afterwards.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import { heroOf } from '../../src/lib/site/home-hero';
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
  const user = await makeStaff(conn.db, 'content_editor', { name: `Home${tag()} Editor` });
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
/** Opens Home's hero part in the page editor. */
const openHero = (page: Page) => page.locator('.sec[data-part="hero"] .secbtn').click();
const hydrated = (page: Page) =>
  page.waitForFunction(() => {
    const el = document.querySelector('main.content .tabs button');
    return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
  });

type Snapshot = { sections: (typeof t.pageSections.$inferSelect)[]; seo: unknown; mediaIds: string[] };
async function snapshot(): Promise<Snapshot> {
  const sections = await conn.db.select().from(t.pageSections).where(eq(t.pageSections.pageKey, 'home'));
  const [page] = await conn.db.select({ seo: t.pages.seo }).from(t.pages).where(eq(t.pages.key, 'home'));
  const media = await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.folder, 'pages'));
  return { sections, seo: page?.seo ?? null, mediaIds: media.map((m) => m.id) };
}

/**
 * Puts Home back: the original copy and photo published through the CRM's own API (so the website is refreshed), then
 * the rows exactly as they were (the published copy equal to the messages renders the same page), and the test's
 * uploads removed.
 */
async function restore(page: Page, before: Snapshot, original: { en: unknown; am: unknown; heroImage: string }) {
  const res = await page.request.post('/api/crm/website/home', {
    data: { hero: { en: original.en, am: original.am }, photos: { 'hero.image': original.heroImage } },
  });
  expect(res.status(), await res.text()).toBe(200);
  for (const row of before.sections) {
    await conn.db
      .update(t.pageSections)
      .set({ content: row.content, visible: row.visible, draft: row.draft, updatedAt: row.updatedAt })
      .where(and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, row.key)));
  }
  await conn.db
    .update(t.pages)
    .set({ seo: before.seo as typeof t.pages.$inferInsert.seo })
    .where(eq(t.pages.key, 'home'));
  const uploads = await conn.db
    .select({ id: t.media.id, pathname: t.media.pathname })
    .from(t.media)
    .where(eq(t.media.folder, 'pages'));
  const ours = uploads.filter((m) => !before.mediaIds.includes(m.id) && m.pathname.startsWith('pages/home/'));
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

test('a Content Editor publishes the hero copy (English and Amharic) and a new hero photo; Home shows them at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const before = await snapshot();
  const heroRow = before.sections.find((s) => s.key === 'hero')!;
  const heroImage = (heroRow.content as { image: string }).image;
  const page = await signedIn(browser, baseURL!);
  const id = tag();
  const kickerEn = `Addis Ababa · Verified homes E2E ${id}`;
  const kickerAm = `አዲስ አበባ · E2E ${id}`;
  const alt = `Towers at dusk, E2E ${id}`;
  try {
    await page.goto('/admin/website');
    await hydrated(page);
    // The hero is a part of Home: its words and its photos are in the part's editor.
    await openHero(page);
    const kicker = page.getByLabel('Kicker', { exact: true });

    // The hero's kicker in English, then in Amharic.
    const enBefore = await kicker.inputValue();
    await kicker.fill(kickerEn);
    await page.locator('.seg[aria-label="Editing language"] button', { hasText: 'አማርኛ' }).click();
    const amBefore = await kicker.inputValue();
    await kicker.fill(kickerAm);
    expect(enBefore).not.toBe('');
    expect(amBefore).not.toBe('');

    // A new main hero photo: uploaded (checked and re-encoded by the server) with its alt text.
    const slot = page.locator('[data-qa="part-editor"] [data-photo="hero.image"]');
    await slot.getByLabel('Alt text for a new photo').fill(alt);
    // A sample photo from the handoff, 1920 px wide.
    const jpeg = readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));
    const chooser = page.waitForEvent('filechooser');
    await slot.getByRole('button', { name: 'Upload photo…' }).click();
    await (await chooser).setFiles({ name: 'e2e-hero.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(slot.locator('[data-qa-extra="status"]')).toHaveText(
      'Photo uploaded: publish to show it on the website.',
    );
    await expect(slot).toContainText('changed, not yet published');

    // Publish: the answer replaces the design's "Published ✓".
    await expect(page.locator('header.top strong')).toHaveText('Home · 3 unpublished changes');
    await page.locator('header.top .btn-gold').click();
    await expect(page.locator('header.top [data-qa-extra="status"]')).toHaveText(
      'Published to the website: hero (English, Amharic) and 1 photo.',
    );
    await expect(page.locator('header.top .btn-ok')).toHaveText('Published ✓');
    await expect(page.locator('header.top strong')).toHaveText('Home · published just now');

    // The website, at once.
    const v = await visitor(browser);
    await v.goto('/');
    await expect(v.locator('.ch-copy .kicker')).toHaveText(kickerEn);
    const photo = v.locator('.cine-hero .ch-depth img');
    await expect(photo).toHaveAttribute('src', /pages%2Fhome%2F[0-9a-f-]{36}\.webp/);
    await expect(photo).toHaveAttribute('alt', alt);
    // The rest of the hero is unchanged: the same lines as before.
    await expect(v.locator('.cine-hero h1')).toHaveAttribute('aria-label', 'Live higher. Own with certainty.');
    await expect(v.locator('.cine-hero h1 .hl')).toHaveCount(3);
    await v.goto('/am');
    await expect(v.locator('.ch-copy .kicker')).toHaveText(kickerAm);
    await expect(v.locator('.cine-hero h1 .hl')).toHaveCount(2);
    await expect(v.locator('.cine-hero h1 .shine')).toHaveText('እርግጠኝነት');
    await v.context().close();

    // The screen follows the server's copy after the refresh.
    await page.reload();
    await hydrated(page);
    await openHero(page);
    await expect(page.getByLabel('Kicker', { exact: true })).toHaveValue(kickerEn);
  } finally {
    // The copy the website showed before: the published one, else the messages'.
    const en = JSON.parse(readFileSync(join(ROOT, 'messages', 'en.json'), 'utf8')) as { Home: Record<string, string> };
    const am = JSON.parse(readFileSync(join(ROOT, 'messages', 'am.json'), 'utf8')) as { Home: Record<string, string> };
    const stored = (heroRow.content as { copy?: { en?: unknown; am?: unknown } }).copy;
    const original = { en: stored?.en ?? heroOf(en.Home), am: stored?.am ?? heroOf(am.Home, en.Home) };
    await restore(page, before, { ...original, heroImage });
    await page.context().close();
  }
  // Home is back.
  const v = await visitor(browser);
  await v.goto('/');
  await expect(v.locator('.ch-copy .kicker')).toHaveText('Addis Ababa · Verified real estate');
  await expect(v.locator('.cine-hero .ch-depth img')).toHaveAttribute('src', /towers-sunset/);
  await v.context().close();
});

test('a Content Editor saves the WhatsApp number in "WhatsApp & phone numbers"; Home shows it at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'contact'));
  const page = await signedIn(browser, baseURL!);
  const number = `+251 91 ${String(Math.floor(Math.random() * 900) + 100)} ${String(Math.floor(Math.random() * 9000) + 1000)}`;
  let original: Record<string, string> | null = null;
  try {
    await page.goto('/admin/website');
    await hydrated(page);
    await page.getByRole('tab', { name: 'Contact & social' }).click();
    const editor = page.locator('[data-qa-extra="contact-editor"]');
    original = {
      phone: await editor.getByLabel('Phone').inputValue(),
      whatsapp: await editor.getByLabel('WhatsApp').inputValue(),
      address: await editor.getByLabel('Sales gallery address').inputValue(),
      hours: await editor.getByLabel('Opening hours').inputValue(),
    };
    await editor.getByLabel('WhatsApp').fill(number);
    await editor.getByRole('button', { name: 'Save & publish' }).click();
    await expect(editor.locator('[data-qa-extra="status"]')).toHaveText('Published to the website: WhatsApp.');

    const v = await visitor(browser);
    await v.goto('/');
    await expect(v.locator('#contact .mini').first()).toHaveText(number);
    await v.context().close();
  } finally {
    if (original) {
      const res = await page.request.post('/api/crm/website/contact', { data: original });
      expect(res.status(), await res.text()).toBe(200);
    }
    if (before) {
      await conn.db
        .update(t.siteSettings)
        .set({ content: before.content, updatedBy: before.updatedBy, updatedAt: before.updatedAt })
        .where(eq(t.siteSettings.key, 'contact'));
    } else {
      await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'contact'));
    }
    await page.context().close();
  }
  const v = await visitor(browser);
  await v.goto('/');
  await expect(v.locator('#contact .mini').first()).not.toHaveText(number);
  await v.context().close();
});

test('"Run check now" crawls the website and shows what it found', async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'links_check'));
  const page = await signedIn(browser, baseURL!);
  try {
    await page.goto('/admin/website');
    await hydrated(page);
    await page.locator('[data-tool="links"] > button').click();
    const card = page.locator('section[aria-labelledby="lk-h"]');
    await card.getByRole('button', { name: 'Run check now' }).click();
    await expect(card.locator('[data-qa-extra="status"]')).toHaveText('Checking every link on the website…');
    await expect(card.locator('[data-qa-extra="status"]')).toHaveText(/^Checked [\d,]+ links on \d+ pages: /, {
      timeout: 200_000,
    });
    const stored = (await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'links_check')))[0];
    const check = stored!.content as { links: number; broken: unknown[]; ctas: [number, number] };
    expect(check.links).toBeGreaterThan(100);
    // The card shows the run, not the design's sample.
    await expect(card.locator('strong.disp').nth(0)).toHaveText(check.links.toLocaleString('en-US'));
    await expect(card.locator('strong.disp').nth(1)).toHaveText(String(check.broken.length));
    await expect(card.locator('strong.disp').nth(2)).toHaveText(`${check.ctas[0]} / ${check.ctas[1]}`);
  } finally {
    if (before) {
      await conn.db
        .update(t.siteSettings)
        .set({ content: before.content, updatedBy: before.updatedBy, updatedAt: before.updatedAt })
        .where(eq(t.siteSettings.key, 'links_check'));
    } else {
      await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'links_check'));
    }
    await page.context().close();
  }
});

test('a Content Editor links the Facebook icon in "Footer & social links"; Home\'s footer links it at once', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'social'));
  const page = await signedIn(browser, baseURL!);
  const account = `https://www.facebook.com/e2e-${tag()}`;
  try {
    await page.goto('/admin/website');
    await hydrated(page);
    await page.getByRole('tab', { name: 'Contact & social' }).click();
    const editor = page.locator('[data-qa-extra="social-editor"]');
    await editor.getByLabel('Facebook').fill(account);
    await editor.getByRole('button', { name: 'Save & publish' }).click();
    await expect(editor.locator('[data-qa-extra="status"]')).toHaveText('Published to the website: Facebook.');

    const v = await visitor(browser);
    await v.goto('/');
    const icon = v.locator('footer a[aria-label="Facebook"]');
    await expect(icon).toHaveAttribute('href', account);
    await expect(icon).toHaveAttribute('target', '_blank');
    await expect(v.locator('footer a[aria-label="Instagram"]')).toHaveAttribute('href', '#contact');
    await v.context().close();
  } finally {
    const res = await page.request.post('/api/crm/website/social', {
      data: { facebook: (before?.content as { facebook?: string } | undefined)?.facebook ?? '' },
    });
    expect(res.status(), await res.text()).toBe(200);
    if (before) {
      await conn.db
        .update(t.siteSettings)
        .set({ content: before.content, updatedBy: before.updatedBy, updatedAt: before.updatedAt })
        .where(eq(t.siteSettings.key, 'social'));
    } else {
      await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'social'));
    }
    await page.context().close();
  }
});
