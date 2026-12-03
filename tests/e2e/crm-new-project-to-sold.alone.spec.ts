// A brand-new project from nothing to a sale, the way the owner tests it by hand (docs/test-walkthrough.md): everything
// through the screens, nothing prepared in the database but the staff accounts.
// - Projects: "+ New project", its facts, a photo, "A new team for this project", a unit type ("+ Add unit type"),
//   published: it takes its name as its page address.
// - Users, roles & audit: the agent joins the project's team. Units & reservations: two units. Website listings:
//   "+ New listing" for one of them, a photo, published. Lead capture: a tracked Facebook link to the project.
// - A visitor opens the link, finds the home on Properties, compares it, and books a viewing on its page.
// - The lead is the agent's (the project's team, by the routing rule), from Facebook, and so is the visit request. The
//   agent logs the first contact, qualifies it, reserves the unit (the website shows Reserved), and marks it sold (the
//   website shows Sold, the lead is Sold, the sale is recorded at the unit's price).
// It runs alone, after the other browser tests (the `website-status` project): it adds a project and a home to the
// website. Afterwards both are hidden again and the sale is undone.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv, ROOT } from '../../scripts/lib/env';
import type { Role } from '../../src/server/auth/permissions';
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

const tag = () => randomBytes(3).toString('hex');
const freshPhone = () => `0917 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`;
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
// A sample photo from the handoff, 1920 px wide (sharp is not loaded in the browser tests' process).
const PHOTO = () => readFileSync(join(ROOT, 'docs', 'design-handoff', 'assets', 'img', 'gs-arrive.jpg'));

async function signedIn(browser: Browser, baseURL: string, role: Role, name: string) {
  const user = await makeStaff(conn.db, role, { name });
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
/** A field of a CRM form by the first words of its label (a select's label also holds its options' text). */
const field = (box: Locator, label: string) =>
  box
    .locator('label')
    .filter({ hasText: new RegExp(`^${label}`) })
    .locator('select, input, textarea')
    .first();
const toast = (page: Page) => page.locator('.toast');
const seg = (page: Page, label: string) => page.locator('.seg[aria-label="Unit status"] button', { hasText: label });
async function upload(page: Page, box: Locator, name: string) {
  const chooser = page.waitForEvent('filechooser');
  await box.getByRole('button', { name: /Upload photos/ }).click();
  await (await chooser).setFiles({ name, mimeType: 'image/jpeg', buffer: PHOTO() });
  await expect(toast(page)).toContainText('1 photo uploaded', { timeout: 60_000 });
}

test('a new project, its home, a Facebook visitor’s booking, the agent it is given to, reserved, then sold', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(600_000);
  const run = tag();
  const NAME = `Rehearsal Heights ${run}`;
  const SLUG = `rehearsal-heights-${run}`;
  const CODE = `RH${run.toUpperCase()}-0101`;
  const { page: admin } = await signedIn(browser, baseURL!, 'super_admin', `Owner ${run}`);
  const { page: crm, user: agent } = await signedIn(browser, baseURL!, 'sales_agent', `Agent ${run} Rehearsal`);
  let projectId = '';
  let listingId = '';
  let unitId = '';

  try {
    // ── Projects: "+ New project" ──────────────────────────────────────────────────────────────────────────────
    await admin.goto('/admin/projects');
    await hydrated(admin, '.tabs2[aria-label="Editor"] button');
    await admin.getByRole('button', { name: '+ New project' }).click();
    await expect(toast(admin)).toHaveText('Draft project created · hidden until you publish');
    await admin.waitForURL(/project=new-project/);
    const draftSlug = new URL(admin.url()).searchParams.get('project')!;
    const ed = admin.locator('aside[aria-label="Edit project"] > section').first();
    await expect(field(ed, 'Project name')).toHaveValue(/^New project/);
    await hydrated(admin, '.tabs2[aria-label="Editor"] button');

    await field(ed, 'Project name').fill(NAME);
    await field(ed, 'Status').selectOption('uc');
    await field(ed, 'Handover').fill('Q4 2028');
    await field(ed, 'Tagline').fill('Family apartments beside the park');
    await field(ed, 'Description').fill('A rehearsal project made in the CRM.');
    await field(ed, 'Site').selectOption({ label: 'Ayat' });
    await field(ed, 'Floors').fill('12');
    await field(ed, 'Sales team').selectOption({ label: 'A new team for this project' });
    await upload(admin, ed, 'rehearsal-project.jpg');
    await ed.getByLabel(/^Photo 1 · cover · new/).fill('The towers from the park');
    await ed.getByRole('button', { name: 'Publish changes' }).click();
    await expect(toast(admin)).toHaveText(`${NAME} saved · hidden until you publish it`, { timeout: 60_000 });
    const [draft] = await conn.db.select().from(t.projects).where(eq(t.projects.slug, draftSlug));
    projectId = draft!.id;
    expect(draft).toMatchObject({
      name: NAME,
      published: false,
      status: 'under_construction',
      siteId: 'ayat',
      area: 'Ayat',
    });
    expect(draft!.salesTeamId).toBeTruthy();
    const teamId = draft!.salesTeamId!;
    const [team] = await conn.db.select().from(t.teams).where(eq(t.teams.id, teamId));
    expect(team!.name).toBe(`${NAME} team`);

    // A unit type, with its bedrooms and bathrooms.
    await ed.getByRole('tab', { name: 'Units & pricing' }).click();
    await ed.getByRole('button', { name: '+ Add unit type' }).click();
    const type = ed.getByRole('group', { name: 'Add a unit type' });
    await field(type, 'Name').fill('2 bed');
    await field(type, 'Bedrooms').fill('2');
    await field(type, 'Bathrooms').fill('2');
    await field(type, 'Size').fill('110');
    await field(type, 'List price').fill('9.5');
    await type.getByRole('button', { name: 'Add unit type' }).click();
    await expect(toast(admin)).toHaveText(`2 bed added to ${NAME} · add its units in Units & reservations`);
    const addUnits = await ed.getByRole('link', { name: /Add units in Units/ }).getAttribute('href');

    // On the website: it takes its name as its page address, and the editor follows it.
    await ed.getByRole('tab', { name: 'Overview' }).click();
    await ed.getByRole('button', { name: 'Published on the Projects page' }).click();
    await ed.getByRole('button', { name: 'Publish changes' }).click();
    await expect(toast(admin)).toHaveText(`${NAME} published · Projects page updated`, { timeout: 60_000 });
    await admin.waitForURL(new RegExp(`project=${SLUG}`));
    await expect(field(ed, 'Project name')).toHaveValue(NAME);
    expect((await conn.db.select().from(t.projects).where(eq(t.projects.id, projectId)))[0]).toMatchObject({
      slug: SLUG,
      published: true,
    });

    // ── Users, roles & audit: the agent joins the project's team ────────────────────────────────────────────────
    await admin.goto('/admin/reports');
    const users = admin.locator('section[aria-labelledby="us-h"]');
    await hydrated(admin, 'section[aria-labelledby="us-h"] select');
    const row = users.locator('tbody tr').filter({ hasText: agent.email });
    await row.getByLabel(`Team for ${agent.name}`).selectOption({ label: `${NAME} team` });
    await expect(users.locator('[data-qa-extra="users-status"]')).toHaveText(
      `${agent.name} is now in ${NAME} team: its new leads reach them in turn`,
    );

    // ── Units & reservations: two units from the generator ──────────────────────────────────────────────────────
    await admin.goto(addUnits!);
    const box = admin.locator('section[data-qa-extra="add-units"]');
    await hydrated(admin, 'section[data-qa-extra="add-units"] .chipv');
    await expect(field(box, 'Project')).toHaveValue(projectId);
    await field(box, 'Unit type').selectOption({ index: 0 });
    await field(box, 'From floor').fill('1');
    await field(box, 'To floor').fill('1');
    await field(box, 'Units per floor').fill('2');
    await field(box, 'Code pattern').fill(`RH${run.toUpperCase()}-{floor}{n}`);
    await box.getByRole('button', { name: 'Check rows' }).click();
    await expect(box.getByRole('status')).toHaveText('2 units ready to add, all Available.');
    await box.getByRole('button', { name: 'Add 2 units' }).click();
    await expect(box.getByRole('status')).toHaveText('2 units added, all Available · recorded in the audit trail');
    const [unit] = await conn.db
      .select()
      .from(t.units)
      .where(and(eq(t.units.projectId, projectId), eq(t.units.code, CODE)));
    unitId = unit!.id;
    expect(unit).toMatchObject({ status: 'available', priceEtb: 9_500_000 });

    // ── Website listings: "+ New listing" for the unit, a photo, published ──────────────────────────────────────
    await admin.goto('/admin/listings');
    await hydrated(admin, '.tabs2 button');
    await admin.getByRole('button', { name: '+ New listing' }).click();
    const fresh = admin.locator('section[data-qa-extra="new-listing"]');
    const option = await fresh.locator('option', { hasText: CODE }).getAttribute('value');
    await field(fresh, 'Unit').selectOption(option!);
    await fresh.getByRole('button', { name: 'Create draft listing' }).click();
    await expect(toast(admin)).toHaveText(/^Draft listing GS-P-\d+ created · not yet published$/);
    const [listing] = await conn.db.select().from(t.listings).where(eq(t.listings.unitId, unitId));
    listingId = listing!.id;
    const led = admin.locator('aside[aria-label="Edit listing"] > section').first();
    // A unit type made in the CRM has no floor plan: one is started from a layout (no dead buttons meanwhile).
    await led.getByRole('tab', { name: 'Floor plans' }).click();
    const addPlan = led.locator('[data-qa-extra="add-plan"]');
    await expect(led.locator('[data-qa-extra="no-plans"]')).toHaveText(
      'No floor plan is shown on the website for this home yet.',
    );
    await expect(led.getByRole('button', { name: 'Edit room labels' })).toBeHidden();
    await field(addPlan, 'Layout to start from').selectOption({ label: '2 bed · 9 rooms' });
    await addPlan.getByRole('button', { name: 'Add floor plan' }).click();
    await expect(toast(admin)).toHaveText(
      'Floor plan added from the “2 bed” layout · now check its room labels · logged in audit trail',
    );
    await expect(led.locator('.mplan span')).toHaveCount(9);
    await expect(addPlan).toHaveCount(0);
    await expect(led.getByRole('button', { name: 'Edit room labels' })).toBeEnabled();
    // The home's own drawing takes the diagram's place (the owner's choice): uploaded here, shown on the website.
    const planFile = led.locator('[data-qa-extra="plan-file"]');
    await expect(planFile).toContainText('No drawing yet: the website shows the room diagram above.');
    const drawing = admin.waitForEvent('filechooser');
    await planFile.getByRole('button', { name: 'Upload your drawing' }).click();
    await (await drawing).setFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: PHOTO() });
    await expect(toast(admin)).toHaveText('Drawing added · the home’s page shows it now · logged in audit trail', {
      timeout: 60_000,
    });
    await expect(led.locator('[data-qa-extra="plan-drawing"] img')).toBeVisible();
    await expect(planFile).toContainText('is shown on the home’s page in place of the room diagram');
    await expect(planFile.getByRole('button', { name: 'Replace drawing' })).toBeVisible();
    await led.getByRole('tab', { name: 'Photos' }).click();
    await upload(admin, led, 'rehearsal-home.jpg');
    await led.getByLabel(/^Photo 1 · cover · new/).fill('Living room with a park view');
    await led.getByRole('tab', { name: 'Visibility & SEO' }).click();
    await led.getByRole('button', { name: 'Published on the website' }).click();
    await led.getByRole('button', { name: 'Publish changes' }).click();
    await expect(toast(admin)).toHaveText(`${listingId} published · Properties page updated · logged in audit trail`, {
      timeout: 60_000,
    });

    // ── Lead capture: a tracked Facebook link to the project's page ─────────────────────────────────────────────
    const code = `fb-${run}`;
    const placement = `Facebook ad · rehearsal ${run}`;
    await admin.goto('/admin/lead-capture');
    await hydrated(admin, '.forms .pickbtn');
    const builder = admin.locator('section[aria-labelledby="ub-h"]');
    await field(builder, 'Page').selectOption({ label: NAME });
    await field(builder, 'Source').selectOption('facebook');
    await field(builder, 'Medium').selectOption('paid_social');
    await field(builder, 'Campaign').fill('Diaspora Q4');
    await field(builder, 'Content').fill('rehearsal carousel');
    await field(builder, 'Placement').fill(placement);
    await field(builder, 'Short code').fill(code);
    await builder.getByRole('button', { name: 'Save to campaign' }).click();
    await expect(builder.locator('[data-qa-extra="short-link"]')).toContainText(`/go/${code}`);

    // ── The visitor: the Facebook link, Properties, compare, the home's page, "Book viewing" ─────────────────────
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    await context.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
    const site = await context.newPage();
    await site.goto(`/go/${code}`);
    expect(new URL(site.url()).pathname).toBe(`/projects/${SLUG}`);
    expect(Object.fromEntries(new URL(site.url()).searchParams)).toMatchObject({
      utm_source: 'facebook',
      utm_medium: 'paid_social',
      utm_campaign: 'diaspora_q4',
    });
    await expect(site.locator('h1')).toHaveText(NAME);
    await expect(site.locator('p.lead').first()).toHaveText('Family apartments beside the park.');
    await site.waitForFunction(() => (window as unknown as { __gs?: { booted?: boolean } }).__gs?.booted === true);
    await site.mouse.move(8, 8);
    await site.mouse.move(16, 16);

    // The Projects page lists it with the projects under construction (a new project is the last of the list).
    await site.goto('/projects?status=under-construction');
    await expect(site.locator('#results article.card').filter({ hasText: NAME })).toBeVisible();
    await site.goto('/properties');
    await hydrated(site, '#results .cimg-btn');
    const home = site.locator('#results article.card').filter({ hasText: listingId });
    // The newest home is the last of the list: "Show more homes" until it is there.
    const more = site.getByRole('button', { name: 'Show more homes' });
    for (let i = 0; i < 6 && !(await home.count()) && (await more.count()); i++) await more.click();
    await expect(home.locator('.cimg > .st')).toHaveText('Available');
    await expect(home).toContainText('2');
    for (const id of [listingId, 'GS-P-0142']) {
      await site.locator('#results article.card').filter({ hasText: id }).locator('.cmpk').click();
    }
    await site.getByRole('region', { name: 'Homes to compare' }).getByRole('button', { name: 'Compare now' }).click();
    await expect(site.getByRole('dialog', { name: 'Compare homes' })).toContainText(NAME);
    await site.keyboard.press('Escape');

    await site.goto(`/properties/${listingId}`);
    await hydrated(site, '#enquire .btn-gold');
    await expect(site.locator('.gal-main .st').first()).toHaveText('Available');
    // The floor plan added in the CRM: the home's own drawing, in place of the room diagram.
    const plans = site.locator('section[aria-labelledby="fp-h"]');
    await expect(plans.locator('.plan .room')).toHaveCount(0);
    const drawn = plans.locator('.plan-drawing img');
    await drawn.scrollIntoViewIfNeeded();
    await expect
      .poll(() => drawn.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(plans.locator('.mini')).toHaveText('Approved plans are shared during the verification step.');
    const panel = site.locator('#enquire .glowb');
    await panel.getByRole('button', { name: 'Book viewing' }).click();
    const buyer = `Rehearsal Buyer ${run}`;
    await panel.getByLabel('Full name').fill(buyer);
    await panel.getByLabel('Phone / WhatsApp').fill(freshPhone());
    const sent = site.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
    await panel.getByRole('button', { name: 'Confirm viewing' }).click();
    const body = (await (await sent).json()) as { ok: boolean; reference: string };
    expect(body.ok).toBe(true);
    const ref = body.reference;
    await expect(panel.getByRole('status').locator('strong.disp')).toHaveText('Viewing requested');
    await context.close();

    // ── The lead: from Facebook, given to the project's team's agent, with the visit request ────────────────────
    const leadRow = async () => (await conn.db.select().from(t.leads).where(eq(t.leads.id, ref)))[0]!;
    expect(await leadRow()).toMatchObject({
      name: buyer,
      captureForm: 'book_viewing',
      source: 'facebook',
      channel: 'paid_social',
      campaign: 'diaspora_q4',
      sourceDetail: placement,
      listingId,
      projectId,
      stage: 'new',
      assignedUserId: agent.id,
      assignedTeamId: teamId,
    });
    const [visit] = await conn.db.select().from(t.siteVisits).where(eq(t.siteVisits.leadId, ref));
    expect(visit).toMatchObject({ status: 'scheduled', agentId: agent.id, listingId, unitId });

    // The agent's inbox: first contact, then the pipeline.
    await crm.goto(`/admin/leads?lead=${ref}`);
    const side = crm.locator('aside.r');
    await hydrated(crm, 'aside.r button');
    await expect(side).toContainText(buyer);
    await expect(side).toContainText('Facebook · paid social · diaspora_q4');
    await side.getByRole('button', { name: 'Log first contact' }).click();
    await expect(toast(crm)).toHaveText(/^First contact logged/);
    expect((await leadRow()).stage).toBe('contacted');
    await side.getByRole('button', { name: 'Qualify → pipeline' }).click();
    await expect(toast(crm)).toHaveText(`${ref} moved to the pipeline as Qualified`);
    for (const stage of ['site_visit', 'negotiation']) {
      const res = await crm.request.post('/api/crm/pipeline/move', { data: { id: ref, stage } });
      expect(res.status(), await res.text()).toBe(200);
    }
    // Reserved and Sold are not stages to move to: they follow the unit.
    expect((await crm.request.post('/api/crm/pipeline/move', { data: { id: ref, stage: 'sold' } })).status()).not.toBe(
      200,
    );

    // ── Units & reservations: reserved for the lead; the website says so ────────────────────────────────────────
    await crm.goto(`/admin/inventory?unit=${CODE}`);
    await hydrated(crm, '.seg[aria-label="Unit status"] button');
    await expect(crm.locator('#sel-h')).toHaveText(`${CODE} · ${NAME}`);
    await seg(crm, 'Reserved').click();
    const dialog = crm.getByRole('dialog', { name: 'Reserve unit' });
    await expect(dialog.getByLabel('Lead')).toHaveValue(ref);
    await dialog.getByRole('textbox', { name: 'Notes' }).fill('Deposit receipt 0001');
    await dialog.getByRole('button', { name: 'Confirm reservation' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(seg(crm, 'Reserved')).toHaveClass('rs on');
    expect((await leadRow()).stage).toBe('reserved');
    const visitor = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
    await visitor.setExtraHTTPHeaders({ 'X-Real-IP': randomIp() });
    await visitor.goto(`/properties/${listingId}`);
    await expect(visitor.locator('.gal-main .st').first()).toHaveText('Reserved');

    // ── Sold: the unit, the lead, the sale and the website ──────────────────────────────────────────────────────
    await seg(crm, 'Sold').click();
    const confirm = crm.getByRole('alertdialog', { name: 'Confirm status change' });
    await expect(confirm.locator('strong')).toHaveText(`Mark ${CODE} as sold?`);
    await confirm.getByRole('button', { name: 'Mark as sold' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(crm.locator('.audit .au').first()).toContainText('Reserved → Sold');
    expect((await conn.db.select().from(t.units).where(eq(t.units.id, unitId)))[0]!.status).toBe('sold');
    expect((await leadRow()).stage).toBe('sold');
    const [sale] = await conn.db.select().from(t.sales).where(eq(t.sales.unitId, unitId));
    expect(sale).toMatchObject({ leadId: ref, agentId: agent.id, priceEtb: 9_500_000, voidedAt: null });
    await visitor.goto('about:blank');
    await visitor.goto(`/properties/${listingId}`);
    await expect(visitor.locator('.gal-main .st').first()).toHaveText('Sold');
    // The lead's profile says so too.
    await crm.goto(`/admin/leads/${ref}`);
    await expect(crm.locator('main')).toContainText(`${CODE} sold`);

    // ── The last unit sold: the project is Sold out by itself, and the website says so ─────────────────────────────
    expect((await conn.db.select().from(t.projects).where(eq(t.projects.id, projectId)))[0]!.status).toBe(
      'under_construction',
    );
    const [other] = await conn.db
      .select()
      .from(t.units)
      .where(and(eq(t.units.projectId, projectId), eq(t.units.status, 'available')));
    const sold = await admin.request.post(`/api/crm/inventory/units/${other!.id}/sell`, { data: {} });
    expect(sold.status(), await sold.text()).toBe(200);
    expect(((await sold.json()) as { message: string }).message).toContain(
      `every unit of ${NAME} is sold: it is now Sold out`,
    );
    expect((await conn.db.select().from(t.projects).where(eq(t.projects.id, projectId)))[0]).toMatchObject({
      status: 'sold_out',
      soldOutFrom: 'under_construction',
    });
    await visitor.goto('about:blank');
    await visitor.goto(`/projects/${SLUG}`);
    await expect(visitor.locator('.pj-stats b').first()).toHaveText('Sold out');
  } finally {
    // The home and the project off the website again, then everything this test made is removed (the other browser
    // tests count the projects, units, homes and leads).
    if (listingId) await conn.db.update(t.listings).set({ published: false }).where(eq(t.listings.id, listingId));
    if (projectId) {
      await conn.db.update(t.projects).set({ published: false }).where(eq(t.projects.id, projectId));
      // A change through the CRM, so the website's cached pages are refreshed.
      await admin.request.post(`/api/crm/projects/${projectId}`, { data: { tag: 'Hidden after the rehearsal' } });
      await remove(projectId);
    }
  }
});

/** Deletes a project this test made, with its team, units, listings, photos, links' leads, visits and sales. */
async function remove(projectId: string) {
  const db = conn.db;
  const [project] = await db.select().from(t.projects).where(eq(t.projects.id, projectId));
  if (!project || !/^Rehearsal Heights /.test(project.name)) return;
  const ids = async <T extends { id: string | number }>(rows: Promise<T[]>) => (await rows).map((r) => r.id);
  const units = (await ids(
    db.select({ id: t.units.id }).from(t.units).where(eq(t.units.projectId, projectId)),
  )) as string[];
  const leads = (await ids(
    db.select({ id: t.leads.id }).from(t.leads).where(eq(t.leads.projectId, projectId)),
  )) as string[];
  const listings = units.length
    ? ((await ids(
        db.select({ id: t.listings.id }).from(t.listings).where(inArray(t.listings.unitId, units)),
      )) as string[])
    : [];
  const photos = [
    ...(await db
      .select({ id: t.projectImages.mediaId })
      .from(t.projectImages)
      .where(eq(t.projectImages.projectId, projectId))),
    ...(listings.length
      ? await db
          .select({ id: t.listingImages.mediaId })
          .from(t.listingImages)
          .where(inArray(t.listingImages.listingId, listings))
      : []),
  ].map((p) => p.id);
  if (project.coverMediaId) photos.push(project.coverMediaId);
  if (units.length) {
    await db.delete(t.sales).where(inArray(t.sales.unitId, units));
    await db.delete(t.reservations).where(inArray(t.reservations.unitId, units));
  }
  if (leads.length) {
    await db.delete(t.siteVisits).where(inArray(t.siteVisits.leadId, leads));
    await db.delete(t.leads).where(inArray(t.leads.id, leads));
  }
  if (listings.length) await db.delete(t.listings).where(inArray(t.listings.id, listings));
  if (units.length) await db.delete(t.units).where(inArray(t.units.id, units));
  await db.delete(t.campaignLinks).where(eq(t.campaignLinks.destination, `/projects/${project.slug}`));
  await db.delete(t.projects).where(eq(t.projects.id, projectId));
  if (project.salesTeamId) await db.delete(t.teams).where(eq(t.teams.id, project.salesTeamId));
  if (photos.length) await db.delete(t.media).where(inArray(t.media.id, photos));
}
