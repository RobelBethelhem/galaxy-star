/** @jsxImportSource @/lib/copy */
// The article reader's markup (Insights.dc.html `div.pv` when `hasRd`): the bar, the hero, the body blocks with the
// article's footer line, the aside and "Keep reading". Server components; the copy buttons, the back/close links and
// the aside's sign-up are the islands in share.tsx and aside-brief.tsx.
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import { articleBarLine, articleSideLink, type ArticlePageData, type ReaderBlock } from '@/lib/site/article-page';
import { ARTICLE_CATEGORY_LABEL, articleDateText, articleHref, readTimeText } from '@/lib/site/articles';
import { hrefFor, localizeHref, type Locale } from '@/lib/site/l10n';
import { AsideBrief } from './aside-brief';
import { CopyLinkButton, ListLink } from './share';

type Article = ArticlePageData['article'];

/** The sticky top bar: back to the list, "Insights / category · read time" and the title, share, close. */
export function ReaderBar({
  article: a,
  share,
  locale,
}: {
  article: Article;
  share: { whatsapp: string; linkedin: string };
  locale: Locale;
}) {
  return (
    <div className="pv-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: '0' }}>
        <ListLink locale={locale} label="Back to insights">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </ListLink>
        <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: '0' }}>
          <span className="mini">{articleBarLine(a.category, a.readMinutes)}</span>
          <strong style={{ fontSize: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {a.title}
          </strong>
        </span>
      </div>
      <div className="shr">
        <CopyLinkButton className="fbtn hide-m">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
          </svg>
        </CopyLinkButton>
        <a className="icon-btn" href={share.whatsapp} target="_blank" rel="noopener" aria-label="Share on WhatsApp">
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
            <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.5-4.6A8.5 8.5 0 1 1 20.5 11.6z" />
          </svg>
        </a>
        <a
          className="icon-btn hide-m"
          href={share.linkedin}
          target="_blank"
          rel="noopener"
          aria-label="Share on LinkedIn"
        >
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
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <path d="M8 10v7M8 7v.5M12 17v-4a2 2 0 0 1 4 0v4M12 10v7" />
          </svg>
        </a>
        <ListLink locale={locale} label="Close article">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </ListLink>
      </div>
    </div>
  );
}

/** The cover hero: category, title (the page's h1), byline, day and read time. */
export function ReaderHero({ article: a }: { article: Article }) {
  const meta = [a.author, articleDateText(a.date), readTimeText(a.readMinutes)].filter(Boolean);
  return (
    <section className="pv-hero" style={{ minHeight: 'min(58svh, 560px)' }}>
      <div className="bgimg" aria-hidden="true">
        {a.image && (
          <MediaImage
            media={a.image}
            alt=""
            sizes="100vw"
            priority
            style={{ objectPosition: a.objectPosition ?? 'center' }}
          />
        )}
      </div>
      <div className="veil" aria-hidden="true" />
      <div className="fade" aria-hidden="true" />
      <div className="wrap wide" style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '18px' }}>
        <span className="kicker">
          <span className="dot" />
          {ARTICLE_CATEGORY_LABEL[a.category]}
        </span>
        <h1
          className="disp rise"
          style={{
            margin: '0',
            fontSize: 'clamp(30px, 4.2vw, 58px)',
            fontWeight: '400',
            lineHeight: '1.08',
            letterSpacing: '-.025em',
            maxWidth: '960px',
          }}
        >
          {a.title}
        </h1>
        <span className="ameta rise d1" style={{ fontSize: '13px' }}>
          {meta.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </span>
      </div>
    </section>
  );
}

/** One body block, as the design's `rd.blocks` renders it. */
function Block({ block: b, locale, path }: { block: ReaderBlock; locale: Locale; path: string }) {
  switch (b.type) {
    case 'lead':
      return <p className="lede">{b.text}</p>;
    case 'paragraph':
      return <p>{b.text}</p>;
    case 'heading':
      return <h2>{b.text}</h2>;
    case 'quote':
      return <blockquote>{b.text}</blockquote>;
    case 'list':
      return (
        <ul>
          {b.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      );
    case 'key_figures':
      return (
        <div className="kbox">
          {b.items.map((k, i) => (
            <div key={i}>
              <b>{k.value}</b>
              <span>{k.label}</span>
            </div>
          ))}
        </div>
      );
    case 'image':
      // A photo the media library no longer has: the block is left out.
      if (!b.image) return null;
      return (
        <figure>
          <MediaImage media={b.image} alt={b.caption} sizes="(max-width: 780px) 100vw, 740px" loading="lazy" />
          <figcaption>{b.caption}</figcaption>
        </figure>
      );
    case 'cta':
      // In-article CTAs link to routes (the CRM stores destination codes as routes, HANDOFF §6).
      return (
        <div className="inl-cta">
          <b>{b.text}</b>
          <ChromeLink className="btn btn-gold btn-sm" href={hrefFor(b.href, locale, path)}>
            {b.button}
          </ChromeLink>
        </div>
      );
  }
}

/** The article: its blocks (press releases end with the boilerplate) and the "Published … · byline" line. */
export function ReaderArticle({ data, locale, whatsapp }: { data: ArticlePageData; locale: Locale; whatsapp: string }) {
  const a = data.article;
  const path = articleHref(a.slug);
  return (
    <article className="prose">
      {data.blocks.map((b, i) => (
        <Block key={i} block={b} locale={locale} path={path} />
      ))}
      <div
        className="rule"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '10px',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: '18px',
        }}
      >
        <span className="mini">{[`Published ${articleDateText(a.date)}`, a.author].filter(Boolean).join(' · ')}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <CopyLinkButton className="fbtn" />
          <a className="btn btn-wa btn-sm" href={whatsapp} target="_blank" rel="noopener">
            Share on WhatsApp
          </a>
        </span>
      </div>
    </article>
  );
}

/** "Next steps": talk to an advisor, the category's page, and the monthly brief. */
export function ReaderAside({ article: a, locale }: { article: Article; locale: Locale }) {
  const side = articleSideLink(a.category);
  return (
    <aside className="rd-side" aria-label="Next steps">
      <div className="glowb">
        <div className="inner" style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <strong className="disp" style={{ fontSize: '18px', fontWeight: '400', lineHeight: '1.3' }}>
            Have a question about this?
          </strong>
          <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
            An advisor can walk you through it on WhatsApp or at the sales gallery.
          </span>
          <ChromeLink className="btn btn-gold" href={localizeHref('/#contact', locale)}>
            Talk to an advisor
          </ChromeLink>
          <ChromeLink className="btn btn-ghost btn-sm" href={localizeHref(side.href, locale)}>
            {side.label}
          </ChromeLink>
        </div>
      </div>
      <div className="panel" style={{ padding: '20px', gap: '12px' }}>
        <strong style={{ fontSize: '15px' }}>Get the monthly brief</strong>
        <AsideBrief articleId={a.id} />
      </div>
    </aside>
  );
}

/** "Keep reading": three other articles (the design's `button.simc` cards become links to their pages). */
export function KeepReading({ data, locale }: { data: ArticlePageData; locale: Locale }) {
  if (!data.related.length) return null;
  return (
    <section
      className="wrap wide"
      style={{ paddingBottom: '80px', display: 'flex', flexDirection: 'column', gap: '16px' }}
      aria-labelledby="rel-h"
    >
      <h2 id="rel-h" className="h3" style={{ fontSize: '20px' }}>
        Keep reading
      </h2>
      <div className="sim">
        {data.related.map((m) => (
          <ChromeLink key={m.id} className="simc" href={localizeHref(articleHref(m.slug), locale)}>
            {m.image && <MediaImage media={m.image} alt="" sizes="(max-width: 700px) 100vw, 320px" loading="lazy" />}
            <span className="cat-b">{ARTICLE_CATEGORY_LABEL[m.category]}</span>
            <b>{m.title}</b>
            <span className="sub">
              {[articleDateText(m.date), readTimeText(m.readMinutes)].filter(Boolean).join(' · ')}
            </span>
          </ChromeLink>
        ))}
      </div>
    </section>
  );
}
