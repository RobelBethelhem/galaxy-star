// Property detail (src/app/(site)/[locale]/properties/[id]/page.tsx, Property.dc.html): canonical URLs and 404s, the
// server-rendered listing, the unit-type picker and floor-plan tabs (one shared choice; a villa's floors), the gallery,
// saved homes, the `#enquire` anchors, the related cards, and every enquiry mode, each checked through the API response
// and the lead row it stores in the dev database.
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

const PAGE = '/properties/GS-P-0142';

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    [
      'header.hdr .menu-btn',
      '.unit',
      '.ptab',
      '.gal-thumbs .thumb',
      '#enquire .btn-gold',
      'button[aria-label="Save to favourites"]',
    ].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = PAGE) {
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

const picker = (page: Page) => page.locator('section[aria-labelledby="units-h"]');
const plans = (page: Page) => page.locator('section[aria-labelledby="fp-h"]');
const facts = (page: Page) => page.locator('main .kf');
const fact = (page: Page, key: string) => facts(page).filter({ hasText: key }).locator('.v');
const mainPrice = (page: Page) => page.locator('main .price');
const enquiry = (page: Page) => page.locator('#enquire .glowb');

test.describe('URLs', () => {
  test('the ID is case-insensitive: other spellings redirect to the canonical URL', async ({ request }) => {
    for (const [path, location] of [
      ['/properties/gs-p-0142', '/properties/GS-P-0142'],
      ['/properties/Gs-P-0142', '/properties/GS-P-0142'],
      ['/am/properties/gs-p-0142', '/am/properties/GS-P-0142'],
    ]) {
      const res = await request.get(path!, { maxRedirects: 0 });
      expect(res.status(), path).toBe(308);
      expect(new URL(res.headers().location!, 'http://x').pathname, path).toBe(location);
    }
  });

  test('unknown listings are 404s', async ({ request }) => {
    for (const path of ['/properties/GS-P-9999', '/properties/not-a-listing', '/am/properties/GS-P-0000']) {
      expect((await request.get(path)).status(), path).toBe(404);
    }
  });

  test('the HTML already has the listing, its own unit type and its metadata', async ({ request }) => {
    const html = await (await request.get(PAGE)).text();
    // The title Website listings previews (CrmListings `.serp2`: "{unit} in {area} · ETB {price}"), src/lib/site/listing-seo.ts.
    expect(html).toContain('<title>3 bed apartment in Bole · ETB 21.4M · Galaxy Star Real Estate</title>');
    expect(html).toContain('Corner home on floor 12 of Tower B');
    expect(html).toMatch(/<h1[^>]*>Bole Sky Residences<\/h1>/);
    expect(html).toContain('ETB 21,400,000');
    expect(html).toContain('or ETB 624,167 / month on the 24-month plan');
    expect(html).toContain('12 of 18');
    expect(html).toMatch(/class="unit on"[^>]*>.*?3 bed/);
  });
});

test.describe('the listing', () => {
  test('shows GS-P-0142 as the design does', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveText(
      'Home/Properties/Bole/Bole Sky Residences',
    );
    await expect(page.locator('main .kicker')).toHaveText('Bole · Apartment · Tower B');
    await expect(page.locator('.gal-main .st')).toHaveText(['Available', 'Ready to move']);
    await expect(facts(page).locator('.k')).toHaveText(['Bedrooms', 'Bathrooms', 'Size', 'Floor', 'Parking', 'Title']);
    await expect(facts(page).locator('.v')).toHaveText(['3', '2', '168 m²', '12 of 18', '1 space', 'Verified']);
    await expect(page.locator('main .t-muted').filter({ hasText: 'Addis Ababa' })).toHaveText(
      'Bole, near Edna Mall · Addis Ababa',
    );
    await expect(picker(page).locator('.unit')).toHaveText([
      /^2 bed128 m² · ETB 16\.2MAvailable$/,
      /^3 bed168 m² · ETB 21\.4MAvailable$/,
      /^4 bed duplex236 m² · ETB 31\.8MReserved$/,
      /^Penthouse296 m² · ETB 58\.5MAvailable$/,
    ]);
    await expect(page.locator('.amen')).toHaveCount(8);
    // The nearby places under the street map; the property's label on it once the map has loaded (in view).
    await expect(page.locator('[data-qa-extra="nearby"] .poi')).toHaveText([
      'Bole Intl. Airport · ~10 min',
      'Edna Mall · ~5 min',
      'Meskel Square · ~15 min',
      'International schools',
    ]);
    await page.locator('section[aria-labelledby="loc-h"]').scrollIntoViewIfNeeded();
    await expect(page.locator('.map .poi')).toHaveText(['Bole Sky Residences'], { timeout: 60_000 });
    await expect(page.locator('.chk strong')).toHaveText([
      'Title deed verified',
      'Building permit & approved plans',
      'Occupancy & utilities connected',
      'Your contract review',
    ]);
  });

  test('the related cards link to their listings (a reserved one to the waitlist)', async ({ page }) => {
    await open(page);
    const cards = page.locator('section.sec.alt article.card');
    await expect(cards.locator('strong.disp')).toHaveText([
      'Bole Sky Penthouse',
      'Sarbet Heights',
      'CMC Garden Villas',
    ]);
    await expect(cards.locator('.mini')).toHaveText([
      '5 bed · 296 m² · Off-plan Q1 2027',
      '2 bed · 112 m² · Off-plan Q3 2027',
      '4 bed · 320 m² · Ready to move',
    ]);
    await expect(cards.locator('a.lnk')).toHaveText(['View details →', 'View details →', 'Join the waitlist →']);
    expect(await cards.locator('a.lnk').evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual([
      '/properties/GS-P-0151',
      '/properties/GS-P-0207',
      '/#contact',
    ]);
    await expect(page.getByRole('link', { name: 'See all in Bole →' })).toHaveAttribute(
      'href',
      '/properties?area=bole',
    );
    await cards.first().getByRole('link', { name: 'View details →' }).click();
    await expect(page).toHaveURL(/\/properties\/GS-P-0151$/);
    await expect(page.locator('h1')).toHaveText('Bole Sky Penthouse');
    await expect(picker(page).locator('.unit.on')).toContainText('Penthouse');
  });

  test('Amharic: the chrome in Amharic, links within /am', async ({ page }) => {
    await open(page, '/am/properties/GS-P-0142');
    await expect(page.locator('html')).toHaveAttribute('lang', 'am');
    await expect(page.locator('header.hdr .nav.am')).toBeAttached();
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' }).locator('a');
    expect(await crumbs.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual([
      '/am',
      '/am/properties',
      '/am/properties?area=bole',
    ]);
    await expect(page.locator('section.sec.alt a.lnk').nth(1)).toHaveAttribute('href', '/am/properties/GS-P-0151');
  });
});

test.describe('unit types and floor plans', () => {
  test('the picker updates the price, the facts, the plan and the enquiry panel', async ({ page }) => {
    await open(page);
    await picker(page).locator('.unit', { hasText: '2 bed' }).click();
    await expect(picker(page).locator('.unit.on')).toContainText('2 bed');
    await expect(mainPrice(page)).toHaveText('ETB 16,200,000');
    await expect(page.locator('main .t-muted').filter({ hasText: '/ month' })).toHaveText(
      'or ETB 472,500 / month on the 24-month plan',
    );
    await expect(facts(page).locator('.v')).toHaveText(['2', '2', '128 m²', '8 of 18', '1 space', 'Verified']);
    await expect(plans(page).locator('h2')).toHaveText('Floor plans · 2 bed');
    await expect(plans(page).getByRole('tab', { name: '2 bed · 128 m²' })).toHaveAttribute('aria-selected', 'true');
    await expect(plans(page).locator('.plan')).toHaveAttribute(
      'aria-label',
      'Indicative floor plan of the 2 bed unit, 128 square metres',
    );
    await expect(enquiry(page).locator('.price')).toHaveText('ETB 16,200,000');
    await expect(enquiry(page).locator('.mini').first()).toHaveText('2 bed');

    // A reserved type: a duplex spans two floors.
    await picker(page).locator('.unit', { hasText: '4 bed duplex' }).click();
    await expect(fact(page, 'Floor')).toHaveText('15–16 of 18');
    await expect(mainPrice(page)).toHaveText('ETB 31,800,000');
    await expect(plans(page).locator('.room .n').first()).toHaveText('Double-height living');
  });

  test('a floor-plan tab picks the same unit type, by keyboard too', async ({ page }) => {
    await open(page);
    await plans(page).getByRole('tab', { name: 'Penthouse · 296 m²' }).click();
    await expect(picker(page).locator('.unit.on')).toContainText('Penthouse');
    await expect(picker(page).locator('.unit', { hasText: 'Penthouse' })).toHaveAttribute('aria-pressed', 'true');
    await expect(mainPrice(page)).toHaveText('ETB 58,500,000');
    await expect(plans(page).locator('.room .n')).toContainText(['Grand living']);

    const tab = plans(page).getByRole('tab', { name: '3 bed · 168 m²' });
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(mainPrice(page)).toHaveText('ETB 21,400,000');
    const card = picker(page).locator('.unit', { hasText: '2 bed' });
    await card.focus();
    await page.keyboard.press('Space');
    await expect(mainPrice(page)).toHaveText('ETB 16,200,000');
  });

  test('a villa shows its floors as tabs, and a chosen floor goes with the enquiry', async ({ page }) => {
    await open(page, '/properties/GS-P-0302');
    await expect(picker(page).locator('.unit')).toHaveCount(2);
    await expect(plans(page).getByRole('tab')).toHaveText(['Ground floor · 216 m²', 'First floor · 136 m²']);
    await expect(fact(page, 'Parking')).toHaveText('Double garage');
    await expect(facts(page).filter({ hasText: 'Floor' })).toHaveCount(0); // villas have no floor number
    await plans(page)
      .getByRole('tab', { name: /^First floor/ })
      .click();
    await expect(plans(page).getByRole('tab', { name: /^First floor/ })).toHaveAttribute('aria-selected', 'true');
    await enquiry(page).getByLabel('Full name').fill('Dawit Bekele');
    await enquiry(page).getByLabel('Phone / WhatsApp').fill('0911 334 455');
    const { status, body } = await submitAndRead(page, () =>
      enquiry(page).getByRole('button', { name: 'Send enquiry' }).click(),
    );
    expect(status).toBe(201);
    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'request_info',
      listingId: 'GS-P-0302',
      projectId: 'cmcvilla',
      unitTypeId: await unitTypeId('cmcvilla', '5 bed villa'),
      floorPlanId: 'vf',
    });
  });
});

test.describe('gallery, saved homes and anchors', () => {
  test('a thumbnail shows its photo; a second click goes back to the first', async ({ page }) => {
    await open(page);
    const main = page.locator('.gal-main .gimg img');
    await expect(main).toHaveAttribute('alt', 'Tower exterior');
    const kitchen = page.getByRole('button', { name: 'Show photo: Kitchen' });
    await kitchen.click();
    await expect(kitchen).toHaveClass('thumb on');
    await expect(kitchen).toHaveAttribute('aria-pressed', 'true');
    await expect(main).toHaveAttribute('alt', 'Kitchen');
    await kitchen.click();
    await expect(main).toHaveAttribute('alt', 'Tower exterior');
    await expect(page.locator('.gal-main button').last()).toHaveText('All 5 photos');
  });

  test('the heart saves the home with the Properties page’s saved homes', async ({ page }) => {
    await open(page);
    const heart = page.getByRole('button', { name: 'Save to favourites' });
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gs-fav-props') ?? '{}'))).toEqual({
      'GS-P-0142': true,
    });
    await page.goto('/properties');
    await expect(
      page.getByRole('button', { name: 'Remove 3 bed apartment at Bole Sky Residences' }).first(),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('"Book a viewing" and the phone bar go to the enquiry panel', async ({ page }) => {
    await open(page);
    await expect(page.locator('header.hdr .btn-book')).toHaveAttribute('href', '#enquire');
    await page.locator('header.hdr .btn-book').click();
    await expect(page).toHaveURL(/#enquire$/);
    await expect(page.locator('#enquire')).toBeInViewport();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(PAGE);
    await hydrated(page);
    const bar = page.locator('.mbar');
    await expect(bar).toBeVisible();
    await expect(bar.locator('a')).toHaveText(['WhatsApp', 'Book viewing']);
    await bar.getByRole('link', { name: 'Book viewing' }).click();
    await expect(page.locator('#enquire .glowb')).toBeInViewport();
  });
});

test.describe('enquiry', () => {
  test('request info: the design’s checks, then a lead with the listing and its unit type', async ({ page }) => {
    await open(page);
    const panel = enquiry(page);
    const submit = panel.getByRole('button', { name: 'Send enquiry' });
    await submit.click();
    await expect(panel.locator('.err')).toHaveText('Add your name and a reachable number.');
    await expect(panel.getByLabel('Full name')).toHaveClass('bad');
    await expect(panel.getByLabel('Full name')).toBeFocused();
    await expect(panel.getByLabel('Phone / WhatsApp')).toHaveClass('bad');

    const name = `Abel E2E ${Date.now()}`;
    await panel.getByLabel('Full name').fill(name);
    await panel.getByLabel('Phone / WhatsApp').fill('0911 556 677');
    const { status, body } = await submitAndRead(page, () => submit.click());
    expect(status).toBe(201);
    expect(body.reference).toMatch(/^GS-\d{6}$/);
    const done = panel.getByRole('status');
    await expect(done.locator('strong.disp')).toHaveText('Enquiry received');
    await expect(done).toContainText(`Your advisor will contact you shortly. Reference ${body.reference}.`);

    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'request_info',
      name,
      phoneE164: '+251911556677',
      listingId: 'GS-P-0142',
      projectId: 'bole',
      unitTypeId: await unitTypeId('bole', '3 bed'),
      floorPlanId: null,
      assignedTeamId: 'bole-sky',
      page: PAGE,
    });

    // "Done" goes back to an empty form.
    await done.getByRole('button', { name: 'Done' }).click();
    await expect(panel.getByLabel('Full name')).toHaveValue('');
    await expect(panel.locator('.err')).toHaveCount(0);
  });

  test('book a viewing: a day and a time slot, with the chosen plan', async ({ page }) => {
    await open(page);
    await plans(page).getByRole('tab', { name: '4 bed duplex · 236 m²' }).click();
    const panel = enquiry(page);
    await panel.getByRole('button', { name: 'Book viewing' }).click();
    const days = panel.locator('.days .day');
    await expect(days).toHaveCount(6);
    await expect(days.nth(1)).toHaveClass('day on'); // tomorrow
    await expect(panel.locator('.slots .slotb')).toHaveText(['10:00', '11:30', '14:00', '15:30', '17:00']);
    await expect(panel.locator('.slots .slotb.on')).toHaveText('11:30');
    await days.nth(3).click();
    await panel.getByRole('button', { name: '15:30' }).click();
    const iso = await page.evaluate(() =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() + 3 * 86_400_000)),
    );
    const label = (await days.nth(3).innerText()).replace(/\s+/, ' ');
    await panel.getByLabel('Full name').fill('Meron Tadesse');
    await panel.getByLabel('Phone / WhatsApp').fill('0911 667 788');
    const { status, body } = await submitAndRead(page, () =>
      panel.getByRole('button', { name: 'Confirm viewing' }).click(),
    );
    expect(status).toBe(201);
    await expect(panel.getByRole('status').locator('strong.disp')).toHaveText('Viewing requested');
    await expect(panel.getByRole('status')).toContainText(`We will confirm ${label} at 15:30 on WhatsApp.`);
    const row = await lead(body.reference!);
    expect(row).toMatchObject({
      captureForm: 'book_viewing',
      listingId: 'GS-P-0142',
      unitTypeId: await unitTypeId('bole', '4 bed duplex'),
      floorPlanId: 'b4',
    });
    expect(row.formData).toMatchObject({ date: iso, time: '15:30', unitType: '4 bed duplex' });
  });

  test('brochure: the project’s brochure', async ({ page }) => {
    await open(page);
    const panel = enquiry(page);
    await panel.getByRole('button', { name: 'Brochure' }).click();
    await expect(panel.locator('strong').filter({ hasText: 'brochure' })).toHaveText('Bole Sky brochure · 2027');
    await panel.getByLabel('Full name').fill('Lulit Haile');
    await panel.getByLabel('Phone / WhatsApp').fill('0911 778 899');
    const { status, body } = await submitAndRead(page, () =>
      panel.getByRole('button', { name: 'Send me the brochure' }).click(),
    );
    expect(status).toBe(201);
    await expect(panel.getByRole('status')).toContainText(`Check WhatsApp for your PDF. Reference ${body.reference}.`);
    const row = await lead(body.reference!);
    expect(row).toMatchObject({ captureForm: 'brochure', listingId: 'GS-P-0142', projectId: 'bole' });
    expect(row.formData).toMatchObject({ unitType: '3 bed' });
  });

  test('a server error keeps the form and says why', async ({ page }) => {
    await open(page);
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
    );
    const panel = enquiry(page);
    await panel.getByLabel('Full name').fill('Hirut Alemayehu');
    await panel.getByLabel('Phone / WhatsApp').fill('0911 223 344');
    await panel.getByRole('button', { name: 'Send enquiry' }).click();
    await expect(panel.locator('.err')).toHaveText('Too many attempts. Please wait a minute and try again.');
    await expect(panel.getByLabel('Full name')).toHaveValue('Hirut Alemayehu');
  });
});
