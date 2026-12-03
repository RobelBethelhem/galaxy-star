import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { TwoFactorForm } from '@/components/crm/auth/forms';
import { AUTH_COOKIE_PREFIX } from '@/server/auth/auth';

export const metadata: Metadata = { title: 'Two-step login · Galaxy Star CRM' };

/** The second sign-in step, reachable only while the password step's challenge cookie is set. */
export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; backup?: string }>;
}) {
  const jar = await cookies();
  const name = `${AUTH_COOKIE_PREFIX}.two_factor`;
  if (!jar.get(name) && !jar.get(`__Secure-${name}`)) redirect('/admin/login');
  const { next, backup } = await searchParams;
  const safeNext = typeof next === 'string' && next.startsWith('/admin/') && !next.includes('//') ? next : undefined;
  return (
    <AuthCard
      title="Two-step login"
      intro={
        backup
          ? 'Enter one of the backup codes you saved when you set up two-step login. Each code works once.'
          : 'Enter the 6-digit code from your authenticator app.'
      }
    >
      <TwoFactorForm next={safeNext} backup={!!backup} />
    </AuthCard>
  );
}
