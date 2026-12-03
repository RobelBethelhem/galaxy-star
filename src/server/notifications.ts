// In-app notifications (the CRM bell) and their optional email copy. Used by the lead intake's assignment, and by
// the escalation and reservation-expiry jobs that come later (/api/cron/*):
//
//   await notify(db, { userIds: [agentId], kind: 'lead.escalated', title: 'GS-000123 has waited 30 min',
//                      href: '/admin/leads/GS-000123', email: true })
//   await notifyRoles(db, ['sales_manager'], { kind: 'lead.escalated', … })
//
// Rows are written first; the email copy is best effort (a failed send is logged, the notification stays).
import 'server-only';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Role } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { sendEmail } from '@/server/email';

export type NotificationInput = {
  kind: string;
  title: string;
  /** CRM path the notification opens, e.g. /admin/leads/GS-000123. */
  href?: string | null;
  /**
   * Also email it: `true` sends the title (and link); an object sets the subject and body. Only active users with an
   * email address get it.
   */
  email?: boolean | { subject?: string; text: string };
};

const siteUrl = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');

export async function notify(
  db: DbOrTx,
  { userIds, ...n }: NotificationInput & { userIds: string[] },
): Promise<number> {
  const unique = [...new Set(userIds)].filter(Boolean);
  if (!unique.length) return 0;
  const now = new Date();
  await db.insert(t.notifications).values(
    unique.map((userId) => ({
      userId,
      kind: n.kind.slice(0, 32),
      title: n.title.slice(0, 255),
      href: n.href ?? null,
      createdAt: now,
    })),
  );
  if (n.email) {
    const recipients = await db
      .select({ email: t.users.email })
      .from(t.users)
      .where(and(inArray(t.users.id, unique), eq(t.users.active, true)));
    const link = n.href ? `${siteUrl()}${n.href}` : '';
    const subject = typeof n.email === 'object' && n.email.subject ? n.email.subject : n.title;
    const text =
      typeof n.email === 'object'
        ? n.email.text
        : `${n.title}${link ? `\n\nOpen it in the CRM: ${link}` : ''}\n\nGalaxy Star CRM`;
    for (const { email } of recipients) {
      try {
        await sendEmail({ to: email, subject, text });
      } catch (e) {
        console.error(`[notify] email "${n.kind}" not sent:`, e instanceof Error ? e.message : e);
      }
    }
  }
  return unique.length;
}

/** Notifies every active user with one of the roles (e.g. the sales managers, for escalations). */
export async function notifyRoles(db: DbOrTx, roles: Role[], n: NotificationInput): Promise<number> {
  const rows = await db
    .select({ id: t.users.id })
    .from(t.users)
    .where(and(inArray(t.users.role, roles), eq(t.users.active, true)));
  return notify(db, { ...n, userIds: rows.map((r) => r.id) });
}

export async function listNotifications(
  db: DbOrTx,
  userId: string,
  { unreadOnly = false, limit = 30 }: { unreadOnly?: boolean; limit?: number } = {},
) {
  return db
    .select({
      id: t.notifications.id,
      kind: t.notifications.kind,
      title: t.notifications.title,
      href: t.notifications.href,
      readAt: t.notifications.readAt,
      createdAt: t.notifications.createdAt,
    })
    .from(t.notifications)
    .where(
      unreadOnly
        ? and(eq(t.notifications.userId, userId), isNull(t.notifications.readAt))
        : eq(t.notifications.userId, userId),
    )
    .orderBy(desc(t.notifications.id))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export async function unreadCount(db: DbOrTx, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(t.notifications)
    .where(and(eq(t.notifications.userId, userId), isNull(t.notifications.readAt)));
  return Number(row?.n ?? 0);
}

/** Marks the user's notifications read: the given ids (only theirs), or all. Returns how many changed. */
export async function markRead(db: DbOrTx, userId: string, ids: number[] | 'all'): Promise<number> {
  if (ids !== 'all' && !ids.length) return 0;
  const [result] = (await db
    .update(t.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(t.notifications.userId, userId),
        isNull(t.notifications.readAt),
        ids === 'all' ? undefined : inArray(t.notifications.id, ids),
      ),
    )) as unknown as [{ affectedRows: number }];
  return result.affectedRows;
}
