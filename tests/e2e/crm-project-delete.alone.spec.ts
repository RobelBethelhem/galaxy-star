// A draft project made by mistake, through the screen (13 Nov 2026: found by the owner's own test of "+ New project"):
// - "+ New project" clicked again opens the same empty draft: no second one is made;
// - a "Publish changes" that is refused (on the website without a cover photo) says why and writes nothing: no sales
//   team is left behind and the launch spotlight stays on the project that had it;
// - a Super Admin deletes the draft ("Delete project" → "Yes, delete it"); a Sales Manager has no such button.
// It runs alone, after the other browser tests (it adds a project to the CRM's list), and removes what it made.
import { randomBytes } from 'node:crypto';
import { eq, inArray, like } from 'drizzle-orm';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { loadEnv } from '../../scripts/lib/env';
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
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

async function signedIn(browser: Browser, baseURL: string, role: Role) {
  const user = await makeStaff(conn.db, role, { name: `Draft${tag()} Tester` });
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
const editor = (page: Page) => page.locator('aside[aria-label="Edit project"] > section').first();
const rows = (page: Page) => page.locator('section[aria-label="Projects"] button.row');
const drafts = () => conn.db.select({ id: t.projects.id }).from(t.projects).where(like(t.projects.id, 'new-project%'));
const spotlight = async () =>
  (await conn.db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.spotlight, true))).map((x) => x.id);

test('an empty draft is not made twice, a refused publish writes nothing, and a draft is deleted', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const NAME = `Mistake Tower ${tag()}`;
  const before = (await drafts()).map((d) => d.id);
  const made: string[] = [];
  const { page: admin } = await signedIn(browser, baseURL!, 'super_admin');
  const { page: manager } = await signedIn(browser, baseURL!, 'sales_manager');

  try {
    // ── "+ New project", then again: the same empty draft ──────────────────────────────────────────────────────
    await admin.goto('/admin/projects');
    await hydrated(admin, '.tabs2[aria-label="Editor"] button');
    const listed = await rows(admin).count();
    const spot = await spotlight();
    expect(spot).toHaveLength(1);
    await admin.getByRole('button', { name: '+ New project' }).click();
    await expect(toast(admin)).toHaveText('Draft project created · hidden until you publish');
    await admin.waitForURL(/project=new-project/);
    const draft = new URL(admin.url()).searchParams.get('project')!;
    made.push(draft);
    const ed = editor(admin);
    await expect(field(ed, 'Project name')).toHaveValue(/^New project/);
    const draftName = await field(ed, 'Project name').inputValue();
    await hydrated(admin, '.tabs2[aria-label="Editor"] button');
    await expect(rows(admin)).toHaveCount(listed + 1);

    await admin.getByRole('button', { name: '+ New project' }).click();
    await expect(toast(admin)).toHaveText(`${draftName} is still empty: it is open · no second draft was made`);
    await expect(rows(admin)).toHaveCount(listed + 1);
    expect((await drafts()).map((d) => d.id).filter((id) => !before.includes(id))).toEqual([draft]);

    // ── Everything at once, on the website too: refused (no cover photo), and nothing of it is kept ────────────
    await field(ed, 'Project name').fill(NAME);
    await field(ed, 'Status').selectOption('uc');
    await field(ed, 'Handover').fill('Q4 2028');
    await field(ed, 'Site').selectOption({ label: 'Ayat' });
    await field(ed, 'Sales team').selectOption({ label: 'A new team for this project' });
    await ed.getByRole('button', { name: 'Published on the Projects page' }).click();
    await ed.getByRole('button', { name: 'Launch spotlight' }).click();
    await ed.getByRole('button', { name: 'Publish changes' }).click();
    const refusal = `${NAME} needs a cover photo before it can go on the website: add one under Photos, or switch “Published on the Projects page” off to save the rest first.`;
    await expect(toast(admin)).toHaveText(refusal, { timeout: 60_000 });
    await expect(ed.locator('[data-qa-extra="error"]').last()).toHaveText(refusal);
    // What was typed is still in the form…
    await expect(field(ed, 'Project name')).toHaveValue(NAME);
    // …and nothing was written: the draft as it was, no team made for it, the spotlight where it was.
    const [row] = await conn.db.select().from(t.projects).where(eq(t.projects.id, draft));
    expect(row).toMatchObject({
      name: draftName,
      status: 'coming_soon',
      area: '',
      siteId: null,
      salesTeamId: null,
      published: false,
      spotlight: false,
    });
    expect(
      await conn.db
        .select()
        .from(t.teams)
        .where(eq(t.teams.name, `${NAME} team`)),
    ).toEqual([]);
    expect(await spotlight()).toEqual(spot);

    // ── A Sales Manager sees the draft, without "Delete project" ───────────────────────────────────────────────
    await manager.goto(`/admin/projects?project=${draft}&tab=overview`);
    await hydrated(manager, '.tabs2[aria-label="Editor"] button');
    await expect(field(editor(manager), 'Project name')).toHaveValue(draftName);
    await expect(manager.locator('[data-qa-extra="delete"]')).toHaveCount(0);

    // ── "Delete project": asked once more, then gone ───────────────────────────────────────────────────────────
    await ed.getByRole('button', { name: 'Discard' }).click();
    await expect(field(ed, 'Project name')).toHaveValue(draftName);
    const bar = admin.locator('[data-qa-extra="delete"]');
    await expect(bar).toContainText('A project that is not on the website and has no units can be deleted.');
    await bar.getByRole('button', { name: 'Delete project' }).click();
    await expect(bar).toContainText(`Delete ${draftName} for good? This can’t be undone.`);
    await bar.getByRole('button', { name: 'Keep it' }).click();
    await expect(bar.getByRole('button', { name: 'Delete project' })).toBeVisible();
    await bar.getByRole('button', { name: 'Delete project' }).click();
    await bar.getByRole('button', { name: 'Yes, delete it' }).click();
    await expect(toast(admin)).toHaveText(`${draftName} deleted`, { timeout: 60_000 });
    await expect(rows(admin)).toHaveCount(listed);
    await expect(rows(admin).filter({ hasText: draftName })).toHaveCount(0);
    expect(await conn.db.select().from(t.projects).where(eq(t.projects.id, draft))).toEqual([]);

    // A project on the website has no such button.
    await expect(admin.locator('aside[aria-label="Edit project"] h2').first()).not.toHaveText(draftName);
    await expect(admin.locator('[data-qa-extra="delete"]')).toHaveCount(0);
  } finally {
    const left = (await drafts()).map((d) => d.id).filter((id) => !before.includes(id) || made.includes(id));
    if (left.length) await conn.db.delete(t.projects).where(inArray(t.projects.id, left));
    await conn.db.delete(t.teams).where(eq(t.teams.name, `${NAME} team`));
  }
});
