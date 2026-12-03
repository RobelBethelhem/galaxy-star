// Home & pages (design/CrmWebsite.dc.html): the homepage CMS. The page tree, Home's sections with show/hide and their
// bilingual status, the section editor with the hero's live preview in English and Amharic, SEO with its search result
// preview, the links & CTAs check and the collections that feed the sections. Data: src/server/website/screen.ts (the
// website's own hero copy and search title, page drafts, trust figures, testimonials, delivered slots, articles, FAQs,
// media, Home's photo slots and the media library). "Publish N changes" and the photo uploads save through
// src/server/crm/website-api.ts (docs/qa/crm-website/README.md).
import { crmTheme } from '@/components/crm/crm-document';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { WebsiteMain, WebsiteState, WebsiteTop } from '@/components/crm/website/website-view';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadWebsite } from '@/server/website/screen';

export const dynamic = 'force-dynamic';

export default async function WebsitePage() {
  const user = await requireScreen('website');
  const [data, theme] = await Promise.all([loadWebsite(db, user), crmTheme()]);
  return (
    <WebsiteState data={data}>
      <CrmShell screen="website" user={user} header={<WebsiteTop theme={theme} />}>
        <WebsiteMain />
      </CrmShell>
    </WebsiteState>
  );
}
