// The icons a card of the website can show (the cards the CRM manages as content, src/lib/site/content-lists.ts):
// the designs' own card icons, shape for shape, and the mega menu's (src/lib/site/menu-icons.ts) for a new card.
// Every icon is drawn in a 24 × 24 stroke SVG; the card's component gives the size and the stroke.
// A stored card holds the icon's key. Not wording: left out of the "Page text" catalogue.
import { MENU_ICONS } from './menu-icons';

export type IconShape =
  | { tag: 'path'; d: string }
  | { tag: 'circle'; cx: string; cy: string; r: string }
  | { tag: 'rect'; x: string; y: string; width: string; height: string; rx: string };

const path = (d: string): IconShape => ({ tag: 'path', d });
const circle = (cx: string, cy: string, r: string): IconShape => ({ tag: 'circle', cx, cy, r });

/** The designs' card icons, as the design files draw them. */
const DESIGN_ICONS = {
  // About.dc.html `values[].icon` (site_settings `about.values` stores these keys).
  'shield-check': [path('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5')],
  'calendar-check': [path('M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4')],
  building: [path('M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6')],
  ledger: [path('M4 4h16v16H4zM8 8h8M8 12h8M8 16h5')],
  // Main.dc.html "Why Galaxy Star" (`.pill`).
  shield: [path('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'), path('M9 12l2 2 4-4')],
  contract: [path('M7 3h7l5 5v13H7z'), path('M14 3v5h5M10 13h6M10 17h6')],
  advisor: [circle('12', '8', '4'), path('M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6')],
  keys: [circle('8', '15', '4'), path('M11 12l9-9M17 6l3 3M15 8l2 2')],
  // Diaspora.dc.html hero (`.feat`).
  video: [{ tag: 'rect', x: '2.5', y: '6', width: '13', height: '12', rx: '2.5' }, path('M15.5 10.5l6-3v9l-6-3')],
  time: [circle('12', '12', '9'), path('M12 7v5l3 2')],
  'document-check': [path('M7 3h7l5 5v13H7z'), path('M14 3v5h5M10 14l2 2 4-4')],
  representative: [
    circle('9', '8', '3.5'),
    path('M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .6 3.3 2.5 3.8 5.5'),
  ],
} satisfies Record<string, IconShape[]>;

/** The mega menu's icons a card may also use (those whose name a design icon above does not have). */
const MENU_EXTRA = [
  'house',
  'townhouse',
  'office',
  'pin',
  'crane',
  'sparkle',
  'check',
  'trophy',
  'chart',
  'book',
  'globe',
  'news',
  'megaphone',
  'mail',
  'info',
  'team',
  'tools',
  'briefcase',
  'phone',
  'calendar',
] as const satisfies readonly (keyof typeof MENU_ICONS)[];

export const SITE_ICONS: Record<string, IconShape[]> = {
  ...DESIGN_ICONS,
  ...Object.fromEntries(MENU_EXTRA.map((key) => [key, [path(MENU_ICONS[key])]])),
};
export const SITE_ICON_KEYS = Object.keys(SITE_ICONS);
export const isSiteIcon = (name: unknown): name is string =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(SITE_ICONS, name);

/** What the editor calls an icon ("shield-check" → "Shield check"). */
export const iconLabel = (key: string): string => {
  const words = key.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const attrs = (shape: IconShape): string =>
  Object.entries(shape)
    .filter(([k]) => k !== 'tag')
    .map(([k, v]) => ` ${k}="${v}"`)
    .join('');
/** An icon's shapes as SVG markup (the page editor's preview writes it into a card's own <svg>). */
export const iconMarkup = (name: string): string =>
  (SITE_ICONS[name] ?? []).map((s) => `<${s.tag}${attrs(s)}></${s.tag}>`).join('');
