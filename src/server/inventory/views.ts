// What Units & reservations shows of a unit: its audit trail (the design's "Audit trail · D-1516": newest first, in
// the design's words), its reservation ("Reserved for Bethlehem Assefa · GS-000117", "Expires in 3 days",
// "28 Oct → 4 Nov · agent Hana G.") and what the signed-in user may do with it. Shared by the screen's loader
// (./screen.ts) and the transitions' answers (./transitions.ts).
import 'server-only';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  UNIT_STATUS_LABELS,
  leftText,
  m2Text,
  priceM,
  resDates,
  type AuditItem,
  type ReservationInfo,
  type UnitPerms,
  type UnitStatusKey,
} from '@/lib/crm/inventory';
import { dayMonth } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { canSeeLead, shortName } from '@/server/leads/inbox';

/** The trail shows this many entries of a unit (the full log is in Reports, roles & audit). */
export const TRAIL_LENGTH = 8;

type Json = Record<string, unknown> | null;
const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const date = (v: unknown) => {
  const d = new Date(str(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
const statusName = (v: unknown) => UNIT_STATUS_LABELS[str(v) as UnitStatusKey] ?? 'Available';
/** "ETB 21.4M" (the design's "Price updated ETB 56.0M → 58.5M"). */
const priceOf = (v: unknown) => (typeof v === 'number' ? `ETB ${priceM(v)}M` : '—');

/** "just now", else "24 Oct" (the design's trail). */
const whenShort = (at: Date, now: Date) => (now.getTime() - at.getTime() < 60_000 ? 'just now' : dayMonth(at, now));

export type TrailEvent = {
  id: number;
  at: Date;
  action: string;
  before: unknown;
  after: unknown;
  userId: string | null;
  userName: string | null;
};

/** One audit event as the trail's entry: what changed, then when, who and for whom. */
export function trailItem(e: TrailEvent, now: Date): AuditItem {
  const who = e.userId ? shortName(e.userName) || 'Former staff' : 'System';
  const b = obj(e.before);
  const a = obj(e.after);
  const head = `${whenShort(e.at, now)} · ${who}`;
  let title: string;
  let sub = head;
  switch (e.action) {
    case 'reservation.created':
      title = 'Available → Reserved';
      sub = `${head} · for ${str(a?.leadId)}`;
      break;
    case 'reservation.extended': {
      const until = date(a?.expiresAt);
      title = `Reservation extended by ${Number(a?.days ?? 0)} days`;
      sub = until ? `${head} · until ${dayMonth(until, now)}` : head;
      break;
    }
    case 'reservation.released':
      title = 'Reserved → Available';
      sub = `${head} · released${str(a?.reason) ? ` · ${str(a?.reason)}` : ''}`;
      break;
    case 'reservation.expired':
      title = 'Reserved → Available';
      sub = `${head} · expiry confirmed`;
      break;
    case 'unit.sold':
      title = `${statusName(b?.status)} → Sold`;
      sub = str(a?.leadId) ? `${head} · for ${str(a?.leadId)}` : head;
      break;
    case 'unit.unsold':
      title = 'Sold → Available';
      sub = `${head} · ${str(a?.reason)}`;
      break;
    case 'unit.created':
      title = 'Unit created';
      sub = `${head} · ${a?.source === 'csv' ? 'CSV upload' : 'generator'}`;
      break;
    case 'unit.visibility_changed':
      title = a?.live ? 'Listed on website' : 'Hidden from website';
      break;
    case 'unit.price_changed':
      title = `Price updated ${priceOf(b?.priceEtb)} → ${priceOf(a?.priceEtb).replace('ETB ', '')}`;
      break;
    case 'unit.size_changed':
      title = `Size updated ${m2Text(b?.sizeM2 as number | null)} → ${m2Text(a?.sizeM2 as number | null)} m²`;
      break;
    default:
      title = e.action;
  }
  return { id: `au:${e.id}`, t: title, s: sub };
}

/**
 * The newest entries of each unit's trail, in one query (a window per unit). A unit whose whole history fits and has
 * no "Unit created" entry (the seed's units) ends with its record's own creation: "Unit created · 6 Nov · System".
 */
export async function unitTrails(
  db: DbOrTx,
  units: { id: string; createdAt: Date }[],
  now: Date,
): Promise<Map<string, AuditItem[]>> {
  const out = new Map<string, AuditItem[]>();
  if (!units.length) return out;
  const rn =
    sql<number>`row_number() over (partition by ${t.auditEvents.entityId} order by ${t.auditEvents.id} desc)`.as('rn');
  const ranked = db
    .select({ id: t.auditEvents.id, rn })
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.entity, 'unit'),
        inArray(
          t.auditEvents.entityId,
          units.map((u) => u.id),
        ),
      ),
    )
    .as('ranked');
  const rows = await db
    .select({
      id: t.auditEvents.id,
      entityId: t.auditEvents.entityId,
      at: t.auditEvents.at,
      action: t.auditEvents.action,
      before: t.auditEvents.before,
      after: t.auditEvents.after,
      userId: t.auditEvents.userId,
      userName: t.users.name,
    })
    .from(t.auditEvents)
    .innerJoin(ranked, eq(ranked.id, t.auditEvents.id))
    .leftJoin(t.users, eq(t.users.id, t.auditEvents.userId))
    .where(lte(ranked.rn, TRAIL_LENGTH))
    .orderBy(desc(t.auditEvents.id));
  const byUnit = new Map<string, TrailEvent[]>();
  for (const r of rows) byUnit.set(r.entityId, [...(byUnit.get(r.entityId) ?? []), r]);
  for (const u of units) {
    const events = byUnit.get(u.id) ?? [];
    const items = events.map((e) => trailItem(e, now));
    if (events.length < TRAIL_LENGTH && !events.some((e) => e.action === 'unit.created')) {
      items.push({ id: `created:${u.id}`, t: 'Unit created', s: `${whenShort(u.createdAt, now)} · System` });
    }
    out.set(u.id, items);
  }
  return out;
}

/** One trail entry by its audit ID (an action's answer). */
export async function trailItemById(db: DbOrTx, id: number, now: Date): Promise<AuditItem> {
  const [e] = await db
    .select({
      id: t.auditEvents.id,
      at: t.auditEvents.at,
      action: t.auditEvents.action,
      before: t.auditEvents.before,
      after: t.auditEvents.after,
      userId: t.auditEvents.userId,
      userName: t.users.name,
    })
    .from(t.auditEvents)
    .leftJoin(t.users, eq(t.users.id, t.auditEvents.userId))
    .where(eq(t.auditEvents.id, id));
  return trailItem(e!, now);
}

export type ActiveReservation = {
  id: string;
  leadId: string;
  leadName: string;
  leadOwnerId: string | null;
  agentId: string | null;
  agentName: string | null;
  startsAt: Date;
  expiresAt: Date;
};

/** The active reservations of these units, with their lead and agent. */
export async function activeReservations(db: DbOrTx, unitIds: string[]): Promise<Map<string, ActiveReservation>> {
  if (!unitIds.length) return new Map();
  const rows = await db
    .select({
      unitId: t.reservations.unitId,
      id: t.reservations.id,
      leadId: t.reservations.leadId,
      leadName: t.leads.name,
      leadOwnerId: t.leads.assignedUserId,
      agentId: t.reservations.agentId,
      agentName: t.users.name,
      startsAt: t.reservations.startsAt,
      expiresAt: t.reservations.expiresAt,
    })
    .from(t.reservations)
    .innerJoin(t.leads, eq(t.leads.id, t.reservations.leadId))
    .leftJoin(t.users, eq(t.users.id, t.reservations.agentId))
    .where(and(inArray(t.reservations.unitId, unitIds), eq(t.reservations.status, 'active')));
  return new Map(rows.map(({ unitId, ...r }) => [unitId, r]));
}

/** The reservation as the selected unit's box shows it; a lead outside the user's scope is named by its ID only. */
export function reservationInfo(user: CrmUser, r: ActiveReservation, now: Date): ReservationInfo {
  const visible = canSeeLead(user, { assignedUserId: r.leadOwnerId });
  return {
    id: r.id,
    leadId: r.leadId,
    lead: visible && r.leadName ? `${r.leadName} · ${r.leadId}` : r.leadId,
    leadHref: visible ? `/admin/leads/${r.leadId}` : null,
    agent: shortName(r.agentName) || 'No agent',
    agentId: r.agentId,
    resDates: resDates(r.startsAt, r.expiresAt, now),
    left: leftText(r.expiresAt, now),
    expired: r.expiresAt.getTime() <= now.getTime(),
    expiresAt: r.expiresAt.toISOString(),
  };
}

/** What the user may do with the unit (the server checks again on every action). */
export function unitPerms(
  user: CrmUser,
  status: t.UnitStatus,
  r: Pick<ActiveReservation, 'agentId' | 'expiresAt'> | null,
  now: Date,
): UnitPerms {
  const expired = !!r && r.expiresAt.getTime() <= now.getTime();
  const onIt = can(user, 'units.status', { ownerId: r?.agentId });
  return {
    reserve: status === 'available' && can(user, 'units.status'),
    release: status === 'reserved' && !!r && onIt,
    extend: status === 'reserved' && !!r && (expired ? can(user, 'reservations.decide') : onIt),
    expire: status === 'reserved' && expired && can(user, 'reservations.decide'),
    sell: status === 'available' ? can(user, 'units.status') : status === 'reserved' && (!r || onIt),
    unsell: status === 'sold' && can(user, 'reservations.unsell'),
    website: can(user, 'catalogue.edit'),
  };
}
