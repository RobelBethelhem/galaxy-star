'use client';
/** @jsxImportSource @/lib/copy */
// The press room's media-kit request (Insights.dc.html `#press` aside `.glowb`): a work email. Posts `media_kit` to
// /api/leads, which stores a `media_requests` row for the Communications team (not a sales lead, no reference), and
// shows the design's confirmation.
import { useRef, useState } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { captureErrorMessage } from '@/lib/site/form-errors';

const EMAIL_ERROR = 'Enter a work email.';
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export function MediaKit() {
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ email: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const valid = isEmail(email);
  const bad = tried && !(valid && !serverError?.email);
  const error = tried && !valid ? EMAIL_ERROR : (serverError?.text ?? null);

  const send = async () => {
    if (busy.current) return;
    if (!valid) {
      setTried(true);
      setServerError(null);
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    const res = await submitCapture('media_kit', { fields: { email: email.trim() } });
    busy.current = false;
    if (res.ok) {
      setDone(true);
      return;
    }
    const fields = res.errors ?? {};
    setTried(true);
    setServerError({
      email: !!fields.email,
      text: fields.email ? EMAIL_ERROR : (Object.values(fields)[0] ?? captureErrorMessage(res.error)),
    });
  };

  return (
    <div className="glowb">
      <div className="inner" style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <strong className="disp" style={{ fontSize: '18px', fontWeight: '400' }}>
          Media kit
        </strong>
        <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
          Logos, approved project photography, the company fact sheet and leadership bios.
        </span>
        {done ? (
          <div role="status" className="ctxbox" style={{ fontSize: '14px' }}>
            Media kit link sent. It is valid for 7 days.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <label className="fld">
              Work email *
              <input
                ref={inputRef}
                type="email"
                autoComplete="email"
                className={bad ? 'bad' : undefined}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setServerError(null);
                }}
                placeholder="you@publication.com"
                aria-invalid={bad ? true : undefined}
                aria-describedby={error ? 'media-kit-err' : undefined}
              />
            </label>
            {error && (
              <span id="media-kit-err" className="err" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="btn btn-gold btn-sm" onClick={() => void send()}>
              Send me the media kit
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
