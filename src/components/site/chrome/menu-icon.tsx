/** @jsxImportSource @/lib/copy */
// A mega menu link icon (`span.mi > svg` in Main.dc.html), by key. Unknown keys render nothing.
import { isMenuIcon, MENU_ICONS } from '@/lib/site/menu-icons';

export { MENU_ICONS };

export function MenuIcon({ name }: { name: string | undefined }) {
  if (!isMenuIcon(name)) return null;
  return (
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
      <path d={MENU_ICONS[name]} />
    </svg>
  );
}
