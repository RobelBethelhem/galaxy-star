// Home & pages' page editor (the owner's requirement: for every page, the website on the left and its parts on the
// right; a part's words changed, a part hidden, a part added). These tests change what the website's pages show, so they
// run alone, after the other browser tests (the `website-status` project), and put everything back.
// - Every part of every page is found in the page by its selector, once (src/lib/site/page-layout.ts).
// - A page still renders with every part that can be hidden, hidden.
// - A part hidden in the editor leaves the website at "Publish" and comes back when shown again.
// - A text clicked in the preview opens its part and its field; what is typed shows in the preview at once and on the
//   website after "Publish".
// - A part's fixed photo chosen from the media library shows in the preview at once and on the website after
//   "Publish"; a part whose photos come from the data says where they are managed.
// - The people of About › Leadership: each has their own card in the editor (photo, title, name, text): a name typed
//   is that person's only; a photo chosen by its picture is large on the person's card; a person is added and one
//   removed; the preview shows it at once and the website after "Publish"; a portrait may be a smaller file.
// - The card groups (src/lib/site/content-lists.ts: steps, value cards, reasons, questions…): every group's items are
//   found in its part of the page; a step is renamed, added and removed in "How we work", a reason card with an icon
//   and a link is added on Home, a question is added on Diaspora: in the preview at once, on the website after
//   "Publish"; the groups' texts are not among their part's shared texts.
// - A part added in the editor is drawn in the preview, is on the website after "Publish" (in its place, in both
//   languages) and is gone after it is removed.
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
import { expect, test, type Browser, type FrameLocator, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import { CONTENT_LISTS, type ContentList } from '../../src/lib/site/content-lists';
import { LAYOUT_PAGES, PAGES, hideableKeys, type LayoutPage } from '../../src/lib/site/page-layout';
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
  const user = await makeStaff(conn.db, 'content_editor', { name: `Pages${tag()} Editor` });
  const c = await sessionCookie(conn.db, user.id);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1600, height: 1000 } });
  await context.addCookies([{ name: c.name, value: c.value, url: baseURL }]);
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  context.setDefaultTimeout(30_000);
  return context.newPage();
}
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
  context.setDefaultTimeout(30_000);
  return context.newPage();
}

/** The address of a page (a published home, project and article for their pages). */
async function pathOf(page: LayoutPage): Promise<string> {
  if (page === 'home') return '/';
  if (page === 'property') {
    const [row] = await conn.db
      .select({ id: t.listings.id })
      .from(t.listings)
      .where(eq(t.listings.published, true))
      .orderBy(t.listings.sortOrder, t.listings.id)
      .limit(1);
    return `/properties/${row!.id}`;
  }
  if (page === 'project') {
    const [row] = await conn.db
      .select({ slug: t.projects.slug })
      .from(t.projects)
      .where(eq(t.projects.published, true))
      .orderBy(t.projects.slug)
      .limit(1);
    return `/projects/${row!.slug}`;
  }
  if (page === 'article') {
    const [row] = await conn.db
      .select({ slug: t.articles.slug })
      .from(t.articles)
      .where(eq(t.articles.status, 'published'))
      .limit(1);
    return `/insights/${row!.slug}`;
  }
  return `/${page}`;
}

/** How many elements each part's selector finds in the page. */
const countParts = (page: Page, key: LayoutPage) =>
  page.evaluate(
    ({ parts, sheet }) => {
      const root = (sheet && document.querySelector('.gs .pv')) || document.querySelector('.gs')!;
      return parts.map((p) => [p.key, root.querySelectorAll(`:scope > ${p.selector}`).length] as [string, number]);
    },
    { parts: PAGES[key].parts, sheet: key === 'project' || key === 'article' },
  );

const publish = (page: Page) =>
  page
    .locator('header.top')
    .getByRole('button', { name: /^Publish \d+ changes?$/ })
    .click();
const answer = (page: Page) => page.locator('header.top [data-qa-extra="status"]');
const preview = (page: Page): FrameLocator => page.frameLocator('iframe[title^="Preview of"]');
const row = (page: Page, key: string) => page.locator(`.sec[data-part="${key}"]`);
/** The preview has loaded its page and the editor has read it. */
const previewReady = (page: Page, part: string) => preview(page).locator(`[data-gs-part="${part}"]`).first().waitFor();

/** Puts a page's parts back: everything shown, no added part. */
async function restoreLayout(admin: Page, page: LayoutPage) {
  const added = await conn.db
    .select({ key: t.pageSections.key })
    .from(t.pageSections)
    .where(and(eq(t.pageSections.pageKey, page), like(t.pageSections.key, 'x-%')));
  const res = await admin.request.post('/api/crm/website/layout', {
    data: {
      page,
      hidden: Object.fromEntries(hideableKeys(page).map((k) => [k, false])),
      ...(added.length && { removed: added.map((a) => a.key) }),
    },
  });
  expect(res.status(), await res.text()).toBe(200);
}

test('every part of every page is in the page once; a page renders with all it can hide, hidden', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(600_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  try {
    for (const key of LAYOUT_PAGES) {
      const path = await pathOf(key);
      await site.goto(path);
      expect(await countParts(site, key), `${key}: each part once`).toEqual(PAGES[key].parts.map((p) => [p.key, 1]));
      const hideable = hideableKeys(key);
      if (!hideable.length) continue;
      const res = await admin.request.post('/api/crm/website/layout', {
        data: { page: key, hidden: Object.fromEntries(hideable.map((k) => [k, true])) },
      });
      expect(res.status(), await res.text()).toBe(200);
      const errors: string[] = [];
      site.on('pageerror', (e) => errors.push(String(e)));
      const response = await site.goto(path);
      expect(response?.status(), `${key} with its parts hidden`).toBe(200);
      expect(await countParts(site, key), `${key}: only the fixed parts are left`).toEqual(
        PAGES[key].parts.map((p) => [p.key, p.fixed ? 1 : 0]),
      );
      expect(errors, `${key}: no script error`).toEqual([]);
      site.removeAllListeners('pageerror');
      await restoreLayout(admin, key);
      await site.goto(path);
      expect(await countParts(site, key), `${key}: back`).toEqual(PAGES[key].parts.map((p) => [p.key, 1]));
    }
  } finally {
    for (const key of LAYOUT_PAGES) await restoreLayout(admin, key);
    await admin.context().close();
    await site.context().close();
  }
});

test('a part hidden in the editor leaves the website, and comes back when shown again', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const FAQ = 'Buying from abroad, answered.';
  try {
    await site.goto('/diaspora');
    await expect(site.getByRole('heading', { name: FAQ })).toBeVisible();

    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'Diaspora & Investment' }).click();
    await previewReady(admin, 'faq');
    // The hero is always shown: it has no switch.
    await expect(row(admin, 'hero')).toContainText('Always shown');
    await expect(row(admin, 'hero').locator('.tog')).toHaveCount(0);

    await row(admin, 'faq').getByRole('button', { name: 'Hide Questions' }).click();
    await expect(row(admin, 'faq')).toContainText('Will be hidden when you publish');
    await expect(preview(admin).locator('[data-gs-part="faq"]')).toHaveAttribute('data-gs-hidden', '');
    await expect(admin.locator('header.top')).toContainText('1 unpublished change');
    await publish(admin);
    await expect(answer(admin)).toHaveText('Published on Diaspora & Investment: hid “Questions”.');
    await expect(row(admin, 'faq')).toContainText('Hidden on the website');

    await site.goto('/diaspora');
    await expect(site.getByRole('heading', { name: FAQ })).toHaveCount(0);
    await expect(site.getByRole('heading', { name: 'Talk to the diaspora desk today.' })).toBeVisible();

    // The preview no longer has it; shown again, it is back.
    await previewReady(admin, 'hero');
    await expect(preview(admin).locator('[data-gs-part="faq"]')).toHaveCount(0);
    await row(admin, 'faq').getByRole('button', { name: 'Show Questions' }).click();
    await expect(row(admin, 'faq')).toContainText('Will show when you publish');
    await publish(admin);
    await expect(answer(admin)).toHaveText('Published on Diaspora & Investment: showed “Questions”.');
    await site.goto('/diaspora');
    await expect(site.getByRole('heading', { name: FAQ })).toBeVisible();
  } finally {
    await restoreLayout(admin, 'diaspora');
    await admin.context().close();
    await site.context().close();
  }
});

test('a text clicked in the preview opens its field; what is typed shows at once, and on the website after Publish', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const [before] = await conn.db.select().from(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const TEXT = 'From anywhere.';
  const typed = `Video tours, live ${tag()}`;
  try {
    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'Diaspora & Investment' }).click();
    await previewReady(admin, 'hero');
    await preview(admin).getByText(TEXT, { exact: true }).click();
    // Its part opens, with the text's field ready to type in.
    await expect(row(admin, 'hero')).toHaveClass(/\bon\b/);
    const field = admin.locator('[data-qa="part-editor"] [data-key="From anywhere."]');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(TEXT);
    await field.fill(typed);
    // The preview shows it at once; the website not yet.
    await expect(preview(admin).getByText(typed, { exact: true })).toBeVisible();
    await site.goto('/diaspora');
    await expect(site.getByText(TEXT, { exact: true })).toBeVisible();

    await publish(admin);
    await expect(answer(admin)).toHaveText('Published: 1 text.');
    await site.goto('/diaspora');
    await expect(site.getByText(typed, { exact: true })).toBeVisible();
    await expect(site.getByText(TEXT, { exact: true })).toHaveCount(0);
    // The preview loaded the page again: the published wording, and its field says so.
    await previewReady(admin, 'hero');
    await expect(preview(admin).getByText(typed, { exact: true })).toBeVisible();
  } finally {
    const res = await admin.request.post('/api/crm/website/copy', {
      data: { changes: [{ text: TEXT, en: '', am: '' }] },
    });
    expect(res.status(), await res.text()).toBe(200);
    if (before)
      await conn.db.update(t.siteSettings).set({ content: before.content }).where(eq(t.siteSettings.key, 'copy'));
    else await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'copy'));
    await admin.context().close();
    await site.context().close();
  }
});

test('a part added in the editor is on the website in its place, in both languages, until it is removed', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const id = tag();
  const heading = `Visit our show home ${id}`;
  const headingAm = `የማሳያ ቤታችንን ይጎብኙ ${id}`;
  const text = `Open every Saturday, 9 to 5 ${id}.`;
  try {
    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'About us' }).click();
    await previewReady(admin, 'story');
    await admin.getByRole('button', { name: '+ Add a part' }).click();
    const add = admin.locator('[data-qa="add-part"]');
    await add.getByRole('button', { name: 'Banner' }).click();
    await add.getByLabel('Where on the page').selectOption('story');
    await add.getByRole('button', { name: 'Add it' }).click();

    const editor = admin.locator('[data-qa="part-editor"]');
    await editor.getByLabel('Heading · English', { exact: true }).fill(heading);
    await editor.getByLabel('Paragraph · English', { exact: true }).fill(text);
    await editor.getByLabel('Button text · English', { exact: true }).fill('Plan a visit');
    await editor.getByLabel('The button opens').fill('#visit');
    // Drawn in the preview, after "Our story", before it is on the website.
    const drawn = preview(admin).locator('#story + [data-gs-slot] .banner');
    await expect(drawn.getByRole('heading', { name: heading })).toBeVisible();
    await expect(drawn.getByRole('link', { name: 'Plan a visit' })).toHaveAttribute('href', '#visit');
    // Its Amharic heading.
    await admin.locator('.seg[aria-label="Editing language"] button', { hasText: 'አማርኛ' }).click();
    await editor.getByLabel('Heading · Amharic', { exact: true }).fill(headingAm);

    await publish(admin);
    await expect(answer(admin)).toHaveText(
      `Published on About us: added the banner part “${heading}” after “Our story”.`,
    );

    await site.goto('/about');
    const live = site.locator('#story + section.xpart .banner');
    await expect(live.getByRole('heading', { name: heading })).toBeVisible();
    await expect(live).toContainText(text);
    await expect(live.getByRole('link', { name: 'Plan a visit' })).toHaveAttribute('href', '#visit');
    await site.goto('/am/about');
    await expect(site.locator('#story + section.xpart').getByRole('heading', { name: headingAm })).toBeVisible();
    await expect(site.locator('#story + section.xpart')).toContainText(text); // no Amharic paragraph: the English one

    // Removed in the editor: gone from the website.
    await previewReady(admin, 'story');
    // (The part is still open after the publish; open it if it is not.)
    const added = admin.locator('.sec', { hasText: heading });
    if (!(await added.evaluate((el) => el.classList.contains('on')))) await added.locator('.secbtn').click();
    await editor.getByRole('button', { name: 'Remove this part' }).click();
    await publish(admin);
    await expect(answer(admin)).toHaveText(`Published on About us: removed the banner part “${heading}”.`);
    await site.goto('/about');
    await expect(site.locator('section.xpart')).toHaveCount(0);
  } finally {
    await restoreLayout(admin, 'about');
    await admin.context().close();
    await site.context().close();
  }
});

test('a part’s photo chosen in the editor shows in the preview at once, and on the website after Publish', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const where = and(eq(t.pageSections.pageKey, 'diaspora'), eq(t.pageSections.key, 'handover'));
  const [before] = await conn.db.select().from(t.pageSections).where(where);
  const current = (before!.content as { image: string }).image;
  // A photo of the media library that is not the band's.
  const [pick] = await conn.db
    .select({ id: t.media.id, url: t.media.url })
    .from(t.media)
    .where(like(t.media.pathname, 'sample/gs-glass%'));
  expect(pick!.id).not.toBe(current);
  try {
    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'Diaspora & Investment' }).click();
    await previewReady(admin, 'handover');
    // The investment cards are a card group (each card has its own photo there); the handover band has one photo.
    await row(admin, 'paths').locator('.secbtn').click();
    await expect(admin.locator('[data-qa="part-editor"] [data-photo]')).toHaveCount(0);
    await expect(admin.locator('[data-qa="part-editor"] [data-list="diaspora.paths"] [data-item]')).toHaveCount(3);
    await row(admin, 'handover').locator('.secbtn').click();
    const box = admin.locator('[data-qa="part-editor"] [data-photo="diaspora.handover"]');
    await expect(admin.locator('[data-qa="part-editor"] [data-photo]')).toHaveCount(1);
    await box.getByLabel('From the media library').selectOption(pick!.id);
    await expect(box).toContainText('changed, not yet published');
    // The preview shows the chosen photo at once; the website not yet.
    await expect(preview(admin).locator('[data-gs-part="handover"] img')).toHaveAttribute('src', pick!.url);
    await site.goto('/diaspora');
    await expect(site.locator('section.pband img')).not.toHaveAttribute('src', /gs-glass/);

    await publish(admin);
    await expect(answer(admin)).toHaveText('Published to the website: 1 photo.');
    await site.goto('/diaspora');
    await expect(site.locator('section.pband img')).toHaveAttribute('src', /gs-glass/);

    // A part whose photos come from the data says where they are managed.
    await admin.getByRole('tab', { name: 'Home', exact: true }).click();
    await previewReady(admin, 'properties');
    await row(admin, 'properties').locator('.secbtn').click();
    await expect(admin.locator('[data-qa="part-editor"] [data-photo]')).toHaveCount(0);
    await expect(admin.locator('[data-qa="photo-sources"]')).toContainText('Website listings');
    await expect(admin.locator('[data-qa="photo-sources"] a')).toHaveAttribute('href', '/admin/listings');
    // Home's walk-through has its four scenes and the last scene's backdrop.
    await row(admin, 'walk').locator('.secbtn').click();
    await expect(admin.locator('[data-qa="part-editor"] [data-photo]')).toHaveCount(5);
  } finally {
    const res = await admin.request.post('/api/crm/website/home', {
      data: { photos: { 'diaspora.handover': current } },
    });
    expect(res.status(), await res.text()).toBe(200);
    // The row exactly as it was (the sample photo's own alt text).
    await conn.db.update(t.pageSections).set({ content: before!.content }).where(where);
    await admin.context().close();
    await site.context().close();
  }
});

test('the people of Leadership: a name and a photo for one person only, a person added and one removed, on the website after Publish', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const setting = eq(t.siteSettings.key, 'about.leadership');
  const [before] = await conn.db.select().from(t.siteSettings).where(setting);
  const peopleBefore = (
    await conn.db.select({ id: t.media.id }).from(t.media).where(like(t.media.pathname, 'pages/people/%'))
  ).map((m) => m.id);
  const [pick] = await conn.db
    .select({ id: t.media.id, url: t.media.url })
    .from(t.media)
    .where(like(t.media.pathname, 'sample/gs-advisors%'));
  const file = pick!.url.split('/').at(-1)!;
  const cards = site.locator('#team .tm');
  const name = `Abebe Kebede ${tag()}`;
  try {
    // The website's cards are the design's (the icon in its 76 px circle) until a person has a photo.
    await site.goto('/about');
    await expect(cards).toHaveCount(6);
    await expect(site.locator('#team .tm .mono img')).toHaveCount(0);
    await expect(site.locator('#team .tm .mono[style], #team .tm .mono span[style]')).toHaveCount(0);
    expect(
      await site
        .locator('#team .tm .mono')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width),
    ).toBe(76);
    await expect(cards.locator('b')).toHaveText(Array.from({ length: 6 }, () => '[Full name]'));

    // Leadership has a card for each person; their texts are not among the part's shared texts.
    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'About us' }).click();
    await previewReady(admin, 'team');
    await row(admin, 'team').locator('.secbtn').click();
    const editor = admin.locator('[data-qa="part-editor"]');
    const people = editor.locator('[data-qa="people-editor"]');
    await expect(people.locator('[data-person]')).toHaveCount(6);
    await expect(people).toContainText('The people (6)');
    await expect(editor.locator('[data-key="The people accountable to you."]')).toHaveCount(1);
    await expect(editor.locator('[data-key="[Full name]"]')).toHaveCount(0);
    await expect(editor.locator('[data-key="Founder & Chief Executive"]')).toHaveCount(0);
    const drawn = preview(admin).locator('#team [data-gs-people] article');
    await expect(drawn).toHaveCount(6);

    // A name typed for the first person: that person only, in the preview at once.
    const first = people.locator('[data-person="0"]');
    await expect(first.getByLabel('Title · English')).toHaveValue('Founder & Chief Executive');
    await first.getByLabel('Full name').fill(name);
    await expect(drawn.locator('b')).toHaveText([name, ...Array.from({ length: 5 }, () => '[Full name]')]);

    // Their photo, chosen by its picture: large on their card; the others keep their icon in the same box.
    await first.getByRole('button', { name: 'Browse photos' }).click();
    const picker = admin.getByRole('dialog', { name: 'Media library' });
    await picker.getByLabel('Find a photo').fill('gs-advisors');
    await picker.locator(`[data-media="${pick!.id}"]`).click();
    await expect(drawn.first().locator('.mono img')).toHaveAttribute('src', pick!.url);
    await expect(drawn.nth(1).locator('.mono svg')).toBeVisible();

    // A smaller photo uploaded for the second person (600 px wide; drawn by the browser).
    const second = people.locator('[data-person="1"]');
    const chooser = admin.waitForEvent('filechooser');
    await second.getByRole('button', { name: 'Upload photo…' }).click();
    const jpeg = await admin.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 800;
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = '#7a5a3c';
      pen.fillRect(0, 0, 600, 800);
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1]!;
    });
    await (
      await chooser
    ).setFiles({ name: 'portrait.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
    await expect(second).toContainText('Photo uploaded');
    await expect(drawn.nth(1).locator('.mono img')).toHaveAttribute('src', /\/media\/pages\/people\//);

    // A person added, and one removed.
    await people.getByRole('button', { name: '+ Add a person' }).click();
    const added = people.locator('[data-person="6"]');
    await added.getByLabel('Title · English').fill('Head of Finance');
    await added.getByLabel('What they look after · English').fill('Keeps every payment schedule accurate.');
    await expect(drawn).toHaveCount(7);
    await expect(drawn.last().locator('.rl')).toHaveText('Head of Finance');
    await people.locator('[data-person="4"]').getByRole('button', { name: 'Remove Head of Legal & Title' }).click();
    await expect(drawn).toHaveCount(6);
    await expect(people).toContainText('The people (6)');
    // The website has none of it yet.
    await site.goto('/about');
    await expect(cards.locator('b').first()).toHaveText('[Full name]');

    await publish(admin);
    await expect(answer(admin)).toHaveText(
      'Published on About us: Leadership (added “Head of Finance”; removed “Head of Legal & Title”; changed 2 people).',
    );
    await site.goto('/about');
    await expect(cards.locator('.rl')).toHaveText([
      'Founder & Chief Executive',
      'Chief Operating Officer',
      'Head of Construction',
      'Head of Sales & Diaspora',
      'Head of Customer Care',
      'Head of Finance',
    ]);
    await expect(cards.locator('b')).toHaveText([name, ...Array.from({ length: 5 }, () => '[Full name]')]);
    await expect(cards.last().locator('.t-body')).toHaveText('Keeps every payment schedule accurate.');
    const shown = cards.first().locator('.mono img');
    await expect(shown).toHaveAttribute('src', new RegExp(file.replace(/[.]/g, '[.]')));
    await expect(shown).toHaveAttribute('alt', name); // named by the person
    await expect(cards.nth(1).locator('.mono img')).toBeVisible();
    await expect(site.locator('#team .tm .mono svg')).toHaveCount(4);
    // Large enough to see the person: a tall photo box across the card (not the design's 76 px circle), and the
    // cards without a photo keep their icon in a box of the same size, so the row stays even.
    const boxes = await site.locator('#team .tm .mono').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.width), Math.round(r.height)];
      }),
    );
    expect(boxes[0]![0]).toBeGreaterThan(160);
    expect(boxes[0]![1]! / boxes[0]![0]!).toBeCloseTo(1.25, 1);
    expect(new Set(boxes.map((x) => x.join('x'))).size).toBe(1);
    // The Amharic page has the same people (a title without an Amharic wording is shown in English).
    await site.goto('/am/about');
    await expect(cards).toHaveCount(6);
    await expect(cards.first().locator('b')).toHaveText(name);

    // The first person's photo removed: their card has its icon again.
    await previewReady(admin, 'team');
    await people.locator('[data-person="0"]').getByRole('button', { name: 'Remove photo' }).click();
    await expect(drawn.first().locator('.mono svg')).toBeVisible();
    await publish(admin);
    await expect(answer(admin)).toHaveText('Published on About us: Leadership (changed 1 person).');
    await site.goto('/about');
    await expect(cards.first().locator('.mono svg')).toBeVisible();
    await expect(site.locator('#team .tm .mono img')).toHaveCount(1);
  } finally {
    // The people as they were (through the API, so the website is refreshed; then the row exactly), uploads deleted.
    const was = (
      before!.content as { role: { en: string; am?: string }; responsibility: { en: string; am?: string } }[]
    ).map((p) => ({
      role: { en: p.role.en, am: p.role.am ?? '' },
      name: '',
      text: { en: p.responsibility.en, am: p.responsibility.am ?? '' },
      photo: null,
    }));
    const res = await admin.request.post('/api/crm/website/people', { data: { people: was } });
    expect(res.status(), await res.text()).toBe(200);
    await conn.db.update(t.siteSettings).set({ content: before!.content }).where(setting);
    const now = await conn.db
      .select({ id: t.media.id, pathname: t.media.pathname })
      .from(t.media)
      .where(like(t.media.pathname, 'pages/people/%'));
    const ours = now.filter((m) => !peopleBefore.includes(m.id));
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
    await site.context().close();
  }
});

test('every card group’s items are in its part of the page, with the elements its fields are shown in', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const site = await visitor(browser);
  const faqs = await conn.db
    .select({ id: t.faqs.id })
    .from(t.faqs)
    .where(and(eq(t.faqs.pageKey, 'diaspora'), eq(t.faqs.visible, true)));
  // The seed's items (the design's): the ticker repeats its eight names four times, a mark after each.
  const expected: Record<string, number> = {
    'about.values': 4,
    'about.process': 7,
    'home.ticker': 8 * 4 * 2,
    'home.cards': 4,
    'home.steps': 4,
    'home.stories': 3,
    'diaspora.features': 4,
    'diaspora.steps': 6,
    'diaspora.documents': 4,
    'diaspora.paths': 3,
    'diaspora.faq': faqs.length,
  };
  try {
    let page: LayoutPage | null = null;
    for (const def of CONTENT_LISTS as readonly ContentList[]) {
      if (def.page !== page) await site.goto(await pathOf(def.page));
      page = def.page;
      const part = PAGES[def.page].parts.find((p) => p.key === def.part)!;
      const found = await site.evaluate(
        ({ selector, preview }) => {
          const el = document.querySelector('.gs')!.querySelector(`:scope > ${selector}`);
          if (!el || !preview) return null;
          const items = [...el.querySelectorAll(preview.items)];
          const has = (at: string | undefined) => !at || items.some((item) => !!item.querySelector(at));
          return {
            count: items.length,
            missing: Object.entries(preview.fields ?? {})
              .filter(([, at]) => !has(at))
              .map(([field]) => field),
            number: has(preview.number?.at),
            icon: has(preview.icon),
            photo: has(preview.photo),
          };
        },
        { selector: part.selector, preview: def.preview },
      );
      expect(found, def.key).toEqual({ count: expected[def.key], missing: [], number: true, icon: true, photo: true });
    }
  } finally {
    await site.context().close();
  }
});

test('a card group in the editor: steps renamed, added and removed in “How we work” show in the preview at once, and on the website after Publish', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const setting = eq(t.siteSettings.key, 'about.process');
  const [before] = await conn.db.select().from(t.siteSettings).where(setting);
  const original = before!.content as { title: { en: string; am?: string }; text: { en: string; am?: string } }[];
  const steps = site.locator('#process .bsteps > div');
  const id = tag();
  try {
    await site.goto('/about');
    await expect(steps.locator('b')).toHaveText(original.map((x) => x.title.en));

    await admin.goto('/admin/website');
    await admin.getByRole('tab', { name: 'About us' }).click();
    await previewReady(admin, 'process');
    await row(admin, 'process').locator('.secbtn').click();
    const editor = admin.locator('[data-qa="part-editor"]');
    const group = editor.locator('[data-list="about.process"]');
    await expect(group.locator('[data-item]')).toHaveCount(7);
    await expect(group).toContainText('The steps (7)');
    await expect(group).toContainText('The heading says how many steps there are');
    // The steps' texts are the group's: the part's shared texts keep the heading only.
    await expect(editor.locator('[data-key="Seven steps from title to keys."]')).toHaveCount(1);
    await expect(editor.locator('[data-key="Land & title"]')).toHaveCount(0);

    // Renamed, one added, one removed: the preview shows the group as edited, the website not yet.
    const drawn = preview(admin).locator('#process .bsteps > div:visible');
    await expect(drawn).toHaveCount(7);
    await group.locator('[data-item="0"]').getByLabel('Title · English').fill(`Land and title ${id}`);
    await expect(drawn.first().locator('b')).toHaveText(`Land and title ${id}`);
    await group.getByRole('button', { name: '+ Add a step' }).click();
    const added = group.locator('[data-item="7"]');
    await added.getByLabel('Title · English').fill(`Aftercare ${id}`);
    await added.getByLabel('Text · English').fill('A warranty desk for a year after the keys.');
    await expect(drawn).toHaveCount(8);
    await expect(drawn.last().locator('b')).toHaveText(`Aftercare ${id}`);
    await expect(drawn.last().locator('.t-body')).toHaveText('A warranty desk for a year after the keys.');
    await group.locator('[data-item="2"]').getByRole('button', { name: 'Remove Permits' }).click();
    await expect(drawn).toHaveCount(7);
    await expect(group).toContainText('The steps (7) · changed, not yet published');
    await expect(drawn.locator('b')).toHaveText([
      `Land and title ${id}`,
      'Design & engineering',
      'Construction',
      'Monthly reporting',
      'Quality inspection',
      'Handover & title',
      `Aftercare ${id}`,
    ]);
    // A card clicked in the preview: its card in the editor.
    await drawn.nth(2).click();
    await expect(group.locator('[data-item="2"]')).toBeFocused();
    await site.goto('/about');
    await expect(steps.locator('b').first()).toHaveText('Land & title');

    await publish(admin);
    await expect(answer(admin)).toHaveText('Published on About us: the steps (7 steps).');
    for (const path of ['/about', '/am/about']) {
      await site.goto(path);
      await expect(steps).toHaveCount(7);
      await expect(steps.first().locator('b')).toHaveText(`Land and title ${id}`);
      await expect(steps.last().locator('b')).toHaveText(`Aftercare ${id}`);
      await expect(site.locator('#process .bsteps').getByText('Permits', { exact: true })).toHaveCount(0);
    }
    // The preview loaded the page again: the published steps, nothing unpublished.
    await previewReady(admin, 'process');
    await expect(group).toContainText('The steps (7)');
    await expect(group).not.toContainText('not yet published');
  } finally {
    // The steps as they were (through the API, so the website is refreshed; then the row exactly).
    const res = await admin.request.post('/api/crm/website/lists', {
      data: {
        list: 'about.process',
        items: original.map((x) => ({
          from: null,
          values: { title: { en: x.title.en, am: x.title.am ?? '' }, text: { en: x.text.en, am: x.text.am ?? '' } },
        })),
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    await conn.db.update(t.siteSettings).set({ content: before!.content }).where(setting);
    await admin.context().close();
    await site.context().close();
  }
});

test('card groups stored with their page: a reason card with an icon and a link on Home, a neighbourhood, a question on Diaspora', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(360_000);
  const admin = await signedIn(browser, baseURL!);
  const site = await visitor(browser);
  const why = and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, 'why'));
  const ticker = and(eq(t.pageSections.pageKey, 'home'), eq(t.pageSections.key, 'ticker'));
  const [whyBefore] = await conn.db.select().from(t.pageSections).where(why);
  const [tickerBefore] = await conn.db.select().from(t.pageSections).where(ticker);
  const faqsBefore = await conn.db
    .select()
    .from(t.faqs)
    .where(eq(t.faqs.pageKey, 'diaspora'))
    .orderBy(asc(t.faqs.sort), asc(t.faqs.id));
  const id = tag();
  const editor = admin.locator('[data-qa="part-editor"]');
  try {
    // ── Home › Why Galaxy Star: the design's four reasons, and a fifth with its icon and link ──
    await site.goto('/');
    await expect(site.locator('#why .pill')).toHaveCount(4);
    await admin.goto('/admin/website');
    await previewReady(admin, 'why');
    await row(admin, 'why').locator('.secbtn').click();
    const cards = editor.locator('[data-list="home.cards"]');
    await expect(cards.locator('[data-item]')).toHaveCount(4);
    await expect(editor.locator('[data-list="home.steps"] [data-item]')).toHaveCount(4);
    await expect(editor.locator('[data-key="Verified titles & permits"]')).toHaveCount(0);
    await cards.getByRole('button', { name: '+ Add a card' }).click();
    const card = cards.locator('[data-item="4"]');
    await card.getByRole('button', { name: 'Change the icon' }).click();
    await card.getByRole('button', { name: 'Globe', exact: true }).click();
    await card.getByLabel('Title · English').fill(`Buy from anywhere ${id}`);
    await card.getByLabel('Text · English').fill('Video tours and documents shared digitally.');
    await card.getByLabel('Link text (optional) · English').fill('How it works →');
    const drawn = preview(admin).locator('#why .pill:visible');
    await expect(drawn).toHaveCount(5);
    await expect(drawn.last().locator('h3')).toHaveText(`Buy from anywhere ${id}`);
    await expect(drawn.last().locator('a.lnk')).toHaveText('How it works →');
    await expect(drawn.last().locator('.ico svg path')).toHaveAttribute('d', /^M12 3a9 9 0 1 0 0 18/);
    await expect(drawn.first().locator('h3')).toHaveText('Verified titles & permits');
    // A link's text needs its address.
    await publish(admin);
    await expect(answer(admin)).toContainText('Give the link of card 5 an address');
    await card.getByLabel('Link address').fill('/diaspora');

    // ── Home › the ticker: a neighbourhood added (drawn four times in the marquee) ──
    await row(admin, 'ticker').locator('.secbtn').click();
    const names = editor.locator('[data-list="home.ticker"]');
    await expect(names.locator('[data-item]')).toHaveCount(8);
    await names.getByRole('button', { name: '+ Add a name' }).click();
    await names.locator('[data-item="8"]').getByLabel('Name', { exact: true }).fill(`GERJI ${id}`);
    await expect(preview(admin).locator('.mq').getByText(`GERJI ${id}`, { exact: true })).toHaveCount(4);

    await publish(admin);
    await expect(answer(admin)).toHaveText(
      'Published on Home: the neighbourhoods (9 names). Published on Home: the reason cards (5 cards).',
    );
    await site.goto('/');
    await expect(site.locator('#why .pill')).toHaveCount(5);
    const shown = site.locator('#why .pill').last();
    await expect(shown.locator('h3')).toHaveText(`Buy from anywhere ${id}`);
    await expect(shown.locator('a.lnk')).toHaveAttribute('href', '/diaspora');
    await expect(shown.locator('.ico svg path')).toHaveAttribute('d', /^M12 3a9 9 0 1 0 0 18/);
    await expect(site.locator('#why .pill').first().locator('.ico svg path')).toHaveCount(2); // the design's own icon
    await expect(site.locator('#why ol > li')).toHaveCount(4); // the other group of the part, as it was
    await expect(site.locator('.mq > span:not(.s)')).toHaveCount(9 * 4);
    await site.goto('/am');
    await expect(site.locator('#why .pill').last().locator('a.lnk')).toHaveAttribute('href', '/am/diaspora');

    // ── Diaspora › Questions: a question added (the FAQ rows) ──
    await admin.getByRole('tab', { name: 'Diaspora & Investment' }).click();
    await previewReady(admin, 'faq');
    await row(admin, 'faq').locator('.secbtn').click();
    const questions = editor.locator('[data-list="diaspora.faq"]');
    await expect(questions.locator('[data-item]')).toHaveCount(faqsBefore.length);
    await questions.getByRole('button', { name: '+ Add a question' }).click();
    const question = questions.locator(`[data-item="${faqsBefore.length}"]`);
    await question.getByLabel('Question · English').fill(`Can I pay in instalments from abroad? ${id}`);
    await question.getByLabel('Answer · English').fill('Yes: by bank transfer, on the dates in your contract.');
    await expect(preview(admin).locator('.faq:visible')).toHaveCount(faqsBefore.length + 1);
    await publish(admin);
    await expect(answer(admin)).toHaveText(
      `Published on Diaspora & Investment: the questions (${faqsBefore.length + 1} questions).`,
    );
    await site.goto('/diaspora');
    await expect(site.locator('.faq')).toHaveCount(faqsBefore.length + 1);
    await site.locator('.faq').last().getByRole('button').click();
    await expect(site.locator('.faq').last().locator('p')).toHaveText(
      'Yes: by bank transfer, on the dates in your contract.',
    );
  } finally {
    // Home's groups back to the design's and the questions as they were (through the API, so the website is
    // refreshed), then the rows exactly.
    const l = (v: { en: string; am?: string }) => ({ en: v.en, am: v.am ?? '' });
    const groups = (CONTENT_LISTS as readonly ContentList[]).filter((d) =>
      ['home.cards', 'home.ticker'].includes(d.key),
    );
    for (const def of groups) {
      const items = (def.defaults ?? []).map((item) => ({
        from: null,
        values: Object.fromEntries(
          def.fields.map((f) => {
            const v = (item as Record<string, unknown>)[f.key];
            return [
              f.key,
              f.l10n ? l((v as { en: string } | undefined) ?? { en: '' }) : ((v as string | undefined) ?? ''),
            ];
          }),
        ),
      }));
      const res = await admin.request.post('/api/crm/website/lists', { data: { list: def.key, items } });
      expect(res.status(), await res.text()).toBe(200);
    }
    const res = await admin.request.post('/api/crm/website/lists', {
      data: {
        list: 'diaspora.faq',
        items: faqsBefore.map((x, i) => ({ from: i, values: { question: l(x.question), answer: l(x.answer) } })),
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    for (const [where, was] of [
      [why, whyBefore],
      [ticker, tickerBefore],
    ] as const) {
      if (was) await conn.db.update(t.pageSections).set({ content: was.content }).where(where);
      else await conn.db.delete(t.pageSections).where(where);
    }
    await admin.context().close();
    await site.context().close();
  }
});
