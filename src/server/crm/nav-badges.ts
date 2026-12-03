// The counts on the sidebar (the design's "18", "12", "7"), within the user's scope ("Own records" = their own):
// - Leads inbox: new leads not yet contacted;
// - Pipeline: open opportunities (qualified, site visit, negotiation);
// - Follow-ups & visits: open tasks due by the end of today (overdue included).
import 'server-only';
import { and, count, eq, inArray, isNull, lte, type SQL } from 'drizzle-orm';
import type { BadgeKey } from '@/components/crm/shell/nav';
import type { CrmUser } from '@/server/auth/guards';
import { scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';

const OPEN_STAGES = ['qualified', 'site_visit', 'negotiation'] as const;

async function countLeads(db: Database, user: CrmUser, stage: SQL): Promise<number> {
  const scope = scopeOf(user, 'leads');
  if (scope === 'none') return 0;
  const [row] = await db
    .select({ n: count() })
    .from(t.leads)
    .where(
      and(
        stage,
        isNull(t.leads.deletedAt),
        isNull(t.leads.mergedInto),
        scope === 'own' ? eq(t.leads.assignedUserId, user.id) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}

async function countTasks(db: Database, user: CrmUser, now: Date): Promise<number> {
  const scope = scopeOf(user, 'pipeline');
  if (scope === 'none') return 0;
  const endOfDay = new Date(now);
  endOfDay.setUTCHours(20, 59, 59, 999); // 23:59:59 in Addis Ababa (UTC+3)
  if (endOfDay < now) endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);
  const [row] = await db
    .select({ n: count() })
    .from(t.tasks)
    .where(
      and(
        isNull(t.tasks.completedAt),
        lte(t.tasks.dueAt, endOfDay),
        scope === 'own' ? eq(t.tasks.ownerId, user.id) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}

export async function navBadges(db: Database, user: CrmUser, now = new Date()): Promise<Record<BadgeKey, number>> {
  const [inbox, pipe, sched] = await Promise.all([
    countLeads(db, user, eq(t.leads.stage, 'new')),
    countLeads(db, user, inArray(t.leads.stage, [...OPEN_STAGES])),
    countTasks(db, user, now),
  ]);
  return { inbox, pipe, sched };
}
