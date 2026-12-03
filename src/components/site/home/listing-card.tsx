/** @jsxImportSource @/lib/copy */
// The inside of one "Available now" card (Main.dc.html `list` item), server-rendered from the database: photo, status
// badge (units.status), tag, area · type, facts, price and the actions for its status. AvailableNow wraps it in the
// design's `article.card` and filters the cards.
import { MediaImage } from '@/components/site/media-image';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import type { HomeListing } from '@/server/queries/home';

const FACT_ICON = {
  width: '16',
  height: '16',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.8',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export function ListingCardBody({ listing: p, locale }: { listing: HomeListing; locale: Locale }) {
  const details = localizeHref(`/properties/${p.id}`, locale);
  return (
    <>
      <div className="cimg">
        {p.image && (
          <MediaImage media={p.image} alt={p.image.alt} sizes="(max-width: 760px) 100vw, 560px" loading="lazy" />
        )}
        <span className={p.statusCls} style={{ position: 'absolute', top: '16px', left: '16px' }}>
          {p.statusLabel}
        </span>
        <span className="tag">{p.tag}</span>
      </div>
      <div style={{ padding: '22px 22px 24px', display: 'flex', flexDirection: 'column', gap: '14px', flex: '1' }}>
        <span
          className="t-gold"
          style={{ fontSize: '11px', fontWeight: '800', letterSpacing: '.16em', textTransform: 'uppercase' }}
        >
          {`${p.area} · ${p.type}`}
        </span>
        <h3 className="disp" style={{ margin: '0', fontSize: '19px', fontWeight: '500', lineHeight: '1.3' }}>
          {p.name}
        </h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M3 19V6M3 14h18v5M21 14v-2a3 3 0 0 0-3-3h-7v5" />
            </svg>
            {p.beds}
          </span>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0" />
            </svg>
            {p.baths}
          </span>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" />
            </svg>
            {`${p.m2 ?? ''} m²`}
          </span>
        </div>
        <div
          className="rule"
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: '12px',
            marginTop: 'auto',
          }}
        >
          <span className="price">{p.price ? `ETB ${p.price}` : 'Price on request'}</span>
          <span className="mini">{p.plan}</span>
        </div>
        {p.status === 'available' && (
          <div style={{ display: 'flex', gap: '8px' }}>
            <ChromeLink className="btn btn-ghost btn-sm" href={details} style={{ flex: '1' }}>
              View details
            </ChromeLink>
            <a className="btn btn-gold btn-sm" href="#contact" style={{ flex: '1' }}>
              Book viewing
            </a>
            <a className="icon-btn" href="#contact" aria-label={`WhatsApp about ${p.name}`}>
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.5-4.6A8.5 8.5 0 1 1 20.5 11.6z" />
              </svg>
            </a>
          </div>
        )}
        {p.status === 'reserved' && (
          <div style={{ display: 'flex', gap: '8px' }}>
            <ChromeLink className="btn btn-ghost btn-sm" href={details} style={{ flex: '1' }}>
              View details
            </ChromeLink>
            <a
              className="btn btn-ghost btn-sm"
              href="#contact"
              style={{ flex: '1', borderColor: 'var(--warn-line)', color: 'var(--warn)' }}
            >
              Join the waitlist
            </a>
          </div>
        )}
        {p.status === 'sold' && (
          <a className="btn btn-ghost btn-sm" href="#contact">
            Notify me about similar homes
          </a>
        )}
      </div>
    </>
  );
}
