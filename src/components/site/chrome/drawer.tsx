'use client';
/** @jsxImportSource @/lib/copy */
// The phone drawer `div#mnav` (Main.dc.html `mnavCls`, `openMenu`/`closeMenu`), shown below 1340 px by gs-web.css.
// The drawer's markup is server-rendered and passed in as children; this island owns the `open` class and adds:
// - closing from the scrim, the close button and every link in it (the design's closeMenu/navGo), and on Escape
// - focus moves into the dialog when it opens, stays inside it (Tab wraps) and returns to the menu button
// - the page does not scroll while it is open (and Lenis is stopped, as in the design)
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { focusWhenVisible } from './focus';
import { getLenis, setDrawerOpen, useDrawerOpen } from './stores';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function Drawer({ children }: { children: ReactNode }) {
  const open = useDrawerOpen();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const panel = ref.current?.querySelector<HTMLElement>('.panel');
    if (!panel) return;
    const focusables = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    focusWhenVisible(panel.querySelector<HTMLElement>('button[aria-label="Close menu"]') ?? focusables()[0]);

    const html = document.documentElement;
    const before = { overflow: html.style.overflow, paddingRight: html.style.paddingRight };
    const scrollbar = window.innerWidth - html.clientWidth;
    html.style.overflow = 'hidden';
    if (scrollbar > 0) html.style.paddingRight = `${scrollbar}px`;
    getLenis()?.stop();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerOpen(false);
      } else if (e.key === 'Tab') {
        const items = focusables();
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        const active = document.activeElement;
        if (!panel.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      html.style.overflow = before.overflow;
      html.style.paddingRight = before.paddingRight;
      getLenis()?.start();
      // Back to the menu button (the drawer only opens from it). After a link click the page may already be gone.
      document.querySelector<HTMLElement>('header.hdr .menu-btn')?.focus({ preventScroll: true });
    };
  }, [open]);

  // The scrim and the close button are labelled "Close menu"; every link in the drawer closes it too.
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('a[href], button[aria-label="Close menu"]')) setDrawerOpen(false);
  };

  return (
    <div ref={ref} className={open ? 'mnav open' : 'mnav'} id="mnav" onClick={onClick}>
      {children}
    </div>
  );
}
