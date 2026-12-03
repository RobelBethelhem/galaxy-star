// Project page (src/app/(site)/[locale]/projects/[slug]/page.tsx, the project view of Projects.dc.html): 404s and
// canonical slugs, the standalone view (one h1, no chrome behind it), the tabs and their hash deep links (#construction
// and #enquire from the list), the enquiry panel by project status, the payment-plan calculator, every form checked
// through the API response and the row it stores in the dev database, and the way back to the list.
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

// Reduced motion: no smooth scrolling in the way of the clicks.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const SARBET = '/projects/sarbet-heights';
const SUMMIT = '/projects/summit-park-residences';
const GERJI = '/projects/gerji-garden-apartments';
const BOLE = '/projects/bole-sky-residences';

/** Every island of the view has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['.pv-bar .heart', '.pv-tabs .pv-tab', '.pv-side .btn-gold'].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

/** A documentation-range IP per test, so the API's rate limits (per IP and form) never trip on reruns. */
async function freshIp(page: Page) {
  await page.setExtraHTTPHeaders({ 'X-Real-IP': `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
}

async function open(page: Page, path = SARBET) {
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

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const pane = (page: Page) => page.getByRole('tabpanel');
const panel = (page: Page) => page.locator('#enquire .glowb');
const modes = (page: Page) => panel(page).locator('.seg2 button');
const hash = (page: Page) => new URL(page.url()).hash;

test.describe('the page', () => {
  test('unknown slugs are 404s; slugs are lower-case', async ({ request }) => {
    expect((await request.get('/projects/no-such-project')).status()).toBe(404);
    expect((await request.get('/am/projects/no-such-project')).status()).toBe(404);
    const res = await request.get('/projects/Sarbet-Heights', { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers().location).toBe('/projects/sarbet-heights');
  });

  test('the view stands alone: one h1, its facts from the units, no chrome behind it', async ({ page, request }) => {
    const html = await (await request.get(SARBET)).text();
    expect(html).toContain('<title>Sarbet Heights · Sarbet · Galaxy Star');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('class="hdr"');

    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await open(page);
    await expect(page.locator('h1')).toHaveText('Sarbet Heights');
    await expect(page.locator('header, footer, #mnav')).toHaveCount(0);
    await expect(page.getByRole('main')).toHaveClass('pv');
    await expect(page.locator('.pv-bar .mini')).toHaveText('Projects / Apartments / Sarbet');
    // From, handover, units left (available of total, from units.status), progress.
    await expect(page.locator('.pv-hero .pj-stats b')).toHaveText(['ETB 5.9M', 'Q3 2027', '38 of 96', '48%']);
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
    await expect(pane(page).locator('.kf .v')).toHaveText([
      'Galaxy Star',
      '96',
      '12',
      '1 per 2 homes',
      'On file',
      'Verified',
    ]);
    await expect(pane(page).locator('.pj-gal img')).toHaveCount(5);
    await expect(page.locator('.sim .simc b')).toHaveText([
      'Summit Park Residences',
      'Bole Sky Residences',
      'Old Airport Residences',
    ]);
    await expect(page.locator('.sim .simc').first()).toHaveAttribute('href', '/projects/summit-park-residences');
    // The sales gallery's details are the settings' placeholders.
    await expect(page.locator('#enquire .panel')).toContainText('[Street address], Addis Ababa · [Opening hours]');
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([]);
  });

  test('Amharic: the same view under /am, its links too', async ({ page }) => {
    await open(page, '/am/projects/sarbet-heights');
    await expect(page.locator('h1')).toHaveText('Sarbet Heights');
    await expect(page.locator('html')).toHaveAttribute('lang', 'am');
    await expect(page.getByRole('link', { name: 'Back to all projects' })).toHaveAttribute('href', '/am/projects');
    await expect(page.locator('.sim .simc').first()).toHaveAttribute('href', '/am/projects/summit-park-residences');
  });
});

test.describe('tabs', () => {
  test('each tab shows its pane and writes its hash; arrow keys move between tabs', async ({ page }) => {
    await open(page);
    for (const [name, h, kicker] of [
      ['Units & floor plans', '#units', 'Units & floor plans'],
      ['Payment plan', '#payment', 'Payment plan'],
      ['Construction', '#construction', 'Construction'],
      ['Location', '#location', 'Location'],
      ['Brochure', '#brochure', 'Brochure'],
      ['Overview', '#overview', 'Overview'],
    ] as const) {
      await tab(page, name).click();
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
      await expect(pane(page).locator('.kicker').first()).toHaveText(kicker);
      expect(hash(page)).toBe(h);
    }
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await tab(page, 'Overview').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Units & floor plans')).toBeFocused();
    await expect(tab(page, 'Units & floor plans')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(tab(page, 'Brochure')).toHaveAttribute('aria-selected', 'true');
  });

  test('#construction opens the Construction tab: the building graphic, milestones and updates', async ({ page }) => {
    await open(page, `${SARBET}#construction`);
    await expect(tab(page, 'Construction')).toHaveAttribute('aria-selected', 'true');
    await expect(pane(page).locator('h2')).toHaveText('48% complete · structure under way');
    await expect(pane(page).locator('.bld .fl')).toHaveCount(12);
    await expect(pane(page).locator('.bld .fl.done')).toHaveCount(7);
    await expect(pane(page).locator('.bld .fl.now')).toHaveCount(1);
    await expect(pane(page).locator('.mini').first()).toHaveText('Structure: 7 of 12 floors');
    await expect(pane(page).locator('.mile li')).toHaveCount(7);
    await expect(pane(page).locator('.mile li.now .md')).toHaveText('Now · Floor 7 of 12');
    await expect(pane(page).locator('.upd .ud')).toHaveText(['Oct 2026', 'Aug 2026', 'Jun 2026']);

    // A delivered project: the three updates of its handover, dated like its milestones.
    await open(page, `${BOLE}#construction`);
    await expect(pane(page).locator('h2')).toHaveText('Completed and handed over · Jun 2025');
    await expect(pane(page).locator('.upd .ud')).toHaveText(['Jun 2025', '2025', '2024']);
    await expect(pane(page).locator('.upd').first()).toContainText('Keys handed over to 144 owners');
  });

  test('the list’s "View →" and "Register interest" open the Construction tab and the enquiry panel', async ({
    page,
  }) => {
    await freshIp(page);
    await page.goto('/projects');
    await page.locator('#record').getByRole('link', { name: 'View Bole Sky Residences' }).click();
    await expect(page).toHaveURL(/\/projects\/bole-sky-residences#construction$/);
    await hydrated(page);
    await expect(tab(page, 'Construction')).toHaveAttribute('aria-selected', 'true');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/projects');
    await page
      .locator('#results article.card')
      .filter({ has: page.getByRole('heading', { name: 'Sarbet Heights' }) })
      .getByRole('link', { name: 'Register interest' })
      .click();
    await expect(page).toHaveURL(/\/projects\/sarbet-heights#enquire$/);
    await hydrated(page);
    // On a phone the panel is below the tabs: the page scrolled it into view.
    await expect(page.locator('#enquire')).toBeInViewport();
    await expect(modes(page).filter({ hasText: 'Register interest' })).toHaveClass('on');
  });
});

test.describe('units and the calculator', () => {
  test('unit types from the units; a villa has a plan per floor', async ({ page }) => {
    await open(page, `${SARBET}#units`);
    await expect(pane(page).locator('h2')).toHaveText('3 unit types · 38 of 96 available');
    await expect(pane(page).locator('.utc .sm')).toHaveText([
      '46 m² · 6 of 14 left',
      '74 m² · 18 of 40 left',
      '112 m² · 14 of 42 left',
    ]);
    await pane(page).locator('.utc').nth(1).click();
    await expect(pane(page).locator('#pv-fp')).toHaveText('Floor plan · 1 bed');
    await expect(pane(page).locator('.plan .room')).toHaveCount(8);

    await open(page, '/projects/lebu-hillside-villas#units');
    await expect(pane(page).locator('.panel .mini').first()).toHaveText('Switch between floors');
    await pane(page).getByRole('tab', { name: 'First floor' }).click();
    await expect(pane(page).locator('.plan')).toHaveAttribute(
      'aria-label',
      'Indicative floor plan: 5 bed villa, first floor',
    );
    // A sold-out unit type of a ready project.
    await open(page, `${BOLE}#units`);
    await expect(pane(page).locator('.utc.so .nm')).toHaveText('4 bed duplex');
  });

  test('the payment plan in ETB and, at the sample rate, in USD', async ({ page }) => {
    await open(page, `${SARBET}#payment`);
    await expect(pane(page).locator('h2')).toHaveText('30% down, 50% during construction, 20% on handover');
    await expect(pane(page).locator('.trow:not(.th):not(.tf) .r')).toHaveText([
      'ETB 1,770,000',
      'ETB 2,950,000',
      'ETB 1,180,000',
    ]);
    await pane(page).getByRole('button', { name: '2 bed' }).click();
    await pane(page).getByRole('button', { name: 'USD' }).click();
    await expect(pane(page).locator('.trow.tf')).toHaveText(/Total · 2 bed\s*Sample rate 1 USD = 140 ETB\s*USD 92,143/);
    // The unit type is shared with the enquiry panel.
    await expect(panel(page).locator('.ptabs .ptab.on')).toHaveText('2 bed');

    await open(page, `${BOLE}#payment`);
    await expect(pane(page).locator('h2')).toHaveText('Ready now: 50% down, the rest over 12 months');
  });
});

test.describe('the enquiry panel by status', () => {
  test('selling, coming soon and sold out', async ({ page }) => {
    await open(page);
    await expect(panel(page).locator('strong.disp')).toHaveText('Interested in Sarbet Heights?');
    await expect(modes(page)).toHaveText(['Register interest', 'Site visit', 'Payment plan', 'Brochure']);
    await page.locator('.pv-bar').getByRole('button', { name: 'Book a site visit' }).click();
    await expect(modes(page).filter({ hasText: 'Site visit' })).toHaveClass('on');
    await expect(panel(page).locator('.days .day')).toHaveCount(6);

    await open(page, SUMMIT);
    await expect(panel(page).locator('strong.disp')).toHaveText('Be first in line for Summit Park Residences');
    await expect(modes(page)).toHaveText(['Launch list', 'Brochure', 'Sales gallery']);
    await expect(modes(page).first()).toHaveClass('on');
    await expect(page.locator('.pv-bar .btn-gold')).toHaveText('Join launch list');

    await open(page, GERJI);
    await expect(panel(page).locator('strong.disp')).toHaveText('Gerji Garden Apartments is sold out');
    await expect(modes(page)).toHaveText(['Similar projects', 'Resale']);
    await expect(page.getByRole('tab')).toHaveText(['Overview', 'Units & floor plans', 'Construction', 'Location']);
    await expect(page.locator('.pv-bar .btn-gold')).toHaveText('Notify me');
  });

  test('the design’s check first; a refused submission keeps the form and says why', async ({ page }) => {
    await open(page);
    await panel(page).getByRole('button', { name: 'Register my interest' }).click();
    await expect(panel(page).locator('.err')).toHaveText('Add your name and a reachable number.');
    await expect(panel(page).getByLabel('Full name')).toHaveClass('bad');
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"error":"rate_limited"}' }),
    );
    await panel(page).getByLabel('Full name').fill('Hana Girma');
    await panel(page).getByLabel('Phone / WhatsApp').fill('0911 223 344');
    await panel(page).getByRole('button', { name: 'Register my interest' }).click();
    await expect(panel(page).locator('.err')).toHaveText('Too many attempts. Please wait a minute and try again.');
    await expect(panel(page).getByLabel('Full name')).toHaveValue('Hana Girma');
  });
});

test.describe('every form creates its record', () => {
  const send = async (page: Page, mode: string | null, cta: string, name: string, phone: string) => {
    if (mode) await modes(page).filter({ hasText: mode }).click();
    await panel(page).getByLabel('Full name').fill(name);
    await panel(page).getByLabel('Phone / WhatsApp').fill(phone);
    const res = await submitAndRead(page, () => panel(page).getByRole('button', { name: cta }).click());
    expect(res.status).toBe(201);
    await expect(panel(page).getByRole('status')).toContainText(`Reference ${res.body.reference}.`);
    return lead(res.body.reference!);
  };

  test('selling: register interest, site visit (+ day), payment plan (+ currency), brochure', async ({ page }) => {
    await open(page);
    await panel(page).locator('.ptabs').getByRole('button', { name: '1 bed' }).click();
    await expect(panel(page).locator('.ctxbox')).toHaveText(
      /Attached: Sarbet Heights · 1 bed · Register interest\s*Source: Projects page · Under construction/,
    );
    let row = await send(page, null, 'Register my interest', 'Abel Tesfaye', '0911 100 200');
    expect(row).toMatchObject({
      captureForm: 'register_interest',
      projectId: 'sarbet',
      unitTypeId: await unitTypeId('sarbet', '1 bed'),
    });
    expect(row.formData).toMatchObject({ unitType: '1 bed', projectStatus: 'under_construction' });
    await expect(panel(page).locator('strong.disp')).toHaveText('Interest registered');

    await panel(page).getByRole('button', { name: 'Send another request' }).click();
    await modes(page).filter({ hasText: 'Site visit' }).click();
    await panel(page).locator('.days .day').nth(2).click();
    const label = (await panel(page).locator('.days .day').nth(2).innerText()).replace(/\s+/, ' ');
    const iso = await page.evaluate(() =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() + 2 * 86_400_000)),
    );
    row = await send(page, null, 'Request a site visit', 'Abel Tesfaye', '0911 100 201');
    expect(row).toMatchObject({ captureForm: 'site_visit', projectId: 'sarbet' });
    expect(row.formData).toMatchObject({ date: iso });
    await expect(panel(page).getByRole('status')).toContainText(`We will confirm ${label} on WhatsApp.`);

    await panel(page).getByRole('button', { name: 'Send another request' }).click();
    await tab(page, 'Payment plan').click();
    await pane(page).getByRole('button', { name: 'USD' }).click();
    await pane(page).getByRole('button', { name: 'Send me this payment plan' }).click();
    await expect(modes(page).filter({ hasText: 'Payment plan' })).toHaveClass('on');
    row = await send(page, null, 'Send me the payment plan', 'Abel Tesfaye', '0911 100 202');
    expect(row).toMatchObject({ captureForm: 'payment_plan', projectId: 'sarbet' });
    expect(row.formData).toMatchObject({ currency: 'USD' });

    await panel(page).getByRole('button', { name: 'Send another request' }).click();
    row = await send(page, 'Brochure', 'Send me the brochure', 'Abel Tesfaye', '0911 100 203');
    expect(row).toMatchObject({ captureForm: 'brochure', projectId: 'sarbet' });
  });

  test('coming soon: the launch list and a sales-gallery visit', async ({ page }) => {
    await open(page, SUMMIT);
    let row = await send(page, null, 'Join the launch list', 'Saba Mulu', '0911 300 400');
    expect(row).toMatchObject({ captureForm: 'launch_list', projectId: 'summit' });
    expect(row.formData).toMatchObject({ projectStatus: 'coming_soon' });
    await expect(panel(page).locator('strong.disp')).toHaveText('You are on the launch list');
    await panel(page).getByRole('button', { name: 'Send another request' }).click();
    row = await send(page, 'Sales gallery', 'Book a sales-gallery visit', 'Saba Mulu', '0911 300 401');
    expect(row).toMatchObject({ captureForm: 'site_visit', projectId: 'summit' });
  });

  test('sold out: similar projects and resale', async ({ page }) => {
    await open(page, GERJI);
    let row = await send(page, null, 'Notify me of similar projects', 'Yonas Alemu', '0911 500 600');
    expect(row).toMatchObject({ captureForm: 'similar_projects', projectId: 'gerji' });
    await panel(page).getByRole('button', { name: 'Send another request' }).click();
    row = await send(page, 'Resale', 'Ask about resale units', 'Yonas Alemu', '0911 500 601');
    expect(row).toMatchObject({ captureForm: 'resale', projectId: 'gerji' });
  });

  test('the Brochure tab: WhatsApp or email only', async ({ page }) => {
    await open(page, `${SARBET}#brochure`);
    await pane(page).getByRole('button', { name: 'Send me the brochure' }).click();
    await expect(pane(page).locator('.err')).toHaveText('Enter a WhatsApp number or email.');
    const email = `brochure.${Date.now()}@example.com`;
    await pane(page).getByLabel('WhatsApp or email *').fill(email);
    const res = await submitAndRead(page, () =>
      pane(page).getByRole('button', { name: 'Send me the brochure' }).click(),
    );
    expect(res.status).toBe(201);
    await expect(pane(page).getByRole('status')).toContainText(`Reference ${res.body.reference}.`);
    const row = await lead(res.body.reference!);
    expect(row).toMatchObject({ captureForm: 'brochure', projectId: 'sarbet', email, name: '' });
  });

  test('Construction: "Send me updates" follows the project (no lead)', async ({ page }) => {
    await open(page, `${SARBET}#construction`);
    const contact = `follow.${Date.now()}@example.com`;
    await pane(page).getByLabel('Get monthly site photos and progress on WhatsApp').fill(contact);
    const res = await submitAndRead(page, () => pane(page).getByRole('button', { name: 'Send me updates' }).click());
    expect(res).toEqual({ status: 201, body: { ok: true, reference: null } });
    await expect(pane(page).getByRole('status')).toHaveText(
      '✓Subscribed. The next update for Sarbet Heights arrives at the start of the month.',
    );
    const [row] = await conn.db
      .select()
      .from(t.projectFollowers)
      .where(and(eq(t.projectFollowers.projectId, 'sarbet'), eq(t.projectFollowers.contact, contact)));
    expect(row).toBeTruthy();
    // The confirmation stays when the visitor comes back to the tab.
    await tab(page, 'Overview').click();
    await tab(page, 'Construction').click();
    await expect(pane(page).getByRole('status')).toBeVisible();
  });
});

test.describe('back to the list', () => {
  test('from the list: back returns to it as it was; saved and compared projects are shared', async ({ page }) => {
    await freshIp(page);
    await page.goto('/projects?status=under-construction');
    // The list's effects have run (they remember the list and mark the click that opens a project).
    await page.waitForFunction(() => sessionStorage.getItem('gs-projects-list') !== null);
    const sarbet = page
      .locator('#results article.card')
      .filter({ has: page.getByRole('heading', { name: 'Sarbet Heights' }) });
    await sarbet.getByRole('link', { name: 'Explore project' }).click();
    await expect(page).toHaveURL(/\/projects\/sarbet-heights$/);
    const entries = await page.evaluate(() => history.length);
    await hydrated(page);
    await page.locator('.pv-bar').getByRole('button', { name: 'Save Sarbet Heights' }).click();
    await page.locator('.pv-bar').getByRole('button', { name: '+ Compare' }).click();
    await expect(page.locator('.pv-bar').getByRole('button', { name: '✓ In comparison' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await tab(page, 'Location').click();
    await page.getByRole('link', { name: 'Close project' }).click();
    await expect(page).toHaveURL(/\/projects\?status=under-construction$/);
    await expect(page.locator('#results h2')).toHaveText('4 projects · Under construction');
    await expect(sarbet.locator('.heart')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Projects to compare' })).toContainText('1 of 3');
    // It was a step back in history (no new entry): forward returns to the project, on the tab it showed.
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await page.goForward();
    await expect(page).toHaveURL(/\/projects\/sarbet-heights#location$/);
  });

  test('opened directly: back links to the list', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('link', { name: 'Back to all projects' })).toHaveAttribute('href', '/projects');
    await page.getByRole('link', { name: 'Back to all projects' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.locator('#results h2')).toHaveText('13 projects');
  });
});
