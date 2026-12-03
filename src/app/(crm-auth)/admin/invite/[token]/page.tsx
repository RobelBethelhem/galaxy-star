import type { Metadata } from 'next';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { linkStyle } from '@/components/crm/auth/fields';
import { AcceptInvitationForm } from '@/components/crm/auth/forms';
import { ROLE_LABELS } from '@/server/auth/permissions';
import { findInvitation } from '@/server/auth/staff';
import { db } from '@/server/db/client';

export const metadata: Metadata = {
  title: 'Accept your invitation · Galaxy Star CRM',
  // The token is in the path: don't pass it on in the Referer header.
  referrer: 'no-referrer',
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invitation = await findInvitation(db, decodeURIComponent(token));
  if (invitation.status !== 'valid') {
    const expired = invitation.status === 'expired';
    return (
      <AuthCard
        title={expired ? 'This invitation has expired' : 'This invitation link is not valid'}
        intro={
          expired
            ? 'Invitations work for 3 days. Ask an administrator to send you a new one.'
            : 'It may have been used already. If you set your password before, sign in; otherwise ask an administrator for a new invitation.'
        }
      >
        <a href="/admin/login" style={linkStyle}>
          Go to sign in
        </a>
      </AuthCard>
    );
  }
  const { user } = invitation;
  return (
    <AuthCard
      title="Welcome to the Galaxy Star CRM"
      intro={`You have been invited as ${ROLE_LABELS[user.role]}. Check your name and choose a password.`}
    >
      <AcceptInvitationForm token={decodeURIComponent(token)} email={user.email} name={user.name} />
    </AuthCard>
  );
}
