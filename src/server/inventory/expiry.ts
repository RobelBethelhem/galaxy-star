// Reservations past their expiry (docs/plan.md: "A reservation past its expiry keeps the unit Reserved"). Nothing
// changes by itself: the reservation stays `active`, the unit stays Reserved on the website, and the screen flags it
// "Expired: awaiting decision" until a manager extends it or confirms the expiry (./transitions.ts). This job, run by
// POST /api/cron/reservation-expiry (the cron container, every 15 minutes), tells the people who decide: the
// reservation's agent and every active Sales Manager, in the CRM and by email, once per reservation and expiry
// (`reservations.expiry_notified_at`; extending clears it, so a new expiry is told again).
import 'server-only';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { inventoryUnitHref } from '@/lib/crm/inventory';
import { dayMonth, hhmm } from '@/lib/crm/time';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { notify } from '@/server/notifications';

export async function flagExpiredReservations(
  db: Database,
  now = new Date(),
): Promise<{ flagged: number; reservations: string[] }> {
  const due = await db
    .select({
      id: t.reservations.id,
      unitId: t.reservations.unitId,
      code: t.units.code,
      projectId: t.units.projectId,
      project: t.projects.name,
      leadId: t.reservations.leadId,
      leadName: t.leads.name,
      agentId: t.reservations.agentId,
      expiresAt: t.reservations.expiresAt,
      shared: sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`,
    })
    .from(t.reservations)
    .innerJoin(t.units, eq(t.units.id, t.reservations.unitId))
    .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
    .innerJoin(t.leads, eq(t.leads.id, t.reservations.leadId))
    .where(
      and(
        eq(t.reservations.status, 'active'),
        lte(t.reservations.expiresAt, now),
        isNull(t.reservations.expiryNotifiedAt),
      ),
    )
    .orderBy(asc(t.reservations.expiresAt))
    .limit(500);
  if (!due.length) return { flagged: 0, reservations: [] };
  const managers = (
    await db
      .select({ id: t.users.id })
      .from(t.users)
      .where(and(inArray(t.users.role, ['sales_manager']), eq(t.users.active, true), eq(t.users.banned, false)))
  ).map((u) => u.id);

  const flagged: string[] = [];
  for (const r of due) {
    const fresh = await db.transaction(async (tx) => {
      // Claim it: two runs at once tell the people once.
      const [res] = (await tx
        .update(t.reservations)
        .set({ expiryNotifiedAt: now })
        .where(
          and(
            eq(t.reservations.id, r.id),
            eq(t.reservations.status, 'active'),
            isNull(t.reservations.expiryNotifiedAt),
          ),
        )) as unknown as [{ affectedRows: number }];
      if (res.affectedRows !== 1) return false;
      const when = `${dayMonth(r.expiresAt, now)} ${hhmm(r.expiresAt)}`;
      const title = `Reservation past its expiry: ${r.code} · ${r.leadName || r.leadId} (${r.leadId}) · expired ${when}`;
      const href = inventoryUnitHref(r.code, r.projectId, !!Number(r.shared));
      await notify(tx, {
        userIds: [...new Set([...(r.agentId ? [r.agentId] : []), ...managers])],
        kind: 'reservation.expired',
        title,
        href,
        email: {
          subject: `Reservation past its expiry: ${r.code} · ${r.leadName || r.leadId}`,
          text:
            `${r.id}: ${r.project} ${r.code}, reserved for ${r.leadName || 'a lead'} (${r.leadId}), expired on ${when} ` +
            '(Addis Ababa time).\n\nThe unit still shows Reserved on the website. A Sales Manager decides: extend the ' +
            'reservation, or confirm the expiry to make the unit Available again.\n\n' +
            `Open it in the CRM: ${(process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '')}${href}\n\nGalaxy Star CRM`,
        },
      });
      await tx.insert(t.leadActivities).values({
        leadId: r.leadId,
        kind: 'system',
        body: `${r.code}’s reservation passed its expiry (${when}): the unit stays Reserved until a manager extends it or confirms the expiry.`,
        meta: { title: 'Reservation past its expiry', tone: 'r', unitId: r.unitId, reservationId: r.id },
        at: now,
      });
      return true;
    });
    if (fresh) flagged.push(r.id);
  }
  return { flagged: flagged.length, reservations: flagged };
}
