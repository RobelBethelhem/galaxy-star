'use client';
/** @jsxImportSource @/lib/copy */
// The launch-list form (Projects.dc.html `#launch` `.glowb`): name, WhatsApp or email, the areas and home types the
// visitor likes. Creates a `launch_list` lead (marketing nurture) through POST /api/leads and shows the design's
// confirmation with the reference it returns.
import { useRef, useState } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { HOME_TYPES } from '@/lib/capture-options';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';

/** "Areas you like" (Projects.dc.html `lAreaOpts`), sent as area names. */
const AREAS = ['Bole', 'CMC', 'Summit', 'Sarbet', 'Ayat', 'Lebu'];
const TYPES = Object.entries(HOME_TYPES) as [keyof typeof HOME_TYPES, string][];
const LAUNCH_ERROR = 'Add your name and a WhatsApp number or email.';

function Ticks<K extends string>({
  label,
  options,
  value,
  onToggle,
}: {
  label: string;
  options: [K, string][];
  value: K[];
  onToggle: (key: K) => void;
}) {
  return (
    <div className="fld" role="group" aria-label={label}>
      {label}
      <div className="tick-row" style={{ marginTop: '4px' }}>
        {options.map(([key, text]) => {
          const on = value.includes(key);
          return (
            <button
              key={key}
              type="button"
              className={on ? 'tchip on' : 'tchip'}
              onClick={() => onToggle(key)}
              aria-pressed={on}
            >
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const toggle = <K,>(list: K[], key: K, order: K[]): K[] =>
  order.filter((k) => (k === key ? !list.includes(k) : list.includes(k)));

export function LaunchList() {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [areas, setAreas] = useState<string[]>([]);
  const [homeTypes, setHomeTypes] = useState<(keyof typeof HOME_TYPES)[]>([]);
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<{ reference: string; areas: string[] } | null>(null);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);

  const nameValid = name.trim().length > 1;
  const contactValid = isReachable(contact);
  const nameOk = nameValid && !serverError?.fields.name;
  const contactOk = contactValid && !serverError?.fields.contact;
  const error = tried && !(nameValid && contactValid) ? LAUNCH_ERROR : (serverError?.text ?? null);

  const send = async () => {
    if (busy.current) return;
    if (!(nameValid && contactValid)) {
      setTried(true);
      setServerError(null);
      (nameValid ? contactRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    const res = await submitCapture('launch_list', {
      fields: {
        name: name.trim(),
        contact: contact.trim(),
        ...(areas.length && { areas }),
        ...(homeTypes.length && { homeTypes }),
      },
    });
    busy.current = false;
    if (res.ok) {
      setDone({ reference: res.reference ?? '', areas });
      return;
    }
    const fields = res.errors ?? {};
    setTried(true);
    setServerError({
      fields,
      text: fields.name || fields.contact ? LAUNCH_ERROR : (Object.values(fields)[0] ?? captureErrorMessage(res.error)),
    });
  };

  return (
    <div className="glowb" style={{ flex: '1 1 520px', minWidth: '0' }}>
      <div className="inner" style={{ padding: 'clamp(22px, 3vw, 32px)' }}>
        {done === null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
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
                  aria-describedby={error ? 'launch-err' : undefined}
                />
              </label>
              <label className="fld">
                WhatsApp or email *
                <input
                  ref={contactRef}
                  type="text"
                  autoComplete="tel"
                  className={tried && !contactOk ? 'bad' : undefined}
                  value={contact}
                  onChange={(e) => {
                    setContact(e.target.value);
                    setServerError(null);
                  }}
                  placeholder="+251 9X XXX XXXX"
                  aria-invalid={tried && !contactOk ? true : undefined}
                  aria-describedby={error ? 'launch-err' : undefined}
                />
              </label>
            </div>
            <Ticks
              label="Areas you like"
              options={AREAS.map((a) => [a, a])}
              value={areas}
              onToggle={(a) => setAreas((list) => toggle(list, a, AREAS))}
            />
            <Ticks
              label="Home types"
              options={TYPES}
              value={homeTypes}
              onToggle={(t) =>
                setHomeTypes((list) =>
                  toggle(
                    list,
                    t,
                    TYPES.map(([k]) => k),
                  ),
                )
              }
            />
            {error && (
              <span id="launch-err" className="err" role="alert">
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
              <span className="mini">We only message you about launches. Stop any time.</span>
              <button type="button" className="btn btn-gold" onClick={() => void send()}>
                Join the launch list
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
            <h3 className="h3">You are on the launch list.</h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '440px', lineHeight: '1.7' }}>
              {`We will message you before the next launch${done.areas.length ? ` in ${done.areas.join(', ')}` : ''}. Reference `}
              <strong className="t-gold">{done.reference}</strong>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
