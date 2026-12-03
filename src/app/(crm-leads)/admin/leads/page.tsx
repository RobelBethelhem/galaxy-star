// Leads inbox (design/CrmLeads.dc.html): every website enquiry and staff-created lead, in the user's scope, with the
// source tabs, filters, SLA countdown, assignment, duplicates and merge, what was captured and where the person came
// from, the journey, notes and next steps, Qualify → pipeline and the routing switches. URL state:
// src/lib/crm/leads-query.ts; data: src/server/leads/inbox.ts; actions: src/server/crm/leads-api.ts.
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { LeadsInbox } from '@/components/crm/leads/leads-inbox';
import { CrmSearch, NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inboxHref, parseInboxQuery } from '@/lib/crm/leads-query';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadInbox } from '@/server/leads/inbox';

export const dynamic = 'force-dynamic';

export default async function LeadsPage({ searchParams }: PageProps<'/admin/leads'>) {
  const user = await requireScreen('leads');
  const query = parseInboxQuery(await searchParams);
  const [data, theme] = await Promise.all([loadInbox(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="leads"
      user={user}
      header={
        <header className="top">
          <CrmSearch />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {data.perms.create && <NewLeadLink href={inboxHref({ ...query, create: true })} />}
        </header>
      }
    >
      <LeadsInbox data={data} query={query} />
    </CrmShell>
  );
}
