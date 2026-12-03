'use client';
/** @jsxImportSource @/lib/copy */
// "Book a meeting" (About.dc.html `#visit .glowb`: `vTopics`, `vModes`, `vDays`, `sendV`, `vDoneText`): the topic, at
// the sales gallery or by video, the day, name and phone, then the design's "Meeting requested." with the reference
// the API returns. A request is a `meeting` lead (with a `meetings` row, its type from the mode and its time set when
// the advisor confirms) for sales; the topic "Buying from abroad" goes to the Diaspora desk (routing rules).
//
// The day buttons are the next days the sales gallery meets (src/lib/site/about.ts meetingDays()). Hydration renders
// the server's days (its clock is a prop); the browser's clock then comes in through useSyncExternalStore, so there
// is no hydration mismatch, and the buttons follow the date while the page stays open.
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { MEETING_MODES, MEETING_TOPICS } from '@/lib/capture-options';
import { DEFAULT_MEETING_DAY, meetingConfirmation, meetingDays, type MeetingRules } from '@/lib/site/about';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';

type Topic = keyof typeof MEETING_TOPICS;
type Mode = keyof typeof MEETING_MODES;
const TOPICS = Object.entries(MEETING_TOPICS) as [Topic, string][];
const MODES = Object.entries(MEETING_MODES) as [Mode, string][];
/** The design's error line (`vErr`): name and number are the fields it checks. */
const MISSING = 'Add your name and a reachable number.';
const MINUTE = 60_000;

/** The browser's clock, to the minute (the day buttons follow it). */
const subscribeMinute = (tick: () => void) => {
  const timer = setInterval(tick, 30_000);
  return () => clearInterval(timer);
};
const currentMinute = () => Math.floor(Date.now() / MINUTE);

type Done = { reference: string; text: string };

export function MeetingForm({
  rules,
  serverMinute,
}: {
  rules: MeetingRules;
  /** The server's clock when it rendered the page (minutes since the epoch): hydration renders its days. */
  serverMinute: number;
}) {
  const minute = useSyncExternalStore(subscribeMinute, currentMinute, () => serverMinute);
  const days = useMemo(() => meetingDays(minute * MINUTE, rules), [minute, rules]);

  const [topic, setTopic] = useState<Topic>('buying_home');
  const [mode, setMode] = useState<Mode>('sales_gallery');
  const [dayIso, setDayIso] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  // A day chosen earlier stays chosen while it is offered; otherwise the design's second day.
  const chosenDay = dayIso ? days.findIndex((d) => d.iso === dayIso) : -1;
  const dayIndex = chosenDay >= 0 ? chosenDay : Math.min(DEFAULT_MEETING_DAY, days.length - 1);
  const day = days[dayIndex];

  const okName = name.trim().length > 1;
  const okPhone = hasPhoneDigits(phone);
  const missing = tried && !(okName && okPhone);
  const error = missing ? MISSING : (serverError?.text ?? null);
  const bad = (field: string, ok = true) => (tried && !ok) || !!serverError?.fields[field];

  /** A field's new value; a refusal from the server no longer applies once the visitor edits the form. */
  const edit = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    if (serverError) setServerError(null);
  };

  const submit = async () => {
    if (busy.current) return;
    if (!(okName && okPhone)) {
      setTried(true);
      setServerError(null);
      (okName ? phoneRef : nameRef).current?.focus();
      return;
    }
    if (!day) {
      setServerError({ fields: { date: 'Pick a day.' }, text: 'Pick a day.' });
      return;
    }
    busy.current = true;
    setSending(true);
    setServerError(null);
    const res = await submitCapture('meeting', {
      fields: { name: name.trim(), phone: phone.trim(), topic, mode, date: day.iso },
    });
    busy.current = false;
    setSending(false);
    if (res.ok) {
      setDone({
        reference: res.reference ?? '',
        text: meetingConfirmation(mode === 'video', day, MEETING_TOPICS[topic]),
      });
    } else if (res.errors) {
      const fields = res.errors;
      setServerError({ fields, text: Object.values(fields)[0] ?? captureErrorMessage(undefined) });
      if (fields.name) nameRef.current?.focus();
      else if (fields.phone) phoneRef.current?.focus();
    } else setServerError({ fields: {}, text: captureErrorMessage(res.error) });
  };

  return (
    <div className="glowb" style={{ flex: '1 1 460px', minWidth: '0' }}>
      <div className="inner" style={{ padding: 'clamp(22px, 3vw, 32px)', height: '100%' }}>
        {!done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <strong className="disp" style={{ fontSize: '20px', fontWeight: '400' }}>
              Book a meeting
            </strong>
            <div className="fld" role="group" aria-label="Topic">
              What would you like to discuss?
              <div className="tick-row" style={{ marginTop: '4px' }}>
                {TOPICS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={key === topic ? 'tchip on' : 'tchip'}
                    onClick={() => setTopic(key)}
                    aria-pressed={key === topic}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="seg2" role="group" aria-label="Meeting type">
              {MODES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={key === mode ? 'on' : ''}
                  onClick={() => setMode(key)}
                  aria-pressed={key === mode}
                  style={{ flex: '1' }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="days" role="group" aria-label="Day">
              {days.map((d, i) => (
                <button
                  key={d.iso}
                  type="button"
                  className={i === dayIndex ? 'day on' : 'day'}
                  onClick={() => setDayIso(d.iso)}
                  aria-pressed={i === dayIndex}
                >
                  {d.dow}
                  <span>{d.date}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <label className="fld">
                Full name *
                <input
                  ref={nameRef}
                  type="text"
                  autoComplete="name"
                  className={bad('name', okName) ? 'bad' : undefined}
                  aria-invalid={bad('name', okName) || undefined}
                  aria-describedby={error ? 'meet-err' : undefined}
                  value={name}
                  onChange={edit(setName)}
                  placeholder="Your name"
                />
              </label>
              <label className="fld">
                Phone / WhatsApp *
                <input
                  ref={phoneRef}
                  type="tel"
                  autoComplete="tel"
                  className={bad('phone', okPhone) ? 'bad' : undefined}
                  aria-invalid={bad('phone', okPhone) || undefined}
                  aria-describedby={error ? 'meet-err' : undefined}
                  value={phone}
                  onChange={edit(setPhone)}
                  placeholder="+251 9X XXX XXXX"
                />
              </label>
            </div>
            {error && (
              <span id="meet-err" className="err" role="alert">
                {error}
              </span>
            )}
            <button
              type="button"
              className="btn btn-gold"
              onClick={() => void submit()}
              aria-busy={sending || undefined}
            >
              Request meeting
            </button>
            <span className="mini">Source: About page · your request goes straight to an advisor.</span>
          </div>
        )}
        {done && (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '14px',
              padding: '40px 8px',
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
            <h3 className="h3">Meeting requested.</h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '420px', lineHeight: '1.7' }}>
              {`${done.text} Reference `}
              <strong className="t-gold">{done.reference}</strong>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
