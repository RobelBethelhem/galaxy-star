'use client';
/** @jsxImportSource @/lib/copy */
// The enquiry panel beside the tabs (Projects.dc.html `aside.pv-side .glowb`): its modes change with the project's
// status (HANDOFF §5): selling → register interest, site visit (with a day), payment plan, brochure; coming soon →
// launch list, brochure, sales-gallery visit; sold out → similar projects, resale. Each mode posts its form to
// POST /api/leads with the project, the chosen unit type (and the calculator's currency for the payment plan), and
// the confirmation shows the reference the API returns.
import { useRef, useState } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { submitCapture } from '@/lib/capture-client';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';
import { localizeHref } from '@/lib/site/l10n';
import { enquiryDoneText, enquiryHeading, enquiryModes, type EnquiryMode } from '@/lib/site/project-page';
import { PROJECT_STATUS_TEXT } from '@/lib/site/project-search';
import { viewingDays } from '@/lib/site/property-search';
import { useChosenUnit } from './state';

const ENQUIRY_ERROR = 'Add your name and a reachable number.';

type Done = { title: string; text: string; reference: string };

export function Enquiry() {
  const v = useChosenUnit();
  const p = v.data.project;
  const modes = enquiryModes(p.status);
  const current = modes.find((m) => m.mode === v.mode) ?? modes[0]!;
  const heading = enquiryHeading(p);
  // Six days from today in Addis Ababa, tomorrow preselected (the design's `DAYS`, `eDay: 1`); only shown in the
  // visit mode, so the server's HTML never holds a date.
  const [days] = useState(() => viewingDays(new Date()));
  const [day, setDay] = useState(1);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // A button outside the panel picked a mode (`eDone: false`): back to the form.
  const [resetSeen, setResetSeen] = useState(v.enquiryReset);
  if (resetSeen !== v.enquiryReset) {
    setResetSeen(v.enquiryReset);
    setDone(null);
  }
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const nameValid = name.trim().length > 1;
  const phoneValid = hasPhoneDigits(phone);
  const nameBad = tried && (!nameValid || !!serverError?.fields.name);
  const phoneBad = tried && (!phoneValid || !!serverError?.fields.phone);
  const error = tried && !(nameValid && phoneValid) ? ENQUIRY_ERROR : (serverError?.text ?? null);

  const send = (mode: EnquiryMode) => {
    const fields = { name: name.trim(), phone: phone.trim() };
    const context = {
      projectId: p.id,
      ...(v.u && { unitType: v.u.label }),
      ...(mode === 'plan' && { currency: v.currency }),
    };
    if (mode === 'view') return submitCapture('site_visit', { fields: { ...fields, date: days[day]!.iso }, context });
    const form = current.form as Exclude<typeof current.form, 'site_visit'>;
    return submitCapture(form, { fields, context });
  };

  const submit = async () => {
    if (busy.current) return;
    if (!(nameValid && phoneValid)) {
      setTried(true);
      setServerError(null);
      (nameValid ? phoneRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    const res = await send(current.mode);
    busy.current = false;
    if (res.ok) {
      const d = days[day]!;
      setDone({
        title: current.done,
        text: enquiryDoneText(current.mode, `${d.dow} ${d.date}`),
        reference: res.reference ?? '',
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

  // "Send another request": back to the form, emptied (`eReset`).
  const reset = () => {
    setDone(null);
    setTried(false);
    setServerError(null);
    setName('');
    setPhone('');
  };

  return (
    <div className="glowb">
      <div className="inner" style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {done ? (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '12px',
              padding: '16px 0',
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
              {done.title}
            </strong>
            <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
              {`${done.text} Reference `}
              <strong className="t-gold">{done.reference}</strong>.
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
              Send another request
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <strong className="disp" style={{ fontSize: '18px', fontWeight: '400', lineHeight: '1.3' }}>
                {heading.title}
              </strong>
              <span className="mini">{heading.sub}</span>
            </div>
            <div className="seg2" role="group" aria-label="Choose an action" style={{ flexWrap: 'wrap' }}>
              {modes.map((m) => (
                <button
                  key={m.mode}
                  type="button"
                  className={m.mode === current.mode ? 'on' : undefined}
                  onClick={() => v.setMode(m.mode)}
                  aria-pressed={m.mode === current.mode}
                  style={{ flex: '1 1 40%' }}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {current.mode === 'view' && (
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
            )}
            {v.data.units.length > 1 && (
              <div className="fld" role="group" aria-label="Unit type">
                Unit type
                <div className="ptabs" style={{ marginTop: '4px' }}>
                  {v.data.units.map((x, i) => (
                    <button
                      key={x.label}
                      type="button"
                      className={i === v.index ? 'ptab on' : 'ptab'}
                      onClick={() => v.pickUnit(i)}
                      aria-pressed={i === v.index}
                      style={{ minHeight: '36px', fontSize: '12px' }}
                    >
                      {x.label}
                    </button>
                  ))}
                </div>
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
                aria-describedby={error ? 'pv-enq-err' : undefined}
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
                aria-describedby={error ? 'pv-enq-err' : undefined}
              />
            </label>
            <div className="ctxbox">
              {'Attached: '}
              <strong>{p.name}</strong>
              {` · ${v.u?.label ?? ''} · ${current.label}`}
              <br />
              {`Source: Projects page · ${PROJECT_STATUS_TEXT[p.status][0]}`}
            </div>
            {error && (
              <span id="pv-enq-err" className="err" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="btn btn-gold" onClick={() => void submit()}>
              {current.cta}
            </button>
            <ChromeLink className="btn btn-wa btn-sm" href={localizeHref('/projects#launch', v.locale)}>
              WhatsApp an advisor
            </ChromeLink>
          </div>
        )}
      </div>
    </div>
  );
}
