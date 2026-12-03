// Lead capture & campaigns (design/CrmLeadGen.dc.html): the website's capture points with their leads and switches,
// the routing rules, the campaigns from click to sale with their cost per qualified lead, the UTM link builder with
// its QR code, short tracked links (/go/<code>) per placement, and the lead magnets. URL state: src/lib/crm/lead-gen.ts
// (`?form=`, `?campaign=`, `?link=`, `?links=`, `?q=`); data: src/server/lead-gen/screen.ts; actions:
// src/server/crm/lead-gen-api.ts.
import { crmTheme } from '@/components/crm/crm-document';
import { LeadGenSearch } from '@/components/crm/lead-gen/lead-gen-search';
import { LeadGenView } from '@/components/crm/lead-gen/lead-gen-view';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { leadGenHref, parseLeadGenQuery } from '@/lib/crm/lead-gen';
import { requireScreen } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import { db } from '@/server/db/client';
import { loadLeadGen } from '@/server/lead-gen/screen';

export const dynamic = 'force-dynamic';

export default async function LeadGenPage({ searchParams }: PageProps<'/admin/lead-capture'>) {
  const user = await requireScreen('lead-gen');
  const query = parseLeadGenQuery(await searchParams);
  const [data, theme] = await Promise.all([loadLeadGen(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="lead-gen"
      user={user}
      header={
        <header className="top">
          <LeadGenSearch query={data.query} />
          <a className="btn btn-ghost" href="/admin/reports?report=source&by=campaign&period=30d">
            Marketing report
          </a>
          <CrmThemeToggle initial={theme} />
          {can(user, 'campaigns.create') && (
            <a className="btn btn-gold" href={leadGenHref({ ...data.query, campaign: 'new' }, '#ce-h')}>
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14"></path>
              </svg>
              New campaign
            </a>
          )}
        </header>
      }
    >
      <LeadGenView data={data} />
    </CrmShell>
  );
}
