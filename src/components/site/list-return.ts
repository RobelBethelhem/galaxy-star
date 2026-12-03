'use client';
// The way back from a detail page that the design drew as a full-screen sheet over its list (the project page over
// the Projects list, the article page over Insights) to that list, as the design's sheet closed back to it
// (same filters, same scroll position, same page state):
// - the list remembers its URL in this tab (`gs-<name>-list`: path + query), and marks a plain click on a link to one
//   of its detail pages (`gs-<name>-open`);
// - the detail page then tags its history entry, so its back and close controls return with history.back() (Next.js
//   restores the list as it was). Opened any other way (a shared link, a new tab, from another detail page), they
//   link to the remembered list URL, else the list.
//
//   const projects = createListReturn({ name: 'projects', list: '/projects' });
//   projects.useRememberList(urlKey);              // in the list's provider
//   const back = projects.useBackToList(locale);   // on the detail page: <Link href={back.href} onClick={back.onClick}>
import { useCallback, useEffect, useSyncExternalStore, type MouseEvent } from 'react';
import { localeOfPath, localizeHref, type Locale } from '@/lib/site/l10n';

const session = {
  get: (key: string): string | null => {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // storage unavailable: the back link goes to the list
    }
  },
  remove: (key: string) => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // storage unavailable
    }
  },
};

const plainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

const noSubscribe = () => () => {};

export function createListReturn({ name, list }: { name: string; list: string }) {
  const LIST_KEY = `gs-${name}-list`;
  const OPEN_KEY = `gs-${name}-open`;
  /** The history entry's tag: this page was opened from the list by a plain click. */
  const STATE_KEY = `gs-${name}-from-list`;
  // `/projects/<slug>` and `/am/projects/<slug>`.
  const escaped = list.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const DETAIL = new RegExp(`^(/am)?${escaped}/[^/]+/?$`);

  /** The list's mark of a plain click on a detail link, if it is well-formed. */
  function readOpenMark(): { to: string; list: string; at: number } | null {
    try {
      const m = JSON.parse(session.get(OPEN_KEY) ?? 'null') as Record<string, unknown> | null;
      if (m && typeof m.to === 'string' && typeof m.list === 'string' && typeof m.at === 'number') {
        return { to: m.to, list: m.list, at: m.at };
      }
    } catch {
      // not ours
    }
    return null;
  }

  /**
   * On a detail page just opened from the list: the list's mark for this page (fresh, and a history entry to go back
   * to), consumed; returns the list URL it was opened from, else null.
   */
  function takeArrivalMark(): string | null {
    const mark = readOpenMark();
    if (!mark || mark.to !== location.pathname || Date.now() - mark.at >= 15_000 || history.length <= 1) return null;
    session.remove(OPEN_KEY);
    return mark.list;
  }

  /** On the list: remembers its URL (every filter change) and marks plain clicks on a detail link. */
  function useRememberList(urlKey: string) {
    useEffect(() => {
      session.set(LIST_KEY, `${location.pathname}${location.search}`);
    }, [urlKey]);
    useEffect(() => {
      const onClick = (e: globalThis.MouseEvent) => {
        if (!plainClick(e)) return;
        const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!a || (a.target && a.target !== '_self')) return;
        const url = new URL(a.href, location.href);
        if (url.origin !== location.origin || !DETAIL.test(url.pathname)) return;
        session.set(
          OPEN_KEY,
          JSON.stringify({ to: url.pathname, list: `${location.pathname}${location.search}`, at: Date.now() }),
        );
      };
      // Capture phase: before Next.js's <Link> handles the click.
      document.addEventListener('click', onClick, true);
      return () => document.removeEventListener('click', onClick, true);
    }, []);
  }

  /** On a detail page: the back/close link's href and click handler. */
  function useBackToList(locale: Locale): { href: string; onClick: (e: MouseEvent<HTMLAnchorElement>) => void } {
    const fallback = localizeHref(list, locale);
    const href = useSyncExternalStore(
      noSubscribe,
      () => {
        const remembered = session.get(LIST_KEY);
        return remembered && localeOfPath(remembered) === locale ? remembered : fallback;
      },
      () => fallback,
    );

    useEffect(() => {
      const list = takeArrivalMark();
      if (list) history.replaceState({ ...(history.state as object | null), [STATE_KEY]: list }, '');
    }, []);

    const onClick = useCallback((e: MouseEvent<HTMLAnchorElement>) => {
      if (!plainClick(e)) return;
      const state = history.state as Record<string, unknown> | null;
      // The effect above tags the entry just after hydration; a click before it ran reads the list's mark itself.
      if (typeof state?.[STATE_KEY] !== 'string' && !takeArrivalMark()) return;
      e.preventDefault();
      history.back();
    }, []);

    return { href, onClick };
  }

  return { useRememberList, useBackToList };
}
