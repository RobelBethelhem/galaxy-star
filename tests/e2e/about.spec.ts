// About (src/app/(site)/[locale]/about/page.tsx, About.dc.html): the links into its sections from the menu, the
// footer and the header (#story, #team, #process, #careers, #visit), the hero's figures (the Projects list's), the
// milestones timeline and its keyboard, the careers dialog (focus, Tab, Escape, the scrim), a job application from the
// dialog and one with a CV file through the API (an `applications` row and a private `media` file that /media never
// serves; a file of the wrong type refused), and "Book a meeting" (its days, the design's checks, a lead with a
// `meetings` row for sales, and "Buying from abroad" for the Diaspora desk). Then the Amharic page.
import { desc, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { connect, databaseUrl, type Connection } from '../../scripts/lib/db';
import { ABOUT_SECTIONS } from '../../scripts/seed-mappings';
import { meetingDays, type MeetingRules } from '../../src/lib/site/about';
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

/** The gallery's meeting days as seeded (the page reads them from page_sections). */
const RULES = ABOUT_SECTIONS.find((s) => s.key === 'visit')!.content as unknown as MeetingRules;
/** Monday 2 Nov 2026, 12:00 in Addis Ababa: the QA runner's frozen clock, the design's days. */
const DESIGN_NOW = new Date('2026-11-02T09:00:00Z');

/** Every island on the page has hydrated (React attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['header.hdr .menu-btn', '.tl-rail .tl-y', '#careers .role .btn', '#careers button.lnk', '#visit .day'].every(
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

async function open(page: Page, path = '/about') {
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

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Apply' });
const meeting = (page: Page) => page.locator('#visit .glowb');
const unique = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

test.describe('links into the page', () => {
  test('the About menu opens the page at its sections; the current item is About', async ({ page }) => {
    await freshIp(page);
    await page.goto('/');
    const nav = page.locator('header.hdr .nav > div.nv').nth(3);
    await nav.locator('a.nv-t').hover();
    await nav.locator('.mega a', { hasText: 'Our story' }).click();
    await expect(page).toHaveURL(/\/about#story$/);
    await hydrated(page);
    await expect(page.locator('#story-h')).toBeInViewport();
    const current = page.locator('header.hdr .nav > div.nv > a.nv-t.cur');
    await expect(current).toHaveText('About');
    await expect(current).toHaveAttribute('aria-current', 'page');

    // On the page itself the menu's section links are the bare hashes. The panels open to hover again after the
    // click that brought us here (nav-main.tsx: a new page's nav starts open).
    const links: [string, string, string][] = [
      ['Leadership', '#team', '#team-h'],
      ['How we build', '#process', '#proc-h'],
      ['Careers', '#careers', '#car-h'],
      ['Book a meeting', '#visit', '#visit-h'],
      ['Our story', '#story', '#story-h'],
    ];
    for (const [label, hash, heading] of links) {
      await page.mouse.move(700, 600);
      await nav.locator('a.nv-t').hover();
      const link = nav.locator('.mega a', { hasText: label });
      await expect(link).toHaveAttribute('href', hash);
      await link.click();
      await expect.poll(() => new URL(page.url()).hash).toBe(hash);
      await expect(page.locator(heading)).toBeInViewport();
    }
  });

  test('every section answers its hash on arrival; the header button and the hero lead into the page', async ({
    page,
  }) => {
    const sections: [hash: string, heading: string][] = [
      ['#story', '#story-h'],
      ['#team', '#team-h'],
      ['#process', '#proc-h'],
      ['#careers', '#car-h'],
      ['#visit', '#visit-h'],
    ];
    for (const [hash, heading] of sections) {
      await open(page, `/about${hash}`);
      await expect(page.locator(heading)).toBeInViewport();
    }
    await open(page);
    const cta = page.locator('header.hdr .btn-book');
    await expect(cta).toHaveText('Book a meeting');
    await cta.click();
    await expect(page).toHaveURL(/\/about#visit$/);
    await expect(meeting(page)).toBeInViewport();
    const hero = page.locator('.srch-hero');
    await expect(hero.getByRole('link', { name: 'See our projects' })).toHaveAttribute('href', '/projects');
    await expect(hero.getByRole('link', { name: 'Read our story' })).toHaveAttribute('href', '#story');
    await expect(page.getByRole('link', { name: 'Follow a project under construction' })).toHaveAttribute(
      'href',
      '/projects?status=under-construction',
    );
  });

  test('Home’s footer links to the page and to its careers', async ({ page }) => {
    await freshIp(page);
    await page.goto('/');
    await page.locator('footer').getByRole('link', { name: 'Careers' }).click();
    await expect(page).toHaveURL(/\/about#careers$/);
    await hydrated(page);
    await expect(page.locator('#car-h')).toBeInViewport();
    await page.goto('/');
    await page.locator('footer').getByRole('link', { name: 'About us' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.locator('h1')).toHaveText('We build homes Addis Ababa can trust.');
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the drawer’s buttons lead to the meeting form and close the drawer', async ({ page }) => {
      await open(page);
      await page.locator('header.hdr .menu-btn').click();
      const drawer = page.locator('#mnav');
      await expect(drawer).toHaveClass('mnav open');
      await expect(drawer.locator('.mlinks a.cur')).toHaveText('About us05');
      await drawer.getByRole('link', { name: 'Book a meeting' }).click();
      await expect(drawer).toHaveClass('mnav');
      await expect(page).toHaveURL(/#visit$/);
      await expect(meeting(page)).toBeInViewport();
    });
  });
});

test('the hero’s figures are the Projects list’s; the story counts the delivered projects', async ({ page }) => {
  await open(page);
  await expect(page.locator('.srch-hero .pj-stats > div')).toHaveText([
    '2017Founded in Addis Ababa',
    '8Projects delivered',
    '532Homes handed over',
    '8 / 8Handed over on time',
  ]);
  await page.goto('/projects');
  const stats = page.locator('.srch-hero .pj-stats > div');
  await expect(stats.filter({ hasText: 'Projects delivered' }).locator('b')).toHaveText('8');
  await expect(stats.filter({ hasText: 'Homes handed over' }).locator('b')).toHaveText('532');
  await expect(stats.filter({ hasText: 'on time' }).locator('b')).toHaveText('8 / 8');
  await open(page);
  await expect(page.locator('#story .reveal p.t-body')).toHaveText(/^Eight delivered projects later, that rule/);
  await expect(page.locator('#story .panel')).toHaveText('100%of listed units title-verified before sale');
});

test('timeline: the years, their cards and links, and the arrow keys', async ({ page }) => {
  await open(page);
  const tabs = page.locator('.tl-rail').getByRole('tab');
  const card = page.getByRole('tabpanel');
  await expect(tabs).toHaveText([
    '2017Founded',
    '2019First ground',
    '2021First keys',
    '2022Gerji',
    '2024Offices',
    '2025Record year',
    '2026Four sites',
    '2027Next',
  ]);
  // It opens on this year (2026, the design's `yr: 6`).
  const year = String(new Date(Date.now() + 3 * 3_600_000).getUTCFullYear());
  await expect(tabs.filter({ hasText: year })).toHaveAttribute('aria-selected', 'true');
  await expect(card).toHaveAttribute('aria-label', year);

  await tabs.nth(0).click();
  await expect(tabs.nth(0)).toHaveClass('tl-y done on');
  await expect(tabs.nth(1)).toHaveClass('tl-y');
  await expect(card.locator('h3')).toHaveText('Galaxy Star is founded');
  await expect(card.locator('.kbox')).toHaveCount(0);
  await expect(card.getByRole('link')).toHaveText('How we build →');
  await expect(card.getByRole('link')).toHaveAttribute('href', '#process');
  await expect(card.locator('img')).toHaveAttribute('alt', 'Documents on a desk');

  await tabs.nth(2).click();
  await expect(tabs.nth(1)).toHaveClass('tl-y done');
  await expect(card.locator('h3')).toHaveText('Bole Atlas handed over on time');
  await expect(card.locator('.kbox > div')).toHaveText(['56Homes delivered', 'Feb 2021Handed over on time']);
  await expect(card.getByRole('link')).toHaveAttribute('href', '/projects/bole-atlas-residences');

  // WAI-ARIA tabs: only the chosen year is in the tab order; arrows, Home and End move and choose.
  await expect(tabs.nth(2)).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');
  await tabs.nth(2).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(3)).toBeFocused();
  await expect(card.locator('h3')).toHaveText('Gerji Garden Apartments delivered early');
  await page.keyboard.press('End');
  await expect(tabs.nth(7)).toBeFocused();
  await expect(card.locator('h3')).toHaveText('Summit Park Residences launches');
  await expect(card.getByRole('link')).toHaveText('Join the launch list →');
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(card.locator('h3')).toHaveText('Building four projects at once');
  await page.keyboard.press('Home');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  // Every year's link answers.
  for (const href of [
    '/projects/bole-atlas-residences',
    '/projects/gerji-garden-apartments',
    '/projects/kazanchis-business-tower',
    '/projects?status=ready-to-move',
    '/projects?status=under-construction',
    '/projects/summit-park-residences',
  ]) {
    expect((await page.request.get(href)).status(), href).toBe(200);
  }
  await tabs.nth(5).click();
  await card.getByRole('link', { name: 'Ready-to-move projects →' }).click();
  await expect(page).toHaveURL(/\/projects\?status=ready-to-move$/);
});

test.describe('careers', () => {
  test('the dialog: a role’s title, focus inside, Tab, Escape and the scrim', async ({ page }) => {
    await open(page);
    const roles = page.locator('#careers .role');
    await expect(roles.locator('strong')).toHaveText([
      'Sales advisor',
      'Site engineer',
      'Diaspora relationship manager',
      'Digital marketing specialist',
      'Quantity surveyor',
    ]);
    const apply = page.getByRole('button', { name: 'Apply for Site engineer' });
    await apply.click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.locator('.box2 strong.disp')).toHaveText('Apply · Site engineer');
    const close = d.locator('.box2 .icon-btn');
    await expect(close).toBeFocused();
    // Tab goes round inside the dialog: close, name, contact, link, send, close.
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(d.getByRole('button', { name: 'Send application' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect(apply).toBeFocused();

    const openApplication = page.getByRole('button', { name: 'Send an open application →' });
    await openApplication.click();
    await expect(d.locator('.box2 strong.disp')).toHaveText('Open application');
    await d.getByLabel('Full name *').fill('Hirut Alemayehu');
    await d.locator('.scrim').click({ position: { x: 10, y: 10 } });
    await expect(d).toHaveCount(0);
    await expect(openApplication).toBeFocused();
    // What the visitor typed stays while the page is open.
    await page.getByRole('button', { name: 'Apply for Sales advisor' }).click();
    await expect(d.getByLabel('Full name *')).toHaveValue('Hirut Alemayehu');
    await d.getByRole('button', { name: 'Close' }).last().click();
    await expect(d).toHaveCount(0);
  });

  test('leaving the page with the dialog open closes it', async ({ page }) => {
    await freshIp(page);
    await page.goto('/');
    await page.locator('footer').getByRole('link', { name: 'Careers' }).click();
    await expect(page).toHaveURL(/\/about#careers$/);
    await hydrated(page);
    await page.getByRole('button', { name: 'Apply for Quantity surveyor' }).click();
    await expect(dialog(page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(dialog(page)).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(/\/about#careers$/);
    await hydrated(page);
    await expect(dialog(page)).toHaveCount(0);
  });

  test('an application: the design’s check, the server’s, then an applications row for HR', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Apply for Site engineer' }).click();
    const d = dialog(page);
    const name = d.getByLabel('Full name *');
    const contact = d.getByLabel('Email or phone *');
    const link = d.getByLabel('Link to CV or LinkedIn');
    const send = d.getByRole('button', { name: 'Send application' });

    await send.click();
    await expect(d.locator('.err')).toHaveText('Add your name and an email or phone number.');
    await expect(name).toHaveClass('bad');
    await expect(contact).toHaveClass('bad');
    await expect(name).toBeFocused();
    await name.fill('Hirut Alemayehu');
    await contact.fill('hirut@');
    await send.click();
    await expect(contact).toBeFocused();
    await expect(name).not.toHaveClass('bad');

    const email = `hirut.${unique()}@example.com`;
    await contact.fill(email);
    await link.fill('ftp://example.com/cv.pdf');
    const refused = await submitAndRead(page, () => send.click());
    expect(refused.status).toBe(400);
    await expect(d.locator('.err')).toHaveText('Enter a link starting with https://');
    await expect(link).toHaveClass('bad');
    await expect(link).toBeFocused();

    await link.fill('https://www.linkedin.com/in/example');
    await expect(d.locator('.err')).toHaveCount(0);
    const { status, body } = await submitAndRead(page, () => send.click());
    expect(status).toBe(201);
    expect(body).toEqual({ ok: true, reference: null });
    const done = d.getByRole('status');
    await expect(done.locator('strong')).toHaveText('Application received.');
    await expect(done).toContainText('Our people team replies within five working days.');
    await expect(done.getByRole('button', { name: 'Done' })).toBeFocused();

    const [role] = await conn.db.select().from(t.jobRoles).where(eq(t.jobRoles.title, 'Site engineer'));
    const [app] = await conn.db.select().from(t.applications).where(eq(t.applications.contact, email));
    expect(app).toMatchObject({
      roleId: role!.id,
      name: 'Hirut Alemayehu',
      cvUrl: 'https://www.linkedin.com/in/example',
      cvMediaId: null,
      stage: 'new',
    });
    // Not a sales lead.
    expect(await conn.db.select().from(t.leads).where(eq(t.leads.email, email))).toEqual([]);

    await done.getByRole('button', { name: 'Done' }).click();
    await expect(d).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Apply for Site engineer' })).toBeFocused();
  });

  test('a CV file is stored privately (never served by /media); another file type is refused', async ({ page }) => {
    await open(page);
    const contact = `cv.${unique()}@example.com`;
    // The multipart request submitCapture() sends with a `cv` (src/lib/capture-client.ts), from the page's origin.
    const post = (file: { name: string; type: string; text: string }, who: string) =>
      page.evaluate(
        async ({ file, who }) => {
          const data = new FormData();
          data.set(
            'payload',
            JSON.stringify({
              form: 'job_application',
              locale: 'en',
              page: '/about',
              fields: { name: 'Hirut Alemayehu', contact: who },
            }),
          );
          data.set('cv', new File([file.text], file.name, { type: file.type }));
          const res = await fetch('/api/leads', { method: 'POST', body: data });
          return { status: res.status, body: (await res.json()) as Record<string, unknown> };
        },
        { file, who },
      );

    const pdf = { name: 'cv.pdf', type: 'application/pdf', text: '%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n' };
    const ok = await post(pdf, contact);
    expect(ok).toEqual({ status: 201, body: { ok: true, reference: null } });
    const [app] = await conn.db.select().from(t.applications).where(eq(t.applications.contact, contact));
    expect(app!.roleId).toBeNull(); // an open application
    expect(app!.cvMediaId).not.toBeNull();
    const [file] = await conn.db.select().from(t.media).where(eq(t.media.id, app!.cvMediaId!));
    expect(file).toMatchObject({
      private: true,
      folder: 'private/cv',
      mime: 'application/pdf',
      bytes: pdf.text.length,
    });
    expect(file!.pathname).toMatch(/^private\/cv\/[0-9a-f-]{36}\.pdf$/);
    expect((await page.request.get(file!.url)).status()).toBe(404);
    expect((await page.request.get(`/media/${file!.pathname}`)).status()).toBe(404);

    const other = `cv.${unique()}@example.com`;
    for (const bad of [
      { name: 'cv.txt', type: 'text/plain', text: 'My CV' },
      // The right extension, but not a PDF.
      { name: 'cv.pdf', type: 'application/pdf', text: '<html>not a pdf</html>' },
    ]) {
      const res = await post(bad, other);
      expect(res, bad.text).toEqual({
        status: 400,
        body: { ok: false, errors: { cv: 'Upload a PDF, DOC or DOCX file up to 5 MB.' } },
      });
    }
    expect(await conn.db.select().from(t.applications).where(eq(t.applications.contact, other))).toEqual([]);
  });
});

test.describe('book a meeting', () => {
  test('the design’s days, topics, modes and checks', async ({ page }) => {
    await page.clock.install({ time: DESIGN_NOW });
    await open(page);
    const m = meeting(page);
    await expect(m.locator('.day')).toHaveText([
      'Mon2 Nov',
      'Tue3 Nov',
      'Wed4 Nov',
      'Thu5 Nov',
      'Fri6 Nov',
      'Sat7 Nov',
    ]);
    await expect(m.locator('.day.on')).toHaveText('Tue3 Nov');
    await expect(m.locator('.tchip.on')).toHaveText('Buying a home');
    await expect(m.locator('.seg2 button.on')).toHaveText('At the sales gallery');

    await m.getByRole('button', { name: 'Investment' }).click();
    await expect(m.getByRole('button', { name: 'Investment' })).toHaveAttribute('aria-pressed', 'true');
    await expect(m.getByRole('button', { name: 'Buying a home' })).toHaveClass('tchip');
    await m.getByRole('button', { name: 'Video call' }).click();
    await expect(m.locator('.seg2 button.on')).toHaveText('Video call');
    await m.locator('.day').nth(4).click();
    await expect(m.locator('.day.on')).toHaveText('Fri6 Nov');

    const name = m.getByLabel('Full name *');
    const phone = m.getByLabel('Phone / WhatsApp *');
    await m.getByRole('button', { name: 'Request meeting' }).click();
    await expect(m.locator('.err')).toHaveText('Add your name and a reachable number.');
    await expect(name).toHaveClass('bad');
    await expect(phone).toHaveClass('bad');
    await expect(name).toBeFocused();
    await name.fill('Hirut Alemayehu');
    await phone.fill('0911');
    await m.getByRole('button', { name: 'Request meeting' }).click();
    await expect(phone).toBeFocused();
    await expect(name).not.toHaveClass('bad');
    await expect(m.locator('.mini')).toHaveText('Source: About page · your request goes straight to an advisor.');
  });

  test('a request is a lead with a meeting for sales', async ({ page }) => {
    await open(page);
    const m = meeting(page);
    const days = meetingDays(Date.now(), RULES);
    await expect(m.locator('.day')).toHaveText(days.map((d) => `${d.dow}${d.date}`));
    await m.getByRole('button', { name: 'Investment' }).click();
    await m.locator('.day').nth(2).click();
    await m.getByLabel('Full name *').fill('Dawit Bekele');
    await m.getByLabel('Phone / WhatsApp *').fill('0911 223 344');
    const { status, body } = await submitAndRead(page, () =>
      m.getByRole('button', { name: 'Request meeting' }).click(),
    );
    expect(status).toBe(201);
    expect(body.reference).toMatch(/^GS-\d{6}$/);
    const done = m.getByRole('status');
    await expect(done.getByRole('heading')).toHaveText('Meeting requested.');
    await expect(done.locator('p')).toHaveText(
      `We will confirm your visit on ${days[2]!.dow} ${days[2]!.date} about “investment” on WhatsApp. ` +
        `Reference ${body.reference}.`,
    );

    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
    expect(lead).toMatchObject({
      captureForm: 'meeting',
      name: 'Dawit Bekele',
      phoneE164: '+251911223344',
      page: '/about',
      language: 'en',
      // Sales has no team: unassigned, the sales managers are notified.
      assignedTeamId: null,
      assignedUserId: null,
    });
    expect(lead!.formData).toMatchObject({ topic: 'investment', mode: 'sales_gallery', date: days[2]!.iso });
    const [row] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, body.reference!));
    expect(row).toMatchObject({ topic: 'Investment', type: 'sales_gallery', at: null, status: 'requested' });
  });

  test('“Buying from abroad” goes to the Diaspora desk', async ({ page }) => {
    await open(page, '/am/about');
    const m = meeting(page);
    await m.getByRole('button', { name: 'Buying from abroad' }).click();
    await m.getByRole('button', { name: 'Video call' }).click();
    await m.getByLabel('Full name *').fill('Selam Tesfaye');
    await m.getByLabel('Phone / WhatsApp *').fill('0911 445 566');
    const { status, body } = await submitAndRead(page, () =>
      m.getByRole('button', { name: 'Request meeting' }).click(),
    );
    expect(status).toBe(201);
    await expect(m.getByRole('status').locator('p')).toContainText('We will confirm your video call on ');
    await expect(m.getByRole('status').locator('p')).toContainText('about “buying from abroad” on WhatsApp.');
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, body.reference!));
    expect(lead).toMatchObject({
      captureForm: 'meeting',
      page: '/am/about',
      language: 'am',
      assignedTeamId: 'diaspora-desk',
    });
    const [row] = await conn.db
      .select()
      .from(t.meetings)
      .where(eq(t.meetings.leadId, body.reference!))
      .orderBy(desc(t.meetings.id));
    expect(row).toMatchObject({ topic: 'Buying from abroad', type: 'video', advisorTeamId: 'diaspora-desk' });
  });
});

test('the Amharic page: the Amharic header over the same sections, links kept in /am', async ({ page }) => {
  await open(page, '/am/about');
  await expect(page.locator('header.hdr .nav.am')).toBeAttached();
  await expect(page.locator('h1')).toHaveText('We build homes Addis Ababa can trust.');
  for (const id of ['story', 'team', 'process', 'careers', 'visit'])
    await expect(page.locator(`#${id}`)).toBeAttached();
  await expect(page.locator('.srch-hero').getByRole('link', { name: 'See our projects' })).toHaveAttribute(
    'href',
    '/am/projects',
  );
  await page.locator('.tl-rail .tl-y').nth(1).click();
  await expect(page.getByRole('tabpanel').getByRole('link')).toHaveAttribute(
    'href',
    '/am/projects/bole-atlas-residences',
  );
});
