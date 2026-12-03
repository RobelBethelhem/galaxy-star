'use client';
// A browser-local favourites list in localStorage (`{ "<id>": true }`, as the designs store it), shared by every tab
// and every page that uses the same key: saved homes (`gs-fav-props`, saved-homes.ts) and saved projects
// (`gs-fav-projs`, projects/saved-projects.ts). Empty on the server and in the first client render.
import { useSyncExternalStore } from 'react';
import { track } from '@/lib/attribution/track';

export type SavedMap = Record<string, boolean>;

export type SavedStore = {
  /** The saved ids (a stable object until something changes). */
  read: () => SavedMap;
  subscribe: (listener: () => void) => () => void;
  write: (next: SavedMap) => void;
  /** React hook: the saved ids, re-rendering on changes (this tab or another). */
  useSaved: () => SavedMap;
  /** Saves or removes one id. */
  toggle: (id: string) => void;
};

export const NO_SAVED: SavedMap = {};

/** `saved`: the journey event recorded when an id is saved (docs/lead-attribution.md §3.3). */
export function createSavedStore(key: string, saved: 'home_saved' | 'project_saved'): SavedStore {
  let cache: { raw: string | null; value: SavedMap } = { raw: null, value: NO_SAVED };
  const listeners = new Set<() => void>();

  const read = (): SavedMap => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      return cache.value; // storage unavailable: what this page view saved
    }
    if (raw !== cache.raw) {
      let value = NO_SAVED;
      try {
        const parsed: unknown = JSON.parse(raw ?? '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as SavedMap;
      } catch {
        // not ours: start empty
      }
      cache = { raw, value };
    }
    return cache.value;
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) listener();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  };

  const write = (next: SavedMap) => {
    const raw = JSON.stringify(next);
    cache = { raw, value: next };
    try {
      localStorage.setItem(key, raw);
    } catch {
      // storage unavailable: kept for this page view
    }
    listeners.forEach((l) => l());
  };

  const getServerSnapshot = () => NO_SAVED;
  return {
    read,
    subscribe,
    write,
    useSaved: () => useSyncExternalStore(subscribe, read, getServerSnapshot),
    toggle: (id) => {
      const current = read();
      const on = !current[id];
      write({ ...current, [id]: on });
      if (on) track(saved, saved === 'home_saved' ? { l: id } : { pr: id });
    },
  };
}
