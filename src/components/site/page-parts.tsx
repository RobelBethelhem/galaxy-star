/** @jsxImportSource @/lib/copy */
// A page's parts in order (src/lib/site/page-layout.ts): the page's own parts as the design has them, without the ones
// the CRM hid, and the parts the CRM added, each after the part it was placed after (Home & pages: the page editor).
// Server-rendered; no wrapper element, so the page's markup is the design's when nothing is hidden or added.
//
// An added part is built from the design's own section styles: a text block (`.sec`), a photo band (`.pband`, as the
// Diaspora page's handover band) or a banner (`.banner`, as the Diaspora desk's). `AddedSection` is also what the
// editor draws in its preview (`preview`: a plain <img>, no scroll reveal), so the preview is the real markup.
import { Fragment, type ReactNode } from 'react';
import { hrefFor, type Locale } from '@/lib/site/l10n';
import {
  PAGES,
  addedCopyFor,
  renderOrder,
  type AddedPart,
  type LayoutPage,
  type PageLayout,
  type PartPhoto,
} from '@/lib/site/page-layout';
import { MediaImage } from './media-image';

type Added = AddedPart & { photo: PartPhoto | null };

export function AddedSection({ part, locale, preview = false }: { part: Added; locale: string; preview?: boolean }) {
  const copy = addedCopyFor(part, locale);
  const kicker = copy.kicker.trim();
  const title = copy.title.trim();
  const text = copy.text.trim();
  const label = copy.button.trim();
  const reveal = preview ? undefined : 'reveal';
  const external = /^https:/.test(part.href);
  const button = label && part.href && (
    <a
      className="btn btn-gold"
      href={external ? part.href : hrefFor(part.href, locale as Locale)}
      {...(external && { target: '_blank', rel: 'noopener noreferrer' })}
    >
      {label}
    </a>
  );

  if (part.type === 'photo') {
    return (
      <section id={part.key} className="pband xpart">
        <div className="pimg">
          {part.photo &&
            (preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- the editor's preview shows the file as it is
              <img src={part.photo.url} alt={part.photo.alt} />
            ) : (
              <MediaImage media={part.photo} alt={part.photo.alt} sizes="100vw" loading="lazy" />
            ))}
        </div>
        <div className="pveil" aria-hidden="true" />
        <div className="wrap" style={{ width: '100%', paddingTop: '80px', paddingBottom: '80px' }}>
          <div className={reveal} style={{ maxWidth: '560px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {kicker && (
              <span className="kicker">
                <span className="dot" />
                {kicker}
              </span>
            )}
            {title && <h2 className="h2">{title}</h2>}
            {text && <p className="lead">{text}</p>}
            {button && <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>{button}</div>}
          </div>
        </div>
      </section>
    );
  }

  if (part.type === 'banner') {
    return (
      <section id={part.key} className="xpart" style={{ padding: '48px 0' }}>
        <div className="wrap">
          <div className={reveal ? `banner ${reveal}` : 'banner'}>
            <div className="stars" aria-hidden="true" />
            <div
              style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '620px' }}
            >
              {kicker && <span className="kicker">{kicker}</span>}
              {title && (
                <h2 className="disp" style={{ margin: '0', fontSize: 'clamp(24px, 2.6vw, 34px)', fontWeight: '400' }}>
                  {title}
                </h2>
              )}
              {text && (
                <span className="t-body" style={{ fontSize: '16px' }}>
                  {text}
                </span>
              )}
            </div>
            {button && (
              <div style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>{button}</div>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id={part.key} className="sec xpart">
      <div className="wrap">
        <div className={reveal} style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '760px' }}>
          {kicker && <span className="kicker">{kicker}</span>}
          {title && <h2 className="h2">{title}</h2>}
          {text && <p className="lead">{text}</p>}
          {button && <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>{button}</div>}
        </div>
      </div>
    </section>
  );
}

/**
 * The page's parts: `parts` gives each of the page's own parts by its key (every key of PAGES[page].parts, and no
 * other); hidden ones are left out, added ones put in their place.
 */
export function PageParts({
  page,
  locale,
  layout,
  parts,
}: {
  page: LayoutPage;
  locale: string;
  layout: PageLayout;
  parts: Record<string, ReactNode>;
}) {
  if (process.env.NODE_ENV !== 'production') {
    const expected = PAGES[page].parts.map((p) => p.key);
    const given = Object.keys(parts);
    const wrong = [...given.filter((k) => !expected.includes(k)), ...expected.filter((k) => !given.includes(k))];
    if (wrong.length) throw new Error(`PageParts "${page}": the parts do not match PAGES (${wrong.join(', ')}).`);
  }
  const added = new Map(layout.added.map((a) => [a.key, a]));
  return (
    <>
      {renderOrder(page, layout).map((item) =>
        'own' in item ? (
          <Fragment key={item.own}>{parts[item.own]}</Fragment>
        ) : (
          <AddedSection key={item.added} part={added.get(item.added)!} locale={locale} />
        ),
      )}
    </>
  );
}
