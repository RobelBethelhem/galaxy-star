'use client';
// Keyboard behaviour for the page's dialogs (quick view, compare, save search), which the design opens without
// managing focus: focus moves to the dialog's first control (its close button), Tab stays inside, Escape closes, and
// focus returns to whatever opened it. No visual change.
import { useEffect, useRef, type RefObject } from 'react';
import { focusWhenVisible } from '@/components/site/chrome/focus';

const FOCUSABLE =
  'a[href], button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void, first?: string) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    focusWhenVisible((first ? dialog.querySelector<HTMLElement>(first) : null) ?? focusables()[0]);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab') {
        const items = focusables();
        const head = items[0];
        const tail = items[items.length - 1];
        if (!head || !tail) return;
        const active = document.activeElement;
        if (!dialog.contains(active)) {
          e.preventDefault();
          head.focus();
        } else if (e.shiftKey && active === head) {
          e.preventDefault();
          tail.focus();
        } else if (!e.shiftKey && active === tail) {
          e.preventDefault();
          head.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [ref, first]);
}
