import type { Metadata } from 'next';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { ResetPasswordForm, ResetRequestForm } from '@/components/crm/auth/forms';

export const metadata: Metadata = {
  title: 'Reset your password · Galaxy Star CRM',
  referrer: 'no-referrer',
};

/** Without a token: ask for a reset link. With `?token=` (the emailed link): choose the new password. */
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (typeof token === 'string' && token) {
    return (
      <AuthCard
        title="Choose a new password"
        intro="Every other session of your account is signed out when it changes."
      >
        <ResetPasswordForm token={token} />
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Reset your password"
      intro="Enter the email address of your CRM account. We'll send you a link to choose a new password."
    >
      <ResetRequestForm />
    </AuthCard>
  );
}
