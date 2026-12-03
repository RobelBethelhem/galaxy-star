'use client';
/** @jsxImportSource @/lib/copy */
// One result card (Properties.dc.html `shownList` item): photo (opens the quick view), status from units.status,
// saved-home heart, type · completion, compare tick, price and monthly figure, facts, name, area and ID, and the
// actions. "View details" opens the listing's own page (/properties/GS-P-0142).
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import { localizeHref } from '@/lib/site/l10n';
import {
  ctaText,
  listingBeds,
  monthlyText,
  priceLabel,
  STATUS_TEXT,
  type SearchListing,
} from '@/lib/site/property-search';
import { useProperties } from './state';

export const HEART_PATH = 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z';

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

/** "3 bed apartment at Bole Sky Residences" */
export const homeTitle = (l: SearchListing) => `${l.unitName} at ${l.name}`;

export function ListingCard({ listing: l }: { listing: SearchListing }) {
  const p = useProperties();
  const saved = !!p.saved[l.id];
  const comparing = p.compare.includes(l.id);
  const [status, statusCls] = STATUS_TEXT[l.status];
  const onMap = p.filters.view === 'map';
  return (
    <article
      className={p.hover === l.id ? 'card hl' : 'card'}
      onMouseEnter={onMap ? () => p.setHover(l.id) : undefined}
      onMouseLeave={() => {
        if (p.hover) p.setHover('');
      }}
    >
      <div className="cimg">
        <button
          type="button"
          className="cimg-btn"
          onClick={() => p.openQuickView(l.id, 'info')}
          aria-label={`Open details: ${homeTitle(l)}`}
        >
          {l.image && (
            <MediaImage
              media={l.image}
              alt={`${homeTitle(l)}, ${l.area}`}
              sizes="(max-width: 760px) 100vw, 560px"
              loading="lazy"
              style={{ objectPosition: l.objectPosition }}
            />
          )}
        </button>
        <span className={statusCls} style={{ position: 'absolute', top: '14px', left: '14px' }}>
          {status}
        </span>
        <button
          type="button"
          className={saved ? 'heart on' : 'heart'}
          onClick={() => p.toggleSaved(l.id)}
          aria-label={`${saved ? 'Remove' : 'Save'} ${homeTitle(l)}`}
          aria-pressed={saved}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={HEART_PATH} />
          </svg>
        </button>
        <span className="typeb">{`${l.type} · ${l.completion}`}</span>
        {l.allowCompare && (
          <button
            type="button"
            className={comparing ? 'cmpk on' : 'cmpk'}
            onClick={() => p.toggleCompare(l.id)}
            aria-pressed={comparing}
            // The visible "Compare" starts the name (WCAG 2.5.3); the design's "Add … to comparison" did not.
            aria-label={`Compare ${homeTitle(l)}`}
            style={{ right: '62px', top: '14px' }}
          >
            <span className="bx" aria-hidden="true">
              {comparing ? '✓' : ''}
            </span>
            Compare
          </button>
        )}
      </div>
      <div
        className="cbody"
        style={{ padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: '10px', flex: '1' }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '10px',
            alignItems: 'baseline',
            flexWrap: 'wrap',
          }}
        >
          <span className="price">{priceLabel(l)}</span>
          <span className="mini">{monthlyText(l)}</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M3 19V6M3 14h18v5M21 14v-2a3 3 0 0 0-3-3h-7v5" />
            </svg>
            {listingBeds(l)}
          </span>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0" />
            </svg>
            {`${l.baths} bath`}
          </span>
          <span className="fact">
            <svg {...FACT_ICON}>
              <path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" />
            </svg>
            {`${l.m2} m²`}
          </span>
        </div>
        <strong style={{ fontSize: '15px', lineHeight: '1.4' }}>{`${l.unitName} · ${l.name}`}</strong>
        <span
          className="t-muted"
          style={{ fontSize: '13px', display: 'inline-flex', gap: '6px', alignItems: 'center' }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
            <circle cx="12" cy="10" r="2.5" />
          </svg>
          {`${l.area}, Addis Ababa · ${l.id}`}
        </span>
        <div className="rule" style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
          <ChromeLink
            className="btn btn-ghost btn-sm"
            href={localizeHref(`/properties/${l.id}`, p.locale)}
            style={{ flex: '1' }}
          >
            View details
          </ChromeLink>
          <button
            type="button"
            className="btn btn-gold btn-sm"
            onClick={() => p.openQuickView(l.id, l.status === 'available' ? 'info' : 'wait')}
            style={{ flex: '1' }}
          >
            {ctaText(l)}
          </button>
          <a className="icon-btn" href="#request" aria-label={`WhatsApp about ${l.id}`}>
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
      </div>
    </article>
  );
}
