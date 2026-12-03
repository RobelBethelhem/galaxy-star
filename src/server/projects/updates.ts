// Site updates (design/CrmProjects.dc.html, Construction: "Post a site update"): what changed this month, with photos,
// shown on the project page's Construction tab at once, and emailed to the project's followers (the website's "Follow
// updates": `project_followers`) once per update.
// - `postSiteUpdate`: one transaction (the update, its audit event), then the website is refreshed and, with "Notify
//   followers" on, the emails are sent after the answer (`after()`), never twice: `notifyFollowers` claims the update
//   first (`followers_notified_at`), so a second call, or the cron's, finds nothing to do.
// - `sendPendingFollowerEmails` (POST /api/cron/site-update-emails, every 15 minutes, `recordRun`): any update whose
//   emails were asked for and never claimed (the process stopped between the commit and the sending).
// Followers with a phone number only are not messaged until the WhatsApp integration (plan Phase 6). Each email
// carries a link to stop the project's updates (`/api/unfollow`, signed: unfollowLink / verifyUnfollow).
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { after } from 'next/server';
import * as z from 'zod';
import { LIMITS, type SiteUpdate } from '@/lib/crm/projects';
import { addisDate } from '@/lib/crm/time';
import { updateDate } from '@/lib/site/project-page';
import { audit } from '@/server/audit';
import { siteUrl } from '@/server/auth/auth';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { sendEmail } from '@/server/email';
import { refreshWebsite } from '@/server/inventory/website';
import { FORBIDDEN, invalid, type Refused } from '@/server/leads/manage';
import { PROJECT_NOT_FOUND } from './manage';
import { isEmail, liveFollower } from './screen';

export type UpdateOutcome =
  { ok: true; status: 201; message: string; update: SiteUpdate; notify: number | null } | Refused;

const postSchema = z.object({
  text: z.string().max(LIMITS.update + 200),
  photos: z
    .array(z.string().regex(/^[0-9a-f-]{36}$/i))
    .max(LIMITS.updatePhotos + 4)
    .default([]),
  notify: z.boolean().default(true),
});

/**
 * How the follower emails run after the answer: Next.js's `after()` inside a request, else (scripts) at once in the
 * background. Tests swap it to await the sending.
 */
type Later = (work: () => Promise<unknown>) => void;
const logged = (work: () => Promise<unknown>) => () =>
  work().catch((e) => console.error('[projects] follower emails failed', e));
const nextLater: Later = (work) => {
  try {
    after(logged(work));
  } catch {
    void logged(work)();
  }
};
let later: Later = nextLater;
export function setLater(fn?: Later) {
  later = fn ?? nextLater;
}

/** "Post update": the update on the project page at once; its followers emailed once (after the answer). */
export async function postSiteUpdate(
  db: Database,
  user: CrmUser,
  projectId: string,
  input: unknown,
  now = new Date(),
): Promise<UpdateOutcome> {
  if (!can(user, 'catalogue.edit')) return FORBIDDEN;
  const parsed = postSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('The update could not be read: reload the page and try again.');
  const text = parsed.data.text.trim();
  const photos = [...new Set(parsed.data.photos)];
  if (!text) return invalid('Write the update first', { text: 'Write what changed this month.' });
  if (text.length > LIMITS.update)
    return invalid(`Keep the update to ${LIMITS.update} characters.`, { text: `${LIMITS.update} characters at most.` });
  if (photos.length > LIMITS.updatePhotos)
    return invalid(`An update shows ${LIMITS.updatePhotos} photos at most.`, { photos: 'Remove a photo.' });

  const result = await db.transaction(async (tx) => {
    const [p] = await tx
      .select({ id: t.projects.id, name: t.projects.name, slug: t.projects.slug })
      .from(t.projects)
      .where(eq(t.projects.id, projectId))
      .for('update');
    if (!p) return PROJECT_NOT_FOUND;
    const media = photos.length
      ? await tx
          .select({ id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height, alt: t.media.alt })
          .from(t.media)
          .where(and(inArray(t.media.id, photos), eq(t.media.projectId, projectId), eq(t.media.kind, 'image')))
      : [];
    if (media.length !== photos.length) {
      return invalid('A photo is no longer available: upload it again.', { photos: 'Upload it again.' });
    }
    const publishedOn = addisDate(now);
    const [row] = await tx
      .insert(t.siteUpdates)
      .values({
        projectId,
        publishedOn,
        text: { en: text },
        photoMediaIds: photos.length ? photos : null,
        postedBy: user.actor.id,
        notifyFollowers: parsed.data.notify,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    const id = row!.id;
    // Photos without alt text get the project's words (the website's photo labels need some).
    const altless = media.filter((m) => !m.alt?.en);
    if (altless.length) {
      await tx
        .update(t.media)
        .set({ alt: { en: `${p.name} — site update, ${updateDate(publishedOn, null)}` }, updatedAt: now })
        .where(
          inArray(
            t.media.id,
            altless.map((m) => m.id),
          ),
        );
    }
    await tx.update(t.projects).set({ updatedAt: now }).where(eq(t.projects.id, projectId));
    const [followers] = await tx
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        email: sql<number>`coalesce(sum(${t.projectFollowers.contact} like '%@%'), 0)`.mapWith(Number),
      })
      .from(t.projectFollowers)
      .where(and(eq(t.projectFollowers.projectId, projectId), liveFollower));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'site_update.posted',
      entity: 'site_update',
      entityId: String(id),
      after: {
        name: p.name,
        projectId,
        month: updateDate(publishedOn, null),
        text: text.slice(0, 200),
        photos: photos.length,
        notify: parsed.data.notify,
        followers: followers?.total ?? 0,
      },
      ip: user.ip,
      at: now,
    });
    const update: SiteUpdate = {
      id,
      d: updateDate(publishedOn, null),
      t: text,
      photos: photos.map((pid) => {
        const m = media.find((x) => x.id === pid)!;
        return {
          url: m.url,
          width: m.width,
          height: m.height,
          alt: m.alt?.en || `${p.name} — site update, ${updateDate(publishedOn, null)}`,
        };
      }),
      sent: parsed.data.notify ? 'sending to followers…' : 'not sent to followers',
    };
    return { ok: true as const, id, update, followers: followers ?? { total: 0, email: 0 } };
  });
  if (!result.ok) return result;
  refreshWebsite();
  const { total, email } = result.followers;
  const notify = parsed.data.notify;
  if (notify) later(() => notifyFollowers(db, result.id));
  const phoneOnly = total - email;
  const message = !notify
    ? 'Posted to the project page'
    : phoneOnly
      ? `Posted to the project page · sent to ${email} follower${email === 1 ? '' : 's'} by email · ${phoneOnly} with WhatsApp only are not messaged yet`
      : `Posted to the project page · sent to ${email} follower${email === 1 ? '' : 's'}`;
  return { ok: true, status: 201, message, update: result.update, notify: notify ? email : null };
}

// ── Follower emails ─────────────────────────────────────────────────────────────────────────────────────────────

const unfollowKey = () => {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET is missing: follower emails need it for their unfollow links.');
  return createHmac('sha256', secret).update('project-unfollow').digest();
};
const sign = (projectId: string, contact: string) =>
  createHmac('sha256', unfollowKey()).update(`${projectId}\n${contact}`).digest('base64url').slice(0, 32);

/** The email's "Stop these updates" link. */
export const unfollowLink = (projectId: string, contact: string) =>
  `${siteUrl()}/api/unfollow?p=${encodeURIComponent(projectId)}&c=${encodeURIComponent(contact)}&s=${sign(projectId, contact)}`;

/** Whether an unfollow link's signature is this project's and contact's. */
export function verifyUnfollow(projectId: string, contact: string, signature: string): boolean {
  if (!projectId || !contact || !signature) return false;
  const want = Buffer.from(sign(projectId, contact));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Stops a follower's updates (the unfollow link's button). Answers the project's name, or null. */
export async function unfollow(db: DbOrTx, projectId: string, contact: string, now = new Date()) {
  const [p] = await db.select({ name: t.projects.name }).from(t.projects).where(eq(t.projects.id, projectId));
  if (!p) return null;
  await db
    .update(t.projectFollowers)
    .set({ unsubscribedAt: now })
    .where(
      and(
        eq(t.projectFollowers.projectId, projectId),
        eq(t.projectFollowers.contact, contact),
        isNull(t.projectFollowers.unsubscribedAt),
      ),
    );
  return p.name;
}

/** The follower email: the update, the project page's Construction tab, and the link to stop them. */
export function followerEmail(
  p: { id: string; name: string; slug: string },
  u: { month: string; text: string; photos: number },
  contact: string,
) {
  const page = `${siteUrl()}/projects/${p.slug}#construction`;
  return {
    to: contact,
    subject: `${p.name}: site update, ${u.month}`,
    text: [
      `${p.name} — site update, ${u.month}`,
      u.text,
      `${u.photos ? `See the photos and every milestone` : 'See every milestone'} on the project page: ${page}`,
      `You get these updates because you asked to follow ${p.name} on galaxystar.et. To stop them: ${unfollowLink(p.id, contact)}`,
    ].join('\n\n'),
  };
}

/**
 * Emails the update to the project's followers with an email address, once: the update is claimed first (its
 * `followers_notified_at`), so a second call does nothing. Answers how many were emailed, or null when it was not
 * this call's to send.
 */
export async function notifyFollowers(
  db: Database,
  updateId: number,
  now = new Date(),
): Promise<{ emailed: number; failed: number } | null> {
  const [claim] = (await db.execute(
    sql`update site_updates set followers_notified_at = ${now} where id = ${updateId} and notify_followers = 1 and followers_notified_at is null`,
  )) as unknown as [{ affectedRows: number }];
  if (!claim?.affectedRows) return null;
  const [u] = await db
    .select({
      projectId: t.siteUpdates.projectId,
      publishedOn: t.siteUpdates.publishedOn,
      dateLabel: t.siteUpdates.dateLabel,
      text: t.siteUpdates.text,
      photos: t.siteUpdates.photoMediaIds,
      name: t.projects.name,
      slug: t.projects.slug,
    })
    .from(t.siteUpdates)
    .innerJoin(t.projects, eq(t.projects.id, t.siteUpdates.projectId))
    .where(eq(t.siteUpdates.id, updateId));
  if (!u) return null;
  const followers = await db
    .select({ contact: t.projectFollowers.contact })
    .from(t.projectFollowers)
    .where(and(eq(t.projectFollowers.projectId, u.projectId), liveFollower));
  const emails = followers.map((f) => f.contact).filter(isEmail);
  let emailed = 0;
  let failed = 0;
  const month = updateDate(u.publishedOn, u.dateLabel);
  for (const to of emails) {
    try {
      await sendEmail(
        followerEmail(
          { id: u.projectId, name: u.name, slug: u.slug },
          { month, text: u.text.en, photos: u.photos?.length ?? 0 },
          to,
        ),
      );
      emailed++;
    } catch (e) {
      failed++;
      console.error('[projects] a follower email failed:', e instanceof Error ? e.message : e);
    }
  }
  await db.transaction(async (tx) => {
    await tx.update(t.siteUpdates).set({ followersNotified: emailed }).where(eq(t.siteUpdates.id, updateId));
    await audit(tx, {
      actorId: null,
      action: 'site_update.followers_notified',
      entity: 'site_update',
      entityId: String(updateId),
      after: { name: u.name, projectId: u.projectId, emailed, failed, phoneOnly: followers.length - emails.length },
      at: new Date(),
    });
  });
  return { emailed, failed };
}

/** The cron's backstop: updates whose follower emails were asked for and never claimed (older than two minutes). */
export async function sendPendingFollowerEmails(db: Database, now = new Date()) {
  const pending = await db
    .select({ id: t.siteUpdates.id })
    .from(t.siteUpdates)
    .where(
      and(
        eq(t.siteUpdates.notifyFollowers, true),
        isNull(t.siteUpdates.followersNotifiedAt),
        lt(t.siteUpdates.createdAt, new Date(now.getTime() - 2 * 60_000)),
      ),
    )
    .limit(50);
  let updates = 0;
  let emailed = 0;
  for (const p of pending) {
    const r = await notifyFollowers(db, p.id, now);
    if (r) {
      updates++;
      emailed += r.emailed;
    }
  }
  return { updates, emailed };
}
