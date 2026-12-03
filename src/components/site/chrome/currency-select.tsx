'use client';
/** @jsxImportSource @/lib/copy */
// The currency list (an addition at the owner's request, 12 Nov 2026; marked `data-qa-extra`): "ETB" and the
// currencies staff switched on in the CRM (Currencies & rates). It renders nothing until one is switched on, so the
// header is the design's until then. A plain list with no handler of its own: src/lib/currency-boot.ts listens for it
// on every page and loads the converter only when a currency other than birr is chosen.
// In the header it sits in the design's `.lang` pill, after the language switch, and leaves the header on phones with
// it (gs-web.css hides `.hdr-actions .lang` there); the phone menu has it too. The project page has no header: its
// top bar shows it on wide screens.
import { createContext, use, useSyncExternalStore, type ReactNode } from 'react';

const Offer = createContext<readonly string[]>([]);

/** The currencies the website offers (the layout reads them once for every page). */
export function CurrencyOffer({ codes, children }: { codes: readonly string[]; children: ReactNode }) {
  return <Offer value={codes}>{children}</Offer>;
}

const SELECT = {
  height: '36px',
  minWidth: '64px',
  border: '0',
  borderRadius: '999px',
  background: 'transparent',
  color: 'inherit',
  font: '700 13px Manrope, sans-serif',
  padding: '0 6px',
  cursor: 'pointer',
} as const;
// The list the browser opens is its own (light) surface in either theme.
const OPTION = { color: '#0A1028', background: '#fff' } as const;

const WIDE = '(min-width: 900px)';
const subscribeWide = (notify: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener('change', notify);
  return () => mq.removeEventListener('change', notify);
};

export function CurrencySelect({ wideOnly = false }: { wideOnly?: boolean }) {
  const codes = use(Offer);
  const wide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
  if (!codes.length || (wideOnly && !wide)) return null;
  return (
    <div className="lang" data-qa-extra="currency">
      <select data-cur="" aria-label="Show prices in" defaultValue="ETB" style={SELECT}>
        {['ETB', ...codes].map((code) => (
          <option key={code} value={code} style={OPTION}>
            {code}
          </option>
        ))}
      </select>
    </div>
  );
}
