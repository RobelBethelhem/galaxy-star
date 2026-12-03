// Insights & newsroom against the test database (design/CrmContent.dc.html; docs/qa/crm-content/README.md "What
// saves"): "+ New article", "Save draft" / "Save & schedule" / "Publish changes" (fields, address, body blocks, call to
// action, SEO, switches, workflow and publication time), the cover upload (checked, re-encoded, alt text required),
// scheduled articles published at their time, the subscribers' CSV, the audit trail and its wording, and the roles
// (Website content & media: f e v n e v). Every seeded article's body survives the editor's block format unchanged.
// Rebuilds DATABASE_URL_TEST before it starts (run it with its own TEST_DB_NAME next to other agents' runs).
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { articleBlockOf, editBlockOf, newBlock, TITLE_SUFFIX } from '../../src/lib/crm/content';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import { addisDate } from '../../src/lib/crm/time';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import { scheduleBrief, sendDueBriefs, unsubscribe, verifyUnsubscribe } from '../../src/server/content/brief';
import {
  createArticle,
  publishDueArticles,
  saveArticle,
  setArticleRevalidator,
  subscribersCsv,
  uploadArticlePhoto,
  type ArticleOutcome,
} from '../../src/server/content/manage';
import { loadContent } from '../../src/server/content/screen';
import * as t from '../../src/server/db/schema';
import type { UploadedFile } from '../../src/server/media/upload';
import { auditPage } from '../../src/server/reports/audit-log';
import { makeStaff } from '../support/crm-auth';

let conn: Connection;
let mediaRoot: string;
let outbox: string;
const refreshed: string[][] = [];
const env = { media: process.env.MEDIA_ROOT, mail: process.env.MAIL_OUTBOX, secret: process.env.BETTER_AUTH_SECRET };

beforeAll(async () => {
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-content-'));
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-content-'));
  process.env.MEDIA_ROOT = mediaRoot;
  process.env.MAIL_OUTBOX = outbox;
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-for-unsubscribe-links-0123456789';
  setArticleRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setArticleRevalidator();
  for (const [k, v] of [
    ['MEDIA_ROOT', env.media],
    ['MAIL_OUTBOX', env.mail],
    ['BETTER_AUTH_SECRET', env.secret],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await conn?.close();
  rmSync(mediaRoot, { recursive: true, force: true });
  rmSync(outbox, { recursive: true, force: true });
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
const ok = (r: ArticleOutcome) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<ArticleOutcome, { ok: true }>;
};
const refused = (r: { ok: boolean }, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<ArticleOutcome, { ok: false }>;
};
const article = async (id: string) => (await conn.db.select().from(t.articles).where(eq(t.articles.id, id)))[0]!;
const events = (id: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(and(eq(t.auditEvents.entity, 'article'), eq(t.auditEvents.entityId, id)))
    .orderBy(t.auditEvents.id);
async function jpeg(width = 1800, height = 1200): Promise<UploadedFile> {
  const bytes = await sharp({ create: { width, height, channels: 3, background: { r: 40, g: 90, b: 160 } } })
    .jpeg({ quality: 80 })
    .withExif({ IFD0: { Make: 'TestCam' } })
    .toBuffer();
  return { name: 'cover.jpg', type: 'image/jpeg', bytes: new Uint8Array(bytes) };
}
const later = (ms: number) => new Date(Date.now() + ms);
const addis = (d: Date) => ({
  date: addisDate(d),
  time: new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(11, 16),
});

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let marketing: CrmUser;
let viewer: CrmUser;
let editor: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager');
  agent = await crmUser('sales_agent');
  marketing = await crmUser('marketing');
  viewer = await crmUser('viewer');
  editor = await crmUser('content_editor', 'Hana Content');
});

describe('the editor’s block format', () => {
  it('keeps every seeded article’s body exactly as stored', async () => {
    const rows = await conn.db.select({ id: t.articles.id, body: t.articles.body }).from(t.articles);
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) {
      const back = r.body.en.map(editBlockOf).map(articleBlockOf);
      expect(back, r.id).toEqual(r.body.en);
    }
  });

  it('turns typed text into blocks and refuses empty ones', () => {
    expect(articleBlockOf({ kind: 'list', src: 'One\n\n Two \n' })).toEqual({ type: 'list', items: ['One', 'Two'] });
    expect(articleBlockOf({ kind: 'key_figures', src: '48% | Overall progress\nFrom 16.2M | 2 bed' })).toEqual({
      type: 'key_figures',
      items: [
        { value: '48%', label: 'Overall progress' },
        { value: 'From 16.2M', label: '2 bed' },
      ],
    });
    expect(articleBlockOf({ kind: 'paragraph', src: '  ' })).toHaveProperty('error');
    expect(articleBlockOf(newBlock('paragraph', { button: '', href: '' }))).toHaveProperty('error');
    expect(articleBlockOf({ kind: 'image', src: 'A caption' })).toHaveProperty('error');
    expect(articleBlockOf({ kind: 'cta', src: 'See them', button: 'Browse', href: '' })).toHaveProperty('error');
  });
});

describe('roles', () => {
  it('lets Super Admin, Marketing and Content Editors write; refuses the others and "View as"', async () => {
    for (const u of [manager, agent, viewer, asUser({ ...admin.actor }, true)]) {
      refused(await createArticle(conn.db, u), 403);
      refused(await saveArticle(conn.db, u, 'a01', { brief: true }), 403);
      refused(await uploadArticlePhoto(conn.db, u, 'a01', await jpeg(), 'x'), 403);
    }
    refused(await subscribersCsv(conn.db, manager), 403);
    const d = await loadContent(conn.db, viewer);
    expect(d.perms).toEqual({ create: false, edit: false });
    expect((await loadContent(conn.db, editor)).perms).toEqual({ create: true, edit: true });
  });
});

describe('an article from draft to published and back', () => {
  let id = '';
  let cover = '';

  it('"+ New article" creates a hidden draft with the next ID and its own address', async () => {
    const r = ok(await createArticle(conn.db, editor));
    expect(r).toMatchObject({ status: 201, id: 'x01', slug: 'untitled-article', articleStatus: 'draft' });
    id = r.id!;
    const a = await article(id);
    expect(a).toMatchObject({ status: 'draft', publishAt: null, category: 'guides', featured: false });
    expect(a.title.en).toBe('Untitled article');
    const second = ok(await createArticle(conn.db, marketing));
    expect(second).toMatchObject({ id: 'x02', slug: 'untitled-article-2' });
    expect((await events(id)).map((e) => e.action)).toEqual(['article.created']);
    expect(refreshed).toEqual([]);
    const d = await loadContent(conn.db, editor);
    expect(d.articles.find((x) => x.id === id)).toMatchObject({ st: 'draft', slugFixed: false, date: '' });
  });

  it('saves a draft: the address follows the title, the website is not refreshed', async () => {
    const before = await article(id);
    const r = ok(
      await saveArticle(conn.db, editor, id, {
        version: before.updatedAt.toISOString(),
        title: 'Buying off-plan: a checklist',
        excerpt: 'What to check before you sign.',
        cat: 'guides',
        blocks: [
          { kind: 'lead', src: 'Six things to check before you sign.' },
          { kind: 'list', src: 'Title deed\nPermit\nPayment plan' },
          { kind: 'cta', src: 'Ready to look?', button: 'Browse properties', href: '/properties' },
        ],
        ctaBtn: 'See off-plan projects',
        ctaTo: '/projects?status=under-construction',
      }),
    );
    expect(r).toMatchObject({ message: 'Saved', slug: 'buying-off-plan-a-checklist', articleStatus: 'draft' });
    const a = await article(id);
    expect(a.slug).toBe('buying-off-plan-a-checklist');
    expect(a.body.en).toEqual([
      { type: 'lead', text: 'Six things to check before you sign.' },
      { type: 'list', items: ['Title deed', 'Permit', 'Payment plan'] },
      {
        type: 'cta',
        text: 'Ready to look?',
        button: 'See off-plan projects',
        href: '/projects?status=under-construction',
      },
    ]);
    expect(a.cta).toEqual({ button: 'See off-plan projects', href: '/projects?status=under-construction' });
    expect(a.readMinutes).toBe(2);
    expect(refreshed).toEqual([]);
    // The old version is refused (someone saved since).
    refused(
      await saveArticle(conn.db, editor, id, { version: before.updatedAt.toISOString(), brief: true }),
      409,
      'stale',
    );
  });

  it('refuses links outside the website and publishing without a cover', async () => {
    refused(await saveArticle(conn.db, editor, id, { ctaTo: 'javascript:alert(1)' }), 400);
    refused(
      await saveArticle(conn.db, editor, id, {
        blocks: [{ kind: 'cta', src: '', button: 'Go', href: 'https://evil.example' }],
      }),
      400,
    );
    const r = refused(await saveArticle(conn.db, editor, id, { st: 'pub' }), 409, 'not_ready');
    expect(r.message).toContain('a cover photo');
    expect((await article(id)).status).toBe('draft');
  });

  it('uploads a cover: alt text required, re-encoded as WebP without metadata', async () => {
    refused(await uploadArticlePhoto(conn.db, editor, id, await jpeg(), '  '), 400);
    refused(await uploadArticlePhoto(conn.db, editor, id, await jpeg(800, 600), 'Too small'), 400, 'too_small');
    const r = ok(await uploadArticlePhoto(conn.db, editor, id, await jpeg(), 'A buyer reading a contract'));
    expect(r.status).toBe(201);
    cover = r.photo!.id;
    const [m] = await conn.db.select().from(t.media).where(eq(t.media.id, cover));
    expect(m).toMatchObject({
      folder: 'articles',
      mime: 'image/webp',
      kind: 'image',
      alt: { en: 'A buyer reading a contract' },
    });
    const file = join(mediaRoot, ...m!.pathname.split('/'));
    expect(existsSync(file)).toBe(true);
    const meta = await sharp(readFileSync(file)).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    // It joins the draft: the article is unchanged until saved.
    expect((await article(id)).coverMediaId).toBeNull();
  });

  it('"Publish changes" publishes now, fixes the address and refreshes the website', async () => {
    const r = ok(await saveArticle(conn.db, editor, id, { cover, st: 'pub', feat: true }));
    expect(r.message).toBe('Published · live on the Insights page');
    const a = await article(id);
    expect(a).toMatchObject({ status: 'published', coverMediaId: cover, featured: true });
    expect(Math.abs(a.publishAt!.getTime() - Date.now())).toBeLessThan(60_000);
    // "Replaces the current featured report".
    expect((await article('a01')).featured).toBe(false);
    expect(refreshed).toEqual([['articles']]);
    const trail = (await events(id)).map((e) => e.action);
    expect(trail.slice(-2)).toEqual(['article.updated', 'article.published']);
    const d = await loadContent(conn.db, editor);
    expect(d.articles.find((x) => x.id === id)).toMatchObject({ st: 'pub', slugFixed: true, feat: true });
    expect(d.selected).toBe(id);
  });

  it('keeps a published article’s address when its title changes, and after it is unpublished', async () => {
    ok(await saveArticle(conn.db, editor, id, { title: 'Buying off-plan: the full checklist' }));
    expect((await article(id)).slug).toBe('buying-off-plan-a-checklist');
    const off = ok(await saveArticle(conn.db, editor, id, { st: 'draft' }));
    expect(off.message).toBe('Saved · taken off the Insights page');
    expect(refreshed).toEqual([['articles'], ['articles']]);
    ok(await saveArticle(conn.db, editor, id, { title: 'Buying off-plan: renamed' }));
    expect((await article(id)).slug).toBe('buying-off-plan-a-checklist');
    expect((await events(id)).map((e) => e.action)).toContain('article.unpublished');
  });

  it('stores the SEO fields without the website’s title suffix, and the defaults as empty', async () => {
    const a = await article(id);
    ok(
      await saveArticle(conn.db, editor, id, {
        mt: `Off-plan checklist${TITLE_SUFFIX}`,
        md: 'Six checks before you sign.',
      }),
    );
    let b = await article(id);
    expect(b.seoTitle).toEqual({ en: 'Off-plan checklist' });
    expect(b.seoDescription).toEqual({ en: 'Six checks before you sign.' });
    ok(await saveArticle(conn.db, editor, id, { mt: `${a.title.en}${TITLE_SUFFIX}`, md: a.excerpt!.en }));
    b = await article(id);
    expect(b.seoTitle).toBeNull();
    expect(b.seoDescription).toBeNull();
    refused(await saveArticle(conn.db, editor, id, { md: 'x'.repeat(161) }), 400);
  });

  it('switches: Amharic ready and the monthly brief', async () => {
    ok(await saveArticle(conn.db, marketing, id, { am: true, brief: true }));
    expect(await article(id)).toMatchObject({ amStatus: 'ready', includeInBrief: true });
    ok(await saveArticle(conn.db, marketing, id, { am: false }));
    expect((await article(id)).amStatus).toBe('missing');
    expect(ok(await saveArticle(conn.db, marketing, id, { am: false })).unchanged).toBe(true);
  });
});

describe('scheduling', () => {
  it('needs a future time, then publishes at that time (the cron), audited by the system', async () => {
    // The sample data has an article of its own scheduled for 12 Nov 2026 (articles.json, n04): from that day on it is
    // due. It is published first, so what follows counts this test's article only.
    await publishDueArticles(conn.db, new Date());
    refreshed.length = 0;
    const id = ok(await createArticle(conn.db, editor)).id!;
    const [m] = await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.folder, 'articles'));
    ok(await saveArticle(conn.db, editor, id, { title: 'Market notes for December', cover: m!.id }));
    refused(await saveArticle(conn.db, editor, id, { st: 'sched', ...addis(later(-3_600_000)) }), 400);
    refused(await saveArticle(conn.db, editor, id, { st: 'pub', ...addis(later(86_400_000)) }), 400);
    const at = later(2 * 3_600_000);
    const r = ok(await saveArticle(conn.db, editor, id, { st: 'sched', ...addis(at) }));
    expect(r.message).toMatch(/^Scheduled for \d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}$/);
    expect((await article(id)).status).toBe('scheduled');
    expect(refreshed).toEqual([]);

    expect(await publishDueArticles(conn.db, new Date())).toEqual({ published: 0 });
    expect(await publishDueArticles(conn.db, later(3 * 3_600_000))).toEqual({ published: 1 });
    expect((await article(id)).status).toBe('published');
    expect(refreshed).toEqual([['articles']]);
    const [last] = (await events(id)).slice(-1);
    expect(last).toMatchObject({ action: 'article.published', userId: null });
  });
});

describe('IDs', () => {
  it('never gives a removed article’s ID (and its audit history) to a new draft', async () => {
    const id = ok(await createArticle(conn.db, editor)).id!;
    expect((await events(id)).length).toBe(1);
    await conn.db.delete(t.articles).where(eq(t.articles.id, id));
    const next = ok(await createArticle(conn.db, editor)).id!;
    expect(next).not.toBe(id);
    expect(Number(next.slice(1))).toBe(Number(id.slice(1)) + 1);
  });
});

describe('the subscribers’ CSV', () => {
  it('exports the active subscribers, contacts masked for Marketing, audited', async () => {
    await conn.db.insert(t.subscribers).values([
      {
        contact: 'reader@example.com',
        contactType: 'email',
        topics: ['market'],
        frequency: 'monthly',
        sourcePage: '/insights',
      },
      { contact: '+251911223344', contactType: 'phone', frequency: 'every_article', sourcePage: '/' },
      { contact: 'gone@example.com', contactType: 'email', unsubscribedAt: new Date() },
    ]);
    const full = await subscribersCsv(conn.db, admin);
    if (!full.ok) throw new Error(full.message);
    expect(full.count).toBe(2);
    expect(full.csv).toContain('"reader@example.com"');
    expect(full.csv).not.toContain('gone@example.com');
    expect(full.filename).toMatch(/^subscribers-\d{4}-\d{2}-\d{2}\.csv$/);
    const masked = await subscribersCsv(conn.db, marketing);
    if (!masked.ok) throw new Error(masked.message);
    expect(masked.csv).not.toContain('reader@example.com');
    const [e] = await conn.db
      .select()
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.action, 'report.exported'), eq(t.auditEvents.entityId, 'subscribers')))
      .orderBy(desc(t.auditEvents.id))
      .limit(1);
    expect(e).toMatchObject({ userId: marketing.actor.id, after: { count: 2, masked: true } });
  });
});

describe('the monthly brief', () => {
  const mails = () =>
    readdirSync(outbox)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(outbox, f), 'utf8')) as { to: string; subject: string; text: string });

  it('schedules this month’s issue for the 1st at 08:00, then emails it once at that time', async () => {
    refused(await scheduleBrief(conn.db, manager), 403);
    await conn.db.update(t.articles).set({ includeInBrief: false });
    const now = new Date('2026-11-08T07:00:00Z');
    refused(await scheduleBrief(conn.db, editor, now), 409, 'no_articles');
    await conn.db.update(t.articles).set({ includeInBrief: true }).where(eq(t.articles.id, 'a01'));
    const r = await scheduleBrief(conn.db, editor, now);
    expect(r).toEqual({ ok: true, message: 'Monthly brief scheduled for 1 Dec, 08:00' });
    expect(await scheduleBrief(conn.db, editor, now)).toMatchObject({ ok: true, unchanged: true });
    const [issue] = await conn.db.select().from(t.newsletterIssues).where(eq(t.newsletterIssues.status, 'scheduled'));
    expect(issue).toMatchObject({
      subject: 'Galaxy Star monthly brief · November 2026',
      articleIds: ['a01'],
      scheduledAt: new Date('2026-12-01T05:00:00Z'),
    });
    const d = await loadContent(conn.db, editor, now);
    expect(d.brief).toMatchObject({ scheduled: true, included: 1, when: '1 Dec at 08:00' });

    const before = mails().length;
    expect(await sendDueBriefs(conn.db, now)).toEqual({ issues: 0, emailed: 0 });
    // Active email subscribers only (the phone number waits for WhatsApp; the unsubscribed one is skipped).
    expect(await sendDueBriefs(conn.db, new Date('2026-12-01T05:01:00Z'))).toEqual({ issues: 1, emailed: 1 });
    expect(await sendDueBriefs(conn.db, new Date('2026-12-01T05:20:00Z'))).toEqual({ issues: 0, emailed: 0 });
    const sent = mails().slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'reader@example.com', subject: 'Galaxy Star monthly brief · November 2026' });
    expect(sent[0]!.text).toContain('/insights/addis-ababa-homes-market-q3-2026-review');
    const link = /\/api\/unsubscribe\?c=([^&]+)&s=(\S+)/.exec(sent[0]!.text)!;
    expect(verifyUnsubscribe(decodeURIComponent(link[1]!), link[2]!)).toBe(true);
    expect(verifyUnsubscribe('someone@example.com', link[2]!)).toBe(false);
    expect(await unsubscribe(conn.db, 'reader@example.com')).toBe(true);
    const [sub] = await conn.db.select().from(t.subscribers).where(eq(t.subscribers.contact, 'reader@example.com'));
    expect(sub!.unsubscribedAt).not.toBeNull();
    const [done] = await conn.db.select().from(t.newsletterIssues).where(eq(t.newsletterIssues.id, issue!.id));
    expect(done).toMatchObject({ status: 'sent', recipientCount: 1 });
  });
});

describe('the audit log’s words', () => {
  it('names the article and the change', async () => {
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res' }, new Date());
    const rows = page.rows.filter((r) => r.act.startsWith('Article'));
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.some((r) => r.det === 'Draft → Published' && r.rec.startsWith('Buying off-plan'))).toBe(true);
    expect(rows.some((r) => r.det === 'Scheduled → Published · at its scheduled time')).toBe(true);
    expect(page.rows.some((r) => r.act === 'Upload' && r.rec.startsWith('Buying off-plan'))).toBe(true);
  });
});
