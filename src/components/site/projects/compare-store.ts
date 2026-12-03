'use client';
// The projects to compare (Projects.dc.html `cmp`, up to three ids in the order they were ticked), shared by the
// Projects list (card ticks, tray, table) and the project page's "+ Compare": the design's project view opened over
// the list, so a project added there is in the list's tray on the way back. Kept for this tab's session
// (sessionStorage `gs-cmp-projs`); empty on the server and in the first client render.
import { useSyncExternalStore } from 'react';
import { track } from '@/lib/attribution/track';

const KEY = 'gs-cmp-projs';
const MAX = 3;
const NONE: string[] = [];

let cache: { raw: string | null; value: string[] } = { raw: null, value: NONE };
const listeners = new Set<() => void>();

function read(): string[] {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
  } catch {
    return cache.value; // storage unavailable: what this page view picked
  }
  if (raw !== cache.raw) {
    let value = NONE;
    try {
      const parsed: unknown = JSON.parse(raw ?? '[]');
      if (Array.isArray(parsed)) value = parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX);
    } catch {
      // not ours: start empty
    }
    cache = { raw, value };
  }
  return cache.value;
}

function write(next: string[]) {
  const raw = JSON.stringify(next);
  cache = { raw, value: next };
  try {
    sessionStorage.setItem(KEY, raw);
  } catch {
    // storage unavailable: kept for this page view
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The compared project ids (a stable array until something changes). */
export const useComparedProjects = (): string[] => useSyncExternalStore(subscribe, read, () => NONE);

/** Adds a project (up to three) or removes it. */
export function toggleComparedProject(id: string) {
  const ids = read();
  if (ids.includes(id)) write(ids.filter((x) => x !== id));
  else if (ids.length < MAX) {
    write([...ids, id]);
    track('project_compared', { pr: id });
  }
}

export const clearComparedProjects = () => write(NONE);
