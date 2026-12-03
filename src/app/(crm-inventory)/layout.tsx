// Root layout for the CRM screen "Units & reservations" (design/CrmInventory.dc.html).
// It imports exactly the stylesheets that design loads, in the same order; `pnpm css:check` verifies this.
import '@/styles/fonts/crm.css';
import '@/styles/crm/crm-tokens.css';
import '@/styles/crm/screens/inventory.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { CrmDocument } from '@/components/crm/crm-document';

export const metadata: Metadata = {
  title: 'Units & reservations · Galaxy Star CRM',
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <CrmDocument>{children}</CrmDocument>;
}
