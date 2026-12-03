// Properties (src/app/(site)/[locale]/properties/page.tsx, Properties.dc.html): the URL ⇄ filter round trip (server
// render, history, menu links), More filters, sort and views (map pins ⇄ cards), saved homes, compare, the quick
// view (floor plans, modes), the empty state, and every form, each checked through the API response and the row it
// stores in the dev database.
import { and, eq } from 'drizzle-orm';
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
    ['header.hdr .menu-btn', '.cat-tabs button', '.fbar select', '#results .cimg-btn', '#request .btn-gold'].every(
      (s) => {
        const el = document.querySelector(s);
        return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
      },
    ),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = '/properties') {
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
const unitTypeId = async (projectId: string, label: string) => {
  const [row] = await conn.db
    .select({ id: t.unitTypes.id })
    .from(t.unitTypes)
    .where(and(eq(t.unitTypes.projectId, projectId), eq(t.unitTypes.label, label)));
  return row!.id;
};

const query = (page: Page) => new URL(page.url()).search;
const cards = (page: Page) => page.locator('#results article.card');
const cardIds = (page: Page) => cards(page).locator('.cbody > span.t-muted');
const card = (page: Page, id: string) => cards(page).filter({ hasText: id });
const summary = (page: Page) => page.locator('#results h2');

test.describe('filters live in the URL', () => {
  test('a menu URL renders its state on the server, with no other filters', async ({ page, request }) => {
    // The HTML itself (before any script runs) has the filtered results.
    const html = await (await request.get('/properties?type=villa')).text();
    expect(html).toContain('3 homes match · Villas');
    expect(html).toMatch(/<button[^>]*aria-selected="true"[^>]*class="cat on"[^>]*>.*?Villas/);

    await open(page, '/properties?type=villa');
    await expect(summary(page)).toHaveText('3 homes match · Villas');
    await expect(page.getByRole('tab', { name: /^Villas/ })).toHaveAttribute('aria-selected', 'true');
    await expect(cardIds(page)).toHaveText([
      'Lebu, Addis Ababa · GS-P-0701',
      'CMC, Addis Ababa · GS-P-0302',
      'CMC, Addis Ababa · GS-P-0301',
    ]);
    await expect(page.locator('.fchips .fchip')).toHaveText(['Villas']);
    await expect(page.locator('#request .ctxbox')).toHaveText('Your current search: Villas · 3 listed matches');
  });

  test('every change writes the URL; back and forward restore it', async ({ page }) => {
    await open(page);
    await expect(summary(page)).toHaveText('17 homes match');
    await expect(page.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cat-tabs .n')).toHaveText(['17', '7', '3', '2', '1', '1', '2', '1']);

    await page.getByRole('tab', { name: /^Apartments/ }).click();
    await expect.poll(() => query(page)).toBe('?type=apartment');
    await expect(summary(page)).toHaveText('7 homes match · Apartments');

    await page.locator('.fbar').getByLabel('Location').selectOption({ label: 'Bole' });
    await expect.poll(() => query(page)).toBe('?type=apartment&area=bole');
    await page.locator('.fbar').getByRole('group', { name: 'Bedrooms' }).getByRole('button', { name: '3+' }).click();
    await expect.poll(() => query(page)).toBe('?type=apartment&area=bole&beds=3');
    await expect(cardIds(page)).toHaveText(['Bole, Addis Ababa · GS-P-0142', 'Bole, Addis Ababa · GS-P-0150']);
    await expect(page.locator('.fchips .fchip')).toHaveText(['Apartments', 'Bole', '3+ beds']);
    // The tabs count with the other filters: the Bole penthouse has 5 beds.
    await expect(page.locator('.cat-tabs .n')).toHaveText(['3', '2', '0', '0', '1', '0', '0', '0']);

    await page.locator('.fbar').getByLabel('Sort').selectOption({ label: 'Price: high to low' });
    await expect.poll(() => query(page)).toBe('?type=apartment&area=bole&beds=3&sort=price-desc');
    await expect(cardIds(page).first()).toHaveText('Bole, Addis Ababa · GS-P-0150');

    // Back: the sort, then the bedrooms, then the area go away again; forward brings the bedrooms back.
    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('?type=apartment&area=bole&beds=3');
    await expect(cardIds(page).first()).toHaveText('Bole, Addis Ababa · GS-P-0142');
    await page.evaluate(() => history.back());
    await expect.poll(() => query(page)).toBe('?type=apartment&area=bole');
    await expect(summary(page)).toHaveText('3 homes match · Apartments');
    await expect(page.locator('.fbar').getByLabel('Location')).toHaveValue('bole');
    await page.evaluate(() => history.back());
    await expect(summary(page)).toHaveText('7 homes match · Apartments');
    await page.evaluate(() => history.forward());
    await expect(summary(page)).toHaveText('3 homes match · Apartments');

    // A shared link reloads in the same state.
    await page.reload();
    await hydrated(page);
    await expect(summary(page)).toHaveText('3 homes match · Apartments');
    await expect(page.locator('.fchips .fchip')).toHaveText(['Apartments', 'Bole']);

    // A chip's × removes its filter; "Clear all" removes the rest (sort and view stay).
    await page.getByRole('button', { name: 'Remove filter Bole' }).click();
    await expect.poll(() => query(page)).toBe('?type=apartment');
    await page.locator('.fbar').getByRole('button', { name: 'Map' }).click();
    await page.locator('.fchips').getByRole('button', { name: 'Clear all' }).click();
    await expect.poll(() => query(page)).toBe('?view=map');
    await expect(summary(page)).toHaveText('17 homes match');
  });

  test('the search box filters as you type and keeps its text in the URL', async ({ page }) => {
    await open(page);
    const box = page.getByRole('searchbox', { name: 'Search by area, project or listing ID' });
    await box.fill('sarbet');
    await expect(summary(page)).toHaveText('3 homes match');
    await expect.poll(() => query(page)).toBe('?q=sarbet');
    await expect(page.locator('.fchips .fchip')).toHaveText(['“sarbet”']);
    await box.fill('GS-P-0142');
    await expect(cardIds(page)).toHaveText(['Bole, Addis Ababa · GS-P-0142']);
    await expect.poll(() => query(page)).toBe('?q=GS-P-0142');
    await page.reload();
    await hydrated(page);
    await expect(box).toHaveValue('GS-P-0142');
    await page.getByRole('button', { name: 'Remove filter “GS-P-0142”' }).click();
    await expect(box).toHaveValue('');
    await expect.poll(() => query(page)).toBe('');
  });

  test('a menu link resets the other filters and applies its own', async ({ page }) => {
    await open(page, '/properties?area=bole&beds=3');
    await expect(summary(page)).toHaveText('3 homes match');
    const nav = page.locator('header.hdr .nav > div.nv').first();
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Villas' }).click();
    await expect.poll(() => query(page)).toBe('?type=villa');
    await expect(summary(page)).toHaveText('3 homes match · Villas');
    await expect(page.locator('.fchips .fchip')).toHaveText(['Villas']);
    await expect(page.locator('.fbar').getByLabel('Location')).toHaveValue('');
  });

  test("Home's search console query", async ({ page }) => {
    await open(page, '/properties?area=old-airport&beds=3&min=10&max=20&purpose=investment');
    await expect(cardIds(page)).toHaveText(['Old Airport, Addis Ababa · GS-P-0801']);
    await expect(page.locator('.fchips .fchip')).toHaveText(['Old Airport', 'ETB 10M – 20M', '3+ beds']);
    // A budget the selects don't offer is still shown.
    await open(page, '/properties?min=40&purpose=commercial');
    await expect(page.locator('.fbar').getByLabel('Minimum price')).toHaveValue('40');
    await expect(cardIds(page)).toHaveText(['Kazanchis, Addis Ababa · GS-P-0501']);
    await expect(page.locator('.fchips .fchip')).toHaveText(['From ETB 40M', 'Commercial']);
  });
});

test('More filters: bathrooms, size, completion, buying options, amenities', async ({ page }) => {
  await open(page);
  const more = page.locator('.fbar').getByRole('button', { name: 'More filters' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator('.fbar .more');
  await panel.getByRole('button', { name: 'Include sold' }).click();
  await expect(summary(page)).toHaveText('18 homes match');
  await panel.getByRole('button', { name: 'Off-plan' }).click();
  await panel.getByRole('button', { name: 'Pool' }).click();
  await panel.getByRole('group', { name: 'Bathrooms' }).getByRole('button', { name: '4+' }).click();
  await panel.getByLabel('Minimum size').selectOption({ label: '250 m²+' });
  await expect.poll(() => query(page)).toBe('?baths=4&size=250&completion=off-plan&amenities=pool&sold=1');
  await expect(more.locator('.dotc')).toHaveText('5');
  await expect(cardIds(page)).toHaveText(['Lebu, Addis Ababa · GS-P-0701', 'Bole, Addis Ababa · GS-P-0151']);
  await panel.getByRole('button', { name: 'Show 2 results' }).click();
  await expect(page.locator('.fbar .more')).toHaveCount(0);

  await more.click();
  await page.locator('.fbar .more').getByRole('button', { name: 'Clear all' }).click();
  await expect.poll(() => query(page)).toBe('');
  await expect(summary(page)).toHaveText('17 homes match');
});

test('grid, list and map; "Show more homes"; the map pins follow the cards', async ({ page }) => {
  await open(page);
  await expect(cards(page)).toHaveCount(9);
  await expect(page.getByText('Showing 9 of 17')).toBeVisible();
  await page.getByRole('button', { name: 'Show more homes' }).click();
  await expect(cards(page)).toHaveCount(15);
  await page.getByRole('button', { name: 'Show more homes' }).click();
  await expect(cards(page)).toHaveCount(17);
  await expect(page.getByRole('button', { name: 'Show more homes' })).toHaveCount(0);

  await page.locator('.fbar').getByRole('button', { name: 'List' }).click();
  await expect.poll(() => query(page)).toBe('?view=list');
  // As in the design, the view keeps how many homes are shown.
  await expect(page.locator('#results .res-list > article.card')).toHaveCount(17);

  await page.locator('.fbar').getByRole('button', { name: 'Map' }).click();
  await expect.poll(() => query(page)).toBe('?view=map');
  const pins = page.locator('#results .mapbox .ppin');
  // The street map's pins appear once MapLibre has loaded (src/components/site/street-map.tsx).
  await expect(pins).toHaveCount(17, { timeout: 60_000 });
  // Reserved homes have amber pins; sold homes have none.
  await expect(page.locator('#results .ppin.rs')).toHaveText(['31.8M', '48.0M']);
  const penthouse = card(page, 'GS-P-0151');
  await penthouse.hover();
  await expect(penthouse).toHaveClass('card hl');
  await expect(page.locator('#results .ppin.on')).toHaveAccessibleName('Penthouse at Bole Sky Penthouse, ETB 58.5M');
  // Pins of nearby places can overlap at the city's zoom: the pointer events go to the pin itself.
  await page.locator('#results .ppin', { hasText: '19.6M' }).dispatchEvent('mouseover');
  await expect(card(page, 'GS-P-0801')).toHaveClass('card hl');
  await page.locator('#results .ppin', { hasText: '19.6M' }).dispatchEvent('click');
  await expect(page.getByRole('dialog', { name: '3 bed apartment at Old Airport Residences' })).toBeVisible();
});

test('saved homes persist in this browser; "Saved" shows only them', async ({ page }) => {
  await open(page);
  const heart = card(page, 'GS-P-0302').getByRole('button', { name: 'Save 5 bed villa at CMC Garden Villas' });
  await heart.click();
  await expect(card(page, 'GS-P-0302').locator('.heart')).toHaveAttribute('aria-pressed', 'true');
  const savedButton = page.locator('.fbar').getByRole('button', { name: 'Saved · 1' });
  await expect(savedButton).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('gs-fav-props'))).toBe('{"GS-P-0302":true}');

  await page.reload();
  await hydrated(page);
  await expect(card(page, 'GS-P-0302').locator('.heart')).toHaveClass('heart on');
  await savedButton.click();
  await expect(cardIds(page)).toHaveText(['CMC, Addis Ababa · GS-P-0302']);
  await expect(page.locator('.fchips .fchip')).toHaveText(['Saved homes']);
  await page.getByRole('button', { name: 'Remove filter Saved homes' }).click();
  await expect(summary(page)).toHaveText('17 homes match');
});

test('compare: up to three homes, the table with ★ on the best values', async ({ page }) => {
  await open(page);
  for (const id of ['GS-P-0701', 'GS-P-0151']) await card(page, id).locator('.cmpk').click();
  const tray = page.getByRole('region', { name: 'Homes to compare' });
  await expect(tray).toContainText('2 of 3');
  await card(page, 'GS-P-0207').locator('.cmpk').click();
  await card(page, 'GS-P-0142').locator('.cmpk').click(); // a fourth is not added
  await expect(tray).toContainText('3 of 3');
  await expect(card(page, 'GS-P-0142').locator('.cmpk')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.fbar').getByRole('button', { name: 'Compare · 3' })).toHaveClass('fbtn hide-m on');

  await tray.getByRole('button', { name: 'Compare now' }).click();
  const table = page.getByRole('dialog', { name: 'Compare homes' });
  await expect(table.locator('.trow .k')).toHaveText([
    'Price',
    'Price per m²',
    'Monthly',
    'Type',
    'Bedrooms',
    'Bathrooms',
    'Size',
    'Location',
    'Completion',
    'Payment plan',
    'Amenities',
  ]);
  await expect(table.locator('.trow .best')).toHaveText([
    'ETB 12.9M',
    'ETB 115K',
    '5 bed',
    '5 bed',
    '5',
    '5',
    '380 m²',
    'Parking, Lift, Backup power, Pool, Gym, Security, Terrace',
  ]);
  await expect(table.getByRole('button', { name: 'Close' }).last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(table).toHaveCount(0);
  await tray.getByRole('button', { name: 'Clear comparison' }).click();
  await expect(tray).toHaveCount(0);
});

test('quick view: gallery, facts, every unit type’s floor plan, modes by status', async ({ page }) => {
  await open(page);
  const opener = card(page, 'GS-P-0142').locator('.cimg-btn');
  await opener.click();
  const qv = page.getByRole('dialog', { name: '3 bed apartment at Bole Sky Residences' });
  await expect(qv.locator('.qv-top .mini')).toHaveText('Properties/Apartments/Bole Sky Residences');
  await expect(qv.locator('.kf .v')).toHaveText(['3 bed', '2', '168 m²', 'Ready to move', 'Available', 'Verified']);
  await expect(qv.locator('.qv-side .qv-th')).toHaveCount(4);
  await qv.getByRole('button', { name: 'Show photo 3' }).click();
  await expect(qv.locator('.qv-main img')).toHaveAttribute('alt', '3 bed apartment — photo 3');

  // The four unit types of Bole Sky Residences (not its shops), the listing's own selected.
  const tabs = qv.getByRole('tab');
  await expect(tabs).toHaveText(['2 bed', '3 bed', '4 bed duplex', 'Penthouse']);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(qv.locator('.panel .mini').first()).toHaveText('4 unit types in this project');
  await tabs.nth(2).click();
  await expect(qv.locator('section.panel strong')).toHaveText(['4 bed duplex', '236 m²', 'ETB 31.8M']);
  await expect(qv.locator('.plan .room .n')).toHaveText([
    'Double-height living',
    'Kitchen',
    'Master suite',
    'Bedroom 2',
    'Bedroom 3',
    'Bath',
    'Study',
    'Bedroom 4',
  ]);
  await expect(qv.locator('.seg2 button')).toHaveText(['Request info', 'Book viewing', 'Brochure', 'Payment plan']);
  await qv.getByRole('button', { name: 'Enquire about this plan' }).click();
  await expect(qv.locator('.seg2 button.on')).toHaveText('Payment plan');
  await expect(qv.locator('aside .ctxbox')).toHaveText(
    'Attached: GS-P-0142 · 3 bed apartment · plan 4 bed duplex · ETB 31.8MYour search: All homes, all areas',
  );
  await expect(qv.getByRole('link', { name: 'Open the full property page →' })).toHaveAttribute(
    'href',
    '/properties/GS-P-0142',
  );
  await page.keyboard.press('Escape');
  await expect(qv).toHaveCount(0);
  await expect(opener).toBeFocused();

  // A villa: its own floors.
  await card(page, 'GS-P-0701').locator('.cimg-btn').click();
  const villa = page.getByRole('dialog', { name: '5 bed villa at Lebu Hillside Villas' });
  await expect(villa.getByRole('tab')).toHaveText(['Ground floor', 'First floor']);
  await expect(villa.locator('.panel .mini').first()).toHaveText('Switch between floors');
  await expect(villa.locator('section.panel strong')).toHaveText(['Ground floor', '216 m²', 'ETB 54.0M']);
  await villa.getByRole('button', { name: 'Close' }).last().click();

  // Reserved: request info, brochure and the waitlist only.
  await card(page, 'GS-P-0150').getByRole('button', { name: 'Join waitlist' }).click();
  const reserved = page.getByRole('dialog', { name: '4 bed duplex at Bole Sky Residences' });
  await expect(reserved.locator('.seg2 button')).toHaveText(['Request info', 'Brochure', 'Waitlist']);
  await expect(reserved.locator('.seg2 button.on')).toHaveText('Waitlist');
  await expect(reserved.locator('aside .btn-gold')).toHaveText('Join the waitlist');
});

test('cards: status from the units, "View details" opens the listing page', async ({ page }) => {
  await open(page, '/properties?sold=1&type=apartment&area=ayat');
  await expect(cards(page).locator('.cimg > .st')).toHaveText(['Available', 'Sold']);
  await expect(card(page, 'GS-P-0401').locator('.rule .btn-gold')).toHaveText('Similar homes');
  await expect(card(page, 'GS-P-0401').locator('.mini')).toHaveText('Sold');
  await expect(card(page, 'GS-P-0402').getByRole('link', { name: 'View details' })).toHaveAttribute(
    'href',
    '/properties/GS-P-0402',
  );
  await open(page, '/am/properties');
  await expect(card(page, 'GS-P-0142').getByRole('link', { name: 'View details' })).toHaveAttribute(
    'href',
    '/am/properties/GS-P-0142',
  );
});

test('the empty state offers to send the search', async ({ page }) => {
  await open(page);
  await page.getByRole('searchbox').fill('Gondar');
  await expect(summary(page)).toHaveText('0 homes match');
  const empty = page.locator('#results .empty');
  await expect(empty.getByRole('heading')).toHaveText('No listed homes match all of that — yet.');
  await empty.getByRole('button', { name: 'Send me matches' }).click();
  await expect(page.getByRole('dialog', { name: 'Save this search' }).locator('.ctxbox')).toHaveText(
    'Search: “Gondar”0 homes match today',
  );
  await page.keyboard.press('Escape');
  await empty.getByRole('button', { name: 'Clear filters' }).click();
  await expect(summary(page)).toHaveText('17 homes match');
});

test.describe('forms', () => {
  test('quick view: request info with the plan, the filters and the compared homes', async ({ page }) => {
    await open(page, '/properties?type=apartment');
    for (const id of ['GS-P-0143', 'GS-P-0207']) await card(page, id).locator('.cmpk').click();
    await card(page, 'GS-P-0142').getByRole('button', { name: 'Enquire' }).click();
    const qv = page.getByRole('dialog', { name: '3 bed apartment at Bole Sky Residences' });
    const submit = qv.locator('aside .btn-gold');
    await expect(submit).toHaveText('Send enquiry');
    await submit.click();
    await expect(qv.locator('aside .err')).toHaveText('Add your name and a reachable number.');
    await expect(qv.getByLabel('Full name')).toHaveClass('bad');
    await expect(qv.getByLabel('Full name')).toBeFocused();

    const name = `Abel E2E ${Date.now()}`;
    await qv.getByLabel('Full name').fill(name);
    await qv.getByLabel('Phone / WhatsApp').fill('0911 556 677');
    const { status, body } = await submitAndRead(page, () => submit.click());
    expect(status).toBe(201);
    expect(body.reference).toMatch(/^GS-\d{6}$/);
    const done = qv.getByRole('status');
    await expect(done.locator('strong.disp')).toHaveText('Enquiry received');
    await expect(done.locator('strong.t-gold')).toHaveText(body.reference!);

    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'request_info',
      name,
      phoneE164: '+251911556677',
      listingId: 'GS-P-0142',
      projectId: 'bole',
      unitTypeId: await unitTypeId('bole', '3 bed'),
      floorPlanId: 'b3',
      filtersAtSubmit: { type: 'apartment', summary: 'Apartments' },
      comparedListingIds: ['GS-P-0143', 'GS-P-0207'],
      assignedTeamId: 'bole-sky',
    });
    expect(row.page).toBe('/properties?type=apartment');

    // The next request starts again, the name and number already filled in.
    await done.getByRole('button', { name: 'Send another request' }).click();
    await expect(qv.getByLabel('Full name')).toHaveValue(name);
  });

  test('quick view: book a viewing on a chosen day', async ({ page }) => {
    await open(page);
    await card(page, 'GS-P-0207').locator('.cimg-btn').click();
    const qv = page.getByRole('dialog', { name: '2 bed apartment at Sarbet Heights' });
    await qv.getByRole('button', { name: 'Book viewing' }).click();
    const days = qv.locator('.days .day');
    await expect(days).toHaveCount(6);
    await expect(days.nth(1)).toHaveClass('day on'); // tomorrow
    await days.nth(2).click();
    const iso = await page.evaluate(() =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() + 2 * 86_400_000)),
    );
    const label = (await days.nth(2).innerText()).replace(/\s+/, ' ');
    await qv.getByLabel('Full name').fill('Meron Tadesse');
    await qv.getByLabel('Phone / WhatsApp').fill('0911 667 788');
    const { status, body } = await submitAndRead(page, () =>
      qv.getByRole('button', { name: 'Request viewing' }).click(),
    );
    expect(status).toBe(201);
    await expect(qv.getByRole('status')).toContainText(`We will confirm ${label} on WhatsApp.`);
    const row = await lead(body.reference!);
    expect(row).toMatchObject({ captureForm: 'book_viewing', listingId: 'GS-P-0207', assignedTeamId: 'sarbet' });
    expect(row.formData).toMatchObject({ date: iso, unitType: '2 bed' });
  });

  test('quick view: brochure and payment plan', async ({ page }) => {
    await open(page);
    await card(page, 'GS-P-0143').locator('.cimg-btn').click();
    const qv = page.getByRole('dialog', { name: '2 bed apartment at Bole Sky Residences' });
    await qv.getByRole('button', { name: 'Brochure' }).click();
    await qv.getByLabel('Full name').fill('Lulit Haile');
    await qv.getByLabel('Phone / WhatsApp').fill('0911 778 899');
    const brochure = await submitAndRead(page, () => qv.getByRole('button', { name: 'Send me the brochure' }).click());
    expect(brochure.status).toBe(201);
    await expect(qv.getByRole('status').locator('strong.disp')).toHaveText('Brochure on its way');
    expect(await lead(brochure.body.reference!)).toMatchObject({ captureForm: 'brochure', listingId: 'GS-P-0143' });

    await qv.getByRole('tab', { name: 'Penthouse' }).click();
    await qv.getByRole('button', { name: 'Enquire about this plan' }).click();
    await expect(qv.locator('aside .btn-gold')).toHaveText('Send me this payment plan');
    const plan = await submitAndRead(page, () => qv.locator('aside .btn-gold').click());
    expect(plan.status).toBe(201);
    await expect(qv.getByRole('status').locator('strong.disp')).toHaveText('Payment plan on its way');
    const row = await lead(plan.body.reference!);
    expect(row).toMatchObject({
      captureForm: 'payment_plan',
      listingId: 'GS-P-0143',
      unitTypeId: await unitTypeId('bole', 'Penthouse'),
      floorPlanId: 'ph',
    });
    expect(row.formData).toMatchObject({ currency: 'ETB', unitType: 'Penthouse' });
  });

  test('quick view: the waitlist for a reserved home', async ({ page }) => {
    await open(page);
    await card(page, 'GS-P-0150').getByRole('button', { name: 'Join waitlist' }).click();
    const qv = page.getByRole('dialog', { name: '4 bed duplex at Bole Sky Residences' });
    await qv.getByLabel('Full name').fill('Dagim Alemu');
    await qv.getByLabel('Phone / WhatsApp').fill('0911 889 900');
    const { status, body } = await submitAndRead(page, () =>
      qv.getByRole('button', { name: 'Join the waitlist' }).click(),
    );
    expect(status).toBe(201);
    await expect(qv.getByRole('status').locator('strong.disp')).toHaveText('You are on the waitlist');
    expect(await lead(body.reference!)).toMatchObject({
      captureForm: 'waitlist',
      listingId: 'GS-P-0150',
      unitTypeId: await unitTypeId('bole', '4 bed duplex'),
    });
  });

  test('save search: validates, then a saved search with the filters and frequency', async ({ page }) => {
    await open(page, '/properties?type=villa&area=cmc');
    await page.locator('.fbar').getByRole('button', { name: 'Save search' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this search' });
    await expect(dialog.locator('.ctxbox')).toHaveText('Search: Villas · CMC2 homes match today');
    const input = dialog.getByLabel('WhatsApp number or email *');
    await input.fill('abc');
    await dialog.getByRole('button', { name: 'Save search & notify me' }).click();
    await expect(dialog.locator('.err')).toHaveText('Enter a WhatsApp number or email.');
    await expect(input).toHaveClass('bad');

    const email = `search-${Date.now()}@example.com`;
    await input.fill(email);
    await dialog.getByRole('button', { name: 'Daily' }).click();
    const { status, body } = await submitAndRead(page, () =>
      dialog.getByRole('button', { name: 'Save search & notify me' }).click(),
    );
    expect(status).toBe(201);
    await expect(dialog.getByRole('status')).toContainText(
      'We will message you when a new home matches “Villas · CMC”.',
    );
    expect(await lead(body.reference!)).toMatchObject({ captureForm: 'save_search', email });
    const [saved] = await conn.db.select().from(t.savedSearches).where(eq(t.savedSearches.leadId, body.reference!));
    expect(saved).toMatchObject({
      contact: email,
      channel: 'email',
      frequency: 'daily',
      filters: { type: 'villa', area: 'cmc', summary: 'Villas · CMC' },
    });
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('brief: the design’s check, then a brief with the message and the search', async ({ page }) => {
    await open(page, '/properties?beds=3');
    const brief = page.locator('#request');
    await brief.getByRole('button', { name: 'Send my brief' }).click();
    await expect(brief.locator('.err')).toHaveText('Add your name and WhatsApp number so we can send your shortlist.');
    await expect(brief.getByLabel('Full name *')).toHaveClass('bad');

    const name = `Saron E2E ${Date.now()}`;
    await brief.getByLabel('Full name *').fill(name);
    await brief.getByLabel('WhatsApp *').fill('0911 990 011');
    await brief.getByLabel('What are you looking for?').fill('3 bed in CMC with parking for two cars');
    const { status, body } = await submitAndRead(page, () =>
      brief.getByRole('button', { name: 'Send my brief' }).click(),
    );
    expect(status).toBe(201);
    const done = brief.getByRole('status');
    await expect(done.getByRole('heading')).toHaveText('Brief received.');
    await expect(done.locator('strong.t-gold')).toHaveText(body.reference!);
    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'brief',
      name,
      filtersAtSubmit: { beds: '3', summary: '3+ beds' },
    });
    expect(row.formData).toMatchObject({ message: '3 bed in CMC with parking for two cars' });
  });

  test('a server error keeps the form and says why', async ({ page }) => {
    await open(page);
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
    );
    const brief = page.locator('#request');
    await brief.getByLabel('Full name *').fill('Sara Bekele');
    await brief.getByLabel('WhatsApp *').fill('0911 000 111');
    await brief.getByRole('button', { name: 'Send my brief' }).click();
    await expect(brief.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
    await expect(brief.getByLabel('Full name *')).toHaveValue('Sara Bekele');
  });
});
