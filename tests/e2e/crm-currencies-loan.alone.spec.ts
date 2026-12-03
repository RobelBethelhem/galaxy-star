// Currencies, exchange rates and a home's loan, from the CRM to the visitor (at the owner's request, 12 Nov 2026):
// - Currencies & rates: a Sales Manager adds the dollar and the euro with today's rates and saves; the history has the
//   day; the website's header offers them.
// - Website listings: the same manager says a home can be bought with a loan (down payment, years, interest).
// - A visitor opens the home: prices in birr; the loan calculator with the listing's terms; chooses USD: the price,
//   the calculator and the other pages show "≈ USD …" at the saved rate, and still after a reload; downloads the
//   schedule as Excel and as CSV (with the USD columns); back to birr puts every price back.
// - The project page's own ETB / USD plan uses the saved dollar rate instead of the sample one.
// - A currency switched off leaves the header's list.
// It runs alone, after the other browser tests (they read the pages in birr and the sample rate), and puts the rates,
// the currency list and the listing back as they were.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv } from '../../scripts/lib/env';
import { amountFull, fromEtb } from '../../src/lib/currency';
import { loanPlan } from '../../src/lib/loan';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from '../support/crm-auth';

const LISTING = 'GS-P-0208';
const USD = 164;
const EUR = 170.5;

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
const etb = (n: number) => `ETB ${n.toLocaleString('en-US')}`;
const usd = (n: number) => `≈ USD ${amountFull(fromEtb(n, USD))}`;

async function signedIn(browser: Browser, baseURL: string, role: Role) {
  const user = await makeStaff(conn.db, role, { name: `Rates${tag()} Tester` });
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

test('rates saved in the CRM, a home’s loan, and a visitor who looks, calculates and downloads in USD', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(420_000);
  const { page: crm, user } = await signedIn(browser, baseURL!, 'sales_manager');
  const [before] = await conn.db.select().from(t.listings).where(eq(t.listings.id, LISTING));
  const [unit] = await conn.db.select().from(t.units).where(eq(t.units.id, before!.unitId));
  const price = Number(unit!.priceEtb);
  expect(before!.published && unit!.status === 'available' && price > 0).toBe(true);
  // Nothing is offered to begin with: the header is the design's.
  expect(await conn.db.select().from(t.exchangeRates)).toEqual([]);

  try {
    // ── Currencies & rates ──────────────────────────────────────────────────────────────────────────────────────
    await crm.goto('/admin/currencies');
    await expect(crm.locator('aside.side a.ni.on')).toHaveText('Currencies & rates');
    await hydrated(crm, 'main.content select');
    const rates = crm.locator('section[aria-labelledby="rt-h"]');
    await expect(rates.locator('.empty2')).toContainText('No currency yet');
    for (const [code, rate] of [
      ['USD', String(USD)],
      ['EUR', String(EUR)],
    ] as const) {
      await rates.getByLabel('Add a currency').selectOption(code);
      await rates.getByLabel(`Birr for 1 ${code}`).fill(rate);
    }
    await expect(rates.getByRole('button', { name: 'Show EUR on the website' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await rates.getByRole('button', { name: 'Save today’s rates' }).click();
    await expect(rates.locator('[data-qa="rates-status"]')).toHaveText(
      /^Rates of \d+ \w+ \d{4} saved: 1 USD = ETB 164 · 1 EUR = ETB 170\.5 · the website’s currency list updated\.$/,
    );
    await expect(rates.locator('tr[data-currency="USD"] .p-ok')).toContainText('today by');
    const history = crm.locator('section[aria-labelledby="rh-h"] tbody tr');
    await expect(history).toHaveCount(1);
    await expect(history.first()).toContainText('today');
    await expect(history.first().locator('td').nth(1)).toHaveText('164');
    const saved = await conn.db.select().from(t.exchangeRates).orderBy(t.exchangeRates.currency);
    expect(saved.map((r) => [r.currency, Number(r.etbPerUnit), r.enteredBy])).toEqual([
      ['EUR', EUR, user.id],
      ['USD', USD, user.id],
    ]);
    // A rate that is not a number is refused next to its field.
    await rates.getByLabel('Birr for 1 USD').fill('abc');
    await rates.getByRole('button', { name: 'Save today’s rates' }).click();
    await expect(rates.locator('tr[data-currency="USD"] [role="alert"]')).toHaveText(
      'Enter what 1 USD is worth in birr.',
    );
    await rates.getByRole('button', { name: 'Discard' }).click();

    // ── Website listings: the home can be bought with a loan ────────────────────────────────────────────────────
    await crm.goto(`/admin/listings?listing=${LISTING}&tab=details`);
    await hydrated(crm, 'aside[aria-label="Edit listing"] button');
    const editor = crm.locator('aside[aria-label="Edit listing"] > section').first();
    const loan = editor.locator('[data-qa-extra="loan"]');
    await loan.getByRole('button', { name: 'Can be bought with a loan' }).click();
    // Switched on, the terms are needed.
    await editor.getByRole('button', { name: 'Publish changes' }).click();
    await expect(loan.locator('[role="alert"]').first()).toHaveText(
      'Enter the lowest down payment in percent (0 to 95).',
    );
    await loan.getByLabel('Lowest down payment (%)').fill('30');
    await loan.getByLabel('Longest term (years)').fill('10');
    await loan.getByLabel('Interest a year (%)').fill('12');
    await editor.getByRole('button', { name: 'Publish changes' }).click();
    await expect(crm.locator('.toast')).toHaveText(
      `${LISTING} published · Properties page updated · logged in audit trail`,
      { timeout: 60_000 },
    );
    expect((await conn.db.select().from(t.listings).where(eq(t.listings.id, LISTING)))[0]).toMatchObject({
      loanAvailable: true,
      loanMinDownPercent: 30,
      loanMaxYears: 10,
    });

    // ── The visitor ─────────────────────────────────────────────────────────────────────────────────────────────
    const context = await browser.newContext({
      reducedMotion: 'reduce',
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
    const site = await context.newPage();
    await site.goto(`/properties/${LISTING}`);
    await hydrated(site, '#enquire .btn-gold');
    const main = site.locator('main');
    const head = site.locator('header.hdr select[data-cur]');
    await expect(head.locator('option')).toHaveText(['ETB', 'USD', 'EUR']);
    await expect(head).toHaveValue('ETB');
    await expect(main.locator('span.price').first()).toHaveText(etb(price));

    // The calculator: the listing's terms, the page's price.
    const calc = site.locator('#loan');
    await expect(calc.locator('h2')).toHaveText('Loan calculator');
    await expect(calc.locator('p').first()).toHaveText(
      'This home can be bought with a loan: from 30% down, over up to 10 years, at 12% interest a year.',
    );
    const full = loanPlan({ priceEtb: price, downPercent: 30, years: 10, ratePercent: 12 });
    const tiles = calc.locator('.out .disp');
    await expect(tiles).toHaveText([etb(full.down), etb(full.loan), etb(full.monthly), etb(full.totalInterest)]);
    // 50% down over 5 years.
    await calc.locator('input[type="range"]').nth(0).fill('50');
    await calc.locator('input[type="range"]').nth(1).fill('5');
    const plan = loanPlan({ priceEtb: price, downPercent: 50, years: 5, ratePercent: 12 });
    await expect(calc.locator('label.fld').nth(0)).toContainText('Down payment · 50%');
    await expect(calc.locator('label.fld').nth(1)).toContainText('Term · 5 years');
    await expect(tiles).toHaveText([etb(plan.down), etb(plan.loan), etb(plan.monthly), etb(plan.totalInterest)]);
    await expect(calc.locator('span.mini').last()).toContainText('60 monthly installments');

    // In birr, the schedule is in birr only.
    const birrFile = site.waitForEvent('download');
    await calc.getByRole('link', { name: 'Download as CSV' }).click();
    const birrCsv = readFileSync((await (await birrFile).path())!, 'utf8');
    expect(birrCsv).toContain(`"Monthly installment (ETB)","${plan.monthly}"`);
    expect(birrCsv).not.toContain('USD');

    // USD: the price and the calculator at the saved rate; the list says which rate.
    await head.selectOption('USD');
    await expect(main.locator('span.price').first()).toHaveText(usd(price));
    await expect(tiles).toHaveText([usd(plan.down), usd(plan.loan), usd(plan.monthly), usd(plan.totalInterest)]);
    await expect(head).toHaveAttribute('title', /^1 USD = ETB 164 · the rate of \d+ \w+ \d{4}\./);
    // The slider moves: the new amounts are in USD too.
    await calc.locator('input[type="range"]').nth(1).fill('10');
    const longer = loanPlan({ priceEtb: price, downPercent: 50, years: 10, ratePercent: 12 });
    await expect(tiles.nth(2)).toHaveText(usd(longer.monthly));
    await calc.locator('input[type="range"]').nth(1).fill('5');
    await expect(tiles.nth(2)).toHaveText(usd(plan.monthly));

    // Still USD after a reload, and on the other pages.
    await site.reload();
    await hydrated(site, '#enquire .btn-gold');
    await expect(site.locator('main span.price').first()).toHaveText(usd(price));
    await expect(site.locator('header.hdr select[data-cur]')).toHaveValue('USD');
    await site.goto('/properties');
    await hydrated(site, '#results .cimg-btn');
    const card = site.locator('#results article.card').filter({ hasText: LISTING });
    await expect(card.locator('span.price')).toHaveText(/^≈ USD [\d.]+[KM]$/);
    await expect(site.locator('#results span.price', { hasText: /^ETB \d/ })).toHaveCount(0);
    // Another page opened from a link (no full load): its prices are converted as they arrive, and its header's list
    // shows the choice.
    await card.getByRole('link', { name: 'View details' }).click();
    await site.waitForURL(new RegExp(`/properties/${LISTING}$`));
    await expect(site.locator('main span.price').first()).toHaveText(usd(price));
    await expect(site.locator('header.hdr select[data-cur]')).toHaveValue('USD');
    await site.goBack();
    await expect(card.locator('span.price')).toHaveText(/^≈ USD [\d.]+[KM]$/);
    // The price filters are birr amounts: they stay.
    await expect(site.locator('select.fsel option', { hasText: /^ETB \d+M\+$/ }).first()).toBeAttached();
    await site.goto('/projects/sarbet-heights');
    await expect(site.locator('.pj-stats b').first()).toHaveText(/^≈ USD [\d.]+[KM]$/);
    // The project page's own ETB / USD plan: the saved dollar rate, no longer the sample one.
    await site.goto('about:blank');
    await site.goto('/projects/sarbet-heights#payment');
    await hydrated(site, '.pv-bar button.heart');
    const pane = site.getByRole('tabpanel');
    await pane.getByRole('button', { name: 'USD' }).click();
    await expect(pane.locator('.trow.tf')).toContainText('Rate 1 USD = 164 ETB');
    await expect(pane.locator('.trow.tf')).not.toContainText('Sample rate');

    // The schedule, downloaded while looking in USD: Excel, and CSV with the USD columns.
    await site.goto(`/properties/${LISTING}`);
    await hydrated(site, '#enquire .btn-gold');
    const calc2 = site.locator('#loan');
    await calc2.locator('input[type="range"]').nth(0).fill('50');
    await calc2.locator('input[type="range"]').nth(1).fill('5');
    await expect(calc2.locator('.out .disp').nth(2)).toHaveText(usd(plan.monthly));
    const excel = site.waitForEvent('download');
    await calc2.getByRole('link', { name: 'Download the schedule (Excel)' }).click();
    const xlsx = await excel;
    expect(xlsx.suggestedFilename()).toBe(`loan-schedule-${LISTING}.xlsx`);
    const bytes = readFileSync((await xlsx.path())!);
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.length).toBeGreaterThan(2000);
    const sheet = site.waitForEvent('download');
    await calc2.getByRole('link', { name: 'Download as CSV' }).click();
    const csvFile = await sheet;
    expect(csvFile.suggestedFilename()).toBe(`loan-schedule-${LISTING}.csv`);
    const csv = readFileSync((await csvFile.path())!, 'utf8');
    expect(csv).toContain(`"Price (ETB)","${price}"`);
    expect(csv).toContain(`"Down payment, 50% (ETB)","${plan.down}"`);
    expect(csv).toContain('"Term","5 years (60 monthly installments)"');
    expect(csv).toContain('"Interest a year","12%"');
    expect(csv).toContain(`"Monthly installment (ETB)","${plan.monthly}"`);
    expect(csv).toContain(`"Monthly installment (≈ USD)","${Math.round(plan.monthly / USD)}"`);
    expect(csv).toContain('1 USD = ETB 164 (the rate of ');
    expect(csv).toContain(
      '"Month","Installment (ETB)","Principal (ETB)","Interest (ETB)","Balance (ETB)","Installment (≈ USD)","Balance (≈ USD)"',
    );
    const first = plan.rows[0]!;
    expect(csv).toContain(
      `"1","${first.payment}","${first.principal}","${first.interest}","${first.balance}","${Math.round(first.payment / USD)}","${Math.round(first.balance / USD)}"`,
    );
    expect(csv.trimEnd().split('\r\n').at(-1)).toMatch(/^"60","\d+","\d+","\d+","0","\d+","0"$/);
    // A link edited by hand can't ask for less down or more years than the listing allows.
    const asked = await site.request.get(`/api/properties/${LISTING}/loan-schedule?down=5&years=40&format=csv`);
    expect(asked.status()).toBe(200);
    expect(await asked.text()).toContain('"Term","10 years (120 monthly installments)"');
    expect((await site.request.get('/api/properties/GS-P-0142/loan-schedule')).status()).toBe(404);

    // Back to birr: every price as it was.
    await site.locator('header.hdr select[data-cur]').selectOption('ETB');
    await expect(site.locator('main span.price').first()).toHaveText(etb(price));
    await expect(calc2.locator('.out .disp')).toHaveText([
      etb(plan.down),
      etb(plan.loan),
      etb(plan.monthly),
      etb(plan.totalInterest),
    ]);
    await site.reload();
    await hydrated(site, '#enquire .btn-gold');
    await expect(site.locator('main span.price').first()).toHaveText(etb(price));

    // ── A currency switched off leaves the website's list ───────────────────────────────────────────────────────
    await crm.goto('/admin/currencies');
    await hydrated(crm, 'main.content select');
    await crm.getByRole('button', { name: 'Show EUR on the website' }).click();
    await crm.getByRole('button', { name: 'Save today’s rates' }).click();
    await expect(crm.locator('[data-qa="rates-status"]')).toHaveText('The website’s currency list updated.');
    await site.reload();
    await expect(site.locator('header.hdr select[data-cur] option')).toHaveText(['ETB', 'USD']);
    await context.close();
  } finally {
    // The rates, the currency list and the listing as they were (the other browser tests read birr and the sample
    // rate): the rows go, then a change through the CRM refreshes the website's cached rates.
    await conn.db.delete(t.exchangeRates);
    await crm.request.post('/api/crm/currencies', { data: { offered: [] } });
    await conn.db.delete(t.siteSettings).where(eq(t.siteSettings.key, 'currencies'));
    await crm.request.post(`/api/crm/listings/${LISTING}`, {
      data: { loan: { on: false, down: null, years: null, rate: null } },
    });
  }
});
