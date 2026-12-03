// The first-response target (Req §5, HANDOFF §9; the Leads inbox's "First response within 15 minutes" switch): the
// countdown each new lead shows, and the escalation to the sales managers once a lead has waited `escalateMin`
// minutes (POST /api/cron/escalate, every few minutes from the cron container). Settings live in site_settings `sla`.
import 'server-only';
import { and, eq, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import type { SlaView } from '@/lib/crm/leads-view';
import { durationText } from '@/lib/crm/time';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { notify, notifyRoles } from '@/server/notifications';

export type SlaSettings = { enabled: boolean; firstResponseMin: number; escalateMin: number };
export const SLA_DEFAULTS: SlaSettings = { enabled: true, firstResponseMin: 15, escalateMin: 30 };

export async function slaSettings(db: DbOrTx): Promise<SlaSettings> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, 'sla'))
    .limit(1);
  const c = (row?.content ?? {}) as Partial<SlaSettings>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && v > 0 && v < 10_000 ? Math.round(v) : d);
  return {
    enabled: c.enabled !== false,
    firstResponseMin: num(c.firstResponseMin, SLA_DEFAULTS.firstResponseMin),
    escalateMin: num(c.escalateMin, SLA_DEFAULTS.escalateMin),
  };
}

export type SlaInput = {
  stage: t.LeadStage;
  createdAt: Date;
  firstResponseAt: Date | null;
  /** With the nurture desk: automated follow-up, no call (the design's "Auto nurture"). */
  nurture: boolean;
};

/** Minutes left before the first-response target (negative = breached); null when the lead isn't waiting for one. */
export function minutesLeft(l: SlaInput, s: SlaSettings, now: Date): number | null {
  if (!s.enabled || l.nurture || l.stage !== 'new' || l.firstResponseAt) return null;
  return s.firstResponseMin - Math.floor((now.getTime() - l.createdAt.getTime()) / 60_000);
}

/** The design's `slaOf()`: `sla ok|warn|bad` with "11 min left", "Breached 7 min", "Responded", "Auto nurture". */
export function slaView(l: SlaInput, s: SlaSettings, now: Date): SlaView {
  const open = l.stage === 'new' || l.stage === 'contacted';
  if (l.nurture && open) return { cls: 'sla ok', text: 'Auto nurture' };
  if (l.stage !== 'new' || l.firstResponseAt) return { cls: 'sla ok', text: 'Responded' };
  if (!s.enabled) return { cls: 'sla ok', text: 'No target' };
  const left = minutesLeft(l, s, now)!;
  if (left < 0) return { cls: 'sla bad', text: `Breached ${durationText(-left)}` };
  return { cls: left <= 3 ? 'sla warn' : 'sla ok', text: `${left} min left` };
}

/**
 * Leads still new and unanswered `escalateMin` minutes after they came in: flagged once (`escalated_at`), the sales
 * managers and the owner are notified (in the CRM and by email), and the audit log records it.
 */
export async function escalateOverdue(db: DbOrTx, now = new Date()): Promise<string[]> {
  const s = await slaSettings(db);
  if (!s.enabled) return [];
  const rows = await db
    .select({ id: t.leads.id, name: t.leads.name, userId: t.leads.assignedUserId })
    .from(t.leads)
    .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
    .where(
      and(
        eq(t.leads.stage, 'new'),
        isNull(t.leads.firstResponseAt),
        isNull(t.leads.escalatedAt),
        isNull(t.leads.deletedAt),
        isNull(t.leads.mergedInto),
        lte(t.leads.createdAt, new Date(now.getTime() - s.escalateMin * 60_000)),
        or(isNull(t.teams.kind), ne(t.teams.kind, 'nurture')),
      ),
    )
    .limit(200);
  if (!rows.length) return [];
  await db
    .update(t.leads)
    .set({ escalatedAt: now })
    .where(
      inArray(
        t.leads.id,
        rows.map((r) => r.id),
      ),
    );
  for (const r of rows) {
    const n = {
      kind: 'lead.escalated',
      title: `${r.id}${r.name ? ` · ${r.name}` : ''} has waited ${s.escalateMin} min without a first response`,
      href: `/admin/leads?lead=${r.id}`,
      email: true,
    } as const;
    await notifyRoles(db, ['sales_manager'], n);
    if (r.userId) await notify(db, { userIds: [r.userId], ...n });
    await audit(db, {
      actorId: null,
      action: 'lead.escalated',
      entity: 'lead',
      entityId: r.id,
      after: { escalatedAfterMin: s.escalateMin },
      at: now,
    });
  }
  return rows.map((r) => r.id);
}
