'use client';
/** @jsxImportSource @/lib/copy */
// The gallery (Property.dc.html `section[aria-label=Gallery]`, `shots` / `thumbs`): the main photo, the listing's
// status (units.status) and completion, the media buttons, and up to four thumbnails; a thumbnail shows its photo in
// the main frame, a second click goes back to the first photo (`pick`). The photos are server-rendered <img>s
// (MediaImage) passed in as nodes: the island only chooses which one the main frame shows.
import { useState, type ReactNode } from 'react';

export type GalleryPhoto = {
  /** The photo for the main frame (the first one is the page's LCP image). */
  main: ReactNode;
  /** Its thumbnail <img> (photos after the first). */
  thumb: ReactNode;
  /** The thumbnail's label ("Living room"); '' for none */
  caption: string;
  /** What the photo shows, for the thumbnail's accessible name */
  alt: string;
};

export function Gallery({
  photos,
  badges,
  count,
}: {
  photos: GalleryPhoto[];
  /** The status and completion badges over the main photo. */
  badges: ReactNode;
  /** "All N photos" */
  count: number;
}) {
  const [shot, setShot] = useState(0);
  const thumbs = photos.slice(1, 5);
  return (
    <section className="wrap wide" aria-label="Gallery" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
      <div className="gal-main" style={{ flex: '3 1 640px', minWidth: '0', position: 'relative', height: '540px' }}>
        <div className="gimg">{photos[shot]?.main}</div>
        <div style={{ position: 'absolute', top: '18px', left: '18px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {badges}
        </div>
        <div
          style={{
            position: 'absolute',
            right: '18px',
            bottom: '16px',
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
          }}
        >
          <button type="button" className="btn btn-ghost btn-sm" style={{ background: 'var(--badge-bg)' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 4.5v15l13-7.5z" />
            </svg>
            Video
          </button>
          <button type="button" className="btn btn-ghost btn-sm" style={{ background: 'var(--badge-bg)' }}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <ellipse cx="12" cy="12" rx="9" ry="3.5" />
            </svg>
            360° tour
          </button>
          <button type="button" className="btn btn-ghost btn-sm" style={{ background: 'var(--badge-bg)' }}>
            {`All ${count} photos`}
          </button>
        </div>
      </div>
      <div
        className="gal-thumbs"
        style={{
          flex: '1 1 260px',
          minWidth: '0',
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gridAutoRows: 'minmax(96px, 1fr)',
          gap: '12px',
          height: '540px',
        }}
      >
        {thumbs.map((t, i) => {
          const on = shot === i + 1;
          return (
            <button
              key={i}
              type="button"
              className={on ? 'thumb on' : 'thumb'}
              onClick={() => setShot(on ? 0 : i + 1)}
              aria-label={t.alt ? `Show photo: ${t.alt}` : `Show photo ${i + 2}`}
              aria-pressed={on}
            >
              {t.thumb}
              {t.caption && <span className="cap2">{t.caption}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
