'use client';
// Currencies & rates (an addition at the owner's request, 12 Nov 2026; no design: built from crm-ui.css's own classes):
// - "Today's rates": each currency with what one unit is worth in birr ("1 USD = ETB [164]"), when it was last saved
//   and by whom, and its "On the website" switch; "Add a currency"; "Save today's rates" sends what changed
//   (POST /api/crm/currencies), then the screen and the website show it.
// - "History": every day's rates, newest first.
// Roles without Properties & projects edit see the same screen read-only.
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CURRENCIES, rateLine, rateNumber, type CurrencyCode } from '@/lib/currency';
import type { RatesAnswer, RatesBody, RatesData } from '@/lib/crm/rates';

const ERR = {
  color: 'var(--k-FF9C9C)',
  fontSize: '12px',
  fontWeight: 700,
  textTransform: 'none',
  letterSpacing: 0,
} as const;
const NUM = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } as const;
const SR = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const;

type Draft = {
  /** Currency → the rate as typed. */
  rates: Partial<Record<CurrencyCode, string>>;
  /** Currency → on the website (only the ones switched here). */
  offered: Partial<Record<CurrencyCode, boolean>>;
  /** Currencies added here, not saved yet. */
  added: CurrencyCode[];
};
const EMPTY: Draft = { rates: {}, offered: {}, added: [] };

export function RatesView({ data }: { data: RatesData }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ro = !data.canEdit;

  const rows = [
    ...data.rows,
    ...draft.added
      .filter((code) => !data.rows.some((r) => r.code === code))
      .map((code) => ({
        code,
        name: CURRENCIES[code],
        offered: false,
        rate: null,
        day: null,
        today: false,
        when: 'new: type its rate, then save',
      })),
  ];
  const addable = data.addable.filter((a) => !draft.added.includes(a.code));
  const typed = (code: CurrencyCode, rate: number | null) =>
    draft.rates[code] ?? (rate === null ? '' : rateNumber(rate).replace(/,/g, ''));
  const offered = (code: CurrencyCode, saved: boolean) => draft.offered[code] ?? saved;
  const dirty = Object.keys(draft.rates).length > 0 || Object.keys(draft.offered).length > 0 || draft.added.length > 0;
  // A rate is "for today" once saved today; until then the button says what saving does.
  const stale = rows.filter((r) => r.rate !== null && !r.today);

  async function save() {
    if (ro || busy) return;
    const body: RatesBody = {};
    const problems: Record<string, string> = {};
    const rates: Record<string, number> = {};
    for (const r of rows) {
      const text = draft.rates[r.code];
      // A rate typed now; or, saving on a new day, the rate shown (it becomes today's too, so each day has its rate).
      const value = text !== undefined ? text : r.rate !== null && !r.today ? String(r.rate) : undefined;
      if (value === undefined) continue;
      const n = Number(value.replace(/,/g, '').trim());
      if (!value.trim() || !Number.isFinite(n) || n <= 0)
        problems[`rate:${r.code}`] = `Enter what 1 ${r.code} is worth in birr.`;
      else rates[r.code] = n;
    }
    if (Object.keys(rates).length) body.rates = rates;
    if (Object.keys(draft.offered).length) {
      body.offered = rows.filter((r) => offered(r.code, r.offered)).map((r) => r.code);
    }
    if (Object.keys(problems).length) {
      setErrors(problems);
      setStatus({ ok: false, text: Object.values(problems)[0]! });
      return;
    }
    setBusy(true);
    setErrors({});
    setStatus(null);
    let answer: RatesAnswer;
    try {
      const res = await fetch('/api/crm/currencies', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      answer = ((await res.json().catch(() => null)) as RatesAnswer | null) ?? {
        ok: false,
        error: 'http',
        message: 'Not saved: try again.',
      };
    } catch {
      answer = { ok: false, error: 'network', message: 'The server could not be reached: nothing was saved.' };
    }
    setBusy(false);
    setStatus({ ok: answer.ok, text: answer.message });
    if (!answer.ok) {
      setErrors(answer.errors ?? {});
      return;
    }
    setDraft(EMPTY);
    startTransition(() => router.refresh());
  }

  return (
    <main className="content">
      <section className="card" aria-labelledby="rt-h">
        <div className="ch">
          <h2 id="rt-h" className="ct">
            Today’s rates · {data.todayLabel}
          </h2>
          <span className="sub">What one unit of each currency is worth in birr today</span>
        </div>
        <p className="note2" style={{ margin: 0 }}>
          Prices are set and paid in birr. A visitor can choose to see them in a currency that is switched on here: the
          website converts with the latest rate you saved and marks the amounts “≈”. Save the rates each day; every
          day’s rate is kept below.
        </p>
        {rows.length ? (
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Currency</th>
                  <th scope="col">1 unit in birr</th>
                  <th scope="col">Last saved</th>
                  <th scope="col">On the website</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const on = offered(r.code, r.offered);
                  const error = errors[`rate:${r.code}`];
                  return (
                    <tr key={r.code} data-currency={r.code}>
                      <td>
                        <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <strong>{r.code}</strong>
                          <span className="sub">{r.name}</span>
                        </span>
                      </td>
                      <td>
                        <label style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700 }}>1 {r.code} = ETB</span>
                          <span style={SR}>Birr for 1 {r.code}</span>
                          <input
                            className="inp"
                            type="text"
                            inputMode="decimal"
                            style={{ width: '130px' }}
                            value={typed(r.code, r.rate)}
                            placeholder="e.g. 164"
                            readOnly={ro}
                            aria-invalid={error ? 'true' : undefined}
                            onChange={(e) =>
                              setDraft({ ...draft, rates: { ...draft.rates, [r.code]: e.currentTarget.value } })
                            }
                          />
                          {error && (
                            <span role="alert" style={ERR}>
                              {error}
                            </span>
                          )}
                        </label>
                      </td>
                      <td>
                        <span className={r.today ? 'p p-ok' : 'sub'}>{r.when}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={'sw2' + (on ? ' on' : '')}
                          aria-pressed={on ? 'true' : 'false'}
                          aria-label={`Show ${r.code} on the website`}
                          disabled={ro}
                          onClick={() => setDraft({ ...draft, offered: { ...draft.offered, [r.code]: !on } })}
                        ></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty2">
            No currency yet. Add one (for example USD), type what one unit is worth in birr, and save.
          </div>
        )}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {!ro && addable.length > 0 && (
            <label style={{ display: 'inline-flex' }}>
              <span style={SR}>Add a currency</span>
              <select
                className="sel"
                style={{ width: 'auto' }}
                value=""
                onChange={(e) => {
                  const code = e.currentTarget.value as CurrencyCode;
                  if (code)
                    setDraft({ ...draft, added: [...draft.added, code], offered: { ...draft.offered, [code]: true } });
                }}
              >
                <option value="">+ Add a currency…</option>
                {addable.map((a) => (
                  <option key={a.code} value={a.code}>
                    {`${a.code} · ${a.name}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!ro && (
            <button
              type="button"
              className="btn btn-gold"
              onClick={save}
              disabled={busy || (!dirty && !stale.length)}
              aria-busy={busy ? 'true' : undefined}
            >
              Save today’s rates
            </button>
          )}
          {!ro && dirty && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDraft(EMPTY);
                setErrors({});
                setStatus(null);
              }}
            >
              Discard
            </button>
          )}
          <span className="sub">
            {ro
              ? 'Your role can look at the rates but not change them.'
              : !dirty && stale.length
                ? `Not saved for today yet: “Save today’s rates” keeps ${stale.map((r) => rateLine({ code: r.code, rate: r.rate! })).join(', ')} for ${data.todayLabel}.`
                : dirty
                  ? 'Not saved yet.'
                  : rows.length
                    ? 'Saved for today.'
                    : ''}
          </span>
        </div>
        {status && (
          <span
            role={status.ok ? 'status' : 'alert'}
            data-qa="rates-status"
            style={{ fontSize: '13px', fontWeight: 800, color: status.ok ? 'var(--k-4BE39A)' : 'var(--k-FF9C9C)' }}
          >
            {status.text}
          </span>
        )}
      </section>

      <section className="card" aria-labelledby="rh-h">
        <div className="ch">
          <h2 id="rh-h" className="ct">
            History
          </h2>
          <span className="sub">Each day’s rates, newest first · the last 90 days</span>
        </div>
        {data.history.length ? (
          <div className="tw">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  {data.historyCodes.map((c) => (
                    <th key={c} scope="col" style={NUM}>
                      {`1 ${c} in birr`}
                    </th>
                  ))}
                  <th scope="col">Entered by</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((h) => (
                  <tr key={h.day}>
                    <td>
                      <strong>{h.label}</strong>
                      {h.day === data.today && <span className="sub"> · today</span>}
                    </td>
                    {data.historyCodes.map((c) => (
                      <td key={c} style={NUM}>
                        {h.rates[c] === undefined ? '—' : rateNumber(h.rates[c]!)}
                      </td>
                    ))}
                    <td className="sub">{h.by || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty2">No rates saved yet.</div>
        )}
      </section>
    </main>
  );
}
