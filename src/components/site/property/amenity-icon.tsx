/** @jsxImportSource @/lib/copy */
// The property page's amenity icons (Property.dc.html's Overview tiles), keyed as stored in projects.amenity_details
// (and chosen by amenityIconFor() for projects without them). `check` is the quick view's amenity tick, for amenities
// the design draws no icon for.
import type { ReactNode } from 'react';

export const AMENITY_ICONS: Record<string, ReactNode> = {
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  bolt: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  lift: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 9l3-3 3 3M9 15l3 3 3-3" />
    </>
  ),
  parking: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M9 17V7h4a3 3 0 0 1 0 6H9" />
    </>
  ),
  gym: <path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12" />,
  sun: <path d="M12 3v3M5.6 5.6l2 2M3 12h3M18.4 5.6l-2 2M21 12h-3M7 17a5 5 0 0 1 10 0M3 21h18" />,
  drop: <path d="M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z" />,
  person: (
    <>
      <circle cx="12" cy="7" r="3" />
      <path d="M5 21v-2a7 7 0 0 1 14 0v2" />
    </>
  ),
  check: <path d="M5 12l5 5L20 7" />,
};

export function AmenityIcon({ icon }: { icon: string }) {
  return (
    <svg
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
      {AMENITY_ICONS[icon] ?? AMENITY_ICONS.check}
    </svg>
  );
}
