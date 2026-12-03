'use client';
/** @jsxImportSource @/lib/copy */
// Home § 12: the enquiry form (Main.dc.html `intents`, `submit`, `sent`). Intent, name, phone and consent are checked
// as in the design; the form then creates a `general_enquiry` lead (routed to sales, or the Diaspora desk for a
// number abroad) and shows the design's confirmation with the reference the API returns.
import { useRef, useState } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { ENQUIRY_INTENTS, ETB_BUDGETS, PURPOSE_LABELS, TIMES_OF_DAY } from '@/lib/capture-options';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';

/** An "Interested in" option: a project, or a listing shown under its own name ("Bole Sky Penthouse"). */
export type InterestOption = { label: string; projectId?: string; listingId?: string };

type Intent = keyof typeof ENQUIRY_INTENTS;
/** The submit button's label per intent (Main.dc.html `intents[i][2]`). */
const SUBMIT_LABEL: Record<Intent, string> = {
  info: 'Send enquiry',
  view: 'Request viewing',
  brochure: 'Email me the brochure',
  call: 'Book consultation',
};
const DIAL_CODES = ['+251', '+1', '+44', '+971', '+49', '+46', '+966'];
const BUDGETS = Object.entries(ETB_BUDGETS) as [keyof typeof ETB_BUDGETS, { label: string }][];
const PURPOSES = Object.entries(PURPOSE_LABELS) as [keyof typeof PURPOSE_LABELS, string][];
const TIMES = Object.entries(TIMES_OF_DAY) as [keyof typeof TIMES_OF_DAY, string][];

/** Today in Addis Ababa (YYYY-MM-DD), the earliest day the API accepts. */
const addisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());

const EMPTY = {
  intent: 'info' as Intent,
  name: '',
  dialCode: '+251',
  phone: '',
  email: '',
  interest: 0,
  budget: 0,
  purpose: 0,
  date: '',
  time: 0,
  message: '',
  consent: false,
};

export function ContactForm({ interests }: { interests: InterestOption[] }) {
  const [form, setForm] = useState(EMPTY);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState<{ firstName: string; reference: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (serverErrors[key]) setServerErrors(({ [key]: _, ...rest }) => rest);
  };

  const nameOk = form.name.trim().length > 1;
  const phoneOk = hasPhoneDigits(form.phone);
  const nameErr = (tried && !nameOk) || !!serverErrors.name;
  const phoneErr = (tried && !phoneOk) || !!serverErrors.phone || !!serverErrors.dialCode;
  const consentErr = (tried && !form.consent) || !!serverErrors.consent;
  const needsDate = form.intent === 'view' || form.intent === 'call';

  const submit = async () => {
    if (busy) return;
    if (!nameOk || !phoneOk || !form.consent) {
      setTried(true);
      (!nameOk ? nameRef : !phoneOk ? phoneRef : consentRef).current?.focus();
      return;
    }
    const interest = form.interest > 0 ? interests[form.interest - 1] : undefined;
    setBusy(true);
    setFailure(null);
    const res = await submitCapture('general_enquiry', {
      fields: {
        intent: form.intent,
        name: form.name.trim(),
        dialCode: form.dialCode,
        phone: form.phone.trim(),
        email: form.email.trim() || undefined,
        interest: interest?.label,
        budget: BUDGETS[form.budget]![0],
        purpose: PURPOSES[form.purpose]![0],
        date: needsDate && form.date ? form.date : undefined,
        timeOfDay: needsDate ? TIMES[form.time]![0] : undefined,
        message: form.message.trim() || undefined,
        consent: true,
      },
      context: interest ? { projectId: interest.projectId, listingId: interest.listingId } : undefined,
    });
    setBusy(false);
    if (res.ok) {
      setSent({ firstName: form.name.trim().split(' ')[0] || 'there', reference: res.reference ?? '' });
    } else if (res.errors) {
      setServerErrors(res.errors);
      const known = ['name', 'phone', 'dialCode', 'consent', 'email', 'date'];
      const other = Object.entries(res.errors).find(([k]) => !known.includes(k));
      setFailure(other ? other[1] : null);
    } else setFailure(captureErrorMessage(res.error));
  };

  const reset = () => {
    setForm(EMPTY);
    setTried(false);
    setServerErrors({});
    setFailure(null);
    setSent(null);
  };

  return (
    <div className="glowb" style={{ flex: '1 1 560px', minWidth: '0' }}>
      <div className="inner" style={{ padding: 'clamp(22px, 3vw, 36px)' }}>
        {sent ? (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '18px',
              padding: '40px 10px',
            }}
          >
            <div className="okring">
              <svg
                width="38"
                height="38"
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
            <h3 className="disp" style={{ margin: '0', fontSize: '26px', fontWeight: '400' }}>
              {`Thank you, ${sent.firstName}.`}
            </h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '440px', fontSize: '16px', lineHeight: '1.7' }}>
              {'Your enquiry is with your advisor. Your reference is '}
              <strong className="t-gold">{sent.reference}</strong>
              {' — keep it for any follow-up.'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'center' }}>
              <a className="btn btn-wa" href="#contact">
                Continue on WhatsApp
              </a>
              <button type="button" className="btn btn-ghost" onClick={reset}>
                Send another enquiry
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div role="group" aria-label="What would you like to do?" className="seg">
              {(Object.entries(ENQUIRY_INTENTS) as [Intent, string][]).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={id === form.intent ? 'on' : ''}
                  aria-pressed={id === form.intent}
                  onClick={() => set('intent', id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
              <label className="fld">
                Full name *
                <input
                  ref={nameRef}
                  type="text"
                  autoComplete="name"
                  className={nameErr ? 'bad' : ''}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="Your name"
                  aria-invalid={nameErr || undefined}
                />
                {nameErr && <span className="err">Please enter your name.</span>}
              </label>
              <div className="fld">
                <label htmlFor="c-phone">Phone / WhatsApp *</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select
                    aria-label="Country code"
                    style={{ width: '104px', flex: 'none' }}
                    value={form.dialCode}
                    onChange={(e) => set('dialCode', e.target.value)}
                  >
                    {DIAL_CODES.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                  <input
                    ref={phoneRef}
                    id="c-phone"
                    type="tel"
                    autoComplete="tel"
                    className={phoneErr ? 'bad' : ''}
                    value={form.phone}
                    onChange={(e) => set('phone', e.target.value)}
                    placeholder="9X XXX XXXX"
                    aria-invalid={phoneErr || undefined}
                  />
                </div>
                {phoneErr && <span className="err">Enter a number we can reach you on.</span>}
              </div>
              <label className="fld">
                Email
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  className={serverErrors.email ? 'bad' : undefined}
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                  aria-invalid={serverErrors.email ? true : undefined}
                />
                {serverErrors.email && <span className="err">{serverErrors.email}</span>}
              </label>
              <label className="fld">
                Interested in
                <select value={form.interest} onChange={(e) => set('interest', Number(e.target.value))}>
                  <option value={0}>Any property</option>
                  {interests.map((o, i) => (
                    <option key={o.label} value={i + 1}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                Budget (ETB)
                <select value={form.budget} onChange={(e) => set('budget', Number(e.target.value))}>
                  {BUDGETS.map(([key, b], i) => (
                    <option key={key} value={i}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                Purpose
                <select value={form.purpose} onChange={(e) => set('purpose', Number(e.target.value))}>
                  {PURPOSES.map(([key, label], i) => (
                    <option key={key} value={i}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {needsDate && (
                <label className="fld">
                  Preferred date
                  <input
                    type="date"
                    min={addisToday()}
                    className={serverErrors.date ? 'bad' : undefined}
                    value={form.date}
                    onChange={(e) => set('date', e.target.value)}
                    aria-invalid={serverErrors.date ? true : undefined}
                  />
                  {serverErrors.date && <span className="err">{serverErrors.date}</span>}
                </label>
              )}
              {needsDate && (
                <label className="fld">
                  Preferred time
                  <select value={form.time} onChange={(e) => set('time', Number(e.target.value))}>
                    {TIMES.map(([key, label], i) => (
                      <option key={key} value={i}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <label className="fld">
              Message
              <textarea
                placeholder="Anything we should know — size, floor, move-in date…"
                value={form.message}
                onChange={(e) => set('message', e.target.value)}
              />
            </label>
            <label className="check">
              <input
                ref={consentRef}
                type="checkbox"
                checked={form.consent}
                onChange={(e) => set('consent', e.target.checked)}
                aria-invalid={consentErr || undefined}
              />
              <span>I agree to be contacted by Galaxy Star about this enquiry by phone, WhatsApp or email.</span>
            </label>
            {consentErr && <span className="err">Please confirm we may contact you.</span>}
            {failure && (
              <span className="err" role="alert">
                {failure}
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
              <span className="mini">Protected by our privacy policy. We never share your details.</span>
              <button
                type="button"
                className="btn btn-gold"
                onClick={() => void submit()}
                data-magnetic="1"
                aria-busy={busy || undefined}
              >
                {`${SUBMIT_LABEL[form.intent]} `}
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
