'use client';
/** @jsxImportSource @/lib/copy */
// The reader's "Get the monthly brief" (Insights.dc.html `.rd-side .panel`): email or WhatsApp, Subscribe, the design's
// error line, then "✓ Subscribed". It signs up with the list's defaults (Market reports and Buyer guides, monthly), as
// the design's shared state did, and posts `monthly_brief` with the article as context (the subscriber's source).
import { useRef } from 'react';
import { useMonthlyBrief } from '../insights/monthly-brief';

export function AsideBrief({ articleId }: { articleId: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const b = useMonthlyBrief({ inputRef, articleId });
  if (b.done !== null) {
    return (
      <span role="status" className="t-ok" style={{ fontWeight: '700', fontSize: '14px' }}>
        ✓ Subscribed
      </span>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <label className="fld">
        <span className="sr">Email or WhatsApp</span>
        <input
          ref={inputRef}
          type="text"
          autoComplete="email"
          className={b.bad ? 'bad' : undefined}
          value={b.contact}
          onChange={(e) => b.setContact(e.target.value)}
          placeholder="Email or WhatsApp"
          aria-invalid={b.bad ? true : undefined}
          aria-describedby={b.error ? 'rd-brief-err' : undefined}
        />
      </label>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void b.send()}>
        Subscribe
      </button>
      {b.error && (
        <span id="rd-brief-err" className="err" role="alert">
          {b.error}
        </span>
      )}
    </div>
  );
}
