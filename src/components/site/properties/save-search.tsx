'use client';
/** @jsxImportSource @/lib/copy */
// "Save search" (Properties.dc.html "Get new matches first"): a WhatsApp number or email and the alert frequency,
// sent as a `save_search` (saved search + nurture lead) with the current filters.
import { useRef, useState } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { SEARCH_FREQUENCIES } from '@/lib/capture-options';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';
import { useProperties } from './state';
import { useDialog } from './use-dialog';

const FREQUENCIES = Object.entries(SEARCH_FREQUENCIES) as [keyof typeof SEARCH_FREQUENCIES, string][];
const CONTACT_ERROR = 'Enter a WhatsApp number or email.';

export function SaveSearch() {
  const p = useProperties();
  // Kept while the page is open, as in the design (only the confirmation resets when the dialog reopens).
  const [contact, setContact] = useState('');
  const [frequency, setFrequency] = useState<keyof typeof SEARCH_FREQUENCIES>('instant');
  if (!p.saveOpen) return null;
  return <Dialog contact={contact} setContact={setContact} frequency={frequency} setFrequency={setFrequency} />;
}

function Dialog({
  contact,
  setContact,
  frequency,
  setFrequency,
}: {
  contact: string;
  setContact: (v: string) => void;
  frequency: keyof typeof SEARCH_FREQUENCIES;
  setFrequency: (v: keyof typeof SEARCH_FREQUENCIES) => void;
}) {
  const p = useProperties();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, p.closeSave, '.box2 .icon-btn');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const bad = tried && (!isReachable(contact) || !!error);
  const message = tried && !isReachable(contact) ? CONTACT_ERROR : error;

  const submit = async () => {
    if (busy.current) return;
    if (!isReachable(contact)) {
      setTried(true);
      setError(null);
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    const res = await submitCapture('save_search', {
      fields: { contact: contact.trim(), frequency },
      context: { filters: p.leadFilters() },
    });
    busy.current = false;
    if (res.ok) {
      setDone(true);
      return;
    }
    setTried(true);
    setError(res.errors?.contact ?? Object.values(res.errors ?? {})[0] ?? captureErrorMessage(res.error));
  };

  return (
    <div ref={ref} className="mdl" role="dialog" aria-modal="true" aria-label="Save this search">
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close" onClick={p.closeSave} />
      <div className="box2">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <strong className="disp" style={{ fontSize: '20px', fontWeight: '400' }}>
            Get new matches first
          </strong>
          <button type="button" className="icon-btn" aria-label="Close" onClick={p.closeSave}>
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
          </button>
        </div>
        {!done ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div className="ctxbox">
              {'Search: '}
              <strong>{p.criteria}</strong>
              <br />
              {`${p.results.length} homes match today`}
            </div>
            <label className="fld">
              WhatsApp number or email *
              <input
                ref={inputRef}
                type="text"
                className={bad ? 'bad' : undefined}
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
                placeholder="+251 9X XXX XXXX or you@example.com"
                aria-invalid={bad || undefined}
                aria-describedby={message ? 'save-err' : undefined}
              />
            </label>
            <div className="tick-row" role="group" aria-label="How often">
              {FREQUENCIES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={frequency === key ? 'tchip on' : 'tchip'}
                  onClick={() => setFrequency(key)}
                  aria-pressed={frequency === key}
                >
                  {label}
                </button>
              ))}
            </div>
            {message && (
              <span id="save-err" className="err" role="alert">
                {message}
              </span>
            )}
            <button type="button" className="btn btn-gold" onClick={() => void submit()}>
              Save search &amp; notify me
            </button>
            <span className="mini">You can stop alerts any time. Your search is shared only with your advisor.</span>
          </div>
        ) : (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '12px',
              padding: '12px 0',
            }}
          >
            <div className="okring" style={{ width: '72px', height: '72px' }}>
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12l5 5L20 7" />
              </svg>
            </div>
            <strong>Search saved.</strong>
            <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
              {`We will message you when a new home matches “${p.criteria}”.`}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={p.closeSave}>
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
