'use client';
/** @jsxImportSource @/lib/copy */
// The header's menu button (Main.dc.html `openMenu`, `menuExpanded`). Shown below 1340 px by gs-web.css.
import { setDrawerOpen, useDrawerOpen } from './stores';

export function MenuButton() {
  const open = useDrawerOpen();
  return (
    <button
      type="button"
      className="icon-btn menu-btn"
      onClick={() => setDrawerOpen(true)}
      aria-label="Open menu"
      aria-expanded={open ? 'true' : 'false'}
      aria-controls="mnav"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M4 7h16M4 12h16M10 17h10" />
      </svg>
    </button>
  );
}
