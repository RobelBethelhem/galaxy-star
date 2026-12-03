// The sales command centre (design/CrmDashboard.dc.html): lead, visit, reservation and sales KPIs with the period
// before, the 12-week trend, the funnel, lead sources, recent leads, follow-ups due, upcoming visits, the live activity
// feed, top properties, inventory and each sales person's load, all in the user's scope; the design's banner per role
// and, for a Super Admin, "View as" (read-only, audited). URL state: src/lib/crm/dashboard.ts; data:
// src/server/reports/dashboard.ts (figures in ./kpis.ts, shared with CrmReports).
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { DashboardView } from '@/components/crm/dashboard/dashboard-view';
import { ViewAsSelect } from '@/components/crm/dashboard/view-as';
import { CrmSearch, NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { parseDashboardQuery } from '@/lib/crm/dashboard';
import { inboxHref } from '@/lib/crm/leads-query';
import { requireScreen } from '@/server/auth/guards';
import { ROLE_LABELS, can } from '@/server/auth/permissions';
import { db } from '@/server/db/client';
import { VIEW_AS_ROLES, loadDashboard, viewAsPeople } from '@/server/reports/dashboard';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({ searchParams }: PageProps<'/admin/dashboard'>) {
  const user = await requireScreen('dashboard');
  const query = parseDashboardQuery(await searchParams);
  // "View as" belongs to the real person (a Super Admin), whatever they are viewing as now.
  const mayViewAs = can({ id: user.actor.id, role: user.actor.role }, 'view_as');
  const [data, theme, people] = await Promise.all([
    loadDashboard(db, user, query),
    crmTheme(),
    mayViewAs ? viewAsPeople(db) : Promise.resolve([]),
  ]);
  return (
    <CrmShell
      screen="dashboard"
      user={user}
      header={
        <header className="top">
          <CrmSearch placeholder="Search leads, properties, IDs (GS-000125)…" inlineLabel />
          <ViewAsSelect
            options={VIEW_AS_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
            role={user.role}
            person={user.viewAs?.userId ?? null}
            people={people}
            enabled={mayViewAs}
          />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {can(user, 'leads.create') && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <DashboardView data={data} />
    </CrmShell>
  );
}
