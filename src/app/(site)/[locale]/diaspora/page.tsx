/** @jsxImportSource @/lib/copy */
// Diaspora & Investment (`/diaspora`, `/am/diaspora`): the port of docs/design-handoff/design/Diaspora.dc.html (HANDOFF
// §5 "Diaspora & Investment") inside the shared chrome: the hero, the six-step journey (#journey), the video
// consultation booker with time zones (#book), the keys handover band, the investment paths, the FAQ and the desk's
// banner. The design has no Amharic deck beyond the menu, so /am shows the same English copy under the Amharic header
// (as on Properties and Projects).
//
// Rendering: static. The data is one cached read (getDiasporaPage(), revalidated by tag when the CRM publishes the
// page's sections or FAQ; the desk's number is the `settings` tag). The page itself is also regenerated every hour,
// so the booker's server-rendered day chips stay current: the island then follows the visitor's clock and time zone
// (src/components/site/diaspora/booker.tsx). Client islands: the journey's step tabs, the booker, the FAQ.
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy, siteText } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { SitePage } from '@/components/site/chrome/site-page';
import { Book, DeskBanner, Faq, Handover, Hero, Journey, Paths } from '@/components/site/diaspora/sections';
import type { Locale } from '@/lib/site/l10n';
import { getDiasporaPage } from '@/server/queries/diaspora';
import { getChromeSettings } from '@/server/queries/menu';

export const revalidate = 3600;

/** The server's clock in minutes, for the booker's day chips (hydration renders them; the browser then uses its own). */
const serverClock = () => Math.floor(Date.now() / 60_000);

/** The hero's lead. The page copy has no Amharic yet, so /am uses the English title and description too. */
const DESCRIPTION =
  'Shortlist, tour, reserve and verify a home in Addis Ababa without booking a flight. A dedicated diaspora advisor ' +
  'works in your time zone and keeps every document on record.';

export async function generateMetadata({ params }: PageProps<'/[locale]/diaspora'>): Promise<Metadata> {
  const { locale } = await params;
  return { title: await siteText(locale, 'Diaspora & Investment'), description: await siteText(locale, DESCRIPTION) };
}

export default async function DiasporaPage({ params }: PageProps<'/[locale]/diaspora'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const [data, settings, layout] = await Promise.all([
    getDiasporaPage(locale),
    getChromeSettings(),
    getPageLayout('diaspora'),
  ]);
  const serverMinute = serverClock();
  return (
    <SitePage page="diaspora">
      <PageParts
        page="diaspora"
        locale={locale}
        layout={layout}
        parts={{
          hero: <Hero image={data.hero} features={data.features} />,
          journey: <Journey steps={data.steps} documents={data.documents} />,
          book: <Book book={data.book} serverMinute={serverMinute} />,
          handover: <Handover image={data.handover} />,
          paths: <Paths locale={locale} paths={data.paths} />,
          faq: <Faq locale={locale} faqs={data.faqs} checklistHref={data.checklistHref} />,
          banner: <DeskBanner whatsapp={settings.contact.whatsapp} />,
        }}
      />
    </SitePage>
  );
}
