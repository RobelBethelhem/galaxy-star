// Menu, about & careers (design/CrmCompany.dc.html): the site menu and its dropdowns, the phone drawer's quick links,
// the About page's figures, timeline and leadership, the open roles and applications, and the meetings booked on the
// website. URL state: `?tab=about|careers|meetings` (src/lib/crm/company.ts); data: src/server/company/screen.ts;
// island: src/components/crm/company/company-view.tsx. Saving: only the meetings (their visits' services); the rest
// of the editors are drafts with an honest "Not saved" line until Phase 5 (docs/qa/crm-company/README.md).
import { CrmBell } from '@/components/crm/bell';
import { CompanyView } from '@/components/crm/company/company-view';
import { crmTheme } from '@/components/crm/crm-document';
import { CrmSearch, NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { parseCompanyTab } from '@/lib/crm/company';
import { inboxHref } from '@/lib/crm/leads-query';
import { requireScreen } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import { loadCompany } from '@/server/company/screen';
import { db } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export default async function CompanyPage({ searchParams }: PageProps<'/admin/company'>) {
  const user = await requireScreen('company');
  const tab = parseCompanyTab((await searchParams).tab);
  const [data, theme] = await Promise.all([loadCompany(db, user, tab), crmTheme()]);
  return (
    <CrmShell
      screen="company"
      user={user}
      header={
        <header className="top">
          <CrmSearch />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {can(user, 'leads.create') && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <CompanyView data={data} />
    </CrmShell>
  );
}
