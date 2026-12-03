/** @jsxImportSource @/lib/copy */
// The leadership cards (About.dc.html `.team` › `article.tm`): one per person, in the people's order. The people are
// managed in the CRM (Home & pages › About us › Leadership; src/lib/crm/people.ts): each has their own title, name,
// line of text and portrait, so these texts are the people's own (`Own`: "Page text" does not reword them).
// - Portraits (an owner-approved deviation, src/lib/site/portrait-frame.ts): once one person has a portrait, every
//   card's frame is a tall photo box across the card, and a card without one keeps its icon in the same box; with no
//   portrait at all the cards are the design's (the icon in its 76 px circle, no inline style).
// - A portrait is named by its person once the name is filled (its alt text), by the photo's description until then.
// The page editor draws its preview with this component too (`preview`: no scroll reveal, the photo's file as it is).
import { MediaImage } from '@/components/site/media-image';
import { Own } from '@/lib/copy/own';
import {
  PORTRAIT_FRAME,
  PORTRAIT_ICON_SIZE,
  PORTRAIT_IMAGE,
  PORTRAIT_INNER,
  PORTRAIT_SIZES,
} from '@/lib/site/portrait-frame';

export type TeamPerson = {
  role: string;
  name: string;
  responsibility: string;
  photo: { url: string; alt: string; width?: number | null; height?: number | null } | null;
};

export function TeamCards({ people, preview = false }: { people: readonly TeamPerson[]; preview?: boolean }) {
  const framed = people.some((t) => t.photo);
  return people.map((t, i) => {
    const alt = t.photo ? (t.name.startsWith('[') || !t.name ? t.photo.alt : t.name) : '';
    return (
      <article key={`${i}:${t.role}`} className={preview ? 'tm' : 'tm reveal'}>
        <div className="mono" style={framed ? PORTRAIT_FRAME : undefined}>
          <span style={framed ? PORTRAIT_INNER : undefined}>
            {t.photo ? (
              preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- the editor's preview shows the file as it is
                <img src={t.photo.url} alt={alt} style={PORTRAIT_IMAGE} />
              ) : (
                <MediaImage media={t.photo} alt={alt} sizes={PORTRAIT_SIZES} loading="lazy" style={PORTRAIT_IMAGE} />
              )
            ) : (
              <svg
                width={framed ? PORTRAIT_ICON_SIZE : 30}
                height={framed ? PORTRAIT_ICON_SIZE : 30}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21v-1a7 7 0 0 1 14 0v1" />
              </svg>
            )}
          </span>
        </div>
        <span className="rl">
          <Own>{t.role}</Own>
        </span>
        <b>
          <Own>{t.name}</Own>
        </b>
        <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.65' }}>
          <Own>{t.responsibility}</Own>
        </span>
      </article>
    );
  });
}
