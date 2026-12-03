import type { Metadata } from 'next';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { linkStyle } from '@/components/crm/auth/fields';
import { requireUser } from '@/server/auth/guards';
import { signOutAction } from '@/server/auth/actions';
import { ROLE_LABELS } from '@/server/auth/permissions';

export const metadata: Metadata = { title: 'No access · Galaxy Star CRM' };

/** Where the guards send a signed-in user who opens a screen their role can't use. */
export default async function ForbiddenPage() {
  const user = await requireUser();
  return (
    <AuthCard
      title="You don't have access to that screen"
      intro={`Your role (${ROLE_LABELS[user.role]}) can't open it. Ask an administrator if you need access.`}
    >
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <a href="/admin/dashboard" className="btn btn-gold" style={{ minHeight: 44 }}>
          Go to the dashboard
        </a>
        <form action={signOutAction}>
          <button type="submit" className="btn btn-ghost" style={{ minHeight: 44, ...linkStyle }}>
            Sign out
          </button>
        </form>
      </div>
    </AuthCard>
  );
}
