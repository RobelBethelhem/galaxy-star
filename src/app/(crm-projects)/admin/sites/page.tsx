// Sites & locations (an addition at the owner's request, 12 Nov 2026; it has no design, so it lives in Projects'
// document and is built from its stylesheets' own classes and the Projects editor's map): the places the company builds
// or sells in, each with its point on the map. Data and saving: src/server/sites/sites.ts; the view:
// src/components/crm/sites/sites-view.tsx.
import type { Metadata } from 'next';
import { CrmBell } from '@/components/crm/bell';
import { crmTheme } from '@/components/crm/crm-document';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { SitesView } from '@/components/crm/sites/sites-view';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadSites } from '@/server/sites/sites';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sites & locations · Galaxy Star CRM' };

export default async function SitesPage() {
  const user = await requireScreen('projects');
  const [data, theme] = await Promise.all([loadSites(db, user), crmTheme()]);
  return (
    <CrmShell
      screen="projects"
      active="sites"
      user={user}
      header={
        <header className="top">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: '0' }}>
            <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
              Inventory
            </span>
            <strong style={{ fontSize: '15px' }}>Sites &amp; locations</strong>
          </div>
          <a className="btn btn-ghost" href="/admin/projects">
            Projects
          </a>
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
        </header>
      }
    >
      <SitesView data={data} />
    </CrmShell>
  );
}
