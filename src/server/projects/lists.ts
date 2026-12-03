// A project's launch list (coming soon) or waitlist and followers (design/CrmProjects.dc.html, the last editor tab):
// - `listCsv` ("Export CSV"): every person on the list in the user's lead scope, as CSV, audited as `report.exported`
//   (CrmReports' rule: every export is logged); phone and email are masked for the roles that don't see them.
// - `messageList` ("Send launch invitation" / "Message waitlist"): an email to the people on the list with an email
//   address, written in the CRM, sent after the answer and audited as `project.list_messaged`; the people with a phone
//   number only are counted (WhatsApp messages wait for the integration, plan Phase 6). Super Admin, Sales Manager and
//   Marketing (Leads: create & edit on every lead).
import 'server-only';
import { and, desc, eq, gte, like, or, sql } from 'drizzle-orm';
import { after } from 'next/server';
import * as z from 'zod';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { LIMITS, budgetText } from '@/lib/crm/projects';
import { addisDate } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import { siteUrl } from '@/server/auth/auth';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone, scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { sendEmail } from '@/server/email';
import { scopeWhere } from '@/server/leads/inbox';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { csvCell, csvText } from '@/server/reports/csv';
import { PROJECT_NOT_FOUND } from './manage';
import { isEmail, listLeads, liveFollower } from './screen';

export type ListKey = 'launch' | 'waitlist';
const MAX_ROWS = 10_000;
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function projectOf(db: Database, id: string) {
  const [p] = await db
    .select({ id: t.projects.id, name: t.projects.name, slug: t.projects.slug, status: t.projects.status })
    .from(t.projects)
    .where(eq(t.projects.id, id));
  return p ?? null;
}
const listOf = (status: string): ListKey => (status === 'coming_soon' ? 'launch' : 'waitlist');

/** The list as CSV (the user's lead scope; followers for the roles that see every lead), audited. */
export async function listCsv(
  db: Database,
  user: CrmUser,
  projectId: string,
  q: string,
  now = new Date(),
): Promise<{ ok: true; csv: string; count: number; filename: string } | Refused> {
  if (!can(user, 'reports.export') || scopeOf(user, 'leads') === 'none') return FORBIDDEN;
  const p = await projectOf(db, projectId);
  if (!p) return PROJECT_NOT_FOUND;
  const list = listOf(p.status);
  const text = q.trim().slice(0, 80);
  const visible = contactVisible(user);
  const phone = (v: string | null) => (v ? (visible ? v : maskPhone(v)) : '');
  const email = (v: string | null) => (v ? (visible ? v : maskEmail(v)) : '');
  const owner = t.users;
  const [leads, followers] = await Promise.all([
    db
      .select({
        id: t.leads.id,
        name: t.leads.name,
        phone: t.leads.phone,
        phoneE164: t.leads.phoneE164,
        email: t.leads.email,
        location: t.leads.location,
        country: t.leads.country,
        unitType: t.unitTypes.label,
        budgetMin: t.leads.budgetMinEtb,
        budgetMax: t.leads.budgetMaxEtb,
        source: t.leads.source,
        channel: t.leads.channel,
        campaign: t.leads.campaign,
        createdAt: t.leads.createdAt,
        owner: owner.name,
        team: t.teams.name,
      })
      .from(t.leads)
      .leftJoin(t.unitTypes, eq(t.unitTypes.id, t.leads.unitTypeId))
      .leftJoin(owner, eq(owner.id, t.leads.assignedUserId))
      .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
      .where(
        and(
          listLeads(list === 'launch' ? 'launch_list' : 'waitlist'),
          eq(t.leads.projectId, projectId),
          scopeWhere(user),
          text
            ? or(
                like(t.leads.name, likeText(text)),
                like(t.leads.email, likeText(text)),
                like(t.leads.id, likeText(text)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(t.leads.createdAt))
      .limit(MAX_ROWS),
    list === 'waitlist' && scopeOf(user, 'leads') === 'all'
      ? db
          .select({ contact: t.projectFollowers.contact, createdAt: t.projectFollowers.createdAt })
          .from(t.projectFollowers)
          .where(
            and(
              eq(t.projectFollowers.projectId, projectId),
              liveFollower,
              text ? like(t.projectFollowers.contact, likeText(text)) : undefined,
            ),
          )
          .orderBy(desc(t.projectFollowers.createdAt))
          .limit(MAX_ROWS)
      : Promise.resolve([]),
  ]);
  const header = [
    'List',
    'Lead ID',
    'Name',
    'Phone',
    'Email',
    'Where',
    'Interest',
    'Budget',
    'Joined (Addis Ababa)',
    'Original source',
    'Channel',
    'Campaign',
    'Owner',
  ];
  const lines = [
    ...leads.map((l) =>
      [
        list === 'launch' ? 'Launch list' : 'Waitlist',
        l.id,
        l.name,
        phone(l.phoneE164 ?? l.phone),
        email(l.email),
        l.location ?? l.country ?? '',
        l.unitType ?? '',
        budgetText(l.budgetMin, l.budgetMax),
        addisDate(l.createdAt),
        SOURCE_LABELS[l.source],
        CHANNEL_LABELS[l.channel],
        l.campaign ?? '',
        l.owner ?? l.team ?? 'Unassigned',
      ]
        .map(csvCell)
        .join(','),
    ),
    ...followers.map((f) =>
      [
        'Following updates',
        '',
        '',
        isEmail(f.contact) ? '' : phone(f.contact),
        isEmail(f.contact) ? email(f.contact) : '',
        '',
        'Construction updates',
        '',
        addisDate(f.createdAt),
        'Follow updates',
        '',
        '',
        '',
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  const count = lines.length;
  await audit(db, {
    actorId: user.actor.id,
    action: 'report.exported',
    entity: 'report',
    entityId: `project-list:${projectId}:${list}`,
    after: { count, name: p.name, list, filters: text ? { q: text } : {}, masked: !visible },
    ip: user.ip,
    at: now,
  });
  return {
    ok: true,
    csv: csvText(header, lines),
    count,
    filename: `${p.slug}-${list === 'launch' ? 'launch-list' : 'waitlist'}-${addisDate(now)}.csv`,
  };
}

const messageSchema = z.object({
  subject: z.string().trim().min(1).max(LIMITS.messageSubject),
  text: z.string().trim().min(1).max(LIMITS.message),
});

/** The people a message reaches: the list's leads (and, for a waitlist, its followers) with an email address. */
async function recipients(db: Database, p: { id: string }, list: ListKey) {
  const leads = await db
    .select({ email: t.leads.email, phone: t.leads.phoneE164 })
    .from(t.leads)
    .where(and(listLeads(list === 'launch' ? 'launch_list' : 'waitlist'), eq(t.leads.projectId, p.id)));
  const followers =
    list === 'waitlist'
      ? await db
          .select({ contact: t.projectFollowers.contact })
          .from(t.projectFollowers)
          .where(and(eq(t.projectFollowers.projectId, p.id), liveFollower))
      : [];
  const emails = new Set<string>();
  let phoneOnly = 0;
  for (const l of leads) {
    if (l.email) emails.add(l.email.toLowerCase());
    else if (l.phone) phoneOnly++;
  }
  for (const f of followers) {
    if (isEmail(f.contact)) emails.add(f.contact);
    else phoneOnly++;
  }
  return { emails: [...emails], phoneOnly };
}

/** Tests swap how the emails are sent after the answer (Next.js's `after()`). */
type Later = (work: () => Promise<unknown>) => void;
const nextLater: Later = (work) => {
  const run = () => work().catch((e) => console.error('[projects] list message failed', e));
  try {
    after(run);
  } catch {
    void run();
  }
};
let later: Later = nextLater;
export function setListLater(fn?: Later) {
  later = fn ?? nextLater;
}

/** "Send launch invitation" / "Message waitlist": the message emailed to the list (once per subject in 10 minutes). */
export async function messageList(
  db: Database,
  user: CrmUser,
  projectId: string,
  input: unknown,
  now = new Date(),
): Promise<{ ok: true; message: string; emailed: number; phoneOnly: number } | Refused> {
  if (!can(user, 'leads.edit')) return FORBIDDEN;
  if (scopeOf(user, 'leads') !== 'all') {
    return { ...FORBIDDEN, message: 'Messages to a whole list are sent by sales managers and marketing.' };
  }
  const parsed = messageSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid('Write the subject and the message.', { text: 'Write the message.' });
  const p = await projectOf(db, projectId);
  if (!p) return PROJECT_NOT_FOUND;
  const list = listOf(p.status);
  const { subject, text } = parsed.data;
  const [recent] = await db
    .select({ id: t.auditEvents.id })
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.action, 'project.list_messaged'),
        eq(t.auditEvents.entity, 'project'),
        eq(t.auditEvents.entityId, projectId),
        gte(t.auditEvents.at, new Date(now.getTime() - 10 * 60_000)),
        sql`json_unquote(json_extract(${t.auditEvents.after}, '$.subject')) = ${subject}`,
      ),
    )
    .limit(1);
  if (recent) return conflict('already_sent', 'This message was sent a few minutes ago: it isn’t sent twice.');
  const { emails, phoneOnly } = await recipients(db, p, list);
  if (!emails.length) {
    return conflict(
      'nobody',
      'Nobody on this list has an email address yet: export the CSV to message them on WhatsApp.',
    );
  }
  await audit(db, {
    actorId: user.actor.id,
    action: 'project.list_messaged',
    entity: 'project',
    entityId: projectId,
    after: { name: p.name, list, subject, emailed: emails.length, phoneOnly, text: text.slice(0, 500) },
    ip: user.ip,
    at: now,
  });
  const page = `${siteUrl()}/projects/${p.slug}`;
  const why =
    list === 'launch'
      ? `You get this email because you joined the launch list for ${p.name} on galaxystar.et.`
      : `You get this email because you asked about ${p.name} on galaxystar.et.`;
  later(async () => {
    for (const to of emails) {
      try {
        await sendEmail({
          to,
          subject,
          text: [text, `${p.name}: ${page}`, `${why} Reply to stop these emails.`].join('\n\n'),
        });
      } catch (e) {
        console.error('[projects] a list email failed:', e instanceof Error ? e.message : e);
      }
    }
  });
  const phone = phoneOnly ? ` · ${phoneOnly} with a phone number only: message them from the CSV` : '';
  return {
    ok: true,
    message:
      list === 'launch'
        ? `Launch invitation sending to ${emails.length} ${emails.length === 1 ? 'person' : 'people'} by email${phone}`
        : `Message queued for the waitlist · ${emails.length} by email${phone}`,
    emailed: emails.length,
    phoneOnly,
  };
}
