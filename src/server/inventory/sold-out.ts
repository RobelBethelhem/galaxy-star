// A project is Sold out when every one of its units is sold, by itself (at the owner's request, 12 Nov 2026):
// - the last unit is marked sold → the project's status becomes Sold out, and what it was is remembered;
// - a sale is undone, a reservation of a sold-out project is released, or units are added → it goes back to that status.
// Reserved is not sold: a reservation can expire or be released and the home is available again, so a project whose
// last homes are reserved is not sold out (the website says "No units left" for it; src/lib/site/project-search.ts).
// Called inside the unit's own transaction by the status changes (./transitions.ts) and the bulk "Add units"
// (./bulk.ts); audited as `project.status_changed` with `auto`, by the person whose action caused it.
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import type { Tx } from '@/server/db/types';

export type SoldOutChange = { name: string; status: t.ProjectStatus; change: 'sold_out' | 'reopened' };

/** How many of a project's units there are, and how many are not sold (available or reserved). */
export async function unitsNotSold(tx: Tx, projectId: string): Promise<{ total: number; open: number }> {
  const [n] = await tx
    .select({
      total: sql<number>`count(*)`.mapWith(Number),
      open: sql<number>`coalesce(sum(${t.units.status} <> 'sold'), 0)`.mapWith(Number),
    })
    .from(t.units)
    .where(eq(t.units.projectId, projectId));
  return { total: n?.total ?? 0, open: n?.open ?? 0 };
}

/** Sets or lifts Sold out after a unit of the project changed; answers what changed, or null. */
export async function syncSoldOut(
  tx: Tx,
  actor: { id: string | null; ip?: string | null },
  projectId: string,
  now: Date,
): Promise<SoldOutChange | null> {
  const [p] = await tx
    .select({
      name: t.projects.name,
      status: t.projects.status,
      from: t.projects.soldOutFrom,
      progress: t.projects.progressPercent,
    })
    .from(t.projects)
    .where(eq(t.projects.id, projectId));
  if (!p) return null;
  const { total, open } = await unitsNotSold(tx, projectId);
  const allSold = total > 0 && open === 0;
  if (allSold === (p.status === 'sold_out')) return null;

  // Back to what it was; a project staff marked Sold out by hand has no memory: by its construction progress.
  const status: t.ProjectStatus = allSold
    ? 'sold_out'
    : (p.from ?? (p.progress >= 100 ? 'ready_to_move' : 'under_construction'));
  await tx
    .update(t.projects)
    .set({ status, soldOutFrom: allSold ? p.status : null, updatedAt: now })
    .where(eq(t.projects.id, projectId));
  await audit(tx, {
    actorId: actor.id,
    action: 'project.status_changed',
    entity: 'project',
    entityId: projectId,
    before: { status: p.status },
    after: { status, name: p.name, auto: allSold ? 'every unit is sold' : 'a unit is not sold' },
    ip: actor.ip ?? null,
    at: now,
  });
  return { name: p.name, status, change: allSold ? 'sold_out' : 'reopened' };
}
