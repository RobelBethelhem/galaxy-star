// Currencies & rates (an addition at the owner's request, 12 Nov 2026; it has no design, so it lives in Website
// listings' document and is built from its stylesheets' own classes): staff enter what one unit of each currency is
// worth in birr, each day; the website's visitors can then see prices in the currencies switched on here. Data and
// saving: src/server/rates/rates.ts; the view: src/components/crm/rates/rates-view.tsx.
import type { Metadata } from 'next';
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { RatesView } from '@/components/crm/rates/rates-view';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadRates } from '@/server/rates/rates';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Currencies & rates · Galaxy Star CRM' };

export default async function CurrenciesPage() {
  const user = await requireScreen('listings');
  const [data, theme] = await Promise.all([loadRates(db, user), crmTheme()]);
  return (
    <CrmShell
      screen="listings"
      active="currencies"
      user={user}
      header={
        <header className="top">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: '0' }}>
            <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
              Inventory
            </span>
            <strong style={{ fontSize: '15px' }}>Currencies &amp; exchange rates</strong>
          </div>
          <a className="btn btn-ghost" href="/admin/listings">
            Website listings
          </a>
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
        </header>
      }
    >
      <RatesView data={data} />
    </CrmShell>
  );
}
