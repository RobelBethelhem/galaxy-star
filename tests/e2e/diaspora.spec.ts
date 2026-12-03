// Diaspora (src/app/(site)/[locale]/diaspora/page.tsx, Diaspora.dc.html): the menu and hash links into its sections
// (#journey, #book), the journey's step tabs, the booker (the visitor's city preselected from the browser's time zone,
// another city's times, today's past slots, validation, a booking checked through the API response and the lead and
// meeting rows it stores for the Diaspora desk), the FAQ, the investment paths and the Amharic page.
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { DIASPORA_SECTIONS } from '../../scripts/seed-mappings';
import { bookingDays, type BookingRules } from '../../src/lib/site/diaspora-booking';
import * as t from '../../src/server/db/schema';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

// Reduced motion: no smooth scrolling in the way of the clicks. A visitor in London unless a test says otherwise.
test.use({ contextOptions: { reducedMotion: 'reduce' }, timezoneId: 'Europe/London' });

/** The desk's call rules as seeded (the page reads them from page_sections). */
const RULES = DIASPORA_SECTIONS.find((s) => s.key === 'book')!.content as unknown as BookingRules;
/** Monday 2 Nov 2026, 12:00 in Addis Ababa: the QA runner's frozen clock, the design's days. */
const DESIGN_NOW = new Date('2026-11-02T09:00:00Z');

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['header.hdr .menu-btn', '#journey [role="tab"]', '#book select', '#book .chipb', '.faq button'].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = '/diaspora') {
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

const booker = (page: Page) => page.locator('#book .glowb');
const slotTimes = (page: Page) => booker(page).locator('.tslot b');

test.describe('links into the page', () => {
  test('the menu opens the page as the current section; the header button and hero links go to #book', async ({
    page,
  }) => {
    await freshIp(page);
    await page.goto('/');
    await page.locator('header.hdr nav.nav-main').getByRole('link', { name: 'Diaspora & Investment' }).click();
    await expect(page).toHaveURL(/\/diaspora$/);
    await hydrated(page);
    const current = page.locator('header.hdr .nav > a.cur');
    await expect(current).toHaveText('Diaspora & Investment');
    await expect(current).toHaveAttribute('aria-current', 'page');

    const cta = page.locator('header.hdr .btn-book');
    await expect(cta).toHaveText('Book a consultation');
    await expect(cta).toHaveAttribute('href', '#book');
    await cta.click();
    await expect(page).toHaveURL(/\/diaspora#book$/);
    await expect(page.locator('#book .glowb')).toBeInViewport();
    // Every call to action on the page leads to the booker (the desk's WhatsApp number is still a placeholder).
    for (const name of [
      'Book a virtual consultation',
      'WhatsApp the diaspora desk',
      'Plan my purchase',
      'WhatsApp us',
    ]) {
      await expect(page.getByRole('link', { name, exact: true }).first()).toHaveAttribute('href', '#book');
    }
  });

  test('/diaspora#journey and /diaspora#book open at their sections', async ({ page }) => {
    await open(page, '/diaspora#journey');
    await expect(page.locator('#journey [role="tablist"]')).toBeInViewport();
    await open(page, '/diaspora#book');
    await expect(page.locator('#book .glowb')).toBeInViewport();
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the drawer’s buttons lead to the booker and close the drawer', async ({ page }) => {
      await open(page);
      await page.locator('header.hdr .menu-btn').click();
      const drawer = page.locator('#mnav');
      await expect(drawer).toHaveClass('mnav open');
      await expect(drawer.locator('.mlinks a.cur')).toHaveText('Diaspora & Investment03');
      await expect(drawer.locator('.mini')).toHaveText(
        'Diaspora desk · WhatsApp +251 [00 000 0000]Replies in English and Amharic',
      );
      await drawer.getByRole('link', { name: 'Book a consultation' }).click();
      await expect(drawer).toHaveClass('mnav');
      await expect(page).toHaveURL(/#book$/);
      await expect(page.locator('#book .glowb')).toBeInViewport();
    });
  });
});

test('journey: the step tabs, the track and the arrow keys', async ({ page }) => {
  await open(page);
  const journey = page.locator('#journey');
  const tabs = journey.getByRole('tab');
  const panel = journey.getByRole('tabpanel');
  await expect(tabs).toHaveText([
    '1Discover & shortlist',
    '2Virtual consultation',
    '3Live video site visit',
    '4Reserve',
    '5Verification & contract',
    '6Payment & handover',
  ]);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.kicker')).toHaveText('Step 1 of 6');
  await expect(panel.locator('.getp')).toHaveText([
    'Shortlist with live status',
    'Video walkthroughs',
    'Brochures & floor plans',
  ]);
  const bar = () => journey.locator('.track .bar').evaluate((el: HTMLElement) => el.style.width);
  expect(await bar()).toBe('17%');

  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveClass('step on');
  await expect(tabs.nth(0)).toHaveClass('step done');
  await expect(tabs.nth(1)).toHaveClass('step done');
  await expect(tabs.nth(3)).toHaveClass('step');
  await expect(panel.locator('.kicker')).toHaveText('Step 3 of 6');
  await expect(panel.locator('h3')).toHaveText('Live video site visit');
  await expect(panel).toHaveAttribute('aria-labelledby', 'journey-step-3');
  await expect.poll(bar).toBe('50%');

  // WAI-ARIA tabs: only the chosen tab is in the tab order; arrows, Home and End move and choose.
  await expect(tabs.nth(2)).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');
  await tabs.nth(2).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(3)).toBeFocused();
  await expect(panel.locator('h3')).toHaveText('Reserve');
  await page.keyboard.press('End');
  await expect(tabs.nth(5)).toBeFocused();
  await expect(panel.locator('.kicker')).toHaveText('Step 6 of 6');
  await expect.poll(bar).toBe('100%');
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Home');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('h3')).toHaveText('Discover & shortlist');
});

test.describe('booker, on the design’s days', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: DESIGN_NOW });
  });

  test('preselects the visitor’s city and shows every slot in its time and in Addis Ababa time', async ({ page }) => {
    await open(page);
    const b = booker(page);
    // Europe/London → "London · GMT" (after hydration; the server renders the design's Washington DC).
    await expect(b.getByLabel('Where are you?')).toHaveValue('2');
    await expect(b.locator('#book-time')).toHaveText('Time · London time');
    await expect(b.locator('.chipb')).toHaveText(['Mon 2 Nov', 'Tue 3 Nov', 'Wed 4 Nov', 'Thu 5 Nov', 'Sat 7 Nov']);
    await expect(b.locator('.chipb.on')).toHaveText('Tue 3 Nov');
    await expect(slotTimes(page)).toHaveText(['06:00', '08:00', '11:00', '13:00', '15:00', '17:00']);
    await expect(b.locator('.tslot span')).toHaveText(
      ['09:00', '11:00', '14:00', '16:00', '18:00', '20:00'].map((h) => `${h} Addis`),
    );
    // 06:00 London is dimmed (before 07:00 local), 18:00 Addis preselected.
    await expect(b.locator('.tslot').nth(0)).toHaveClass('tslot off');
    await expect(b.locator('.tslot').nth(4)).toHaveClass('tslot on');
    await expect(b.locator('.mini')).toHaveText('Tue 3 Nov, 15:00 London time (18:00 in Addis)');

    await b.getByLabel('Where are you?').selectOption({ label: 'Dubai · GST' });
    await expect(b.locator('#book-time')).toHaveText('Time · Dubai time');
    await expect(slotTimes(page)).toHaveText(['10:00', '12:00', '15:00', '17:00', '19:00', '21:00']);
    await b.getByLabel('Where are you?').selectOption({ label: 'Washington DC · Eastern Time' });
    await expect(slotTimes(page)).toHaveText(['01:00', '03:00', '06:00', '08:00', '10:00', '12:00']);
    await expect(b.locator('.tslot.off')).toHaveCount(3);
    await b.locator('.chipb').nth(3).click();
    await b.locator('.tslot').nth(5).click();
    await expect(b.locator('.chipb.on')).toHaveText('Thu 5 Nov');
    await expect(b.locator('.mini')).toHaveText('Thu 5 Nov, 12:00 Washington DC time (20:00 in Addis)');
  });

  test('today offers only the slots still ahead', async ({ page }) => {
    await open(page);
    const b = booker(page);
    await b.locator('.tslot').nth(0).click(); // 09:00 Addis, tomorrow
    await b.locator('.chipb').nth(0).click(); // today, 12:00 in Addis: 09:00 and 11:00 have passed
    await expect(b.locator('.tslot').nth(0)).toBeDisabled();
    await expect(b.locator('.tslot').nth(1)).toBeDisabled();
    await expect(b.locator('.tslot').nth(2)).toBeEnabled();
    // The chosen time had passed today: the next one is chosen.
    await expect(b.locator('.tslot').nth(2)).toHaveClass('tslot on');
    await expect(b.locator('.mini')).toHaveText('Mon 2 Nov, 11:00 London time (14:00 in Addis)');
  });

  test.describe('in Nairobi', () => {
    test.use({ timezoneId: 'Africa/Nairobi' });

    test('a zone with Addis Ababa’s offsets preselects Addis Ababa', async ({ page }) => {
      await open(page);
      await expect(booker(page).getByLabel('Where are you?')).toHaveValue('6');
      await expect(slotTimes(page)).toHaveText(['09:00', '11:00', '14:00', '16:00', '18:00', '20:00']);
    });
  });

  test.describe('in Chicago', () => {
    test.use({ timezoneId: 'America/Chicago' });

    test('a zone no listed city shares keeps the design’s default', async ({ page }) => {
      await open(page);
      await expect(booker(page).getByLabel('Where are you?')).toHaveValue('0');
      await expect(booker(page).locator('#book-time')).toHaveText('Time · Washington DC time');
    });
  });
});

test('booker: the design’s checks, then the server’s', async ({ page }) => {
  await open(page);
  const b = booker(page);
  const name = b.getByLabel('Full name *');
  const phone = b.getByLabel('WhatsApp number *');
  const submit = b.getByRole('button', { name: 'Book consultation' });

  await submit.click();
  await expect(b.locator('.err')).toHaveText('Add your name and WhatsApp number so your advisor can confirm.');
  await expect(name).toHaveClass('bad');
  await expect(phone).toHaveClass('bad');
  await expect(name).toBeFocused();

  await name.fill('Hirut Alemayehu');
  await expect(name).not.toHaveClass('bad');
  await submit.click();
  await expect(phone).toBeFocused();

  // Enough digits for the design's check, but no number the server can place.
  await phone.fill('1234567890123');
  const { status } = await submitAndRead(page, () => submit.click());
  expect(status).toBe(400);
  await expect(b.locator('.err')).toHaveText('Enter a number we can reach you on.');
  await expect(phone).toHaveClass('bad');
  await expect(name).not.toHaveClass('bad');

  await page.route('**/api/leads', (route) =>
    route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
  );
  await phone.fill('+44 7700 900123');
  // Editing the form clears the server's refusal.
  await expect(b.locator('.err')).toHaveCount(0);
  await expect(phone).not.toHaveClass('bad');
  await submit.click();
  await expect(b.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
  await expect(name).toHaveValue('Hirut Alemayehu');
});

test('booker: a booking is a lead and a video meeting for the Diaspora desk', async ({ page }) => {
  await open(page);
  const b = booker(page);
  const days = bookingDays(Date.now(), RULES);
  await expect(b.locator('.chipb')).toHaveText(days.map((d) => d.label));
  await b.getByLabel('Call on').selectOption({ label: 'Zoom' });
  await b.locator('.chipb').nth(2).click();
  await b.locator('.tslot').nth(1).click(); // 11:00 Addis
  await b.getByLabel('Full name *').fill('Hirut Alemayehu');
  await b.getByLabel('WhatsApp number *').fill('+44 7700 900123');
  await b.getByLabel('Email').fill('Hirut@Example.com');
  await b.getByLabel('Budget').selectOption({ label: 'USD 100k – 250k' });
  const summary = (await b.locator('.mini').textContent())!;
  expect(summary).toMatch(new RegExp(`^${days[2]!.label}, \\d\\d:00 London time \\(11:00 in Addis\\)$`));

  const { status, body } = await submitAndRead(page, () =>
    b.getByRole('button', { name: 'Book consultation' }).click(),
  );
  expect(status).toBe(201);
  expect(body.reference).toMatch(/^GS-\d{6}$/);
  const done = b.getByRole('status');
  await expect(done.getByRole('heading')).toHaveText('You are booked.');
  await expect(done.locator('p')).toHaveText(
    `${summary}. A calendar invite and WhatsApp reminder are on their way. Reference ${body.reference}.`,
  );

  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
  expect(lead).toMatchObject({
    captureForm: 'diaspora_consultation',
    name: 'Hirut Alemayehu',
    phoneE164: '+447700900123',
    email: 'hirut@example.com',
    country: 'United Kingdom',
    location: 'London, United Kingdom',
    timeZone: 'Europe/London',
    language: 'en',
    page: '/diaspora',
    assignedTeamId: 'diaspora-desk',
  });
  expect(lead!.formData).toMatchObject({
    channel: 'zoom',
    budget: '100k_250k',
    date: days[2]!.iso,
    time: '11:00',
    city: 'London',
  });
  const [meeting] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, body.reference!));
  expect(meeting).toMatchObject({
    topic: 'Diaspora consultation',
    type: 'video',
    timeZone: 'Europe/London',
    advisorTeamId: 'diaspora-desk',
    status: 'requested',
  });
  expect(meeting!.at!.toISOString()).toBe(new Date(`${days[2]!.iso}T11:00:00+03:00`).toISOString());

  // "Change booking" returns to the booker with the visitor's details kept.
  await done.getByRole('button', { name: 'Change booking' }).click();
  await expect(b.getByLabel('Full name *')).toHaveValue('Hirut Alemayehu');
  await expect(b.getByLabel('Where are you?')).toBeFocused();
});

test.describe('booker in Nairobi', () => {
  test.use({ timezoneId: 'Africa/Nairobi' });

  test('the lead keeps the visitor’s own zone when they leave the matched city', async ({ page }) => {
    await open(page);
    const b = booker(page);
    await expect(b.getByLabel('Where are you?')).toHaveValue('6');
    await b.getByLabel('Full name *').fill('Abel Tesfaye');
    await b.getByLabel('WhatsApp number *').fill('+254 712 345678');
    const { status, body } = await submitAndRead(page, () =>
      b.getByRole('button', { name: 'Book consultation' }).click(),
    );
    expect(status).toBe(201);
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
    expect(lead).toMatchObject({
      timeZone: 'Africa/Nairobi',
      location: null,
      country: 'Kenya',
      assignedTeamId: 'diaspora-desk',
    });
    const [meeting] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, body.reference!));
    expect(meeting).toMatchObject({ timeZone: 'Africa/Nairobi', type: 'video' });
  });
});

test('FAQ: one answer open at a time, from the keyboard too', async ({ page }) => {
  await open(page);
  const items = page.locator('.faq');
  const buttons = items.locator('button');
  await expect(buttons).toHaveText([
    'Can I buy if I hold foreign citizenship?',
    'How do I pay from abroad?',
    'Can someone sign on my behalf?',
    'How do I know the title is genuine?',
    'What if I cannot visit before handover?',
  ]);
  await expect(items.nth(0)).toHaveClass('faq open');
  await expect(buttons.nth(0)).toHaveAttribute('aria-expanded', 'true');
  await expect(items.locator('p')).toHaveCount(1);

  await buttons.nth(2).click();
  await expect(items.nth(2)).toHaveClass('faq open');
  await expect(items.nth(0)).toHaveClass('faq');
  await expect(items.nth(2).locator('p')).toHaveText(/^Yes — a family member or lawyer can act for you/);
  await expect(buttons.nth(0)).toHaveAttribute('aria-expanded', 'false');

  await buttons.nth(2).click();
  await expect(items.locator('p')).toHaveCount(0);

  await buttons.nth(3).focus();
  await page.keyboard.press('Enter');
  await expect(items.nth(3)).toHaveClass('faq open');
  await page.keyboard.press('Space');
  await expect(items.nth(3)).toHaveClass('faq');
});

test('investment paths, the checklist link and the desk banner', async ({ page }) => {
  await open(page);
  const paths = page.locator('a.path');
  await expect(paths.locator('strong')).toHaveText(['A home for family', 'Rental investment', 'Commercial space']);
  await expect(paths.locator('.lnk')).toHaveText(['See ready homes →', 'See off-plan units →', 'See commercial →']);
  expect(await paths.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual([
    '/properties?completion=ready',
    '/properties?completion=off-plan',
    '/properties?purpose=commercial',
  ]);
  await expect(paths.nth(1).locator('img')).toHaveAttribute('alt', 'Apartment tower');
  await expect(page.getByRole('link', { name: 'Read the full diaspora checklist →' })).toHaveAttribute(
    'href',
    '/insights/buying-from-abroad-the-diaspora-checklist-step-by-step',
  );
  await expect(page.locator('.banner .t-body')).toHaveText(
    'WhatsApp +251 [00 000 0000] · Replies in English and Amharic',
  );
  await paths.nth(0).click();
  await expect(page).toHaveURL(/\/properties\?completion=ready$/);
});

test('/am/diaspora: the Amharic header over the page, links in Amharic, the booker files an Amharic lead', async ({
  page,
}) => {
  await open(page, '/am/diaspora');
  await expect(page.locator('header.hdr .nav.am a.cur')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('h1')).toHaveText('Own in Addis.From anywhere.');
  await expect(page.locator('header.hdr .btn-book')).toHaveAttribute('href', '#book');
  await expect(page.locator('a.path').first()).toHaveAttribute('href', '/am/properties?completion=ready');
  const b = booker(page);
  await b.getByLabel('Full name *').fill('Meron Haile');
  await b.getByLabel('WhatsApp number *').fill('+46 70 123 45 67');
  await b.getByLabel('Where are you?').selectOption({ label: 'Stockholm · CET' });
  const { status, body } = await submitAndRead(page, () =>
    b.getByRole('button', { name: 'Book consultation' }).click(),
  );
  expect(status).toBe(201);
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
  expect(lead).toMatchObject({
    language: 'am',
    page: '/am/diaspora',
    timeZone: 'Europe/Stockholm',
    location: 'Stockholm, Sweden',
    assignedTeamId: 'diaspora-desk',
  });
});
