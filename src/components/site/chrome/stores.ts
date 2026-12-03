// Small client-side stores shared by the chrome islands (React's useSyncExternalStore, no library).
// They live at module level, so they survive client-side navigation (each page renders its own chrome).
import { useSyncExternalStore } from 'react';
import { SITE_THEME_KEY, type Theme } from '@/lib/theme';

type Listener = () => void;

function createStore<T>(read: () => T) {
  const listeners = new Set<Listener>();
  let value: T | undefined;
  return {
    get: (): T => (value === undefined ? (value = read()) : value),
    set(next: T) {
      if (value === next) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

// ── Theme: `gs dark` / `gs light` on the root element, persisted in localStorage ─────────────────────────────
// The server always renders dark (static pages); SITE_THEME_SCRIPT applies the saved theme before the first paint and
// these hooks take over after hydration.
const readTheme = (): Theme => {
  try {
    return localStorage.getItem(SITE_THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
};
const theme = createStore<Theme>(readTheme);
let syncingTabs = false;
const subscribeTheme = (listener: Listener) => {
  if (!syncingTabs && typeof window !== 'undefined') {
    syncingTabs = true;
    // Another tab changed the theme.
    window.addEventListener('storage', (e) => {
      if (e.key === SITE_THEME_KEY) theme.set(readTheme());
    });
  }
  return theme.subscribe(listener);
};

export const useTheme = (): Theme => useSyncExternalStore(subscribeTheme, theme.get, () => 'dark');

export function setTheme(next: Theme): void {
  try {
    localStorage.setItem(SITE_THEME_KEY, next);
  } catch {
    // storage unavailable (private mode): the choice lasts for this page view
  }
  theme.set(next);
}

// ── `io` on the root element: set by the motion layer once reveals are driven by IntersectionObserver ────────────
const io = createStore<boolean>(() => false);
export const useRootIo = (): boolean => useSyncExternalStore(io.subscribe, io.get, () => false);
export const setRootIo = (on: boolean): void => io.set(on);

// ── Phone drawer (#mnav) ─────────────────────────────────────────────────────────────────────────────────────
const drawer = createStore<boolean>(() => false);
export const useDrawerOpen = (): boolean => useSyncExternalStore(drawer.subscribe, drawer.get, () => false);
export const isDrawerOpen = (): boolean => drawer.get();
export const setDrawerOpen = (open: boolean): void => drawer.set(open);

// ── Mega menu `shut` (Main.dc.html navCls): set by a click in a panel or Escape, cleared when the pointer leaves ──
const shut = createStore<boolean>(() => false);
export const useNavShut = (): boolean => useSyncExternalStore(shut.subscribe, shut.get, () => false);
export const isNavShut = (): boolean => shut.get();
export const setNavShut = (on: boolean): void => shut.set(on);

// ── The running Lenis instance (desktop motion layer), so the drawer can stop and start it ───────────────────
type Smooth = { stop(): void; start(): void };
let lenis: Smooth | null = null;
export const setLenis = (instance: Smooth | null): void => {
  lenis = instance;
};
export const getLenis = (): Smooth | null => lenis;
