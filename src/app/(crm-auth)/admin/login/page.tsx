import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/crm/auth/auth-card';
import { SignInForm } from '@/components/crm/auth/forms';
import { getCrmUser } from '@/server/auth/guards';

export const metadata: Metadata = { title: 'Sign in · Galaxy Star CRM' };

const safeNext = (next: unknown) =>
  typeof next === 'string' && next.startsWith('/admin/') && !next.startsWith('/admin/login') && !next.includes('//')
    ? next
    : undefined;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  const current = await getCrmUser();
  if (current.status === 'ok') redirect(next ?? '/admin/dashboard');
  if (current.status === 'needs-2fa') redirect('/admin/two-factor/setup');
  return (
    <AuthCard title="Sign in" intro="For Galaxy Star staff. Accounts are created by invitation from an administrator.">
      <SignInForm next={next} />
    </AuthCard>
  );
}
