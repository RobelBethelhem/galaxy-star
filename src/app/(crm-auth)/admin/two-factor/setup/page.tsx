import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { linkStyle } from '@/components/crm/auth/fields';
import { TwoFactorSetupForm } from '@/components/crm/auth/forms';
import { getCrmUser, loginUrl } from '@/server/auth/guards';
import { requiresTwoFactor } from '@/server/auth/permissions';

export const metadata: Metadata = { title: 'Set up two-step login · Galaxy Star CRM' };

/**
 * Two-step enrolment. Super Admins and Sales Managers are sent here after signing in until they have enrolled (every
 * other CRM page and API refuses them meanwhile); other roles may turn it on here too.
 */
export default async function TwoFactorSetupPage() {
  const current = await getCrmUser();
  if (current.status === 'signed-out') redirect(loginUrl('/admin/two-factor/setup'));
  const { user } = current;
  if (user.twoFactorEnabled) {
    return (
      <AuthCard
        title="Two-step login is on"
        intro="Your account asks for a code from your authenticator app at sign-in."
      >
        <a href="/admin/dashboard" style={linkStyle}>
          Go to the dashboard
        </a>
      </AuthCard>
    );
  }
  const required = requiresTwoFactor(user.actor.role);
  return (
    <AuthCard
      title="Set up two-step login"
      intro={
        required
          ? 'Your role needs two-step login before you can use the CRM. Confirm your password, then link an authenticator app on your phone.'
          : 'Add a code from an authenticator app to your sign-in. Confirm your password to start.'
      }
    >
      <TwoFactorSetupForm />
    </AuthCard>
  );
}
