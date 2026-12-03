'use client';
// The CRM top bar's sun/moon button (every Crm*.dc.html: `toggleTheme`, `themeLabel`, `isDarkT`/`isLightT`). It flips
// `light` on the `.crm` root and remembers the choice in the cookie CrmDocument reads on the server (no flash).
import { useState } from 'react';
import { CRM_THEME_COOKIE, type Theme } from '@/lib/theme';

export function CrmThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const toggle = () => {
    const next: Theme = theme === 'light' ? 'dark' : 'light';
    document.querySelector('.crm')?.classList.toggle('light', next === 'light');
    document.cookie = `${CRM_THEME_COOKIE}=${next}; path=/admin; max-age=31536000; samesite=lax`;
    setTheme(next);
  };
  return (
    <button
      type="button"
      className="ib"
      onClick={toggle}
      aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
    >
      {theme !== 'light' && (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4"></circle>
          <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"></path>
        </svg>
      )}
      {theme === 'light' && (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z"></path>
        </svg>
      )}
    </button>
  );
}
