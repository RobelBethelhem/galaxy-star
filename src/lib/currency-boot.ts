// The visitor's display currency: the small part every page loads (src/lib/currency.ts explains the whole).
// It only listens for the header's currency list (`select[data-cur]`, src/components/site/chrome/currency-select.tsx)
// and remembers the choice in localStorage. The converter itself (./currency-runtime, with the rates it fetches) is a
// separate chunk, loaded when a currency other than birr is chosen, or was chosen on an earlier visit. A visitor who
// stays in birr loads nothing more and their pages are never touched.
// Not inside a frame: the CRM's page editor previews the real pages in one and reads their texts.

export const CURRENCY_KEY = 'gs-cur';
const BASE = 'ETB';

const framed = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** The currency chosen on this device ("USD"), or '' for birr. */
export function savedCurrency(): string {
  try {
    const v = localStorage.getItem(CURRENCY_KEY) ?? '';
    return /^[A-Z]{3}$/.test(v) && v !== BASE ? v : '';
  } catch {
    return '';
  }
}
function remember(code: string): void {
  try {
    if (code && code !== BASE) localStorage.setItem(CURRENCY_KEY, code);
    else localStorage.removeItem(CURRENCY_KEY);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

let loading: Promise<typeof import('./currency-runtime')> | null = null;
const show = (code: string) => {
  loading ??= import('./currency-runtime');
  void loading.then((m) => m.show(code)).catch(() => {});
};

type Booted = Window & { __gsCur?: boolean };

/** Mounted once by the site's root (every page, the project and article sheets included). */
export function bootCurrency(): void {
  if (framed()) return;
  const w = window as Booted;
  if (w.__gsCur) return;
  w.__gsCur = true;
  addEventListener(
    'change',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement) || !el.matches('select[data-cur]')) return;
      remember(el.value);
      // Back to birr with the converter never loaded: nothing to undo.
      if (el.value === BASE && !loading) return;
      show(el.value);
    },
    true,
  );
  // Chosen on an earlier visit: once the page has settled (hydration first, so React finds the HTML it rendered).
  if (savedCurrency()) {
    const start = () => show(savedCurrency() || BASE);
    if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1500 });
    else setTimeout(start, 200);
  }
}
