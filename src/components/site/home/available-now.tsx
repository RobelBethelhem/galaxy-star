'use client';
/** @jsxImportSource @/lib/copy */
// Home § 7: "Available now" (#properties): the filter chips, the horizontal card gallery and the price alert
// (Main.dc.html `filters`, `list`, `alertOpen`/`sendAlert`). The cards' content is rendered on the server (photos,
// status from units); this island only filters them, keeping the design's `--n` / `--i` for the scroll gallery (CSS).
import { useState, type ReactNode } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { css } from '@/lib/site/css';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';

/** What the chips filter on (Main.dc.html `tests`). */
export type GalleryHome = { id: string; available: boolean; ready: boolean; commercial: boolean };

type FilterId = 'all' | 'available' | 'ready' | 'offplan' | 'commercial';
const FILTERS: [FilterId, string, (h: GalleryHome) => boolean][] = [
  ['all', 'All', () => true],
  ['available', 'Available', (h) => h.available],
  ['ready', 'Ready to move', (h) => h.ready && !h.commercial],
  ['offplan', 'Off-plan', (h) => !h.ready],
  ['commercial', 'Commercial', (h) => h.commercial],
];

export function AvailableNow({
  header,
  homes,
  cards,
}: {
  header: ReactNode;
  homes: GalleryHome[];
  cards: ReactNode[];
}) {
  const [filter, setFilter] = useState<FilterId>('all');
  const test = FILTERS.find(([id]) => id === filter)![2];
  const shown = homes.map((h, i) => ({ h, card: cards[i] })).filter(({ h }) => test(h));
  return (
    <section id="properties" className="sec">
      <div className="wrap" style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: '36px' }}>
        {header}
        <div role="group" aria-label="Filter properties" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          {FILTERS.map(([id, label, match]) => (
            <button
              key={id}
              type="button"
              className={id === filter ? 'chip on' : 'chip'}
              aria-pressed={id === filter}
              onClick={() => setFilter(id)}
            >
              {`${label} `}
              <span className="n">{homes.filter(match).length}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="hz" style={css({ '--n': shown.length, marginTop: '36px' })}>
        <div className="hz-stage">
          <div
            className="hz-meta wrap"
            aria-hidden="true"
            style={{ alignItems: 'center', justifyContent: 'space-between', gap: '20px', width: '100%' }}
          >
            <span className="kicker">{`Keep scrolling · ${shown.length} homes`}</span>
            <span className="hz-bar">
              <span />
            </span>
          </div>
          <div className="hz-track">
            {shown.map(({ h, card }, i) => (
              <article key={h.id} className="card" data-cursor="view" style={css({ '--i': i })}>
                {card}
              </article>
            ))}
          </div>
        </div>
      </div>
      <div className="wrap" style={{ marginTop: '36px' }}>
        <PriceAlert filter={filter} />
      </div>
    </section>
  );
}

/** "Get new listings before they go public": a `price_alert` (saved search + nurture lead) with the current chip. */
function PriceAlert({ filter }: { filter: FilterId }) {
  const [contact, setContact] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (busy) return;
    if (!isReachable(contact)) {
      setError('Enter a WhatsApp number or email.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await submitCapture('price_alert', {
      fields: { contact: contact.trim(), frequency: 'instant' },
      context: { filters: { filter } },
    });
    setBusy(false);
    if (res.ok) setSent(true);
    else setError(res.errors?.contact ?? captureErrorMessage(res.error));
  };

  return (
    <div
      className="glass reveal"
      style={{
        padding: '26px 28px',
        borderRadius: '22px',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '20px',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <div style={{ display: 'flex', gap: '16px', alignItems: 'center', minWidth: '0', flex: '1 1 360px' }}>
        <span className="ico">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" />
          </svg>
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <strong style={{ fontSize: '17px' }}>Get new listings before they go public</strong>
          <span className="t-muted" style={{ fontSize: '14px' }}>
            Price alerts by area, budget and bedrooms — on WhatsApp or email.
          </span>
        </div>
      </div>
      {sent ? (
        <div
          className="t-ok"
          role="status"
          style={{ display: 'flex', gap: '10px', alignItems: 'center', fontWeight: '700' }}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12l5 5L20 7" />
          </svg>
          Alert created — we will message you first.
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '10px', flex: '1 1 380px', flexWrap: 'wrap' }}>
          <label htmlFor="alert-contact" className="sr">
            WhatsApp number or email
          </label>
          <input
            id="alert-contact"
            className={error ? 'inp bad' : 'inp'}
            type="text"
            placeholder="WhatsApp number or email"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void send();
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'alert-err' : undefined}
            style={{ flex: '1 1 220px' }}
          />
          <button type="button" className="btn btn-gold" onClick={() => void send()} aria-busy={busy || undefined}>
            Create price alert
          </button>
          {error && (
            <span id="alert-err" className="err" role="alert" style={{ flexBasis: '100%' }}>
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
