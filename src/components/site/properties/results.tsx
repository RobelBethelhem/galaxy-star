'use client';
/** @jsxImportSource @/lib/copy */
// The results (Properties.dc.html `#results`): the summary, the active-filter chips with "Clear all", the grid, list
// or map view (the design's illustrative map: area labels and price pins at the listings' map positions; hovering a
// card highlights its pin and the other way round), "Show more homes", and the empty state.
import { StreetMap } from '@/components/site/street-map';
import { APPROX_NOTE } from '@/lib/site/geo';
import { etbShort, resultsSummary } from '@/lib/site/property-search';
import { ListingCard, homeTitle } from './listing-card';
import { useProperties } from './state';

export function Results() {
  const p = useProperties();
  const { filters: f, results } = p;
  const isMap = f.view === 'map';
  const shown = isMap ? results : results.slice(0, p.shown);
  // The street map's pins: homes for sale with a place (sold homes leave the map, as in the design).
  const pinned = isMap ? results.filter((l) => l.status !== 'sold' && l.map) : [];
  return (
    <section id="results" className="sec" style={{ paddingTop: '32px' }}>
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px 20px',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h2
              className="disp"
              style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}
              aria-live="polite"
            >
              {resultsSummary(results.length, f.type)}
            </h2>
            <span className="mini">{`${p.criteria} · tick “Compare” on up to 3 homes`}</span>
          </div>
          <a className="lnk" href="#request" style={{ fontSize: '14px' }}>
            Can&apos;t find it? Tell us what you need →
          </a>
        </div>
        {p.chips.length > 0 && (
          <div className="fchips" aria-label="Active filters">
            {p.chips.map((c) => (
              <span key={c.key} className="fchip">
                {c.label}
                <button type="button" onClick={() => p.clearChip(c)} aria-label={`Remove filter ${c.label}`}>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </span>
            ))}
            <button
              type="button"
              className="lnk"
              onClick={p.clearAll}
              style={{ background: 'none', border: '0', cursor: 'pointer', fontSize: '13px' }}
            >
              Clear all
            </button>
          </div>
        )}
        {results.length > 0 && (
          <>
            <div className={isMap ? 'mapv' : undefined}>
              {isMap && (
                <StreetMap
                  className="mapbox"
                  label="Map of matching homes"
                  role="region"
                  points={pinned.map((l) => ({ id: l.id, lat: l.map!.lat, lng: l.map!.lng }))}
                  note={pinned.some((l) => l.map!.approx) ? APPROX_NOTE : undefined}
                  renderPin={(id) => {
                    const l = pinned.find((x) => x.id === id);
                    if (!l) return null;
                    const price = l.price === null ? 'On request' : etbShort(l.price / 1_000_000);
                    return (
                      <button
                        type="button"
                        className={`ppin${p.hover === l.id ? ' on' : ''}${l.status === 'reserved' ? ' rs' : ''}`}
                        onClick={() => p.openQuickView(l.id, 'info')}
                        onMouseEnter={() => p.setHover(l.id)}
                        onMouseLeave={() => {
                          if (p.hover) p.setHover('');
                        }}
                        aria-label={`${homeTitle(l)}, ETB ${price}`}
                      >
                        {price}
                      </button>
                    );
                  }}
                />
              )}
              <div className={f.view === 'list' ? 'res-list' : 'res-grid'}>
                {shown.map((l) => (
                  <ListingCard key={l.id} listing={l} />
                ))}
              </div>
            </div>
            {!isMap && results.length > p.shown && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '10px',
                  paddingTop: '8px',
                }}
              >
                <span className="mini">{`Showing ${shown.length} of ${results.length}`}</span>
                <button type="button" className="btn btn-ghost" onClick={p.loadMore}>
                  Show more homes
                </button>
              </div>
            )}
          </>
        )}
        {results.length === 0 && (
          <div className="empty">
            <span className="ico">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4M8 11h6" />
              </svg>
            </span>
            <h3 className="h3" style={{ fontSize: '22px' }}>
              No listed homes match all of that — yet.
            </h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '520px', lineHeight: '1.7' }}>
              Some units are sold before they reach the website. Send us this search and an advisor will reply with
              matching homes, including off-market and upcoming units.
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="btn btn-gold" onClick={p.openSave}>
                Send me matches
              </button>
              <button type="button" className="btn btn-ghost" onClick={p.clearAll}>
                Clear filters
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
