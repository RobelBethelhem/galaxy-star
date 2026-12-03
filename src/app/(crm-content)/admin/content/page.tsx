// Insights & newsroom (design/CrmContent.dc.html): the Insights page's content. The articles with their workflow
// (draft → in review → scheduled → published), the editor (content, blocks and CTA destination, SEO with length checks,
// publishing and Amharic status) with its card preview, the monthly brief's subscribers and the media kit requests.
// Data: src/server/content/screen.ts (articles, content_stats_daily, leads, subscribers, newsletter_issues,
// media_requests, the press room's page section). Saves: src/server/content/manage.ts and brief.ts through
// /api/crm/articles, /api/crm/brief and /api/crm/subscribers (docs/qa/crm-content/README.md "What saves").
import { CrmBell } from '@/components/crm/bell';
import { ContentView } from '@/components/crm/content/content-view';
import { crmTheme } from '@/components/crm/crm-document';
import { CrmSearch, NewLeadLink } from '@/components/crm/search';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inboxHref } from '@/lib/crm/leads-query';
import { requireScreen } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import { loadContent } from '@/server/content/screen';
import { db } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export default async function ContentPage() {
  const user = await requireScreen('content');
  const [data, theme] = await Promise.all([loadContent(db, user), crmTheme()]);
  return (
    <CrmShell
      screen="content"
      user={user}
      header={
        <header className="top">
          <CrmSearch />
          <CrmThemeToggle initial={theme} />
          <CrmBell user={user} />
          {can(user, 'leads.create') && <NewLeadLink href={inboxHref({ create: true })} />}
        </header>
      }
    >
      <ContentView data={data} />
    </CrmShell>
  );
}
