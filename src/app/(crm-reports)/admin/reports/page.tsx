// "Reports, roles & audit" (design/CrmReports.dc.html): the seven reports with their filters and CSV export, in the
// user's scope (an agent's own records); for a Super Admin also the permission matrix (read from
// src/server/auth/permissions.ts), the users table with invitations and account changes, the security checklist, the
// audit log viewer and the acceptance criteria. URL state: src/lib/crm/reports.ts; data: src/server/reports/reports.ts
// (figures from ./kpis.ts, shared with the Dashboard), src/server/reports/audit-log.ts.
import { crmTheme } from '@/components/crm/crm-document';
import { InviteUser } from '@/components/crm/reports/invite-user';
import { ReportsSearch } from '@/components/crm/reports/reports-search';
import { ReportsView } from '@/components/crm/reports/reports-view';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { parseReportsQuery } from '@/lib/crm/reports';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadReports } from '@/server/reports/reports';

export const dynamic = 'force-dynamic';

export default async function ReportsPage({ searchParams }: PageProps<'/admin/reports'>) {
  const user = await requireScreen('reports');
  const params = await searchParams;
  const [data, theme] = await Promise.all([loadReports(db, user, parseReportsQuery(params)), crmTheme()]);
  return (
    <CrmShell
      screen="reports"
      user={user}
      header={
        <header className="top">
          <ReportsSearch query={data.query} />
          <CrmThemeToggle initial={theme} />
          {data.admin?.canManage && (
            <InviteUser roles={data.admin.roles} teams={data.admin.teams} open={params.invite === '1'} />
          )}
        </header>
      }
    >
      <ReportsView data={data} />
    </CrmShell>
  );
}
