/** @jsxImportSource @/lib/copy */
// Insights & newsroom (`/insights`, `/am/insights`): the port of the list of docs/design-handoff/design/Insights.dc.html
// (HANDOFF §5 "Insights & newsroom") inside the shared chrome: the search hero with its category tabs, the featured
// report, the grid (sort, "Load more", empty state), the press room (#press: releases, the media-kit request, the
// media contact) and the monthly brief (#subscribe). The design's full-screen article reader is the article page,
// /insights/[slug]: the featured report, every card and every press release link to it. The design has no Amharic
// deck beyond the menu, so /am shows the same English copy under the Amharic header (as on Properties and Projects).
//
// Rendering: dynamic, from the URL. The category, the search, the sort and the number of cards shown live in the
// query (src/lib/site/insights-query.ts), so the server renders exactly the URL's state (/insights?category=press
// arrives with that tab selected and only press releases: no flash, no layout shift). The data comes from MySQL
// through one cached read (getInsightsPage(), tags `articles` and `pages`), so a request costs a render, not a
// database round trip. In the browser the islands filter the same data and write each change back to the URL with
// the history API.
//
// Server-rendered: the hero's photo and copy, the featured report, the press releases and the media contact.
// Client islands: the search box and tabs, the featured report's slot (hidden while filtering), the results, the
// media-kit form and the monthly brief.
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy, siteText } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { SitePage } from '@/components/site/chrome/site-page';
import { HeroSearch } from '@/components/site/insights/hero-search';
import { MediaKit } from '@/components/site/insights/media-kit';
import { MonthlyBrief } from '@/components/site/insights/monthly-brief';
import { FeaturedSlot, Results } from '@/components/site/insights/results';
import { InsightsProvider } from '@/components/site/insights/state';
import { MediaImage } from '@/components/site/media-image';
import {
  ARTICLE_CATEGORY_LABEL,
  articleDateParts,
  articleDateText,
  articleHref,
  readTimeText,
} from '@/lib/site/articles';
import { featuredArticle, pressReleases } from '@/lib/site/insights-search';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { getInsightsPage } from '@/server/queries/insights';

/** The hero's lead. The page copy has no Amharic yet, so /am uses the English title and description too. */
const DESCRIPTION =
  'Straight answers to the questions buyers ask, quarterly market reviews and official announcements from Galaxy Star.';

export async function generateMetadata({ params }: PageProps<'/[locale]/insights'>): Promise<Metadata> {
  const { locale } = await params;
  return { title: await siteText(locale, 'Insights & newsroom'), description: await siteText(locale, DESCRIPTION) };
}

// Rendered per request (the query string is the page's state). Stated here, because the Docker image is built without a
// database (PRERENDER=0, src/lib/build-flags.ts): with no pages prerendered Next.js otherwise treats the route as static and
// fails reading the query (DYNAMIC_SERVER_USAGE). The data is one cached read, so a request costs a render.
export const dynamic = 'force-dynamic';

export default async function InsightsPage({ params, searchParams }: PageProps<'/[locale]/insights'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  // Reading the query makes the page render per request (the islands read it with useSearchParams()).
  const [{ hero, articles, mediaContact }, , layout] = await Promise.all([
    getInsightsPage(locale),
    searchParams,
    getPageLayout('insights'),
  ]);
  const featured = featuredArticle(articles);
  const press = pressReleases(articles);
  return (
    <InsightsProvider articles={articles} locale={locale}>
      <SitePage page="insights">
        <PageParts
          page="insights"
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
                <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
                  <span className="kicker rise">
                    <span className="dot" />
                    Insights &amp; newsroom
                  </span>
                  <h1
                    className="disp rise d1"
                    style={{
                      margin: '0',
                      fontSize: 'clamp(34px, 4.4vw, 62px)',
                      fontWeight: '400',
                      lineHeight: '1.05',
                      letterSpacing: '-.03em',
                      maxWidth: '900px',
                    }}
                  >
                    Market news, buyer guides and company releases.
                  </h1>
                  <p className="lead rise d2" style={{ maxWidth: '640px' }}>
                    {DESCRIPTION}
                  </p>
                  <HeroSearch />
                </div>
              </section>
            ),

            featured: featured && (
              <FeaturedSlot>
                <section className="sec" style={{ padding: '56px 0 8px' }} aria-labelledby="feat-h">
                  <div className="wrap wide">
                    <article className="pj-feat reveal">
                      <div className="fimg">
                        {featured.image && (
                          <MediaImage
                            media={featured.image}
                            alt={featured.title}
                            sizes="(max-width: 900px) 100vw, 660px"
                            loading="lazy"
                            style={{ objectPosition: 'center 30%' }}
                          />
                        )}
                        <span className="cat-b">{`Featured · ${ARTICLE_CATEGORY_LABEL[featured.category]}`}</span>
                      </div>
                      <div className="fbody">
                        <span className="ameta">
                          <span>{articleDateText(featured.date)}</span>
                          <span>{readTimeText(featured.readMinutes)}</span>
                          <span>{featured.author}</span>
                        </span>
                        <h2 id="feat-h" className="h2" style={{ fontSize: 'clamp(26px, 2.8vw, 40px)' }}>
                          {featured.title}
                        </h2>
                        <p className="t-body" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
                          {featured.excerpt}
                        </p>
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                          <ChromeLink className="btn btn-gold" href={localizeHref(articleHref(featured.slug), locale)}>
                            Read the report
                          </ChromeLink>
                          <a className="btn btn-ghost" href="#subscribe">
                            Get it monthly
                          </a>
                        </div>
                      </div>
                    </article>
                  </div>
                </section>
              </FeaturedSlot>
            ),

            results: <Results />,

            press: (
              <section id="press" className="sec alt" aria-labelledby="press-h">
                <div
                  className="wrap wide"
                  style={{ display: 'flex', flexWrap: 'wrap', gap: '36px', alignItems: 'flex-start' }}
                >
                  <div
                    style={{
                      flex: '999 1 560px',
                      minWidth: '0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '20px',
                    }}
                  >
                    <div className="reveal" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                      <span className="kicker">
                        <span className="dot" />
                        Press room
                      </span>
                      <h2 id="press-h" className="h2">
                        Official releases.
                      </h2>
                    </div>
                    <div className="panel" style={{ padding: '8px clamp(16px, 2.4vw, 26px)', gap: '0' }}>
                      {press.map((p) => {
                        const d = articleDateParts(p.date);
                        return (
                          <div key={p.id} className="prl">
                            <span className="pd" aria-hidden="true">
                              <b>{d.day}</b>
                              <span>{`${d.month} ${d.year}`}</span>
                            </span>
                            <span style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '0' }}>
                              <strong style={{ fontSize: '16px', lineHeight: '1.4' }}>{p.title}</strong>
                              <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
                                {p.excerpt}
                              </span>
                            </span>
                            <span className="pa" style={{ display: 'flex', gap: '8px' }}>
                              <ChromeLink
                                className="btn btn-ghost btn-sm"
                                href={localizeHref(articleHref(p.slug), locale)}
                                aria-label={`Read: ${p.title}`}
                              >
                                Read
                              </ChromeLink>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <aside
                    style={{ flex: '1 1 320px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '14px' }}
                  >
                    <MediaKit />
                    <div className="panel" style={{ padding: '20px', gap: '8px' }}>
                      <strong style={{ fontSize: '14px' }}>Media contact</strong>
                      <span className="t-muted" style={{ fontSize: '14px', lineHeight: '1.7' }}>
                        {`${mediaContact.name} · ${mediaContact.role}`}
                        <br />
                        {mediaContact.email}
                        <br />
                        {mediaContact.phone}
                      </span>
                    </div>
                  </aside>
                </div>
              </section>
            ),

            subscribe: (
              <section id="subscribe" className="sec" aria-labelledby="sub-h">
                <div className="wrap" style={{ display: 'flex', flexWrap: 'wrap', gap: '44px', alignItems: 'center' }}>
                  <div
                    className="reveal"
                    style={{ flex: '1 1 380px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}
                  >
                    <span className="kicker">
                      <span className="dot" />
                      Monthly brief
                    </span>
                    <h2 id="sub-h" className="h2">
                      The Addis Ababa property market, once a month.
                    </h2>
                    <p className="lead">
                      Prices and demand by neighbourhood, new launches before they go public, and one practical buyer
                      guide. No spam.
                    </p>
                  </div>
                  <MonthlyBrief />
                </div>
              </section>
            ),
          }}
        />
      </SitePage>
    </InsightsProvider>
  );
}
