'use client';
// Home & pages: the page editor. On the left the page itself, as the website serves it (a frame of the real page); on
// the right the page's parts (src/lib/site/page-layout.ts), each with its switch (hide or show), its texts in the
// editing language, and "Add a part". Clicking a part or a text in the preview opens it on the right.
// - The preview is the published page. What is typed shows in it at once (the texts are replaced in the frame's
//   document, a hidden part is greyed, an added part is drawn in its place with the website's own component); the
//   website itself changes with "Publish N changes", after which the preview loads the page again.
// - A part's fixed photos (PHOTO_SLOTS: the hero's, the walk-through's scenes, a page's cover…) are in its editor: a
//   pick from the media library or an upload; the preview shows the chosen photo at once. Photos that come from the
//   data (a home's, a project's, an article's) are named with the screen that manages them.
// - A part's texts are read from the page (what a visitor sees there, in order). A text of the website's wording is
//   published as a wording (src/lib/copy); a text that comes from the data (a home's name, a count) can be reworded
//   the same way, and says where it is really edited.
// - The frame is the same website on the same address, so nothing is added to the website's pages for this, and a
//   page opened in a frame records no visit (src/lib/attribution/track.ts).
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { TeamCards } from '@/components/site/about/team-cards';
import { AddedSection } from '@/components/site/page-parts';
import { COPY_LIMITS } from '@/lib/crm/page-text';
import type { ListItemView } from '@/lib/crm/lists';
import { NAME_PLACEHOLDER, personText } from '@/lib/crm/people';
import { CONTENT_LISTS, listsOf, pickText, type ContentList, type ListKey } from '@/lib/site/content-lists';
import { iconMarkup } from '@/lib/site/icons';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import {
  PHOTO_SOURCES,
  draftLayout,
  photoSlotsOf,
  type HeroCopy,
  type Lang,
  type PhotoSlot,
  type SlotPhoto,
  type WebsiteData,
} from '@/lib/crm/website';
import { COPY_ATTRIBUTES, copyKey, isWording } from '@/lib/copy/text';
import {
  ADDED_LIMITS,
  ADDED_TYPES,
  ADDED_TYPE_LABELS,
  COPY_FIELDS,
  COPY_FIELD_LABELS,
  EMPTY_COPY,
  FOOTER_PART,
  HEADER_PART,
  PAGES,
  type AddedPart,
  type AddedType,
  type LayoutPage,
  type PagePart,
} from '@/lib/site/page-layout';
import { ContactEditor, MediaPicker, PhotoSlotBox, SocialEditor, chooseFile } from './website-tools';
import { ListEditor } from './list-editor';
import { PeopleEditor } from './people-editor';
import { NoticeLine, send, useWebsite, type EditorPage } from './website-state';

/** The address the preview shows: the page itself, a published home, project or article for their pages. */
export function previewPath(page: EditorPage, lang: Lang, samples: WebsiteData['samples']): string | null {
  const path =
    page === 'home' || page === 'contact'
      ? '/'
      : page === 'property'
        ? samples.property && `/properties/${samples.property}`
        : page === 'project'
          ? samples.project && `/projects/${samples.project}`
          : page === 'article'
            ? samples.article && `/insights/${samples.article}`
            : `/${page}`;
  if (!path) return null;
  return lang === 'am' ? (path === '/' ? '/am' : `/am${path}`) : path;
}

/** The editor's marks in the preview's document (never on the website itself). */
const FRAME_CSS = `
[data-gs-part]{cursor:pointer}
[data-gs-hover]{outline:2px dashed rgba(217,174,95,.95)!important;outline-offset:-2px}
[data-gs-on]{outline:3px solid #D9AE5F!important;outline-offset:-3px}
[data-gs-hidden]{opacity:.28;filter:grayscale(1)}
[data-gs-slot]{display:contents}
[data-gs-slot][data-gs-hover]>*{outline:2px dashed rgba(217,174,95,.95);outline-offset:-2px}
[data-gs-slot][data-gs-on]>*{outline:3px solid #D9AE5F;outline-offset:-3px}
[data-gs-slot][data-gs-hidden]>*{opacity:.28;filter:grayscale(1)}
[data-gs-browse] [data-gs-part]{cursor:auto}
[data-gs-people]{display:contents}
[data-gs-own]>.tm{display:none!important}
[data-gs-hide]{display:none!important}
`;

type Target = { node: Text } | { el: Element; attr: string };
type Entry = { key: string; kind: 'text' | 'hint' | 'label' | 'image'; ours: boolean };
const KIND_LABEL: Record<Entry['kind'], string> = {
  text: 'Text',
  hint: 'Hint inside a field',
  label: 'Label read by screen readers',
  image: 'Image description',
};
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'SVG']);
/** Texts read from one part at most (a long list is cut: the rest is under "All texts of this page"). */
const MAX_TEXTS = 150;
const FIRST_TEXTS = 12;

const BOX: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  padding: '14px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
};
const NOTE: CSSProperties = { lineHeight: '1.5' };

/** Writes what the page should show into the frame's document (texts and attributes found there). */
function paint(targets: Map<string, Target[]>, display: (key: string) => string): void {
  for (const [key, list] of targets) {
    const text = display(key);
    for (const target of list) {
      if ('node' in target) {
        const raw = target.node.nodeValue ?? '';
        const next = /^\s*/.exec(raw)![0] + text + /\s*$/.exec(raw)![0];
        if (raw !== next && copyKey(raw) !== text) target.node.nodeValue = next;
      } else if (target.el.getAttribute(target.attr) !== text) target.el.setAttribute(target.attr, text);
    }
  }
}

/** A card group's items in a part of the frame's document: the page's own, without the editor's drawings of them. */
const listOriginals = (part: Element, def: ContentList): HTMLElement[] =>
  def.preview
    ? [...part.querySelectorAll<HTMLElement>(def.preview.items)].filter((el) => !el.hasAttribute('data-gs-clone'))
    : [];

/** Writes a text into an element: its own text, beside whatever else it holds (an icon, a mark). */
function setText(el: Element, text: string): void {
  const node = [...el.childNodes].find((n) => n.nodeType === 3 && (n.nodeValue ?? '').trim());
  if (node) {
    if (node.nodeValue !== text) node.nodeValue = text;
  } else if (!el.children.length) el.textContent = text;
  else el.insertBefore(el.ownerDocument.createTextNode(text), el.firstChild);
}

/**
 * Draws a card group as edited in the frame's document (src/lib/site/content-lists.ts `preview`): the page's own
 * items are hidden and a copy of one of them is drawn for each item of the draft (the item it was, else the first),
 * with the draft's texts, number, icon and photo. With no draft the page's own items show. The items are the
 * group's, not the part's shared texts (`data-gs-own`: the text scan passes them by).
 */
function paintList(
  part: Element,
  def: ContentList,
  draft: ListItemView[] | null,
  published: readonly ListItemView[],
  lang: Lang,
): void {
  const p = def.preview;
  if (!p) return;
  const originals = listOriginals(part, def);
  for (const el of originals) el.setAttribute('data-gs-own', '');
  part.querySelectorAll(`[data-gs-clone="${def.key}"]`).forEach((el) => el.remove());
  const last = originals.at(-1);
  if (!draft || !last) {
    for (const el of originals) el.removeAttribute('data-gs-hide');
    return;
  }
  for (const el of originals) el.setAttribute('data-gs-hide', '');
  const copyOf = (source: HTMLElement): HTMLElement => {
    const copy = source.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-gs-hide');
    copy.setAttribute('data-gs-clone', def.key);
    copy.setAttribute('data-gs-own', '');
    for (const el of [copy, ...copy.querySelectorAll<HTMLElement>('[id], .reveal')]) {
      el.removeAttribute('id');
      el.classList.remove('reveal');
    }
    return copy;
  };
  const drawn: HTMLElement[] = [];
  if (p.custom === 'ticker') {
    // The marquee repeats the names four times, a mark after each.
    const name = originals.find((el) => !el.classList.contains('s'));
    const mark = originals.find((el) => el.classList.contains('s'));
    if (!name) return;
    for (let copy = 0; copy < 4; copy++) {
      for (const item of draft) {
        const el = copyOf(name);
        el.textContent = pickText(item.values.name, lang);
        drawn.push(el);
        if (mark) drawn.push(copyOf(mark));
      }
    }
  } else {
    const required = new Set(def.fields.filter((f) => f.required).map((f) => f.key));
    draft.forEach((item, index) => {
      const copy = copyOf((item.from !== null && originals[item.from]) || originals[0]!);
      copy.setAttribute('data-gs-item', String(index));
      for (const [field, at] of Object.entries(p.fields ?? {})) {
        const text = pickText(item.values[field], lang);
        let el: Element | null = at ? copy.querySelector(at) : copy;
        if (!el && text && at) {
          // An element only some items have (a card's link): borrowed from an item that has one.
          const donor = originals.map((o) => o.querySelector(at)).find((x) => !!x);
          if (donor) el = copy.appendChild(donor.cloneNode(true) as Element);
        }
        if (!el) continue;
        if (!text && at && !required.has(field) && el !== copy) el.remove();
        else setText(el, text);
      }
      if (p.number) {
        const el = copy.querySelector(p.number.at);
        if (el) el.textContent = String(index + 1).padStart(p.number.pad, '0');
      }
      if (p.icon && typeof item.values.icon === 'string') {
        const svg = copy.querySelector(p.icon);
        if (svg) svg.innerHTML = iconMarkup(item.values.icon);
      }
      if (p.photo) {
        const img = copy.querySelector<HTMLImageElement>(p.photo);
        const photo = Object.values(item.photos).find((x) => !!x);
        const was = item.from !== null ? Object.values(published[item.from]?.photos ?? {}).find((x) => !!x) : null;
        // (A photo that is the published one keeps the page's own image.)
        if (img && photo && photo.id !== was?.id) {
          img.removeAttribute('srcset');
          img.setAttribute('src', photo.url);
          img.setAttribute('alt', photo.alt);
        }
      }
      drawn.push(copy);
    });
  }
  let after: Element = last;
  for (const el of drawn) {
    after.after(el);
    after = el;
  }
}

/**
 * Shows the photos chosen for a part's photo places in the frame's document. An image is matched to its place by the
 * published photo's address the first time (and marked), then follows what is chosen; back to its own when nothing is.
 */
function paintPhotos(
  root: Element,
  slots: readonly { key: PhotoSlot }[],
  published: Record<PhotoSlot, SlotPhoto | null>,
  chosen: Record<PhotoSlot, SlotPhoto | null>,
): void {
  for (const { key } of slots) {
    const was = published[key];
    let img = root.querySelector<HTMLImageElement>(`img[data-gs-photo="${key}"]`);
    if (!img && was) {
      const file = was.url.split('/').at(-1)!;
      img =
        [...root.querySelectorAll<HTMLImageElement>('img:not([data-gs-photo])')].find((el) => {
          const src = `${el.getAttribute('src') ?? ''} ${el.getAttribute('srcset') ?? ''}`;
          return (
            src.includes(encodeURIComponent(was.url)) || src.includes(was.url) || decodeURIComponent(src).includes(file)
          );
        }) ?? null;
      if (img) {
        img.setAttribute('data-gs-photo', key);
        img.dataset.gsSrc = img.getAttribute('src') ?? '';
        img.dataset.gsSrcset = img.getAttribute('srcset') ?? '';
      }
    }
    if (!img) continue;
    const now = chosen[key];
    if (now && now.id !== was?.id) {
      if (img.getAttribute('src') !== now.url) {
        img.removeAttribute('srcset');
        img.setAttribute('src', now.url);
      }
    } else if (img.dataset.gsSrc !== undefined && img.getAttribute('src') !== img.dataset.gsSrc) {
      img.setAttribute('src', img.dataset.gsSrc);
      if (img.dataset.gsSrcset) img.setAttribute('srcset', img.dataset.gsSrcset);
    }
  }
}

const newKey = () => {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `x-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

export function PageEditor() {
  const { s, set, edit } = useWebsite();
  const page: LayoutPage = s.page === 'contact' ? 'home' : s.page;
  const def = PAGES[page];
  const sheet = page === 'project' || page === 'article';
  const can = s.data.canEdit && !s.busy;
  const layout = draftLayout(s, page);
  const published = s.data.layouts[page];
  const path = previewPath(s.page, s.lang, s.data.samples);
  const store = s.data.pageText.store;

  // ── The rows: the page's parts in order, the added ones after their part ───────────────────────────────────────
  type Row = { key: string; label: string; own?: PagePart; added?: AddedPart; chrome?: true };
  const ownKeys = def.parts.map((p) => p.key);
  const addedRow = (a: AddedPart): Row => ({
    key: a.key,
    label: a.copy.en.title || `New ${ADDED_TYPE_LABELS[a.type].name.toLowerCase()} part`,
    added: a,
  });
  const allRows: Row[] = [
    ...(sheet ? [] : [{ key: HEADER_PART.key, label: HEADER_PART.label, own: HEADER_PART, chrome: true as const }]),
    ...def.parts.flatMap((p) => [
      { key: p.key, label: p.label, own: p } as Row,
      ...layout.added.filter((a) => a.after === p.key).map(addedRow),
    ]),
    ...layout.added.filter((a) => !ownKeys.includes(a.after)).map(addedRow),
    ...(sheet ? [] : [{ key: FOOTER_PART.key, label: FOOTER_PART.label, own: FOOTER_PART, chrome: true as const }]),
  ];
  // "Contact & social" is Home's contact part and the footer.
  const rows = s.page === 'contact' ? allRows.filter((r) => r.key === 'contact' || r.key === FOOTER_PART.key) : allRows;
  const selected = rows.find((r) => r.key === s.part) ?? null;

  // ── The preview frame ──────────────────────────────────────────────────────────────────────────────────────────
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ doc: Document; win: Window } | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [browse, setBrowse] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [found, setFound] = useState<Set<string>>(new Set());
  const [slots, setSlots] = useState<Map<string, HTMLElement>>(new Map());
  /** Where the people of About › Leadership are drawn in the preview (the page's own cards are hidden there). */
  const [peopleSlot, setPeopleSlot] = useState<HTMLElement | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [scanTick, setScanTick] = useState(0);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ type: AddedType; after: string } | null>(null);
  const [alt, setAlt] = useState('');
  const [uploading, setUploading] = useState(false);
  /** The added part whose photo is being chosen in the media library's panel. */
  const [choosing, setChoosing] = useState<string | null>(null);
  const els = useRef(new Map<string, Element>());
  const scans = useRef({
    targets: new Map<string, Target[]>(),
    nodeKey: new WeakMap<Node, string>(),
    attrKey: new WeakMap<Element, Record<string, string>>(),
  });
  const clicked = useRef<Node | null>(null);
  const fromPreview = useRef(false);
  const browsing = useRef(browse);
  const setRef = useRef(set);
  useEffect(() => {
    setRef.current = set;
  });
  const frameKey = `${path}|${s.previewAt}`;

  // A new page in the frame: forget the old document.
  const [shownKey, setShownKey] = useState(frameKey);
  if (shownKey !== frameKey) {
    setShownKey(frameKey);
    setReady(null);
    setEntries([]);
    setFound(new Set());
    setSlots(new Map());
    setPeopleSlot(null);
  }

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageWidth(el.clientWidth));
    ro.observe(el);
    setStageWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  /** The frame's page has loaded: wait until its own scripts have taken it over, then read it (once per page load). */
  const adopted = useRef<Document | null>(null);
  const onLoad = () => {
    const doc = frame.current?.contentDocument;
    const win = frame.current?.contentWindow;
    if (!doc || !win || adopted.current === doc || !doc.querySelector('.gs')) return;
    adopted.current = doc;
    let tries = 0;
    const wait = () => {
      const root = doc.querySelector('.gs');
      const live = !!root && Object.keys(root).some((k) => k.startsWith('__react'));
      if (live || tries++ > 40) {
        window.setTimeout(() => {
          if (frame.current?.contentDocument === doc && doc.querySelector('.gs')) setReady({ doc, win });
        }, 150);
      } else window.setTimeout(wait, 100);
    };
    wait();
  };
  // The frame is in the server's HTML, so its page can finish loading before this component takes over, and no load
  // event comes then: look at it once now, and again shortly (a page still loading sends its event to onLoad).
  useEffect(() => {
    const look = () => {
      if (frame.current?.contentDocument?.readyState === 'complete') onLoad();
    };
    look();
    const timer = window.setInterval(look, 500);
    return () => window.clearInterval(timer);
    // `onLoad` reads the frame through its ref: one check per page in the frame.
  }, [frameKey]);

  // The frame's document: the editor's marks, and what a click and the pointer do in it.
  useEffect(() => {
    if (!ready) return;
    const { doc } = ready;
    scans.current = { targets: new Map(), nodeKey: new WeakMap(), attrKey: new WeakMap() };
    const style = doc.createElement('style');
    style.textContent = FRAME_CSS;
    doc.head.appendChild(style);
    const keyOf = (target: EventTarget | null): string | null => {
      for (const [key, el] of els.current) if (el.contains(target as Node)) return key;
      return null;
    };
    let hovered: Element | null = null;
    const hover = (el: Element | null) => {
      if (hovered === el) return;
      hovered?.removeAttribute('data-gs-hover');
      hovered = el;
      if (!browsing.current) el?.setAttribute('data-gs-hover', '');
    };
    const onClick = (e: Event) => {
      const target = e.target as Element;
      if (browsing.current) {
        // "Use the page": everything works but links to another page (the preview stays on its page).
        const link = target.closest?.('a[href]');
        const href = link?.getAttribute('href') ?? '';
        if (link && !href.startsWith('#')) e.preventDefault();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const key = keyOf(target);
      if (!key) return;
      clicked.current = target;
      fromPreview.current = true;
      setRef.current({ part: key });
      setShowAll(false);
      setScanTick((n) => n + 1);
    };
    const onOver = (e: Event) => {
      const key = keyOf(e.target);
      hover(key ? (els.current.get(key) ?? null) : null);
    };
    const onLeave = () => hover(null);
    const onSubmit = (e: Event) => e.preventDefault();
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('mouseover', onOver, true);
    doc.addEventListener('submit', onSubmit, true);
    doc.documentElement.addEventListener('mouseleave', onLeave);
    return () => {
      try {
        doc.removeEventListener('click', onClick, true);
        doc.removeEventListener('mouseover', onOver, true);
        doc.removeEventListener('submit', onSubmit, true);
        doc.documentElement.removeEventListener('mouseleave', onLeave);
        style.remove();
      } catch {
        // The frame's page is gone.
      }
    };
  }, [ready]);

  useEffect(() => {
    browsing.current = browse;
    ready?.doc.documentElement.toggleAttribute('data-gs-browse', browse);
  }, [browse, ready]);

  // The parts' elements in the page, the added parts' places, and their marks (hidden, open).
  const layoutSignature = JSON.stringify([[...layout.hidden], layout.added]);
  useEffect(() => {
    if (!ready) return;
    const { doc } = ready;
    const id = requestAnimationFrame(() => {
      const root = (sheet && doc.querySelector('.gs .pv')) || doc.querySelector('.gs');
      if (!root) return;
      const find = (selector: string): Element | null => {
        try {
          return root.querySelector(`:scope > ${selector}`);
        } catch {
          return null;
        }
      };
      const map = new Map<string, Element>();
      if (!sheet) {
        for (const p of [HEADER_PART, FOOTER_PART]) {
          const el = find(p.selector);
          if (el) map.set(p.key, el);
        }
      }
      for (const p of def.parts) {
        const el = find(p.selector);
        if (el) map.set(p.key, el);
      }
      // Added parts: the published one as the page has it; a new or changed one drawn in its place.
      /** The published part's own element (the editor's drawing of it, in a slot, has the same id). */
      const onPage = (key: string): HTMLElement | null =>
        [...doc.querySelectorAll<HTMLElement>(`[id="${key}"]`)].find((el) => !el.closest('[data-gs-slot]')) ?? null;
      const was = new Map(published.added.map((a) => [a.key, a]));
      const nextSlots = new Map<string, HTMLElement>();
      const tail = new Map<string, Element>();
      const kept = new Set(layout.added.map((a) => a.key));
      for (const a of published.added) {
        const el = onPage(a.key);
        if (el && !kept.has(a.key)) el.style.display = 'none'; // removed in the draft
      }
      for (const a of layout.added) {
        const before = was.get(a.key);
        const real = onPage(a.key);
        const same =
          !!before && JSON.stringify({ ...before, photo: undefined }) === JSON.stringify({ ...a, photo: undefined });
        let slot = doc.querySelector<HTMLElement>(`[data-gs-slot="${a.key}"]`);
        if (same && real) {
          slot?.remove();
          real.style.display = '';
          map.set(a.key, real);
          tail.set(a.after, real);
          continue;
        }
        if (real) real.style.display = 'none';
        if (!slot) {
          slot = doc.createElement('div');
          slot.setAttribute('data-gs-slot', a.key);
        }
        // After its part (or the part before it that is on the page), after the added parts already placed there.
        let anchor: Element | null = tail.get(a.after) ?? map.get(a.after) ?? null;
        for (let i = ownKeys.indexOf(a.after) - 1; !anchor && i >= 0; i--) anchor = map.get(ownKeys[i]!) ?? null;
        if (anchor) {
          if (anchor.nextSibling !== slot) anchor.after(slot);
        } else if (!slot.isConnected) {
          const footer = map.get(FOOTER_PART.key);
          if (footer) footer.before(slot);
          else root.appendChild(slot);
        }
        tail.set(a.after, slot);
        map.set(a.key, slot);
        nextSlots.set(a.key, slot);
      }
      doc.querySelectorAll('[data-gs-slot]').forEach((el) => {
        if (!nextSlots.has(el.getAttribute('data-gs-slot')!)) el.remove();
      });
      els.current = map;
      // About › Leadership: the people's cards are drawn from the editor's list (the page's own are hidden), so a
      // person typed, added, removed or moved shows at once. Their texts are the people's, not the page's wording.
      const grid = page === 'about' ? (map.get('team')?.querySelector<HTMLElement>('.team') ?? null) : null;
      let cards: HTMLElement | null = null;
      if (grid) {
        grid.setAttribute('data-gs-own', '');
        cards = grid.querySelector<HTMLElement>(':scope > [data-gs-people]');
        if (!cards) {
          cards = doc.createElement('div');
          cards.setAttribute('data-gs-people', '');
          grid.appendChild(cards);
        }
      }
      setPeopleSlot((prev) => (prev === cards ? prev : cards));
      // The card groups' items are theirs (each group has its editor in its part), not the part's shared texts.
      for (const def of CONTENT_LISTS) {
        const part = def.page === page ? map.get(def.part) : null;
        if (part) for (const el of listOriginals(part, def)) el.setAttribute('data-gs-own', '');
      }
      const hiddenAdded = new Set(layout.added.filter((a) => !a.visible).map((a) => a.key));
      for (const [key, el] of map) {
        el.setAttribute('data-gs-part', key);
        el.toggleAttribute('data-gs-hidden', layout.hidden.has(key) || hiddenAdded.has(key));
        el.toggleAttribute('data-gs-on', key === s.part);
      }
      setFound((prev) =>
        prev.size === map.size && [...map.keys()].every((k) => prev.has(k)) ? prev : new Set(map.keys()),
      );
      setSlots((prev) =>
        prev.size === nextSlots.size && [...nextSlots].every(([k, el]) => prev.get(k) === el) ? prev : nextSlots,
      );
      // The layout is read through its signature: the marks follow the draft, not every render.
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, page, layoutSignature, s.part]);

  /** The design's text behind what the page shows: a published wording leads back to its text. */
  const reverse = useMemo(() => {
    const map = new Map<string, string>();
    for (const [key, wording] of Object.entries(store.en ?? {})) map.set(copyKey(wording), key);
    if (s.lang === 'am') for (const [key, wording] of Object.entries(store.am ?? {})) map.set(copyKey(wording), key);
    return map;
  }, [store, s.lang]);
  const ours = useMemo(
    () => new Set(s.data.pageText.pages.flatMap((p) => p.groups.flatMap((g) => g.texts.map((x) => x.text)))),
    [s.data.pageText.pages],
  );

  // The open part: its texts as the page shows them, in order; the preview goes to it.
  useEffect(() => {
    // On the next frame: after the parts’ elements were found (the effect above), and never during a render.
    const id = requestAnimationFrame(() => {
      if (!ready || !s.part) {
        setEntries([]);
        return;
      }
      const el = els.current.get(s.part);
      if (!el) {
        setEntries([]);
        return;
      }
      const { doc, win } = ready;
      const { targets, nodeKey, attrKey } = scans.current;
      const list: Entry[] = [];
      const seen = new Set<string>();
      const add = (key: string, kind: Entry['kind'], target: Target) => {
        const known = targets.get(key) ?? [];
        const has = known.some((t) =>
          'node' in t && 'node' in target
            ? t.node === target.node
            : 'el' in t && 'el' in target && t.el === target.el && t.attr === target.attr,
        );
        if (!has) targets.set(key, [...known, target]);
        if (seen.has(key) || list.length >= MAX_TEXTS) return;
        seen.add(key);
        list.push({ key, kind, ours: ours.has(key) });
      };
      const walker = doc.createTreeWalker(el, 5 /* elements and texts */, {
        acceptNode: (node) =>
          node.nodeType === 1 &&
          (SKIPPED.has((node as Element).tagName) || (node as Element).hasAttribute('data-gs-own'))
            ? 2 /* reject, with its children: code, and what has its own editor (the people's cards) */
            : 1,
      });
      let hit: string | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 3) {
          const raw = node.nodeValue ?? '';
          let key = nodeKey.get(node);
          if (!key) {
            if (!isWording(raw)) continue;
            key = reverse.get(copyKey(raw)) ?? copyKey(raw);
            if (key.length > COPY_LIMITS.text) continue;
            nodeKey.set(node, key);
          }
          add(key, 'text', { node: node as Text });
          if (!hit && clicked.current && (clicked.current === node.parentNode || clicked.current.contains(node)))
            hit = key;
        } else {
          const element = node as Element;
          for (const attr of COPY_ATTRIBUTES) {
            const raw = element.getAttribute(attr);
            if (raw === null) continue;
            const keys = attrKey.get(element) ?? {};
            let key = keys[attr];
            if (!key) {
              if (!isWording(raw)) continue;
              key = reverse.get(copyKey(raw)) ?? copyKey(raw);
              if (key.length > COPY_LIMITS.text) continue;
              attrKey.set(element, { ...keys, [attr]: key });
            }
            add(key, attr === 'placeholder' ? 'hint' : attr === 'alt' ? 'image' : 'label', { el: element, attr });
            if (!hit && clicked.current === element) hit = key;
          }
        }
      }
      setEntries(list);
      // A photo clicked in the preview: its place in the part's editor takes the focus.
      const photo =
        clicked.current?.nodeType === 1
          ? ((clicked.current as Element).closest('[data-gs-photo]') ??
            (clicked.current as Element).querySelector(':scope > [data-gs-photo]'))
          : null;
      // A person's card clicked in the preview: the person's card in the editor.
      const at = clicked.current?.nodeType === 1 ? (clicked.current as Element) : clicked.current?.parentElement;
      const card = at?.closest('[data-gs-people] > article') ?? null;
      // A card of a card group clicked in the preview: its card in the group's editor.
      const drawn = at?.closest<HTMLElement>('[data-gs-clone][data-gs-item]') ?? null;
      let listItem: string | null = drawn
        ? `list:${drawn.getAttribute('data-gs-clone')}:${drawn.getAttribute('data-gs-item')}`
        : null;
      if (!listItem && at && el) {
        for (const def of listsOf(page, s.part)) {
          if (def.preview?.custom) continue;
          const index = listOriginals(el, def).findIndex((x) => x === at || x.contains(at));
          if (index >= 0) listItem = `list:${def.key}:${index}`;
        }
      }
      if (card) setFocusKey(`person:${[...card.parentElement!.children].indexOf(card)}`);
      else if (listItem) setFocusKey(listItem);
      else if (photo) setFocusKey(`photo:${photo.getAttribute('data-gs-photo')}`);
      else if (hit) {
        const index = list.findIndex((x) => x.key === hit);
        if (index >= FIRST_TEXTS || (index >= 0 && !list[index]!.ours)) setShowAll(true);
        setFocusKey(hit);
      }
      clicked.current = null;
      if (fromPreview.current) fromPreview.current = false;
      else {
        // Opened from the list: bring the part into view (under the website's fixed header).
        // Scrolled inside the frame only: scrollIntoView would move the CRM's own page too.
        const top = (
          el.hasAttribute('data-gs-slot') && el.firstElementChild ? el.firstElementChild : el
        ).getBoundingClientRect().top;
        if (sheet) doc.querySelector('.gs .pv')?.scrollBy(0, top - 70);
        else win.scrollBy(0, top - 90);
      }
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, s.part, scanTick, slots]);

  /** What the page shows for a text: what is typed, else the published wording, else the text itself. */
  const display = (key: string): string => {
    const typed = s.texts[key]?.[s.lang];
    const value = typed !== undefined ? typed.trim() : (store[s.lang]?.[key] ?? '');
    if (value) return value;
    if (s.lang === 'am') return (s.texts[key]?.en?.trim() ?? store.en?.[key]) || key;
    return key;
  };
  // What is typed shows in the preview at once.
  useEffect(() => {
    if (!ready) return;
    paint(scans.current.targets, display);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, s.texts, s.lang, entries]);

  // A card group as edited shows in the preview at once (and in the editing language).
  useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => {
      for (const def of CONTENT_LISTS) {
        const part = def.page === page ? els.current.get(def.part) : null;
        const key = def.key as ListKey;
        if (part) paintList(part, def, s.lists[key] ?? null, s.data.lists[key] ?? [], s.lang);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [ready, found, page, s.lists, s.data.lists, s.lang]);

  // A photo chosen for a part shows in the preview at once.
  useEffect(() => {
    if (!ready) return;
    for (const [key, el] of els.current) paintPhotos(el, photoSlotsOf(page, key), s.data.photos, s.photos);
  }, [ready, found, page, s.data.photos, s.photos]);

  // A text clicked in the preview: its field takes the cursor.
  useEffect(() => {
    if (!focusKey) return;
    const field = [...(panel.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].find(
      (el) => el.dataset.key === focusKey,
    );
    if (field) {
      const list = panel.current;
      if (list) {
        list.scrollTop += field.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 3;
      }
      field.focus({ preventScroll: true });
      setFocusKey(null);
    }
  }, [focusKey, entries, showAll]);

  // The open part's row comes to the top of the list (the list scrolls, not the screen).
  useEffect(() => {
    const list = panel.current;
    if (!list || !s.part) return;
    const row = [...list.querySelectorAll<HTMLElement>('[data-part]')].find((el) => el.dataset.part === s.part);
    if (row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - 2;
  }, [s.part]);

  // ── Changes ────────────────────────────────────────────────────────────────────────────────────────────────────
  const open = (key: string | null) => {
    set({ part: key });
    setShowAll(false);
    setAdding(null);
  };
  const toggleHidden = (key: string) =>
    edit((st) => ({
      hidden: { ...st.hidden, [page]: { ...st.hidden[page], [key]: !draftLayout(st, page).hidden.has(key) } },
    }));
  const setAdded = (change: (list: AddedPart[]) => AddedPart[]) =>
    edit((st) => ({ added: { ...st.added, [page]: change(draftLayout(st, page).added) } }));
  const patchAdded = (key: string, patch: Partial<AddedPart>) =>
    setAdded((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  const type = (key: string, value: string) =>
    edit((st) => ({ texts: { ...st.texts, [key]: { ...st.texts[key], [st.lang]: value } } }));
  const setHero = (k: keyof HeroCopy) => (e: { target: { value: string } }) =>
    edit((st) => ({ hero: { ...st.hero, [st.lang]: { ...st.hero[st.lang], [k]: e.target.value } } }));

  const addPart = () => {
    if (!adding) return;
    const key = newKey();
    setAdded((list) => [
      ...list,
      {
        key,
        type: adding.type,
        after: adding.after,
        copy: { en: { ...EMPTY_COPY }, am: { ...EMPTY_COPY } },
        href: '',
        image: null,
        visible: true,
      },
    ]);
    setAdding(null);
    set({ part: key });
  };

  const photos: SlotPhoto[] = [...s.uploaded, ...s.data.library.filter((m) => !s.uploaded.some((u) => u.id === m.id))];
  const photoOf = (id: string | null) => photos.find((m) => m.id === id) ?? null;
  const upload = (key: string) => {
    const text = alt.trim();
    if (!text) {
      set({ notice: { at: 'added', tone: 'err', text: 'Describe the photo first (for people who can’t see it).' } });
      return;
    }
    chooseFile('image/jpeg,image/webp,.jpg,.jpeg,.webp', async (file) => {
      if (file.size > PHOTO_MAX_BYTES) {
        set({ notice: { at: 'added', tone: 'err', text: 'This photo is over 40 MB: upload a smaller one.' } });
        return;
      }
      setUploading(true);
      const form = new FormData();
      form.append('file', file);
      form.append('alt', text);
      const r = await send('/api/crm/website/photos', form);
      setUploading(false);
      if (!r.ok || !r.photo) {
        set({ notice: { at: 'added', tone: 'err', text: r.message ?? 'Not uploaded: try again.' } });
        return;
      }
      const photo = r.photo;
      set((st) => ({
        uploaded: [photo, ...st.uploaded],
        notice: { at: 'added', tone: 'ok', text: 'Photo uploaded.' },
      }));
      patchAdded(key, { image: photo.id });
      setAlt('');
    });
  };

  // ── The preview's size ─────────────────────────────────────────────────────────────────────────────────────────
  const width = s.device === 'phone' ? 390 : 1280;
  const scale = stageWidth ? Math.min(1, stageWidth / width) : 1;
  const STAGE_HEIGHT = 'max(480px, calc(100vh - 250px))';

  // ── The open part's editor ─────────────────────────────────────────────────────────────────────────────────────
  const textField = (entry: Entry) => {
    const { key } = entry;
    const typed = s.texts[key]?.[s.lang];
    const publishedWording = store[s.lang]?.[key] ?? '';
    const value = typed ?? (publishedWording || (s.lang === 'en' ? key : ''));
    const changed = typed !== undefined && typed.trim() !== (publishedWording || (s.lang === 'en' ? key : ''));
    const props = {
      className: 'inp',
      value,
      lang: s.lang,
      maxLength: COPY_LIMITS.wording,
      disabled: !can,
      'data-key': key,
      placeholder: s.lang === 'am' ? (store.en?.[key] ?? key) : key,
      onChange: (e: { target: { value: string } }) => type(key, e.target.value),
    };
    return (
      <label className="lbl" key={key} aria-label={`${KIND_LABEL[entry.kind]}: ${key.slice(0, 80)}`}>
        {(entry.kind !== 'text' || changed || publishedWording) && (
          <span>
            {entry.kind !== 'text' && KIND_LABEL[entry.kind]}
            {changed && (
              <span style={{ color: 'var(--k-F7C25A)', fontWeight: 800 }}>
                {entry.kind !== 'text' && ' · '}changed, not yet published
              </span>
            )}
            {!changed && publishedWording && (
              <span style={{ color: 'var(--k-4BE39A)', fontWeight: 800 }}>
                {entry.kind !== 'text' && ' · '}reworded
              </span>
            )}
          </span>
        )}
        {key.length > 60 || value.length > 60 ? (
          <textarea {...props} rows={3}></textarea>
        ) : (
          <input type="text" {...props} />
        )}
        {(changed || publishedWording) && value.trim() !== key && (
          <span className="sub" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600, ...NOTE }}>
            Original: {key}
          </span>
        )}
      </label>
    );
  };

  const wording = entries.filter((x) => x.ours);
  const data = entries.filter((x) => !x.ours);
  const texts = () => {
    if (!ready) return <span className="sub">Loading the page…</span>;
    if (!selected || !found.has(selected.key)) return null;
    const first = showAll ? wording : wording.slice(0, FIRST_TEXTS);
    return (
      <>
        {wording.length === 0 && data.length === 0 && <span className="sub">This part has no text.</span>}
        {wording.length > 0 && (
          <strong className="sub" style={{ letterSpacing: '.04em' }}>
            Texts of this part · {s.lang === 'am' ? 'Amharic' : 'English'}
          </strong>
        )}
        {first.map(textField)}
        {!showAll && (wording.length > FIRST_TEXTS || data.length > 0) && (
          <button type="button" className="btn btn-ghost" onClick={() => setShowAll(true)}>
            {wording.length > FIRST_TEXTS
              ? `Show all ${wording.length + data.length} texts of this part`
              : `Show ${data.length} more ${data.length === 1 ? 'text' : 'texts'} (from your data)`}
          </button>
        )}
        {showAll && data.length > 0 && (
          <>
            <span className="sub" style={NOTE}>
              The texts below come from your data (a home, a project, an article, the menu, a number). Change them in
              their own screen. Rewording one here replaces only these exact words on the website.
            </span>
            {data.map(textField)}
          </>
        )}
        {s.lang === 'am' && wording.length > 0 && (
          <span className="sub" style={NOTE}>
            An empty Amharic field shows the English text on the Amharic page.
          </span>
        )}
      </>
    );
  };

  /** A part's photos: its fixed photo places, and where its other photos are managed. */
  const photosOf = (key: string) => {
    const chrome = key.startsWith('@');
    const slots = chrome ? [] : photoSlotsOf(page, key);
    const sources = PHOTO_SOURCES[chrome ? key : `${page}.${key}`] ?? [];
    if (!slots.length && !sources.length) return null;
    return (
      <>
        {slots.length > 0 && (
          <>
            <strong className="sub" style={{ letterSpacing: '.04em' }}>
              {slots.length === 1 ? 'Photo of this part' : `Photos of this part (${slots.length})`}
            </strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '10px' }}>
              {slots.map((x) => (
                <PhotoSlotBox slot={x.key} label={x.label} key={x.key} />
              ))}
            </div>
            <span className="sub" style={NOTE}>
              Choose a photo from the media library, or type what the new photo shows and upload it (JPG or WebP, at
              least 1600 px wide). The preview shows it at once; the website after you publish.
            </span>
          </>
        )}
        {sources.length > 0 && (
          <span className="sub" style={NOTE} data-qa="photo-sources">
            {slots.length > 0
              ? 'The other photos in this part come from your data: '
              : 'The photos in this part come from your data: '}
            {sources.map((x, i) => (
              <span key={x.where + x.what}>
                {i > 0 && '; '}
                {i > 0 ? x.what.charAt(0).toLowerCase() + x.what.slice(1) : x.what} in{' '}
                <a href={x.href} style={{ fontWeight: 800 }}>
                  {x.where}
                </a>
              </span>
            ))}
            .
          </span>
        )}
      </>
    );
  };

  const heroFields = () => {
    const h = s.hero[s.lang];
    const field = (k: keyof HeroCopy, label: string, long = false) => (
      <label className="lbl">
        {label}
        {long ? (
          <textarea className="inp" value={h[k]} onChange={setHero(k)} disabled={!can}></textarea>
        ) : (
          <input className="inp" type="text" value={h[k]} onChange={setHero(k)} disabled={!can} />
        )}
      </label>
    );
    return (
      <>
        {field('kicker', 'Kicker')}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr)', gap: '8px' }}>
          {field('head', 'Headline')}
          {field('accent', 'Gold accent word')}
        </div>
        {field('body', 'Supporting text', true)}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
          {field('cta1', 'Button 1')}
          {field('cta2', 'Button 2')}
          {field('cta3', 'Button 3')}
        </div>
        <span className="sub" style={NOTE}>
          The hero’s words show in the preview after you publish.
        </span>
      </>
    );
  };

  const addedFields = (a: AddedPart) => {
    const copy = a.copy[s.lang];
    const setCopy = (f: keyof typeof copy) => (e: { target: { value: string } }) =>
      patchAdded(a.key, { copy: { ...a.copy, [s.lang]: { ...copy, [f]: e.target.value } } });
    const photo = photoOf(a.image);
    return (
      <>
        <span className="sub" style={NOTE}>
          {ADDED_TYPE_LABELS[a.type].name} · {ADDED_TYPE_LABELS[a.type].note}.
          {!published.added.some((p) => p.key === a.key) && ' Not on the website until you publish.'}
        </span>
        <label className="lbl">
          Where on the page
          <select
            className="sel"
            value={a.after}
            onChange={(e) => patchAdded(a.key, { after: e.target.value })}
            disabled={!can}
          >
            {def.parts.map((p) => (
              <option value={p.key} key={p.key}>
                After “{p.label}”
              </option>
            ))}
          </select>
        </label>
        {COPY_FIELDS.map((f) => (
          <label className="lbl" key={f}>
            {COPY_FIELD_LABELS[f]} · {s.lang === 'am' ? 'Amharic' : 'English'}
            {f === 'text' ? (
              <textarea
                className="inp"
                rows={4}
                value={copy[f]}
                maxLength={ADDED_LIMITS[f]}
                lang={s.lang}
                placeholder={s.lang === 'am' ? a.copy.en[f] : ''}
                onChange={setCopy(f)}
                disabled={!can}
              ></textarea>
            ) : (
              <input
                className="inp"
                type="text"
                value={copy[f]}
                maxLength={ADDED_LIMITS[f]}
                lang={s.lang}
                placeholder={s.lang === 'am' ? a.copy.en[f] : ''}
                onChange={setCopy(f)}
                disabled={!can}
              />
            )}
          </label>
        ))}
        <label className="lbl">
          The button opens
          <input
            className="inp"
            type="text"
            list="gs-part-links"
            value={a.href}
            maxLength={ADDED_LIMITS.href}
            placeholder="/properties, #contact or https://…"
            onChange={(e) => patchAdded(a.key, { href: e.target.value })}
            disabled={!can}
          />
        </label>
        <datalist id="gs-part-links">
          {['/properties', '/projects', '/diaspora', '/insights', '/about', '/#contact'].map((href) => (
            <option value={href} key={href} />
          ))}
        </datalist>
        {a.type === 'photo' && (
          <>
            <label className="lbl">
              Photo (from the media library)
              <select
                className="sel"
                value={a.image ?? ''}
                onChange={(e) => patchAdded(a.key, { image: e.target.value || null })}
                disabled={!can}
              >
                <option value="">Choose a photo…</option>
                {photos.map((m) => (
                  <option value={m.id} key={m.id}>
                    {(m.alt || m.url.split('/').at(-1) || m.id).slice(0, 80)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => setChoosing(a.key)}
              disabled={!can}
            >
              Browse photos
            </button>
            {choosing === a.key && (
              <MediaPicker
                photos={photos}
                current={a.image}
                onClose={() => setChoosing(null)}
                onPick={(m) => {
                  patchAdded(a.key, { image: m.id });
                  setChoosing(null);
                }}
              />
            )}
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element -- a small look at the chosen file
              <img
                src={photo.url}
                alt={photo.alt}
                style={{ width: '100%', aspectRatio: '16 / 6', objectFit: 'cover', borderRadius: '10px' }}
              />
            )}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label className="lbl" style={{ flex: '1 1 180px' }}>
                Or upload one: describe it first
                <input
                  className="inp"
                  type="text"
                  value={alt}
                  maxLength={200}
                  onChange={(e) => setAlt(e.target.value)}
                  disabled={!can}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => upload(a.key)}
                disabled={!can || uploading}
                aria-busy={uploading || undefined}
              >
                {uploading ? 'Uploading…' : 'Upload photo…'}
              </button>
            </div>
          </>
        )}
        <NoticeLine at="added" />
        <button
          type="button"
          className="btn btn-ghost"
          style={{ color: 'var(--k-FF9C9C)', alignSelf: 'flex-start' }}
          onClick={() => {
            setAdded((list) => list.filter((x) => x.key !== a.key));
            set({ part: null });
          }}
          disabled={!can}
        >
          Remove this part
        </button>
      </>
    );
  };

  const status = (row: Row): string => {
    if (row.added) {
      const isNew = !published.added.some((p) => p.key === row.key);
      return `Added part · ${ADDED_TYPE_LABELS[row.added.type].name}${isNew ? ' · not published yet' : ''}${row.added.visible ? '' : ' · hidden'}`;
    }
    if (row.own?.fixed) return row.chrome ? 'On every page' : 'Always shown';
    const hiddenNow = layout.hidden.has(row.key);
    const hiddenLive = published.hidden.includes(row.key);
    if (hiddenNow) return hiddenLive ? 'Hidden on the website' : 'Will be hidden when you publish';
    return hiddenLive ? 'Will show when you publish' : 'Shown';
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', alignItems: 'flex-start' }}>
      {/* ── Left: the page ── */}
      <section className="card" style={{ flex: '3 1 520px', minWidth: 0 }} aria-labelledby="pe-pv">
        <div
          style={{
            display: 'flex',
            gap: '10px',
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 id="pe-pv" className="ct">
              {s.page === 'contact' ? 'Contact & social' : def.label} · preview
            </h2>
            <span className="sub">
              {browse
                ? 'The page works as for a visitor. Switch back to pick a part.'
                : 'Click a part of the page, or a text, to edit it on the right.'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <div className="seg" role="group" aria-label="What a click does in the preview">
              <button type="button" className={browse ? '' : 'on'} onClick={() => setBrowse(false)}>
                Pick to edit
              </button>
              <button type="button" className={browse ? 'on' : ''} onClick={() => setBrowse(true)}>
                Use the page
              </button>
            </div>
            <div className="seg" role="group" aria-label="Preview size">
              <button
                type="button"
                className={s.device === 'desktop' ? 'on' : ''}
                onClick={() => set({ device: 'desktop' })}
              >
                Computer
              </button>
              <button
                type="button"
                className={s.device === 'phone' ? 'on' : ''}
                onClick={() => set({ device: 'phone' })}
              >
                Phone
              </button>
            </div>
          </div>
        </div>
        <div
          ref={stage}
          style={{
            position: 'relative',
            height: STAGE_HEIGHT,
            borderRadius: '12px',
            overflow: 'hidden',
            background: 'var(--k-050816)',
            border: '1px solid var(--k-1C2850)',
          }}
        >
          {path ? (
            <iframe
              key={frameKey}
              ref={frame}
              src={path}
              title={`Preview of ${def.label}`}
              onLoad={onLoad}
              style={{
                position: 'absolute',
                top: 0,
                left: s.device === 'phone' ? `max(0px, calc(50% - ${(width * scale) / 2}px))` : 0,
                width: `${width}px`,
                height: `calc(100% / ${scale})`,
                border: 0,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                background: '#050816',
              }}
            />
          ) : (
            <span
              className="sub"
              style={{
                position: 'absolute',
                inset: 0,
                display: 'grid',
                placeItems: 'center',
                padding: '24px',
                textAlign: 'center',
              }}
            >
              Nothing is published yet to show this page with. Publish one first, then come back.
            </span>
          )}
          {path && !ready && (
            <span
              className="sub"
              role="status"
              style={{
                position: 'absolute',
                left: '12px',
                bottom: '10px',
                padding: '4px 10px',
                borderRadius: '999px',
                background: 'var(--k-0E1631)',
              }}
            >
              Loading the page…
            </span>
          )}
        </div>
        {def.sample && path && (
          <span className="sub" style={NOTE}>
            Shown with one {def.sample === 'property' ? 'home' : def.sample}: every{' '}
            {def.sample === 'property' ? 'home' : def.sample}’s page has the same parts and wording.
          </span>
        )}
      </section>

      {/* ── Right: the page's parts ── */}
      <section className="card" style={{ flex: '2 1 360px', minWidth: 0 }} aria-labelledby="pe-parts">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h2 id="pe-parts" className="ct">
            {s.page === 'contact' ? 'Contact details' : 'Parts of this page'}
          </h2>
          <span className="sub">
            {s.page === 'contact'
              ? 'The phone numbers, address and social accounts the whole website shows'
              : `${def.note} · open a part to change its words · the switch hides it`}
          </span>
        </div>
        {s.page === 'contact' && (
          <>
            <div style={BOX}>
              <strong style={{ fontSize: '13px' }}>Phone, WhatsApp, address, hours</strong>
              <ContactEditor />
            </div>
            <div style={BOX}>
              <strong style={{ fontSize: '13px' }}>Social accounts (the footer’s icons)</strong>
              <SocialEditor />
            </div>
          </>
        )}
        <div
          ref={panel}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            maxHeight: s.page === 'contact' ? undefined : STAGE_HEIGHT,
            overflowY: 'auto',
            paddingRight: '2px',
          }}
        >
          {rows.map((row, i) => {
            const isOpen = row.key === s.part;
            const isHidden = row.added ? !row.added.visible : layout.hidden.has(row.key);
            const canHide = !!row.added || (!!row.own && !row.own.fixed);
            return (
              <div key={row.key} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div
                  className={`sec${isOpen ? ' on' : ''}${isHidden ? ' hidden' : ''}`}
                  style={{ animation: 'none' }}
                  data-part={row.key}
                >
                  <span
                    className="grip"
                    aria-hidden="true"
                    style={{ cursor: 'default', fontSize: '11px', fontWeight: 800 }}
                  >
                    {i + 1}
                  </span>
                  <button
                    type="button"
                    className="secbtn"
                    onClick={() => open(isOpen ? null : row.key)}
                    aria-expanded={isOpen}
                  >
                    <strong style={{ fontSize: '13px' }}>{row.label}</strong>
                    <span className="sub">{status(row)}</span>
                  </button>
                  <span className={row.added ? 'srcb col' : ''}>{row.added ? 'Added' : ''}</span>
                  <span className="lang2" />
                  {canHide ? (
                    <button
                      type="button"
                      className={`tog${isHidden ? '' : ' on'}`}
                      onClick={() =>
                        row.added ? patchAdded(row.key, { visible: !row.added.visible }) : toggleHidden(row.key)
                      }
                      aria-label={`${isHidden ? 'Show' : 'Hide'} ${row.label}`}
                      aria-pressed={!isHidden}
                      disabled={!can}
                    ></button>
                  ) : (
                    <span style={{ width: '40px' }} />
                  )}
                </div>
                {isOpen && (
                  <div style={BOX} data-qa="part-editor">
                    {row.key === HEADER_PART.key && (
                      <span className="sub" style={NOTE}>
                        The menu’s links, columns and photo are edited in{' '}
                        <a href="/admin/company" style={{ fontWeight: 800 }}>
                          Menu, about &amp; careers
                        </a>
                        . The words below are the header’s own.
                      </span>
                    )}
                    {row.added && addedFields(row.added)}
                    {!row.added && page === 'home' && row.key === 'hero' && heroFields()}
                    {!row.added && page === 'about' && row.key === 'team' && <PeopleEditor />}
                    {!row.added &&
                      listsOf(page, row.key).map((def, _i, all) => (
                        <ListEditor def={def} collapsible={all.length > 1} key={def.key} />
                      ))}
                    {!row.added && photosOf(row.key)}
                    {!row.added && !found.has(row.key) && ready && (
                      <span className="sub" style={NOTE}>
                        {published.hidden.includes(row.key)
                          ? 'This part is hidden on the website, so the preview does not have it. Switch it on and publish to see and edit it.'
                          : 'This part is not on the page right now (it has nothing to show).'}
                      </span>
                    )}
                    {!row.added && texts()}
                    {!row.added && ready && found.has(row.key) && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ alignSelf: 'flex-start' }}
                        onClick={() => setScanTick((n) => n + 1)}
                      >
                        Read this part’s texts again
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {s.page !== 'contact' && def.canAdd && (
          <div style={BOX} data-qa="add-part">
            {!adding ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() =>
                  setAdding({ type: 'text', after: selected?.own && !selected.chrome ? selected.key : ownKeys.at(-1)! })
                }
                disabled={!can || layout.added.length >= ADDED_LIMITS.perPage}
              >
                + Add a part
              </button>
            ) : (
              <>
                <strong style={{ fontSize: '13px' }}>Add a part to this page</strong>
                <div className="seg" role="group" aria-label="Kind of part">
                  {ADDED_TYPES.map((t) => (
                    <button
                      type="button"
                      className={adding.type === t ? 'on' : ''}
                      onClick={() => setAdding({ ...adding, type: t })}
                      key={t}
                    >
                      {ADDED_TYPE_LABELS[t].name}
                    </button>
                  ))}
                </div>
                <span className="sub" style={NOTE}>
                  {ADDED_TYPE_LABELS[adding.type].note}. It uses the website’s own style, in both themes.
                </span>
                <label className="lbl">
                  Where on the page
                  <select
                    className="sel"
                    value={adding.after}
                    onChange={(e) => setAdding({ ...adding, after: e.target.value })}
                  >
                    {def.parts.map((p) => (
                      <option value={p.key} key={p.key}>
                        After “{p.label}”
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-gold" onClick={addPart}>
                    Add it
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setAdding(null)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
            {layout.added.length >= ADDED_LIMITS.perPage && (
              <span className="sub">A page can have {ADDED_LIMITS.perPage} added parts at most.</span>
            )}
          </div>
        )}
        {s.page !== 'contact' && !def.canAdd && (
          <span className="sub" style={NOTE}>
            This page opens as a full-screen sheet with a fixed layout: its words can be changed, parts cannot be added.
          </span>
        )}
        {!s.data.canEdit && <span className="sub">Your role can look at the pages but not change them.</span>}
      </section>

      {/* The people of About › Leadership as edited, drawn in the preview with the website's own component. */}
      {peopleSlot &&
        createPortal(
          <TeamCards
            people={(s.people ?? s.data.people).map((p) => ({
              role: personText(p.role, s.lang),
              name: p.name.trim() || NAME_PLACEHOLDER,
              responsibility: personText(p.text, s.lang),
              photo: p.photo,
            }))}
            preview
          />,
          peopleSlot,
          'people',
        )}
      {/* The added parts not yet on the website, drawn in the preview with the website's own component. */}
      {[...slots].map(([key, el]) => {
        const a = layout.added.find((x) => x.key === key);
        if (!a) return null;
        const photo =
          photoOf(a.image) ?? published.added.find((p) => p.key === key && p.image === a.image)?.photo ?? null;
        return createPortal(
          <AddedSection
            part={{
              ...a,
              photo: photo ? { url: photo.url, alt: photo.alt, width: photo.width, height: photo.height } : null,
            }}
            locale={s.lang}
            preview
          />,
          el,
          key,
        );
      })}
    </div>
  );
}
