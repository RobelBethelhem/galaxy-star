// The media library (an addition at the owner's request, 10 Nov 2026; no design): the website's photos with their
// descriptions and where each is used; photos are added here and chosen in Home & pages ("Browse photos"). It has the
// Home & pages stylesheets and access rule (Website content & media), and its own item in the sidebar.
// Data: src/server/media/library.ts; the island: src/components/crm/media/media-library.tsx.
import type { Metadata } from 'next';
import { crmTheme } from '@/components/crm/crm-document';
import { MediaLibrary } from '@/components/crm/media/media-library';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadMediaLibrary } from '@/server/media/library';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Media library · Galaxy Star CRM' };

export default async function MediaPage() {
  const user = await requireScreen('website');
  const [data, theme] = await Promise.all([loadMediaLibrary(db, user), crmTheme()]);
  const used = data.items.filter((m) => m.uses.length > 0).length;
  return (
    <CrmShell
      screen="website"
      active="media"
      user={user}
      header={
        <header className="top">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: '0' }}>
            <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
              Website CMS
            </span>
            <strong style={{ fontSize: '15px' }}>
              Media library · {data.items.length} {data.items.length === 1 ? 'photo' : 'photos'}, {used} in use
            </strong>
          </div>
          <a className="btn btn-ghost" href="/admin/website">
            Home &amp; pages
          </a>
          <CrmThemeToggle initial={theme} />
        </header>
      }
    >
      <MediaLibrary data={data} />
    </CrmShell>
  );
}
