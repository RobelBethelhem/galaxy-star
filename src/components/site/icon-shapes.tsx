/** @jsxImportSource @/lib/copy */
// The shapes of one of the website's card icons (src/lib/site/icons.ts), for inside a card's own <svg>: the card's
// component keeps the design's size and stroke, the CRM chooses which icon (the cards it manages as content).
import { SITE_ICONS } from '@/lib/site/icons';

export function IconShapes({ name }: { name: string }) {
  return (SITE_ICONS[name] ?? []).map((s, i) =>
    s.tag === 'path' ? (
      <path key={i} d={s.d} />
    ) : s.tag === 'circle' ? (
      <circle key={i} cx={s.cx} cy={s.cy} r={s.r} />
    ) : (
      <rect key={i} x={s.x} y={s.y} width={s.width} height={s.height} rx={s.rx} />
    ),
  );
}
