/** @jsxImportSource @/lib/copy */
// The property page's static sections (Property.dc.html), server-rendered from the listing's data: Overview with its
// amenity tiles, Location (address line and street map), Verification status, the advisor card, and "Related
// properties & projects".
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { PropertyLocationMap } from '@/components/site/location-map';
import { MediaImage } from '@/components/site/media-image';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { STATUS_BADGE } from '@/lib/site/listing-text';
import type { PropertyPageData } from '@/lib/site/property-page';
import { propertiesQuery } from '@/lib/site/property-query';
import { AmenityIcon } from './amenity-icon';

const CHECK_ICON = (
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
);

const panelHead = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '12px',
  flexWrap: 'wrap',
  alignItems: 'center',
} as const;

/** Overview: the listing's paragraph and its project's amenity tiles. */
export function Overview({ data }: { data: PropertyPageData }) {
  return (
    <section className="panel" aria-labelledby="ov-h">
      <h2 id="ov-h" className="h3">
        Overview
      </h2>
      <p className="t-ink2" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
        {data.overview}
      </p>
      {data.amenities.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
          {data.amenities.map((a) => (
            <div key={a.label} className="amen">
              <AmenityIcon icon={a.icon} />
              {a.label}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Location: the street map at the project's place (src/components/site/location-map.tsx; it replaced the design's
 * illustrative map, HANDOFF §12, at the owner's request), with the pin and the property's label; the project's nearby
 * places and their drive times (projects.location.map) as the design's `.poi` chips under it.
 */
export function Location({ name, map }: { name: string; map: NonNullable<PropertyPageData['map']> }) {
  return (
    <section className="panel" aria-labelledby="loc-h">
      <h2 id="loc-h" className="h3">
        Location
      </h2>
      <PropertyLocationMap name={name} description={map.description} place={map.place} />
      {map.places.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} data-qa-extra="nearby">
          {map.places.map((p) => (
            <div key={p.label} className="poi" style={{ position: 'static' }}>
              <i />
              {p.label}
            </div>
          ))}
        </div>
      )}
      <span className="mini">Approximate drive times outside peak hours.</span>
    </section>
  );
}

/**
 * Verification status: the website's verification promise (every listing is title-checked, as on Properties), with
 * the placeholders the client fills in. "Occupancy & utilities connected" only for completed homes.
 */
export function Verification({ data }: { data: PropertyPageData }) {
  const checks: [string, string][] = [
    ['Title deed verified', 'Ownership and encumbrance check · [date]'],
    ['Building permit & approved plans', `${data.permitMatch} · [permit reference]`],
    ...(data.ready
      ? [['Occupancy & utilities connected', 'Electricity, water and backup power in service'] as [string, string]]
      : []),
  ];
  return (
    <section className="panel" aria-labelledby="ver-h">
      <div style={panelHead}>
        <h2 id="ver-h" className="h3">
          Verification status
        </h2>
        <a className="lnk" href="#enquire">
          Request the verification summary →
        </a>
      </div>
      <div>
        {checks.map(([title, note]) => (
          <div key={title} className="chk">
            <span className="tick">{CHECK_ICON}</span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <strong style={{ fontSize: '15px' }}>{title}</strong>
              <span className="mini">{note}</span>
            </span>
          </div>
        ))}
        <div className="chk">
          <span className="tick pend">{checks.length + 1}</span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <strong style={{ fontSize: '15px' }}>Your contract review</strong>
            <span className="mini">Shared after reservation — review with your own lawyer if you wish</span>
          </span>
        </div>
      </div>
    </section>
  );
}

/** The advisor card under the enquiry panel (placeholders until the client names the project's advisors). */
export function AdvisorCard({ area }: { area: string }) {
  return (
    <div className="panel" style={{ padding: '20px', gap: '14px', flexDirection: 'row', alignItems: 'center' }}>
      <span className="av" style={{ width: '52px', height: '52px' }}>
        [A]
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}>
        <strong style={{ fontSize: '15px' }}>[Advisor name]</strong>
        <span className="mini">{`Your advisor for ${area} projects · English, አማርኛ`}</span>
      </span>
    </div>
  );
}

/** "Related properties & projects" (relatedListings()), with "See all in <area>" to the area's search. */
export function Related({ data, locale }: { data: PropertyPageData; locale: Locale }) {
  return (
    <section className="sec alt" style={{ paddingTop: '80px', paddingBottom: '120px' }}>
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
        <div
          className="reveal"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '16px',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span className="kicker">You may also like</span>
            <h2 className="disp" style={{ margin: '0', fontSize: 'clamp(26px, 2.6vw, 36px)', fontWeight: '400' }}>
              Related properties &amp; projects
            </h2>
          </div>
          <ChromeLink
            className="lnk"
            href={localizeHref(`/properties${propertiesQuery({ area: data.areaSlug })}`, locale)}
          >
            {`See all in ${data.area} →`}
          </ChromeLink>
        </div>
        {data.related.length > 0 && (
          <div
            className="reveal"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '22px' }}
          >
            {data.related.map((r) => {
              const badge = STATUS_BADGE[r.status];
              return (
                <article key={r.id} className="card">
                  <div className="cimg mid">
                    {r.image && (
                      <MediaImage
                        media={r.image}
                        alt={r.alt}
                        sizes="(max-width: 760px) 100vw, 420px"
                        loading="lazy"
                        style={r.objectPosition === 'center' ? undefined : { objectPosition: r.objectPosition }}
                      />
                    )}
                    <span className={badge.cls} style={{ position: 'absolute', top: '14px', left: '14px' }}>
                      {badge.label}
                    </span>
                  </div>
                  <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <strong className="disp" style={{ fontSize: '17px', fontWeight: '500' }}>
                      {r.name}
                    </strong>
                    <span className="mini">{r.facts}</span>
                    <span className="price" style={{ fontSize: '18px' }}>
                      {r.price}
                    </span>
                    <ChromeLink className="lnk" href={localizeHref(r.href, locale)}>
                      {r.link}
                    </ChromeLink>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
