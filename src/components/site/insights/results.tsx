'use client';
/** @jsxImportSource @/lib/copy */
// The featured report's slot and the results (Insights.dc.html `showFeat`, `#results`): the summary, "Clear
// filters", the sort, the grid of article cards, "Load more" and the empty state. Every way into an article (the
// photo, the title, "Read article →") is a link to its page, /insights/<slug>, where the design opened its reader.
import type { ReactNode } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import {
  ARTICLE_CATEGORY_LABEL,
  articleCtaText,
  articleDateText,
  articleHref,
  readTimeText,
  type ArticleSummary,
} from '@/lib/site/articles';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { insightsSubSummary, insightsSummary } from '@/lib/site/insights-search';
import { useInsights } from './state';

/** The featured report (server-rendered `children`), shown while no category or search is chosen. */
export function FeaturedSlot({ children }: { children: ReactNode }) {
  return useInsights().showFeatured ? children : null;
}

function ArticleCard({ article: a, locale }: { article: ArticleSummary; locale: Locale }) {
  const href = localizeHref(articleHref(a.slug), locale);
  return (
    <article className="card acard">
      <div className="cimg">
        <ChromeLink className="cimg-btn" href={href} aria-label={`Read: ${a.title}`}>
          {a.image && (
            <MediaImage
              media={a.image}
              alt=""
              sizes="(max-width: 760px) 100vw, 480px"
              loading="lazy"
              style={{ objectPosition: a.objectPosition ?? 'center' }}
            />
          )}
        </ChromeLink>
        <span className="cat-b">{ARTICLE_CATEGORY_LABEL[a.category]}</span>
      </div>
      <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', flex: '1' }}>
        <span className="ameta">
          <span>{articleDateText(a.date)}</span>
          <span>{readTimeText(a.readMinutes)}</span>
        </span>
        <h3 className="h3" style={{ fontSize: '19px', lineHeight: '1.35' }}>
          <ChromeLink
            href={href}
            // The design's <button>: the browser's button box (inline-block) and spacing (normal, not the h3's -.01em).
            style={{
              background: 'none',
              border: '0',
              padding: '0',
              font: 'inherit',
              color: 'inherit',
              textAlign: 'left',
              cursor: 'pointer',
              display: 'inline-block',
              letterSpacing: 'normal',
            }}
          >
            {a.title}
          </ChromeLink>
        </h3>
        <p className="t-body" style={{ margin: '0', fontSize: '14.5px', lineHeight: '1.7' }}>
          {a.excerpt}
        </p>
        <div
          className="rule"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}
        >
          <span className="mini">{a.author}</span>
          <ChromeLink
            className="lnk"
            href={href}
            // The design's <button> keeps the browser's button padding (1px 6px): the same place here.
            style={{
              background: 'none',
              border: '0',
              cursor: 'pointer',
              fontSize: '14px',
              minHeight: '40px',
              padding: '1px 6px',
            }}
            aria-label={`${articleCtaText(a.category)}: ${a.title}`}
          >
            {`${articleCtaText(a.category)} →`}
          </ChromeLink>
        </div>
      </div>
    </article>
  );
}

export function Results() {
  const s = useInsights();
  const { filters: f, results } = s;
  const shown = results.slice(0, f.shown);
  const hasFilter = f.category !== 'all' || !!f.q.trim();
  return (
    <section id="results" className="sec" style={{ paddingTop: '48px' }}>
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px 20px',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h2
              className="disp"
              style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}
              aria-live="polite"
            >
              {insightsSummary(f, s.showFeatured)}
            </h2>
            <span className="mini">{insightsSubSummary(results.length, f.sort)}</span>
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            {hasFilter && (
              <button type="button" className="fbtn" onClick={s.clearAll}>
                Clear filters
              </button>
            )}
            <label>
              <span className="sr">Sort</span>
              <select
                className="fsel"
                value={f.sort}
                onChange={(e) => s.setSort(e.target.value === 'read' ? 'read' : 'new')}
              >
                <option value="new">Latest first</option>
                <option value="read">Most read</option>
              </select>
            </label>
          </div>
        </div>
        {results.length > 0 && (
          <>
            <div className="res-grid">
              {shown.map((a) => (
                <ArticleCard key={a.id} article={a} locale={s.locale} />
              ))}
            </div>
            {results.length > f.shown && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '10px',
                  paddingTop: '8px',
                }}
              >
                <span className="mini">{`Showing ${shown.length} of ${results.length}`}</span>
                <button type="button" className="btn btn-ghost" onClick={s.loadMore}>
                  Load more
                </button>
              </div>
            )}
          </>
        )}
        {results.length === 0 && (
          <div className="empty">
            <span className="ico">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4M8 11h6" />
              </svg>
            </span>
            <h3 className="h3" style={{ fontSize: '22px' }}>
              Nothing on that yet.
            </h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '520px', lineHeight: '1.7' }}>
              Ask an advisor directly, or subscribe and we will cover it in an upcoming brief.
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <a className="btn btn-gold" href="#subscribe">
                Subscribe
              </a>
              <button type="button" className="btn btn-ghost" onClick={s.clearAll}>
                Show all articles
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
