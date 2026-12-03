/** @jsxImportSource @/lib/copy */
// About (`/about`, `/am/about`): the port of docs/design-handoff/design/About.dc.html (HANDOFF §5 "About") inside the
// shared chrome: the hero with the company figures, our story with the milestones timeline (#story), mission, vision
// and values, leadership (#team), how we build (#process), careers with the application dialog (#careers) and visit
// us with "Book a meeting" (#visit). The menu, the footer and Home link to those sections. The design has no Amharic
// deck beyond the menu, so /am shows the same English copy under the Amharic header (as on the other pages).
//
// Rendering: static. The data is one cached read (getAboutPage(): the company content and figures, the open roles
// and the page's sections, revalidated by tag when the CRM publishes: `settings`, `pages`, `careers`, and the
// projects' tags for the calculated figures; the gallery's details are the `settings` tag). The page itself is also
// regenerated every hour, so the meeting form's server-rendered days and the timeline's current year stay current;
// the form's island then follows the visitor's clock. Client islands: the timeline, the Apply buttons, the
// application dialog and the meeting form.
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy, siteText } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { CareersDialog } from '@/components/site/about/careers';
import { Careers, Hero, Process, Story, Team, Values, Visit } from '@/components/site/about/sections';
import { SitePage } from '@/components/site/chrome/site-page';
import { heroLead, initialYearIndex } from '@/lib/site/about';
import type { Locale } from '@/lib/site/l10n';
import { getAboutPage } from '@/server/queries/about';
import { getChromeSettings } from '@/server/queries/menu';

export const revalidate = 3600;

/** The server's clock in minutes, for the meeting form's days (hydration renders them; the browser then uses its own). */
const serverClock = () => Math.floor(Date.now() / 60_000);
/** This year in Addis Ababa (UTC+3), for the year the timeline opens on. */
const addisYear = () => new Date(Date.now() + 3 * 3_600_000).getUTCFullYear();

export async function generateMetadata({ params }: PageProps<'/[locale]/about'>): Promise<Metadata> {
  const { locale } = await params;
  const { figures } = await getAboutPage(locale as Locale);
  // The page copy has no Amharic yet, so /am uses the English title and description too.
  return { title: await siteText(locale, 'About us'), description: await siteText(locale, heroLead(figures.founded)) };
}

export default async function AboutPage({ params }: PageProps<'/[locale]/about'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const [data, settings, layout] = await Promise.all([
    getAboutPage(locale),
    getChromeSettings(),
    getPageLayout('about'),
  ]);
  return (
    <SitePage page="about" overlays={<CareersDialog />}>
      <PageParts
        page="about"
        locale={locale}
        layout={layout}
        parts={{
          hero: <Hero locale={locale} image={data.hero} figures={data.figures} />,
          story: (
            <Story
              locale={locale}
              story={data.story}
              timeline={data.timeline}
              delivered={data.figures.delivered}
              initialYear={initialYearIndex(
                data.timeline.map((y) => y.year),
                addisYear(),
              )}
            />
          ),
          values: <Values values={data.values} />,
          team: <Team leadership={data.leadership} />,
          process: <Process locale={locale} process={data.process} />,
          careers: <Careers roles={data.roles} />,
          visit: <Visit contact={settings.contact} meeting={data.meeting} serverMinute={serverClock()} />,
        }}
      />
    </SitePage>
  );
}
