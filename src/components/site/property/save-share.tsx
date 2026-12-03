'use client';
/** @jsxImportSource @/lib/copy */
// The breadcrumb row's two icon buttons (Property.dc.html): "Save to favourites" saves the home with the Properties
// page's hearts (localStorage `gs-fav-props`; the heart fills while saved), "Share this property" opens the device's
// share sheet, or copies the page's link where there is none.
import { toggleSavedHome, useSavedHomes } from '@/components/site/properties/saved-homes';

export function SaveShare({ id, title }: { id: string; title: string }) {
  const saved = !!useSavedHomes()[id];
  const share = async () => {
    const url = window.location.href.split('#')[0]!;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else await navigator.clipboard?.writeText(url);
    } catch {
      // dismissed, or not allowed: nothing to do
    }
  };
  return (
    <div style={{ display: 'flex', gap: '8px' }}>
      <button
        type="button"
        className="icon-btn"
        aria-label="Save to favourites"
        aria-pressed={saved}
        onClick={() => toggleSavedHome(id)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill={saved ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
        </svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Share this property" onClick={() => void share()}>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="18" cy="5" r="2.5" />
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="18" cy="19" r="2.5" />
          <path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4" />
        </svg>
      </button>
    </div>
  );
}
