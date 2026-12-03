'use client';
/** @jsxImportSource @/lib/copy */
// The theme toggles from Main.dc.html: the header's sun/moon icon button (`toggleTheme`, `themeLabel`, the
// `isDark`/`isLight` sc-ifs) and the drawer's text button (`themeText`).
import { useState } from 'react';
import { setTheme, useTheme } from './stores';

export function ThemeButton() {
  const theme = useTheme();
  // The icon is remounted (and spins: `.theme-btn svg{animation:themeSpin…}`) only when the visitor toggles; when
  // hydration corrects the server's dark default, the same <svg> is updated in place, so nothing spins on load.
  const [toggles, setToggles] = useState(0);
  const light = theme === 'light';
  return (
    <button
      type="button"
      className="icon-btn theme-btn"
      onClick={() => {
        setToggles((n) => n + 1);
        setTheme(light ? 'dark' : 'light');
      }}
      aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
    >
      {light ? (
        <svg
          key={toggles}
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z" />
        </svg>
      ) : (
        <svg
          key={toggles}
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
        </svg>
      )}
    </button>
  );
}

export function ThemeTextButton() {
  const theme = useTheme();
  const light = theme === 'light';
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTheme(light ? 'dark' : 'light')}>
      {light ? 'Switch to dark' : 'Switch to light'}
    </button>
  );
}
