// Leads & pipeline (design/CrmPipeline.dc.html): every lead in the user's scope as a board of the eight stages or a
// list, with the design's saved views, filters and search; cards move by drag and drop, the keyboard or their buttons
// (the stage service decides), Lost asks for a reason, and the list's bulk bar assigns, advances and exports. URL
// state: src/lib/crm/pipeline.ts; data and actions: src/server/leads/pipeline.ts, src/server/crm/pipeline-api.ts.
// "Customers" in the sidebar opens the list view (?view=list).
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { PipelineBoard } from '@/components/crm/pipeline/pipeline-board';
import { PipelineSearch } from '@/components/crm/pipeline/pipeline-search';
import { NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inboxHref } from '@/lib/crm/leads-query';
import { parsePipelineQuery } from '@/lib/crm/pipeline';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadPipeline } from '@/server/leads/pipeline';

export const dynamic = 'force-dynamic';

export default async function PipelinePage({ searchParams }: PageProps<'/admin/pipeline'>) {
  const user = await requireScreen('pipeline');
  const query = parsePipelineQuery(await searchParams);
  const [data, theme] = await Promise.all([loadPipeline(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="pipeline"
      user={user}
      header={
        <header className="top">
          <PipelineSearch query={query} />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {/* The design links "Import CSV" to the Pipeline itself; importing leads is not built (an open question). */}
          <a
            className="btn btn-ghost"
            aria-disabled="true"
            title="Importing leads from a CSV file is not available yet"
          >
            Import CSV
          </a>
          {data.perms.create && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <PipelineBoard data={data} query={query} />
    </CrmShell>
  );
}
