'use client';
// The browser's published wordings: the website's layout passes the language's entries (only the texts someone has
// reworded, so nothing by default); the website's Client Components read them on their text (./runtime.ts).
import { useMemo, type ReactNode } from 'react';
import { CopyContext } from './runtime';
import type { CopyEntries } from './text';

export function CopyProvider({ entries, children }: { entries: CopyEntries; children: ReactNode }) {
  const map = useMemo(() => new Map(entries), [entries]);
  const Context = CopyContext!;
  return <Context value={map}>{children}</Context>;
}
