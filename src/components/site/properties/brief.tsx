'use client';
/** @jsxImportSource @/lib/copy */
// "Tell us your brief" (Properties.dc.html `#request`): name, WhatsApp and the free-text brief, with the visitor's
// current search attached. Creates a `brief` lead through POST /api/leads and shows the design's confirmation with
// the reference it returns.
import { useRef, useState } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';
import { useProperties } from './state';

const BRIEF_ERROR = 'Add your name and WhatsApp number so we can send your shortlist.';

export function Brief() {
  const p = useProperties();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const nameOk = name.trim().length > 1 && !serverError?.fields.name;
  const phoneOk = hasPhoneDigits(phone) && !serverError?.fields.phone;
  const showLocal = tried && !(name.trim().length > 1 && hasPhoneDigits(phone));
  const error = showLocal ? BRIEF_ERROR : (serverError?.text ?? null);

  const send = async () => {
    if (busy.current) return;
    if (!(name.trim().length > 1 && hasPhoneDigits(phone))) {
      setTried(true);
      setServerError(null);
      (name.trim().length > 1 ? phoneRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    const res = await submitCapture('brief', {
      fields: { name: name.trim(), phone: phone.trim(), ...(message.trim() && { message: message.trim() }) },
      context: { filters: p.leadFilters() },
    });
    busy.current = false;
    if (res.ok) {
      setReference(res.reference ?? '');
      return;
    }
    const fields = res.errors ?? {};
    setTried(true);
    setServerError({
      fields,
      text: fields.name || fields.phone ? BRIEF_ERROR : (Object.values(fields)[0] ?? captureErrorMessage(res.error)),
    });
  };

  return (
    <section id="request" className="sec alt">
      <div className="wrap" style={{ display: 'flex', flexWrap: 'wrap', gap: '40px', alignItems: 'center' }}>
        <div
          className="reveal"
          style={{ flex: '1 1 380px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '18px' }}
        >
          <span className="kicker">
            <span className="dot" />
            Personal search
          </span>
          <h2 className="h2">Tell us your brief. We will shortlist for you.</h2>
          <p className="lead">
            An advisor checks our full inventory — including upcoming and off-market units — and sends a shortlist with
            floor plans and payment plans to your WhatsApp.
          </p>
          <div className="ctxbox">
            {'Your current search: '}
            <strong>{p.criteria}</strong>
            {` · ${p.results.length} listed matches`}
          </div>
        </div>
        <div className="glowb" style={{ flex: '1 1 520px', minWidth: '0' }}>
          <div className="inner" style={{ padding: 'clamp(22px, 3vw, 32px)' }}>
            {reference === null ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '14px',
                  }}
                >
                  <label className="fld">
                    Full name *
                    <input
                      ref={nameRef}
                      type="text"
                      autoComplete="name"
                      className={tried && !nameOk ? 'bad' : undefined}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setServerError(null);
                      }}
                      placeholder="Your name"
                      aria-invalid={tried && !nameOk ? true : undefined}
                      aria-describedby={error ? 'brief-err' : undefined}
                    />
                  </label>
                  <label className="fld">
                    WhatsApp *
                    <input
                      ref={phoneRef}
                      type="tel"
                      autoComplete="tel"
                      className={tried && !phoneOk ? 'bad' : undefined}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        setServerError(null);
                      }}
                      placeholder="+251 9X XXX XXXX"
                      aria-invalid={tried && !phoneOk ? true : undefined}
                      aria-describedby={error ? 'brief-err' : undefined}
                    />
                  </label>
                </div>
                <label className="fld">
                  What are you looking for?
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="e.g. 3 bed in Bole or CMC, ready by mid-2027, under ETB 25M, needs parking for two cars…"
                  />
                </label>
                {error && (
                  <span id="brief-err" className="err" role="alert">
                    {error}
                  </span>
                )}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '12px',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span className="mini">Your filters are attached automatically.</span>
                  <button type="button" className="btn btn-gold" onClick={() => void send()}>
                    Send my brief
                  </button>
                </div>
              </div>
            ) : (
              <div
                role="status"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: '14px',
                  padding: '28px 8px',
                }}
              >
                <div className="okring">
                  <svg
                    width="36"
                    height="36"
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
                <h3 className="h3">Brief received.</h3>
                <p className="t-body" style={{ margin: '0', maxWidth: '440px', lineHeight: '1.7' }}>
                  {'Your advisor will send a shortlist on WhatsApp. Reference '}
                  <strong className="t-gold">{reference}</strong>.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
