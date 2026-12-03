'use client';
/** @jsxImportSource @/lib/copy */
// Home § 10: the payment-plan calculator (#plan, Main.dc.html `setPlan`/`setDown`/`setTerm`/`sendPlan`). Live down
// payment and monthly installment for the chosen home; "Send me this plan" creates a `plan_to_whatsapp` lead with
// the listing, down payment and term attached (routed to the project's team).
import { useRef, useState } from 'react';
import { track } from '@/lib/attribution/track';
import { submitCapture } from '@/lib/capture-client';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';

export type PlanHome = { id: string; label: string; priceEtb: number };

const etb = (n: number) => `ETB ${n.toLocaleString('en-US')}`;
const PHONE_ERROR = 'Enter a WhatsApp number so we can send your plan.';

export function PlanCalculator({ homes }: { homes: PlanHome[] }) {
  const [index, setIndex] = useState(0);
  const [down, setDown] = useState(30);
  const [term, setTerm] = useState(36);
  const [phone, setPhone] = useState('');
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  // The first change counts as using the calculator (a journey event, docs/lead-attribution.md §3.3).
  const used = useRef(false);
  const markUsed = (listingId: string | undefined) => {
    if (used.current) return;
    used.current = true;
    track('calculator_used', { l: listingId });
  };

  const home = homes[index] ?? homes[0];
  const price = home?.priceEtb ?? 0;
  const downAmt = Math.round((price * down) / 100);
  const monthly = Math.round((price - downAmt) / term);
  const phoneBad = tried && !hasPhoneDigits(phone);
  const error = phoneBad ? PHONE_ERROR : serverError;

  const send = async () => {
    if (busy) return;
    if (!hasPhoneDigits(phone)) {
      setTried(true);
      return;
    }
    if (!home) return;
    setBusy(true);
    setServerError(null);
    const res = await submitCapture('plan_to_whatsapp', {
      fields: { phone: phone.trim() },
      context: { listingId: home.id, downPercent: down, termMonths: term, currency: 'ETB' },
    });
    setBusy(false);
    if (res.ok) setSent(true);
    else setServerError(res.errors?.phone ? PHONE_ERROR : captureErrorMessage(res.error));
  };

  return (
    <div className="glowb" style={{ flex: '1 1 520px', minWidth: '0' }}>
      <div className="inner" style={{ padding: '30px', display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <label className="fld">
          Home
          <select
            value={index}
            onChange={(e) => {
              const i = Number(e.target.value) || 0;
              setIndex(i);
              markUsed(homes[i]?.id);
            }}
          >
            {homes.map((h, i) => (
              <option key={h.id} value={i}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
          <label className="fld">
            {`Down payment · ${down}%`}
            <input
              type="range"
              min="20"
              max="60"
              step="5"
              value={down}
              onChange={(e) => {
                setDown(Number(e.target.value));
                markUsed(home?.id);
              }}
            />
          </label>
          <label className="fld">
            {`Term · ${term} months`}
            <input
              type="range"
              min="12"
              max="60"
              step="6"
              value={term}
              onChange={(e) => {
                setTerm(Number(e.target.value));
                markUsed(home?.id);
              }}
            />
          </label>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
          <div className="out">
            <span className="mini">Down payment</span>
            <span className="disp" style={{ fontSize: '22px' }}>
              {etb(downAmt)}
            </span>
          </div>
          <div className="out" style={{ borderColor: 'var(--gold-line)' }}>
            <span className="mini">Monthly installment</span>
            <span className="disp t-gold" style={{ fontSize: '22px' }}>
              {etb(monthly)}
            </span>
          </div>
        </div>
        <span className="mini">Indicative only. Your advisor confirms the final schedule in writing.</span>
        {sent ? (
          <div className="okmsg" role="status">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12l5 5L20 7" />
            </svg>
            Plan sent. Your advisor will follow up on WhatsApp.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <label htmlFor="plan-wa" className="sr">
                WhatsApp number
              </label>
              <input
                id="plan-wa"
                className={error ? 'inp bad' : 'inp'}
                type="tel"
                autoComplete="tel"
                placeholder="WhatsApp number, e.g. +251 9…"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'plan-err' : undefined}
                style={{ flex: '1 1 220px' }}
              />
              <button type="button" className="btn btn-wa" onClick={() => void send()} aria-busy={busy || undefined}>
                Send me this plan
              </button>
            </div>
            {error && (
              <span id="plan-err" className="err" role="alert">
                {error}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
