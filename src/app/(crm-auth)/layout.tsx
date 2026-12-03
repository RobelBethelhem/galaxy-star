// Root layout for the CRM screens without a design: sign-in, two-step login, invitation, password reset and "no
// access" (docs/plan.md §2.6). They load the CRM tokens and component classes only; `pnpm css:check` verifies this.
import '@/styles/fonts/crm.css';
import '@/styles/crm/crm-tokens.css';
import '@/styles/crm/crm-ui.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { CrmDocument } from '@/components/crm/crm-document';

export const metadata: Metadata = {
  title: 'Sign in · Galaxy Star CRM',
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <CrmDocument bodyStyle={{ margin: 0 }}>{children}</CrmDocument>;
}
