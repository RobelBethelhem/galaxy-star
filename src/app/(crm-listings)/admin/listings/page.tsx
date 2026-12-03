// Website listings (design/CrmListings.dc.html): the Properties page's content. The type tabs, the list with its
// publish and feature switches and website figures, the editor (details, photos with cover order, floor plans,
// visibility & SEO) with its live card preview in either site theme, and each listing's website analytics. URL state:
// src/lib/crm/listings.ts (`?type=`, `?listing=`, `?tab=`, `?q=`, `?page=`, `?new=1`); data:
// src/server/listings/screen.ts; actions: src/server/crm/listings-api.ts. A listing's unit status is read-only here:
// Units & reservations changes it (plan §4 deviation 8; Req §6).
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { ListingsSearch } from '@/components/crm/listings/listings-search';
import { ListingsView } from '@/components/crm/listings/listings-view';
import { NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inboxHref } from '@/lib/crm/leads-query';
import { parseListingsQuery } from '@/lib/crm/listings';
import { requireScreen } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import { db } from '@/server/db/client';
import { loadListings } from '@/server/listings/screen';

export const dynamic = 'force-dynamic';

export default async function ListingsPage({ searchParams }: PageProps<'/admin/listings'>) {
  const user = await requireScreen('listings');
  const query = parseListingsQuery(await searchParams);
  const [data, theme] = await Promise.all([loadListings(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="listings"
      user={user}
      header={
        <header className="top">
          <ListingsSearch query={data.query} />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {can(user, 'leads.create') && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <ListingsView data={data} />
    </CrmShell>
  );
}
