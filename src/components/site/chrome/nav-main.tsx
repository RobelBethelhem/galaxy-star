'use client';
/** @jsxImportSource @/lib/copy */
// `nav.nav-main` (Main.dc.html: `<nav class="{{navCls}}" aria-label="Main" onMouseLeave="{{navOpen}}">`).
// The mega panels open on hover and keyboard focus through gs-web.css (`.nv:hover>.mega`, `.nv:focus-within>.mega`).
// This island adds what the CSS cannot (HANDOFF §6, §12):
// - a click inside a panel closes it: `nav-main shut` until the pointer leaves the nav (the design's navGo/navOpen)
// - Escape closes the open panel and returns focus to its trigger
// - ArrowDown/ArrowUp on a trigger open its panel and focus the first/last link; inside a panel they move between
//   links (wrapping), Home/End jump to the first/last; ArrowLeft/ArrowRight move between the top-level items
// The menu markup itself is server-rendered and passed in as children, unchanged.
import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { focusWhenVisible } from './focus';
import { isNavShut, setNavShut, useNavShut } from './stores';

/** Top-level items: dropdown triggers and plain links (also the Amharic nav's links). */
const TOP_ITEMS = ':scope > .nav > .nv > .nv-t, :scope > .nav > a';

type ItemRef = { current: Element | null };

/** `escaped` remembers the item closed with Escape: focus can stay on its trigger without reopening it. */
function applyShut(escaped: ItemRef, on: boolean, item: Element | null = null) {
  escaped.current = on ? item : null;
  // Synchronous, so a panel link can be focused right after (a hidden panel's links are not focusable).
  if (isNavShut() !== on) flushSync(() => setNavShut(on));
}

export function NavMain({ children }: { children: ReactNode }) {
  const shut = useNavShut();
  const ref = useRef<HTMLElement>(null);
  const escaped = useRef<Element | null>(null);
  const setShut = (on: boolean, item: Element | null = null) => applyShut(escaped, on, item);

  // A page reached through a panel link starts with its panels open to hover again: the click shut them on the
  // previous page, whose nav is gone, and this page's nav never had the pointer leave it (the design reloaded).
  useEffect(() => {
    if (isNavShut()) setNavShut(false);
  }, []);

  // Escape also dismisses a panel that is open only because the pointer is over it (focus elsewhere).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const item = ref.current?.querySelector('.nv:hover');
      if (item) applyShut(escaped, true, item);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    const item = target.closest('.nv');
    const trigger = item?.querySelector<HTMLElement>(':scope > .nv-t') ?? null;
    const inPanel = !!target.closest('.mega');
    const links = item ? Array.from(item.querySelectorAll<HTMLElement>('.mega a[href]')) : [];
    const focusLink = (i: number) => focusWhenVisible(links[(i + links.length) % links.length]);

    switch (e.key) {
      case 'Escape':
        if (!item) return;
        setShut(true, item);
        trigger?.focus();
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        const down = e.key === 'ArrowDown';
        if (trigger && target === trigger) {
          setShut(false);
          focusLink(down ? 0 : -1);
        } else if (inPanel) {
          const i = links.indexOf(target.closest('a') as HTMLElement);
          focusLink(down ? i + 1 : i - 1);
        } else return;
        break;
      }
      case 'Home':
      case 'End':
        if (!inPanel) return;
        focusLink(e.key === 'Home' ? 0 : -1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const tops = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(TOP_ITEMS));
        const current = trigger ?? target.closest('a');
        const i = current ? tops.indexOf(current as HTMLElement) : -1;
        if (i < 0) return;
        tops[(i + (e.key === 'ArrowRight' ? 1 : -1) + tops.length) % tops.length]?.focus();
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  // Focus arriving on another item reopens the menu (only the item closed with Escape stays closed).
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    if (!isNavShut()) return;
    const item = (e.target as Element).closest('.nv');
    if (escaped.current && item === escaped.current) return;
    setShut(false);
  };

  const onClick = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as Element).closest('a');
    if (!link?.closest('.mega')) return;
    setShut(true);
    link.blur();
  };

  return (
    <nav
      ref={ref}
      className={shut ? 'nav-main shut' : 'nav-main'}
      aria-label="Main"
      onMouseLeave={() => setShut(false)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onClick={onClick}
    >
      {children}
    </nav>
  );
}
