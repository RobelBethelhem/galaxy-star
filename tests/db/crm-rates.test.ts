// Currencies & rates, a listing's loan terms and the loan schedule, against the test database (at the owner's
// request, 12 Nov 2026): each day's exchange rates are kept, only Properties & projects editors save them, a currency
// goes on the website with a rate; a listing's loan needs its three terms; the schedule a visitor downloads is the
// listing's own terms and the page's price, with the visitor's choice kept within them.
// Rebuilds DATABASE_URL_TEST before it starts.
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_LISTINGS_QUERY } from '../../src/lib/crm/listings';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import { addisDate } from '../../src/lib/crm/time';
import { dayText } from '../../src/lib/currency';
import type { PropertyPageData } from '../../src/lib/site/property-page';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { saveListing } from '../../src/server/listings/manage';
import { loadListings } from '../../src/server/listings/screen';
import { scheduleOf } from '../../src/lib/loan-schedule';
import {
  latestRate,
  loadRates,
  offeredCurrencies,
  publicRates,
  saveRates,
  setRatesRevalidator,
} from '../../src/server/rates/rates';
import { auditPage } from '../../src/server/reports/audit-log';
import { makeStaff } from '../support/crm-auth';

const DAY = 86_400_000;
const NOW = new Date();
const D1 = new Date(NOW.getTime() - 2 * DAY);
const D2 = new Date(NOW.getTime() - DAY);
let conn: Connection;
/** The website refreshes each change asked for (tags), in order. */
const refreshed: string[][] = [];

beforeAll(async () => {
  setRatesRevalidator((tags) => refreshed.push([...tags]));
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  [admin, manager, agent, marketing, editor, viewer] = await Promise.all([
    crmUser('super_admin'),
    crmUser('sales_manager', 'Selam Rates'),
    crmUser('sales_agent'),
    crmUser('marketing'),
    crmUser('content_editor'),
    crmUser('viewer'),
  ]);
});
afterAll(async () => {
  setRatesRevalidator();
  setWebsiteRevalidator();
  await conn?.close();
});
afterEach(() => {
  refreshed.length = 0;
});

const asUser = (u: { id: string; name: string; email: string; role: Role }, readOnly = false): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly,
  actor: { id: u.id, name: u.name, email: u.email, role: u.role },
  viewAs: null,
  sessionId: 'test',
  twoFactorEnabled: true,
  ip: '127.0.0.1',
});
async function crmUser(role: Role, name?: string): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, ...(name && { name }) });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let marketing: CrmUser;
let editor: CrmUser;
let viewer: CrmUser;

const ok = <T extends { ok: boolean }>(r: T) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<T, { ok: true }>;
};
const refused = <T extends { ok: boolean }>(r: T, status: number) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status });
  return r as Extract<T, { ok: false }> & { errors?: Record<string, string>; message: string };
};
const rows = () => conn.db.select().from(t.exchangeRates).orderBy(t.exchangeRates.day, t.exchangeRates.currency);
const auditOf = (entity: string, action: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entity, entity), eq(t.auditEvents.action, action)))
    .orderBy(desc(t.auditEvents.id));

describe('exchange rates', () => {
  it('are saved by those who set prices; a currency needs a real rate, and a rate before it goes on the website', async () => {
    for (const user of [agent, marketing, viewer])
      refused(await saveRates(conn.db, user, { rates: { USD: 164 } }), 403);
    refused(await saveRates(conn.db, asUser({ ...manager.actor }, true), { rates: { USD: 164 } }), 403);
    expect(refused(await saveRates(conn.db, manager, { rates: { XXX: 5 } }), 400).message).toBe(
      '“XXX” is not a currency the website can show.',
    );
    for (const rate of [0, -3, 1_000_001]) {
      expect(refused(await saveRates(conn.db, manager, { rates: { USD: rate } }), 400).errors).toEqual({
        'rate:USD': 'Enter what 1 USD is worth in birr (for example 164).',
      });
    }
    refused(await saveRates(conn.db, manager, { rates: { USD: '164' } }), 400);
    refused(await saveRates(conn.db, manager, { anything: true }), 400);
    const noRate = refused(await saveRates(conn.db, manager, { offered: ['EUR'] }), 400);
    expect(noRate.message).toBe('Enter the rate of EUR before it goes on the website.');
    expect(noRate.errors).toEqual({ 'rate:EUR': 'Enter what 1 EUR is worth in birr.' });
    expect(await rows()).toEqual([]);
    expect(await publicRates(conn.db)).toEqual([]);
    expect(refreshed).toEqual([]);
  });

  it('keeps every day’s rate, corrects the day’s own, and gives the website the latest of the currencies switched on', async () => {
    // Two days ago: the dollar and the euro; only the dollar goes on the website.
    const first = ok(await saveRates(conn.db, manager, { rates: { USD: 160, EUR: 168.12345 }, offered: ['USD'] }, D1));
    expect(first.message).toBe(
      `Rates of ${dayText(addisDate(D1))} saved: 1 USD = ETB 160 · 1 EUR = ETB 168.12 · the website’s currency list updated.`,
    );
    expect(refreshed).toEqual([['rates']]);
    expect(await publicRates(conn.db)).toEqual([{ code: 'USD', rate: 160, day: addisDate(D1) }]);
    // Four decimals are kept.
    expect((await rows()).map((r) => [r.currency, Number(r.etbPerUnit), r.day, r.enteredBy])).toEqual([
      ['EUR', 168.1235, addisDate(D1), manager.id],
      ['USD', 160, addisDate(D1), manager.id],
    ]);
    // The same again: nothing to save, nothing refreshed.
    refreshed.length = 0;
    expect(ok(await saveRates(conn.db, manager, { rates: { USD: 160 }, offered: ['USD'] }, D1))).toMatchObject({
      unchanged: true,
    });
    expect(refreshed).toEqual([]);

    // Yesterday: a new rate is a new row; the earlier day stays.
    ok(await saveRates(conn.db, editor, { rates: { USD: 162.5 } }, D2));
    // Corrected the same day: that day's row, not another one.
    ok(await saveRates(conn.db, admin, { rates: { USD: 163 } }, D2));
    expect((await rows()).filter((r) => r.currency === 'USD').map((r) => [Number(r.etbPerUnit), r.day])).toEqual([
      [160, addisDate(D1)],
      [163, addisDate(D2)],
    ]);
    expect(await latestRate(conn.db, 'USD')).toEqual({ code: 'USD', rate: 163, day: addisDate(D2) });
    expect(await latestRate(conn.db, 'GBP')).toBeNull();
    // Today, the same rate confirmed: today has its row too (each day's rate is kept).
    ok(await saveRates(conn.db, manager, { rates: { USD: 163 } }, NOW));
    expect((await rows()).filter((r) => r.currency === 'USD')).toHaveLength(3);

    // The euro goes on the website, first; it has a rate from two days ago.
    ok(await saveRates(conn.db, manager, { offered: ['EUR', 'USD', 'EUR'] }, NOW));
    expect(await offeredCurrencies(conn.db)).toEqual(['EUR', 'USD']);
    expect(await publicRates(conn.db)).toEqual([
      { code: 'EUR', rate: 168.1235, day: addisDate(D1) },
      { code: 'USD', rate: 163, day: addisDate(NOW) },
    ]);

    // Each change is in the audit trail, with who made it.
    const set = await auditOf('exchange_rate', 'exchange_rate.set');
    expect(set).toHaveLength(5);
    expect(set[1]).toMatchObject({
      userId: admin.id,
      entityId: `USD ${addisDate(D2)}`,
      before: { rate: 162.5, day: addisDate(D2) },
      after: { code: 'USD', rate: 163, day: addisDate(D2) },
    });
    const log = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    expect(log.rows.map((x) => `${x.act} · ${x.det}`)).toEqual(
      expect.arrayContaining([
        'Exchange rate · 1 USD = ETB 163 (was ETB 162.5)',
        'Exchange rate · 1 EUR = ETB 168.12',
        'Currencies · On the website: EUR, USD (was USD)',
      ]),
    );
  });

  it('shows each currency with its latest rate, what can be added, and the history by day', async () => {
    const data = await loadRates(conn.db, editor, NOW);
    expect(data).toMatchObject({ today: addisDate(NOW), todayLabel: dayText(addisDate(NOW)), canEdit: true });
    expect(data.rows).toEqual([
      {
        code: 'EUR',
        name: 'Euro',
        offered: true,
        rate: 168.1235,
        day: addisDate(D1),
        today: false,
        when: `${dayText(addisDate(D1))} by Selam R.`,
      },
      {
        code: 'USD',
        name: 'US dollar',
        offered: true,
        rate: 163,
        day: addisDate(NOW),
        today: true,
        when: 'today by Selam R.',
      },
    ]);
    expect(data.addable.map((a) => a.code)).not.toContain('USD');
    expect(data.addable).toContainEqual({ code: 'GBP', name: 'British pound' });
    expect(data.historyCodes).toEqual(['USD', 'EUR']);
    expect(data.history.map((h) => [h.day, h.label, h.rates])).toEqual([
      [addisDate(NOW), dayText(addisDate(NOW)), { USD: 163 }],
      [addisDate(D2), dayText(addisDate(D2)), { USD: 163 }],
      [addisDate(D1), dayText(addisDate(D1)), { EUR: 168.1235, USD: 160 }],
    ]);
    expect(data.history[2]!.by).toBe('Selam R.');
    // Everyone who opens the screen sees it; only editors of Properties & projects change it.
    expect((await loadRates(conn.db, viewer, NOW)).canEdit).toBe(false);
    // A currency switched off the website keeps its rates.
    ok(await saveRates(conn.db, manager, { offered: ['USD'] }, NOW));
    expect((await loadRates(conn.db, editor, NOW)).rows.map((r) => [r.code, r.offered])).toEqual([
      ['USD', true],
      ['EUR', false],
    ]);
    expect((await publicRates(conn.db)).map((r) => r.code)).toEqual(['USD']);
  });
});

describe('a listing’s loan', () => {
  const ID = 'GS-P-0143';
  const listing = async () => (await conn.db.select().from(t.listings).where(eq(t.listings.id, ID)))[0]!;

  it('needs its three terms when it is switched on, and keeps them when it is switched off', async () => {
    expect(await listing()).toMatchObject({ loanAvailable: false, loanMinDownPercent: null, loanMaxYears: null });
    const bad = (loan: object) => saveListing(conn.db, editor, ID, { loan });
    expect(refused(await bad({ on: true, down: null, years: 15, rate: 16.5 }), 400).errors).toEqual({
      loanDown: 'Enter the lowest down payment in percent (0 to 95).',
    });
    expect(refused(await bad({ on: true, down: 30.5, years: 0, rate: 61 }), 400).errors).toEqual({
      loanDown: 'Enter the lowest down payment in percent (0 to 95).',
      loanYears: 'Enter the longest term in years (1 to 40).',
      loanRate: 'Enter the interest a year in percent (0 for none, 60 at most).',
    });
    refused(await bad({ on: true, down: 30, years: 15 }), 400);
    refused(await saveListing(conn.db, viewer, ID, { loan: { on: true, down: 30, years: 15, rate: 16.5 } }), 403);
    expect((await listing()).loanAvailable).toBe(false);

    const saved = ok(await saveListing(conn.db, editor, ID, { loan: { on: true, down: 30, years: 15, rate: 16.456 } }));
    expect(saved.message).toBe(`${ID} published · Properties page updated · logged in audit trail`);
    expect(await listing()).toMatchObject({ loanAvailable: true, loanMinDownPercent: 30, loanMaxYears: 15 });
    expect(Number((await listing()).loanRatePercent)).toBe(16.46);
    expect(refreshed).toContainEqual(['listings', 'projects']);
    const [event] = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.entity, 'listing'), eq(t.auditEvents.entityId, ID)))
      .orderBy(desc(t.auditEvents.id))
      .limit(1);
    expect(event).toMatchObject({
      action: 'listing.updated',
      userId: editor.id,
      before: { loan: { on: false, down: null, years: null, rate: null } },
      after: { fields: ['loan terms'], loan: { on: true, down: 30, years: 15, rate: 16.46 } },
    });
    // The editor shows them.
    const screen = await loadListings(conn.db, editor, { ...DEFAULT_LISTINGS_QUERY, listing: ID }, NOW);
    expect(screen.details[ID]!.loan).toEqual({ on: true, down: 30, years: 15, rate: 16.46 });
    // The same again changes nothing.
    expect(
      ok(await saveListing(conn.db, editor, ID, { loan: { on: true, down: 30, years: 15, rate: 16.46 } })),
    ).toMatchObject({ unchanged: true });
    // Interest-free installments are a rate of 0; switched off, the terms stay for the next time.
    ok(await saveListing(conn.db, manager, ID, { loan: { on: true, down: 20, years: 5, rate: 0 } }));
    ok(await saveListing(conn.db, manager, ID, { loan: { on: false, down: 20, years: 5, rate: 0 } }));
    expect(await listing()).toMatchObject({ loanAvailable: false, loanMinDownPercent: 20, loanMaxYears: 5 });
    // Switched off, empty terms are fine.
    ok(await saveListing(conn.db, manager, ID, { loan: { on: false, down: null, years: null, rate: null } }));
  });
});

describe('the loan schedule a visitor downloads', () => {
  const unit = (price: number | null) => ({
    name: '3 bed',
    beds: '3',
    baths: '2',
    m2: 168,
    floor: '12 of 18',
    price,
    plan: true,
    status: 'available' as const,
    plans: [],
  });
  const home = (over: Partial<PropertyPageData> = {}) =>
    ({
      id: 'GS-P-0142',
      name: 'Bole Sky Residences',
      unitName: '3 bed apartment',
      units: [unit(10_000_000), unit(20_000_000)],
      unitIndex: 0,
      loan: { minDownPercent: 30, maxYears: 10, ratePercent: 12 },
      ...over,
    }) as PropertyPageData;
  const USD = { code: 'USD' as const, rate: 160, day: '2026-11-12' };
  const text = (rows: unknown[][]) =>
    rows.map((r) => r.map((c) => (c !== null && typeof c === 'object' ? (c as { v: unknown }).v : c)).join(' | '));

  it('is the listing’s terms and the page’s price; the visitor’s choice stays within the terms', () => {
    // 30% down, 10 years at 12%: the same figures as the page's calculator (tests/unit/loan.test.ts).
    const made = scheduleOf(home(), { unit: 0, downPercent: 30, years: 10, currency: null }, []);
    if ('error' in made) throw new Error(made.error);
    expect(made.plan).toMatchObject({ down: 3_000_000, loan: 7_000_000, months: 120, monthly: 100_430 });
    const lines = text(made.rows);
    expect(lines).toEqual(
      expect.arrayContaining([
        'Home | 3 bed apartment at Bole Sky Residences (GS-P-0142)',
        'Price (ETB) | 10000000',
        'Down payment, 30% (ETB) | 3000000',
        'Loan (ETB) | 7000000',
        'Term | 10 years (120 monthly installments)',
        'Interest a year | 12%',
        'Monthly installment (ETB) | 100430',
        'Month | Installment (ETB) | Principal (ETB) | Interest (ETB) | Balance (ETB)',
        '1 | 100430 | 30430 | 70000 | 6969570',
      ]),
    );
    expect(lines.at(-1)).toMatch(/^120 \| \d+ \| \d+ \| \d+ \| 0$/);
    expect(lines.some((l) => l.includes('Exchange rate'))).toBe(false);

    // Less down or more years than the listing allows: its own terms. Another unit type of the page: its price.
    const asked = scheduleOf(home(), { unit: 1, downPercent: 5, years: 40, currency: null }, []);
    if ('error' in asked) throw new Error(asked.error);
    expect(asked.plan).toMatchObject({ priceEtb: 20_000_000, downPercent: 30, years: 10 });
    // A unit that is not on the page: the listing's own.
    const own = scheduleOf(home(), { unit: 9, downPercent: 50, years: 2, currency: null }, []);
    if ('error' in own) throw new Error(own.error);
    expect(own.plan).toMatchObject({ priceEtb: 10_000_000, downPercent: 50, years: 2, months: 24 });
  });

  it('adds the visitor’s currency at the rate staff saved, only for a currency the website offers', () => {
    const made = scheduleOf(home(), { unit: 0, downPercent: 30, years: 10, currency: 'USD' }, [USD]);
    if ('error' in made) throw new Error(made.error);
    const lines = text(made.rows);
    expect(lines).toEqual(
      expect.arrayContaining([
        'Exchange rate | 1 USD = ETB 160 (the rate of 12 Nov 2026). Amounts in USD are a conversion at that rate, not the price: prices are set and paid in birr.',
        'Monthly installment (≈ USD) | 628',
        'Month | Installment (ETB) | Principal (ETB) | Interest (ETB) | Balance (ETB) | Installment (≈ USD) | Balance (≈ USD)',
        '1 | 100430 | 30430 | 70000 | 6969570 | 628 | 43560',
      ]),
    );
    for (const currency of ['EUR', 'usd', 'ETB', '']) {
      const plain = scheduleOf(home(), { unit: 0, downPercent: 30, years: 10, currency }, [USD]);
      if ('error' in plain) throw new Error(plain.error);
      expect(text(plain.rows).some((l) => l.includes('≈'))).toBe(false);
    }
  });

  it('is refused for a home without a loan, one that is not on the website, or a price on request', () => {
    expect(scheduleOf(null, { unit: 0, downPercent: 30, years: 10, currency: null }, [])).toEqual({
      error: 'This home has no loan schedule.',
    });
    expect(scheduleOf(home({ loan: null }), { unit: 0, downPercent: 30, years: 10, currency: null }, [])).toEqual({
      error: 'This home has no loan schedule.',
    });
    expect(
      scheduleOf(home({ units: [unit(null)] }), { unit: 0, downPercent: 30, years: 10, currency: null }, []),
    ).toEqual({ error: 'This home’s price is on request: ask an advisor for its schedule.' });
  });
});
