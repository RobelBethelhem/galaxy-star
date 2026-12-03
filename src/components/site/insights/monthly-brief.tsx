'use client';
/** @jsxImportSource @/lib/copy */
// The monthly brief sign-up (Insights.dc.html `#subscribe` `.glowb`): email or WhatsApp, topics (the article
// categories; Market reports and Buyer guides ticked at first) and how often. Posts `monthly_brief` to
// /api/leads, which keeps one `subscribers` row per contact (a new subscriber also gets a nurture lead), and shows the
// design's confirmation. The design's confirmation names no reference, so none is shown.
// useMonthlyBrief() holds the form's logic, for the article reader's aside ("Get the monthly brief") too.
import { useRef, useState, type RefObject } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { BRIEF_FREQUENCIES, BRIEF_TOPICS } from '@/lib/capture-options';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';
import { briefDoneText, DEFAULT_BRIEF_TOPICS, type BriefFrequency, type BriefTopic } from '@/lib/site/insights-search';

/** The design's error line (also for the server's contact error). */
export const BRIEF_CONTACT_ERROR = 'Enter an email or WhatsApp number.';

const TOPICS = Object.entries(BRIEF_TOPICS) as [BriefTopic, string][];
const FREQUENCIES = Object.entries(BRIEF_FREQUENCIES) as [BriefFrequency, string][];

/**
 * The sign-up's state and submit. `inputRef`: the contact input, focused when the design's check fails;
 * `articleId`: the article the visitor signed up from (the subscriber's source).
 */
export function useMonthlyBrief({
  inputRef,
  articleId,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  articleId?: string;
}) {
  const [contact, setContactState] = useState('');
  const [topics, setTopics] = useState<BriefTopic[]>(DEFAULT_BRIEF_TOPICS);
  const [frequency, setFrequency] = useState<BriefFrequency>('monthly');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ contact: boolean; text: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = useRef(false);

  const valid = isReachable(contact);
  const contactOk = valid && !serverError?.contact;
  const error = tried && !valid ? BRIEF_CONTACT_ERROR : (serverError?.text ?? null);

  const send = async () => {
    if (busy.current) return;
    if (!valid) {
      setTried(true);
      setServerError(null);
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    const res = await submitCapture('monthly_brief', {
      fields: { contact: contact.trim(), topics, frequency },
      ...(articleId && { context: { articleId } }),
    });
    busy.current = false;
    if (res.ok) {
      setDone(briefDoneText(frequency, topics));
      return;
    }
    const fields = res.errors ?? {};
    setTried(true);
    setServerError({
      contact: !!fields.contact,
      text: fields.contact ? BRIEF_CONTACT_ERROR : (Object.values(fields)[0] ?? captureErrorMessage(res.error)),
    });
  };

  return {
    contact,
    setContact: (value: string) => {
      setContactState(value);
      setServerError(null);
    },
    topics,
    toggleTopic: (key: BriefTopic) =>
      setTopics((list) => TOPICS.map(([k]) => k).filter((k) => (k === key ? !list.includes(k) : list.includes(k)))),
    frequency,
    setFrequency,
    /** The input's error state (class `bad`). */
    bad: tried && !contactOk,
    error,
    /** The confirmation text once subscribed. */
    done,
    send,
  };
}

export function MonthlyBrief() {
  const inputRef = useRef<HTMLInputElement>(null);
  const b = useMonthlyBrief({ inputRef });
  return (
    <div className="glowb" style={{ flex: '1 1 520px', minWidth: '0' }}>
      <div className="inner" style={{ padding: 'clamp(22px, 3vw, 32px)' }}>
        {b.done === null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <label className="fld">
              Email or WhatsApp *
              <input
                ref={inputRef}
                type="text"
                autoComplete="email"
                className={b.bad ? 'bad' : undefined}
                value={b.contact}
                onChange={(e) => b.setContact(e.target.value)}
                placeholder="you@example.com or +251 9X XXX XXXX"
                aria-invalid={b.bad ? true : undefined}
                aria-describedby={b.error ? 'brief-err' : undefined}
              />
            </label>
            <div className="fld" role="group" aria-label="Topics">
              Topics
              <div className="tick-row" style={{ marginTop: '4px' }}>
                {TOPICS.map(([key, label]) => {
                  const on = b.topics.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      className={on ? 'tchip on' : 'tchip'}
                      onClick={() => b.toggleTopic(key)}
                      aria-pressed={on}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="seg2" role="group" aria-label="How often">
              {FREQUENCIES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={b.frequency === key ? 'on' : undefined}
                  onClick={() => b.setFrequency(key)}
                  aria-pressed={b.frequency === key}
                  style={{ flex: '1' }}
                >
                  {label}
                </button>
              ))}
            </div>
            {b.error && (
              <span id="brief-err" className="err" role="alert">
                {b.error}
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
              <span className="mini">Unsubscribe any time.</span>
              <button type="button" className="btn btn-gold" onClick={() => void b.send()}>
                Subscribe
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
            <h3 className="h3">You are subscribed.</h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '420px', lineHeight: '1.7' }}>
              {b.done}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
