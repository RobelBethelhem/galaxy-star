// The agents' visit reminders (CrmSchedule: "Reminders go to … 24 h and 2 h before"), sent by
// POST /api/cron/visit-reminders (the cron container, every 15 minutes). Each planned visit (scheduled or confirmed)
// with an agent gets one in-app + email reminder when it is 24 h away and one when it is 2 h away; a visit booked less
// than 2 h ahead gets only the second. `visit_reminders` holds one row per visit, window and visit time (UNIQUE), so a
// run, or two at once, never sends a reminder twice, and a rescheduled visit is reminded again for its new time.
// The customer's WhatsApp reminders need the WhatsApp Business API (Phase 6): nothing is sent to customers here.
import 'server-only';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { PLANNED_STATUSES, timeRange, type VisitStatusKey } from '@/lib/crm/schedule';
import { addisDate, dueText } from '@/lib/crm/time';
import { scheduleHref, weekKey } from '@/lib/crm/schedule';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { liveLead } from '@/server/reports/kpis';
import { notify } from '@/server/notifications';
import { placeText } from './visits';

const HOUR = 3_600_000;
/** Checked in this order: a visit inside 2 h gets the 2 h reminder, not the 24 h one. */
export const REMINDER_WINDOWS = [
  { kind: '2h', ahead: 2 * HOUR, label: 'in 2 hours' },
  { kind: '24h', ahead: 24 * HOUR, label: 'tomorrow or later today' },
] as const;
export type ReminderKind = (typeof REMINDER_WINDOWS)[number]['kind'];

const reminded = alias(t.visitReminders, 'reminded');

/** Sends the reminders due now; answers how many went out per window and for which visits. */
export async function sendVisitReminders(
  db: Database,
  now = new Date(),
): Promise<{ sent24h: number; sent2h: number; visits: string[] }> {
  const sent: Record<ReminderKind, number> = { '24h': 0, '2h': 0 };
  const visits: string[] = [];
  for (const w of REMINDER_WINDOWS) {
    const rows = await db
      .select({
        id: t.siteVisits.id,
        at: t.siteVisits.at,
        minutes: t.siteVisits.durationMinutes,
        agentId: t.siteVisits.agentId,
        type: t.siteVisits.type,
        channel: t.siteVisits.videoChannel,
        name: t.leads.name,
        leadId: t.leads.id,
        unitCode: t.units.code,
        listingLabel: t.listings.projectLabel,
        listingTitle: t.listings.title,
        projectName: t.projects.name,
      })
      .from(t.siteVisits)
      .innerJoin(t.leads, and(eq(t.leads.id, t.siteVisits.leadId), liveLead))
      .leftJoin(t.units, eq(t.units.id, t.siteVisits.unitId))
      .leftJoin(t.listings, eq(t.listings.id, t.siteVisits.listingId))
      .leftJoin(t.projects, eq(t.projects.id, t.siteVisits.projectId))
      .leftJoin(
        reminded,
        and(eq(reminded.visitId, t.siteVisits.id), eq(reminded.kind, w.kind), eq(reminded.visitAt, t.siteVisits.at)),
      )
      .where(
        and(
          inArray(t.siteVisits.status, PLANNED_STATUSES as VisitStatusKey[]),
          isNotNull(t.siteVisits.agentId),
          gt(t.siteVisits.at, now),
          lte(t.siteVisits.at, new Date(now.getTime() + w.ahead)),
          // The 24 h reminder is for visits more than 2 h away (the 2 h one covers the rest).
          w.kind === '24h' ? gt(t.siteVisits.at, new Date(now.getTime() + 2 * HOUR)) : undefined,
          isNull(reminded.id),
        ),
      )
      .orderBy(asc(t.siteVisits.at))
      .limit(500);
    for (const r of rows) {
      const fresh = await db.transaction(async (tx) => {
        const [res] = (await tx
          .insert(t.visitReminders)
          .ignore()
          .values({ visitId: r.id, kind: w.kind, visitAt: r.at, agentId: r.agentId, sentAt: now })) as unknown as [
          { affectedRows: number },
        ];
        if (res.affectedRows !== 1) return false;
        const place = placeText({
          unitCode: r.unitCode,
          listingLabel: r.listingLabel,
          listingTitle: r.listingTitle?.en ?? null,
          projectName: r.projectName,
          type: r.type,
          channel: r.channel,
        });
        await notify(tx, {
          userIds: [r.agentId!],
          kind: 'visit.reminder',
          title: `Reminder: site visit ${dueText(r.at, now)} (${timeRange(r.at, r.minutes)}) · ${r.id} · ${r.name} · ${place}`,
          href: scheduleHref({ week: weekKey(addisDate(r.at)), visit: r.id }),
          email: true,
        });
        return true;
      });
      if (fresh) {
        sent[w.kind] += 1;
        visits.push(r.id);
      }
    }
  }
  return { sent24h: sent['24h'], sent2h: sent['2h'], visits };
}
