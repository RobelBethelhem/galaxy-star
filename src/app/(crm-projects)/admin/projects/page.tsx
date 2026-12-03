// Projects (design/CrmProjects.dc.html): the Projects page's content. The status tabs, the list with each project's
// progress and availability, the editor (overview, units & pricing, payment plan, construction with its site updates,
// the launch list or waitlist and followers) with its live card preview in either site theme. URL state:
// src/lib/crm/projects.ts (`?status=`, `?project=`, `?tab=`, `?q=`, `?lq=`); data: src/server/projects/screen.ts;
// actions: src/server/crm/projects-api.ts. Units' status and availability are read-only here: Units & reservations
// changes them (Req §6).
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { ProjectsSearch } from '@/components/crm/projects/projects-search';
import { ProjectsView } from '@/components/crm/projects/projects-view';
import { NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inboxHref } from '@/lib/crm/leads-query';
import { parseProjectsQuery } from '@/lib/crm/projects';
import { requireScreen } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import { db } from '@/server/db/client';
import { loadProjects } from '@/server/projects/screen';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage({ searchParams }: PageProps<'/admin/projects'>) {
  const user = await requireScreen('projects');
  const query = parseProjectsQuery(await searchParams);
  const [data, theme] = await Promise.all([loadProjects(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="projects"
      user={user}
      header={
        <header className="top">
          <ProjectsSearch query={data.query} />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {can(user, 'leads.create') && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <ProjectsView data={data} />
    </CrmShell>
  );
}
