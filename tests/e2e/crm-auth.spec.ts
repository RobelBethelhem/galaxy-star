// CRM sign-in in the browser (plan Phase 2 "Done when"; Req §10): invitation → password → sign-in; a Super Admin
// forced through two-step enrolment, then signing in with a TOTP code; the wrong-password lockout; password reset by
// email; a deactivated user signed out at once; /admin/* without a session → sign-in; an agent refused (403) by a
// Super-Admin-only API. Users are created by each test in the database the dev server uses (tests/support/crm-auth.ts);
// none is seeded with a password. Emails are read from the dev outbox (MAIL_OUTBOX, ./storage/mail).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { ROOT } from '../../scripts/lib/env';
import * as staff from '../../src/server/auth/staff';
import { base32Decode, makeStaff, randomPassword, testEmail, totp, type TestUser } from '../support/crm-auth';

let conn: Connection;
test.beforeAll(() => {
  conn = connect(databaseUrl('dev'));
});
test.afterAll(async () => {
  await conn?.close();
});

/** A new browser with its own documentation-range IP (the sign-in limits are per IP). */
async function browserFor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.setExtraHTTPHeaders({ 'X-Real-IP': `203.0.113.${Math.floor(Math.random() * 250) + 1}` });
  return context.newPage();
}

/** Waits until the form's server action is wired (hydrated), so a click posts it instead of a plain GET. */
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const button = document.querySelector('form button[type="submit"]');
    return !!button && Object.keys(button).some((k) => k.startsWith('__reactProps'));
  });
}

/** Fills and posts the sign-in form, and waits for the server action's answer. */
async function submitSignIn(page: Page, email: string, password: string) {
  await hydrated(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  const answered = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/admin/login',
  );
  await page.getByRole('button', { name: 'Sign in' }).click();
  await answered;
}

/** Signs in through the screens (with the authenticator code when the user has one); ends on the dashboard. */
async function signIn(page: Page, user: TestUser) {
  await page.goto('/admin/login');
  await submitSignIn(page, user.email, user.password);
  if (user.totpSecret) {
    await page.waitForURL(/\/admin\/login\/two-factor/);
    await hydrated(page);
    await page.getByLabel('6-digit code').fill(totp(user.totpSecret));
    await page.getByRole('button', { name: 'Verify' }).click();
  }
  await page.waitForURL(/\/admin\/dashboard/);
}

const nav = (page: Page) => page.getByRole('complementary', { name: 'CRM navigation' });
/** The form's error and notice (Next.js's route announcer is also role=alert). */
const formAlert = (page: Page) => page.locator('.card .alert.warn[role="alert"]');
const formNotice = (page: Page) => page.locator('.card .alert.ok[role="status"]');

/** The newest email in the dev outbox for one address. */
async function lastMailTo(email: string): Promise<{ subject: string; text: string }> {
  const dir = join(ROOT, process.env.MAIL_OUTBOX || join('storage', 'mail'));
  let found: { to: string; subject: string; text: string } | undefined;
  await expect
    .poll(
      () => {
        const mails = readdirSync(dir)
          .sort()
          .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as { to: string; subject: string; text: string })
          .filter((m) => m.to === email);
        found = mails.at(-1);
        return !!found;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

test('without a session, /admin/* goes to an empty sign-in form and the API answers 401', async ({ browser }) => {
  const page = await browserFor(browser);
  await page.goto('/admin/leads');
  await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fleads$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  // No demo credentials or pre-filled logins (criterion 13).
  await expect(page.getByLabel('Email')).toHaveValue('');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await expect(page.locator('body')).not.toContainText(/demo|@galaxystar\.et/i);
  const api = await page.request.get('/api/crm/me');
  expect(api.status()).toBe(401);
  expect(await api.json()).toEqual({ ok: false, error: 'unauthorized' });
});

test('an invitation is accepted with a password, and the new agent signs in and out', async ({ browser }) => {
  const admin = await makeStaff(conn.db, 'super_admin');
  const email = testEmail('e2e invited');
  const invite = await staff.inviteUser(
    conn.db,
    { id: admin.id, role: 'super_admin' },
    {
      email,
      name: 'Invited Agent',
      role: 'sales_agent',
    },
  );
  if (!invite.ok) throw new Error(invite.message);

  const page = await browserFor(browser);
  await page.goto(`/admin/invite/${invite.token}`);
  await expect(page.getByRole('heading', { name: 'Welcome to the Galaxy Star CRM' })).toBeVisible();
  await expect(page.getByText('You have been invited as Sales Agent.')).toBeVisible();
  await hydrated(page);
  const password = randomPassword();
  await page.getByLabel('Full name').fill('Invited E2E Agent');
  await page.getByLabel('Choose a password').fill(password);
  await page.getByLabel('Repeat the password').fill(password);
  await page.getByRole('button', { name: 'Create my account' }).click();
  await page.waitForURL(/\/admin\/dashboard/);

  // The shell shows the person and only the screens an agent may open.
  await expect(nav(page).getByText('Invited E2E Agent')).toBeVisible();
  await expect(nav(page).getByText('Sales Agent')).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Leads inbox' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Users, roles & audit' })).toHaveCount(0);
  await expect(nav(page).getByRole('link', { name: 'Home & pages' })).toHaveCount(0);

  // The link works once.
  const again = await browserFor(browser);
  await again.goto(`/admin/invite/${invite.token}`);
  await expect(again.getByRole('heading', { name: 'This invitation link is not valid' })).toBeVisible();

  await nav(page).getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/admin\/login/);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/admin\/login/);
  await signIn(page, { id: invite.userId, email, name: '', password, role: 'sales_agent' });
  await expect(page.getByRole('heading', { name: 'Sales command center' })).toBeVisible();
});

test('a Super Admin is forced through two-step enrolment, then signs in with an app code', async ({ browser }) => {
  const admin = await makeStaff(conn.db, 'super_admin', { enrol: false });
  const page = await browserFor(browser);
  await page.goto('/admin/login');
  await submitSignIn(page, admin.email, admin.password);
  await page.waitForURL(/\/admin\/two-factor\/setup/);
  await expect(page.getByRole('heading', { name: 'Set up two-step login' })).toBeVisible();

  // Nothing else is reachable until enrolment is done.
  await page.goto('/admin/leads');
  await expect(page).toHaveURL(/\/admin\/two-factor\/setup/);
  const api = await page.request.get('/api/crm/me');
  expect(api.status()).toBe(403);
  expect(await api.json()).toEqual({ ok: false, error: 'two_factor_required' });

  await hydrated(page);
  await page.getByLabel('Your password').fill(admin.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  await expect(page.locator('#backup-codes li')).toHaveCount(10);
  const key = base32Decode((await page.locator('#totp-secret').textContent())!);
  const code = page.getByLabel('2. Enter the 6-digit code from the app');
  await code.fill(totp(key, Date.now(), 4));
  await page.getByRole('button', { name: 'Turn on two-step login' }).click();
  await expect(formAlert(page)).toContainText("That code didn't work");
  await code.fill(totp(key));
  await page.getByRole('button', { name: 'Turn on two-step login' }).click();
  await page.waitForURL(/\/admin\/dashboard/);
  await expect(nav(page).getByRole('link', { name: 'Users, roles & audit' })).toBeVisible();
  expect((await page.request.get('/api/crm/users')).status()).toBe(200);

  // From now on the password alone is not enough.
  await nav(page).getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/admin\/login/);
  await submitSignIn(page, admin.email, admin.password);
  await page.waitForURL(/\/admin\/login\/two-factor/);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/admin\/login/); // no session until the code is given
  await submitSignIn(page, admin.email, admin.password);
  await page.waitForURL(/\/admin\/login\/two-factor/);
  await hydrated(page);
  await page.getByLabel('6-digit code').fill(totp(key));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/\/admin\/dashboard/);
});

test('five wrong passwords lock the account for 15 minutes, with a generic message', async ({ browser }) => {
  const agent = await makeStaff(conn.db, 'sales_agent');
  const page = await browserFor(browser);
  await page.goto('/admin/login');
  for (let i = 0; i < 5; i++) {
    await submitSignIn(page, agent.email, `wrong-password-${i}`);
    await expect(formAlert(page)).toHaveText('Email or password is incorrect.');
  }
  await submitSignIn(page, agent.email, agent.password);
  await expect(formAlert(page)).toContainText('Too many failed attempts. Try again in 15 minutes');
  await expect(page).toHaveURL(/\/admin\/login/);
});

test('a password reset link from the email sets a new password', async ({ browser }) => {
  const agent = await makeStaff(conn.db, 'sales_agent');
  const page = await browserFor(browser);
  await page.goto('/admin/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.waitForURL(/\/admin\/reset$/);
  await hydrated(page);
  await page.getByLabel('Email').fill(agent.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(formNotice(page)).toContainText('If an account exists for that address');

  const mail = await lastMailTo(agent.email);
  expect(mail.subject).toBe('Reset your Galaxy Star CRM password');
  const link = new URL(/https?:\/\/\S+\/admin\/reset\?token=\S+/.exec(mail.text)![0]);
  await page.goto(`${link.pathname}${link.search}`);
  await hydrated(page);
  const password = randomPassword();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Repeat the new password').fill(password);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(formNotice(page)).toContainText('Your password has been changed');

  await page.goto('/admin/login');
  await submitSignIn(page, agent.email, agent.password);
  await expect(formAlert(page)).toHaveText('Email or password is incorrect.');
  await signIn(page, { ...agent, password });
});

test('a deactivated user is signed out on their next request', async ({ browser }) => {
  const admin = await makeStaff(conn.db, 'super_admin');
  const agent = await makeStaff(conn.db, 'sales_agent');
  const page = await browserFor(browser);
  await signIn(page, agent);
  expect(await staff.deactivateUser(conn.db, { id: admin.id, role: 'super_admin' }, agent.id)).toEqual({ ok: true });
  await page.reload();
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get('/api/crm/me')).status()).toBe(401);
  await submitSignIn(page, agent.email, agent.password);
  await expect(formAlert(page)).toHaveText('Email or password is incorrect.');
});

test('an agent gets 403 from Super-Admin-only APIs and the no-access page for other screens', async ({ browser }) => {
  const agent = await makeStaff(conn.db, 'sales_agent');
  const page = await browserFor(browser);
  await signIn(page, agent);
  const me = await page.request.get('/api/crm/me');
  expect(me.status()).toBe(200);
  expect(await me.json()).toMatchObject({ effective: { role: 'sales_agent', readOnly: false }, contactVisible: true });
  for (const path of ['/api/crm/users', '/api/crm/audit']) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: 'forbidden' });
  }
  await page.goto('/admin/lead-capture');
  await expect(page).toHaveURL(/\/admin\/forbidden/);
  await expect(page.getByRole('heading', { name: "You don't have access to that screen" })).toBeVisible();
});

test.describe('an e-mail address that is not staff', () => {
  test('gets the same answer as a wrong password', async ({ browser }) => {
    const page = await browserFor(browser);
    await page.goto('/admin/login');
    await submitSignIn(page, testEmail('stranger'), 'some-password-123');
    await expect(formAlert(page)).toHaveText('Email or password is incorrect.');
  });
});
