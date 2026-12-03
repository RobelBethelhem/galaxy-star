// The top bar's notifications button (CrmLeads, CrmDashboard, CrmPipeline), with the user's live unread count:
// "Notifications, 4 unread" and the red dot when there are some, "Notifications" without the dot otherwise.
// What opening it shows has no design yet; the list comes from GET /api/crm/notifications.
import type { CrmUser } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { unreadCount } from '@/server/notifications';

export async function CrmBell({ user }: { user: CrmUser }) {
  const unread = await unreadCount(db, user.actor.id);
  return (
    <button type="button" className="ib" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"></path>
      </svg>
      {unread > 0 && <span className="dotn"></span>}
    </button>
  );
}
