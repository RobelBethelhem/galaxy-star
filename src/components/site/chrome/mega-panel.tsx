/** @jsxImportSource @/lib/copy */
// One dropdown's mega panel (`div.mega` in Main.dc.html): two link columns with icons, plus the photo card `a.mf`.
// Opens on hover/focus through gs-web.css; NavMain adds click-to-close, Escape and the arrow keys.
import type { MenuItem } from '@/server/queries/menu';
import { MediaImage } from '../media-image';
import { ChromeLink } from './chrome-link';
import { MenuIcon } from './menu-icon';

/** The card is at most 300 px wide (`.mega-in` grid: `minmax(0,300px)`), and panels only show from 1340 px. */
const CARD_SIZES = '300px';

export function MegaPanel({ item, label, href }: { item: MenuItem; label: string; href: (h: string) => string }) {
  const card = item.card;
  return (
    <div className="mega" role="group" aria-label={`${label} menu`}>
      <div className="mega-in">
        {item.columns.map((col, i) => (
          <div key={i}>
            <h6>{col.title}</h6>
            <div className="ml">
              {col.links.map((link, j) => (
                <ChromeLink key={j} href={href(link.href)}>
                  <span className="mi">
                    <MenuIcon name={link.icon} />
                  </span>
                  <span>
                    {link.label}
                    <small>{link.sub}</small>
                  </span>
                </ChromeLink>
              ))}
            </div>
          </div>
        ))}
        {card && (
          <ChromeLink className="mf" href={href(card.href)}>
            {card.image && (
              <MediaImage
                media={card.image}
                alt=""
                sizes={CARD_SIZES}
                loading="lazy"
                style={card.objectPosition ? { objectPosition: card.objectPosition } : undefined}
              />
            )}
            <span className="mk">{card.kicker}</span>
            <b>{card.title}</b>
            {card.cta && <span>{card.cta}</span>}
          </ChromeLink>
        )}
      </div>
    </div>
  );
}
