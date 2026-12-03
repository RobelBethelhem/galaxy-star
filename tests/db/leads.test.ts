// The single lead intake (POST /api/leads) against the test database: one test per HANDOFF §9 row (record, context
// fields, routing), then validation, abuse protection, IDs, duplicates, round-robin, attribution, CVs and the HTTP
// layer. Rebuilds DATABASE_URL_TEST (drop, migrate, seed) before it starts.
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import * as t from '../../src/server/db/schema';
import { handleLeadRequest } from '../../src/server/leads/http';
import { intake, type IntakeMeta, type IntakeResult } from '../../src/server/leads/intake';

const DAY = 86_400_000;
/** An Addis Ababa calendar day, n days from now. */
const day = (n: number) => new Date(Date.now() + n * DAY + 3 * 3_600_000).toISOString().slice(0, 10);

let conn: Connection;
let mediaRoot: string;
const user: Record<string, string> = {};

beforeAll(async () => {
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
  // CVs go to a throwaway media folder (the seed has already copied its sample photos).
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-'));
  process.env.MEDIA_ROOT = mediaRoot;
  delete process.env.TURNSTILE_SECRET_KEY;
  for (const u of await conn.db.select({ id: t.users.id, email: t.users.email }).from(t.users)) {
    user[u.email.split('@')[0]!] = u.id;
  }
});
afterAll(async () => {
  await conn?.close();
  if (mediaRoot) rmSync(mediaRoot, { recursive: true, force: true });
});

let ipCounter = 0;
/** A fresh client IP per submission, so the rate limits only bite where a test wants them to. */
const freshIp = () => `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

type Body = {
  fields?: Record<string, unknown>;
  context?: Record<string, unknown>;
  page?: string;
  locale?: 'en' | 'am';
  attribution?: Record<string, unknown>;
  website?: unknown;
};
function submit(form: string, body: Body = {}, meta: Partial<IntakeMeta> = {}): Promise<IntakeResult> {
  return intake(conn.db, { form, locale: 'en', page: '/', ...body }, { ip: freshIp(), userAgent: 'vitest', ...meta });
}
/** Submits and expects a stored lead; returns it. */
async function submitLead(form: string, body: Body) {
  const res = await submit(form, body);
  expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true });
  expect(res.status).toBe(201);
  const reference = (res.body as { reference: string }).reference;
  expect(reference).toMatch(/^GS-\d{6}$/);
  const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, reference));
  expect(lead, reference).toBeDefined();
  return lead!;
}
const activities = (leadId: string) =>
  conn.db.select().from(t.leadActivities).where(eq(t.leadActivities.leadId, leadId)).orderBy(asc(t.leadActivities.id));
const unitTypeId = async (projectId: string, label: string) =>
  (
    await conn.db
      .select({ id: t.unitTypes.id })
      .from(t.unitTypes)
      .where(and(eq(t.unitTypes.projectId, projectId), eq(t.unitTypes.label, label)))
  )[0]!.id;
const person = { name: 'Abebe Tadesse', phone: '0911 23 45 67' };

describe('HANDOFF §9: every form creates its record, with context and routing', () => {
  it('Properties quick view: every mode → lead with listing, unit type, filters, compared IDs → project team', async () => {
    const bole3 = await unitTypeId('bole', '3 bed');
    const modes = [
      ['request_info', {}],
      ['book_viewing', { date: day(1) }],
      ['brochure', {}],
      ['payment_plan', {}],
      ['waitlist', {}],
    ] as const;
    for (const [form, extra] of modes) {
      const lead = await submitLead(form, {
        page: '/properties?type=apartment&area=Bole',
        fields: { ...person, ...extra },
        context: {
          listingId: 'gs-p-0142',
          unitType: '3 bed',
          floorPlanId: 'b3',
          filters: { type: 'apartment', area: 'Bole', beds: 3, pmax: 25 },
          compared: ['GS-P-0142', 'GS-P-0801', 'GS-P-9999'],
        },
      });
      expect(lead.captureForm).toBe(form);
      expect(lead.listingId).toBe('GS-P-0142');
      expect(lead.projectId).toBe('bole');
      expect(lead.unitTypeId).toBe(bole3);
      expect(lead.floorPlanId).toBe('b3');
      expect(lead.filtersAtSubmit).toEqual({ type: 'apartment', area: 'Bole', beds: 3, pmax: 25 });
      expect(lead.comparedListingIds).toEqual(['GS-P-0142', 'GS-P-0801']);
      expect(lead.assignedTeamId).toBe('bole-sky');
      expect(lead.assignedUserId).toBe(user.hana);
      expect(lead.formData).toMatchObject({ unitType: '3 bed', projectStatus: 'ready_to_move' });
      if (form === 'book_viewing') expect(lead.formData).toMatchObject({ date: day(1) });
    }
  });

  it('Properties → Save search: saved search + nurture lead (no call)', async () => {
    const lead = await submitLead('save_search', {
      page: '/properties?type=villa&area=CMC',
      fields: { contact: 'Meklit@Example.com', frequency: 'weekly' },
      context: { filters: { type: 'villa', area: 'CMC', pmax: 60 } },
    });
    expect(lead).toMatchObject({
      email: 'meklit@example.com',
      assignedTeamId: 'marketing-nurture',
      assignedUserId: null,
    });
    expect(lead.name).toBe('');
    const [search] = await conn.db.select().from(t.savedSearches).where(eq(t.savedSearches.leadId, lead.id));
    expect(search).toMatchObject({
      contact: 'meklit@example.com',
      channel: 'email',
      frequency: 'weekly',
      filters: { type: 'villa', area: 'CMC', pmax: 60 },
    });
  });

  it('Properties → Tell us your brief: lead with filters → sales, unassigned for a manager (notified)', async () => {
    const lead = await submitLead('brief', {
      page: '/properties?type=townhouse',
      fields: { ...person, message: '3 bed in Bole or CMC, parking for two cars' },
      context: { filters: { type: 'townhouse', area: 'CMC', beds: 3 } },
    });
    expect(lead).toMatchObject({ assignedUserId: null, assignedTeamId: null });
    expect(lead.filtersAtSubmit).toEqual({ type: 'townhouse', area: 'CMC', beds: 3 });
    expect(lead.formData).toMatchObject({ message: '3 bed in Bole or CMC, parking for two cars' });
    const notes = await conn.db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.href, `/admin/leads/${lead.id}`));
    expect(notes.map((n) => n.userId)).toEqual([user.selam]);
    expect(notes[0]!.kind).toBe('lead.unassigned');
    expect((await activities(lead.id)).map((a) => a.kind)).toEqual(['created']);
  });

  it('Property detail → Enquire: request info, viewing (day + time) and brochure → project team', async () => {
    for (const [form, extra] of [
      ['request_info', {}],
      ['book_viewing', { date: day(2), time: '11:30' }],
      ['brochure', {}],
    ] as const) {
      const lead = await submitLead(form, {
        page: '/properties/GS-P-0207',
        fields: { ...person, ...extra },
        context: { listingId: 'GS-P-0207', unitType: '2 bed' },
      });
      expect(lead).toMatchObject({ listingId: 'GS-P-0207', projectId: 'sarbet', assignedTeamId: 'sarbet' });
      expect(lead.assignedUserId).toBe(user.yonas);
      expect(lead.unitTypeId).toBe(await unitTypeId('sarbet', '2 bed'));
      if (form === 'book_viewing') expect(lead.formData).toMatchObject({ date: day(2), time: '11:30' });
    }
  });

  it('Projects → project page: selling → project team; coming soon and sold out → nurture', async () => {
    const [sarbet] = await conn.db.select().from(t.projects).where(eq(t.projects.id, 'sarbet'));
    const selling = [
      ['register_interest', {}, {}],
      ['site_visit', { date: day(3) }, {}],
      ['payment_plan', {}, { currency: 'USD' }],
      ['brochure', {}, {}],
    ] as const;
    for (const [form, extra, ctx] of selling) {
      const lead = await submitLead(form, {
        page: `/projects/${sarbet!.slug}`,
        fields: { ...person, ...extra },
        context: { projectId: sarbet!.slug, unitType: '1 bed', ...ctx },
      });
      expect(lead).toMatchObject({ projectId: 'sarbet', assignedTeamId: 'sarbet', assignedUserId: user.yonas });
      expect(lead.unitTypeId).toBe(await unitTypeId('sarbet', '1 bed'));
      expect(lead.formData).toMatchObject({ projectStatus: 'under_construction', unitType: '1 bed', ...ctx });
    }
    const notSelling = [
      ['launch_list', 'summit', 'coming_soon', person],
      ['brochure', 'summit', 'coming_soon', { contact: 'liya@example.com' }],
      ['site_visit', 'summit', 'coming_soon', { ...person, date: day(1) }],
      ['similar_projects', 'gerji', 'sold_out', person],
      ['resale', 'gerji', 'sold_out', person],
    ] as const;
    for (const [form, projectId, status, fields] of notSelling) {
      const lead = await submitLead(form, {
        page: `/projects/${projectId}`,
        fields,
        context: { projectId, unitType: '2 bed' },
      });
      expect(lead, form).toMatchObject({ projectId, assignedTeamId: 'marketing-nurture', assignedUserId: null });
      expect(lead.unitTypeId).toBe(await unitTypeId(projectId, '2 bed'));
      expect(lead.formData).toMatchObject({ projectStatus: status });
    }
  });

  it('Projects → Construction → Follow updates: project follower, no lead (no call)', async () => {
    const before = await conn.db.$count(t.leads);
    for (let i = 0; i < 2; i++) {
      const res = await submit('follow_updates', {
        page: '/projects/bole-sky-residences',
        fields: { contact: '+251 91 555 0101' },
        context: { projectId: 'bole' },
      });
      expect(res).toMatchObject({ status: 201, body: { ok: true, reference: null } });
    }
    const followers = await conn.db.select().from(t.projectFollowers).where(eq(t.projectFollowers.projectId, 'bole'));
    expect(followers.map((f) => f.contact)).toEqual(['+251915550101']);
    expect(await conn.db.$count(t.leads)).toBe(before);

    const unknown = await submit('follow_updates', {
      fields: { contact: 'a@b.co' },
      context: { projectId: 'nowhere' },
    });
    expect(unknown).toMatchObject({ status: 400, body: { ok: false, errors: { projectId: expect.any(String) } } });
  });

  it('Projects → Launch list section: lead with interests → nurture', async () => {
    const lead = await submitLead('launch_list', {
      page: '/projects#launch',
      fields: { name: 'Liya Haile', contact: 'liya.h@example.com', areas: ['Summit', 'CMC'], homeTypes: ['apartment'] },
    });
    expect(lead).toMatchObject({ email: 'liya.h@example.com', phone: null, assignedTeamId: 'marketing-nurture' });
    expect(lead.formData).toMatchObject({ areas: ['Summit', 'CMC'], homeTypes: ['apartment'] });
  });

  it('Home → Price alert: saved search (instant, WhatsApp) + nurture lead', async () => {
    const lead = await submitLead('price_alert', {
      page: '/#properties',
      fields: { contact: '0912 000 111' },
      context: { filters: { filter: 'available', purpose: 'res' } },
    });
    expect(lead).toMatchObject({ phoneE164: '+251912000111', assignedTeamId: 'marketing-nurture' });
    const [search] = await conn.db.select().from(t.savedSearches).where(eq(t.savedSearches.leadId, lead.id));
    expect(search).toMatchObject({ channel: 'whatsapp', frequency: 'instant', contact: '+251912000111' });
    expect(search!.filters).toEqual({ filter: 'available', purpose: 'res' });
  });

  it('Home → Payment plan to WhatsApp: listing, down % and term → project team', async () => {
    const lead = await submitLead('plan_to_whatsapp', {
      page: '/#plan',
      fields: { phone: '+251 911 777 888' },
      context: { listingId: 'GS-P-0143', downPercent: 30, termMonths: 36 },
    });
    expect(lead).toMatchObject({ listingId: 'GS-P-0143', projectId: 'bole', assignedTeamId: 'bole-sky', name: '' });
    expect(lead.formData).toMatchObject({ downPercent: 30, termMonths: 36, unitType: '2 bed' });

    const missing = await submit('plan_to_whatsapp', { fields: { phone: '0911777888' }, context: {} });
    expect(missing).toMatchObject({ status: 400, body: { errors: { downPercent: expect.any(String) } } });
  });

  it('Home → Contact: general enquiry with intent, budget, purpose and consent → sales', async () => {
    const lead = await submitLead('general_enquiry', {
      page: '/#contact',
      fields: {
        intent: 'view',
        name: 'Hirut Alemayehu',
        dialCode: '+251',
        phone: '93 111 0808',
        email: 'Hirut@Example.com',
        interest: 'Bole Sky Residences',
        budget: '20m_40m',
        purpose: 'investment',
        date: day(4),
        timeOfDay: 'afternoon',
        message: 'Corner unit if possible',
        consent: true,
      },
    });
    expect(lead).toMatchObject({
      phone: '+251 93 111 0808',
      phoneE164: '+251931110808',
      email: 'hirut@example.com',
      budgetMinEtb: 20_000_000,
      budgetMaxEtb: 40_000_000,
      purpose: 'investment',
      consentWhatsapp: true,
      consentPhone: true,
      consentEmail: true,
      assignedUserId: null,
      assignedTeamId: null,
      country: 'Ethiopia',
    });
    expect(lead.consentAt).toBeInstanceOf(Date);
    expect(lead.formData).toMatchObject({ intent: 'view', timeOfDay: 'afternoon', interest: 'Bole Sky Residences' });

    const abroad = await submitLead('general_enquiry', {
      page: '/#contact',
      fields: { intent: 'info', name: 'Sara Bekele', dialCode: '+1', phone: '202 555 0143', consent: true },
    });
    expect(abroad).toMatchObject({
      phoneE164: '+12025550143',
      assignedTeamId: 'diaspora-desk',
      country: 'United States',
    });

    const noConsent = await submit('general_enquiry', { fields: { intent: 'info', ...person } });
    expect(noConsent).toMatchObject({
      status: 400,
      body: { errors: { consent: 'Please confirm we may contact you.' } },
    });
  });

  it('Diaspora → Consultation: lead + meeting (country, time zone, budget, slot) → Diaspora desk', async () => {
    const lead = await submitLead('diaspora_consultation', {
      page: '/diaspora#book',
      fields: {
        name: 'Yared Wolde',
        phone: '+44 7700 900123',
        email: 'yared@example.com',
        timeZone: 'Europe/London',
        city: 'London',
        country: 'United Kingdom',
        channel: 'zoom',
        budget: '100k_250k',
        date: day(5),
        time: '14:00',
      },
    });
    expect(lead).toMatchObject({
      assignedTeamId: 'diaspora-desk',
      timeZone: 'Europe/London',
      country: 'United Kingdom',
      location: 'London, United Kingdom',
    });
    expect(lead.formData).toMatchObject({ channel: 'zoom', budget: '100k_250k', date: day(5), time: '14:00' });
    const [meeting] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, lead.id));
    expect(meeting).toMatchObject({
      type: 'video',
      status: 'requested',
      timeZone: 'Europe/London',
      advisorTeamId: 'diaspora-desk',
    });
    expect(meeting!.at!.toISOString()).toBe(new Date(`${day(5)}T11:00:00.000Z`).toISOString());
    // An Ethiopian number on the Diaspora page still goes to the desk (the form and the page match).
    const local = await submitLead('diaspora_consultation', {
      page: '/am/diaspora',
      locale: 'am',
      fields: { ...person, timeZone: 'Africa/Addis_Ababa', date: day(1), time: '10:00' },
    });
    expect(local).toMatchObject({ assignedTeamId: 'diaspora-desk', language: 'am' });
  });

  it('About → Book a meeting: lead + meeting → sales; the diaspora topic → Diaspora desk', async () => {
    const lead = await submitLead('meeting', {
      page: '/about#visit',
      fields: { ...person, topic: 'buying_home', mode: 'sales_gallery', date: day(2) },
    });
    expect(lead).toMatchObject({ assignedTeamId: null, assignedUserId: null });
    expect(lead.formData).toMatchObject({ topic: 'buying_home', mode: 'sales_gallery', date: day(2) });
    const [meeting] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, lead.id));
    expect(meeting).toMatchObject({ topic: 'Buying a home', type: 'sales_gallery', at: null, status: 'requested' });

    const abroad = await submitLead('meeting', {
      page: '/about#visit',
      fields: { ...person, topic: 'from_abroad', mode: 'video', date: day(2) },
    });
    expect(abroad.assignedTeamId).toBe('diaspora-desk');
    const [m2] = await conn.db.select().from(t.meetings).where(eq(t.meetings.leadId, abroad.id));
    expect(m2).toMatchObject({ topic: 'Buying from abroad', type: 'video', advisorTeamId: 'diaspora-desk' });
  });

  it('Insights → Monthly brief: subscriber (+ one nurture lead per new subscription)', async () => {
    const [article] = await conn.db.select({ id: t.articles.id, slug: t.articles.slug }).from(t.articles).limit(1);
    const body = {
      page: `/insights/${article!.slug}`,
      fields: { contact: 'Samuel@Example.com', topics: ['market', 'guides'], frequency: 'monthly' },
      context: { articleId: article!.slug },
    };
    const first = await submit('monthly_brief', body);
    expect(first).toMatchObject({ status: 201, body: { ok: true, reference: expect.stringMatching(/^GS-\d{6}$/) } });
    const [sub] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.contact, 'samuel@example.com'));
    expect(sub).toMatchObject({
      contactType: 'email',
      topics: ['market', 'guides'],
      frequency: 'monthly',
      sourceArticleId: article!.id,
      sourcePage: `/insights/${article!.slug}`,
      language: 'en',
      unsubscribedAt: null,
    });
    const reference = (first.body as { reference: string }).reference;
    const [lead] = await conn.db.select().from(t.leads).where(eq(t.leads.id, reference));
    expect(lead).toMatchObject({ captureForm: 'monthly_brief', assignedTeamId: 'marketing-nurture' });

    // Changing preferences later updates the subscriber without a second lead.
    const leadsBefore = await conn.db.$count(t.leads);
    const again = await submit('monthly_brief', { ...body, fields: { ...body.fields, frequency: 'every_article' } });
    expect(again.body).toEqual({ ok: true, reference: null });
    expect(await conn.db.$count(t.leads)).toBe(leadsBefore);
    expect(await conn.db.$count(t.subscribers, eq(t.subscribers.contact, 'samuel@example.com'))).toBe(1);
    const [updated] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.id, sub!.id));
    expect(updated!.frequency).toBe('every_article');
  });

  it('Insights → Media kit: media request for Communications, not a lead', async () => {
    const before = await conn.db.$count(t.leads);
    const res = await submit('media_kit', { page: '/insights#press', fields: { email: 'Desk@Publication.com' } });
    expect(res).toMatchObject({ status: 201, body: { ok: true, reference: null } });
    expect(await conn.db.$count(t.leads)).toBe(before);
    const [request] = await conn.db.select().from(t.mediaRequests).orderBy(desc(t.mediaRequests.id)).limit(1);
    expect(request).toMatchObject({ email: 'desk@publication.com', status: 'waiting', name: '' });
    const [note] = await conn.db.select().from(t.notifications).where(eq(t.notifications.kind, 'media.request'));
    expect(note!.userId).toBe(user.mekdes); // the Communications team

    const bad = await submit('media_kit', { fields: { email: 'not-an-email' } });
    expect(bad).toMatchObject({ status: 400, body: { errors: { email: 'Enter a work email.' } } });
  });

  it('About → Careers: application for HR (role or open), not a lead', async () => {
    const [role] = await conn.db.select().from(t.jobRoles).orderBy(asc(t.jobRoles.sort)).limit(1);
    const before = await conn.db.$count(t.leads);
    const res = await submit('job_application', {
      page: '/about#careers',
      fields: { name: 'Applicant A', contact: '0911 22 33 44', cvUrl: 'https://www.linkedin.com/in/example' },
      context: { roleId: role!.id },
    });
    expect(res).toMatchObject({ status: 201, body: { ok: true, reference: null } });
    const open = await submit('job_application', { fields: { name: 'Applicant B', contact: 'b@example.com' } });
    expect(open.status).toBe(201);
    expect(await conn.db.$count(t.leads)).toBe(before);
    // The seed has CrmCompany's sample applicants ("[Applicant A]"…): only this test's two.
    const apps = await conn.db
      .select()
      .from(t.applications)
      .where(inArray(t.applications.name, ['Applicant A', 'Applicant B']))
      .orderBy(asc(t.applications.id));
    expect(apps).toHaveLength(2);
    expect(apps[0]).toMatchObject({
      roleId: role!.id,
      name: 'Applicant A',
      contact: '+251911223344',
      cvUrl: 'https://www.linkedin.com/in/example',
      cvMediaId: null,
      stage: 'new',
    });
    expect(apps[1]).toMatchObject({ roleId: null, contact: 'b@example.com' });
  });
});

describe('validation', () => {
  it('returns 400 with a short message per field', async () => {
    const res = await submit('request_info', { fields: { name: 'A', phone: '12', email: 'nope' } });
    expect(res).toEqual({
      status: 400,
      body: {
        ok: false,
        errors: {
          name: 'Please enter your name.',
          phone: 'Enter a number we can reach you on.',
          email: 'Enter a valid email.',
        },
      },
      headers: undefined,
    });
  });

  it('checks phone numbers, contacts and days even when other fields fail', async () => {
    const res = await submit('book_viewing', { fields: { phone: '+251 91 123', date: day(-2) } });
    expect(res.body).toEqual({
      ok: false,
      errors: {
        name: 'Please enter your name.',
        phone: 'Enter a number we can reach you on.',
        date: 'Pick a day from today on.',
      },
    });
    const contact = await submit('save_search', { fields: { contact: '1234567', frequency: 'daily' } });
    expect(contact.body).toEqual({ ok: false, errors: { contact: 'Enter a WhatsApp number or email.' } });
  });

  it('treats empty strings as missing and ignores unknown fields', async () => {
    const lead = await submitLead('request_info', { fields: { ...person, email: '', message: '  ', admin: true } });
    expect(lead.email).toBeNull();
    expect(lead.formData).toEqual({});
  });

  it('rejects unknown forms, the CRM-only form and malformed requests', async () => {
    expect(await submit('nope')).toMatchObject({ status: 400, body: { error: 'unknown_form' } });
    expect(await submit('manual')).toMatchObject({ status: 400, body: { error: 'unknown_form' } });
    const malformed = await intake(conn.db, 'hello', { ip: freshIp() });
    expect(malformed).toMatchObject({ status: 400, body: { error: 'invalid_request' } });
  });

  it('drops unknown context IDs instead of failing', async () => {
    const lead = await submitLead('request_info', {
      fields: person,
      context: { listingId: 'GS-P-9999', projectId: 'nowhere', unitType: '9 bed', floorPlanId: 'zz', compared: ['X'] },
    });
    expect(lead).toMatchObject({
      listingId: null,
      projectId: null,
      unitTypeId: null,
      floorPlanId: null,
      comparedListingIds: null,
    });
    // No project: the project-team default leaves it for a sales manager.
    expect(lead.assignedTeamId).toBeNull();
  });
});

describe('abuse protection', () => {
  it('accepts and drops a filled honeypot', async () => {
    const before = await conn.db.$count(t.leads);
    const res = await submit('request_info', { fields: person, website: 'https://spam.example' });
    expect(res).toMatchObject({ status: 201, body: { ok: true, reference: expect.stringMatching(/^GS-\d{6}$/) } });
    expect(await conn.db.$count(t.leads)).toBe(before);
  });

  it('rate-limits per IP and form: 5 a minute, then 429 with Retry-After', async () => {
    const ip = '203.0.113.7';
    const now = new Date();
    for (let i = 0; i < 5; i++) {
      const res = await submit('price_alert', { fields: { contact: `a${i}@example.com` } }, { ip, now });
      expect(res.status).toBe(201);
    }
    const blocked = await submit('price_alert', { fields: { contact: 'a6@example.com' } }, { ip, now });
    expect(blocked).toMatchObject({ status: 429, body: { ok: false, error: 'rate_limited' } });
    expect(Number(blocked.headers!['Retry-After'])).toBeGreaterThan(0);
    // Another form from the same IP, and the next minute, are fine.
    expect((await submit('brief', { fields: person }, { ip, now })).status).toBe(201);
    const later = new Date(now.getTime() + 61_000);
    expect((await submit('price_alert', { fields: { contact: 'a7@example.com' } }, { ip, now: later })).status).toBe(
      201,
    );
  });

  it('rate-limits 30 an hour', async () => {
    const ip = '203.0.113.8';
    const start = Date.now();
    let last: IntakeResult | undefined;
    for (let i = 0; i < 31; i++) {
      // Six submissions a minute would trip the minute window: space them out.
      last = await submit('waitlist', { fields: person }, { ip, now: new Date(start + i * 15_000) });
      if (i < 30) expect(last.status, `submission ${i + 1}`).toBe(201);
    }
    expect(last).toMatchObject({ status: 429 });
  });

  it('returns 403 when the form is switched off in the CRM', async () => {
    await conn.db.update(t.formSettings).set({ enabled: false }).where(eq(t.formSettings.formKey, 'resale'));
    try {
      const res = await submit('resale', { fields: person, context: { projectId: 'gerji' } });
      expect(res).toMatchObject({ status: 403, body: { ok: false, error: 'form_disabled' } });
    } finally {
      await conn.db.update(t.formSettings).set({ enabled: true }).where(eq(t.formSettings.formKey, 'resale'));
    }
  });
});

describe('lead records', () => {
  it('numbers leads GS-000000 from the counter, one up each time', async () => {
    const counter = async () =>
      (await conn.db.select().from(t.idCounters).where(eq(t.idCounters.name, 'lead')))[0]!.value;
    const before = await counter();
    const a = await submitLead('brief', { fields: person });
    const b = await submitLead('brief', { fields: person });
    expect(a.id).toBe(`GS-${String(before + 1).padStart(6, '0')}`);
    expect(b.id).toBe(`GS-${String(before + 2).padStart(6, '0')}`);
    expect(await counter()).toBe(before + 2);
  });

  it('keeps the visitor’s phone text and stores E.164', async () => {
    const lead = await submitLead('brief', { fields: { name: 'Sara', phone: '+251 (0) 911-555 222' } });
    expect(lead.phone).toBe('+251 (0) 911-555 222');
    expect(lead.phoneE164).toBe('+251911555222');
  });

  it('flags a repeat phone or email within 30 days as a duplicate of the first lead', async () => {
    const first = await submitLead('brief', { fields: { name: 'Dup One', phone: '0944 100 200' } });
    expect(first.duplicateOf).toBeNull();
    const byPhone = await submitLead('request_info', { fields: { name: 'Dup Two', phone: '+251944100200' } });
    expect(byPhone.duplicateOf).toBe(first.id);
    const third = await submitLead('brief', {
      fields: { name: 'Dup Three', phone: '0944 100 201', email: 'dup@example.com' },
    });
    const byEmail = await submitLead('save_search', { fields: { contact: 'DUP@example.com', frequency: 'daily' } });
    expect(byEmail.duplicateOf).toBe(third.id);
    // Past the window it is a new lead again.
    const later = await submit(
      'brief',
      { fields: { name: 'Dup Four', phone: '0944 100 200' } },
      { now: new Date(Date.now() + 31 * DAY) },
    );
    const [lead] = await conn.db
      .select()
      .from(t.leads)
      .where(eq(t.leads.id, (later.body as { reference: string }).reference));
    expect(lead!.duplicateOf).toBeNull();
  });

  it('round-robins within the project team, advancing teams.rr_cursor', async () => {
    await conn.db.insert(t.teamMembers).values({ teamId: 'bole-sky', userId: user.dawit!, sort: 1 });
    const cursor = async () => (await conn.db.select().from(t.teams).where(eq(t.teams.id, 'bole-sky')))[0]!.rrCursor;
    const start = await cursor();
    const owners: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const lead = await submitLead('request_info', { fields: person, context: { listingId: 'GS-P-0151' } });
      owners.push(lead.assignedUserId);
    }
    expect(await cursor()).toBe(start + 4);
    const members = [user.hana, user.dawit];
    expect(owners).toEqual([0, 1, 2, 3].map((i) => members[(start + i) % 2]));
  });

  it('writes the activity timeline, the audit event and a notification for the assignee', async () => {
    const lead = await submitLead('register_interest', { fields: person, context: { projectId: 'sarbet' } });
    const acts = await activities(lead.id);
    expect(acts.map((a) => a.kind)).toEqual(['created', 'assignment']);
    expect(acts[1]!.body).toBe(
      'Assigned to Yonas Kebede · Sarbet team (Project leads round-robin within each project team)',
    );
    expect(acts.every((a) => a.byUserId === null)).toBe(true);
    const audit = await conn.db.select().from(t.auditEvents).where(eq(t.auditEvents.entityId, lead.id));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'lead.assigned', entity: 'lead', userId: null });
    expect(audit[0]!.after).toMatchObject({ userId: user.yonas, teamId: 'sarbet' });
    const notes = await conn.db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.href, `/admin/leads/${lead.id}`));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: user.yonas, kind: 'lead.new' });
    expect(notes[0]!.title).toContain(lead.id);
  });

  it('notifies every member when a lead goes to a desk', async () => {
    await conn.db.insert(t.teamMembers).values({ teamId: 'marketing-nurture', userId: user.liya!, sort: 1 });
    const lead = await submitLead('launch_list', { fields: { name: 'Hiwot', contact: 'hiwot@example.com' } });
    const notes = await conn.db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.href, `/admin/leads/${lead.id}`));
    expect(notes.map((n) => n.userId).sort()).toEqual([user.mekdes, user.liya].sort());
  });

  it('attributes the source and campaign (first touch, else last), landing page, referrer and device', async () => {
    // Without a visitor (an old tab, no capture), the form's own attribution is classified. Each submission is a new
    // person: the same phone again would keep its first lead's original source (tests/db/attribution.test.ts).
    const someone = (n: number) => ({ name: 'Abebe Tadesse', phone: `0911 55 00 ${String(n).padStart(2, '0')}` });
    const lead = await submitLead('request_info', {
      fields: someone(1),
      attribution: {
        utmFirst: { source: 'Instagram', medium: 'paid_social', campaign: 'bole-sky-oct' },
        utmLast: { source: 'google', medium: 'cpc' },
        landingPage: '/?utm_source=instagram',
        referrer: 'https://l.instagram.com/',
      },
    });
    expect(lead).toMatchObject({
      source: 'instagram',
      channel: 'paid_social',
      campaign: 'bole-sky-oct',
      latestSource: 'google',
      latestChannel: 'paid_search',
      utmFirst: { source: 'Instagram', medium: 'paid_social', campaign: 'bole-sky-oct' },
      utmLast: { source: 'google', medium: 'cpc' },
      landingPage: '/?utm_source=instagram',
      referrer: 'https://l.instagram.com/',
      device: 'desktop',
    });
    const lastOnly = await submitLead('brief', { fields: someone(2), attribution: { utmLast: { source: 'tiktok' } } });
    expect(lastOnly).toMatchObject({ source: 'tiktok', utmFirst: null });
    const unknown = await submitLead('brief', {
      fields: someone(3),
      attribution: { utmFirst: { source: 'newsletter' } },
    });
    expect(unknown).toMatchObject({ source: 'other', sourceDetail: 'newsletter' });
    const direct = await submitLead('brief', { fields: someone(4) });
    expect(direct).toMatchObject({
      source: 'website',
      channel: 'direct',
      campaign: null,
      utmFirst: null,
      utmLast: null,
    });
  });
});

describe('CV uploads', () => {
  const pdf = (bytes: number) => {
    const b = new Uint8Array(bytes);
    b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // %PDF-1.7
    return b;
  };

  it('stores a CV as a private media file and links it to the application', async () => {
    const res = await submit(
      'job_application',
      { fields: { name: 'Applicant C', contact: 'c@example.com' } },
      { file: { name: 'My CV.pdf', type: 'application/pdf', bytes: pdf(2048) } },
    );
    expect(res.status).toBe(201);
    const [app] = await conn.db.select().from(t.applications).where(eq(t.applications.name, 'Applicant C'));
    const [file] = await conn.db.select().from(t.media).where(eq(t.media.id, app!.cvMediaId!));
    expect(file).toMatchObject({
      private: true,
      approvedForWeb: false,
      kind: 'document',
      mime: 'application/pdf',
      bytes: 2048,
      folder: 'private/cv',
    });
    expect(file!.pathname).toMatch(/^private\/cv\/[0-9a-f-]{36}\.pdf$/);
    expect(existsSync(join(mediaRoot, ...file!.pathname.split('/')))).toBe(true);
  });

  it('rejects an oversized or wrong-type CV and stores nothing', async () => {
    const before = await conn.db.$count(t.applications);
    const cvDir = join(mediaRoot, 'private', 'cv');
    const files = () => (existsSync(cvDir) ? readdirSync(cvDir).length : 0);
    const filesBefore = files();
    const cases = [
      { name: 'big.pdf', type: 'application/pdf', bytes: pdf(5 * 1024 * 1024 + 1) },
      { name: 'cv.txt', type: 'text/plain', bytes: new TextEncoder().encode('hello') },
      { name: 'fake.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('MZ not a pdf') },
    ];
    for (const file of cases) {
      const res = await submit(
        'job_application',
        { fields: { name: 'Applicant D', contact: 'd@example.com' } },
        { file },
      );
      expect(res, file.name).toMatchObject({ status: 400, body: { errors: { cv: expect.any(String) } } });
    }
    expect(await conn.db.$count(t.applications)).toBe(before);
    expect(files()).toBe(filesBefore);
  });
});

describe('POST /api/leads (HTTP layer)', () => {
  const url = 'http://localhost:3000/api/leads';
  const post = (body: BodyInit, headers: Record<string, string> = {}) =>
    handleLeadRequest(
      conn.db,
      new Request(url, {
        method: 'POST',
        body,
        headers: { origin: 'http://localhost:3000', 'x-real-ip': freshIp(), ...headers },
      }),
    );
  const jsonBody = (form: string, fields: Record<string, unknown>) =>
    JSON.stringify({ form, locale: 'en', page: '/properties', fields });

  it('accepts a same-site JSON submission', async () => {
    const res = await post(jsonBody('brief', person), { 'content-type': 'application/json' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ ok: true, reference: expect.stringMatching(/^GS-\d{6}$/) });
  });

  it('rejects cross-site requests, other content types, oversized and malformed bodies', async () => {
    const cross = await post(jsonBody('brief', person), {
      'content-type': 'application/json',
      origin: 'https://evil.example',
    });
    expect(cross.status).toBe(403);
    expect(await cross.json()).toEqual({ ok: false, error: 'forbidden_origin' });
    const fetchSite = await post(jsonBody('brief', person), {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
    });
    expect(fetchSite.status).toBe(403);
    expect((await post('name=x', { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(415);
    const huge = JSON.stringify({ form: 'brief', fields: { ...person, message: 'x'.repeat(40_000) } });
    expect((await post(huge, { 'content-type': 'application/json' })).status).toBe(413);
    expect((await post('{nope', { 'content-type': 'application/json' })).status).toBe(400);
  });

  it('accepts a multipart job application with a CV', async () => {
    const data = new FormData();
    data.set(
      'payload',
      JSON.stringify({ form: 'job_application', fields: { name: 'Applicant E', contact: 'e@example.com' } }),
    );
    const docx = new Uint8Array(1024);
    docx.set([0x50, 0x4b, 0x03, 0x04]);
    data.set('cv', new File([docx], 'cv.docx', { type: 'application/octet-stream' }));
    const res = await post(data);
    expect(res.status).toBe(201);
    const [app] = await conn.db.select().from(t.applications).where(eq(t.applications.name, 'Applicant E'));
    const [file] = await conn.db.select().from(t.media).where(eq(t.media.id, app!.cvMediaId!));
    expect(file).toMatchObject({ private: true, mime: expect.stringContaining('wordprocessingml') });
  });

  it('keeps a mixed-case multipart boundary intact (as curl and browsers send it)', async () => {
    const boundary = '----GsBoundaryAbC123xYz';
    const payload = JSON.stringify({
      form: 'job_application',
      fields: { name: 'Applicant F', contact: 'f@example.com' },
    });
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="payload"',
      '',
      payload,
      `--${boundary}`,
      'Content-Disposition: form-data; name="cv"; filename="cv.pdf"',
      'Content-Type: application/pdf',
      '',
      '%PDF-1.7 test',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const res = await post(body, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    expect(res.status).toBe(201);
    const [app] = await conn.db.select().from(t.applications).where(eq(t.applications.name, 'Applicant F'));
    expect(app!.cvMediaId).not.toBeNull();
  });
});
