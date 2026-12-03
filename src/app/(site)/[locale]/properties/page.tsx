/** @jsxImportSource @/lib/copy */
// Properties search (`/properties`, `/am/properties`): the port of docs/design-handoff/design/Properties.dc.html
// (HANDOFF §5 "Properties search") inside the shared chrome.
//
// Rendering: dynamic, from the URL. Every filter, the sort and the view live in the query (src/lib/site/
// property-query.ts), so the server renders exactly the URL's state: /properties?type=villa arrives with the Villas tab
// selected and only villas, with no flash of other results and no layout shift. The data comes from MySQL through one
// cached query (getPropertiesData(), revalidated by tag when the CRM publishes), so a request costs a render, not a
// database round trip. In the browser the islands filter the same data without a server round trip and write each
// change back to the URL with the history API (shareable, back button works).
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy, siteText } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { SitePage } from '@/components/site/chrome/site-page';
import { MediaImage } from '@/components/site/media-image';
import { Brief } from '@/components/site/properties/brief';
import { CompareDialog, CompareTray } from '@/components/site/properties/compare';
import { FilterBar } from '@/components/site/properties/filter-bar';
import { HeroSearch } from '@/components/site/properties/hero-search';
import { QuickView } from '@/components/site/properties/quick-view';
import { Results } from '@/components/site/properties/results';
import { SaveSearch } from '@/components/site/properties/save-search';
import { PropertiesProvider } from '@/components/site/properties/state';
import type { Locale } from '@/lib/site/l10n';
import { getPropertiesData } from '@/server/queries/properties';

export async function generateMetadata({ params }: PageProps<'/[locale]/properties'>): Promise<Metadata> {
  const { locale } = await params;
  return { title: await siteText(locale, 'Find a property') };
}

// Rendered per request (the query string is the page's state). Stated here, because the Docker image is built without a
// database (PRERENDER=0, src/lib/build-flags.ts): with no pages prerendered Next.js otherwise treats the route as static and
// fails reading the query (DYNAMIC_SERVER_USAGE). The data is one cached read, so a request costs a render.
export const dynamic = 'force-dynamic';

export default async function PropertiesPage({ params, searchParams }: PageProps<'/[locale]/properties'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  // Reading the query makes the page render per request (the islands read it with useSearchParams()).
  const [{ hero, forSale, ...data }, , layout] = await Promise.all([
    getPropertiesData(),
    searchParams,
    getPageLayout('properties'),
  ]);
  return (
    <PropertiesProvider data={data} locale={locale}>
      <SitePage
        page="properties"
        overlays={
          <>
            <QuickView />
            <CompareTray />
            <CompareDialog />
            <SaveSearch />
          </>
        }
      >
        <PageParts
          page="properties"
          locale={locale}
          layout={layout}
          parts={{
            hero: (
              <section className="srch-hero">
                <div className="bgimg" aria-hidden="true">
                  {hero && <MediaImage media={hero} alt="" sizes="100vw" priority />}
                </div>
                <div className="veil" aria-hidden="true" />
                <div className="fade" aria-hidden="true" />
                <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
                  <span className="kicker rise">
                    <span className="dot" />
                    Property search · live inventory
                  </span>
                  <h1
                    className="disp rise d1"
                    style={{
                      margin: '0',
                      fontSize: 'clamp(34px, 4.2vw, 60px)',
                      fontWeight: '400',
                      lineHeight: '1.05',
                      letterSpacing: '-.03em',
                      maxWidth: '820px',
                    }}
                  >
                    Find your place in Addis Ababa.
                  </h1>
                  <p className="lead rise d2" style={{ maxWidth: '640px' }}>
                    {`${forSale} homes and commercial spaces across ${data.areas.length} neighbourhoods — every listing title-checked, with live availability straight from our inventory.`}
                  </p>
                  <HeroSearch />
                </div>
              </section>
            ),
            filters: <FilterBar />,
            results: <Results />,
            brief: <Brief />,
          }}
        />
      </SitePage>
    </PropertiesProvider>
  );
}
