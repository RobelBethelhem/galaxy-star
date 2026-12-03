/** @jsxImportSource @/lib/copy */
// Projects (`/projects`, `/am/projects`): the port of the projects list of docs/design-handoff/design/Projects.dc.html
// (HANDOFF §5 "Projects list") inside the shared chrome. The design's full-screen project view is the project page,
// /projects/[slug]: every card, map pin, compare column and the launch spotlight link to it.
//
// Rendering: dynamic, from the URL. The status tab, every filter, the sort and the view live in the query
// (src/lib/site/project-query.ts), so the server renders exactly the URL's state: /projects?status=under-construction
// arrives with that tab selected and only those projects, with no flash of other results and no layout shift. The
// data comes from MySQL through one cached query (getProjectsPage(), revalidated by tag when the CRM publishes), so a
// request costs a render, not a database round trip. In the browser the islands filter the same data without a server
// round trip and write each change back to the URL with the history API (shareable, back button works).
//
// Server-rendered: the hero and its figures, the launch spotlight (its countdown is a tiny island) and the delivery
// record. Client islands: the status tabs, the filter bar, the results, the launch-list form, the compare tray/table.
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy, siteText } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { SitePage } from '@/components/site/chrome/site-page';
import { MediaImage } from '@/components/site/media-image';
import { CompareDialog, CompareTray } from '@/components/site/projects/compare';
import { FilterBar } from '@/components/site/projects/filter-bar';
import { LaunchDays } from '@/components/site/projects/launch-days';
import { LaunchList } from '@/components/site/projects/launch-list';
import { Results } from '@/components/site/projects/results';
import { ProjectsProvider } from '@/components/site/projects/state';
import { StatusTabs } from '@/components/site/projects/status-tabs';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { projectHref, projectSectionHref } from '@/lib/site/project-query';
import { daysUntil, PROJECT_STATUS_TEXT } from '@/lib/site/project-search';
import { getProjectsPage } from '@/server/queries/projects';

/** The countdown as this request sees it (rendered per request; the browser then counts with its own clock). */
const daysFromNow = (iso: string) => daysUntil(iso, Date.now());

const LEAD =
  'from finished residences you can walk through today to new launches you can reserve at early-bird prices.';

export async function generateMetadata({ params }: PageProps<'/[locale]/projects'>): Promise<Metadata> {
  const { locale } = await params;
  const { figures } = await getProjectsPage();
  return {
    title: await siteText(locale, 'Projects'),
    description: await siteText(locale, `${figures.projects} developments in Addis Ababa, ${LEAD}`),
  };
}

/** The delivery record's columns (Projects.dc.html `.tbl`). */
const RECORD_COLUMNS = {
  gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) 70px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr) 110px',
};

// Rendered per request (the query string is the page's state). Stated here, because the Docker image is built without a
// database (PRERENDER=0, src/lib/build-flags.ts): with no pages prerendered Next.js otherwise treats the route as static and
// fails reading the query (DYNAMIC_SERVER_USAGE). The data is one cached read, so a request costs a render.
export const dynamic = 'force-dynamic';

export default async function ProjectsPage({ params, searchParams }: PageProps<'/[locale]/projects'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  // Reading the query makes the page render per request (the islands read it with useSearchParams()).
  const [{ hero, figures, record, spotlight, projects, areas }, , layout] = await Promise.all([
    getProjectsPage(),
    searchParams,
    getPageLayout('projects'),
  ]);
  const years = projects.map((p) => Math.floor(p.handoverSort)).filter((y) => y > 0);
  return (
    <ProjectsProvider data={{ projects, areas }} locale={locale}>
      <SitePage
        page="projects"
        overlays={
          <>
            <CompareTray />
            <CompareDialog />
          </>
        }
      >
        <PageParts
          page="projects"
          locale={locale}
          layout={layout}
          parts={{
            hero: (
              <section className="srch-hero" style={{ padding: '76px 0 40px' }}>
                <div className="bgimg" aria-hidden="true">
                  {hero && (
                    <MediaImage media={hero} alt="" sizes="100vw" priority style={{ objectPosition: 'center 40%' }} />
                  )}
                </div>
                <div className="veil" aria-hidden="true" />
                <div className="fade" aria-hidden="true" />
                <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                  <span className="kicker rise">
                    <span className="dot" />
                    {years.length
                      ? `Our developments · ${Math.min(...years)}–${Math.max(...years)}`
                      : 'Our developments'}
                  </span>
                  <h1
                    className="disp rise d1"
                    style={{
                      margin: '0',
                      fontSize: 'clamp(34px, 4.4vw, 64px)',
                      fontWeight: '400',
                      lineHeight: '1.04',
                      letterSpacing: '-.03em',
                      maxWidth: '880px',
                    }}
                  >
                    Built in Addis Ababa. Delivered as promised.
                  </h1>
                  <p className="lead rise d2" style={{ maxWidth: '660px' }}>
                    {`${figures.projects} developments, ${LEAD} Follow construction month by month, compare projects side by side and see every payment plan.`}
                  </p>
                  <div className="pj-stats rise d3">
                    <div>
                      <b>{figures.delivered}</b>
                      <span>Projects delivered</span>
                    </div>
                    <div>
                      <b>{figures.homesHandedOver}</b>
                      <span>Homes handed over</span>
                    </div>
                    <div>
                      <b>{figures.underConstruction}</b>
                      <span>Under construction</span>
                    </div>
                    <div>
                      <b>{figures.onTime}</b>
                      <span>Handed over on time</span>
                    </div>
                  </div>
                  <StatusTabs />
                </div>
              </section>
            ),

            featured: spotlight && (
              <section className="sec" style={{ padding: '56px 0 28px' }} aria-labelledby="feat-h">
                <div className="wrap wide">
                  <div className="pj-feat reveal">
                    <div className="fimg">
                      {spotlight.image && (
                        <MediaImage
                          media={spotlight.image}
                          alt={spotlight.image.alt}
                          sizes="(max-width: 900px) 100vw, 660px"
                          loading="lazy"
                        />
                      )}
                      <span
                        className={PROJECT_STATUS_TEXT[spotlight.status][1]}
                        style={{ position: 'absolute', top: '18px', left: '18px' }}
                      >
                        {PROJECT_STATUS_TEXT[spotlight.status][0]}
                      </span>
                    </div>
                    <div className="fbody">
                      <span className="kicker">
                        <span className="dot" />
                        {`Launch spotlight · ${spotlight.area}`}
                      </span>
                      <h2 id="feat-h" className="h2" style={{ fontSize: 'clamp(28px, 3vw, 44px)' }}>
                        {spotlight.name}
                      </h2>
                      <p className="t-body" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
                        {spotlight.pitch}
                      </p>
                      <div className="cd" aria-label="Launch countdown">
                        <div>
                          <b>
                            {spotlight.launchAt ? (
                              <LaunchDays launchAt={spotlight.launchAt} serverDays={daysFromNow(spotlight.launchAt)} />
                            ) : (
                              '—'
                            )}
                          </b>
                          <span>Days to launch</span>
                        </div>
                        <div>
                          <b>{spotlight.onList.toLocaleString('en-US')}</b>
                          <span>On the list</span>
                        </div>
                        <div>
                          <b>{spotlight.earlyBirdPercent ? `−${spotlight.earlyBirdPercent}%` : '—'}</b>
                          <span>Early-bird</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                        <ChromeLink
                          className="btn btn-gold"
                          href={localizeHref(projectSectionHref(spotlight.slug, 'enquire'), locale)}
                          data-magnetic="1"
                        >
                          Join the launch list
                        </ChromeLink>
                        <ChromeLink className="btn btn-ghost" href={localizeHref(projectHref(spotlight.slug), locale)}>
                          Explore project
                        </ChromeLink>
                      </div>
                      <span className="mini">{spotlight.facts}</span>
                    </div>
                  </div>
                </div>
              </section>
            ),

            filters: <FilterBar />,
            results: <Results />,

            record: (
              <section id="record" className="sec alt" aria-labelledby="rec-h">
                <div className="wrap" style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
                  <div
                    className="reveal"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '20px 48px',
                      alignItems: 'flex-end',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '640px' }}>
                      <span className="kicker">
                        <span className="dot" />
                        Track record
                      </span>
                      <h2 id="rec-h" className="h2">
                        Every handover, on the date we promised.
                      </h2>
                      <p className="lead">
                        The handover date in your contract is the date in this table. Visit any completed project with
                        an advisor before you decide.
                      </p>
                    </div>
                    <div className="stat" style={{ minWidth: '240px' }}>
                      <span className="kicker">Handed over on time</span>
                      <span className="disp" style={{ fontSize: '48px', color: 'var(--gold-ink)' }}>
                        {figures.onTime}
                      </span>
                      <span className="mini">{`${figures.homesHandedOver} homes across ${figures.delivered} projects`}</span>
                    </div>
                  </div>
                  <div
                    className="panel reveal"
                    style={{ padding: 'clamp(14px, 2.4vw, 24px)', gap: '0', overflowX: 'auto' }}
                  >
                    <div className="tbl" style={{ minWidth: '680px' }}>
                      <div className="trow th" style={RECORD_COLUMNS}>
                        <span>Project</span>
                        <span>Area</span>
                        <span className="r">Units</span>
                        <span>Promised</span>
                        <span>Handed over</span>
                        <span>Result</span>
                        <span />
                      </div>
                      {record.map((r) => (
                        <div key={r.id} className="trow" style={RECORD_COLUMNS}>
                          <strong>{r.name}</strong>
                          <span className="t-muted">{r.area}</span>
                          <span className="r">{r.units}</span>
                          <span>{r.promised}</span>
                          <span>{r.handedOver}</span>
                          <span className="rec-ok">
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M5 12l5 5L20 7" />
                            </svg>
                            {r.result}
                          </span>
                          <ChromeLink
                            className="lnk"
                            href={localizeHref(projectSectionHref(r.slug, 'construction'), locale)}
                            aria-label={`View ${r.name}`}
                            // The design's <button> keeps the browser's button padding (1px 6px): the same place here.
                            style={{
                              background: 'none',
                              border: '0',
                              cursor: 'pointer',
                              fontSize: '13px',
                              minHeight: '36px',
                              justifyContent: 'flex-end',
                              padding: '1px 6px',
                            }}
                          >
                            View →
                          </ChromeLink>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            ),

            launch: (
              <section id="launch" className="sec" aria-labelledby="launch-h">
                <div className="wrap" style={{ display: 'flex', flexWrap: 'wrap', gap: '44px', alignItems: 'center' }}>
                  <div
                    className="reveal"
                    style={{ flex: '1 1 380px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}
                  >
                    <span className="kicker">
                      <span className="dot" />
                      Launch list
                    </span>
                    <h2 id="launch-h" className="h2">
                      Hear about new projects before they go public.
                    </h2>
                    <p className="lead">
                      Launch-list members see plans and prices first, choose floors and views before public release and
                      get early-bird pricing.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <span style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                        <span className="tick">✓</span>
                        <span className="t-ink2">Plans and prices up to 30 days before launch</span>
                      </span>
                      <span style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                        <span className="tick">✓</span>
                        <span className="t-ink2">First choice of floors, views and corner units</span>
                      </span>
                      <span style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                        <span className="tick">✓</span>
                        <span className="t-ink2">WhatsApp or email — whichever you prefer</span>
                      </span>
                    </div>
                  </div>
                  <LaunchList />
                </div>
              </section>
            ),
          }}
        />
      </SitePage>
    </ProjectsProvider>
  );
}
