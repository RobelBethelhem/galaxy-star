// The part of the visit capture that ships with every page (SiteRoot and the page islands import it), so it stays
// tiny: a queue for journey events and the loader of the capture itself (capture.ts), which starts on the visitor's
// first interaction or once the page has settled, and never competes with loading (docs/lead-attribution.md §3, §12).
import type { EventData, EventPayload, VisitorEventType } from './events';

type Shared = { q: EventPayload[]; f?: () => void; booted?: boolean; view?: string };
const shared = (): Shared => ((window as unknown as { __gs?: Shared }).__gs ??= { q: [] });

/** Inside a frame (the CRM's page editor previews the pages in one): not a visit, nothing is recorded. */
const framed = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** Records a journey event: queued here, sent by the capture on idle and when the page is hidden. Never throws. */
export function track(t: VisitorEventType, about: { l?: string; pr?: string; d?: EventData } = {}): void {
  try {
    if (framed()) return;
    const s = shared();
    const at = Date.now();
    const p = location.pathname;
    if (t === 'page_view') {
      // One view per page: React runs mount effects twice in development.
      const [lastPath, lastAt] = (s.view ?? '').split('\n');
      if (lastPath === p && at - Number(lastAt) < 1000) return;
      s.view = `${p}\n${at}`;
    }
    s.q.push({ t, at, p, ...about });
    s.f?.();
  } catch {
    // best effort
  }
}

/** WhatsApp buttons (the design's .btn-wa and .fab, wa.me links) and phone links, wherever they are on the page. */
function onClick(e: MouseEvent) {
  const a = (e.target as Element | null)?.closest?.('a,button');
  if (!a) return;
  const href = a.getAttribute('href') ?? '';
  const label = (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 80);
  if (href.startsWith('tel:')) track('phone_click', { d: { label } });
  else if (!/^share/i.test(label) && (a.matches('.btn-wa,.fab') || /wa\.me|whatsapp/i.test(`${href} ${label}`))) {
    track('whatsapp_click', { d: { label } });
  }
}

/** The first sign of a person on the page starts the capture at once. */
const INTERACTIONS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const;
/** Otherwise it starts this long after the load event, when the browser is idle: after the page has settled. */
const SETTLE_MS = 5000;

/**
 * Loads the capture on the visitor's first interaction, or once the page has loaded, settled and gone idle, so its
 * download and work never fall into the page's loading (nor into Lighthouse's measurement of it). Forms load it
 * themselves when needed (submitCapture). Idempotent (SiteRoot calls it on mount).
 */
export function bootCapture(): void {
  if (framed()) return;
  const s = shared();
  if (s.booted) return;
  s.booted = true;
  addEventListener('click', onClick, true);
  let started = false;
  const run = () => {
    if (started) return;
    started = true;
    for (const type of INTERACTIONS) removeEventListener(type, run, true);
    void import('./capture').then((m) => m.start()).catch(() => {});
  };
  for (const type of INTERACTIONS) addEventListener(type, run, { capture: true, passive: true });
  const later = () =>
    setTimeout(
      () => ('requestIdleCallback' in window ? requestIdleCallback(run, { timeout: 4000 }) : run()),
      SETTLE_MS,
    );
  if (document.readyState === 'complete') later();
  else addEventListener('load', later, { once: true });
}
