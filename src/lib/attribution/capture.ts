// The visit capture (docs/lead-attribution.md §3.1–3.3), loaded on demand: by bootCapture() on the visitor's first
// interaction (else once the page has settled), or by submitCapture() when a form is sent first. Never part of the
// first-load JS.
//
// - Visitor: a random ID, `gs_vid`, in localStorage and a first-party cookie (13 months). No personal data.
// - Session (`gs_ses`): ends after 30 minutes without activity; a visit from another source or campaign, or a click on a
//   tracked link (/go/<code> sets the short-lived cookie `gs_go`), starts a new one.
// - Each session start is one touchpoint; journey events are queued by track() (track.ts). Both go to POST /api/t with
//   navigator.sendBeacon, on idle and when the page is hidden; a form takes the rest with it (forSubmission()).
// First-party only: nothing here talks to another site.
import { classify, signalsFromUrl } from './classify';
import type { EventPayload, TouchPayload, VisitPayload } from './events';
import { SESSION_TIMEOUT_MS, continuesSession, sessionKey, type StoredSession } from './session';

const VISITOR_KEY = 'gs_vid';
const SESSION_KEY = 'gs_ses';
const FIRST_KEY = 'gs_ft';
const GO_COOKIE = 'gs_go';
/** 13 months (396 days), in seconds. */
const VISITOR_MAX_AGE = 34_214_400;
/** Events per request (POST /api/t accepts up to 50). */
const BATCH = 50;
/** Events kept while the network is unavailable. */
const MAX_QUEUED = 200;
/** Events are batched: sent at most every few seconds, and at once when the page is hidden. */
const FLUSH_DELAY_MS = 3000;
const ID = /^[0-9a-f]{32}$/;

type Shared = { q: EventPayload[]; f?: () => void };
const shared = (): Shared => ((window as unknown as { __gs?: Shared }).__gs ??= { q: [] });

let started = false;
let visitorId = '';
let session: StoredSession;
let first: TouchPayload | null = null;
let unsent: TouchPayload[] = [];
const events: EventPayload[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function randomId(): string {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(16))) s += b.toString(16).padStart(2, '0');
  return s;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: the cookie (visitor) and this page view (session) still work
  }
}
function readJson<T>(key: string, valid: (v: unknown) => v is T): T | null {
  try {
    const v: unknown = JSON.parse(read(key) ?? 'null');
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}
function cookie(name: string): string | null {
  const m = new RegExp(`(?:^|; )${name}=([^;]*)`).exec(document.cookie);
  return m ? decodeURIComponent(m[1]!) : null;
}
function setCookie(name: string, value: string, maxAge: number) {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

const isTouch = (v: unknown): v is TouchPayload =>
  !!v && typeof v === 'object' && ID.test(String((v as TouchPayload).s)) && typeof (v as TouchPayload).at === 'number';
const isSession = (v: unknown): v is StoredSession =>
  !!v && typeof v === 'object' && ID.test(String((v as StoredSession).id)) && isTouch((v as StoredSession).touch);

/** document.referrer when it is another site. */
function externalReferrer(): string | undefined {
  try {
    const ref = document.referrer;
    return ref && new URL(ref).host !== location.host ? ref.slice(0, 512) : undefined;
  } catch {
    return undefined;
  }
}

function saveSession() {
  write(SESSION_KEY, JSON.stringify(session));
}

function startSession(at: number, touch: Omit<TouchPayload, 's' | 'at'>, key: string): StoredSession {
  const id = randomId();
  const s: StoredSession = { id, last: at, key, sent: false, touch: { s: id, at, ...touch } };
  unsent.push(s.touch);
  if (!first) {
    first = s.touch;
    write(FIRST_KEY, JSON.stringify(first));
  }
  return s;
}

/** Starts the capture for this page load. Idempotent. */
export function start(): void {
  if (started) return;
  started = true;
  // The visit began before the capture loaded: at its first queued event (the page view), if there is one.
  const now = Math.min(Date.now(), ...shared().q.map((e) => e.at));

  const known = read(VISITOR_KEY) ?? cookie(VISITOR_KEY);
  visitorId = known && ID.test(known) ? known : randomId();
  write(VISITOR_KEY, visitorId);
  setCookie(VISITOR_KEY, visitorId, VISITOR_MAX_AGE);
  first = readJson(FIRST_KEY, isTouch);

  // Arrived through /go/<code>: the redirect left the code in a short-lived cookie (src/server/attribution/go.ts).
  const go = cookie(GO_COOKIE);
  if (go !== null) setCookie(GO_COOKIE, '', 0);
  const ref = externalReferrer();
  // A page reached from one of our own pages carries no new source, whatever its URL or the in-app browser.
  const internal = !ref && document.referrer !== '';
  const key = internal
    ? ''
    : sessionKey(classify({ ...signalsFromUrl(location.search), referrer: ref, userAgent: navigator.userAgent }));

  const prev = readJson(SESSION_KEY, isSession);
  if (continuesSession(prev, key, now, !!go)) {
    session = { ...prev, last: now };
    if (!session.sent) unsent.push(session.touch);
  } else {
    const lp = (location.pathname + location.search).slice(0, 512);
    session = startSession(now, { lp, ...(ref && { ref }), ...(go && { go: go.slice(0, 48) }) }, key);
  }
  saveSession();

  shared().f = schedule;
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  flush(); // the page has settled: the touchpoint and the queued events go now
}

/** Moves track()'s queue here; an event after 30 minutes without activity starts a new (direct) session. */
function take() {
  const queued = shared().q.splice(0);
  if (!queued.length) return;
  for (const e of queued) {
    if (e.at - session.last > SESSION_TIMEOUT_MS) session = startSession(e.at, { lp: e.p.slice(0, 512) }, '');
    session.last = Math.max(session.last, e.at);
    if (events.length < MAX_QUEUED) events.push(e);
  }
  saveSession();
}

function schedule() {
  timer ??= setTimeout(() => {
    timer = undefined;
    if ('requestIdleCallback' in window) requestIdleCallback(flush, { timeout: 4000 });
    else flush();
  }, FLUSH_DELAY_MS);
}

function send(body: VisitPayload): boolean {
  const json = JSON.stringify(body);
  try {
    if (navigator.sendBeacon?.('/api/t', new Blob([json], { type: 'text/plain;charset=UTF-8' }))) return true;
  } catch {
    // fall through
  }
  try {
    void fetch('/api/t', { method: 'POST', body: json, keepalive: true, headers: { 'content-type': 'text/plain' } });
    return true;
  } catch {
    return false;
  }
}

function flush() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  take();
  if (!unsent.length && !events.length) return;
  const batch = events.slice(0, BATCH);
  const body: VisitPayload = { v: visitorId };
  if (unsent.length) body.tp = unsent;
  if (batch.length) body.ev = batch;
  if (!send(body)) return;
  if (unsent.includes(session.touch)) session.sent = true;
  unsent = [];
  events.splice(0, batch.length);
  saveSession();
  if (events.length) schedule();
}

/** What a form sends with itself (submitCapture): the visitor, its first and current touchpoints, the queued events. */
export function forSubmission(): VisitPayload {
  start();
  take();
  const tp = first && first.s !== session.touch.s ? [first, session.touch] : [session.touch];
  return { v: visitorId, tp, ev: events.slice(0, BATCH), cur: session.id };
}

/** The intake stored what forSubmission() returned: don't send it again. */
export function submitted(payload: VisitPayload): void {
  events.splice(0, payload.ev?.length ?? 0);
  const sentIds = new Set(payload.tp?.map((t) => t.s));
  unsent = unsent.filter((t) => !sentIds.has(t.s));
  if (sentIds.has(session.id)) session.sent = true;
  saveSession();
}
