// Customer profile (design/CrmLead.dc.html): one lead with its stage stepper, "Mark lost" (a reason is required) and
// "Reopen lead" (Sales Manager and above), contact, details and owner, the interested property, source & attribution
// with every visit, the activity timeline (CRM activities and the website journey), logging, the next follow-up and
// tasks, site visits and the reservation (read-only). Data: src/server/leads/profile.ts; actions:
// src/server/crm/lead-api.ts (stage, lost, reopen, activities, tasks, priority) and the inbox's assign.
// An agent opening another agent's lead is sent to the "no access" page.
import { notFound, redirect } from 'next/navigation';
import { crmTheme } from '@/components/crm/crm-document';
import { LeadProfileView } from '@/components/crm/lead/lead-profile';
import { CrmSearch } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadLeadProfile } from '@/server/leads/profile';

export const dynamic = 'force-dynamic';

export default async function LeadPage({ params }: PageProps<'/admin/leads/[id]'>) {
  const user = await requireScreen('lead');
  const { id } = await params;
  if (!/^GS-\d{6}$/i.test(id)) notFound();
  const [res, theme] = await Promise.all([loadLeadProfile(db, user, id.toUpperCase()), crmTheme()]);
  if (res.status === 'not_found') notFound();
  if (res.status === 'forbidden') redirect('/admin/forbidden');
  return (
    <CrmShell
      screen="lead"
      user={user}
      header={
        <header className="top">
          <CrmSearch placeholder="Search leads, properties, IDs…" kbd={false} inlineLabel />
          <a className="btn btn-ghost" href="/admin/pipeline">
            ← Back to pipeline
          </a>
          <CrmThemeToggle initial={theme} />
        </header>
      }
    >
      <LeadProfileView data={res.profile} />
    </CrmShell>
  );
}
