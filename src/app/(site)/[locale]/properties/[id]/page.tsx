/** @jsxImportSource @/lib/copy */
// Property detail (`/properties/GS-P-0142`, `/am/properties/…`): the port of docs/design-handoff/design/Property.dc.html
// (HANDOFF §5 "Property detail") inside the shared chrome. The design is one template, drawn for GS-P-0142 (Bole Sky
// Residences); every published listing renders through it with its own data (src/server/queries/property.ts).
//
// Rendering: static. The published listings are prerendered at build (both locales) and any other ID renders on its
// first request (dynamicParams) and is cached; the data is one cached read, revalidated by tag (`listings`,
// `projects`) when the CRM publishes. The Docker build has no database (PRERENDER=0): nothing is prerendered and every
// listing renders on its first request. The ID is case-insensitive: `/properties/gs-p-0142` redirects (308) to the
// canonical upper-case URL; unknown and unpublished IDs are 404s. A readable address (`/properties/<slug>`) redirects
// (308) to its listing by the digits at its end.
//
// Client islands: the gallery, save/share, and the parts that follow the chosen unit type (price, key facts, picker,
// floor plans, enquiry panel) around one small context; everything else is server-rendered.
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { SitePage } from '@/components/site/chrome/site-page';
import { MediaImage } from '@/components/site/media-image';
import { Enquiry } from '@/components/site/property/enquiry';
import { Gallery } from '@/components/site/property/gallery';
import { LoanCalculator } from '@/components/site/property/loan';
import { SaveShare } from '@/components/site/property/save-share';
import { AdvisorCard, Location, Overview, Related, Verification } from '@/components/site/property/sections';
import { PropertyProvider } from '@/components/site/property/state';
import { FloorPlans, KeyFacts, UnitPicker, UnitPrice } from '@/components/site/property/unit-islands';
import { prerenderAtBuild } from '@/lib/build-flags';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { SITE_NAME, listingIdFromSlug } from '@/lib/site/listing-seo';
import { STATUS_BADGE } from '@/lib/site/listing-text';
import { propertiesQuery } from '@/lib/site/property-query';
import { getPropertyPage, getPublishedListingIds } from '@/server/queries/property';

export async function generateStaticParams(): Promise<{ id: string }[]> {
  if (!prerenderAtBuild()) return [];
  return (await getPublishedListingIds()).map((id) => ({ id }));
}

export async function generateMetadata({ params }: PageProps<'/[locale]/properties/[id]'>): Promise<Metadata> {
  const { locale, id } = await params;
  const data = await getPropertyPage(id.toUpperCase(), locale as Locale);
  if (!data) return {};
  // Website listings' Visibility & SEO: the listing's own title, description and preview photo, else derived ones.
  const { title, description, image } = data.seo;
  return {
    title,
    description,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      url: localizeHref(`/properties/${data.id}`, locale as Locale),
      ...(image && {
        images: [
          {
            url: image.url,
            alt: image.alt,
            ...(image.width && image.height && { width: image.width, height: image.height }),
          },
        ],
      }),
    },
  };
}

export default async function PropertyPage({ params }: PageProps<'/[locale]/properties/[id]'>) {
  const { locale: param, id } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const canonical = id.toUpperCase();
  // The readable address (`/properties/3-bed-apartment-bole-sky-residences-0142`, Website listings' "Page address")
  // leads to the listing by the digits at its end, so every slug a listing has had keeps working.
  if (!/^GS-P-\d+$/.test(canonical)) {
    const target = listingIdFromSlug(id);
    if (!target) notFound();
    permanentRedirect(localizeHref(`/properties/${target}`, locale));
  }
  if (id !== canonical) permanentRedirect(localizeHref(`/properties/${encodeURIComponent(canonical)}`, locale));
  const [data, layout] = await Promise.all([getPropertyPage(canonical, locale), getPageLayout('property')]);
  if (!data) notFound();

  const badge = STATUS_BADGE[data.status];
  return (
    <SitePage
      page="property"
      overlays={
        <div className="mbar">
          <a className="btn btn-wa btn-sm" href="#enquire" style={{ flex: '1' }}>
            WhatsApp
          </a>
          <a className="btn btn-gold btn-sm" href="#enquire" style={{ flex: '1' }}>
            Book viewing
          </a>
        </div>
      }
    >
      <PageParts
        page="property"
        locale={locale}
        layout={layout}
        parts={{
          head: (
            <div
              className="wrap wide"
              style={{
                paddingTop: '24px',
                paddingBottom: '20px',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <nav
                aria-label="Breadcrumb"
                className="t-dim"
                style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', fontSize: '14px' }}
              >
                <ChromeLink href={localizeHref('/', locale)} className="t-muted">
                  Home
                </ChromeLink>
                <span aria-hidden="true">/</span>
                <ChromeLink href={localizeHref('/properties', locale)} className="t-muted">
                  Properties
                </ChromeLink>
                <span aria-hidden="true">/</span>
                <ChromeLink
                  href={localizeHref(`/properties${propertiesQuery({ area: data.areaSlug })}`, locale)}
                  className="t-muted"
                >
                  {data.area}
                </ChromeLink>
                <span aria-hidden="true">/</span>
                <span className="t-ink" aria-current="page">
                  {data.name}
                </span>
              </nav>
              <SaveShare id={data.id} title={`${data.unitName} · ${data.name}`} />
            </div>
          ),
          gallery: (
            <Gallery
              count={data.photos.length}
              badges={
                <>
                  <span className={badge.cls}>{badge.label}</span>
                  <span className="st st-n">{data.completion}</span>
                </>
              }
              photos={data.photos.map((p, i) => ({
                caption: p.caption,
                alt: p.alt,
                main: (
                  <MediaImage
                    media={p}
                    alt={p.alt || `${data.unitName} — photo ${i + 1}`}
                    sizes="(max-width: 960px) 100vw, 860px"
                    priority={i === 0}
                    // The other photos are in the main frame only after a thumbnail click: no preload (MediaImage).
                    fetchPriority={i === 0 ? undefined : 'low'}
                    style={{ objectPosition: p.objectPosition }}
                  />
                ),
                thumb: <MediaImage media={p} alt="" sizes="(max-width: 960px) 50vw, 170px" loading="lazy" />,
              }))}
            />
          ),
          body: (
            <PropertyProvider listingId={data.id} units={data.units} unitIndex={data.unitIndex}>
              <div
                className="wrap wide"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '32px',
                  alignItems: 'flex-start',
                  paddingTop: '40px',
                  paddingBottom: '80px',
                }}
              >
                <main
                  style={{ flex: '999 1 620px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '28px' }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <span className="kicker">
                      {[data.area, data.type, ...(data.building ? [data.building] : [])].join(' · ')}
                    </span>
                    <h1
                      className="disp"
                      style={{
                        margin: '0',
                        fontSize: 'clamp(30px, 3.4vw, 46px)',
                        fontWeight: '400',
                        lineHeight: '1.12',
                        letterSpacing: '-.02em',
                      }}
                    >
                      {data.name}
                    </h1>
                    <UnitPrice />
                    <span
                      className="t-muted"
                      style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#D9AE5F"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
                        <circle cx="12" cy="10" r="2.5" />
                      </svg>
                      {data.address}
                    </span>
                  </div>
                  <KeyFacts parking={data.parking} />
                  <UnitPicker />
                  <Overview data={data} />
                  <FloorPlans />
                  {data.loan && <LoanCalculator terms={data.loan} />}
                  {data.map && <Location name={data.name} map={data.map} />}
                  <Verification data={data} />
                </main>
                <aside
                  id="enquire"
                  style={{
                    flex: '1 1 380px',
                    minWidth: '0',
                    position: 'sticky',
                    top: '104px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '16px',
                  }}
                >
                  <Enquiry brochureTitle={data.brochureTitle} />
                  <AdvisorCard area={data.area} />
                </aside>
              </div>
            </PropertyProvider>
          ),
          related: <Related data={data} locale={locale} />,
        }}
      />
    </SitePage>
  );
}
