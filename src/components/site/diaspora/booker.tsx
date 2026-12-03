'use client';
/** @jsxImportSource @/lib/copy */
// The video consultation booker (Diaspora.dc.html `#book .glowb`): "Where are you?", "Call on", the day chips, the
// time slots in the visitor's time and Addis Ababa time, name, WhatsApp number, email and budget, then the design's
// "You are booked." with the reference the API returns. A booking is a `diaspora_consultation` lead (with a `meetings`
// row) for the Diaspora desk: `timeZone` (IANA), `city`/`country`, `channel`, `budget` (USD keys), and the slot as an
// Addis Ababa `date` + `time`. The scheduling rules are in src/lib/site/diaspora-booking.ts.
//
// Hydration renders exactly the server's HTML: the design's default city (Washington DC) and the server's days. The
// visitor's own city (from the browser's time zone) and the browser's clock then come in through
// useSyncExternalStore, so there is no hydration mismatch; the booker is below the fold, and nothing around it moves.
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { CALL_CHANNELS, USD_BUDGETS } from '@/lib/capture-options';
import {
  bookingDays,
  bookingSlots,
  bookingSummary,
  browserTimeZone,
  DEFAULT_DAY,
  DEFAULT_SLOT,
  DEFAULT_ZONE,
  matchZone,
  whereFields,
  type BookingRules,
  type BookingZone,
} from '@/lib/site/diaspora-booking';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';

const CHANNELS = Object.entries(CALL_CHANNELS) as [keyof typeof CALL_CHANNELS, string][];
const BUDGETS = Object.entries(USD_BUDGETS) as [keyof typeof USD_BUDGETS, string][];
/** The design's error line (`err`): name and WhatsApp number are the fields it checks. */
const MISSING = 'Add your name and WhatsApp number so your advisor can confirm.';
const MINUTE = 60_000;

/** The browser's clock, to the minute (the day chips and today's past slots follow it). */
const subscribeMinute = (tick: () => void) => {
  const timer = setInterval(tick, 30_000);
  return () => clearInterval(timer);
};
const currentMinute = () => Math.floor(Date.now() / MINUTE);
const noSubscription = () => () => {};

type Done = { reference: string; summary: string };

export function Booker({
  zones,
  rules,
  serverMinute,
}: {
  zones: BookingZone[];
  rules: BookingRules;
  /** The server's clock when it rendered the page (minutes since the epoch): hydration renders its days. */
  serverMinute: number;
}) {
  const minute = useSyncExternalStore(subscribeMinute, currentMinute, () => serverMinute);
  const visitorZone = useSyncExternalStore(noSubscription, browserTimeZone, () => null);
  const now = minute * MINUTE;

  const [picked, setPicked] = useState<number | null>(null);
  const [dayIso, setDayIso] = useState<string | null>(null);
  const [slotIndex, setSlotIndex] = useState(Math.min(DEFAULT_SLOT, rules.slots.length - 1));
  const [channel, setChannel] = useState<keyof typeof CALL_CHANNELS>('whatsapp_video');
  const [budget, setBudget] = useState<keyof typeof USD_BUDGETS>('not_sure');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const zoneRef = useRef<HTMLSelectElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const detected = useMemo(() => matchZone(zones, visitorZone, now), [zones, visitorZone, now]);
  const zoneIndex = picked ?? detected ?? DEFAULT_ZONE;
  const zone = zones[zoneIndex] ?? zones[0]!;
  const days = useMemo(() => bookingDays(now, rules), [now, rules]);
  const chosenDay = dayIso ? days.findIndex((d) => d.iso === dayIso) : -1;
  const dayIndex = chosenDay >= 0 ? chosenDay : Math.min(DEFAULT_DAY, days.length - 1);
  const day = days[dayIndex];
  const slots = useMemo(() => (day ? bookingSlots(day, zone, rules, now) : []), [day, zone, rules, now]);
  const slot = slots[slotIndex];
  const summary = slot ? bookingSummary(slot, zone) : '';

  const okName = name.trim().length > 1;
  const okPhone = hasPhoneDigits(phone);
  const missing = tried && !(okName && okPhone);
  const error = missing ? MISSING : (serverError?.text ?? null);
  const bad = (field: string, ok = true) => (tried && !ok) || !!serverError?.fields[field];

  const pickDay = (i: number) => {
    const next = days[i];
    if (!next) return;
    setDayIso(next.iso);
    // Today's earlier slots can't be booked: keep the chosen time if it is still ahead, else the next one.
    const nextSlots = bookingSlots(next, zone, rules, now);
    const firstAhead = nextSlots.findIndex((s) => !s.past);
    if (nextSlots[slotIndex]?.past && firstAhead >= 0) setSlotIndex(firstAhead);
  };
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
    if (!day || !slot || slot.past) {
      setServerError({ fields: { time: 'Pick a time.' }, text: 'Pick a time.' });
      return;
    }
    busy.current = true;
    setSending(true);
    setServerError(null);
    const res = await submitCapture('diaspora_consultation', {
      fields: {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        ...whereFields(zone, picked !== null, visitorZone),
        channel,
        budget,
        date: day.iso,
        time: slot.addis,
      },
    });
    busy.current = false;
    setSending(false);
    if (res.ok) setDone({ reference: res.reference ?? '', summary });
    else if (res.errors) {
      const fields = res.errors;
      setServerError({ fields, text: Object.values(fields)[0] ?? captureErrorMessage(undefined) });
      if (fields.name) nameRef.current?.focus();
      else if (fields.phone) phoneRef.current?.focus();
    } else setServerError({ fields: {}, text: captureErrorMessage(res.error) });
  };

  const changeBooking = () => {
    setDone(null);
    // The confirmation's button is gone: continue from the booker's first field.
    requestAnimationFrame(() => zoneRef.current?.focus());
  };

  return (
    <div className="glowb" style={{ flex: '1 1 620px', minWidth: '0' }}>
      <div className="inner" style={{ padding: 'clamp(22px, 3vw, 34px)' }}>
        {!done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
              <label className="fld">
                Where are you?
                <select ref={zoneRef} value={zoneIndex} onChange={(e) => setPicked(Number(e.target.value) || 0)}>
                  {zones.map((z, i) => (
                    <option key={z.timeZone + z.city} value={i}>
                      {`${z.city} · ${z.label}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                Call on
                <select value={channel} onChange={(e) => setChannel(e.target.value as keyof typeof CALL_CHANNELS)}>
                  {CHANNELS.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="fld" id="book-day">
                Day
              </span>
              <div role="group" aria-labelledby="book-day" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {days.map((d, i) => (
                  <button
                    key={d.iso}
                    type="button"
                    className={i === dayIndex ? 'chipb on' : 'chipb'}
                    aria-pressed={i === dayIndex}
                    onClick={() => pickDay(i)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="fld" id="book-time">{`Time · ${zone.city} time`}</span>
              <div
                role="group"
                aria-labelledby="book-time"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '8px' }}
              >
                {slots.map((t, i) => (
                  <button
                    key={t.addis}
                    type="button"
                    className={`tslot${i === slotIndex ? ' on' : ''}${t.odd || t.past ? ' off' : ''}`}
                    aria-pressed={i === slotIndex}
                    disabled={t.past}
                    onClick={() => setSlotIndex(i)}
                  >
                    <b>{t.local}</b>
                    <span>{`${t.addis} Addis`}</span>
                  </button>
                ))}
              </div>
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
                  value={name}
                  onChange={edit(setName)}
                  placeholder="Your name"
                />
              </label>
              <label className="fld">
                WhatsApp number *
                <input
                  ref={phoneRef}
                  type="tel"
                  autoComplete="tel"
                  className={bad('phone', okPhone) ? 'bad' : undefined}
                  aria-invalid={bad('phone', okPhone) || undefined}
                  value={phone}
                  onChange={edit(setPhone)}
                  placeholder="+1 202 …"
                />
              </label>
              <label className="fld">
                Email
                <input
                  type="email"
                  autoComplete="email"
                  className={bad('email') ? 'bad' : undefined}
                  aria-invalid={bad('email') || undefined}
                  value={email}
                  onChange={edit(setEmail)}
                  placeholder="you@example.com"
                />
              </label>
              <label className="fld">
                Budget
                <select value={budget} onChange={(e) => setBudget(e.target.value as keyof typeof USD_BUDGETS)}>
                  {BUDGETS.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {error && (
              <span className="err" role="alert">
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
              <span className="mini">{summary}</span>
              <button
                type="button"
                className="btn btn-gold"
                onClick={() => void submit()}
                aria-busy={sending || undefined}
              >
                Book consultation
              </button>
            </div>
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
              gap: '16px',
              padding: '36px 8px',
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
            <h3 className="h3">You are booked.</h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '460px', fontSize: '16px', lineHeight: '1.7' }}>
              {`${done.summary}. A calendar invite and WhatsApp reminder are on their way. Reference `}
              <strong className="t-gold">{done.reference}</strong>.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={changeBooking}>
              Change booking
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
