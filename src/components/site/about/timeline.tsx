'use client';
/** @jsxImportSource @/lib/copy */
// The milestones timeline (About.dc.html `.tl-rail` + `.tl-card`: `years`, `yr`): the year buttons on the rail (`done`
// up to the chosen year, `on` for it) and the chosen year's card (photo, title, text, its stats and its link). The
// years and their links come from site_settings `about.timeline`; each year's photo is server-rendered and passed in
// (`images`), and only the chosen one is in the DOM, as in the design. The rail follows the WAI-ARIA tabs pattern,
// like the Diaspora journey: the chosen year is the one in the tab order; the arrow keys, Home and End move between
// the years and choose them. The card stays one element (the design re-renders its content), so its `rise` entrance
// plays once.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { yearClass } from '@/lib/site/about';

/** A year as the island renders it (getAboutPage() `timeline`, its link already localised for the page). */
export type TimelineYear = {
  year: string;
  label: string;
  title: string;
  text: string;
  stats: { value: string; label: string }[];
  href: string;
  linkLabel: string;
};

const tabId = (i: number) => `tl-year-${i + 1}`;
const PANEL_ID = 'tl-card';

export function Timeline({ years, images, initial }: { years: TimelineYear[]; images: ReactNode[]; initial: number }) {
  const [chosen, setChosen] = useState(Math.min(Math.max(initial, 0), years.length - 1));
  const rail = useRef<HTMLDivElement>(null);
  const y = years[chosen] ?? years[0]!;

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const n = years.length;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (chosen + 1) % n
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (chosen - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    setChosen(next);
    rail.current?.querySelector<HTMLButtonElement>(`#${tabId(next)}`)?.focus();
  };

  return (
    <>
      <div ref={rail} className="tl-rail" role="tablist" aria-label="Company timeline">
        {years.map((x, i) => (
          <button
            key={tabId(i)}
            id={tabId(i)}
            type="button"
            role="tab"
            aria-selected={i === chosen}
            aria-controls={i === chosen ? PANEL_ID : undefined}
            tabIndex={i === chosen ? 0 : -1}
            className={yearClass(i, chosen)}
            onClick={() => setChosen(i)}
            onKeyDown={onKeyDown}
          >
            <span className="dt" aria-hidden="true" />
            {x.year}
            <small>{x.label}</small>
          </button>
        ))}
      </div>
      <div className="tl-card" role="tabpanel" id={PANEL_ID} aria-label={y.year}>
        <div className="ti">{images[chosen]}</div>
        <div className="tb">
          <span className="kicker">{y.year}</span>
          <h3
            className="disp"
            style={{ margin: '0', fontSize: 'clamp(22px, 2.4vw, 32px)', fontWeight: '400', lineHeight: '1.2' }}
          >
            {y.title}
          </h3>
          <p className="t-body" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
            {y.text}
          </p>
          {y.stats.length > 0 && (
            <div className="kbox" style={{ marginTop: '4px' }}>
              {y.stats.map((k) => (
                <div key={k.label + k.value}>
                  <b>{k.value}</b>
                  <span>{k.label}</span>
                </div>
              ))}
            </div>
          )}
          <ChromeLink className="lnk" href={y.href}>{`${y.linkLabel} →`}</ChromeLink>
        </div>
      </div>
    </>
  );
}
