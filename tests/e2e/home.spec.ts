// Home (src/app/(site)/[locale]/page.tsx, Main.dc.html): the search console, the gallery filters, the calculator,
// the three lead forms (each checked through the API response and the row it stores in the dev database), the
// Amharic hero and the scroll sections' anchors.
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

// Reduced motion: no smooth scrolling or reveals in the way of the clicks (the motion layer has its own tests).
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['header.hdr .menu-btn', '#search select', '#properties .chip', '#plan select', '#contact .seg button'].every(
      (s) => {
        const el = document.querySelector(s);
        return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
      },
    ),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  const ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
  await page.setExtraHTTPHeaders({ 'X-Real-IP': ip });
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

test.beforeEach(async ({ page }) => {
  await freshIp(page);
  await page.goto('/');
  await hydrated(page);
});

test('search console: the tabs and selects become the Properties query', async ({ page }) => {
  const search = page.locator('#search');
  const button = search.getByRole('link', { name: 'Search properties' });
  await expect(button).toHaveAttribute('href', '/properties');

  await search.getByRole('button', { name: 'Investment' }).click();
  await expect(search.getByRole('button', { name: 'Investment' })).toHaveClass('tab on');
  await expect(search.getByRole('button', { name: 'Residence' })).toHaveClass('tab');
  await search.getByLabel('Location').selectOption({ label: 'Old Airport' });
  await search.getByLabel('Property type').selectOption({ label: 'Villa' });
  await search.getByLabel('Bedrooms').selectOption({ label: '3+' });
  await search.getByLabel('Budget (ETB)').selectOption({ label: '10M – 20M' });
  await expect(button).toHaveAttribute(
    'href',
    '/properties?area=old-airport&type=villa&beds=3&min=10&max=20&purpose=investment',
  );

  await search.getByLabel('Budget (ETB)').selectOption({ label: '40M +' });
  await search.getByRole('button', { name: 'Residence' }).click();
  await expect(button).toHaveAttribute('href', '/properties?area=old-airport&type=villa&beds=3&min=40');
});

test('Available now: the chips filter the gallery and count from the units', async ({ page }) => {
  const section = page.locator('#properties');
  const cards = section.locator('.hz-track > article.card');
  const chip = (name: string) => section.getByRole('button', { name: new RegExp(`^${name} \\d+$`) });

  // The six featured homes, with their status from units.status.
  await expect(cards).toHaveCount(6);
  await expect(cards.locator('h3')).toHaveText([
    'Bole Sky Residences',
    'CMC Garden Villas',
    'Sarbet Heights',
    'Kazanchis Business Tower',
    'Ayat Family Residences',
    'Bole Sky Penthouse',
  ]);
  await expect(cards.locator('.cimg > .st')).toHaveText([
    'Available',
    'Reserved',
    'Available',
    'Available',
    'Sold',
    'Available',
  ]);
  await expect(section.locator('.chip .n')).toHaveText(['6', '4', '3', '2', '1']);
  await expect(chip('All')).toHaveClass('chip on');
  await expect(section.locator('.hz')).toHaveAttribute('style', /--n: ?6/);

  // Each status has its own actions.
  await expect(cards.nth(0).getByRole('link', { name: 'View details' })).toHaveAttribute(
    'href',
    '/properties/GS-P-0142',
  );
  await expect(cards.nth(0).getByRole('link', { name: 'WhatsApp about Bole Sky Residences' })).toBeVisible();
  await expect(cards.nth(1).getByRole('link', { name: 'Join the waitlist' })).toBeVisible();
  await expect(cards.nth(4).getByRole('link', { name: 'Notify me about similar homes' })).toBeVisible();

  await chip('Off-plan').click();
  await expect(chip('Off-plan')).toHaveClass('chip on');
  await expect(cards.locator('h3')).toHaveText(['Sarbet Heights', 'Bole Sky Penthouse']);
  await expect(cards.locator('.tag')).toHaveText(['Off-plan · Q3 2027', 'Off-plan · Q1 2027']);
  await expect(section.locator('.hz-meta .kicker')).toHaveText('Keep scrolling · 2 homes');
  await expect(cards.nth(1)).toHaveAttribute('style', /--i: ?1/);

  await chip('Commercial').click();
  await expect(cards.locator('h3')).toHaveText(['Kazanchis Business Tower']);
  await expect(cards.locator('.fact')).toHaveText(['Open plan', '2 WC', '410 m²']);

  await chip('Ready to move').click();
  await expect(cards.locator('h3')).toHaveText(['Bole Sky Residences', 'CMC Garden Villas', 'Ayat Family Residences']);
});

test('price alert: validates, then creates a saved search with the chosen chip', async ({ page }) => {
  const section = page.locator('#properties');
  await section.getByRole('button', { name: /^Off-plan \d+$/ }).click();
  const input = page.locator('#alert-contact');
  await input.fill('abc');
  await section.getByRole('button', { name: 'Create price alert' }).click();
  await expect(section.locator('.err')).toHaveText('Enter a WhatsApp number or email.');
  await expect(input).toHaveClass('inp bad');

  const email = `alert-${Date.now()}@example.com`;
  await input.fill(email);
  const { status, body } = await submitAndRead(page, () =>
    section.getByRole('button', { name: 'Create price alert' }).click(),
  );
  expect(status).toBe(201);
  expect(body.reference).toMatch(/^GS-\d{6}$/);
  await expect(section.getByText('Alert created — we will message you first.')).toBeVisible();
  await expect(input).toHaveCount(0);

  expect(await lead(body.reference!)).toMatchObject({
    captureForm: 'price_alert',
    email,
    page: '/',
    assignedTeamId: 'marketing-nurture',
  });
  const [saved] = await conn.db.select().from(t.savedSearches).where(eq(t.savedSearches.leadId, body.reference!));
  expect(saved).toMatchObject({
    contact: email,
    channel: 'email',
    frequency: 'instant',
    filters: { filter: 'offplan' },
  });
});

test('payment plan: live numbers, then "Send me this plan" creates a lead with the plan', async ({ page }) => {
  const plan = page.locator('#plan');
  const out = plan.locator('.out .disp');
  const options = plan.getByLabel('Home').locator('option');
  await expect(options).toHaveText([
    'Sarbet Heights · 2 bed · ETB 12.9M',
    'Bole Sky Residences · 3 bed · ETB 21.4M',
    'Bole Sky Penthouse · 5 bed · ETB 58.5M',
  ]);
  // Defaults: 30 % down over 36 months on ETB 12,900,000.
  await expect(out).toHaveText(['ETB 3,870,000', 'ETB 250,833']);

  await plan.getByLabel('Home').selectOption({ index: 1 });
  await plan.locator('input[type="range"]').nth(0).fill('50');
  await plan.locator('input[type="range"]').nth(1).fill('24');
  await expect(plan.getByText('Down payment · 50%')).toBeVisible();
  await expect(plan.getByText('Term · 24 months')).toBeVisible();
  await expect(out).toHaveText(['ETB 10,700,000', 'ETB 445,833']);

  await plan.getByRole('button', { name: 'Send me this plan' }).click();
  await expect(plan.locator('.err')).toHaveText('Enter a WhatsApp number so we can send your plan.');
  await expect(plan.locator('#plan-wa')).toHaveClass('inp bad');

  await plan.locator('#plan-wa').fill('0911 445 566');
  const { status, body } = await submitAndRead(page, () =>
    plan.getByRole('button', { name: 'Send me this plan' }).click(),
  );
  expect(status).toBe(201);
  await expect(plan.locator('.okmsg')).toHaveText('Plan sent. Your advisor will follow up on WhatsApp.');

  const row = await lead(body.reference!);
  expect(row).toMatchObject({
    captureForm: 'plan_to_whatsapp',
    listingId: 'GS-P-0142',
    projectId: 'bole',
    phoneE164: '+251911445566',
    assignedTeamId: 'bole-sky',
  });
  expect(row.formData).toMatchObject({ downPercent: 50, termMonths: 24, currency: 'ETB', unitType: '3 bed' });
});

test('contact: the design’s checks, then a general enquiry with the returned reference', async ({ page }) => {
  const contact = page.locator('#contact');
  const submit = contact.locator('.btn-gold');
  await expect(submit).toHaveText('Send enquiry');
  await contact.getByRole('button', { name: 'Book a viewing' }).click();
  await expect(submit).toHaveText('Request viewing');
  await expect(contact.getByLabel('Preferred date')).toBeVisible();

  await submit.click();
  await expect(contact.locator('.err')).toHaveText([
    'Please enter your name.',
    'Enter a number we can reach you on.',
    'Please confirm we may contact you.',
  ]);
  await expect(contact.getByLabel('Full name *')).toBeFocused();

  const name = `Hirut E2E ${Date.now()}`;
  await contact.getByLabel('Full name *').fill(name);
  await contact.getByLabel('Country code').selectOption('+44');
  await contact.getByLabel('Phone / WhatsApp *').fill('7700 900 123');
  await contact.getByLabel('Email', { exact: true }).fill('Hirut@Example.com');
  await contact.getByLabel('Interested in').selectOption({ label: 'Bole Sky Penthouse' });
  await contact.getByLabel('Budget (ETB)').selectOption({ label: '40M +' });
  await contact.getByLabel('Purpose').selectOption({ label: 'Investment' });
  await contact.getByLabel('Preferred time').selectOption({ label: 'Evening (4–6)' });
  await contact.getByLabel('Message').fill('Top floor please');
  await contact.getByRole('checkbox').check();
  const { status, body } = await submitAndRead(page, () => submit.click());
  expect(status).toBe(201);
  expect(body.reference).toMatch(/^GS-\d{6}$/);

  const done = contact.getByRole('status');
  await expect(done.getByRole('heading')).toHaveText('Thank you, Hirut.');
  await expect(done.locator('strong.t-gold')).toHaveText(body.reference!);

  const row = await lead(body.reference!);
  expect(row).toMatchObject({
    captureForm: 'general_enquiry',
    name,
    phoneE164: '+447700900123',
    email: 'hirut@example.com',
    listingId: 'GS-P-0151',
    budgetMinEtb: 40_000_000,
    budgetMaxEtb: null,
    purpose: 'investment',
    consentWhatsapp: true,
    // A number abroad goes to the Diaspora desk (routing rule 1).
    assignedTeamId: 'diaspora-desk',
  });
  expect(row.formData).toMatchObject({ intent: 'view', timeOfDay: 'evening', interest: 'Bole Sky Penthouse' });

  await done.getByRole('button', { name: 'Send another enquiry' }).click();
  await expect(contact.getByLabel('Full name *')).toHaveValue('');
  await expect(submit).toHaveText('Send enquiry');
});

test('contact: a server error keeps the form and says why', async ({ page }) => {
  await page.route('**/api/leads', (route) =>
    route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
  );
  const contact = page.locator('#contact');
  await contact.getByLabel('Full name *').fill('Sara Bekele');
  await contact.getByLabel('Phone / WhatsApp *').fill('0911 000 111');
  await contact.getByRole('checkbox').check();
  await contact.locator('.btn-gold').click();
  await expect(contact.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
  await expect(contact.getByLabel('Full name *')).toHaveValue('Sara Bekele');
});

test('statement, walk-through and section links', async ({ page }) => {
  const words = page.locator('.statement .st-text > span');
  await expect(words).toHaveCount(27);
  await expect(page.locator('.statement .st-text > span.g')).toHaveText(['verify ', 'Certainty, ']);
  await expect(page.locator('.statement')).toHaveAttribute('aria-label', /^We sell homes you can verify/);

  const rail = page.locator('.walk-rail .wr-item');
  await expect(rail).toHaveText(['01 · Arrive', '02 · Enter', '03 · Gather', '04 · Rest']);
  for (const n of [1, 2, 3, 4]) await expect(page.locator(`#w${n}.pscene`)).toHaveCount(1);
  await rail.nth(2).click();
  await expect(page).toHaveURL(/#w3$/);
  await expect(page.locator('#w3')).toBeInViewport();

  await expect(page.locator('#delivered .card h3')).toHaveText([
    'Ayat Townhomes',
    'CMC Garden Villas',
    'Bole Sky Residences',
  ]);
  await expect(page.locator('#delivered .card .t-muted').first()).toHaveText(
    'Ayat · 40 homes · Handed over Dec 2025, on time',
  );
  await expect(page.locator('#insights .card')).toHaveCount(3);
  await expect(page.locator('#insights .card .lnk').first()).toHaveAttribute('href', /^\/insights\/[a-z0-9-]+$/);
});

test.describe('Amharic', () => {
  test('/am renders the design’s Amharic hero; the rest of the page stays as designed', async ({ page }) => {
    await page.goto('/am');
    await hydrated(page);
    const hero = page.locator('.cine-hero');
    await expect(hero.locator('h1.am')).toHaveAttribute('aria-label', 'ከፍ ብለው ይኑሩ። በእርግጠኝነት ባለቤት ይሁኑ።');
    await expect(hero.locator('h1 .shine')).toHaveText('እርግጠኝነት');
    await expect(hero.locator('.btn.am')).toHaveText(['ንብረት ይፈልጉ', 'ጉብኝት ያስይዙ', 'በዋትስአፕ ያነጋግሩ']);
    await expect(hero.getByText('Live higher.')).toHaveCount(0);
    await expect(page.locator('#search').getByRole('link', { name: 'Search properties' })).toHaveAttribute(
      'href',
      '/am/properties',
    );
    await expect(page.locator('#why h2')).toHaveText('Evidence, not adjectives.');
  });
});
