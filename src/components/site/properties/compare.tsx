'use client';
/** @jsxImportSource @/lib/copy */
// Compare up to three homes (Properties.dc.html `.cmp-tray` and the "Compare homes" dialog): price, price per m²,
// monthly, type, bedrooms, bathrooms, size, location, completion, payment plan and amenities, with ★ on the best value
// of each row (`cmpRows`, src/lib/site/property-search.ts).
import { useRef } from 'react';
import { MediaImage } from '@/components/site/media-image';
import { compareRows, ctaText, STATUS_TEXT, type SearchListing } from '@/lib/site/property-search';
import { useProperties } from './state';
import { useDialog } from './use-dialog';

const CLOSE_ICON = (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

function useCompared(): SearchListing[] {
  const p = useProperties();
  return p.compare.flatMap((id) => p.data.listings.filter((l) => l.id === id));
}

export function CompareTray() {
  const p = useProperties();
  const homes = useCompared();
  if (!homes.length) return null;
  return (
    <div className="cmp-tray" role="region" aria-label="Homes to compare">
      <span className="ths">
        {homes.map((l) => (l.image ? <MediaImage key={l.id} media={l.image} alt={l.name} sizes="40px" /> : null))}
      </span>
      <span style={{ fontWeight: '800', fontSize: '14px', whiteSpace: 'nowrap' }}>{`${homes.length} of 3`}</span>
      <button type="button" className="btn btn-gold btn-sm" onClick={p.openCompare}>
        {homes.length < 2 ? 'Add one more' : 'Compare now'}
      </button>
      <button type="button" className="icon-btn" onClick={p.clearCompare} aria-label="Clear comparison">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

export function CompareDialog() {
  const p = useProperties();
  const homes = useCompared();
  if (!p.compareOpen || homes.length < 2) return null;
  return <Table homes={homes} />;
}

function Table({ homes }: { homes: SearchListing[] }) {
  const p = useProperties();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, p.closeCompare, '.box2 .icon-btn');
  const columns = { gridTemplateColumns: `130px repeat(${homes.length}, minmax(0, 1fr))` };
  return (
    <div ref={ref} className="mdl" role="dialog" aria-modal="true" aria-label="Compare homes">
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close" onClick={p.closeCompare} />
      <div className="box2 wide" data-lenis-prevent="1">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <strong className="disp" style={{ fontSize: '22px', fontWeight: '400' }}>
            Compare homes
          </strong>
          <button type="button" className="icon-btn" aria-label="Close" onClick={p.closeCompare}>
            {CLOSE_ICON}
          </button>
        </div>
        <div className="cmp-wrap">
          <div className="tbl" style={{ minWidth: '640px' }}>
            <div className="trow" style={{ ...columns, alignItems: 'start', borderBottom: '0' }}>
              <span />
              {homes.map((l) => {
                const [status, statusCls] = STATUS_TEXT[l.status];
                return (
                  <div key={l.id} style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '0' }}>
                    {l.image && (
                      <MediaImage
                        media={l.image}
                        alt=""
                        sizes="(max-width: 760px) 50vw, 300px"
                        style={{
                          width: '100%',
                          height: '120px',
                          objectFit: 'cover',
                          borderRadius: '14px',
                          display: 'block',
                        }}
                      />
                    )}
                    <strong style={{ fontSize: '15px' }}>{`${l.unitName} · ${l.name}`}</strong>
                    <span className="mini">{l.id}</span>
                    <span className={statusCls} style={{ alignSelf: 'flex-start' }}>
                      {status}
                    </span>
                  </div>
                );
              })}
            </div>
            {compareRows(homes).map((row) => (
              <div key={row.label} className="trow" style={columns}>
                <span className="k">{row.label}</span>
                {row.cells.map((c, i) => (
                  <span key={homes[i]!.id} className={c.best ? 'best' : undefined}>
                    {c.value}
                  </span>
                ))}
              </div>
            ))}
            <div className="trow tf" style={columns}>
              <span />
              {homes.map((l) => (
                <span key={l.id} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-gold btn-sm"
                    onClick={() => p.openQuickView(l.id, l.status === 'available' ? 'info' : 'wait')}
                  >
                    {ctaText(l)}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.openQuickView(l.id, 'info')}>
                    View details
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
        <span className="mini">
          ★ marks the best value in each row. Price per m² helps compare homes of different sizes.
        </span>
      </div>
    </div>
  );
}
