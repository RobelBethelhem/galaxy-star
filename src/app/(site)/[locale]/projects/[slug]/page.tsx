/** @jsxImportSource @/lib/copy */
// Project page (`/projects/sarbet-heights`, `/am/projects/…`): the full-screen project view of
// docs/design-handoff/design/Projects.dc.html (HANDOFF §5 "Project page"), which the design opened over the list from
// a card, as a page of its own. The design draws one view for every project; each published project renders through
// it with its own data (src/server/queries/project.ts).
//
// Page structure: the view stands alone, as the design shows it. Its `div.pv` is a fixed, full-viewport sheet with
// its own scroll (gs-web.css, unchanged) that covers the site header, footer and menu; so the page renders the sheet
// only, with no chrome hidden behind it (one h1, nothing duplicated for screen readers). Its bar's back and close
// controls lead to the Projects list (back to it as the visitor left it, when they came from it), where the menu is.
// The sheet is the page's main landmark and takes focus on load, so the keyboard scrolls it (Space, Page Down, arrows)
// and Tab starts at its back control; the tabs are deep links (#overview … #brochure), #enquire is the enquiry panel.
//
// Rendering: static. The published projects are prerendered at build (both locales); any other slug renders on its
// first request (dynamicParams) and is cached; the data is one cached read, revalidated by tag (`projects`, `listings`,
// `settings`) when the CRM publishes. The Docker build has no database (PRERENDER=0): nothing is prerendered and each
// project renders on its first request. Slugs are lower-case (`/projects/Sarbet-Heights` redirects); unknown and
// unpublished slugs are 404s.
//
// Client islands: the bar, the tabs, the Units and Payment panes, the enquiry panel and the two contact forms, around
// one small context; the hero, Overview, Construction, Location, Brochure and "You might also like" are
// server-rendered.
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy } from '@/lib/copy/server';
import { Enquiry } from '@/components/site/project/enquiry';
import {
  BrochurePane,
  ConstructionPane,
  Hero,
  LocationPane,
  OverviewPane,
  SalesGallery,
  Similar,
} from '@/components/site/project/sections';
import { ProjectViewProvider } from '@/components/site/project/state';
import { TabPanes, ViewTabs } from '@/components/site/project/tabs';
import { PaymentPane, UnitsPane } from '@/components/site/project/unit-panes';
import { ViewBar } from '@/components/site/project/view-bar';
import { prerenderAtBuild } from '@/lib/build-flags';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { projectTabs } from '@/lib/site/project-page';
import { getChromeSettings } from '@/server/queries/menu';
import { getProjectPage, getPublishedProjectSlugs } from '@/server/queries/project';

export async function generateStaticParams(): Promise<{ slug: string }[]> {
  if (!prerenderAtBuild()) return [];
  return (await getPublishedProjectSlugs()).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<'/[locale]/projects/[slug]'>): Promise<Metadata> {
  const { locale, slug } = await params;
  const data = await getProjectPage(slug.toLowerCase(), locale as Locale);
  if (!data) return {};
  const p = data.project;
  return {
    title: `${p.name} · ${p.area}`,
    description: [p.tagline && `${p.tagline}.`, data.description].filter(Boolean).join(' '),
  };
}

export default async function ProjectPage({ params }: PageProps<'/[locale]/projects/[slug]'>) {
  const { locale: param, slug } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const canonical = slug.toLowerCase();
  if (slug !== canonical) permanentRedirect(localizeHref(`/projects/${encodeURIComponent(canonical)}`, locale));
  const [data, settings] = await Promise.all([getProjectPage(canonical, locale), getChromeSettings()]);
  if (!data) notFound();
  const tabs = projectTabs(data.project);

  return (
    <ProjectViewProvider data={{ project: data.project, units: data.units, usd: data.usd }} locale={locale}>
      {/* tabIndex -1: the sheet takes focus on load (sheet-focus.ts), so the keyboard scrolls it; never in Tab order. */}
      <div className="pv" role="main" tabIndex={-1} style={{ outline: 'none' }} data-lenis-prevent="1">
        <ViewBar />
        <Hero data={data} />
        <ViewTabs />
        <div className="pv-body">
          <div className="pv-main">
            <TabPanes
              panes={{
                over: <OverviewPane data={data} />,
                units: <UnitsPane />,
                ...(tabs.includes('pay') && { pay: <PaymentPane /> }),
                cons: <ConstructionPane data={data} />,
                loc: <LocationPane data={data} />,
                ...(tabs.includes('bro') && { bro: <BrochurePane data={data} /> }),
              }}
            />
            <Similar data={data} locale={locale} />
          </div>
          {/* #enquire: the list's "Register interest" / "Join launch list" land here, under the sticky bar and tabs. */}
          <aside
            id="enquire"
            className="pv-side"
            aria-label="Enquire about this project"
            style={{ scrollMarginTop: '140px' }}
          >
            <Enquiry />
            <SalesGallery contact={settings.contact} />
          </aside>
        </div>
      </div>
    </ProjectViewProvider>
  );
}
