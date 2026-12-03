'use client';
// A design's full-screen sheet rendered as a page (gs-web.css `.pv`: fixed over the viewport, scrolling by itself;
// the project page and the article page). The document does not scroll, so the keyboard (Space, Page Down,
// arrows) only scrolls the sheet once focus is inside it: the sheet (`tabIndex={-1}`, never in the Tab order) takes
// focus on load when nothing else has it. A focus already set, e.g. by Next.js on a client-side navigation, is kept.
import { useEffect } from 'react';

export function useSheetFocus(selector = '.gs .pv') {
  useEffect(() => {
    const sheet = document.querySelector<HTMLElement>(selector);
    if (sheet && (!document.activeElement || document.activeElement === document.body)) {
      sheet.focus({ preventScroll: true });
    }
  }, [selector]);
}
