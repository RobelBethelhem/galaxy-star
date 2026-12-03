// Projects list (src/app/(site)/[locale]/projects/page.tsx, Projects.dc.html): the URL ⇄ filter round trip (server
// render, history, menu links incl. #record), More filters, sort and the map (pins ⇄ cards), saved projects, compare,
// the links to the project pages, the launch countdown, and the launch-list form, checked through the API response and
// the row it stores in the dev database.
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import * as t from '../../src/server/db/schema';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

// Reduced motion: no smooth scrolling or reveals in the way of the clicks.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['header.hdr .menu-btn', '.cat-tabs button', '.fbar select', '#results .heart', '#launch .btn-gold'].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = '/projects') {
  await freshIp(page);
  await page.goto(path);
  await hydrated(page);
}

/** Clicks and returns the JSON the lead API answered. */
async function submitAndRead(page: Page, click: () => Promise<void>) {
  const response = page.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
  await click();
  const res = await response;
  return { status: res.status(), body: (await res.json()) as { ok: boolean; reference: string | null } };
}

const lead = async (id: string) => {
  const [row] = await conn.db.select().from(t.leads).where(eq(t.leads.id, id));
  return row!;
};

const query = (page: Page) => new URL(page.url()).search;
const cards = (page: Page) => page.locator('#results article.card');
const names = (page: Page) => cards(page).locator('h3');
const card = (page: Page, name: string) => cards(page).filter({ has: page.getByRole('heading', { name }) });
const summary = (page: Page) => page.locator('#results h2');
const bar = (page: Page) => page.locator('.fbar');

test.describe('filters live in the URL', () => {
  test('a menu URL renders its state on the server, with no other filters', async ({ page, request }) => {
    // The HTML itself (before any script runs) has the filtered results.
    const html = await (await request.get('/projects?status=under-construction')).text();
    expect(html).toContain('4 projects · Under construction');
    expect(html).toMatch(/<button[^>]*aria-selected="true"[^>]*class="cat on"[^>]*>.*?Under construction/);

    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await open(page, '/projects?status=under-construction');
    await expect(summary(page)).toHaveText('4 projects · Under construction');
    await expect(page.getByRole('tab', { name: /^Under construction/ })).toHaveAttribute('aria-selected', 'true');
    await expect(names(page)).toHaveText([
      'Sarbet Heights',
      'Galaxy Plaza Megenagna',
      'CMC Townhomes',
      'Lebu Hillside Villas',
    ]);
    await expect(page.locator('.fchips .fchip')).toHaveText(['Under construction']);
    // The hero's figures and the status counts come from the projects and their units.
    await expect(page.locator('.pj-stats b')).toHaveText(['8', '532', '4', '8 / 8']);
    await expect(page.locator('.cat-tabs .n')).toHaveText(['13', '4', '6', '1', '2']);
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([]);
  });

  test('every change writes the URL; back and forward restore it', async ({ page }) => {
    await open(page);
    await expect(summary(page)).toHaveText('13 projects');
    await expect(page.locator('#results .mini').first()).toHaveText(
      'All projects, all areas · tick “Compare” on up to 3 projects',
    );

    await page.getByRole('tab', { name: /^Ready to move/ }).click();
    await expect.poll(() => query(page)).toBe('?status=ready-to-move');
    await expect(summary(page)).toHaveText('6 projects · Ready to move');

    await bar(page).getByLabel('Location').selectOption({ label: 'Ayat' });
    await expect.poll(() => query(page)).toBe('?status=ready-to-move&area=ayat');
    await expect(names(page)).toHaveText(['Ayat Townhomes', 'Ayat Family Residences']);
    // The tabs count with the other filters.
    await expect(page.locator('.cat-tabs .n')).toHaveText(['2', '0', '2', '0', '0']);

    await bar(page).getByLabel('Sort').selectOption({ label: 'Starting price: lowest' });
    await expect.poll(() => query(page)).toBe('?status=ready-to-move&area=ayat&sort=price');
    await expect(names(page)).toHaveText(['Ayat Family Residences', 'Ayat Townhomes']);

    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('?status=ready-to-move&area=ayat');
    await expect(names(page)).toHaveText(['Ayat Townhomes', 'Ayat Family Residences']);
    await page.evaluate(() => history.back());
    await expect(summary(page)).toHaveText('6 projects · Ready to move');
    await expect(bar(page).getByLabel('Location')).toHaveValue('');
    await page.evaluate(() => history.forward());
    await expect(bar(page).getByLabel('Location')).toHaveValue('ayat');

    // A shared link reloads in the same state.
    await page.reload();
    await hydrated(page);
    await expect(summary(page)).toHaveText('2 projects · Ready to move');
    await expect(page.locator('.fchips .fchip')).toHaveText(['Ready to move', 'Ayat']);

    // A chip's × removes its filter; "Clear all" removes the rest (sort and view stay).
    await page.getByRole('button', { name: 'Remove filter Ayat' }).click();
    await expect.poll(() => query(page)).toBe('?status=ready-to-move');
    await bar(page).getByRole('button', { name: 'Map' }).click();
    await page.locator('.fchips').getByRole('button', { name: 'Clear all' }).click();
    await expect.poll(() => query(page)).toBe('?view=map');
    await expect(summary(page)).toHaveText('13 projects');
  });

  test('menu links reset the other filters; the delivery record link scrolls to it', async ({ page }) => {
    await open(page, '/projects?type=villas&area=cmc');
    await expect(names(page)).toHaveText(['CMC Garden Villas']);
    const nav = page.locator('header.hdr .nav > div.nv').nth(1);
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Coming soon' }).click();
    await expect.poll(() => query(page)).toBe('?status=coming-soon');
    await expect(names(page)).toHaveText(['Summit Park Residences']);
    await expect(page.locator('.fchips .fchip')).toHaveText(['Coming soon']);
    await expect(bar(page).getByLabel('Project type')).toHaveValue('');

    await expect(nav.locator('.mega a', { hasText: 'Sarbet Heights' })).toHaveAttribute(
      'href',
      '/projects/sarbet-heights',
    );
    // A click closes the panel until the pointer leaves the menu (nav-main.tsx).
    await page.mouse.move(700, 600);
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Delivery record' }).click();
    await expect.poll(() => new URL(page.url()).hash).toBe('#record');
    await expect(page.locator('#record h2')).toBeInViewport();

    // The type and area links of HANDOFF §6.
    await open(page, '/projects?type=villas');
    await expect(names(page)).toHaveText(['Lebu Hillside Villas', 'CMC Garden Villas']);
    await open(page, '/projects?area=cmc');
    await expect(names(page)).toHaveText(['CMC Townhomes', 'CMC Garden Villas']);
    await expect(bar(page).getByLabel('Location')).toHaveValue('cmc');
  });
});

test('More filters: unit types, pay during construction, has units available', async ({ page }) => {
  await open(page);
  const more = bar(page).getByRole('button', { name: 'More filters' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator('.fbar .more');
  await panel.getByRole('button', { name: '4+ bed & penthouse' }).click();
  await expect.poll(() => query(page)).toBe('?units=4-bed');
  await expect(summary(page)).toHaveText('5 projects');
  await panel.getByRole('button', { name: 'Has units available' }).click();
  await expect.poll(() => query(page)).toBe('?units=4-bed&available=1');
  await expect(more.locator('.dotc')).toHaveText('2');
  await expect(names(page)).toHaveText([
    'Lebu Hillside Villas',
    'Bole Sky Residences',
    'CMC Garden Villas',
    'Ayat Townhomes',
  ]);
  await panel.getByRole('button', { name: 'Pay during construction' }).click();
  await expect(names(page)).toHaveText(['Lebu Hillside Villas']);
  await panel.getByRole('button', { name: 'Show 1 projects' }).click();
  await expect(page.locator('.fbar .more')).toHaveCount(0);

  // (Its label wraps the select: the Sort select's options contain "Starting price" too.)
  await bar(page)
    .getByRole('combobox', { name: /^Starting price/ })
    .selectOption({ label: 'From under 10M' });
  await expect(page.locator('#results .empty h3')).toHaveText('No current project matches all of that.');
  await page.locator('#results .empty').getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => query(page)).toBe('');
  await expect(summary(page)).toHaveText('13 projects');
});

test('sort, "Show more projects", and the map: pins follow the cards', async ({ page }) => {
  await open(page);
  await expect(cards(page)).toHaveCount(9);
  await expect(page.getByText('Showing 9 of 13')).toBeVisible();
  await page.getByRole('button', { name: 'Show more projects' }).click();
  await expect(cards(page)).toHaveCount(13);

  await bar(page).getByLabel('Sort').selectOption({ label: 'Most units available' });
  await expect(names(page).first()).toHaveText('Summit Park Residences');
  await bar(page).getByLabel('Sort').selectOption({ label: 'Handover: soonest' });
  await expect(names(page).first()).toHaveText('Bole Sky Residences');

  await bar(page).getByRole('button', { name: 'Map' }).click();
  await expect.poll(() => query(page)).toBe('?sort=handover&view=map');
  const pins = page.locator('#results .mapbox .ppin');
  // The street map's pins appear once MapLibre has loaded (src/components/site/street-map.tsx).
  await expect(pins).toHaveCount(13, { timeout: 60_000 });
  // Sold-out projects have amber pins.
  await expect(page.locator('#results .ppin.rs')).toHaveText(['Gerji Garden', 'Bole Atlas']);
  const sarbet = card(page, 'Sarbet Heights');
  await sarbet.hover();
  await expect(sarbet).toHaveClass('card hl');
  await expect(page.locator('#results .ppin.on')).toHaveAccessibleName('Sarbet Heights, Under construction');
  // Pins of nearby places can overlap at the city's zoom: the pointer events go to the pin itself.
  await page.locator('#results .ppin', { hasText: 'Lebu Villas' }).dispatchEvent('mouseover');
  await expect(card(page, 'Lebu Hillside Villas')).toHaveClass('card hl');
  await expect(page.locator('#results .ppin', { hasText: 'Lebu Villas' })).toHaveAttribute(
    'href',
    '/projects/lebu-hillside-villas',
  );
});

test('saved projects persist in this browser; "Saved" shows only them', async ({ page }) => {
  await open(page);
  const savedButton = bar(page).getByRole('button', { name: /^Saved · / });
  await savedButton.click();
  await expect(page.locator('#results .empty h3')).toHaveText('You have not saved any projects yet.');
  await page.getByRole('button', { name: 'Remove filter Saved projects' }).click();

  await card(page, 'Lebu Hillside Villas').getByRole('button', { name: 'Save Lebu Hillside Villas' }).click();
  await expect(card(page, 'Lebu Hillside Villas').locator('.heart')).toHaveAttribute('aria-pressed', 'true');
  await expect(savedButton).toHaveText('Saved · 1');
  expect(await page.evaluate(() => localStorage.getItem('gs-fav-projs'))).toBe('{"lebu":true}');

  await page.reload();
  await hydrated(page);
  await expect(card(page, 'Lebu Hillside Villas').locator('.heart')).toHaveClass('heart on');
  await savedButton.click();
  await expect(names(page)).toHaveText(['Lebu Hillside Villas']);
  await expect(page.locator('.fchips .fchip')).toHaveText(['Saved projects']);
  // Saved projects are this browser's: not part of the URL.
  expect(query(page)).toBe('');
});

test('compare: up to three projects, the table with ★ on the best values', async ({ page }) => {
  await open(page);
  for (const name of ['Sarbet Heights', 'Galaxy Plaza Megenagna']) {
    await card(page, name)
      .getByRole('button', { name: `Compare ${name}` })
      .click();
  }
  const tray = page.getByRole('region', { name: 'Projects to compare' });
  await expect(tray).toContainText('2 of 3');
  await card(page, 'Bole Sky Residences').locator('.cmpk').click();
  // A fourth is not added.
  await card(page, 'Lebu Hillside Villas').locator('.cmpk').click();
  await expect(card(page, 'Lebu Hillside Villas').locator('.cmpk')).toHaveAttribute('aria-pressed', 'false');
  await expect(tray).toContainText('3 of 3');
  await expect(bar(page).getByRole('button', { name: 'Compare · 3' })).toBeVisible();

  await tray.getByRole('button', { name: 'Compare now' }).click();
  const dialog = page.getByRole('dialog', { name: 'Compare projects' });
  const row = (label: string) => dialog.locator('.trow').filter({ has: page.locator('span.k', { hasText: label }) });
  await expect(row('Starting price').locator('span:not(.k)')).toHaveText(['ETB 5.9M', 'ETB 9.8M', 'ETB 16.2M']);
  await expect(row('Starting price').locator('.best')).toHaveText('ETB 5.9M');
  await expect(row('Handover').locator('.best')).toHaveText('Ready · Jun 2025');
  await expect(row('Units left').locator('.best')).toHaveText('132 of 210');
  await expect(row('Payment plan').locator('span:not(.k)')).toHaveText([
    '30 / 50 / 20',
    '20 / 60 / 20',
    '50% down + 12 months',
  ]);
  await expect(dialog.getByRole('link', { name: 'Explore' }).first()).toHaveAttribute(
    'href',
    '/projects/sarbet-heights',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await tray.getByRole('button', { name: 'Clear comparison' }).click();
  await expect(tray).toHaveCount(0);
});

test('cards, the spotlight and the delivery record link to the project pages', async ({ page }) => {
  await open(page);
  const summit = card(page, 'Summit Park Residences');
  await expect(summit.getByRole('link', { name: 'Explore Summit Park Residences' })).toHaveAttribute(
    'href',
    '/projects/summit-park-residences',
  );
  await expect(summit.getByRole('link', { name: 'Join launch list' })).toHaveAttribute(
    'href',
    '/projects/summit-park-residences#enquire',
  );
  await expect(card(page, 'Sarbet Heights').getByRole('link', { name: 'Register interest' })).toHaveAttribute(
    'href',
    '/projects/sarbet-heights#enquire',
  );
  await expect(summit.locator('.prow')).toHaveText('Registrations openLaunch Jan 2027');
  await expect(summit.locator('.pj-meta b')).toHaveText(['ETB 7.5M', '160 of 160', '2029 (est.)']);

  const spotlight = page.locator('.pj-feat');
  await expect(spotlight.locator('h2')).toHaveText('Summit Park Residences');
  await expect(spotlight.locator('.cd b').nth(1)).toHaveText('312');
  await expect(spotlight.locator('.cd b').nth(2)).toHaveText('−7%');
  await expect(spotlight.locator('.mini')).toHaveText('From ETB 7.5M · 1, 2 and 3 bed · Expected handover 2029');
  await expect(spotlight.getByRole('link', { name: 'Join the launch list' })).toHaveAttribute(
    'href',
    '/projects/summit-park-residences#enquire',
  );

  const record = page.locator('#record .trow:not(.th)');
  await expect(record.locator('strong')).toHaveText([
    'Ayat Townhomes',
    'Old Airport Residences',
    'Bole Sky Residences',
    'CMC Garden Villas',
    'Kazanchis Business Tower',
    'Ayat Family Residences',
    'Gerji Garden Apartments',
    'Bole Atlas Residences',
  ]);
  await expect(record.first().getByRole('link', { name: 'View Ayat Townhomes' })).toHaveAttribute(
    'href',
    '/projects/ayat-townhomes#construction',
  );

  // Amharic: the same page under /am, its links too.
  await open(page, '/am/projects');
  await expect(summary(page)).toHaveText('13 projects');
  await expect(card(page, 'Sarbet Heights').getByRole('link', { name: 'Explore project' })).toHaveAttribute(
    'href',
    '/am/projects/sarbet-heights',
  );
});

test('the launch countdown: the server’s count, then the browser’s clock', async ({ page, request }) => {
  const html = await (await request.get('/projects')).text();
  expect(html).toMatch(/<div class="cd"[^>]*><div><b>\d+<\/b><span>Days to launch<\/span>/);
  // Launch day (projects.launch_at): 20 Jan 2027 00:00 UTC; 79 days ahead of 2 Nov 2026 09:00, rounded up.
  await page.clock.install({ time: new Date('2026-11-02T09:00:00Z') });
  await open(page);
  await expect(page.locator('.pj-feat .cd b').first()).toHaveText('79');
});

test.describe('launch-list form', () => {
  test('the design’s check, then a launch_list lead with the areas and home types', async ({ page }) => {
    await open(page);
    const form = page.locator('#launch');
    await form.getByRole('button', { name: 'Join the launch list' }).click();
    await expect(form.locator('.err')).toHaveText('Add your name and a WhatsApp number or email.');
    await expect(form.getByLabel('Full name *')).toHaveClass('bad');
    await expect(form.getByLabel('WhatsApp or email *')).toHaveClass('bad');

    const email = `launch-${Date.now()}@example.com`;
    await form.getByLabel('Full name *').fill('Liya Haile');
    await form.getByLabel('WhatsApp or email *').fill(email);
    const areas = form.getByRole('group', { name: 'Areas you like' });
    await areas.getByRole('button', { name: 'Summit' }).click();
    await areas.getByRole('button', { name: 'CMC' }).click();
    await form.getByRole('group', { name: 'Home types' }).getByRole('button', { name: 'Apartment' }).click();
    const { status, body } = await submitAndRead(page, () =>
      form.getByRole('button', { name: 'Join the launch list' }).click(),
    );
    expect(status).toBe(201);
    const done = form.getByRole('status');
    await expect(done.getByRole('heading')).toHaveText('You are on the launch list.');
    await expect(done.locator('p')).toHaveText(
      `We will message you before the next launch in CMC, Summit. Reference ${body.reference}.`,
    );
    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'launch_list',
      name: 'Liya Haile',
      email,
      projectId: null,
      assignedTeamId: 'marketing-nurture',
      page: '/projects',
    });
    expect(row.formData).toMatchObject({ areas: ['CMC', 'Summit'], homeTypes: ['apartment'] });
  });

  test('a server error keeps the form and says why', async ({ page }) => {
    await open(page);
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
    );
    const form = page.locator('#launch');
    await form.getByLabel('Full name *').fill('Sara Bekele');
    await form.getByLabel('WhatsApp or email *').fill('0911 000 111');
    await form.getByRole('button', { name: 'Join the launch list' }).click();
    await expect(form.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
    await expect(form.getByLabel('Full name *')).toHaveValue('Sara Bekele');
  });
});
