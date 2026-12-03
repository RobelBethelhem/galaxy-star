'use client';
/** @jsxImportSource @/lib/copy */
// The sticky enquiry panel (Property.dc.html `aside#enquire .glowb`): the chosen unit's price, three modes (request
// info, book a viewing with its day and time slots, brochure), name and WhatsApp number, and the confirmation with the
// reference the API returns. Each mode sends its lead through POST /api/leads (request_info, book_viewing, brochure)
// with the listing, the chosen unit type and, when the visitor picked a floor-plan tab, that plan.
import { useRef, useState } from 'react';
import { track } from '@/lib/attribution/track';
import { submitCapture, type WebsiteFormKey } from '@/lib/capture-client';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';
import { priceFull } from '@/lib/site/property-page';
import { viewingDays } from '@/lib/site/property-search';
import { useChosenUnit } from './state';

type Mode = 'info' | 'view' | 'bro';

/** [mode, button, call to action, confirmation title] (Property.dc.html `modes`, `doneTitle`). */
const MODES: [Mode, string, string, string][] = [
  ['info', 'Request info', 'Send enquiry', 'Enquiry received'],
  ['view', 'Book viewing', 'Confirm viewing', 'Viewing requested'],
  ['bro', 'Brochure', 'Send me the brochure', 'Brochure on its way'],
];
const FORM: Record<Mode, WebsiteFormKey> = { info: 'request_info', view: 'book_viewing', bro: 'brochure' };
/** The design's viewing slots (`timeList`), Addis Ababa time. */
const TIMES = ['10:00', '11:30', '14:00', '15:30', '17:00'];
const ENQUIRY_ERROR = 'Add your name and a reachable number.';

type Done = { mode: Mode; reference: string; day: string; time: string };

export function Enquiry({ brochureTitle }: { brochureTitle: string }) {
  const p = useChosenUnit();
  const u = p.chosen;
  const [mode, setMode] = useState<Mode>('info');
  // Six days from today in Addis Ababa, tomorrow preselected (the design's `dayList`, `day: 1`); only shown once the
  // visitor picks "Book viewing", so the server's HTML never holds a date.
  const [days] = useState(() => viewingDays(new Date()));
  const [day, setDay] = useState(1);
  const [time, setTime] = useState(1);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const current = MODES.find(([id]) => id === mode)!;
  const nameValid = name.trim().length > 1;
  const phoneValid = hasPhoneDigits(phone);
  const nameBad = tried && (!nameValid || !!serverError?.fields.name);
  const phoneBad = tried && (!phoneValid || !!serverError?.fields.phone);
  const localError = tried && !(nameValid && phoneValid);
  const error = localError ? ENQUIRY_ERROR : (serverError?.text ?? null);

  const submit = async () => {
    if (busy.current) return;
    if (!(nameValid && phoneValid)) {
      setTried(true);
      setServerError(null);
      (nameValid ? phoneRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    const fields = { name: name.trim(), phone: phone.trim() };
    const res = await submitCapture(FORM[mode], {
      fields: mode === 'view' ? { ...fields, date: days[day]!.iso, time: TIMES[time]! } : fields,
      context: {
        listingId: p.listingId,
        unitType: u.name,
        ...(p.planChosen && p.plan && { floorPlanId: p.plan.floorPlanId }),
      },
    });
    busy.current = false;
    if (res.ok) {
      setDone({
        mode,
        reference: res.reference ?? '',
        day: `${days[day]!.dow} ${days[day]!.date}`,
        time: TIMES[time]!,
      });
      setTried(false);
      setServerError(null);
      return;
    }
    const errors = res.errors ?? {};
    setTried(true);
    setServerError({
      fields: errors,
      text: errors.name || errors.phone ? ENQUIRY_ERROR : (Object.values(errors)[0] ?? captureErrorMessage(res.error)),
    });
  };

  // The design's "Done": back to the form, emptied.
  const reset = () => {
    setDone(null);
    setTried(false);
    setName('');
    setPhone('');
  };

  return (
    <div className="glowb">
      <div className="inner" style={{ padding: '26px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px' }}>
          <span className="price" style={{ fontSize: '24px' }}>
            {priceFull(u)}
          </span>
          <span className="mini">{u.name}</span>
        </div>
        {done ? (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '14px',
              padding: '18px 0',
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
            <strong className="disp" style={{ fontSize: '20px', fontWeight: '400' }}>
              {MODES.find(([id]) => id === done.mode)![3]}
            </strong>
            <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
              {`${doneText(done)} Reference `}
              <strong className="t-gold">{done.reference}</strong>.
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
              Done
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="seg2" role="group" aria-label="Choose an action">
              {MODES.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={id === mode ? 'on' : undefined}
                  onClick={() => {
                    if (id === 'bro' && mode !== 'bro') track('brochure_opened', { l: p.listingId });
                    setMode(id);
                  }}
                  aria-pressed={id === mode}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === 'view' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <span className="fld">Pick a day</span>
                <div className="days" role="group" aria-label="Pick a day">
                  {days.map((d, i) => (
                    <button
                      key={d.iso}
                      type="button"
                      className={i === day ? 'day on' : 'day'}
                      onClick={() => setDay(i)}
                      aria-pressed={i === day}
                    >
                      {d.dow}
                      <span>{d.date}</span>
                    </button>
                  ))}
                </div>
                <span className="fld">Time</span>
                <div className="slots" role="group" aria-label="Time">
                  {TIMES.map((t, i) => (
                    <button
                      key={t}
                      type="button"
                      className={i === time ? 'slotb on' : 'slotb'}
                      onClick={() => setTime(i)}
                      aria-pressed={i === time}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {mode === 'bro' && (
              <div
                style={{
                  display: 'flex',
                  gap: '14px',
                  alignItems: 'center',
                  padding: '14px',
                  borderRadius: '14px',
                  background: 'var(--surface3)',
                  border: '1px solid var(--line)',
                }}
              >
                <div
                  style={{
                    width: '54px',
                    height: '70px',
                    borderRadius: '6px',
                    background: 'linear-gradient(160deg, #1E2A62, #0C1534)',
                    border: '1px solid #D9AE5F',
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    paddingBottom: '8px',
                    flex: 'none',
                  }}
                >
                  <span className="disp" style={{ fontSize: '8px', color: '#F3D48C', letterSpacing: '.1em' }}>
                    GS
                  </span>
                </div>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <strong style={{ fontSize: '14px' }}>{brochureTitle}</strong>
                  <span className="mini">Floor plans, finishes, payment plans · PDF</span>
                </span>
              </div>
            )}
            <label className="fld">
              Full name
              <input
                ref={nameRef}
                type="text"
                autoComplete="name"
                className={nameBad ? 'bad' : undefined}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setServerError(null);
                }}
                placeholder="Your name"
                aria-invalid={nameBad || undefined}
                aria-describedby={error ? 'enq-err' : undefined}
              />
            </label>
            <label className="fld">
              Phone / WhatsApp
              <input
                ref={phoneRef}
                type="tel"
                autoComplete="tel"
                className={phoneBad ? 'bad' : undefined}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setServerError(null);
                }}
                placeholder="+251 9X XXX XXXX"
                aria-invalid={phoneBad || undefined}
                aria-describedby={error ? 'enq-err' : undefined}
              />
            </label>
            {error && (
              <span id="enq-err" className="err" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="btn btn-gold" onClick={() => void submit()}>
              {current[2]}
            </button>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
              <a className="btn btn-wa btn-sm" href="#enquire">
                WhatsApp
              </a>
              <a className="btn btn-ghost btn-sm" href="#enquire">
                Call
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Property.dc.html `doneText`. */
function doneText(d: Done): string {
  if (d.mode === 'view') return `We will confirm ${d.day} at ${d.time} on WhatsApp.`;
  if (d.mode === 'bro') return 'Check WhatsApp for your PDF.';
  return 'Your advisor will contact you shortly.';
}
