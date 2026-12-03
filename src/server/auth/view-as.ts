// "View as" (CrmDashboard's switch; HANDOFF §7: "shows how the interface narrows per role"): a Super Admin sees the
// CRM as another role, or as one person with that role (for "Own records"), read-only. It lives on the session row,
// so it ends with the session; starting and ending it is audited. While it is on, every guard evaluates the viewed
// role and refuses anything but viewing (see `CrmUser.readOnly`).
import 'server-only';
import { eq } from 'drizzle-orm';
import { audit } from '@/server/audit';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import type { CrmUser } from './guards';
import { can, isRole, type Role } from './permissions';

export type ViewAsResult = { ok: true } | { ok: false; error: 'forbidden' | 'invalid' };

export async function startViewAs(
  db: Database,
  user: CrmUser,
  target: { role: Role; userId?: string | null },
): Promise<ViewAsResult> {
  // The real person must be allowed, whatever they are viewing as right now.
  if (!can({ id: user.actor.id, role: user.actor.role }, 'view_as')) return { ok: false, error: 'forbidden' };
  if (!isRole(target.role)) return { ok: false, error: 'invalid' };
  const userId = target.userId || null;
  if (userId) {
    const [viewed] = await db
      .select({ role: t.users.role, active: t.users.active })
      .from(t.users)
      .where(eq(t.users.id, userId));
    if (!viewed || viewed.role !== target.role) return { ok: false, error: 'invalid' };
  }
  await db.transaction(async (tx) => {
    await tx
      .update(t.sessions)
      .set({ viewAsRole: target.role, viewAsUserId: userId })
      .where(eq(t.sessions.id, user.sessionId));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'view_as.started',
      entity: 'user',
      entityId: userId ?? user.actor.id,
      before: user.viewAs ? { role: user.viewAs.role, userId: user.viewAs.userId } : null,
      after: { role: target.role, userId },
      ip: user.ip,
    });
  });
  return { ok: true };
}

export async function stopViewAs(db: Database, user: CrmUser): Promise<ViewAsResult> {
  if (!user.viewAs) return { ok: true };
  await db.transaction(async (tx) => {
    await tx.update(t.sessions).set({ viewAsRole: null, viewAsUserId: null }).where(eq(t.sessions.id, user.sessionId));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'view_as.ended',
      entity: 'user',
      entityId: user.viewAs!.userId ?? user.actor.id,
      before: { role: user.viewAs!.role, userId: user.viewAs!.userId },
      ip: user.ip,
    });
  });
  return { ok: true };
}
