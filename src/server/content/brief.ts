// The monthly brief (design/CrmContent.dc.html, Subscribers → "Monthly brief · <month>" → "Schedule the brief"):
// - `scheduleBrief`: this month's issue (`newsletter_issues`) with the articles marked "Include in the next monthly
//   brief", scheduled for the 1st of next month at 08:00 in Addis Ababa (the design's "on 1 Dec at 08:00"). Audited.
// - `sendDueBriefs` (POST /api/cron/send-brief, every 15 minutes): an issue whose time has come is claimed first
//   (status scheduled → sent, so it goes out once), then emailed to every active subscriber with an email address: the
//   issue's articles that are published by then, each with its link, and a signed unsubscribe link (/api/unsubscribe:
//   `unsubscribeLink` / `verifyUnsubscribe`, HMAC of the contact with a key derived from BETTER_AUTH_SECRET; GET shows
//   a button, POST unsubscribes, so link scanners unsubscribe nobody). Subscribers with a phone number only wait for
//   WhatsApp (Phase 6), as the project followers do.
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import { addisDate, fromAddis } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import { siteUrl } from '@/server/auth/auth';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { sendEmail } from '@/server/email';
import { FORBIDDEN, type Refused } from '@/server/leads/manage';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The first day of the Addis Ababa month `offset` months from `now`'s, as "YYYY-MM-01". */
function monthStart(now: Date, offset: number): string {
  const [y, m] = addisDate(now).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}
/** "1 Dec, 08:00" (the design's toast). */
const whenText = (day: string) =>
  `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)}, 08:00`;

export type BriefOutcome = { ok: true; message: string; unchanged?: true } | Refused;

/** "Schedule the brief": this month's issue, sent on the 1st of next month at 08:00. */
export async function scheduleBrief(db: Database, user: CrmUser, now = new Date()): Promise<BriefOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const thisMonth = monthStart(now, 0);
  const next = monthStart(now, 1);
  const at = fromAddis(next, '08:00')!;
  const subject = `Galaxy Star monthly brief · ${MONTHS[Number(thisMonth.slice(5, 7)) - 1]} ${thisMonth.slice(0, 4)}`;
  return db.transaction(async (tx) => {
    const articleIds = (
      await tx
        .select({ id: t.articles.id })
        .from(t.articles)
        .where(eq(t.articles.includeInBrief, true))
        .orderBy(desc(t.articles.publishAt))
    ).map((a) => a.id);
    if (!articleIds.length) {
      return {
        ok: false,
        status: 409,
        error: 'no_articles',
        message: 'Not scheduled: mark at least one article "Include in the next monthly brief" first.',
      } satisfies Refused;
    }
    const [open] = await tx
      .select()
      .from(t.newsletterIssues)
      .where(inArray(t.newsletterIssues.status, ['draft', 'scheduled']))
      .orderBy(desc(t.newsletterIssues.id))
      .limit(1)
      .for('update');
    if (
      open?.status === 'scheduled' &&
      open.scheduledAt?.getTime() === at.getTime() &&
      JSON.stringify(open.articleIds ?? []) === JSON.stringify(articleIds)
    ) {
      return { ok: true, message: `The brief is already scheduled for ${whenText(next)}`, unchanged: true };
    }
    let id = open?.id;
    if (open) {
      await tx
        .update(t.newsletterIssues)
        .set({ subject, articleIds, status: 'scheduled', scheduledAt: at, updatedAt: now })
        .where(eq(t.newsletterIssues.id, open.id));
    } else {
      const [row] = await tx
        .insert(t.newsletterIssues)
        .values({ subject, articleIds, status: 'scheduled', scheduledAt: at, createdAt: now, updatedAt: now })
        .$returningId();
      id = row!.id;
    }
    await audit(tx, {
      actorId: user.actor.id,
      action: 'brief.scheduled',
      entity: 'newsletter_issue',
      entityId: String(id),
      before: open ? { status: open.status, at: open.scheduledAt?.toISOString() ?? null } : null,
      after: { name: subject, status: 'scheduled', at: at.toISOString(), articles: articleIds.length },
      ip: user.ip,
      at: now,
    });
    return { ok: true, message: `Monthly brief scheduled for ${whenText(next)}` };
  });
}

// ── Unsubscribe links ──

const unsubscribeKey = () => {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET is missing: the brief needs it for its unsubscribe links.');
  return createHmac('sha256', secret).update('brief-unsubscribe').digest();
};
const sign = (contact: string) =>
  createHmac('sha256', unsubscribeKey()).update(contact).digest('base64url').slice(0, 32);

/** The brief's "Unsubscribe" link. */
export const unsubscribeLink = (contact: string) =>
  `${siteUrl()}/api/unsubscribe?c=${encodeURIComponent(contact)}&s=${sign(contact)}`;

/** Whether an unsubscribe link's signature is this contact's. */
export function verifyUnsubscribe(contact: string, signature: string): boolean {
  if (!contact || !signature) return false;
  const want = Buffer.from(sign(contact));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Stops the brief for a contact (the link's button). Answers whether a subscription was found. */
export async function unsubscribe(db: DbOrTx, contact: string, now = new Date()): Promise<boolean> {
  const [row] = await db.select({ id: t.subscribers.id }).from(t.subscribers).where(eq(t.subscribers.contact, contact));
  if (!row) return false;
  await db
    .update(t.subscribers)
    .set({ unsubscribedAt: now, updatedAt: now })
    .where(and(eq(t.subscribers.id, row.id), isNull(t.subscribers.unsubscribedAt)));
  return true;
}

// ── Sending ──

/** The brief's email: the issue's published articles with their links, and the unsubscribe link. */
export function briefEmail(
  subject: string,
  articles: { title: string; excerpt: string; slug: string }[],
  contact: string,
) {
  return {
    to: contact,
    subject,
    text: [
      subject,
      ...articles.map((a) => `${a.title}\n${a.excerpt ? `${a.excerpt}\n` : ''}${siteUrl()}/insights/${a.slug}`),
      `More on the Insights page: ${siteUrl()}/insights`,
      `You get this brief because you subscribed on galaxystar.et. To stop it: ${unsubscribeLink(contact)}`,
    ].join('\n\n'),
  };
}

/** Sends every scheduled issue whose time has come, once each (the cron route). */
export async function sendDueBriefs(db: Database, now = new Date()): Promise<{ issues: number; emailed: number }> {
  const due = await db
    .select()
    .from(t.newsletterIssues)
    .where(and(eq(t.newsletterIssues.status, 'scheduled'), lte(t.newsletterIssues.scheduledAt, now)));
  let issues = 0;
  let emailed = 0;
  for (const issue of due) {
    // Claim it first: a second run (or a crash after sending) never sends it again.
    const [claimed] = (await db
      .update(t.newsletterIssues)
      .set({ status: 'sent', sentAt: now, updatedAt: now })
      .where(and(eq(t.newsletterIssues.id, issue.id), eq(t.newsletterIssues.status, 'scheduled')))) as unknown as [
      { affectedRows: number },
    ];
    if (claimed.affectedRows !== 1) continue;
    issues++;
    const ids = issue.articleIds ?? [];
    const articles = ids.length
      ? await db
          .select({ title: t.articles.title, excerpt: t.articles.excerpt, slug: t.articles.slug })
          .from(t.articles)
          .where(and(inArray(t.articles.id, ids), eq(t.articles.status, 'published'), lte(t.articles.publishAt, now)))
          .orderBy(desc(t.articles.publishAt))
      : [];
    const readers = articles.length
      ? await db
          .select({ contact: t.subscribers.contact })
          .from(t.subscribers)
          .where(and(eq(t.subscribers.contactType, 'email'), isNull(t.subscribers.unsubscribedAt)))
      : [];
    const list = articles.map((a) => ({ title: a.title.en, excerpt: a.excerpt?.en ?? '', slug: a.slug }));
    let sent = 0;
    for (const r of readers) {
      try {
        await sendEmail(briefEmail(issue.subject, list, r.contact));
        sent++;
      } catch (e) {
        console.error('[brief] could not email a subscriber', e instanceof Error ? e.message : e);
      }
    }
    emailed += sent;
    await db.update(t.newsletterIssues).set({ recipientCount: sent }).where(eq(t.newsletterIssues.id, issue.id));
    await audit(db, {
      actorId: null,
      action: 'brief.sent',
      entity: 'newsletter_issue',
      entityId: String(issue.id),
      after: { name: issue.subject, emailed: sent, articles: list.length },
      at: now,
    });
  }
  return { issues, emailed };
}
