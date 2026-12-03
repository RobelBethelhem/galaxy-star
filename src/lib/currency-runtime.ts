// The visitor's display currency: the converter (a chunk of its own, loaded by ./currency-boot only for a visitor who
// chose a currency other than birr). The pages are static and in birr; this rewrites the amounts in the page
// (src/lib/currency.ts `convertText`: "ETB 21.4M" → "≈ USD 130K") and keeps doing so as the page changes (filters,
// dialogs, a unit picked, another page opened), with the rate staff saved (GET /api/rates).
// How it stays out of React's way: only the text of existing text nodes is changed, never the nodes themselves, and
// only after hydration. React re-renders by comparing its own values, so a text it does not change keeps its
// conversion, and one it does change arrives in birr again and is converted here (the observer).
// Left in birr: form controls (the price filters are birr amounts) and the page's <title>.
import {
  BASE_CURRENCY,
  convertPin,
  convertText,
  dayText,
  isCurrency,
  rateLine,
  type Rate,
  type RatesAnswer,
} from './currency';
import { CURRENCY_KEY } from './currency-boot';

const SKIP = 'script,style,noscript,template,textarea,select,option,[contenteditable]';
const PIN = '.ppin';

let current: Rate | null = null;
let rates: Promise<Rate[]> | null = null;
let observer: MutationObserver | null = null;
/** The birr text of each node we rewrote, and what we wrote (to tell our own writes from the page's). */
const original = new WeakMap<Text, string>();
const written = new WeakMap<Text, string>();

const fetchRates = (): Promise<Rate[]> =>
  (rates ??= fetch('/api/rates', { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? (r.json() as Promise<RatesAnswer>) : { rates: [] }))
    .then((j) => (Array.isArray(j.rates) ? j.rates : []))
    .catch(() => {
      rates = null;
      return [];
    }));

function convertNode(node: Text): void {
  if (!current) return;
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  // A text the page (React) wrote since our last write is birr again.
  const birr = written.get(node) === node.data ? (original.get(node) ?? node.data) : node.data;
  const next = parent.closest(PIN) ? convertPin(birr, current.rate) : convertText(birr, current.code, current.rate);
  if (next === birr) {
    original.delete(node);
    written.delete(node);
    return;
  }
  original.set(node, birr);
  written.set(node, next);
  if (node.data !== next) node.data = next;
}

function restoreNode(node: Text): void {
  const birr = original.get(node);
  if (birr !== undefined && written.get(node) === node.data) node.data = birr;
  original.delete(node);
  written.delete(node);
}

function eachText(root: Node, fn: (node: Text) => void): void {
  if (root.nodeType === Node.TEXT_NODE) return fn(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) fn(n as Text);
}

/** The currency lists show the choice, with the rate behind it. */
function syncSelects(): void {
  const code = current?.code ?? BASE_CURRENCY;
  const title = current
    ? `${rateLine(current)} · the rate of ${dayText(current.day)}. Prices are set and paid in birr; amounts marked ≈ are converted.`
    : '';
  for (const el of document.querySelectorAll<HTMLSelectElement>('select[data-cur]')) {
    if (el.value !== code && [...el.options].some((o) => o.value === code)) el.value = code;
    if (el.title !== title) el.title = title;
  }
}

function watch(): void {
  if (observer) return;
  observer = new MutationObserver((records) => {
    let lists = false;
    for (const r of records) {
      if (r.type === 'characterData') {
        const node = r.target as Text;
        if (written.get(node) !== node.data) convertNode(node);
      } else {
        for (const added of r.addedNodes) {
          eachText(added, convertNode);
          if (added.nodeType === Node.ELEMENT_NODE) lists = true;
        }
      }
    }
    // Another page's header (client-side navigation) starts in birr again.
    if (lists) syncSelects();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
}

function forget(): void {
  try {
    localStorage.removeItem(CURRENCY_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** Shows the page in `code` (birr puts every amount back). Called by ./currency-boot. */
export async function show(code: string): Promise<void> {
  let next: Rate | null = null;
  if (code !== BASE_CURRENCY && isCurrency(code)) {
    next = (await fetchRates()).find((r) => r.code === code) ?? null;
    // No longer offered (staff switched it off): back to birr, and not asked for again.
    if (!next) forget();
  }
  if (current) eachText(document.body, restoreNode);
  current = next;
  if (current) {
    eachText(document.body, convertNode);
    watch();
  } else {
    observer?.disconnect();
    observer = null;
  }
  syncSelects();
}
