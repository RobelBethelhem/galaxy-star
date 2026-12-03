'use client';
/** @jsxImportSource @/lib/copy */
// "The buying journey" (Diaspora.dc.html `#journey`): the progress track, the six step tabs and the chosen step's
// panel ("Step 2 of 6", what happens, "You receive"). The steps come from the page's `journey` section; the
// "Documents you may need" panel next to the step is server-rendered and passed in as `documents`. The tabs follow the
// WAI-ARIA pattern, like the project page's: the chosen tab is the one in the tab order, and the arrow keys, Home and
// End move between the steps and choose them.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/** A step of the page's `journey` section (getDiasporaPage()). */
export type JourneyStep = { title: string; text: string; receive: string[] };

const tabId = (i: number) => `journey-step-${i + 1}`;
const PANEL_ID = 'journey-panel';

export function JourneySteps({ steps, documents }: { steps: JourneyStep[]; documents: ReactNode }) {
  const [step, setStep] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const cur = steps[step] ?? steps[0]!;

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = steps.length - 1;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (step + 1) % steps.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (step - 1 + steps.length) % steps.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    setStep(next);
    strip.current?.querySelector<HTMLButtonElement>(`#${tabId(next)}`)?.focus();
  };

  return (
    <>
      <div className="track" aria-hidden="true">
        <div className="bar" style={{ width: `${Math.round(((step + 1) / steps.length) * 100)}%` }} />
      </div>
      <div
        ref={strip}
        role="tablist"
        aria-label="Buying journey steps"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}
      >
        {steps.map((s, i) => (
          <button
            key={tabId(i)}
            id={tabId(i)}
            type="button"
            role="tab"
            aria-selected={i === step}
            aria-controls={i === step ? PANEL_ID : undefined}
            tabIndex={i === step ? 0 : -1}
            className={`step${i === step ? ' on' : i < step ? ' done' : ''}`}
            onClick={() => setStep(i)}
            onKeyDown={onKeyDown}
          >
            <span className="num">{i + 1}</span>
            <strong style={{ fontSize: '15px' }}>{s.title}</strong>
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px' }}>
        <div
          className="panel detail"
          role="tabpanel"
          id={PANEL_ID}
          aria-labelledby={tabId(step)}
          style={{ flex: '3 1 520px', minWidth: '0' }}
        >
          <span className="kicker">{`Step ${step + 1} of ${steps.length}`}</span>
          <h3 className="h3" style={{ fontSize: '26px' }}>
            {cur.title}
          </h3>
          <p className="t-ink2" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
            {cur.text}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span className="fld">You receive</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {cur.receive.map((g) => (
                <span key={g} className="getp">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                  {g}
                </span>
              ))}
            </div>
          </div>
        </div>
        {documents}
      </div>
    </>
  );
}
