/** @jsxImportSource @/lib/copy */
// Home (`/`, `/am`): the port of docs/design-handoff/design/Main.dc.html (HANDOFF §5 "Home"), inside the shared
// chrome. Static: the data comes from MySQL through getHomeData() (cached, revalidated by tag when the CRM publishes),
// and only the interactive parts are client islands (search console, gallery filters + price alert, calculator,
// enquiry form). The hero has the design's English and Amharic copy; the rest of the page is English on both, as in
// the design (only Home's hero and the menu have an Amharic deck). The CRM's Home & pages publishes the hero copy, the
// photos, the search title, description and share image, and which sections show (getHomeData(), tag `pages`).
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { SitePage } from '@/components/site/chrome/site-page';
import { AvailableNow } from '@/components/site/home/available-now';
import { Delivered, Insights } from '@/components/site/home/collections';
import { Contact } from '@/components/site/home/contact';
import type { InterestOption } from '@/components/site/home/contact-form';
import { Hero } from '@/components/site/home/hero';
import { ListingCardBody } from '@/components/site/home/listing-card';
import { PlanCalculator } from '@/components/site/home/plan-calculator';
import { SearchConsole } from '@/components/site/home/search-console';
import { PhotoBand, Statement, Ticker, Walk, Why } from '@/components/site/home/sections';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { SITE_NAME } from '@/lib/site/listing-seo';
import { getHomeData, type HomeListing } from '@/server/queries/home';
import { getChromeSettings } from '@/server/queries/menu';

/** "Interested in": each featured home that can still be bought, by the name its card shows (once). */
function interestOptions(listings: HomeListing[]): InterestOption[] {
  const seen = new Set<string>();
  return listings.flatMap((l) => {
    if (l.status === 'sold' || seen.has(l.name)) return [];
    seen.add(l.name);
    return [l.isProjectName ? { label: l.name, projectId: l.projectId } : { label: l.name, listingId: l.id }];
  });
}

/** Home's search title, description and share image when the CRM has published them (else the layout's title). */
export async function generateMetadata({ params }: PageProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  const { seo } = await getHomeData();
  const pick = (v: { en?: string; am?: string } | null) => (locale === 'am' ? v?.am || v?.en : v?.en) || undefined;
  const title = pick(seo.title);
  const description = pick(seo.description);
  if (!title && !description && !seo.image) return {};
  return {
    ...(title && { title: { absolute: title } }),
    ...(description && { description }),
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: title ?? SITE_NAME,
      ...(description && { description }),
      url: localizeHref('/', locale as Locale),
      ...(seo.image && {
        images: [
          {
            url: seo.image.url,
            alt: seo.image.alt,
            ...(seo.image.width && seo.image.height && { width: seo.image.width, height: seo.image.height }),
          },
        ],
      }),
    },
  };
}

export default async function HomePage({ params }: PageProps<'/[locale]'>) {
  const { locale: param } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const [data, settings, layout] = await Promise.all([getHomeData(), getChromeSettings(), getPageLayout('home')]);
  return (
    <SitePage page="home">
      <PageParts
        page="home"
        locale={locale}
        layout={layout}
        parts={{
          hero: <Hero locale={locale} images={data.sections.hero} />,
          search: <SearchConsole locale={locale} />,
          ticker: <Ticker locale={locale} items={data.sections.lists.ticker} />,
          statement: <Statement />,
          walk: <Walk locale={locale} walk={data.sections.walk} />,
          why: <Why locale={locale} figures={data.figures} lists={data.sections.lists} />,
          properties: (
            <AvailableNow
              header={
                <div
                  className="reveal"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '24px',
                    alignItems: 'flex-end',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '720px' }}>
                    <span className="kicker">
                      <span className="dot" />
                      Live inventory
                    </span>
                    <h2 className="h2">Available now. Updated the moment a unit is reserved.</h2>
                  </div>
                  <ChromeLink className="lnk" href={localizeHref('/properties', locale)}>
                    View all properties →
                  </ChromeLink>
                </div>
              }
              homes={data.listings.map((l) => ({
                id: l.id,
                available: l.status === 'available',
                ready: l.ready,
                commercial: l.commercial,
              }))}
              cards={data.listings.map((l) => (
                <ListingCardBody key={l.id} listing={l} locale={locale} />
              ))}
            />
          ),
          band: <PhotoBand locale={locale} band={data.sections.band} />,
          delivered: <Delivered locale={locale} data={data} stories={data.sections.lists.stories} />,
          plan: (
            <section id="plan" className="sec">
              <div className="stars" aria-hidden="true" style={{ opacity: 'calc(var(--star-op) * .5)' }} />
              <div
                className="wrap"
                style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '48px', alignItems: 'center' }}
              >
                <div
                  className="reveal"
                  style={{ flex: '1 1 400px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '20px' }}
                >
                  <span className="kicker">Payment plan</span>
                  <h2 className="h2">See your monthly plan before you call us.</h2>
                  <p className="lead">
                    Pick a home, move the sliders, and send the plan to your WhatsApp. An advisor confirms the exact
                    schedule in writing.
                  </p>
                  <ul
                    className="t-ink2"
                    style={{
                      listStyle: 'none',
                      margin: '0',
                      padding: '0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                      fontSize: '15px',
                    }}
                  >
                    {[
                      'Installments in ETB or USD for diaspora buyers',
                      'Schedule written into your sale contract',
                      'No obligation — it is your plan to keep',
                    ].map((line) => (
                      <li key={line} style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <span className="t-gold">✦</span>
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
                <PlanCalculator homes={data.planHomes} />
              </div>
            </section>
          ),
          insights: <Insights locale={locale} articles={data.articles} />,
          contact: (
            <Contact
              contact={settings.contact}
              image={data.sections.contact.image}
              interests={interestOptions(data.listings)}
            />
          ),
        }}
      />
    </SitePage>
  );
}
